// Simulator for Workflow engines — runs a real engine against SCRIPTED agent responses, with no model
// calls at all. Fast (milliseconds), free, and deterministic.
//
// WHY THIS IS POSSIBLE AT ALL. The harness routes control signals and never interprets
// content. So an engine's whole control plane is a pure function of what its agents return — feed it
// scripted returns and you can assert exactly what it does. That also bounds what these tests prove:
// they test the ENGINE, never the AGENTS. A prompt that is misleading, or a model that ignores it, is
// invisible here. Prompt quality is what the review loops are for.
//
// The engine is loaded as TEXT, not imported: `export const meta` is rewritten to a plain const (so it
// is no longer an ES module) and the body is wrapped in an async function with the harness globals
// injected as parameters — the same shape the real runtime uses. This is also why top-level `return`
// and `await` work in an engine but `node --check` rejects it.
//
// Two ways in. `runEngine` drives a run and throws what the engine throws (what the test files use).
// `runTrace` never throws and hands back the COMPLETE path — every call with its `seq` and fan-out
// group, the `phase()` sequence, and the terminal state, including for a run that died halfway. Both
// go through ONE loader (`execute`), so a runtime global cannot land in one wrap and not the other.
// The static readers at the bottom answer questions about an engine WITHOUT running it.

import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');

/** Removes the folder `path` and everything in it, and does nothing when it is gone. */
export const removeTree = (path) => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

const tempDirs = [];
// An exit handler, and not a line at the end of a test file, so a file that throws midway leaves no folder.
process.on('exit', () => { for (const dir of tempDirs.splice(0)) removeTree(dir); });

/** A new folder under os.tmpdir() whose name starts with `prefix`, removed when this process exits. */
export function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/**
 * The session's path with every folder that holds `aipg-plan-block` left out, since the session that runs the gate may
 * hold an enabled plugin's bin/ folder, and a test that reads `toolForm` puts its own launchers first.
 */
export const pathWithoutLaunchers = () => (process.env.PATH ?? '').split(delimiter)
  .filter((dir) => !existsSync(join(dir || '.', 'aipg-plan-block'))).join(delimiter);

/** `pathWithoutLaunchers()` with this checkout's bin/ folder first, so the launchers are on it. */
export const pathWithLaunchers = () => [join(REPO_ROOT, 'bin'), pathWithoutLaunchers()].join(delimiter);

/** The command rule of each launcher in bin/, in the order of `LAUNCHERS` in tools/plugin-access.mjs. */
export const COMMAND_RULES = ['Bash(aipg-plan-block:*)', 'Bash(aipg-plan-entry:*)', 'Bash(aipg-risk-check:*)', 'Bash(aipg-plan-pull:*)'];

/** `env` with its one PATH key `pathText`. Windows keeps the key in any case, so every other spelling is dropped. */
export const envWithPath = (env, pathText) => ({
  ...Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== 'PATH')),
  PATH: pathText,
});

// Every Workflow engine. gen-units.mjs is NOT here — it is ordinary Node (real imports, run directly),
// so it gets a real `node --check` in static.test.mjs instead.
export const ENGINES = [
  'workflows/develop/develop-cycle.mjs',
  'workflows/refine/refine-cycle.mjs',
  'workflows/audit/audit.mjs',
  'workflows/decide/decide-cycle.mjs',
  'workflows/docs/docs-cycle.mjs',
  'workflows/brainstorm/brainstorm-cycle.mjs',
  'workflows/investigate/investigate-cycle.mjs',
];

export const DWFB_PACKAGE = 'dynamic-workflow-bundler';

/** The dwfb folder a test reads: the one DWFB names when it is set, else the package installed in the repo. DWFB=none skips. */
export function dwfbRouteOf(env, repoRoot) {
  const installed = join(repoRoot, 'node_modules', DWFB_PACKAGE);
  return { skip: env === 'none', installed, folder: env ? resolve(env) : installed };
}

/** Each way to provide the dwfb a test needs, for the DWFB value `env`. */
export function dwfbRoutesOf(env, installed, pinned) {
  return env
    ? `Set DWFB to a dwfb checkout, or to the node_modules/${DWFB_PACKAGE} folder of a checkout where npm ci ran, which an export with no node_modules needs. Or unset DWFB to run the dwfb that npm ci installs in the repo root, or set DWFB=none to skip the check`
    : `Run npm ci in the repo root, which installs dwfb ${pinned} into ${installed}. Or set DWFB to a dwfb checkout, or to the node_modules/${DWFB_PACKAGE} folder of a checkout where npm ci ran, which an export with no node_modules needs. Or set DWFB=none to skip the check`;
}

