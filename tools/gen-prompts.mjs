// tools/gen-prompts.mjs — the prompt every agent role receives, snapshotted per engine.
//
// Runs each engine's flow scenarios (tools/flows/<name>.flow.mjs) through tests/harness.mjs and keeps one
// copy of every distinct prompt variant: same role, schema and text once the item id, every 8-hex-digit hash
// and every number are masked, so a variant repeated per block or per round appears once. An edit meant for
// one mode or round that also changes another then shows in the git diff under the variant it leaked into.
// The suite fails while a snapshot is stale, the way it does for FLOW.md. A write run and a --check run also print the
// character count of each role's largest prompt beside its budget in tests/prompt-budgets.json, and the suite fails
// while a count exceeds its budget, so each growth of a prompt past its budget is a reviewed edit to that file.
// A removed prompt line is a line that a prompt block of a commit's snapshot holds and no prompt block of the
// rendered snapshot holds. The comparison is by line, so a variant whose every line another variant still holds
// removes none. A snapshot shows the first call of each variant, so a line holding a number, a hash or an item id
// also counts when a table edit changes that first call. A write run and a --check run print the count since HEAD
// when it is above 0.
//
//   node tools/gen-prompts.mjs [<name>...]                        # write tests/snapshots/<name>.prompts.md
//   node tools/gen-prompts.mjs [<name>...] --check                # write nothing; exit 1 naming stale snapshots
//   node tools/gen-prompts.mjs [<name>...] --removed-since <rev>  # write nothing; list each removed prompt line
//   node tools/gen-prompts.mjs <name> --dump <file>               # every distinct (prompt, schema) as JSON, to diff a refactor
//
// Ordinary Node, not an engine: real imports, `node --check` applies.

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REPO_ROOT, readRoles, runTrace } from '../tests/harness.mjs';
import { loadSpecs } from './gen-flows.mjs';

const snapshotRel = (name) => `tests/snapshots/${name}.prompts.md`;
export const snapshotPath = (name) => join(REPO_ROOT, snapshotRel(name));
// The develop snapshot alone is megabytes, past spawnSync's 1 MiB default.
const GIT_MAX_BUFFER = 256 * 1024 * 1024;
const USAGE = 'usage: node tools/gen-prompts.mjs [<name>...] [--check] | [<name>...] --removed-since <rev> | <name> --dump <file>';
// Hand-edited, unlike the generated snapshots, so it sits outside tests/snapshots/.
export const BUDGET_PATH = join(REPO_ROOT, 'tests', 'prompt-budgets.json');

/** The budgets file as `{ <spec name>: { <role>: <max chars> } }`. Throws naming the file when it does not parse. */
export function readBudgets(path = BUDGET_PATH) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`cannot read the prompt budgets at ${path}: ${e.message}`);
  }
}

/** The character count of each role's largest prompt, as a Map in the order each role first speaks. */
export function roleSizes(calls) {
  const sizes = new Map();
  for (const c of calls) sizes.set(c.role, Math.max(sizes.get(c.role) ?? 0, c.prompt.length));
  return sizes;
}

/** Each way a spec's role sizes break its budgets: a role over its budget, a role with none, a budget no role uses. */
export function budgetProblems(name, sizes, budgets) {
  const own = budgets?.[name] ?? {};
  const problems = [];
  for (const [role, chars] of sizes) {
    const budget = own[role];
    if (!Number.isInteger(budget)) problems.push(`${name} ${role}: ${chars} chars and no whole-number budget`);
    else if (chars > budget) problems.push(`${name} ${role}: ${chars} chars, over its budget of ${budget} by ${chars - budget}`);
  }
  for (const role of Object.keys(own)) {
    if (!sizes.has(role)) problems.push(`${name} ${role}: a budget for a role no scenario of ${name} sends`);
  }
  return problems;
}

/**
 * Every agent call across the spec's scenarios, in scenario order, tagged with its role. Throws when the engine
 * throws a SyntaxError before its first agent call or no scenario reaches an agent call, so a broken engine
 * cannot pass for an empty snapshot.
 */
export async function collectCalls(spec) {
  const roles = readRoles(readFileSync(resolve(REPO_ROOT, spec.engine), 'utf8'));
  const roleOf = (label) => roles.filter((r) => label.startsWith(r)).sort((a, b) => b.length - a.length)[0] ?? label;
  const calls = [];
  for (const scenario of spec.scenarios) {
    const trace = await runTrace(spec.engine, scenario);
    // A SyntaxError before the first call is fatal, whether from parsing or from the engine body such as JSON.parse of an arg.
    // Other throws before the first call are by design, such as an args check.
    if (trace.thrown instanceof SyntaxError && trace.calls.length === 0) {
      throw new Error(`${spec.engine} threw a SyntaxError before its first agent call in scenario "${scenario.name}": ${trace.thrown.message}`);
    }
    for (const c of trace.calls) {
      calls.push({ scenario: scenario.name, label: c.label, role: roleOf(c.label), prompt: c.prompt, schema: JSON.stringify(c.opts.schema ?? null, null, 2) });
    }
  }
  if (calls.length === 0) throw new Error(`no scenario of ${spec.name} made an agent call to ${spec.engine}, so there is no prompt to snapshot`);
  return calls;
}

