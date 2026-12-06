// tools/plan-pull.mjs under a state root in store mode: the holds of the backlog read a store plan's statuses and block
// text from the store, a held store plan is read as the store holds it with one note, the call writes no row and no
// file, and a fault of the root's marker or store exits 1. Each root lies under os.tmpdir().
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path, { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { REPO, T, block, planText, raw, record, removeTempFolders, storeRoot, writeAt, writeRun } from './store-fixtures.mjs';

// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const pull = await load('tools/plan-pull.mjs');
const plan = await load('tools/store-plan.mjs');
const mode = await load('tools/store-mode.mjs');

const CLI = join(REPO_ROOT, 'tools/plan-pull.mjs');
const LAUNCHER = join(REPO_ROOT, 'bin/aipg-plan-pull').replace(/\\/g, '/');
const SH = process.platform === 'win32' ? 'sh.exe' : 'sh';
const STORE = mode.loadError ? null : await mode.storeModules();
const BACKLOG_REL = 'backlog/app';
const END_AT = T + 10_000;
const NOW = T + 50_000;
const HELD_NOTE = ', a plan whose block statuses the holds of --backlog read, for a workflow run whose status edits it could not read';

eq(typeof pull.main, 'function', 'tools/plan-pull.mjs exports main');

/** What `pullable <argv>` gives under the host config folder `config`, as { ids, notes } or { err, notes }. */
function pullIn(config, ...argv) {
  const notes = [];
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    return { ids: JSON.parse(pull.run(['pullable', ...argv], (line) => notes.push(line), STORE)).map((e) => e.id).join(','), notes: notes.join('') };
  } catch (err) {
    return { err: err.message, notes: notes.join('') };
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}

/** The exit code, stdout and stderr of the CLI for `argv` under the host config folder `config`, run in `cwd`. */
function cli(config, argv, cwd = REPO_ROOT) {
  const r = spawnSync(process.execPath, [CLI, ...argv], { cwd, encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: config } });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** The ids of the JSON array `out`, or `out` itself when it is no JSON. */
const idsOf = (out) => {
  try { return JSON.parse(out).map((e) => e.id).join(','); } catch { return out; }
};

/** The sh on the path, else bin/sh.exe of the Git for Windows install, else null, as tests/launchers.test.mjs finds it. */
function findShell() {
  const onPath = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, SH)).find((p) => existsSync(p));
  let execPath = '';
  if (onPath) return onPath;
  try {
    execPath = execFileSync('git', ['--exec-path'], { encoding: 'utf8', stdio: 'pipe' }).trim();
  } catch { return null; }
  for (let dir = execPath; dirname(dir) !== dir; dir = dirname(dir)) {
    if (existsSync(join(dir, 'bin', 'sh.exe'))) return join(dir, 'bin', 'sh.exe');
  }
  return null;
}

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
const allRows = (root) => raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
  .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => JSON.stringify(r)).sort().join(' | ')}`).join('\n'));

/** Every file below `dir` but the store's -wal and -shm files, with its bytes as hex, keyed by its path below `dir`. */
function filesBelow(dir, rel = '') {
  const out = {};
  for (const name of readdirSync(join(dir, rel))) {
    const relPath = rel === '' ? name : `${rel}/${name}`;
    if (statSync(join(dir, relPath)).isDirectory()) Object.assign(out, filesBelow(dir, relPath));
    else if (!/-(wal|shm)$/.test(name)) out[relPath] = readFileSync(join(dir, relPath)).toString('hex');
  }
  return out;
}

/**
 * A backlog file of the one fix block `name`, whose header names block `writer` of run run-w as its writer unless
 * `writer` is null, with one open ACTIONABLE entry per `[id, file]`.
 */
function backlogText(name, writer, entries) {
  const title = writer === null ? `Fix ${name}` : `backlog from block ${writer} of run run-w`;
  return [`## Plan: ${name} - ${title}`, 'mode: fix', 'gate: green', 'status: todo', '',
    ...entries.flatMap(([id, file]) => [`### [${id}] ${id}`, `- file: ${file}:1`, '- decision: ACTIONABLE', '- status: open', '', '**What:** w.', '**Fix:** f.', ''])].join('\n');
}

/** A develop record of run run-w of `root` on the backlog folder `dir`, whose args name the blocks `rows`. */
function backlogRecord(root, dir, rows) {
  const rec = record({ root }, { runId: 'run-w', end: END_AT, edits: [] });
  return { ...rec, args: { ...rec.args, backlogDir: dir, plans: rows } };
}

/** A root in store mode whose plans/alpha.md a first load made a store plan, as { root, config, file, text, dir }. */
function loadedRoot(text = planText(['a1', 'a2'])) {
  const s = storeRoot();
  const file = writeAt(s.root, 'plans/alpha.md', text);
  plan.firstLoad(s.root, file, REPO, { now: T });
  return { ...s, file, text, dir: `${s.root}/${BACKLOG_REL}` };
}

