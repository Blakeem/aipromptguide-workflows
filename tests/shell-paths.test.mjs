// An operator's repo or run-state folder may hold a character a shell reads as syntax, such as a space or the
// apostrophe of C:/Users/O'Brien. An engine that renders such a path bare prints a command that fails, or one
// that acts on another folder with exit 0, as `mkdir -p` does.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { loadSpecs } from '../tools/gen-flows.mjs';
import { REPO_ROOT, runEngine, runTrace, tempDir, section, ok, eq } from './harness.mjs';
import { findShell } from './shell.mjs';

// One folder with an apostrophe, a space and a dollar sign, so a bare path and a path in raw quotes of either kind all show.
const ODD = "E:/o'b $x/";
// What stands before a path that a shell reads: a command word, a flag, a redirect, an assignment or the operand before it.
const COMMAND_LEAD = String.raw`(?:\b(?:git -C|mkdir -p|cp|grep|reserve|node|aipg-[a-z-]+) +|\s-F +|\s--[a-z][a-z-]*[ =]|> +|\b(?:GIT_INDEX_FILE|b)=|\)" +)`;
const ANY_COMMAND_PATH = new RegExp(`${COMMAND_LEAD}["']?E:/o'`, 'g');
// A path that shq quoted reads 'E:/o'\''b $x/, so it alone does not match.
const UNQUOTED_PATH = new RegExp(`${COMMAND_LEAD}["']?E:/o'b[^\n]{0,40}`, 'g');
// The docs prompts and return name folders for the Read and Write tools and print no command with a path.
const PRINTS_NO_PATH = new Set(['docs']);
// Some develop commands print only when both keys are set, which no scenario of its table does beside each halt.
const EXTRA_ARGS = { develop: { changePolicy: 'proactive', commit: true } };

const mapTexts = (value, change) => {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map((v) => mapTexts(v, change));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapTexts(v, change)]));
  return value;
};
const textsOf = (value) => {
  const texts = [];
  mapTexts(value, (text) => { texts.push(text); return text; });
  return texts;
};

for (const spec of await loadSpecs()) {
  section(`${spec.name}: every rendered command quotes a repo and a root that a shell would split`);
  let commands = 0;
  const unquoted = new Set();
  for (const sc of spec.scenarios) {
    const args = mapTexts(sc.args, (text) => text.replaceAll('E:/', () => ODD));
    const extra = EXTRA_ARGS[spec.name];
    for (const runArgs of extra ? [args, { ...args, ...extra }] : [args]) {
      const r = await runTrace(spec.engine, { args: runArgs, respond: sc.respond, budget: sc.budget });
      for (const text of [...r.calls.map((c) => c.prompt), ...r.logs, r.terminal.message, ...textsOf(r.out)]) {
        commands += (text.match(ANY_COMMAND_PATH) ?? []).length;
        for (const hit of text.match(UNQUOTED_PATH) ?? []) unquoted.add(hit);
      }
    }
  }
  if (PRINTS_NO_PATH.has(spec.name)) eq(commands, 0, 'no scenario prints a command with a path');
  else ok(commands > 0, `its scenarios print commands with a path (${commands})`);
  eq([...unquoted].slice(0, 5).join(' | '), '', 'no command of a prompt, a log line, an error or the return holds an unquoted path');
}

// -------------------------------------------------------------------------------------------------
const DEVELOP = 'workflows/develop/develop-cycle.mjs';
const SHELL = findShell();

/** The first capture of `pattern` in `text`, or a command that fails and names what the text lacks. */
const commandOf = (text, pattern) => pattern.exec(text)?.[1] ?? `echo 'no command matches ${pattern.source.replace(/'/g, '')}' >&2; exit 97`;

