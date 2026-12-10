// Static integrity of every engine. These are the checks a compiler would do if this project had one.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENGINES, REPO_ROOT, eq, maskNonCode, section, ok, throwsWith } from './harness.mjs';
import * as access from '../tools/plugin-access.mjs';
import DWFB_CONFIG from '../dwfb.config.mjs';

const walk = (dir, skip, extPattern, out = []) => {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, skip, extPattern, out);
    else if (extPattern.test(name)) out.push(p);
  }
  return out;
};
const relToRepo = (p) => p.slice(REPO_ROOT.length + 1).replace(/\\/g, '/');
// Third-party and gitignored folders. runs/, plans/ and tools/.cache exist only in the main checkout, so a scan that
// reads them passes in a work tree's gate and fails in the main checkout.
const UNSCANNED_DIRS = ['node_modules', 'runs', 'plans', '.cache'];

section('every engine parses under the harness contract');
for (const rel of ENGINES) {
  let err = '';
  try {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8').replace('export const meta', 'const meta');
    new Function('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', 'budget', 'workflow',
      'return (async()=>{' + src + '})()');
  } catch (e) { err = e.message; }
  ok(err === '', `${rel}${err ? ` — ${err}` : ''}`);
}

section('meta is a pure literal (the Workflow tool parses it statically)');
for (const rel of ENGINES) {
  const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
  const m = src.match(/export const meta = \{[\s\S]*?\n\};/);
  ok(m !== null, `${rel} has an "export const meta = {...};" block`);
  if (m) ok(!/\$\{/.test(m[0]), `${rel} meta has no template interpolation`);
}

section('the ordinary-Node scripts pass node --check (the harness contract does not apply to them)');
// gen-units.mjs is run by hand as part of an audit's defects kind; plan-block.mjs is run BY AGENTS during develop and
// refine runs, so its syntax is a run-time dependency of two engines, not just dev machinery. plan-pull.mjs
// is run by agents during a proactive develop run, plan-entry.mjs by every develop backlog writer,
// risk-check.mjs by every develop developer and acceptance, and plan-save.mjs by the refine editor, so
// their syntax is a run-time dependency too. wt.mjs
// is run by the operator around a batch of runs, and a syntax error there strands live worktrees.
// plan-edit.mjs is the operator's only write path into an approved plan file, apart from the status lines that
// store-plan.mjs writes back. It is also the pre-launch command of refine. launch.mjs is the pre-launch
// command of investigate's run phase, of audit, of decide and of brainstorm, and reserves the launch folders of
// develop and refine through plan-edit.mjs, so a syntax error there stops every such launch. trash.mjs is the removal
// path that never hard-deletes, so a syntax error there leaves a caller no safe way to remove a folder. plan-block.mjs
// imports store-mode.mjs, so a syntax error there stops every plan-block.mjs run.
for (const rel of ['workflows/audit/gen-units.mjs', 'tools/plan-block.mjs', 'tools/store-mode.mjs', 'tools/plan-pull.mjs', 'tools/plan-entry.mjs', 'tools/risk-check.mjs', 'tools/plan-save.mjs', 'tools/plan-edit.mjs', 'tools/launch.mjs', 'tools/gen-flows.mjs', 'tools/wt.mjs', 'tools/trash.mjs']) {
  let err = '';
  try {
    execFileSync(process.execPath, ['--check', join(REPO_ROOT, rel)], { stdio: 'pipe' });
  } catch (e) { err = String(e.stderr || e.message).split('\n')[0]; }
  ok(err === '', `${rel}${err ? ` — ${err}` : ''}`);
}

section('no CR — and no other control byte — anywhere in the repo text');
// Two failures of the same shape: a byte no editor renders, changing how a TOOL reads the whole file.
// CR makes the Workflow tool reject the file outright. Any other C0 byte (NUL is the one that shipped,
// twice, as an invisible separator inside a template literal in tests/dead-agent.test.mjs) is the
// binary-detection sentinel for grep/ripgrep/git grep: the file still parses, still diffs as text, still
// passes every other check here, and drops out of every content search silently.
{
  // tools/.cache holds downloaded minified mermaid, which carries control bytes legitimately.
  // `.claude/worktrees` may hold worktrees that an older wt.mjs or Claude Code made, and a live run may be mid-edit in them.
  const SKIP = new Set(['.git', '.claude', ...UNSCANNED_DIRS]);
  const files = walk(REPO_ROOT, SKIP, /\.(mjs|js|md|json)$/);
  const bad = files.filter((p) => readFileSync(p).includes(13)).map(relToRepo);
  ok(bad.length === 0, `${files.length} files scanned${bad.length ? ` — CR in: ${bad.join(', ')}` : ''}`);

  const ctrl = files
    .map((p) => [p, readFileSync(p).findIndex((b) => b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d)])
    .filter(([, at]) => at !== -1)
    .map(([p, at]) => `${relToRepo(p)} (byte ${at})`);
  ok(ctrl.length === 0, `${files.length} files scanned${ctrl.length ? ` — control byte in: ${ctrl.join(', ')}` : ''}`);
}

section('bin/ holds one two-line sh launcher per agent tool, tracked as executable');
// Claude Code puts an enabled plugin's bin/ folder on the Bash tool's path, so each launcher runs as a bare command.
{
  const launchers = access.LAUNCHERS ?? [];
  const binDir = join(REPO_ROOT, 'bin');
  const names = existsSync(binDir) ? readdirSync(binDir).sort() : [];
  eq(names.join(', '), launchers.map((l) => l.command).sort().join(', '), 'bin/ holds exactly the launchers of LAUNCHERS');
  for (const { tool, command } of launchers) {
    const file = join(binDir, command);
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    eq(text, `#!/bin/sh\nexec node "$(dirname "$0")/../tools/${tool}" "$@"\n`, `${command} holds the two launcher lines with LF line ends`);
    ok(existsSync(join(REPO_ROOT, 'tools', tool)), `and the tools/${tool} it runs exists`);
  }
  // A red run exports the tree as plain files, which hold no index to read a mode from.
  let top = '';
  try {
    top = execFileSync('git', ['-C', REPO_ROOT, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: 'pipe' }).trim();
  } catch { top = ''; }
  if (top && realpathSync.native(top) === realpathSync.native(REPO_ROOT)) {
    const staged = execFileSync('git', ['-C', REPO_ROOT, 'ls-files', '-s', '--', 'bin'], { encoding: 'utf8', stdio: 'pipe' });
    const modes = new Map(staged.split('\n').filter(Boolean).map((line) => [line.split('\t')[1], line.split(' ')[0]]));
    for (const { command } of launchers) eq(modes.get(`bin/${command}`), '100755', `the index holds bin/${command} with mode 100755`);
  } else {
    ok(true, 'skipped: the tree is no git work tree, so no index holds the launcher modes');
  }
}

section('every engine requires args.root (run-state must never guess its own location)');
for (const rel of ENGINES) {
  const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
  ok(/args\.root is required/.test(src), rel);
}

section('no engine sniffs control flow out of a prose status/haltReason string');
// A halt reason is PROSE written for a human, and `status` is usually that same prose handed back to the
// operator. Branch on a substring of either and the routing is silently wrong the day someone adds a new
// reason: `status = haltReason.includes('needs user') ? ... : ...` is the shape that actually shipped, and
// the fix everywhere was an explicit `haltKind` set at each halt site and mapped. `.includes(` on those
// names has zero hits today — this is what keeps it that way, and it covers the near neighbours
// (`startsWith`/`indexOf`/`match`, plus the regex-first `RE.test(x.status)` form) that read identically.
// Source-level on purpose: unlike the numeric-bound sweep below, there is no arg to feed and no terminal
// to observe — the defect is the SPELLING, and every instance of it is visible in the text.
{
  const SNIFF = [
    /(?:haltReason|status)\s*\.\s*(?:includes|startsWith|indexOf|match)\s*\(/g,
    /\.\s*test\s*\(\s*[^)]*(?:haltReason|status)\s*\)/g,
  ];
  // Sites that match the shape but are NOT prose-sniffing. `pattern` is the exact source text of one site
  // and must still suppress a real match — an entry whose site was rewritten or deleted fails below rather
  // than quietly widening the sweep over whatever lands on that line next. Suppression is per SITE, not per
  // line: the pattern text is cut out and the remainder re-scanned, so a genuine sniff appended to an
  // allowlisted line (the likeliest place for the next one) is still caught.
  const ALLOW = [];

  const suppressed = new Map(ALLOW.map((a) => [a, 0]));
  for (const rel of ENGINES) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    const lines = src.split('\n');
    const hitLines = new Set();
    for (const re of SNIFF) {
      for (const m of src.matchAll(re)) hitLines.add(src.slice(0, m.index).split('\n').length);
    }
    const offenders = [];
    for (const n of [...hitLines].sort((a, b) => a - b)) {
      let text = lines[n - 1];
      for (const a of ALLOW) {
        if (a.engine !== rel || !text.includes(a.pattern)) continue;
        text = text.split(a.pattern).join('');
        suppressed.set(a, suppressed.get(a) + 1);
      }
      // A fresh RegExp per test: the SNIFF literals carry /g, and reusing one with .test() carries
      // `lastIndex` across calls and starts the next scan mid-line.
      if (SNIFF.some((re) => new RegExp(re.source).test(text))) offenders.push(`${n}: ${lines[n - 1].trim()}`);
    }
    ok(offenders.length === 0,
      `${rel}${offenders.length ? ` — set an explicit haltKind instead of reading the prose: ${offenders.join(' | ')}` : ''}`);
  }
  // Cannot-rot: a stale entry is a hole in the sweep nobody would notice, so it is a failure on its own.
  for (const a of ALLOW) {
    ok(suppressed.get(a) > 0,
      `allowlisted site still present in ${a.engine}${suppressed.get(a) ? ` — ${a.reason}` : ' — MATCHES NOTHING: delete the entry'}`);
  }
}

