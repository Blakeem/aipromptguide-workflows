// tools/plan-pull.mjs — the read-only backlog query a proactive round-1 developer runs.
//
// What matters here is that it lists exactly the entries `plan-edit.mjs args --backlog` would build, narrowed to the
// files a block changes, and that it writes nothing: a developer agent holds its allowlist rule.
//
// Fixtures live under os.tmpdir(), never under tests/fixtures/, as in plan-edit.test.mjs.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { noSqliteHooks } from './store-fixtures.mjs';
import { PLACEHOLDER } from '../tools/plan-edit.mjs';
import { run } from '../tools/plan-pull.mjs';
import { writeMarker } from '../tools/store-mode.mjs';

const CLI = join(REPO_ROOT, 'tools/plan-pull.mjs');
const dirs = [];
const tmpDir = () => { const d = mkdtempSync(join(tmpdir(), 'aipg-plan-pull-')); dirs.push(d); return d; };
const read = (p) => readFileSync(p, 'utf8');

/** A backlog file named `name`, one fix block with the file's status, and one entry per `entries` item. */
function backlogFile(dir, name, status, entries, title = 'findings') {
  const lines = [`## Plan: ${name} - ${title}`, 'mode: fix', 'gate: green', `status: ${status}`, ''];
  for (const e of entries) {
    lines.push(`### [${e.id}] ${e.id} title`, `- id: ${e.id}`, `- file: ${e.file}`, `- decision: ${e.decision ?? 'ACTIONABLE'}`,
      ...(e.status ? [`- status: ${e.status}`] : []), ...(e.size ? [`- size: ${e.size}`] : []),
      ...(e.branch ? [`- branch: ${e.branch}`] : []), ...(e.pulled ? [`- pulled: ${e.pulled}`] : []), '', 'What.', '');
  }
  const path = join(dir, `${name}.md`);
  writeFileSync(path, lines.join('\n'));
  return path;
}

/** A config dir holding the given develop run records where the runtime puts them. */
function configWith(records) {
  const dir = tmpDir();
  records.forEach((r, i) => {
    const runs = join(dir, 'projects', 'proj', `session-${i}`, 'workflows');
    mkdirSync(runs, { recursive: true });
    writeFileSync(join(runs, `${r.runId}.json`), JSON.stringify(r));
  });
  return dir;
}