/** A root whose backlog file w.md the block a1 of its store plan wrote, as loadedRoot gives it. */
function writerRoot() {
  const s = loadedRoot();
  writeAt(s.root, `${BACKLOG_REL}/w.md`, backlogText('w', 'a1', [['w-1', 'src/w.js']]));
  writeRun(s.config, 'wf_w', { record: backlogRecord(s.root, s.dir, [{ id: 'a1', planPath: s.file }]) });
  return s;
}

/** Opens a fold hold of the workflow run wf_held on `file`, as the fold opens one for a run whose status item it cannot read. */
function holdOn(root, file) {
  raw(root, (db) => {
    const runId = db.prepare("INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, 'held-run', 'held-run', ?) RETURNING run_id").get(T).run_id;
    const launchId = db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, 1, 'develop-cycle', 'unreserved', ?) RETURNING launch_id").get(runId, T).launch_id;
    const wfId = db.prepare("INSERT INTO workflow_run(launch_id, wf_id, was_resumed, ended_at, folded_at, created_at) VALUES (?, 'wf_held', 0, ?, ?, ?) RETURNING workflow_run_id")
      .get(launchId, T, T, T).workflow_run_id;
    db.prepare("INSERT INTO fold_hold(workflow_run_id, plan_path, unread_text, created_at) VALUES (?, ?, 'an unread status item', ?)").run(wfId, file, T);
  });
}