// ---------------------------------------------------------------------------------------------
// Reporting — module-level so a test file just calls section()/ok() and run.mjs reads the tally.
// ---------------------------------------------------------------------------------------------
export const results = { passed: 0, failed: 0, failures: [] };
let currentFile = '(unknown)';
let currentSection = '';

export const setFile = (name) => { currentFile = name; currentSection = ''; };
export const section = (name) => { currentSection = name; console.log(`  ${name}`); };

export function ok(cond, msg) {
  if (cond) {
    results.passed++;
    console.log(`    ✓ ${msg}`);
  } else {
    results.failed++;
    process.exitCode = 1;   // a test file run alone has no run.mjs to set the exit code
    results.failures.push(`${currentFile} :: ${currentSection} :: ${msg}`);
    console.log(`    ✗ FAIL ${msg}`);
  }
}

export const eq = (actual, expected, msg) =>
  ok(actual === expected, `${msg} (got ${JSON.stringify(actual)})`);

// ---------------------------------------------------------------------------------------------
// The simulator
// ---------------------------------------------------------------------------------------------

// `respond` is either a function (label, prompt, callsSoFar) => response, or an object keyed by label
// PREFIX (longest match wins) whose values are responses or functions of the same shape.
//   undefined  -> the agent returns {}   (no script for this label)
//   null       -> the agent DIED         (what parallel()/pipeline() hand back on failure)
export function toResponder(respond) {
  if (typeof respond === 'function') return respond;
  const keys = Object.keys(respond || {}).sort((a, b) => b.length - a.length);
  return (label, prompt, calls) => {
    const k = keys.find((key) => label.startsWith(key));
    if (k === undefined) return undefined;
    const v = respond[k];
    return typeof v === 'function' ? v(label, prompt, calls) : v;
  };
}

/**
 * Load, wrap and drive an engine — THE one engine loader. It NEVER throws: the accumulators live here
 * and the engine body runs inside a try, so a run that dies halfway still hands back every call it made
 * up to that point. Catching in the caller instead would destroy exactly that record.
 * @returns the trace record; `terminal.kind === 'throw'` carries the failure (and `thrown` the Error).
 */
async function execute(enginePath, { args, respond = {}, budget } = {}) {
  // ---- Inputs ---------------------------------------------------------------------------------
  const responder = toResponder(respond);

  // ---- Accumulators (owned here so a throw cannot lose them) ------------------------------------
  const calls = [];
  const logs = [];
  const phases = [];
  const groups = [];

  // Fan-out context. AsyncLocalStorage rather than a synchronous set/restore, because the store has to
  // survive `await` and `.then()` boundaries inside a thunk (brainstorm's generator chains a `.then`),
  // and a plain variable would be clobbered by whichever concurrent branch ran last.
  const groupCtx = new AsyncLocalStorage();
  let nextGroupId = 0;

  const agent = async (prompt, opts = {}) => {
    const label = opts.label || '(unlabeled)';
    const r = responder(label, prompt, calls);
    const resp = r === undefined ? {} : r;
    calls.push({ seq: calls.length, label, prompt, opts, resp, group: groupCtx.getStore() ?? null });
    return resp;
  };

  const phase = (title) => { phases.push({ title: String(title), beforeCall: calls.length }); };
  const log = (m) => { logs.push(String(m)); };

  // Real contracts: parallel() is a barrier and turns a thrown thunk into null; pipeline() runs each
  // item through every stage independently, and a stage that throws drops that item to null.
  // Each fan-out opens ONE group and stamps every agent call underneath with its (id, item, stage).
  // Several calls may legitimately share one triple — audit.mjs loops its lenses sequentially inside a
  // single stage — so nothing here collapses or renumbers them.
  const parallel = async (thunks) => {
    const id = nextGroupId++;
    groups.push({ id, kind: 'parallel', items: thunks.length, stages: 1 });
    return Promise.all(thunks.map((f, item) => Promise.resolve()
      .then(() => groupCtx.run({ id, kind: 'parallel', item, stage: 0 }, f))
      .catch(() => null)));
  };
  const pipeline = async (items, ...stages) => {
    const id = nextGroupId++;
    groups.push({ id, kind: 'pipeline', items: items.length, stages: stages.length });
    return Promise.all(items.map(async (item, idx) => {
      let v = item;
      try {
        for (let stage = 0; stage < stages.length; stage++) {
          v = await groupCtx.run({ id, kind: 'pipeline', item: idx, stage }, () => stages[stage](v, item, idx));
        }
      } catch { return null; }
      return v;
    }));
  };

  // ---- Run --------------------------------------------------------------------------------------
  let out;
  let thrown = null;
  let terminal = { kind: 'return', status: '', message: '' };
  try {
    const src = readFileSync(isAbsolute(enginePath) ? enginePath : `${REPO_ROOT}/${enginePath}`, 'utf8')
      .replace('export const meta', 'const meta');
    out = await new Function(
      'agent', 'parallel', 'pipeline', 'phase', 'log', 'args', 'budget', 'workflow',
      'return (async()=>{' + src + '})()',
    )(
      agent, parallel, pipeline, phase, log, args,
      budget || { total: null, spent: () => 0, remaining: () => Infinity }, null,
    );
    terminal = { kind: 'return', status: out?.status ?? '', message: '' };
  } catch (e) {
    thrown = e;
    terminal = { kind: 'throw', status: '', message: e?.message ?? String(e) };
  }

  // ---- Output -----------------------------------------------------------------------------------
  return {
    out,
    calls,
    logs,
    phases,
    groups,
    terminal,
    // The Error itself, so runEngine rethrows the original rather than a lookalike.
    thrown,
    labels: calls.map((c) => c.label),
    /** full prompt text of the first call whose label starts with `prefix` */
    prompt: (prefix) => calls.find((c) => c.label.startsWith(prefix))?.prompt || '',
    /** every call whose label starts with `prefix` */
    byLabel: (prefix) => calls.filter((c) => c.label.startsWith(prefix)),
  };
}