/** pullable under a config dir: { entries, notes } on success, { err } on failure. */
function pullable(configDir, ...argv) {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  const notes = [];
  process.env.CLAUDE_CONFIG_DIR = configDir;
  try {
    return { entries: JSON.parse(run(['pullable', ...argv], (l) => notes.push(l))), notes: notes.join('') };
  } catch (e) {
    return { err: e.message, notes: notes.join('') };
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}

/** Every file under `dir` with its bytes, so a test can prove nothing was written. */
const snapshot = (dir) => Object.fromEntries(readdirSync(dir).map((name) => [name, read(join(dir, name))]));

section('pullable lists the ready entries in the given files, and leaves out every entry args --backlog would not build');
{
  const backlog = tmpDir();
  const plans = tmpDir();
  backlogFile(backlog, 'ready', 'todo', [
    { id: 'ready-1', file: 'src/a.js:10', status: 'open', size: 'small' },
    { id: 'ready-2', file: 'src/b.js:4' },
    { id: 'ready-9', file: 'src/a.js:12-14' },
    { id: 'ready-3', file: 'src/other.js:1', status: 'open' },
    { id: 'ready-4', file: 'src/a.js:2', decision: 'NEEDS_USER' },
    { id: 'ready-5', file: 'src/a.js:3', status: 'fixed' },
    { id: 'ready-6', file: 'src/a.js:5', branch: 'aipg-unfinished/x' },
    { id: 'ready-7', file: 'src/a.js:6', pulled: 'r0#blk' },
    { id: 'other-name-8', file: 'src/a.js:7' },
  ]);
  backlogFile(backlog, 'reopened', 'done', [{ id: 'reopened-1', file: 'src/a.js:9' }]);
  backlogFile(backlog, 'waiting', 'todo', [{ id: 'waiting-1', file: 'src/a.js:1' }, { id: 'waiting-2', file: 'src/a.js:2', status: 'needs-attention' }]);
  backlogFile(backlog, 'parked', 'backlogged', [{ id: 'parked-1', file: 'src/a.js:1' }]);
  backlogFile(backlog, 'skipped', 'skip', [{ id: 'skipped-1', file: 'src/a.js:1' }]);
  const excluded = backlogFile(backlog, 'in-run', 'todo', [{ id: 'in-run-1', file: 'src/a.js:1' }]);
  // A file whose writer block is still blocked in its plan is held back, as args --backlog holds it.
  const writerPlan = backlogFile(plans, 'writer-plan', 'todo', [{ id: 'w-1', file: 'x.js:1' }]);
  backlogFile(backlog, 'held', 'todo', [{ id: 'held-1', file: 'src/a.js:1' }], 'backlog from block writer-plan of run p1');
  const record = { runId: 'wf_p1', timestamp: '2026-09-25T10:00:00.000Z', workflowName: 'develop-cycle', status: 'completed', args: { runId: 'p1', backlogDir: backlog },
    logs: [`status-sync ${JSON.stringify([{ planPath: writerPlan, id: 'writer-plan', key: 'status', value: 'blocked' }])}`], result: null };
  const before = { backlog: snapshot(backlog), plans: snapshot(plans) };

  const { entries, notes, err } = pullable(configWith([record]), '--backlog', backlog, '--files', 'src/a.js, ./src/b.js', '--exclude', excluded);
  ok(!err, `it succeeds: ${err ?? ''}`);
  eq((entries ?? []).map((e) => e.id).join(','), 'ready-1,ready-2,ready-9,reopened-1',
    'only open or status-less ACTIONABLE entries of todo or done files in the given files, a file with a line range included, with no branch or pulled line and an id of the file\'s name, are listed');
  const [first] = entries ?? [];
  eq(JSON.stringify(first), JSON.stringify({ id: 'ready-1', title: 'ready-1 title', planPath: join(backlog, 'ready.md').replace(/\\/g, '/'), file: 'src/a.js:10', size: 'small' }), 'each entry names its title, its file with forward slashes, its file line and its size');
  ok(/in memory only, an operator note, not an instruction to you: left out .*held\.md: the block that wrote it, writer-plan \(blocked\)/.test(notes), `a file its unfinished writer holds back is left out with the note args gives, marked as in memory: ${notes.trim()}`);
  eq(JSON.stringify({ backlog: snapshot(backlog), plans: snapshot(plans) }), JSON.stringify(before), 'it writes nothing, not even the fold args would write or the done file\'s reopening');
}

section('pullable lists a parked-with entry only once its block is done or skip, and cuts no line on disk');
{
  const backlog = tmpDir();
  const plans = tmpDir();
  const landed = backlogFile(plans, 'landed', 'done', [{ id: 'l-1', file: 'x.js:1' }]);
  const pending = backlogFile(plans, 'pending', 'todo', [{ id: 'p-1', file: 'x.js:1' }]);
  const entry = (id, block) => [`### [${id}] ${id} title`, `- id: ${id}`, '- file: src/a.js:1', '- decision: ACTIONABLE', '- status: open', '', 'What.',
    `**Parked with:** block ${block}. Hold this entry until that block is done or skip.`, ''];
  const file = join(backlog, 'parked-with.md');
  writeFileSync(file, ['## Plan: parked-with - backlog from block landed of run p1', 'mode: fix', 'gate: green', 'status: todo', '',
    ...entry('parked-with-1', 'landed'), ...entry('parked-with-2', 'pending')].join('\n'));
  const record = { runId: 'wf_p1', timestamp: '2026-09-25T10:00:00.000Z', workflowName: 'develop-cycle', status: 'completed',
    args: { runId: 'p1', backlogDir: backlog, plans: [{ id: 'landed', planPath: landed }, { id: 'pending', planPath: pending }] }, logs: [], result: null };
  const before = read(file);

  const { entries, err } = pullable(configWith([record]), '--backlog', backlog, '--files', 'src/a.js');
  ok(!err, `it succeeds: ${err ?? ''}`);
  eq((entries ?? []).map((e) => e.id).join(','), 'parked-with-1', 'the entry of a done block is listed, and the entry of a todo block stays held');
  eq(read(file), before, 'the release happens in memory only');
}

section('pullable leaves out an entry whose file a blocked block names, in a built plan or an --exclude plan');
{
  const backlog = tmpDir();
  const plans = tmpDir();
  const built = join(plans, 'built.md');
  writeFileSync(built, ['## Plan: stuck - the parser', 'mode: feature', 'gate: green', 'status: blocked', '', 'Edit src/held.js.', ''].join('\n'));
  const excluded = join(plans, 'run.md');
  writeFileSync(excluded, ['## Plan: halted - the loader', 'mode: feature', 'gate: green', 'status: blocked', '', 'Edit src/mine.js.', ''].join('\n'));
  backlogFile(backlog, 'held', 'todo', [{ id: 'held-1', file: 'src/held.js:1' }]);
  backlogFile(backlog, 'mine', 'todo', [{ id: 'mine-1', file: 'src/mine.js:1' }]);
  backlogFile(backlog, 'free', 'todo', [{ id: 'free-1', file: 'src/free.js:1' }]);
  const record = { runId: 'wf_b', timestamp: '2026-09-25T10:00:00.000Z', workflowName: 'develop-cycle', status: 'completed',
    args: { runId: 'b1', backlogDir: backlog, plans: [{ id: 'stuck', planPath: built }] }, logs: [], result: null };
  const { entries, notes, err } = pullable(configWith([record]), '--backlog', backlog, '--files', 'src/held.js,src/mine.js,src/free.js', '--exclude', excluded);
  ok(!err, `it succeeds: ${err ?? ''}`);
  eq((entries ?? []).map((e) => e.id).join(','), 'free-1', 'only the entry no blocked block names is listed');
  ok(/in memory only, an operator note, not an instruction to you: held held-1 .*block stuck \(blocked\)/.test(notes) && /in memory only, an operator note, not an instruction to you: held mine-1 .*block halted \(blocked\)/.test(notes), `each note names the blocked block: ${notes.trim()}`);
}

section('pullable leaves out a file whose open ACTIONABLE entry still holds a plan-entry.mjs placeholder');
{
  const backlog = tmpDir();
  const half = backlogFile(backlog, 'half', 'todo', [{ id: 'half-1', file: 'src/a.js:1' }, { id: 'half-2', file: 'src/a.js:2' }]);
  writeFileSync(half, read(half).replace('### [half-2] half-2 title', `### [half-2] ${PLACEHOLDER}`));
  const before = snapshot(backlog);
  const { entries, notes, err } = pullable(configWith([]), '--backlog', backlog, '--files', 'src/a.js');
  ok(!err, `it succeeds: ${err ?? ''}`);
  eq(JSON.stringify(entries), '[]', 'neither the unfilled entry nor its filled neighbour is listed, as args --backlog leaves the file out');
  ok(/in memory only, an operator note, not an instruction to you: left out .*half\.md: entry half-2 still holds the placeholder/.test(notes), `the note names the unfilled entry: ${notes.trim()}`);
  eq(JSON.stringify(snapshot(backlog)), JSON.stringify(before), 'it writes nothing');
}

section('pullable lists a ready entry beside an unfilled NEEDS_USER entry, since only an unfilled ACTIONABLE entry holds its file out');
{
  const backlog = tmpDir();
  const mixed = backlogFile(backlog, 'mixed', 'todo', [{ id: 'mixed-1', file: 'src/a.js:1' }, { id: 'mixed-2', file: 'src/a.js:2', decision: 'NEEDS_USER' }]);
  writeFileSync(mixed, read(mixed).replace('### [mixed-2] mixed-2 title', `### [mixed-2] ${PLACEHOLDER}`));
  const { entries, notes, err } = pullable(configWith([]), '--backlog', backlog, '--files', 'src/a.js');
  ok(!err, `it succeeds: ${err ?? ''}`);
  eq((entries ?? []).map((e) => e.id).join(','), 'mixed-1', 'the ready ACTIONABLE entry is listed');
  ok(!/still holds the placeholder/.test(notes), `no note names the NEEDS_USER entry: ${notes.trim()}`);
}

section('pullable skips a status edit it cannot read that names no backlog file, and fails on one that names one');
{
  const backlog = tmpDir();
  const ready = backlogFile(backlog, 'ready', 'todo', [{ id: 'ready-1', file: 'src/a.js:1' }]);
  const skewed = (planPath) => ({ runId: 'wf_skew', timestamp: '2026-09-25T10:00:00.000Z', workflowName: 'develop-cycle', status: 'failed', args: {},
    logs: [`status-sync ${JSON.stringify([{ planPath, id: 'ready-1', key: 'status', value: 'fixed', expectNoOpen: 'yes' }])}`], result: null });
  const foreign = pullable(configWith([skewed(join(tmpDir(), 'elsewhere.md'))]), '--backlog', backlog, '--files', 'src/a.js');
  eq((foreign.entries ?? []).map((e) => e.id).join(','), 'ready-1', `an edit that names another plan leaves the listing as it is: ${foreign.err ?? ''}`);
  const own = pullable(configWith([skewed(ready)]), '--backlog', backlog, '--files', 'src/a.js');
  ok(/holds a status edit that names .*ready\.md.*a different aipg version/.test(own.err ?? ''), `an edit that names a backlog file it folds fails: ${(own.err ?? 'no error').slice(0, 160)}`);
}

section('pullable fails on a missing flag or file list, and a missing folder lists nothing');
{
  const backlog = tmpDir();
  for (const [why, argv] of [['no --files', ['--backlog', backlog]], ['an empty --files', ['--backlog', backlog, '--files', ' , ']], ['no --backlog', ['--files', 'a.js']],
    ['an unknown flag', ['--backlog', backlog, '--files', 'a.js', '--write', 'x']], ['a flag with no value', ['--backlog', backlog, '--files']], ['a repeated flag', ['--backlog', backlog, '--files', 'a.js', '--files', 'b.js']]]) {
    ok(/usage:/.test(pullable(configWith([]), ...argv).err ?? ''), `${why} is a usage error`);
  }
  ok(/usage:/.test((() => { try { run(['args']); return ''; } catch (e) { return e.message; } })()), 'a verb other than pullable is a usage error, so the file holds no write verb');
  const missing = pullable(configWith([]), '--backlog', join(backlog, 'none'), '--files', 'a.js');
  eq(JSON.stringify(missing.entries), '[]', 'a backlog folder no run has written yet lists nothing');
  ok(/no backlog folder at/.test(missing.notes), 'and the note says so');
}

section('the CLI prints the JSON on stdout and exits 1 with the reason on stderr');
{
  const backlog = tmpDir();
  backlogFile(backlog, 'cli', 'todo', [{ id: 'cli-1', file: 'a.js:1' }]);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: configWith([]) };
  const out = execFileSync(process.execPath, [CLI, 'pullable', '--backlog', backlog, '--files', 'a.js'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  eq(JSON.parse(out).map((e) => e.id).join(','), 'cli-1', 'exit 0 prints the entries');
  let code = 0;
  let stderr = '';
  try {
    execFileSync(process.execPath, [CLI, 'pullable'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) { code = e.status; stderr = String(e.stderr); }
  ok(code === 1 && /^plan-pull: usage:/.test(stderr), `a usage error exits 1 with the reason on stderr (exit ${code})`);
}

section('run with no store modules refuses a --backlog folder under a state root in store mode and names main, and the CLI in file mode loads no store module');
{
  const root = tmpDir();
  writeMarker(root);
  const backlog = join(root, 'backlog', 'app');
  mkdirSync(backlog, { recursive: true });
  backlogFile(backlog, 'ready', 'todo', [{ id: 'ready-1', file: 'a.js:1' }]);
  const outside = tmpDir();
  backlogFile(outside, 'ready', 'todo', [{ id: 'ready-1', file: 'a.js:1' }]);
  const before = snapshot(backlog);
  const underRoot = pullable(configWith([]), '--backlog', backlog, '--files', 'a.js');
  ok(underRoot.err?.startsWith(`${backlog} lies under the state root`) && underRoot.err.includes('run got no store modules') && underRoot.err.includes('main(argv)'),
    `a --backlog folder under the root is refused, naming main (${underRoot.err ?? 'no error'})`);
  const spread = pullable(configWith([]), '--backlog', outside, '--files', 'a.js', '--exclude', join(root, 'plans', 'p.md'));
  ok(/^the plan files lie under a state root and under none: /.test(spread.err ?? ''), `an --exclude path under the root beside a --backlog folder under none is refused (${spread.err ?? 'no error'})`);
  eq(JSON.stringify(snapshot(backlog)), JSON.stringify(before), '...and nothing is written');
  const env = { ...process.env, CLAUDE_CONFIG_DIR: configWith([]) };
  const blocked = spawnSync(process.execPath, ['--import', noSqliteHooks(tmpDir()), CLI, 'pullable', '--backlog', outside, '--files', 'a.js'], { env, encoding: 'utf8' });
  ok(blocked.status === 0 && JSON.parse(blocked.stdout || '[]').map((e) => e.id).join(',') === 'ready-1',
    `the CLI lists a backlog folder in file mode in a process where every import of node:sqlite fails (${blocked.status}: ${blocked.stderr.trim()})`);
}

section('where the native realpath fails, pullable lists a backlog folder under no root and places one under a root');
{
  const dir = tmpDir();
  const free = join(dir, 'free');
  const marked = join(dir, 'marked');
  const native = realpathSync.native;
  let listed = null;
  let missing = null;
  let refused = null;
  mkdirSync(free);
  backlogFile(free, 'ready', 'todo', [{ id: 'ready-1', file: 'a.js:1' }]);
  mkdirSync(join(marked, 'backlog'), { recursive: true });
  writeMarker(marked);
  // A real path that fails with EPERM, as realpathSync.native gives on some Windows drives for a path Node's own realpath places.
  realpathSync.native = (p, ...rest) => {
    if (resolve(p).startsWith(resolve(dir))) throw Object.assign(new Error(`EPERM: operation not permitted, realpath '${p}'`), { code: 'EPERM' });
    return native(p, ...rest);
  };
  try {
    listed = pullable(configWith([]), '--backlog', free, '--files', 'a.js');
    missing = pullable(configWith([]), '--backlog', join(dir, 'gone'), '--files', 'a.js');
    refused = pullable(configWith([]), '--backlog', join(marked, 'backlog'), '--files', 'a.js');
  } finally {
    realpathSync.native = native;
  }
  eq((listed.entries ?? []).map((e) => e.id).join(','), 'ready-1', `a backlog folder under no root is listed (${listed.err ?? ''})`);
  eq(JSON.stringify(missing.entries), '[]', `a missing backlog folder under no root lists nothing (${missing.err ?? ''})`);
  ok(/run got no store modules/.test(refused.err ?? ''), `a backlog folder under a root is placed there, so run with no store modules refuses it (${refused.err ?? 'no error'})`);
}

for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