section('every engine names the OPERATOR PAYLOAD when args is not valid JSON');
// The Workflow tool hands `args` over verbatim and unvalidated, so a structural typo in a hand-built
// payload (a missing `}` is the proven case) reaches the engine as a string. Unguarded, `JSON.parse`
// dies as a bare `Expected '}'` that reads as a fault in the runtime, and the operator has no pointer
// back to the thing they typed. Behavioural on purpose, and driven off ENGINES: an engine added or
// rewritten without the guard goes red here rather than shipping the cryptic message again.
for (const rel of ENGINES) {
  const msg = await throwsWith(rel, { args: '{broken' });
  ok(msg.startsWith('Invalid args JSON'),
    `${rel} rejects a malformed args string${msg.startsWith('Invalid args JSON') ? '' : ` — got "${msg.slice(0, 60)}"`}`);
  ok(/verbatim and unvalidated/.test(msg) && /validate the JSON locally/.test(msg),
    `${rel} says whose payload it is and what to do about it`);
}
// The healthy path is untouched: a VALID JSON string still parses and falls through to the engine's own
// arg validation. Without this the guard could "pass" by rejecting every string it is handed.
for (const rel of ENGINES) {
  const msg = await throwsWith(rel, { args: '{"runId":"json"}' });
  ok(msg !== '' && !msg.startsWith('Invalid args JSON'),
    `${rel} parses a valid args string and reaches its own validation — got "${msg.slice(0, 60)}"`);
}

