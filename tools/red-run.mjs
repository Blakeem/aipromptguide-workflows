// tools/red-run.mjs: the red-run recipe of tests/CLAUDE.md section 6 as one command. Each run exports one tree of
// the repo into a new temporary folder, copies named paths of the working tree over the export, applies at most one
// mutant, builds the engines when a copied path or the mutant's file lies under workflows/ or is dwfb.config.mjs,
// runs the export's suite and judges the run. With a mutants file it first runs the export with no mutant once for
// each filter of the selected mutants, under a `baseline` header in the log and built when a mutant of that filter
// builds. When that run fails, each mutant of its filter is BROKEN with no export, since a red run the mutant did not
// cause proves nothing.
//
//   node tools/red-run.mjs --tree <index|working|rev> --log <file> [--mutants <json file>] [--only <n,...>]
//                          [--copy <path,...>] [--filter <name>] [--expect <text>] [--keep] [--repo <folder>]
//
// It writes nothing in the repo's working tree or index. `--tree working` takes its tree through a copy of the
// index, which adds blobs to the object store. Each run but a baseline run prints `<verdict> <position>/<count>
// <label>: <detail>`, and every run appends a header line and its output to the log. Exit 0 when every run but a
// baseline run is red, 1 when such a run is BROKEN, GREEN or UNEXPECTED or a failure stops the invocation, and 2
// when no run started, such as for a usage error or a git call that fails while the tree is resolved, with the
// reason on stderr. `--help` or `-h` anywhere in the arguments prints the usage on stdout and exits 0. tools/CLAUDE.md
// holds the contract.

import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EXIT = { ok: 0, problems: 1, usage: 2 };
const VERDICT = { broken: 'BROKEN', green: 'GREEN', unexpected: 'UNEXPECTED', red: 'red' };
const DEFAULT_REPO = fileURLToPath(new URL('..', import.meta.url));
const DWFB_FOLDER = 'node_modules/dynamic-workflow-bundler';
const DWFB_BIN = 'bin/dwfb.js';
const SUITE = 'tests/run.mjs';
const BUILD_ROOT = 'workflows';
const BUILD_CONFIG = 'dwfb.config.mjs';
// The summary line and the failure lines tests/run.mjs prints for a failed run.
const FAILED_PREFIX = 'FAILED — ';
const FAILURE_PREFIX = '  ✗ ';
const DETAIL_FAILURES = 3;
export const EXPORT_PREFIX = 'aipg-red-run-export-';
export const WORK_PREFIX = 'aipg-red-run-index-';
const VALUE_FLAGS = ['--tree', '--log', '--mutants', '--only', '--copy', '--filter', '--expect', '--repo'];
const FLAGS = [...VALUE_FLAGS, '--keep'];
const HELP_FLAGS = ['--help', '-h'];
const MUTANT_REQUIRED = ['file', 'from', 'to'];
const MUTANT_OPTIONAL = ['name', 'filter', 'expect'];
// A full suite run prints far more than the default child buffer holds.
const MAX_BUFFER = 256 * 1024 * 1024;
// A child process on Windows may hold a handle in the export for a moment after it exits.
const REMOVE_OPTIONS = { recursive: true, force: true, maxRetries: 5 };

const USAGE = `usage: node tools/red-run.mjs --tree <index|working|rev> --log <file> [--mutants <json file>] [--only <n,...>]
                         [--copy <path,...>] [--filter <name>] [--expect <text>] [--keep] [--repo <folder>]
  --tree    index (the staging area), working (the working tree, untracked files included), or a commit, tree or HEAD.
  --log     the file each run is appended to.
  --mutants a JSON array of mutants {"file", "from", "to"} with the optional "name", "filter" and "expect". Each
            mutant is one run, and "from" must occur once in the export's copy of "file". With no file, one run
            with no mutant. A mutants file first runs the export with no mutant for each filter of its selected
            mutants, and a failed run with no mutant makes the mutants of that filter BROKEN.
  --only    the positions, counted from 1, of the mutants to run.
  --copy    files or folders of the working tree copied over the export before the mutant is applied.
  --filter  the one filter tests/run.mjs takes. --expect is a text one failure line must hold for a red run.
  --keep    keeps each export folder and prints its path. --repo defaults to the repo that holds this script.
  --help    prints this text on stdout and exits 0 wherever it stands, as -h does.
  Each run ends BROKEN, GREEN, UNEXPECTED or red. Exit 0 when every run but a run with no mutant of a mutants
  file is red, 1 otherwise, 2 when no run started, such as for a usage error.`;