/**
 * Run an engine against scripted agents. Throws whatever the engine throws.
 * @param {string} enginePath  repo-relative, e.g. 'workflows/develop/develop-cycle.mjs', or absolute for a copy outside the checkout
 * @param {object} o
 * @param {object} o.args      the args the engine sees
 * @param {object|function} o.respond  scripted agent returns (see toResponder)
 * @param {object} [o.budget]  overrides the default unlimited budget
 * @returns {{out:any, calls:Array, logs:string[], labels:string[], prompt:function, byLabel:function}}
 *          plus everything runTrace adds (phases, groups, terminal).
 */
export async function runEngine(enginePath, opts = {}) {
  const record = await execute(enginePath, opts);
  if (record.terminal.kind === 'throw') throw record.thrown;
  return record;
}

/**
 * Run an engine and hand back the COMPLETE trace — including for a run that throws. NEVER throws.
 * Same args as runEngine, and everything runEngine returns, plus:
 *   calls[i].seq    0-based call index
 *   calls[i].group  null outside a fan-out, else { id, kind: 'parallel'|'pipeline', item, stage }.
 *                   Several calls may share one (id, item, stage) triple — audit.mjs loops its lenses
 *                   sequentially inside one stage. Tell sequential repeats from concurrency by `item`.
 *   phases          [{ title, beforeCall }], beforeCall = the seq the NEXT agent call will take.
 *                   An EMPTY list is CORRECT for an engine that carries its phase on opts.phase and
 *                   never calls phase() (audit.mjs) — not a tracing failure.
 *   groups          one entry per fan-out: { id, kind, items, stages }
 *   terminal        { kind: 'return'|'throw', status, message }. On a throw `out` is undefined and
 *                   `status` is '', but every call made BEFORE the throw is still in `calls`.
 */
export const runTrace = (enginePath, opts = {}) => execute(enginePath, opts);

/** Run an engine expecting it to THROW; returns the message, or '' if it did not throw. */
export async function throwsWith(enginePath, opts) {
  const { terminal } = await execute(enginePath, opts);
  return terminal.kind === 'throw' ? terminal.message : '';
}

// ---------------------------------------------------------------------------------------------
// Static readers — facts about an engine from its SOURCE TEXT, without running it.
// ---------------------------------------------------------------------------------------------