section('every TOP-LEVEL schema field an engine declares is CONSUMED by that same engine');
// ATTESTATION THEATER — a schema property the prompt demands and the harness never reads. It has shipped
// twice: `unstaged_confirmed` was `required`, instructed in bold, and read nowhere for months; `wrote_file`
// sat unread in debug's review engine until 2026-08-01. Both look like enforcement and enforce nothing.
//
// TOP-LEVEL ONLY, and that scoping is load-bearing rather than a convenience. A nested item field is
// legitimately left unread — audit.mjs's REVIEW_VERIFY_SCHEMA `matrix` fields are the verifier's routing
// scaffold, the source of each issue entry's `- size:` line, and no harness line reads them. Measured
// 2026-08-01: an all-depth rule flags 36 fields of which 33 are false positives; the top-level rule flags
// exactly 3, and all 3 were real.
//
// Source-level on purpose, and it does NOT contradict the run-it-don't-grep rule the numeric sweep
// learned (below). That rule bites when you grep for the SHAPE OF A FIX and cannot tell it is wired to the
// thing it guards. Here the fix IS the wiring: the property name is the whole contract between prompt and
// harness, every reference to it is a literal occurrence of that name, and no run can observe a field the
// engine never reads.
//
// SCOPED TO EACH SITE'S OWN RECEIVER, which is what makes the rule mean anything. The first version
// matched a field name anywhere in the engine file, so two schemas in one engine that share a property
// name covered for each other: resolve's `pk?.notes` alone made FIX_SCHEMA's `notes` look read, and the
// same collision hid PARK_SCHEMA's `notes` in feature and migrate. A `schema:` site that binds its return to a
// variable is checked through it. One that does not keeps the old name-level match and is listed in FALLBACK
// below, so the degraded coverage is visible rather than assumed.
{
  // Sites where a top-level field genuinely has no consumer. `reason` is mandatory, and an entry whose
  // field turns out to BE consumed fails below — the cannot-rot rule, mirroring flow-coverage's
  // allowUncovered. Empty today: every offender the sharpened sweep exposed was resolved rather than
  // allowlisted (the three `notes` fields are surfaced in their engines' log lines).
  const ALLOW = [];   // { engine, schema, field, reason }

  // The sites whose return the receiver grammar cannot bind to a variable. Each keeps the OLD file-wide
  // name-level match, so on these sites the sweep still cannot tell two same-named fields apart — which is
  // exactly why they are enumerated rather than silently degraded. A `.then` callback parameter is not
  // resolved in v1: a stated choice, not a claim that it cannot be done. Keyed on (engine, schema) rather
  // than a line number so an unrelated edit above the site does not redden the suite; the live line is
  // printed by the assertion.
  const FALLBACK = [
    { engine: 'workflows/docs/docs-cycle.mjs', schema: 'GATHER_SCHEMA',
      reason: 'callAgent(...).then((g) => ...) — the return reaches a callback parameter, not a variable' },
    { engine: 'workflows/docs/docs-cycle.mjs', schema: 'SCRUB_SCHEMA',
      reason: 'return callAgent(...).then((s) => ...) — handed straight back out of the pipeline stage' },
    { engine: 'workflows/brainstorm/brainstorm-cycle.mjs', schema: 'GENERATE_SCHEMA',
      reason: 'inside parallel(LENSES.map((lens) => () => callAgent(...))) — the return is never named' },
  ];

  // ---- Code vs. prose -------------------------------------------------------------------------
  // Every scan below runs on the source with string literals, comments and regex bodies blanked (length
  // preserved, so indices still line up). Two reasons, and each is a defect the raw text would produce:
  // docs-cycle's curate prompt contains the words "Return via the schema: wrote_index, files," — read as
  // code that is a schema declaration made of prose — and a prompt that merely NAMES a field ("report it
  // as baseline_dirty_files") is exactly the theater being hunted, never proof of a consumer. Template
  // INTERPOLATIONS stay code: `${pk.notes}` in a log line is a real read.
  const endOfStatement = (masked, from) => {
    let depth = 0;
    for (let i = from; i < masked.length; i++) {
      const c = masked[i];
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') depth--;
      else if (c === ';' && depth === 0) return i;
    }
    return -1;
  };

  // A function-built schema declares some fields for one mode alone, such as develop's parkSchema, so a call
  // with no argument misses them. Every combination of three arguments drawn from undefined, true, false and
  // each text the function compares with `=== '<text>'` reaches each mode, and the fields are unioned.
  // A function whose text opens with a destructured parameter takes an input record ahead of the three
  // arguments, and each name read from that record gives the pass's stand-in, as a free identifier does.
  const variantsOf = (fn, unknown) => {
    const texts = [...new Set([...fn.toString().matchAll(/===\s*'([^'\\]*)'/g)].map((m) => m[1]))];
    const values = [undefined, true, false, ...texts];
    const record = /^\(\s*\{/.test(fn.toString()) ? [new Proxy({}, { get: () => unknown })] : [];
    const properties = {};
    let produced = false;
    for (const a of values) for (const b of values) for (const c of values) {
      let v;
      try { v = fn(...record, a, b, c); } catch { continue; }
      if (!v || typeof v.properties !== 'object' || v.properties === null) continue;
      produced = true;
      Object.assign(properties, v.properties);
    }
    // null, never an empty schema, so a function no variant can build reaches the unreadable-schema error.
    return produced ? { properties } : null;
  };

  // Evaluate a schema expression with every free identifier bound to `unknown`. `with` + a has-trap that
  // declines real globals is what lets a schema that reads a module name, such as DECIDE_SCHEMA with
  // `ranking: RANKING`, evaluate at all outside a run.
  const evalSchema = (expr, unknown) => {
    const scope = new Proxy({}, { has: (t, k) => typeof k === 'string' && !(k in globalThis), get: () => unknown });
    let v = new Function('__s', 'with (__s) { return (' + expr + '); }')(scope);
    if (typeof v === 'function') v = variantsOf(v, unknown);     // develop-cycle.mjs builds developSchema(mode, closing, round1) and others from args
    return v;
  };

  // ---- Receiver grammar -------------------------------------------------------------------------
  // Every site is `callAgent(<prompt>, roleOpts('<role>', { schema: … }))`, so the variable a return lands in
  // is found by walking LEFT from `schema:` bracket-aware — out through the options brace, out through the
  // `roleOpts(` wrapper, to callAgent's own paren — and reading what sits in front of it. TWO forms are
  // accepted and both are in use: a declaration (`const fix = await callAgent(`) and a bare assignment to a
  // variable declared earlier (migrate's `sweep`, investigate's `crit`, each `let … = null` above the call).
  const RX = (n) => n.replace(/\$/g, '\\$');
  const AGENT_CALL = /([^\w$.]|^)(?:await\s+)?callAgent\s*$/;
  const DECL   = /(?:^|[\s;{}()])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*$/;
  const ASSIGN = /(?:^|[\s;{}()])([A-Za-z_$][\w$]*)\s*=\s*$/;

  const receiverAt = (masked, at) => {
    let depth = 0;
    for (let i = at - 1; i >= 0; i--) {
      const c = masked[i];
      if (c === ')' || c === ']' || c === '}') { depth++; continue; }
      if (c !== '(' && c !== '[' && c !== '{') continue;
      if (depth > 0) { depth--; continue; }
      if (c !== '(') continue;                                  // an unclosed brace (the options object)
      const before = masked.slice(Math.max(0, i - 200), i);
      if (!AGENT_CALL.test(before)) continue;                   // roleOpts's paren — keep walking outward
      const head = before.replace(AGENT_CALL, '$1');            // '$1' keeps the delimiter the match ate
      const d = DECL.exec(head);
      if (d) return { kind: 'decl', name: d[1] };
      const a = ASSIGN.exec(head);
      if (a) return { kind: 'assign', name: a[1] };
      return { kind: 'none', name: '' };                        // `return callAgent(`, `(src) => callAgent(`, …
    }
    return { kind: 'none', name: '' };
  };

  // A name is a usable receiver only if it means ONE thing in the file. `r` was bound five times in
  // debug's review engine — the agent return plus four callback parameters — and a scoped scan against a name that
  // means five things proves nothing, so ambiguity is an ERROR a local rename fixes, never a quiet pass.
  // `function`-declaration parameters are deliberately NOT counted: develop routes its develop return
  // straight into `gateOk(gate, dev)`, whose parameter is also named `dev`, so the reads
  // inside it ARE reads of that receiver — and calling that a collision would strand `tests_run_count`,
  // the one DEVELOP_SCHEMA field only that helper reads. Arrow parameters ARE counted: `.map((r) => …)`
  // is the callback idiom, and it is where every collision measured here came from.
  const bindings = (masked, n) => {
    const decls = [
      new RegExp(`\\b(?:const|let|var)\\s+${RX(n)}\\b`, 'g'),                            // const x = …
      new RegExp(`\\b(?:const|let|var)\\s*\\{[^{}]*\\b${RX(n)}\\b[^{}]*\\}\\s*=`, 'g'),  // const { x } = …
    ];
    let count = decls.reduce((sum, re) => sum + [...masked.matchAll(re)].length, 0);
    for (const m of masked.matchAll(/\(([^()]*)\)\s*=>|(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=>/g)) {
      if (new RegExp(`\\b${RX(n)}\\b`).test(m[1] ?? m[2] ?? '')) count++;
    }
    return count;
  };

  // Alias: a statement-position `X = <receiver>;` extends the receiver set, transitively. docs-cycle keeps
  // the curator's return in a loop-scoped `const c` and republishes it to the outer `curate`, which is what
  // every later `curate?.field` reads — without this rule all 9 CURATE_SCHEMA fields would read as dead.
  const receiverSet = (masked, seed) => {
    const set = [seed];
    for (let i = 0; i < set.length; i++) {
      const re = new RegExp(`(?:^|[;{}])\\s*([A-Za-z_$][\\w$]*)\\s*=\\s*${RX(set[i])}\\s*;`, 'gm');
      for (const m of masked.matchAll(re)) if (!set.includes(m[1])) set.push(m[1]);
    }
    return set;
  };

  /**
   * Every schema an agent() call is handed, ONE RECORD PER SITE — never a flattened per-engine field set,
   * which is what let two schemas' same-named fields cover for each other.
   * Driven off `schema:` sites rather than `*_SCHEMA` consts on purpose: develop-cycle.mjs passes
   * `developSchema(mode, closing, round1)`, and an extractor blind to a function-built schema would miss every
   * field of the developer's return.
   * @returns {{sites:Array<{line:number,name:string,recv:string[],recvKind:string,keys:string[]}>,
   *            scan:string, errors:string[]}} `scan` is the masked source with the schema declarations
   *          themselves blanked, i.e. where a CONSUMER must appear.
   */
  const readSchemas = (src) => {
    const masked = maskNonCode(src);
    const out = { sites: [], spans: [], errors: [] };
    for (const m of masked.matchAll(/\bschema\s*:\s*/g)) {
      const at = m.index + m[0].length;
      const line = src.slice(0, m.index).split('\n').length;
      const id = /^[A-Za-z_$][\w$]*/.exec(masked.slice(at, at + 64));
      let name = '', a = -1, b = -1;
      if (id) {
        name = id[0];
        const d = new RegExp(`(?:^|\\n)\\s*const\\s+${name}\\s*=\\s*`).exec(masked);
        if (!d) { out.errors.push(`${line}: schema ${name} has no \`const ${name} =\` declaration to resolve`); continue; }
        a = d.index + d[0].length;
        b = endOfStatement(masked, a);
      } else if (masked[at] === '{') {          // an object literal written at the call site
        name = `(inline @${line})`;
        a = at;
        b = endOfStatement(masked, a) + 1;
      } else { out.errors.push(`${line}: unreadable schema expression`); continue; }
      if (b <= a) { out.errors.push(`${line}: schema ${name} never closes`); continue; }
      const expr = src.slice(a, b);
      // Both truth values of every unknown, UNIONED: a property spread in conditionally (acceptanceSchema's
      // `...(PROACTIVE ? { pulled_checks } : {})`) exists on exactly one branch, and taking only the falsy pass
      // would silently drop it from the sweep — a hole precisely where a field is easiest to forget.
      const keys = new Set();
      let evaluated = false;
      for (const unknown of [undefined, true]) {
        let v;
        try { v = evalSchema(expr, unknown); } catch { continue; }
        if (!v || typeof v.properties !== 'object' || v.properties === null) continue;
        evaluated = true;
        for (const k of Object.keys(v.properties)) keys.add(k);
      }
      // A schema the extractor cannot read is NOT a pass — it is the sweep going blind on that agent.
      if (!evaluated) { out.errors.push(`${line}: schema ${name} did not evaluate to an object with \`properties\``); continue; }
      // Nor is a schema whose receiver is ambiguous: the scoped read below would be attributing `.field`
      // to whichever binding it happened to find. Name the site and stop, exactly as an unreadable one does.
      const r = receiverAt(masked, m.index);
      let recv = [];
      if (r.kind !== 'none') {
        recv = receiverSet(masked, r.name);
        const bad = recv.map((v) => [v, bindings(masked, v)]).filter(([, n]) => n !== 1);
        if (bad.length) {
          out.errors.push(`${line}: schema ${name} — receiver ${bad.map(([v, n]) => `\`${v}\` is bound ${n}× here`).join(', ')}, not exactly once; rename it locally so a scoped read can be attributed`);
          continue;
        }
      }
      out.sites.push({ line, name, recv, recvKind: r.kind, keys: [...keys] });
      out.spans.push([a, b]);
    }
    const scan = masked.split('');
    for (const [a, b] of out.spans) for (let k = a; k < b; k++) if (scan[k] !== '\n') scan[k] = ' ';
    out.scan = scan.join('');
    return out;
  };

  // The three ways this codebase reads a returned field: `x.field` / `x?.field`, a destructure, and
  // `isAttested(x, 'field')` (attestedBy below) —
  // SCOPED to the site's own receiver set, so a sibling schema's reader can no longer stand in. The
  // destructure form demands a following `= <receiver>` so an ordinary object literal that merely CONTAINS
  // the name (`{ schema: X, phase: 'Fix', label }`) cannot pass as a read.
  // A bracket read (`x['field']`) is deliberately NOT matched, and could not be: masking blanks string
  // CONTENTS, so `pk['notes']` reaches the scan as `pk[       ]` with the key gone. No engine uses the
  // form; one that did would report the field as unread — a loud false positive, never a silent pass.
  const consumedBy = (scan, recv, f) => {
    const R = `(?:${recv.map(RX).join('|')})`;
    return new RegExp(`\\b${R}\\s*\\??\\s*\\.\\s*${f}\\b|\\{[^{}]*\\b${f}\\b[^{}]*\\}\\s*=\\s*${R}\\b`).test(scan);
  };

  // Masking blanks the field name inside `isAttested(x, 'field')`, so the call is matched in the raw source,
  // and counts only where the scan still holds `isAttested`, which a comment or a string would have blanked.
  const attestedBy = (src, scan, recv, f) => {
    const R = `(?:${recv.map(RX).join('|')})`;
    const calls = src.matchAll(new RegExp(`\\bisAttested\\(\\s*${R}\\s*,\\s*(['"])${f}\\1\\s*\\)`, 'g'));
    return [...calls].some((m) => scan.startsWith('isAttested', m.index));
  };

  // FALLBACK sites only: the pre-2026-08-02 rule, file-wide and name-level, with no receiver to bind to.
  const consumed = (scan, f) => new RegExp(
    `\\.\\s*${f}\\b|\\{[^{}]*\\b${f}\\b[^{}]*\\}\\s*=(?![=>])`,
  ).test(scan);

  // The one read rule that both the sweep and the ALLOW cannot-rot check apply to a site's field.
  const readAt = (src, scan, site, f) => (site.recvKind === 'none' ? consumed(scan, f)
    : consumedBy(scan, site.recv, f) || attestedBy(src, scan, site.recv, f));

  // The reverse rule: each of the three read forms names a field that a schema handed at a site bound to that
  // receiver declares. A receiver may take the returns of several sites, so their fields are unioned.
  const undeclaredReadsOf = (src, s) => {
    const lineAt = (at) => src.slice(0, at).split('\n').length;
    const declaredBy = new Map();
    for (const site of s.sites) for (const r of site.recv) {
      if (!declaredBy.has(r)) declaredBy.set(r, new Set());
      for (const k of site.keys) declaredBy.get(r).add(k);
    }
    const undeclared = [];
    for (const [r, keys] of declaredBy) {
      for (const hit of s.scan.matchAll(new RegExp(`(?<![\\w$.])${RX(r)}\\s*\\??\\s*\\.\\s*([A-Za-z_$][\\w$]*)`, 'g'))) {
        if (!keys.has(hit[1])) undeclared.push(`${r}.${hit[1]} @${lineAt(hit.index)}`);
      }
      for (const hit of s.scan.matchAll(new RegExp(`\\{([^{}]*)\\}\\s*=\\s*${RX(r)}\\b(?!\\s*[.?\\[])`, 'g'))) {
        for (const part of hit[1].split(',')) {
          const name = part.trim().startsWith('...') ? '' : part.split(/[:=]/)[0].trim();
          if (name && !keys.has(name)) undeclared.push(`{ ${name} } = ${r} @${lineAt(hit.index)}`);
        }
      }
      for (const hit of src.matchAll(new RegExp(`\\bisAttested\\(\\s*${RX(r)}\\s*,\\s*(['"])([^'"]*)\\1\\s*\\)`, 'g'))) {
        if (s.scan.startsWith('isAttested', hit.index) && !keys.has(hit[2])) undeclared.push(`isAttested(${r}, '${hit[2]}') @${lineAt(hit.index)}`);
      }
    }
    return undeclared;
  };

  const suppressed = new Map(ALLOW.map((a) => [a, 0]));
  const fellBack = new Map(FALLBACK.map((f) => [f, 0]));
  for (const rel of ENGINES) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    const s = readSchemas(src);
    ok(s.errors.length === 0,
      `${rel} — every schema handed to agent() resolves, receiver and all${s.errors.length ? `: ${s.errors.join(' | ')}`
        : ` (${s.sites.map((x) => `${x.name}→${x.recvKind === 'none' ? 'FALLBACK' : x.recv.join('/')}`).join(', ')})`}`);
    const empty = s.sites.filter((x) => x.keys.length === 0).map((x) => `${x.name}@${x.line}`);
    ok(s.sites.length > 0 && empty.length === 0,
      `${rel} — ${s.sites.length} schema site(s), each with top-level fields${empty.length ? ` — 0 fields at: ${empty.join(', ')} (the sweep would be scanning nothing there)` : ''}`);

    const undeclared = [];
    const unread = [];
    for (const site of s.sites) {
      const fb = FALLBACK.find((f) => f.engine === rel && f.schema === site.name);
      if (site.recvKind === 'none') {
        if (!fb) { undeclared.push(`${site.name}@${site.line}`); continue; }
        fellBack.set(fb, fellBack.get(fb) + 1);
      }
      for (const f of site.keys) {
        const entry = ALLOW.find((a) => a.engine === rel && a.schema === site.name && a.field === f);
        if (entry) { suppressed.set(entry, suppressed.get(entry) + 1); continue; }
        if (!readAt(src, s.scan, site, f)) unread.push(`${site.name}.${f}`);
      }
    }
    ok(undeclared.length === 0,
      `${rel} — every receiver-less site is declared in FALLBACK${undeclared.length ? ` — undeclared: ${undeclared.join(', ')}. Bind the return to a variable, or add the site to FALLBACK with a reason` : ''}`);
    ok(unread.length === 0,
      `${rel} — no attestation theater${unread.length ? ` — declared but never read THROUGH ITS OWN RECEIVER: ${unread.join(', ')}. Consume each (a guard, or surface it in the log line) or delete it from the schema AND the prompt text demanding it` : ''}`);
    const undeclaredReads = undeclaredReadsOf(src, s);
    ok(undeclaredReads.length === 0,
      `${rel} — every read through a receiver names a top-level field of a schema handed at that receiver's sites${undeclaredReads.length ? ` — undeclared: ${undeclaredReads.join(', ')}. A read of a field no schema declares sees undefined on every return: fix the name, or declare the field` : ''}`);
  }
  // The function-built schema specifically. `baseline_dirty_files` is reachable ONLY through
  // developSchema(mode, closing, round1), so this is what fails if the extractor ever regresses to `*_SCHEMA` consts —
  // silently, since every const-declared schema would still resolve and the sweep would look green. Asserted
  // on the SITE, not on a per-engine union: a union would still pass if some other schema grew that name.
  {
    const s = readSchemas(readFileSync(join(REPO_ROOT, 'workflows/develop/develop-cycle.mjs'), 'utf8'));
    const site = s.sites.find((x) => x.name === 'developSchema');
    ok(!!site && site.keys.includes('baseline_dirty_files'),
      `the extractor reads FUNCTION-BUILT schemas too — develop-cycle.mjs's developSchema(mode, closing, round1) SITE contributed baseline_dirty_files${site ? '' : ' — no developSchema site was found at all'}`);
    ok(!!site && site.keys.includes('baseline_staged_files') && site.keys.includes('pulled_results'),
      'a field that a name of the input record gates is read too: baseline_staged_files under COMMIT and pulled_results under PROACTIVE');
    const acceptanceSite = s.sites.find((x) => x.name === 'acceptanceSchema');
    ok(!!acceptanceSite && acceptanceSite.keys.includes('committed') && acceptanceSite.keys.includes('pulled_checks'),
      `the acceptanceSchema(mode, closing) site reads committed under COMMIT and pulled_checks under PROACTIVE of its input record${acceptanceSite ? '' : ' — no acceptanceSchema site was found at all'}`);
  }
  {
    const s = readSchemas("const throwingSchema = (mode) => { throw new Error(mode); };\nconst r = await callAgent(p, roleOpts('x', { schema: throwingSchema(mode) }));\n");
    ok(s.sites.length === 0 && s.errors.some((e) => e.includes('schema throwingSchema did not evaluate')),
      `a function-built schema that throws on every argument variant is reported unreadable, not swept as empty${s.errors.length ? '' : ` — sites: ${s.sites.map((x) => x.name).join(', ')}`}`);
  }
  // Cannot-rot: a FALLBACK entry whose site is gone, or whose return is bound to a variable now, is a
  // permanent excuse for coverage nobody is missing anymore.
  for (const f of FALLBACK) {
    ok(fellBack.get(f) > 0,
      `FALLBACK ${f.engine} ${f.schema} still has no resolvable receiver${fellBack.get(f) ? ` — ${f.reason}` : ' — MATCHES NOTHING (site gone, or its return is named now): delete the entry'}`);
  }
  // Cannot-rot: an allowlisted field that no longer exists, or that IS consumed now, is a hole nobody
  // would notice, so it fails on its own rather than quietly widening the sweep.
  for (const a of ALLOW) {
    const src = readFileSync(join(REPO_ROOT, a.engine), 'utf8');
    const s = readSchemas(src);
    const site = s.sites.find((x) => x.name === a.schema);
    ok(suppressed.get(a) > 0, `allowlisted ${a.engine} ${a.schema}.${a.field} is still declared${suppressed.get(a) ? '' : ' — MATCHES NOTHING: delete the entry'}`);
    ok(!!site && !readAt(src, s.scan, site, a.field),
      `allowlisted ${a.engine} ${a.schema}.${a.field} is still unread through its own receiver — ${a.reason}`);
  }
}

section('each role unit\'s prompt builder takes one flat input record, and its entry passes every name of each record');
// A role unit cannot read a name of its entry, so a role function's first parameter is its entire input.
// A name the entry's literal lacks renders as undefined in the prompt or schema, and no build step reports it.
{
  const IDENT = /^[A-Za-z_$][\w$]*$/;
  /** The index just past the bracket that closes the one opening at `open`, in masked code, or -1. */
  const closeOf = (masked, open) => {
    let depth = 0;
    for (let i = open; i < masked.length; i++) {
      if ('([{'.includes(masked[i])) depth++;
      else if (')]}'.includes(masked[i]) && --depth === 0) return i + 1;
    }
    return -1;
  };
  /** The comma-separated parts at depth 0 of a bracket body. */
  const topLevelParts = (body) => {
    const parts = [];
    let depth = 0, from = 0;
    for (let i = 0; i < body.length; i++) {
      if ('([{'.includes(body[i])) depth++;
      else if (')]}'.includes(body[i])) depth--;
      else if (body[i] === ',' && depth === 0) { parts.push(body.slice(from, i)); from = i + 1; }
    }
    parts.push(body.slice(from));
    return parts.map((p) => p.trim()).filter(Boolean);
  };
  /** Each exported function of a role unit, whether its first parameter is an object destructure, and its names or null when that parameter is no flat destructure. */
  const exportedFunctionsOf = (masked) => [...masked.matchAll(/^export (?:const ([A-Za-z_$][\w$]*) = |function ([A-Za-z_$][\w$]*))\(/gm)].map((m) => {
    const open = m.index + m[0].length - 1;
    const first = topLevelParts(masked.slice(open + 1, closeOf(masked, open) - 1))[0] ?? '';
    const flat = /^\{([^{}[\]()]*)\}$/.exec(first);
    const names = flat ? topLevelParts(flat[1]) : [];
    return { name: m[1] ?? m[2], takesRecord: first.startsWith('{'), names: flat && names.every((n) => IDENT.test(n)) ? names : null };
  });
  const isPromptBuilder = (fn) => fn.name.endsWith('Prompt');
  /** The entry dwfb.config.mjs names for the workflow whose entry folder holds `roleDir`, or null. */
  const entryOf = (roleDir) => DWFB_CONFIG.workflows.find((w) => `${w.entry.slice(0, w.entry.lastIndexOf('/'))}/roles` === roleDir)?.entry ?? null;
  /** The key list of the object literal each call of `local` passes as its first argument, or null for a call that passes none. */
  const literalsPassedTo = (masked, local) => [...masked.matchAll(new RegExp(`(?<![\\w$.])${local.replace(/\$/g, '\\$')}\\s*\\(\\s*`, 'g'))].map((m) => {
    const open = m.index + m[0].length;
    if (masked[open] !== '{') return null;
    return topLevelParts(masked.slice(open + 1, closeOf(masked, open) - 1))
      .map((p) => /^([A-Za-z_$][\w$]*)\s*(?::|$)/.exec(p)?.[1]).filter(Boolean);
  });
  ok(JSON.stringify(literalsPassedTo(maskNonCode('f({ A, B: c(1), C: { d } }); f(x);'), 'f')) === JSON.stringify([['A', 'B', 'C'], null]),
    'a literal key counts in its shorthand and its `key: value` form, and a call that passes no literal reads as null');

  const roleDirs = readdirSync(join(REPO_ROOT, 'workflows'))
    .map((w) => `workflows/${w}/src/roles`)
    .filter((d) => { try { return statSync(join(REPO_ROOT, d)).isDirectory(); } catch { return false; } });
  const roleFiles = roleDirs.flatMap((d) => readdirSync(join(REPO_ROOT, d)).filter((f) => f.endsWith('.mjs')).map((f) => `${d}/${f}`));
  ok(roleFiles.length > 0, `the check finds role units under workflows/*/src/roles/ (${roleFiles.join(', ')})`);
  // A hand-off export has one text for every engine, so a role unit imports it and no record passes it.
  const handOffSource = readFileSync(join(REPO_ROOT, 'workflows/shared/bus/file-transport.mjs'), 'utf8');
  const HAND_OFF_EXPORTS = [...handOffSource.matchAll(/^export (?:const|function) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  ok(HAND_OFF_EXPORTS.length > 0, `the check finds the exports of the hand-off unit (${HAND_OFF_EXPORTS.join(', ')})`);
  for (const rel of roleFiles) {
    const roleDir = rel.slice(0, rel.lastIndexOf('/'));
    const entryRel = entryOf(roleDir);
    ok(entryRel !== null, `${rel}: a workflow of dwfb.config.mjs has its entry in the folder that holds ${roleDir}`);
    if (entryRel === null) continue;
    const entryRaw = readFileSync(join(REPO_ROOT, entryRel), 'utf8');
    const entry = maskNonCode(entryRaw);
    const file = rel.slice(rel.lastIndexOf('/') + 1);
    const imports = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'\\./roles/${file.replace(/\./g, '\\.')}'`).exec(entryRaw)?.[1] ?? '';
    const exported = exportedFunctionsOf(maskNonCode(readFileSync(join(REPO_ROOT, rel), 'utf8')));
    ok(exported.some(isPromptBuilder), `${rel} exports a prompt builder`);
    // A function of another name, such as a schema builder, is checked when it takes a record. One that takes none has no literal to check.
    for (const b of exported.filter((fn) => isPromptBuilder(fn) || fn.takesRecord)) {
      ok(b.names !== null, `${rel} ${b.name}: the first parameter is a flat destructure of names`);
      if (b.names === null) continue;
      const passed = b.names.filter((n) => HAND_OFF_EXPORTS.includes(n));
      ok(passed.length === 0, `${rel} ${b.name} takes no export of the hand-off unit in its record${passed.length ? ` — in the record: ${passed.join(', ')}` : ''}`);
      const local = imports.split(',').map((p) => p.trim().split(/\s+as\s+/)).find(([n]) => n === b.name)?.at(-1) ?? b.name;
      const literals = literalsPassedTo(entry, local);
      ok(literals.length > 0 && literals.every((keys) => keys !== null),
        `${entryRel} passes ${b.name} (as ${local}) one object literal at each call${literals.length ? '' : ' — no call found'}`);
      for (const keys of literals.filter((k) => k !== null)) {
        const missing = b.names.filter((n) => !keys.includes(n));
        ok(missing.length === 0, `${entryRel}'s literal for ${b.name} holds every name it destructures (${b.names.length})${missing.length ? ` — missing: ${missing.join(', ')}` : ''}`);
      }
    }
  }
}

section('every engine with a round loop REJECTS a garbage bound instead of absorbing it');
// `Math.max(1, 'three')` is NaN and so is `Number('three')`; `round < NaN` is false on the FIRST test, so
// the loop body never runs and the engine hands back a zero-agent run wearing an ordinary terminal state —
// a search/build/decision that never happened, reported as one that ran out of rounds.
// This is BEHAVIOURAL on purpose. It began as a source grep for `Number.isFinite`, which was a false gate:
// the pattern was satisfied by the OTHER numeric arg's validator, so an engine could reintroduce
// `Number(A.maxRounds)` on maxRounds alone and still pass. Grepping for the shape of a fix cannot tell you
// the fix is wired to the arg that matters — only running it can.
// `Number(false)`, `Number('')` and `Number([])` are all 0 and all finite, so each is checked too: those
// are the values that silently disable a floor rather than shorten a loop.
// A superset of every engine's required args, so the numeric guard is the FIRST thing each run can trip
// on. Whatever else is missing throws later and with a different message, which the assertion excludes.
// `plans` is a VALID non-empty array, not a placeholder: develop-cycle throws on a missing or malformed
// one BEFORE it reaches num(), so a payload without it would trip that guard instead and the sweep would
// pass on the wrong message. Harmless to the siblings: no other engine reads plans at all.
const NUM_ARGS = {
  runId: 'num', root: 'E:/r', target: { repo: 'E:/repo' },
  plans: [{ id: 'x', planPath: 'p.md', mode: 'feature', gate: 'build-only' }],
  planPath: 'p.md', brief: 'b', conventions: 'c',
  lenses: ['alpha', 'beta'], sources: ['s'], scope: ['x'],
  units: [{ id: 'u', files: ['f'] }],
  issues: [{ id: 'i', unit: 'u', file: 'f', decision: 'ACTIONABLE', severity: 'high' }],
  gates: { build: 'b', test: 't' }, blockTool: 'E:/r/tools/plan-block.mjs',
};
for (const rel of ENGINES) {
  const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
  if (!/A\.maxRounds/.test(src)) continue;      // brainstorm + review are single-pass; nothing to bound
  // 51 probes the UPPER bound (the cap is 50). Deliberately not a huge number: against an engine that
  // lost its cap, a value like 1e21 does not fail the assertion, it runs the loop until V8 dies — and a
  // heap-exhaustion stack trace is a far worse signal than a red assertion. Verified: this is what the
  // original engines did when the sweep was first run against them.
  for (const bad of ['three', 0, false, [], '', 51]) {
    const msg = await throwsWith(rel, { args: { ...NUM_ARGS, maxRounds: bad } });
    ok(/Invalid numeric arg: args\.maxRounds/.test(msg),
      `${rel} rejects maxRounds ${JSON.stringify(bad)}${/Invalid numeric arg/.test(msg) ? '' : ` — got "${msg.slice(0, 60)}"`}`);
  }
}

section('no guide tells the operator to clear run-state');
// A new runId gives the same clean start a cleared state dir did, so a clear only destroys a halted run's
// ledgers and user notes. Whitespace is collapsed so a phrase wrapped across lines still matches.
{
  const CLEAR_PHRASES = [
    "clear develop's own state files", "clears its engine's own state files", 'clear the folder', 'Clear it only',
  ];
  const guides = [
    'principles/WORKFLOW-PRINCIPLES.md',
    ...readdirSync(join(REPO_ROOT, 'workflows'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && readdirSync(join(REPO_ROOT, 'workflows', d.name)).includes('CLAUDE.md'))
      .map((d) => `workflows/${d.name}/CLAUDE.md`),
  ];
  for (const rel of guides) {
    const text = readFileSync(join(REPO_ROOT, rel), 'utf8').replace(/\s+/g, ' ');
    const hits = CLEAR_PHRASES.filter((p) => text.includes(p));
    const verdict = hits.length ? `tells the operator to clear run-state: "${hits.join('", "')}"` : 'never tells the operator to clear run-state';
    ok(hits.length === 0, `${rel} ${verdict}`);
  }
}

section('audit guide advises one unit with a lens array for a small codebase');
// The advice replaced per-lens units, which spawn a verifier and an issue file per lens with no fold across lenses.
{
  const guide = readFileSync(join(REPO_ROOT, 'workflows', 'audit', 'CLAUDE.md'), 'utf8').replace(/\s+/g, ' ');
  const engine = readFileSync(join(REPO_ROOT, 'workflows', 'audit', 'audit.mjs'), 'utf8').replace(/\s+/g, ' ');
  ok(guide.includes('**For a small codebase, pass its files as ONE unit with a lens array**'), 'audit guide advises ONE unit with a lens array for a small codebase');
  ok(!guide.includes('Fan out by lens instead of file-slice'), 'audit guide no longer advises fanning out by lens instead of file-slice');
  ok(!engine.includes('pass the same files as N units'), 'audit.mjs no longer advises passing the same files as N units');
}

section('WORKFLOW-PRINCIPLES.md holds the text its owner approved');
// The owner keeps the principles short and general, so every change to them is the owner's own act.
{
  const PRINCIPLES_SHA256 = 'af65378d73afd9807da5f1830ea2da129f440c54186b4f3984bbbcc73d831d34';
  const text = readFileSync(join(REPO_ROOT, 'principles/WORKFLOW-PRINCIPLES.md'), 'utf8').replace(/\r\n/g, '\n');
  const actual = createHash('sha256').update(text).digest('hex');
  ok(actual === PRINCIPLES_SHA256, `principles/WORKFLOW-PRINCIPLES.md matches the SHA-256 its owner approved${actual === PRINCIPLES_SHA256 ? ''
    : `. It changes only by the owner's decision, so a gap found in it goes to the backlog, and an owner-approved change updates PRINCIPLES_SHA256 in tests/static.test.mjs to ${actual}`}`);
}

section('no guide outside docs/, engine, tool or test cites a principle by number');
// The principles carry names and no numbers, so a cited number points at nothing. docs/CHANGELOG.md records past state.
{
  const CITATION = /(?<![\w$&{}#])#\d{1,2}(?![\w;])|\b[Pp]rinciples? #?\d/;
  // Built from HASH and WORD so this file's own samples hold no citation for the scan below to find.
  const HASH = '#';
  const WORD = 'Principle';
  const cited = [`(${HASH}4)`, `${HASH}2/${HASH}4/${HASH}6`, `WORKFLOW-PRINCIPLES.md ${HASH}15`, `${WORD} ${HASH}1`,
    `${WORD} 4`, `${HASH}3's`, `(${HASH}1–4, ${HASH}11–20)`];
  const notCited = [`color: ${HASH}0b1020`, `${HASH}quot;`, `${HASH}124;`, `generate:one${HASH}0`, '`${prefix}' + `${HASH}1\``];
  ok(cited.every((s) => CITATION.test(s)) && !notCited.some((s) => CITATION.test(s)),
    'the pattern matches each citation form and no color, Mermaid escape or item index');

  const SKIP = new Set(UNSCANNED_DIRS);
  const files = [...['workflows', 'tools', 'tests', 'skills', 'principles']
    .flatMap((d) => walk(join(REPO_ROOT, d), SKIP, /\.(mjs|js|md)$/).map(relToRepo)), 'CLAUDE.md', 'README.md'];
  const hits = [];
  for (const rel of files) {
    const text = readFileSync(join(REPO_ROOT, rel), 'utf8');
    text.split('\n').forEach((line, index) => { if (CITATION.test(line)) hits.push(`${rel}:${index + 1}`); });
  }
  ok(hits.length === 0, `${files.length} files cite no principle by number${hits.length ? ` — cited at ${hits.slice(0, 10).join(', ')}` : ''}`);
}

section('the refine guide names plan-edit.mjs refine as its pre-launch command, and no file names the retired verb of launch.mjs');
// plan-edit.mjs refine replaced the verb that printed refine's tool args. docs/CHANGELOG.md records past state.
{
  // Built from VERB so this file's own pattern and samples hold no hit for the scan below.
  const VERB = 'tools';
  const RETIRED = new RegExp(`launch\\.mjs>? ${VERB}\\b|launch tool's \`${VERB}\`|\`${VERB}\` command`);
  const named = [`node <launch.mjs> ${VERB}`, `\`launch.mjs ${VERB}\``, `the launch tool's \`${VERB}\` command`,
    `the \`${VERB}\` command of the guide's §0 step 4`];
  ok(named.every((s) => RETIRED.test(s)) && !RETIRED.test('launch.mjs reserve'),
    'the pattern matches the guide, plain and skill forms of the retired verb, and no reserve command');

  const guide = readFileSync(join(REPO_ROOT, 'workflows', 'refine', 'CLAUDE.md'), 'utf8').replace(/\r\n/g, '\n');
  const beforeRun = (guide.split('\n### Before the run\n')[1] ?? '').split('\n### ')[0];
  ok(/plan-edit\.mjs>? refine\b/.test(beforeRun), 'the refine guide\'s pre-launch steps name plan-edit.mjs refine');

  const SKIP = new Set([...UNSCANNED_DIRS, 'claude-code-plugins']);
  const files = [...['workflows', 'tools', 'tests', 'skills', 'principles', 'docs']
    .flatMap((d) => walk(join(REPO_ROOT, d), SKIP, /\.(mjs|js|md|json)$/).map(relToRepo)), 'CLAUDE.md', 'README.md']
    .filter((rel) => rel !== 'docs/CHANGELOG.md');
  const hits = files.filter((rel) => RETIRED.test(readFileSync(join(REPO_ROOT, rel), 'utf8')));
  ok(files.length > 0 && hits.length === 0, `${files.length} files name no retired verb of launch.mjs${hits.length ? ` — named in ${hits.join(', ')}` : ''}`);
}

section('guide prose wraps at 110 characters');
// A stated width spares each reviewer from deriving one from neighbouring lines. Only the files listed below are checked.
{
  const GUIDE_WIDTH = 110;
  const fencePattern = /^\s*(```|~~~)/;
  // A line is exempt when no wrap can bring it under the width, because one token is longer than the width less the line's indent.
  const overWidthLines = (text) => {
    const hits = [];
    let inFence = false;
    text.split('\n').forEach((line, index) => {
      if (fencePattern.test(line)) { inFence = !inFence; return; }
      if (inFence || /^\s*\|/.test(line) || line.length <= GUIDE_WIDTH) return;
      const indent = line.match(/^\s*/)[0].length;
      if (line.trim().split(/\s+/).some((token) => token.length > GUIDE_WIDTH - indent)) return;
      hits.push(index + 1);
    });
    return hits;
  };
  const longProse = 'word '.repeat(23).trim();
  const sample = [longProse, `| ${longProse} |`, '```', longProse, '```', `see https://example.com/${'a'.repeat(120)}`, 'short'].join('\n');
  ok(overWidthLines(sample).join() === '1', 'the checker flags a long prose line and exempts a table row, a fenced line and a line holding one long token');
  ok(overWidthLines('x'.repeat(GUIDE_WIDTH)).length === 0 && overWidthLines(`${'x '.repeat(55)}x`).length === 1, 'a line of exactly the width passes and one character more fails');

  const guides = ['CLAUDE.md', 'README.md', 'tools/CLAUDE.md', 'tests/CLAUDE.md'];
  for (const name of readdirSync(join(REPO_ROOT, 'workflows'))) {
    for (const file of ['CLAUDE.md', 'README.md']) {
      const rel = `workflows/${name}/${file}`;
      if (statSync(join(REPO_ROOT, rel), { throwIfNoEntry: false })) guides.push(rel);
    }
  }
  for (const name of readdirSync(join(REPO_ROOT, 'principles'))) {
    if (name.endsWith('.md')) guides.push(`principles/${name}`);
  }
  for (const rel of guides) {
    const hits = overWidthLines(readFileSync(join(REPO_ROOT, rel), 'utf8'));
    ok(hits.length === 0, `${rel} has no prose line past ${GUIDE_WIDTH} characters${hits.length ? ` (line ${hits.slice(0, 5).join(', ')})` : ''}`);
  }
}

section('every workflow guide opens with its checklist');
// The skills and the root CLAUDE.md send the operator to each guide's §0 first, so its steps must parse.
{
  const CHECKS = {
    opening: 'the first "## " heading is "## 0. Checklist"',
    before: '§0 holds a "### Before" heading',
    after: '§0 holds a "### After" heading',
    list: 'each "### Before" and "### After" heading of §0 is followed by a numbered list',
    numbering: 'the steps of §0 number 1, 2, 3 without a gap or a repeat',
    sections: 'each §N in §0 that follows no other guide\'s name names a "## N." heading of the guide',
  };
  const fencePattern = /^\s*(```|~~~)/;
  const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const readGuides = (workflowsDir) => readdirSync(workflowsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && statSync(join(workflowsDir, d.name, 'CLAUDE.md'), { throwIfNoEntry: false }))
    .map((d) => ({ name: d.name, text: readFileSync(join(workflowsDir, d.name, 'CLAUDE.md'), 'utf8') }));
  // A §N right after another guide's backticked `CLAUDE.md` path or bare workflow name cites that guide's section.
  const checklistFailures = (text, guideName, otherGuideNames) => {
    const failures = [];
    let inFence = false;
    const proseLines = text.split('\n').filter((line) => {
      if (fencePattern.test(line)) { inFence = !inFence; return false; }
      return !inFence;
    });
    const openingAt = proseLines.findIndex((line) => line.startsWith('## '));
    if (proseLines[openingAt] !== '## 0. Checklist') {
      return [`${CHECKS.opening} (found "${proseLines[openingAt] ?? 'no "## " heading'}")`];
    }
    const nextHeadingAt = proseLines.findIndex((line, i) => i > openingAt && line.startsWith('## '));
    const checklist = proseLines.slice(openingAt + 1, nextHeadingAt < 0 ? proseLines.length : nextHeadingAt);
    const sectionNumbers = new Set(proseLines.map((line) => line.match(/^## (\d+)\./)?.[1]).filter(Boolean));
    const listHeadings = checklist
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => /^### (Before|After)\b/.test(line));
    const unlisted = listHeadings
      .filter(({ i }) => !/^\d+\. /.test(checklist.slice(i + 1).find((line) => line.trim() !== '') ?? ''))
      .map(({ line }) => line);
    const stepNumbers = checklist.map((line) => line.match(/^(\d+)\. /)?.[1]).filter(Boolean).map(Number);
    const misnumberedAt = stepNumbers.findIndex((number, i) => number !== i + 1);
    const prose = checklist.join(' ').replace(/\s+/g, ' ');
    const otherGuidePath = `\`(?!(?:[^\`]*/)?${escapeRegExp(guideName)}/CLAUDE\\.md\`)[^\`]*CLAUDE\\.md\``;
    const otherGuideName = otherGuideNames.map((name) => `|\\b${escapeRegExp(name)}`).join('');
    const citedGuide = new RegExp(`(?:${otherGuidePath}${otherGuideName}) ?$`);
    const unknownSections = [...new Set([...prose.matchAll(/§(\d+)/g)]
      .filter((m) => !citedGuide.test(prose.slice(0, m.index)) && !sectionNumbers.has(m[1]))
      .map((m) => `§${m[1]}`))];

    if (!listHeadings.some(({ line }) => line.startsWith('### Before'))) failures.push(CHECKS.before);
    if (!listHeadings.some(({ line }) => line.startsWith('### After'))) failures.push(CHECKS.after);
    if (unlisted.length) failures.push(`${CHECKS.list} (not followed by one: "${unlisted.join('", "')}")`);
    if (misnumberedAt >= 0) failures.push(`${CHECKS.numbering} (step ${misnumberedAt + 1} is numbered ${stepNumbers[misnumberedAt]})`);
    if (unknownSections.length) failures.push(`${CHECKS.sections} (no heading for ${unknownSections.join(', ')})`);
    return failures;
  };
  const guideFailures = (workflowsDir) => {
    const guides = readGuides(workflowsDir);
    const names = guides.map(({ name }) => name);
    return guides.map(({ name, text }) => ({ name, failures: checklistFailures(text, name, names.filter((other) => other !== name)) }));
  };

  const checklistGuide = (before, after, rest = '## 1. Scope\n\nText.\n') =>
    `# Fixture guide\n\nIntro.\n\n## 0. Checklist\n\n${before}\n${after}\n${rest}`;
  const FIXTURES = {
    sound: [checklistGuide('### Before the run\n\n1. Read it (§1, `../gap/CLAUDE.md`\n   §9, gap §8).',
      '### After the run\n\n2. Report it.\n', '## 1. Scope\n\n```\n## 7. Fenced\n```\n'), null],
    unopened: ['# Fixture guide\n\n## 1. Scope\n\n## 0. Checklist\n\n### Before the run\n\n1. Read it.\n\n### After the run\n\n2. Report it.\n', 'opening'],
    'no-before': [checklistGuide('', '### After the run\n\n1. Report it.\n'), 'before'],
    'no-after': [checklistGuide('### Before the run\n\n1. Read it.\n', ''), 'after'],
    unlisted: [checklistGuide('### Before the run\n\nProse first.\n\n1. Read it.\n', '### After the run\n\n2. Report it.\n'), 'list'],
    gap: [checklistGuide('### Before the run\n\n1. Read it.\n2. Launch it.\n', '### After the run\n\n4. Report it.\n'), 'numbering'],
    repeat: [checklistGuide('### Before the run\n\n1. Read it.\n2. Launch it.\n', '### After the run\n\n2. Report it.\n'), 'numbering'],
    'unknown-section': [checklistGuide('### Before the run\n\n1. Read it (§7).\n', '### After the run\n\n2. Report it.\n',
      '## 1. Scope\n\n```\n## 7. Fenced\n```\n'), 'sections'],
    'own-path': [checklistGuide('### Before the run\n\n1. Read it (`workflows/own-path/CLAUDE.md` §7).\n',
      '### After the run\n\n2. Report it.\n'), 'sections'],
  };
  const fixtureDir = mkdtempSync(join(tmpdir(), 'aipg-checklist-'));
  try {
    for (const [name, [text]] of Object.entries(FIXTURES)) {
      mkdirSync(join(fixtureDir, name));
      writeFileSync(join(fixtureDir, name, 'CLAUDE.md'), text);
    }
    const fixtureResults = guideFailures(fixtureDir);
    ok(fixtureResults.length === Object.keys(FIXTURES).length, `the scan reads every fixture guide (${fixtureResults.length})`);
    for (const { name, failures } of fixtureResults) {
      const check = FIXTURES[name][1];
      const got = failures.length ? ` — got: ${failures.join('; ')}` : ' — got no failure';
      if (check === null) ok(failures.length === 0, `the ${name} fixture guide passes every check${failures.length ? got : ''}`);
      else ok(failures.length === 1 && failures[0].startsWith(CHECKS[check]), `the ${name} fixture guide fails only "${CHECKS[check]}"${got}`);
    }
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }

  const repoResults = guideFailures(join(REPO_ROOT, 'workflows'));
  ok(repoResults.length > 0, `the scan reads the workflow guides (${repoResults.length})`);
  for (const { name, failures } of repoResults) {
    ok(failures.length === 0, `workflows/${name}/CLAUDE.md opens with a well-formed checklist${failures.length ? ` — ${failures.join('; ')}` : ''}`);
  }
}

section('every workflow guide step that runs the pre-launch command carries the same memory check');
// The rule is copied into each pre-launch step so an operator who works only §0 meets it, and copies drift.
{
  const MEMORY_CHECK = 'Check that the `MEMORY.md` index this session loaded at its start, and each topic file it points to, '
    + 'holds no line on this run\'s plan or goal, and when one does, remove the line and launch from a new session.';
  const checklistSteps = (text) => {
    const checklist = (text.split('\n## 0. Checklist\n')[1] ?? '').split('\n## ')[0];
    return checklist.split(/\n(?=\d+\. )/).filter((step) => /^\d+\. /.test(step)).map((step) => step.replace(/\s+/g, ' '));
  };
  const memoryCheckFailures = (text) => {
    const steps = checklistSteps(text);
    const preLaunch = steps.filter((step) => step.includes('run_in_background'));
    const copies = steps.flatMap((step) => step.match(/Check that the `MEMORY\.md` index(?:[^.]|\.md)*\./g) ?? []);
    return [
      ...(preLaunch.length ? [] : ['no §0 step runs the pre-launch command with run_in_background']),
      ...preLaunch.filter((step) => !step.includes(MEMORY_CHECK)).map((step) => `step ${step.match(/^\d+/)[0]} lacks the memory check`),
      ...copies.filter((copy) => copy !== MEMORY_CHECK).map((copy) => `a copy reads "${copy}"`),
    ];
  };

  const fixture = (step) => `# Guide\n\n## 0. Checklist\n\n### Before the run\n\n1. Read it.\n${step}\n\n## 1. Scope\n\nText.\n`;
  ok(memoryCheckFailures(fixture(`2. ${MEMORY_CHECK} Then run it with\n   run_in_background.`)).length === 0, 'a fixture step with the memory check passes');
  ok(memoryCheckFailures(fixture('2. Run it with run_in_background.')).length === 1, 'a fixture pre-launch step with no memory check fails');
  ok(memoryCheckFailures(fixture(`2. ${MEMORY_CHECK.replace('new session', 'fresh session')} Run it with run_in_background.`)).length === 2,
    'a fixture step with a drifted copy fails');

  const workflowsDir = join(REPO_ROOT, 'workflows');
  const guides = readdirSync(workflowsDir).filter((name) => statSync(join(workflowsDir, name, 'CLAUDE.md'), { throwIfNoEntry: false }));
  ok(guides.length > 0, `the scan reads the workflow guides (${guides.length})`);
  for (const name of guides) {
    const failures = memoryCheckFailures(readFileSync(join(workflowsDir, name, 'CLAUDE.md'), 'utf8'));
    ok(failures.length === 0, `workflows/${name}/CLAUDE.md carries the memory check in each pre-launch step${failures.length ? ` — ${failures.join('; ')}` : ''}`);
  }
}

section('no develop prompt hands an agent a plan file to read by its path');
// A plan file may be a display of the store that its owner edits during a run, so an agent reads a plan only
// through plan-block.mjs. The snapshot wraps a prompt, so each prompt's whitespace is collapsed first.
{
  const PLAN_DIR = 'E:/flow/plans/';
  const snapshot = readFileSync(join(REPO_ROOT, 'tests', 'snapshots', 'develop.prompts.md'), 'utf8');
  const prompts = [...snapshot.matchAll(/^~~~~text\n([\s\S]*?)\n~~~~$/gm)].map((m) => m[1].replace(/\s+/g, ' '));
  ok(prompts.length > 0, `the scan reads the develop prompts (${prompts.length})`);
  const readsByPath = prompts.filter((text) => text.includes(`is at ${PLAN_DIR}`));
  eq(readsByPath.length, 0, `no develop prompt says where a plan file "is at" (${readsByPath.length} do)`);
  const bareAfterInFull = prompts.filter((text) => text.includes('IN FULL')
    && text.split('IN FULL').slice(1).join('IN FULL').replace(/`[^`]*`/g, '').includes(PLAN_DIR));
  eq(bareAfterInFull.length, 0, `no develop prompt names a plan path after IN FULL outside a backticked command (${bareAfterInFull.length} do)`);
}

section('the develop guide names the status and amendment commands and says what a root in store mode changes');
// Under a root in store mode a hand-edited status line of a store plan is refused, so each step that sets a block's
// status names the command that sets it in both modes. The guide wraps its prose, so its whitespace is collapsed first.
{
  const STORE_HEADING = '## 11. A root in store mode';
  const SET_COMMAND = /plan-edit\.mjs>? set\b/;
  const guideText = readFileSync(join(REPO_ROOT, 'workflows', 'develop', 'CLAUDE.md'), 'utf8').replace(/\r\n/g, '\n');
  const guide = guideText.replace(/\s+/g, ' ');
  const skill = readFileSync(join(REPO_ROOT, 'skills', 'develop', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  // The text from `start` up to `end`, or null when either is missing, so a reworded anchor fails loudly.
  const passageOf = (start, end) => {
    const from = guide.indexOf(start);
    const to = from < 0 ? -1 : guide.indexOf(end, from + start.length);
    return to < 0 ? null : guide.slice(from, to);
  };
  const SETTING_PASSAGES = [
    ['§0 step on parked blocks', '(when `nextStep` names parked blocks)', '(in commit delivery,'],
    ['§0 step on a fix block that closed no issue', '(when `nextStep` names a fix block that closed no issue', '(when the run or a block halted)'],
    ['§0 step on halted blocks', '(when the run or a block halted)', 'Grep the integration points'],
    ['§2 step 5', '5. **Check the result (§6).**', '6. **Build the backlog'],
    ['§4 dirty-baseline bullet', 'Restore the patch later', '**`root` REQUIRED**'],
    ['§5 park paragraph', '- **Park**', '- **Sweep**'],
    ['§6 relayed-request passage', '`relayed-request` means', '`rejected-staged` means'],
    ['§6 acceptance-regression passage', '`acceptance-regression` means acceptance staged', '`review-unwritten` means'],
    ['§6 commit-unverified passage', '`commit-unverified` syncs the block', '**Research NEEDS-USER'],
    ['§7 recovery sentence', 'When the run-record fold is unavailable', 'A `resumeFromRunId` replay'],
    ['§10 step 3', '3. Triage them with the user.', '4. Build the files'],
    ['§10 step 4', '4. Build the files', '5. Each entry in the folder'],
    ['§10 step 5', '5. Each entry in the folder', STORE_HEADING],
  ];

  const headingCount = guideText.split('\n').filter((line) => line === STORE_HEADING).length;
  const references = guide.match(/§11(?!\d)/g) ?? [];
  ok(headingCount === 1, `the develop guide holds the heading "${STORE_HEADING}" once (${headingCount})`);
  ok(headingCount === 1 && references.length > 0, `each of the develop guide's ${references.length} §11 references resolves to that heading`);
  for (const [name, start, end] of SETTING_PASSAGES) {
    const passage = passageOf(start, end);
    ok(passage !== null && SET_COMMAND.test(passage), `the develop guide's ${name} names \`plan-edit.mjs set\`${passage === null ? ` (no text from "${start}" to "${end}")` : ''}`);
  }
  for (const phrase of ['`status:` back to `todo`', 'editing the statuses in the plan file', 'The plan file is the selection truth']) {
    ok(!guide.includes(phrase), `the develop guide no longer holds "${phrase}"`);
  }
  const amendStep = passageOf('(when `nextStep` says PLAN AMENDED)', 'Name to the user');
  ok(amendStep !== null && amendStep.includes('`node <plan-edit.mjs> load <planPath> --amended`'),
    'the develop guide\'s §0 step on amendments names `plan-edit.mjs load <planPath> --amended`');
  const argsCommand = guide.match(/3\. \*\*Derive the args with `(node <plan-edit\.mjs> args [^`]*)`/)?.[1] ?? '';
  ok(argsCommand.includes('--repo <target.repo>'), `the args command that opens the develop guide's §2 step 3 holds --repo <target.repo> ("${argsCommand}")`);
  const argsToolBullet = skill.split(/\n(?=- )/).find((bullet) => bullet.startsWith('- Args tool')) ?? '';
  ok(argsToolBullet.includes('--repo'), 'the develop skill\'s args tool bullet names --repo');
}

section('the root CLAUDE.md says what the two modes of a state root are, and the develop and refine guides point to it');
{
  const MODES_HEADING = '## The two modes of a state root';
  const POINTER = /root `CLAUDE\.md`, "The two modes of a state root"/i;
  const read = (rel) => readFileSync(join(REPO_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
  const rootText = read('CLAUDE.md');
  const modes = (rootText.split(`\n${MODES_HEADING}\n`)[1] ?? '').split('\n## ')[0].replace(/\s+/g, ' ');
  const develop = read('workflows/develop/CLAUDE.md');
  const storeSection = (develop.split('\n## 11. A root in store mode\n')[1] ?? '').split('\n## ')[0].replace(/\s+/g, ' ');
  const beforeRun = (read('workflows/refine/CLAUDE.md').split('\n### Before the run\n')[1] ?? '').split('\n### ')[0].replace(/\s+/g, ' ');

  eq(rootText.split('\n').filter((line) => line === MODES_HEADING).length, 1, `the root CLAUDE.md holds the heading "${MODES_HEADING}" once`);
  for (const phrase of ['store-admin.mjs adopt --root <root>', 'Nothing switches a root back to file mode', 'while no run of the root is in flight',
    'A plan file that holds a fix block and every backlog file stay file plans']) {
    ok(modes.includes(phrase), `...and its section says "${phrase}"`);
  }
  ok(POINTER.test(storeSection) && storeSection.includes('`store-admin.mjs adopt` writes'), 'the develop guide\'s §11 names store-admin.mjs adopt and points to the section');
  ok(!develop.replace(/\s+/g, ' ').includes('no command switches a root to store mode'), '...and no longer says that no command switches a root');
  ok(POINTER.test(beforeRun), 'the refine guide\'s pre-launch steps point to the section');
}

section('the develop guide\'s setup check names the store answer file and the store steps, and its §0 step 3 the store=preview field');
{
  const develop = readFileSync(join(REPO_ROOT, 'workflows', 'develop', 'CLAUDE.md'), 'utf8').replace(/\r\n/g, '\n');
  const flat = develop.replace(/\s+/g, ' ');
  const setupStart = flat.indexOf('**The setup check.**');
  const setupCheck = setupStart < 0 ? '' : flat.slice(setupStart, flat.indexOf('Settle a run\'s policy in these steps.', setupStart));
  const stepThree = (develop.split('\n### Before the run\n')[1] ?? '').split('\n4. ')[0].split('\n3. ')[1]?.replace(/\s+/g, ' ') ?? '';
  for (const phrase of ['aipg-store.offer', 'store=preview', '`node <store-admin.mjs> preview --root <root>`', '`node <store-admin.mjs> move --root <root>`', '--store later']) {
    ok(setupCheck.includes(phrase), `the setup check paragraph holds "${phrase}"`);
  }
  ok(stepThree.includes('store=preview'), `§0 step 3 holds "store=preview" (${stepThree})`);
}