const firstLine = (s) => String(s).split('\n')[0].trim();
const lastLine = (s) => String(s).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
// A file system that folds case, as on Windows, reaches workflows/ through Workflows/ too, so that path builds.
// dwfb reads the build config at the export's root, so a changed config builds too.
const isBuildInput = (path) => {
  const folded = path.toLowerCase();
  return folded === BUILD_ROOT || folded.startsWith(`${BUILD_ROOT}/`) || folded === BUILD_CONFIG;
};

function git(top, args, env = {}) {
  const r = spawnSync('git', ['-C', top, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER });
  if (r.error) throw new Error(`cannot run git in ${top}: ${r.error.message}`);
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
}

/** The trimmed stdout of a git command, or an error naming the command and git's first stderr line. */
function mustGit(top, args, env = {}) {
  const r = git(top, args, env);
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed in ${top}: ${firstLine(r.stderr) || `exit ${r.code}`}`);
  return r.stdout.trim();
}

/**
 * { help: true } when any argument is a help flag, as store-admin.mjs reads --help. Else the flag values, each null
 * when absent, and keep, or an error naming the bad argument.
 */
function parseArgs(argv) {
  const values = Object.fromEntries(VALUE_FLAGS.map((flag) => [flag, null]));
  let keep = false;
  if (argv.some((arg) => HELP_FLAGS.includes(arg))) return { help: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (arg === '--keep') {
      if (keep) throw new Error(`--keep is given twice\n${USAGE}`);
      keep = true;
    } else if (VALUE_FLAGS.includes(arg)) {
      if (values[arg] !== null) throw new Error(`${arg} is given twice\n${USAGE}`);
      // Only a flag name reads as a missing value, so an --expect text such as "--only needs --mutants" is kept.
      if (value === undefined || value === '' || FLAGS.includes(value)) throw new Error(`${arg} takes a value\n${USAGE}`);
      values[arg] = value;
      i++;
    } else throw new Error(`unknown argument "${arg}"\n${USAGE}`);
  }
  for (const flag of ['--tree', '--log']) if (values[flag] === null) throw new Error(`${flag} is required\n${USAGE}`);
  if (values['--only'] !== null && values['--mutants'] === null) throw new Error(`--only needs --mutants\n${USAGE}`);
  return { ...values, keep };
}

/** `path` relative to the repo root with forward slashes, or an error when it is absolute or leaves the repo. */
function repoRelative(path, what) {
  const slashed = path.replace(/\\/g, '/');
  const normal = posix.normalize(slashed).replace(/\/$/, '');
  // win32 also reads a leading / as absolute, and a drive with no slash, such as C:a, names that drive's current folder.
  if (win32.isAbsolute(path) || /^[A-Za-z]:/.test(path)) throw new Error(`${what} "${path}" is absolute. Name a path inside the repo`);
  if (normal === '..' || normal.startsWith('../')) throw new Error(`${what} "${path}" leaves the repo through ..`);
  if (normal === '.' || normal === '') throw new Error(`${what} "${path}" names the repo root. Name a path inside the repo`);
  return normal;
}

/** One mutant of the file, checked, with its file made repo-relative and its JSON text kept for the log. */
function checkMutant(mutant, position, file) {
  const where = `mutant ${position} of --mutants ${file}`;
  if (mutant === null || typeof mutant !== 'object' || Array.isArray(mutant)) throw new Error(`${where} is no object`);
  const unknown = Object.keys(mutant).filter((key) => !MUTANT_REQUIRED.includes(key) && !MUTANT_OPTIONAL.includes(key));
  if (unknown.length) throw new Error(`${where} holds the unknown key "${unknown.join('", "')}". Its keys are ${[...MUTANT_REQUIRED, ...MUTANT_OPTIONAL].join(', ')}`);
  for (const key of MUTANT_REQUIRED) if (typeof mutant[key] !== 'string') throw new Error(`${where} needs the string "${key}"`);
  for (const key of MUTANT_OPTIONAL) {
    if (key in mutant && (typeof mutant[key] !== 'string' || mutant[key] === '')) throw new Error(`${where} holds a "${key}" that is no nonempty string`);
  }
  if (mutant.from === '') throw new Error(`${where} holds an empty "from"`);
  if (mutant.from === mutant.to) throw new Error(`${where} holds the same "from" and "to"`);
  return { ...mutant, file: repoRelative(mutant.file, `the file of ${where}`), position, json: JSON.stringify(mutant) };
}

/** The checked mutants of the --mutants file, or an error naming why the file holds no valid array. */
function readMutants(file) {
  let text = '';
  let list = null;
  try { text = readFileSync(file, 'utf8'); } catch (err) { throw new Error(`--mutants ${file} cannot be read: ${err.message}`); }
  try { list = JSON.parse(text); } catch (err) { throw new Error(`--mutants ${file} is no JSON: ${err.message}`); }
  if (!Array.isArray(list) || list.length === 0) throw new Error(`--mutants ${file} holds no array of mutants`);
  return list.map((mutant, i) => checkMutant(mutant, i + 1, file));
}

/** The --only positions in ascending order, or an error for a position outside the file's mutants. */
function readOnly(value, count) {
  if (!/^\d+(?:,\d+)*$/.test(value)) throw new Error(`--only takes positions counted from 1, such as 1,3, got "${value}"`);
  const positions = [...new Set(value.split(',').map(Number))].sort((a, b) => a - b);
  const outside = positions.filter((p) => p < 1 || p > count);
  if (outside.length) throw new Error(`--only names position ${outside.join(', ')}, outside the ${count} mutant(s) of the --mutants file`);
  return positions;
}

/** The repo's top folder, or an error when `repo` is no git work tree. */
function repoTop(repo) {
  const r = spawnSync('git', ['-C', repo, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error || r.status !== 0) throw new Error(`--repo ${repo} is no git work tree: ${firstLine(r.stderr) || r.error?.message}`);
  return r.stdout.trim();
}

/** The caller's DWFB folder when set and not `none`, else the repo's installed one, checked for its dwfb.js. */
function dwfbFolder(top, env) {
  const folder = env.DWFB && env.DWFB !== 'none' ? resolve(env.DWFB) : join(top, DWFB_FOLDER);
  if (!existsSync(join(folder, DWFB_BIN))) {
    throw new Error(`the dwfb folder ${folder} holds no ${DWFB_BIN}. Run npm ci in ${top}, or set DWFB to a folder that holds ${DWFB_BIN}`);
  }
  return folder;
}

/** The tree id `value` names: the index, the working tree through a copy of the index, or a revision. */
function resolveTree(top, value, workDir) {
  if (value === 'index' || value === 'working') {
    const indexCopy = join(workDir, 'tree.index');
    const repoIndex = mustGit(top, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
    // A repo with nothing ever staged has no index file, which git reads as an empty index.
    if (existsSync(repoIndex)) copyFileSync(repoIndex, indexCopy);
    if (value === 'working') mustGit(top, ['add', '-A'], { GIT_INDEX_FILE: indexCopy });
    return mustGit(top, ['write-tree'], { GIT_INDEX_FILE: indexCopy });
  }
  const r = value.startsWith('-') ? { code: 1 } : git(top, ['rev-parse', '--verify', '--quiet', `${value}^{tree}`]);
  if (r.code !== 0) throw new Error(`--tree ${value} names no tree in ${top}`);
  return r.stdout.trim();
}

/** Replaces the one occurrence of the mutant's `from` in the export, or returns why it cannot. */
function applyMutant(folder, mutant) {
  const path = join(folder, mutant.file);
  let text = '';
  try { text = readFileSync(path, 'utf8'); } catch (err) {
    return { failure: err.code === 'ENOENT' ? `mutate: ${mutant.file} is missing in the export` : `mutate: ${mutant.file} cannot be read: ${err.message}` };
  }
  const at = text.indexOf(mutant.from);
  if (at === -1) {
    const lineEnds = text.includes('\r\n') && mutant.from.includes('\n') && !mutant.from.includes('\r\n') ? ', whose lines end in CRLF' : '';
    return { failure: `mutate: "from" occurs 0 times in ${mutant.file}${lineEnds}` };
  }
  if (text.indexOf(mutant.from, at + 1) !== -1) return { failure: `mutate: "from" occurs more than once in ${mutant.file}` };
  const mutated = text.slice(0, at) + mutant.to + text.slice(at + mutant.from.length);
  writeFileSync(path, mutated);
  return { text: mutated };
}

/** Exports the tree, copies, mutates and builds in `folder`. Returns the BROKEN detail of a failed step, or null. */
function prepareExport(ctx, mutant, folder, result, forceBuild) {
  const exportIndex = { GIT_INDEX_FILE: join(ctx.workDir, 'export.index') };
  const readTree = git(ctx.top, ['read-tree', ctx.tree], exportIndex);
  if (readTree.code !== 0) return `export: git read-tree failed: ${firstLine(readTree.stderr)}`;
  const checkout = git(ctx.top, ['checkout-index', '-a', `--prefix=${folder.replace(/\\/g, '/')}/`], exportIndex);
  if (checkout.code !== 0) return `export: git checkout-index failed: ${firstLine(checkout.stderr)}`;
  for (const path of ctx.copies) {
    try {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      cpSync(join(ctx.top, path), join(folder, path), { recursive: true, force: true });
    } catch (err) { return `copy: ${path} cannot be copied: ${err.message}`; }
  }
  const mutation = mutant ? applyMutant(folder, mutant) : null;
  if (mutation?.failure) return mutation.failure;
  const needsBuild = forceBuild || [...ctx.copies, ...(mutant ? [mutant.file] : [])].some(isBuildInput);
  if (!needsBuild) return null;
  const build = spawnSync(process.execPath, [join(ctx.dwfb, DWFB_BIN), 'build'], { cwd: folder, encoding: 'utf8', env: ctx.env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER });
  result.buildOutput = `${build.stdout ?? ''}${build.stderr ?? ''}`;
  if (build.error) return `build: dwfb could not start: ${build.error.message}`;
  if (build.status !== 0) return `build: dwfb exits ${build.status ?? build.signal}: ${lastLine(result.buildOutput)}`;
  if (!mutant) return null;
  const mutatedPath = join(folder, mutant.file);
  const afterBuild = existsSync(mutatedPath) ? readFileSync(mutatedPath, 'utf8') : null;
  return afterBuild === mutation.text ? null : `build: dwfb rewrote ${mutant.file}, which it builds from source. Mutate the source file`;
}

/** The verdict and detail of a suite run that started. */
function judge(suite, expect) {
  if (suite.error) return { verdict: VERDICT.broken, detail: `suite: could not run: ${suite.error.message}` };
  if (suite.exit === 0) return { verdict: VERDICT.green, detail: 'the suite passes' };
  const lines = suite.output.split(/\r?\n/);
  const failed = lines.find((line) => line.startsWith(FAILED_PREFIX));
  if (!failed) return { verdict: VERDICT.broken, detail: `suite: exits ${suite.exit} with no "${FAILED_PREFIX.trim()}" line: ${lastLine(suite.output)}` };
  const failures = lines.filter((line) => line.startsWith(FAILURE_PREFIX));
  const detail = [failed.trim(), failures.slice(0, DETAIL_FAILURES).map((line) => line.trim()).join(' | ')].filter(Boolean).join(' ');
  const missed = expect !== null && !failures.some((line) => line.includes(expect));
  return { verdict: missed ? VERDICT.unexpected : VERDICT.red, detail };
}

/** One run in `folder` under the suite filter and expect text: its verdict, detail, suite exit and logged outputs. */
function runOne(ctx, mutant, folder, { filter, expect, build = false }) {
  // Input
  const result = { verdict: VERDICT.broken, detail: '', suiteExit: 'none', buildOutput: null, suiteOutput: null };

  // Process
  const failure = prepareExport(ctx, mutant, folder, result, build);
  if (failure) return { ...result, detail: failure };
  const suiteArgs = [join(folder, SUITE), ...(filter === null ? [] : [filter])];
  const r = spawnSync(process.execPath, suiteArgs, { cwd: folder, encoding: 'utf8', env: { ...ctx.env, DWFB: ctx.dwfb }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER });
  const suite = { error: r.error, exit: r.status ?? r.signal ?? 'none', output: `${r.stdout ?? ''}${r.stderr ?? ''}` };

  // Output
  return { ...result, ...judge(suite, expect), suiteExit: suite.exit, suiteOutput: suite.output };
}

/** The log entry of one run: its header line, the mutant, the build's output and the suite's output. */
function logEntry(header, mutant, result) {
  const parts = [header, mutant?.json ?? null, result.buildOutput, result.suiteOutput].filter((part) => part !== null);
  return parts.map((part) => (part.endsWith('\n') ? part : `${part}\n`)).join('');
}

/** Appends the run's log entry and pushes its printed line, when it has one. */
function record(ctx, lines, mutant, result, describe) {
  const { header, line } = describe(result);
  appendFileSync(ctx.log, logEntry(header, mutant, result));
  if (line !== null) lines.push(line);
}

/** A failure that stops the invocation and whose stop line is already printed. */
class StopPrinted extends Error {}

const stopLine = (step, err) => `red-run: stopped at ${step}: ${err.message}`;

/** One run in a new export folder, recorded, with the folder then kept and printed with `keptNote` or removed. */
function exportRun(ctx, lines, mutant, suite, describe, step, keptNote = '') {
  let folder = null;
  try {
    folder = mkdtempSync(join(tmpdir(), EXPORT_PREFIX));
    const result = runOne(ctx, mutant, folder, suite);
    record(ctx, lines, mutant, result, describe);
    return result;
  } catch (err) {
    // The stop line goes before the kept or removal line that `finally` prints.
    lines.push(stopLine(step, err));
    throw new StopPrinted(err.message, { cause: err });
  } finally {
    if (folder && ctx.keep) lines.push(`kept ${folder}${keptNote}`);
    else if (folder) {
      try { rmSync(folder, REMOVE_OPTIONS); } catch (err) { lines.push(`could not remove the export ${folder}: ${err.message}`); }
    }
  }
}

/** The suite filter and expect text of a run, from the mutant's own keys or the invocation's flags. */
const suiteOf = (ctx, mutant) => ({ filter: mutant?.filter ?? ctx.filter, expect: mutant?.expect ?? ctx.expect });

/**
 * Each filter of the selected mutants, mapped to whether its run with no mutant builds: it builds when a mutant of
 * that filter would, so it measures the same pipeline.
 */
function baselineBuilds(ctx, selected) {
  const builds = new Map();
  for (const mutant of selected) {
    if (mutant === null) continue;
    const { filter } = suiteOf(ctx, mutant);
    builds.set(filter, (builds.get(filter) ?? false) || isBuildInput(mutant.file));
  }
  return builds;
}

/** Runs the baseline of each filter, then each selected mutant, or one run with no mutant. Returns lines and exit code. */
function runAll(ctx, selected, count) {
  const lines = [];
  const baselines = new Map();
  let red = 0;
  let step = '';
  try {
    for (const [filter, build] of baselineBuilds(ctx, selected)) {
      const filterName = `filter ${filter ?? 'none'}`;
      step = `the baseline run of ${filterName}`;
      const describe = (result) => ({ header: `=== red-run baseline | no mutant, ${filterName} | tree ${ctx.tree} | ${result.verdict} | exit ${result.suiteExit}`, line: null });
      baselines.set(filter, exportRun(ctx, lines, null, { filter, expect: null, build }, describe, step, ` (baseline, ${filterName})`));
    }
    for (const mutant of selected) {
      const position = mutant?.position ?? 1;
      const label = mutant ? (mutant.name ?? mutant.file) : 'no mutant';
      const suite = suiteOf(ctx, mutant);
      const baseline = baselines.get(suite.filter);
      const describe = (result) => ({
        header: `=== red-run ${position}/${count} | ${label} | tree ${ctx.tree} | ${result.verdict} | exit ${result.suiteExit}`,
        line: `${result.verdict} ${position}/${count} ${label}: ${result.detail}`,
      });
      step = `run ${position}/${count} ${label}`;
      let result = null;
      if (baseline && baseline.verdict !== VERDICT.green) {
        result = { verdict: VERDICT.broken, detail: `baseline: the tree fails with no mutant: ${baseline.verdict} ${baseline.detail}`, suiteExit: 'none', buildOutput: null, suiteOutput: null };
        record(ctx, lines, mutant, result, describe);
      } else result = exportRun(ctx, lines, mutant, suite, describe, step);
      if (result.verdict === VERDICT.red) red++;
    }
  } catch (err) {
    // A failure outside the judged steps, such as a log write, stops the invocation and keeps the lines so far.
    if (!(err instanceof StopPrinted)) lines.push(stopLine(step, err));
    return { lines, code: EXIT.problems };
  }
  lines.push(`${red} of ${selected.length} red`);
  return { lines, code: red === selected.length ? EXIT.ok : EXIT.problems };
}

/** Removes the invocation's folder of index copies, and returns a line naming a failed removal. */
function removeWorkDir(workDir) {
  if (!workDir) return [];
  try { rmSync(workDir, REMOVE_OPTIONS); } catch (err) { return [`could not remove the folder ${workDir}: ${err.message}`]; }
  return [];
}

export function run(argv, env = process.env) {
  let workDir = null;
  let ctx = null;
  let selected = [];
  let count = 1;
  try {
    // Input
    const args = parseArgs(argv);
    if (args.help) return { lines: [USAGE], code: EXIT.ok };
    const mutants = args['--mutants'] === null ? null : readMutants(args['--mutants']);
    const positions = args['--only'] === null ? null : readOnly(args['--only'], mutants.length);
    const copies = args['--copy'] === null ? [] : args['--copy'].split(',').map((path) => repoRelative(path, '--copy path'));
    const top = repoTop(args['--repo'] ?? DEFAULT_REPO);
    const missing = copies.filter((path) => !existsSync(join(top, path)));
    if (missing.length) throw new Error(`--copy names ${missing.join(', ')}, which the working tree of ${top} does not hold`);
    const dwfb = dwfbFolder(top, env);
    workDir = mkdtempSync(join(tmpdir(), WORK_PREFIX));
    const tree = resolveTree(top, args['--tree'], workDir);
    const log = resolve(args['--log']);
    mkdirSync(dirname(log), { recursive: true });
    ctx = { top, tree, workDir, copies, dwfb, env, log, keep: args.keep, filter: args['--filter'], expect: args['--expect'] };
    selected = mutants === null ? [null] : mutants.filter((m) => positions === null || positions.includes(m.position));
    count = mutants === null ? 1 : mutants.length;
  } catch (err) {
    const lines = [`red-run: ${err.message}`, ...removeWorkDir(workDir)];
    return { lines, code: EXIT.usage };
  }

  // Process and output
  const outcome = runAll(ctx, selected, count);
  return { lines: [...outcome.lines, ...removeWorkDir(workDir)], code: outcome.code };
}

// Node resolves the main module through realpath, so both sides are realpathed, as in plan-block.mjs.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

if (invokedDirectly) {
  const { lines, code } = run(process.argv.slice(2));
  (code === EXIT.usage ? process.stderr : process.stdout).write(`${lines.join('\n')}\n`);
  process.exit(code);
}