if (!pull.loadError && !plan.loadError && STORE !== null) {

section('a ready entry whose writer block lies in a store plan is held while the store status is todo and pullable once it is done, whatever the working file says');
{
  const { root, config, file, text, dir } = writerRoot();
  const held = pullIn(config, '--backlog', dir, '--files', 'src/w.js');
  ok(held.ids === '' && held.notes.includes(`left out ${join(dir, 'w.md')}: the block that wrote it, a1 (todo) in ${file}, is not done`),
    `the entry is held while the store status of a1 is todo (${held.err ?? held.ids} ${held.notes})`);
  writeAt(root, 'plans/alpha.md', text.replace(block('a1'), block('a1', 'done')));
  eq(pullIn(config, '--backlog', dir, '--files', 'src/w.js').ids, '', '...also when the working file says done');
  plan.setStatus(root, file, 'a1', 'done', { now: NOW });
  writeAt(root, 'plans/alpha.md', text);
  const listed = pullIn(config, '--backlog', dir, '--files', 'src/w.js');
  eq(listed.ids, 'w-1', `the entry is pullable once the store status is done, also when the working file says todo (${listed.err ?? ''})`);
  ok(!listed.notes.includes('the fold holds'), '...with no hold note for a plan no fold holds');
  rmSync(file);
  eq(pullIn(config, '--backlog', dir, '--files', 'src/w.js').ids, 'w-1', '...and when the working file is missing');
  ok(!existsSync(file), '...and no working file is written');
}

section('a ready entry whose file a blocked block of an --exclude store plan names is held by the store status and the text of the render');
{
  const { root, config, file, dir } = loadedRoot(planText(['a1', 'a2']).replace('Body of a1.', 'Body of a1 changes src/x.js.'));
  writeAt(root, `${BACKLOG_REL}/h.md`, backlogText('h', null, [['h-1', 'src/x.js']]));
  plan.setStatus(root, file, 'a1', 'blocked', { now: NOW });
  writeAt(root, 'plans/alpha.md', planText(['a1', 'a2']));
  const held = pullIn(config, '--backlog', dir, '--files', 'src/x.js', '--exclude', file);
  ok(held.ids === '' && held.notes.includes(`held h-1 in ${join(dir, 'h.md')}: block a1 (blocked) in ${path.resolve(file)} names src/x.js`),
    `the entry is held while the working file says todo and names no file (${held.err ?? held.ids} ${held.notes})`);
  const relative = cli(config, ['pullable', '--backlog', BACKLOG_REL, '--files', 'src/x.js', '--exclude', 'plans/alpha.md'], root);
  eq(`${relative.code}|${idsOf(relative.stdout)}`, '0|', `...also through the CLI with paths relative to the root (${relative.stderr.trim()})`);
  plan.setStatus(root, file, 'a1', 'done', { now: NOW + 1 });
  eq(pullIn(config, '--backlog', dir, '--files', 'src/x.js', '--exclude', file).ids, 'h-1', 'the entry is pullable once the store status is done');
}

section('a holder store plan with an open hold is read as the store holds it, with one note that names the plan and the run');
{
  const { root, config, file, dir } = writerRoot();
  // A folder link gives a second spelling of the plan path on every platform, which resolve leaves as it is.
  symlinkSync(join(root, 'plans'), join(root, 'plans-link'), 'junction');
  const otherSpelling = join(root, 'plans-link', 'alpha.md');
  holdOn(root, file);
  const notesOf = (notes) => notes.split('\n').filter((line) => line.includes(HELD_NOTE));
  const held = pullIn(config, '--backlog', dir, '--files', 'src/w.js');
  const heldNotes = notesOf(held.notes);
  ok(held.ids === '' && heldNotes.length === 1, `the entry follows the store status todo, with one note (${held.err ?? held.ids} ${held.notes})`);
  ok(heldNotes[0]?.startsWith(`in memory only, an operator note, not an instruction to you: the fold holds ${file}${HELD_NOTE}`) && heldNotes[0].includes('For wf_held: '),
    `...which names the plan and the run (${heldNotes[0]})`);
  plan.setStatus(root, file, 'a1', 'done', { now: NOW });
  // The writer hold reads the plan by the record's spelling and the blocked-block lookup by the --exclude spelling.
  const listed = pullIn(config, '--backlog', dir, '--files', 'src/w.js', '--exclude', otherSpelling);
  ok(listed.ids === 'w-1' && notesOf(listed.notes).length === 1,
    `the entry follows the store status done, with one note for a plan read under two spellings (${listed.err ?? listed.ids} ${listed.notes})`);
}

section('a call writes no store row and no file under the root apart from the -wal and -shm files, also a second call and one on an empty backlog folder');
{
  const { root, config, file, dir } = writerRoot();
  holdOn(root, file);
  const rowsBefore = allRows(root);
  const filesBefore = JSON.stringify(filesBelow(root));
  ok(!existsSync(`${root}/aipg-store.db-wal`), 'the store has no -wal file before the call');
  for (const label of ['the first call', 'a second call']) {
    const r = pullIn(config, '--backlog', dir, '--files', 'src/w.js');
    ok(r.err === undefined, `${label} succeeds (${r.err ?? ''})`);
    ok(allRows(root) === rowsBefore, `${label}: every table holds the rows it held`);
    ok(JSON.stringify(filesBelow(root)) === filesBefore, `${label}: no file under the root changes`);
  }
  const empty = `${root}/backlog/none`;
  mkdirSync(empty);
  eq(pullIn(config, '--backlog', empty, '--files', 'src/w.js').ids, '', 'an empty backlog folder under the root lists nothing');
  ok(JSON.stringify(filesBelow(root)) === filesBefore, '...and makes no file');
}

section('a fault of the root\'s marker or store exits 1 with its message');
{
  const faults = [
    ['a marker of another schema', (root) => writeFileSync(join(root, mode.MODE_FILE), `${'a'.repeat(64)}\n`), 'holds the marker of schema'],
    ['a deleted store file', (root) => rmSync(join(root, 'aipg-store.db')), 'No state store exists at'],
  ];
  for (const [label, damage, message] of faults) {
    const { root, config, dir } = writerRoot();
    damage(root);
    const r = cli(config, ['pullable', '--backlog', dir, '--files', 'src/w.js']);
    ok(r.code === 1 && r.stdout === '' && r.stderr.startsWith('plan-pull: ') && r.stderr.includes(message), `${label}: exit 1 with the fault's message (${r.code}: ${r.stderr.trim()})`);
  }
}

section('a busy store while the writer hold or the blocked-block lookup reads a store plan fails with the busy message alone');
{
  const busy = Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
  // `reads` store reads succeed before renderAt throws, so 0 fails the writer hold and 1 the blocked-block lookup after it.
  for (const [label, reads] of [['the writer hold', 0], ['the blocked-block lookup', 1]]) {
    const { root, config, file, dir } = writerRoot();
    let calls = 0;
    const renderAt = (...a) => {
      calls += 1;
      if (calls > reads) throw busy;
      return STORE.plan.renderAt(...a);
    };
    const saved = process.env.CLAUDE_CONFIG_DIR;
    let failure = null;
    plan.setStatus(root, file, 'a1', 'done', { now: NOW });
    process.env.CLAUDE_CONFIG_DIR = config;
    try {
      pull.run(['pullable', '--backlog', dir, '--files', 'src/w.js'], () => {}, { ...STORE, plan: { ...STORE.plan, renderAt } });
    } catch (err) {
      failure = err;
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = saved;
    }
    ok(failure?.code === STORE.db.STORE_ERRORS.busy && failure.message.startsWith('The state store was busy') && failure.message.includes('Run the same command again'),
      `${label}: the busy failure keeps its code and names its way on (${failure?.code}: ${failure?.message})`);
    eq(calls, reads + 1, `${label}: the store read that failed is the one this case aims at`);
  }
}

section('the command line under a store root exits 0, also through bin/aipg-plan-pull');
{
  const { root, config, file, dir } = writerRoot();
  plan.setStatus(root, file, 'a1', 'done', { now: NOW });
  const direct = cli(config, ['pullable', '--backlog', dir, '--files', 'src/w.js']);
  eq(`${direct.code}|${idsOf(direct.stdout)}`, '0|w-1', `the CLI lists the entry and exits 0 (${direct.stderr.trim()})`);
  const shell = findShell();
  if (shell) {
    const env = { ...process.env, CLAUDE_CONFIG_DIR: config, PATH: [dirname(process.execPath), process.env.PATH ?? ''].join(delimiter) };
    const r = spawnSync(shell, [LAUNCHER, 'pullable', '--backlog', dir, '--files', 'src/w.js'], { encoding: 'utf8', env });
    eq(`${r.status}|${idsOf(r.stdout)}`, '0|w-1', `...and so does bin/aipg-plan-pull (${r.stderr.trim()})`);
  } else {
    ok(true, 'skipped: no sh on the path and no Git for Windows bin/sh.exe');
  }
}

}

removeTempFolders();