/** A fence longer than any tilde run inside the text, so a prompt holding its own fences stays one block. */
function fence(text) {
  const longest = Math.max(0, ...[...text.matchAll(/~+/g)].map((m) => m[0].length));
  return '~'.repeat(Math.max(4, longest + 1));
}

const PER_BLOCK_HASH = /\b[0-9a-f]{8}\b/g;

/** A call's variant key: its role, its schema, and its prompt with the item id, every hash and every number masked. */
function variantKey(c) {
  const item = c.label.slice(c.role.length).replace(/[\s:/]+r\d+$/, '').replace(/^[\s:/]+/, '').trim();
  const itemMasked = item ? c.prompt.split(item).join('<item>') : c.prompt;
  // An engine's fnv1a hash differs per block. An all-digit hash also matches the number mask, so both use N.
  const masked = itemMasked.replace(PER_BLOCK_HASH, 'N').replace(/\d+/g, 'N');
  return `${c.role}\u0000${c.schema}\u0000${masked}`;
}

/** The snapshot document: the first call of every distinct prompt variant, in scenario order. */
export function renderSnapshot(spec, calls) {
  const firsts = new Map();
  const schemaIndex = new Map();
  const variantCount = new Map();
  for (const c of calls) {
    const key = variantKey(c);
    if (firsts.has(key)) continue;
    const perRole = schemaIndex.get(c.role) ?? new Map();
    if (!perRole.has(c.schema)) perRole.set(c.schema, perRole.size + 1);
    schemaIndex.set(c.role, perRole);
    variantCount.set(c.role, (variantCount.get(c.role) ?? 0) + 1);
    firsts.set(key, { ...c, schemaNo: perRole.get(c.schema), variantNo: variantCount.get(c.role) });
  }
  const entries = [...firsts.values()];

  const out = [
    `# ${spec.name} prompt snapshot`,
    '',
    `Generated by \`node tools/gen-prompts.mjs ${spec.name}\` from \`tools/flows/${spec.name}.flow.mjs\`. Each entry is one`,
    'distinct prompt an agent role receives, first seen in the scenario named. `--check` fails the suite while',
    'this file is stale.',
    '',
    '| Role | Variant | Schema | Prompt chars | First scenario |',
    '|---|---|---|---|---|',
    ...entries.map((e) => `| ${e.role} | ${e.variantNo} | ${e.schemaNo} | ${e.prompt.length} | ${e.scenario.replace(/\|/g, '\\|')} |`),
    '',
  ];
  for (const e of entries) {
    const pf = fence(e.prompt);
    const sf = fence(e.schema);
    out.push(`## ${e.role} · variant ${e.variantNo} · schema ${e.schemaNo}`, '', `\`${e.label}\` in "${e.scenario}"`, '', `${pf}text`, e.prompt, pf, '', `${sf}json`, e.schema, sf, '');
  }
  return out.join('\n');
}

/** The lines inside the prompt blocks of a snapshot text, with trailing white space cut and empty lines left out. */
function promptLines(text) {
  const lines = [];
  let closing = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (closing === null) {
      closing = /^(~{4,})text$/.exec(line)?.[1] ?? null;
      continue;
    }
    if (line === closing) closing = null;
    else if (line !== '') lines.push(line);
  }
  return lines;
}

/** Each prompt line the old snapshot text holds and the new one lacks, once, in the old text's order. */
export function removedPromptLines(oldText, newText) {
  const kept = new Set(promptLines(newText));
  return [...new Set(promptLines(oldText))].filter((line) => !kept.has(line));
}

/**
 * The snapshot of spec `name` at commit `rev` of the git folder `repo`: `{ kind: 'text', text }`, `{ kind: 'missing' }`
 * when that commit holds none, or `{ kind: 'error', reason }` when git cannot read the commit or the folder.
 */