/**
 * Read the string literal at/after `fromIndex`, stopping at the first `${` or at the closing quote,
 * whichever comes first. Stopping at the interpolation is what makes NESTED templates safe: audit.mjs's
 * review label nests a template inside a ternary inside a template, and a reader hunting for the closing
 * backtick would run straight past it.
 * @returns {{text:string, interpolated:boolean}}  text is '' when there is no literal there at all.
 */
function leadingLiteral(src, fromIndex) {
  let i = fromIndex;
  while (i < src.length && /\s/.test(src[i])) i++;
  const quote = src[i];
  if (quote !== "'" && quote !== '"' && quote !== '`') return { text: '', interpolated: false };

  let text = '';
  for (i++; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\') { text += src[i + 1] ?? ''; i++; continue; }
    if (ch === quote) return { text, interpolated: false };
    if (quote === '`' && ch === '$' && src[i + 1] === '{') return { text, interpolated: true };
    text += ch;
  }
  return { text, interpolated: false };
}

/** The named object literal, evaluated. Safe: `meta` purity is gated by static.test.mjs, and
 *  HALT_STATUS is a literal map. Returns null when the engine has no such block. */
function literalBlock(src, name) {
  const m = src.match(new RegExp(`(?:export )?const ${name} = (\\{[\\s\\S]*?\\n\\});`));
  return m ? new Function('return (' + m[1] + ')')() : null;
}

/** The evaluated `meta` object (name, description, whenToUse, phases), or null. */
export const readMeta = (src) => literalBlock(src, 'meta');

/** The evaluated HALT_STATUS map — `{}` for an engine that has none (most of them). */
export const readHaltStatus = (src) => literalBlock(src, 'HALT_STATUS') ?? {};

/**
 * The static label prefixes — the engine's ROLES — in source order, deduped.
 * THE RULE: take the label literal's text up to the first `${` or the closing quote, then trim any
 * trailing run of `[\s:/]`. A literal cut at an interpolation first loses a trailing bare `r` (the round
 * marker), so `develop ${p.id} r${round}` -> `develop` and `curate:r${rounds}` -> `curate`. `-` is NOT in
 * the trim set, which is what leaves `plan-critic` / `criteria-critic` / `final-sweep` intact.
 */
export function readRoles(src) {
  const roles = [];
  const re = /\blabel:\s*/g;
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    const lit = leadingLiteral(src, m.index + m[0].length);
    if (!lit.text) continue;                                   // no static prefix to report
    const bare = lit.interpolated ? lit.text.replace(/([\s:/])r$/, '$1') : lit.text;
    const role = bare.replace(/[\s:/]+$/, '');
    if (role && !roles.includes(role)) roles.push(role);
  }
  return roles;
}

/** What an interpolated value is shown as in a `template`. ASCII on purpose: `…` is what a TRUNCATED
 *  label ends in, and a reader must be able to tell "a value goes here" from "the text was cut". */
export const INTERP = '...';

/**
 * Skip the balanced `${ … }` whose `$` sits at `i`; returns the index just past its `}`.
 * A brace counter alone is not enough. develop-cycle's runOnly throw interpolates
 * `${unknown.map((id) => `"${id}"`).join(', ')}` — a template nested inside an arrow function inside the
 * interpolation — so the scanner tracks a STACK of contexts (code / each string quote) and re-enters code
 * on a nested `${`. Counting braces alone stops at the inner template's `}` and spills its tail into the
 * message; skipping to the next backtick stops at the inner one and does the same.
 */
function skipInterpolation(src, i) {
  const stack = ['code'];
  i += 2;                                        // past the `${`
  while (i < src.length && stack.length) {
    const top = stack[stack.length - 1];
    const ch = src[i];
    if (top === 'code') {
      if (ch === '{') stack.push('code');
      else if (ch === '}') stack.pop();
      else if (ch === "'" || ch === '"' || ch === '`') stack.push(ch);
    } else if (ch === '\\') i++;
    else if (ch === top) stack.pop();
    else if (top === '`' && ch === '$' && src[i + 1] === '{') { stack.push('code'); i++; }
    i++;
  }
  return i;
}

/**
 * The WHOLE message literal at `fromIndex`, with each interpolation rendered as `INTERP`.
 * `leadingLiteral` deliberately stops at the first `${` because its text is the KEY a runtime message is
 * matched against (`startsWith`), and that key must stay a literal prefix. This is the DISPLAY form, and
 * the two are not interchangeable: keying on this would never match, and labelling from the key throws
 * away every static word after the first interpolation — which is how a node came to read `plan id(s) [`
 * when the message goes on to say what is wrong with them.
 * @returns {string} '' when there is no literal there, or the literal never closes.
 */