for (const [what, folder] of [['a space', 'sp ace'], ['an apostrophe and a dollar sign', "o'b $HOME x"]]) {
  section(`the commands of a develop run work in a repo and a root whose path holds ${what}`);
  if (!SHELL) {
    ok(true, 'skipped: no sh on the path and no Git for Windows bin/sh.exe');
    continue;
  }
  const tmp = realpathSync.native(tempDir('aipg-shell-paths-')).replace(/\\/g, '/');
  const base = `${tmp}/${folder}`;
  const repo = `${base}/repo`;
  const root = `${base}/root`;
  const state = `${root}/runs/t`;
  const plan = `${base}/plan.md`;
  mkdirSync(repo, { recursive: true });
  writeFileSync(plan, '## Plan: block-a - a block\nmode: feature\ngate: green\n\nBody.\n');

  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  // Through a file, since Windows would reparse the quotes of a -c argument.
  const sh = (command) => {
    writeFileSync(`${tmp}/run.sh`, `${command}\n`);
    const r = spawnSync(SHELL, [`${tmp}/run.sh`], { encoding: 'utf8', cwd: tmp });
    return { code: r.status, out: String(r.stdout).trim(), err: String(r.stderr).trim() };
  };
  const works = (command, msg) => {
    const r = sh(command);
    eq(r.code, 0, `${msg}${r.code === 0 ? '' : `: ${command} → ${r.err.slice(0, 200)}`}`);
    return r.out;
  };

  git('init', '-q', '.');
  // A user-level signing requirement or hooks path would run outside the fixture and may fail its commit.
  for (const [key, value] of [['user.email', 't@t'], ['user.name', 't'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false'], ['core.hooksPath', `${repo}/.git/hooks`]]) git('config', key, value);
  writeFileSync(`${repo}/a.txt`, 'base\n');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'init');
  const baseTree = git('write-tree');
  writeFileSync(`${repo}/a.txt`, 'base\nedit\n');

  const args = {
    runId: 't', root, target: { repo }, gates: { build: 'b', test: 't' }, backlogDir: `${root}/backlog/repo-0a1b2c3d`,
    blockTool: `${REPO_ROOT.replace(/\\/g, '/')}/tools/plan-block.mjs`, launchDir: `${state}/launch-1`, commit: true,
    plans: [{ id: 'block-a', planPath: plan, mode: 'feature', gate: 'green', title: 'a block' }],
  };
  const developed = {
    plan_obtained: true, relayed_request: false, pulled_results: [], baseline_dirty_files: 0, baseline_staged_files: 0, baseline_index_tree: baseTree,
    build_passed: true, test_outcome: 'passed', tests_run_count: 1, full_suite_outcome: 'passed', unstaged_confirmed: true, needs_user: false, review_needed: false,
  };
  const dirty = await runEngine(DEVELOP, { args, respond: { develop: { ...developed, baseline_dirty_files: 1 } } });
  const setAside = String(dirty.out.haltReason);

  // -- The set-aside steps, which clear the edit only once its patch is saved --
  eq(works(commandOf(setAside, /`(git -C [^`]+ status --porcelain)`/), 'the rendered git status runs'), 'M a.txt', '...and reads the repo it names');
  works(commandOf(setAside, /`(mkdir -p [^`]+)`/), 'the state dir is made');
  works(commandOf(setAside, /`(git -C [^`]+ diff --binary > [^`]+)`/).replace('<n>', '1'), 'the patch is saved');
  let patch = '';
  try { patch = readFileSync(`${state}/set-aside-1.patch`, 'utf8'); } catch { /* the assertion below reports it */ }
  ok(patch.includes('+edit'), 'and it holds the edit, in the state dir the args name');
  works(commandOf(setAside, /`(git -C [^`]+ checkout -- <files>)`/).replace('<files>', 'a.txt'), 'the restore runs');
  eq(git('status', '--porcelain'), '', 'and leaves the tree clean');

  // -- The prompts of a landing run --
  mkdirSync(`${state}/scratch`, { recursive: true });
  mkdirSync(`${state}/launch-1`, { recursive: true });
  writeFileSync(`${repo}/a.txt`, 'base\nedit\n');
  const landed = await runEngine(DEVELOP, {
    args,
    respond: { develop: developed, quality: { wrote_file: true, clean: true, issue_count: 0, defect_count: 0, contested_dismissals: 0 }, acceptance: { wrote_file: true, pass: false, staged: false } },
  });
  const developer = landed.prompt('develop block-a r1');
  const acceptance = landed.prompt('acceptance block-a r1');
  eq(works(commandOf(developer, /the output of: +(.+)$/m), 'the plan-block command runs').split('\n')[0], '## Plan: block-a - a block', '...and prints the block');
  const tree = works(commandOf(developer, /^( {5}cp "\$\(git [^\n]+\n {5}GIT_INDEX_FILE=[^\n]+\n {5}GIT_INDEX_FILE=[^\n]+)$/m), 'the snapshot commands run');
  ok(/^[0-9a-f]{40}$/.test(tree) && tree !== baseTree, `and print the tree of the edited files (got ${tree})`);
  eq(git('write-tree'), baseTree, 'with the real index unchanged');
  works(commandOf(acceptance, /`(\(b=[^`]+\))`/), 'the baseline export runs');
  let exported = '';
  try { exported = readFileSync(`${state}/scratch/block-a-r1-acc-baseline/a.txt`, 'utf8'); } catch { /* the assertion below reports it */ }
  eq(exported, 'base\n', 'and writes the accepted baseline under the state dir');
  git('add', 'a.txt');
  writeFileSync(`${state}/launch-1/commit-block-a.txt`, 'a block\n');
  works(commandOf(acceptance, /`(git -C [^`]+ commit -F [^`]+)`/), 'the commit runs');
  eq(git('log', '-1', '--format=%s'), 'a block', 'with the message its file holds');
}