export function readSnapshotAt(repo, rev, name) {
  const git = (args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: GIT_MAX_BUFFER });
  const cause = (r) => r.error?.message ?? (r.stderr.trim().split('\n')[0] || `exit ${r.status}`);
  const commit = git(['rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`]);
  if (commit.error || commit.status !== 0) return { kind: 'error', reason: `git cannot read the commit ${rev} in ${repo}: ${cause(commit)}` };
  // The ./ form resolves the path from `repo`, which may sit below the top of its work tree.
  const object = git(['rev-parse', '--verify', '--quiet', `${commit.stdout.trim()}:./${snapshotRel(name)}`]);
  if (object.error) return { kind: 'error', reason: `git cannot run in ${repo}: ${cause(object)}` };
  if (object.status !== 0) return { kind: 'missing' };
  const blob = git(['cat-file', 'blob', object.stdout.trim()]);
  if (blob.error || blob.status !== 0) return { kind: 'error', reason: `git cannot read ${snapshotRel(name)} at ${rev} in ${repo}: ${cause(blob)}` };
  return { kind: 'text', text: blob.stdout };
}

/**
 * The line a write run or a --check run prints below a snapshot's status line, from the `readSnapshotAt` result for
 * HEAD and the rendered snapshot, or null when it prints none.
 */
export function removedSinceHeadLine(committed, text) {
  // A git failure stays silent, since a write run or a --check run also works in a folder with no .git, such as an export.
  if (committed.kind !== 'text') return null;
  const count = removedPromptLines(committed.text, text).length;
  return count > 0 ? `  removed since HEAD: ${count} prompt line(s), which --removed-since HEAD lists` : null;
}

/** The lines `--removed-since <rev>` prints for one snapshot, from a `readSnapshotAt` result of kind text or missing. */
export function removedSinceReport(rel, rev, old, newText) {
  if (old.kind === 'missing') return [`${rel}: no snapshot at ${rev}`];
  const removed = removedPromptLines(old.text, newText);
  return [`${rel}: ${removed.length} prompt line(s) removed since ${rev}`, ...removed.map((line) => `  ${line}`)];
}

/** For `--removed-since`: each spec's removed prompt lines since `rev`, printed. Writes nothing. Returns the exit code. */
async function printRemovedSince(specs, rev) {
  for (const spec of specs) {
    const old = readSnapshotAt(REPO_ROOT, rev, spec.name);
    if (old.kind === 'error') {
      console.error(old.reason);
      return 1;
    }
    const newText = old.kind === 'text' ? renderSnapshot(spec, await collectCalls(spec)) : null;
    for (const line of removedSinceReport(snapshotRel(spec.name), rev, old, newText)) console.log(line);
  }
  return 0;
}

async function main(argv) {
  // Input
  const at = argv.indexOf('--dump');
  const dumpTo = at === -1 ? null : argv[at + 1];
  const sinceAt = argv.indexOf('--removed-since');
  const since = sinceAt === -1 ? null : argv[sinceAt + 1];
  const rest = argv.filter((_, i) => ![at, sinceAt].some((flag) => flag !== -1 && (i === flag || i === flag + 1)));
  const check = rest.includes('--check');
  const names = rest.filter((a) => !a.startsWith('--'));
  const unknown = rest.filter((a) => a.startsWith('--') && a !== '--check');
  const badDump = at !== -1 && (!dumpTo || dumpTo.startsWith('--') || check || names.length !== 1);
  const badSince = sinceAt !== -1 && (!since || since.startsWith('--') || check || at !== -1);
  if (unknown.length || badDump || badSince) {
    console.error(USAGE);
    return 1;
  }
  const specs = await loadSpecs(names);
  if (since !== null) return printRemovedSince(specs, since);
  const budgets = dumpTo ? null : readBudgets();

  // Process
  const stale = [];
  for (const spec of specs) {
    const calls = await collectCalls(spec);
    if (dumpTo) {
      const seen = new Set();
      const distinct = calls.filter((c) => !seen.has(c.prompt + c.schema) && seen.add(c.prompt + c.schema));
      writeFileSync(dumpTo, `${JSON.stringify(distinct, null, 1)}\n`);
      console.log(`dumped ${distinct.length} distinct call(s) of ${spec.name} to ${dumpTo}`);
      continue;
    }
    const text = renderSnapshot(spec, calls);
    const path = snapshotPath(spec.name);
    let current = null;
    try { current = readFileSync(path, 'utf8'); } catch { current = null; }
    const rel = snapshotRel(spec.name);
    if (check) {
      if (current !== text) stale.push(rel);
      console.log(`${current === text ? 'fresh' : 'STALE'}    ${rel}`);
    } else if (current === text) {
      console.log(`unchanged ${rel}`);
    } else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      console.log(`wrote    ${rel}`);
    }
    const removedLine = removedSinceHeadLine(readSnapshotAt(REPO_ROOT, 'HEAD', spec.name), text);
    if (removedLine) console.log(removedLine);
    const sizes = roleSizes(calls);
    for (const [role, chars] of sizes) console.log(`  ${role}: ${chars} chars, budget ${budgets?.[spec.name]?.[role] ?? 'none'}`);
    for (const problem of budgetProblems(spec.name, sizes, budgets)) console.log(`  BUDGET ${problem}`);
  }

  // Output
  if (stale.length) {
    console.error(`\n${stale.length} stale prompt snapshot(s): ${stale.join(', ')} — run \`node tools/gen-prompts.mjs\` and commit the result.`);
    return 1;
  }
  return 0;
}

// Realpath both sides, as gen-flows does. A link in the script path otherwise makes the CLI a silent no-op.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

if (invokedDirectly) {
  let code = 0;
  try {
    code = await main(process.argv.slice(2));
  } catch (e) {
    console.error(e?.message ?? String(e));
    code = 1;
  }
  process.exit(code);
}