function fullLiteral(src, fromIndex) {
  let i = fromIndex;
  while (i < src.length && /\s/.test(src[i])) i++;
  const quote = src[i];
  if (quote !== "'" && quote !== '"' && quote !== '`') return '';

  let text = '';
  for (i++; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\') { text += src[i + 1] ?? ''; i++; continue; }
    if (ch === quote) return text;
    if (quote === '`' && ch === '$' && src[i + 1] === '{') {
      i = skipInterpolation(src, i) - 1;        // -1: the for-loop's i++ lands on the next character
      text += INTERP;
      continue;
    }
    text += ch;
  }
  return '';                                     // unterminated: report nothing rather than a guess
}

/**
 * Every `throw new Error(` site: `[{ line, prefix, template }]`, line 1-based.
 * A message that STARTS with an interpolation yields `prefix: ''` and is still RETURNED — dropping it
 * would read as "this site is covered" to anything counting sites against the source.
 *
 * TWO forms of one message, for two jobs that pull in opposite directions:
 *   `prefix`   — the literal head, for KEYING a runtime message to its site (`message.startsWith`).
 *   `template` — the whole message with values as `INTERP`, for DISPLAY. Never key on it.
 */
export function readThrows(src) {
  const NEEDLE = 'throw new Error(';
  const sites = [];
  for (let i = src.indexOf(NEEDLE); i !== -1; i = src.indexOf(NEEDLE, i + NEEDLE.length)) {
    sites.push({
      line: src.slice(0, i).split('\n').length,
      prefix: leadingLiteral(src, i + NEEDLE.length).text,
      template: fullLiteral(src, i + NEEDLE.length),
    });
  }
  return sites;
}

/** The source with string literals, comments and regex bodies blanked, length and newlines kept, so indices
 *  still line up. Template interpolations stay code, since `${x}` is a real read of x. */
export const maskNonCode = (src) => {
  const out = src.split('');
  const stack = [];
  const blank = (a, b) => { for (let k = a; k < b && k < out.length; k++) if (out[k] !== '\n') out[k] = ' '; };
  const prevSig = (at) => { let k = at - 1; while (k >= 0 && /\s/.test(src[k])) k--; return k >= 0 ? src[k] : ''; };
  let i = 0;
  while (i < src.length) {
    const top = stack[stack.length - 1];
    const ch = src[i];
    if (top === 'line') { if (ch === '\n') stack.pop(); else out[i] = ' '; i++; continue; }
    if (top === 'block') { if (ch === '*' && src[i + 1] === '/') { blank(i, i + 2); stack.pop(); i += 2; continue; } if (ch !== '\n') out[i] = ' '; i++; continue; }
    if (top === "'" || top === '"' || top === '`' || top === 'regex' || top === 'class') {
      if (ch === '\\') { blank(i, i + 2); i += 2; continue; }                                  // escape: consume the pair
      if (top === '`' && ch === '$' && src[i + 1] === '{') { stack.push('code'); blank(i, i + 2); i += 2; continue; }
      if (top === 'regex' && ch === '[') { stack.push('class'); out[i] = ' '; i++; continue; }  // a / inside [...] is literal
      const closer = top === 'regex' ? '/' : top === 'class' ? ']' : top;
      if (ch === closer) { stack.pop(); out[i] = ' '; i++; continue; }
      if (ch !== '\n') out[i] = ' ';
      i++; continue;
    }
    if (ch === '/' && src[i + 1] === '/') { stack.push('line'); blank(i, i + 2); i += 2; continue; }
    if (ch === '/' && src[i + 1] === '*') { stack.push('block'); blank(i, i + 2); i += 2; continue; }
    // Regex-vs-division: a `/` opens a literal only where a value cannot already have ended. Without
    // this, `.replace(/\\/g, '/')` leaves an unbalanced quote and the rest of the file reads as string.
    if (ch === '/' && !/[\w)\]$]/.test(prevSig(i))) { stack.push('regex'); out[i] = ' '; i++; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { stack.push(ch); out[i] = ' '; i++; continue; }
    if (ch === '}' && top === 'code') { stack.pop(); out[i] = ' '; i++; continue; }             // closes a ${…}
    i++;
  }
  return out.join('');
};
