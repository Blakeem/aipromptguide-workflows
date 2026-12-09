// The round pass of tools/store-fold.mjs: which commands run it, the launch folders and notes folders it loads, the
// lead and order of its lines, a busy store and a failing load at it, the orders of arrival across commands, its
// usages, and one writer for the import and the pass. Each root lies under os.tmpdir(), and each case ends with a
// store that passes check.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import {
  OTHER as FIXTURE_OTHER, REPO as FIXTURE_REPO, T, fixBlock, head, planText, raw, record, removeTempFolders, rows, statusEdit, storeRoot,
  tempFolder, writeAt, writeRun,
} from './store-fixtures.mjs';

// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const fold = await load('tools/store-fold.mjs');
const admin = await load('tools/store-admin.mjs');
const importer = await load('tools/store-import.mjs');
const planEdit = await load('tools/plan-edit.mjs');
const mode = await load('tools/store-mode.mjs');
const storeDb = await load('tools/store-db.mjs');

const ADMIN_CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
const EDIT_CLI = join(REPO_ROOT, 'tools/plan-edit.mjs');
const NOW = T + 50_000;
// The end of each run a case folds, after every load of this file dates its first events and before NOW.
const END_AT = T + 10_000;
// plan-edit.mjs resolves --repo from the working folder, so each repo key here is a path that is absolute on this platform.
const hostKey = (text) => resolve(text).replace(/\\/g, '/');
const REPO = hostKey(FIXTURE_REPO);
const OTHER = hostKey(FIXTURE_OTHER);
const STORE = mode.loadError ? null : { ...(await mode.storeModules()), now: NOW };
const LEAD = 'round ';
const LEDGER_UNFIT = 'a line that fits no form of a develop ledger line';
const NO_PROJECT = 'the file belongs to no project, so the load leaves it out';
const NO_FORM = (engine = 'develop-cycle') => `the file fits no form of the engine ${engine}, so the load wrote no document for it`;
const outsideLine = (root, folder) => `${folder}: the folder lies outside the runs folder ${root}/runs, so the load read no file of it`;
const json = (value) => JSON.stringify(value);
const timesIn = (text, part) => text.split(part).length - 1;
let clock = NOW;
let probes = 0;

eq(fold.loadError?.message ?? null, null, 'tools/store-fold.mjs loads');

const checkLines = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};
/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
const allRows = (root) => raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
  .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => json(r)).sort().join(' | ')}`).join('\n'));
/** The import_source rows the round load and the notes load wrote, which only the round pass writes in these cases. */
const roundSources = (root) => rows(root, "SELECT count(*) AS n FROM import_source WHERE importer_version = 'round-load-1'")[0].n;
/** The text of the current document of the title `title`. */
const textOf = (root, title) => rows(root, 'SELECT b.text FROM document d JOIN document_body b ON b.body_id = d.body_id WHERE d.title = ? AND d.is_current = 1', title)[0]?.text;

/** What plan-edit.mjs run returns for `argv` with the store modules `store` under the host config folder `config`, or `error: <message>`, with its notes, as { out, notes }. */
function commandWith(store, config, argv) {
  const notes = [];
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    return { out: planEdit.run(argv, (line) => notes.push(line), undefined, process.env, store), notes: notes.join('') };
  } catch (err) {
    return { out: `error: ${err.message}`, notes: notes.join('') };
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}
const command = (config, ...argv) => commandWith(STORE, config, argv);

/** The exit code, stdout and stderr of `cli` for `argv`, with `env` added to the environment. */
function spawn(cli, argv, env = {}) {
  const r = spawnSync(process.execPath, [cli, ...argv], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
const adminCli = (...argv) => spawn(ADMIN_CLI, argv);

/** foldRoot of the root of `s` at the next time of the clock with `options` added, or the error it throws. */
function doFold(s, options = {}) {
  clock += 1_000;
  try { return fold.foldRoot(s.root, { configDir: s.config, now: clock, ...options }); } catch (err) { return err; }
}
/** The lines of a foldRoot result or of its error. */
const linesOf = (result) => (result instanceof Error ? result.lines ?? [result.message] : result);
/** The round lines of a foldRoot result or of its error, each without its lead. */
const roundOf = (result) => linesOf(result).filter((line) => line.startsWith(LEAD)).map((line) => line.slice(LEAD.length));

/** A root in store mode whose plans/alpha.md a first load made a store plan of REPO, as { root, config, file }. */
function loadedRoot() {
  const s = storeRoot({ project: [REPO, OTHER] });
  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1', 'a2']));
  command(s.config, 'load', file, '--repo', REPO);
  return { ...s, file };
}

/** A develop record of `runId` on the root of `s` for REPO, with `args` added to its args. */
function hostRecord(s, runId, { args = {}, ...options } = {}) {
  const rec = record(s, { runId, end: END_AT, ...options });
  return { ...rec, args: { ...rec.args, target: { repo: REPO }, ...args } };
}

/** Inserts the launch `n` of the run `runKey` with `columns`, and the run with project 1 when the store lacks it. */
function insertLaunch(root, runKey, n, { engine = 'develop-cycle', reserveCase = 'unreserved', launchDir = null } = {}) {
  raw(root, (db) => {
    const run = db.prepare('SELECT run_id FROM run WHERE key = ?').get(runKey)
      ?? db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, ?, ?, ?) RETURNING run_id').get(runKey, runKey, T);
    db.prepare('INSERT INTO launch(run_id, n, engine, reserve_case, launch_dir, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(run.run_id, n, engine, reserveCase, launchDir, T);
  });
}

/**
 * Writes in the launch folder `folder` of `s` the file odd-<k>.md, which fits no form, and risk-a1-r1.md with a new
 * text, runs `run`, and returns its result with `ran`, true when its output gives the odd file's round line once, the
 * store holds the risk file's new text and two more round-load rows, and `none`, true when the store holds no more.
 */
function passRan(s, folder, run) {
  const k = (probes += 1);
  const rel = folder.slice(s.root.length + 1);
  const odd = writeAt(s.root, `${rel}/odd-${k}.md`, `Odd ${k}.\n`);
  const risk = `Risk ${k}.\n`;
  writeAt(s.root, `${rel}/risk-a1-r1.md`, risk);
  const before = roundSources(s.root);
  const result = run();
  const output = result.notes ?? result.stdout ?? '';
  const ran = timesIn(output, `${LEAD}${odd}: ${NO_FORM()}`) === 1 && roundSources(s.root) === before + 2 && textOf(s.root, `${rel}/risk-a1-r1.md`) === risk;
  return { ...result, ran, none: roundSources(s.root) === before };
}

section('the commands: store-admin fold, args with any flags, one that finds nothing to build or is refused after its fold step, and refine with or without --reserve each run the round pass once');
{
  const s = loadedRoot();
  command(s.config, 'args', s.file, '--reserve', `${s.root}/runs/run-r`);
  const folder = `${s.root}/runs/run-r/launch-1`;
  const ran = (run) => passRan(s, folder, run);

  const folded = ran(() => adminCli('fold', '--root', s.root, '--config-dir', s.config));
  ok(folded.ran && folded.code === 0, `store-admin fold loads the changed round file and prints its round line once (${folded.code}: ${folded.stdout}${folded.stderr})`);
  const plain = ran(() => command(s.config, 'args', s.file));
  ok(plain.ran && !plain.out.startsWith('error: '), `args notes the round line once (${plain.notes})`);
  const foldOnly = ran(() => command(s.config, 'args', s.file, '--fold-only'));
  ok(foldOnly.ran && foldOnly.out === '', `args --fold-only notes it once and prints nothing (${foldOnly.out}|${foldOnly.notes})`);
  const reserved = ran(() => command(s.config, 'args', s.file, '--reserve', `${s.root}/runs/run-r`));
  ok(reserved.ran && JSON.parse(reserved.out).launchDir === `${s.root}/runs/run-r/launch-2`, `args --reserve notes it once before it reserves (${reserved.notes})`);
  mkdirSync(`${s.root}/backlog/empty`, { recursive: true });
  const nothing = ran(() => command(s.config, 'args', '--backlog', `${s.root}/backlog/empty`, '--pack', REPO));
  ok(nothing.ran && nothing.out.endsWith('so there is nothing to build'), `args that finds nothing to build runs it before it throws (${nothing.out.slice(-40)}|${nothing.notes})`);
  const refused = ran(() => command(s.config, 'args', s.file, '--repo', OTHER));
  ok(refused.ran && refused.out.startsWith('error: '), `args refused after its fold step has run it (${refused.out})`);
  const refine = ran(() => command(s.config, 'refine', s.file));
  ok(refine.ran && !refine.out.startsWith('error: '), `refine notes it once (${refine.notes})`);
  const refineReserved = ran(() => command(s.config, 'refine', s.file, '--reserve', `${s.root}/runs/run-r-refine`));
  ok(refineReserved.ran && JSON.parse(refineReserved.out).launchDir === `${s.root}/runs/run-r-refine/launch-1`, `refine --reserve notes it once before it reserves (${refineReserved.notes})`);
  const unloaded = writeAt(s.root, 'plans/unloaded.md', planText(['u1']));
  const refineRefused = ran(() => command(s.config, 'refine', unloaded));
  ok(refineRefused.ran && refineRefused.out.startsWith('error: '), `refine refused after its fold step has run it (${refineRefused.out})`);
  eq(checkLines(s.root), '', 'the store passes check');
}

section('a command whose fold throws, set, load, write, move, the store-admin verbs that fold no root and the agent tools run no round pass, and the next fold loads the folder');
{
  const s = loadedRoot();
  command(s.config, 'args', s.file, '--reserve', `${s.root}/runs/run-r`);
  const folder = `${s.root}/runs/run-r/launch-1`;
  const dup = writeAt(s.root, 'plans/dup.md', planText(['d1']));
  raw(s.root, (db) => db.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, writer_case, created_at) VALUES (1, 'plans/dup', 'authored', 'draft', ?, 'none', ?)").run(`${s.root}/elsewhere/dup.md`, T));
  writeRun(s.config, 'wf_dup', { record: hostRecord(s, 'run-d', { edits: [statusEdit(dup, 'd1')] }) });
  const failedFold = passRan(s, folder, () => adminCli('fold', '--root', s.root, '--config-dir', s.config));
  ok(failedFold.code === 1 && failedFold.none, `fold whose fold of a run throws runs no round pass (${failedFold.stderr.trim()})`);
  const failedArgs = passRan(s, folder, () => command(s.config, 'args', s.file));
  ok(failedArgs.out.includes('was not folded') && failedArgs.none, `args whose fold throws runs none (${failedArgs.out})`);
  const failedRefine = passRan(s, folder, () => command(s.config, 'refine', s.file));
  ok(failedRefine.out.includes('was not folded') && failedRefine.none, `refine whose fold throws runs none (${failedRefine.out})`);
  raw(s.root, (db) => db.prepare("DELETE FROM plan WHERE name = 'plans/dup'").run());

  const backlog = writeAt(s.root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  const target = writeAt(s.root, 'backlog/app/c.md', `${head()}${fixBlock('c1')}`);
  const dump = join(tempFolder(), 'dump');
  const loadRoot = realpathSync.native(tempFolder()).replace(/\\/g, '/');
  // restore moves the live store to the trash, so it goes to an XDG trash under os.tmpdir().
  const trash = { AIPG_TRASH_BACKEND: 'xdg', XDG_DATA_HOME: tempFolder() };
  let backup = '';
  const others = [
    () => command(s.config, 'set', s.file, 'a1', 'status=done'), () => command(s.config, 'set', s.file, 'a1', 'model=opus'), () => command(s.config, 'load', s.file),
    () => command(s.config, 'move', backlog, 'b1-one', target, 'c1'), () => { rmSync(s.file); return command(s.config, 'write', s.file); },
    () => adminCli('fold', '--root', s.root, '--clear', 'wf_none', s.file), () => adminCli('ingest', '--root', s.root, '--config-dir', s.config),
    () => adminCli('check', '--root', s.root), () => { const r = adminCli('backup', '--root', s.root); backup = r.stdout.trim(); return r; },
    () => adminCli('dump', dump, '--root', s.root), () => adminCli('migrate', '--root', s.root), () => spawn(ADMIN_CLI, ['restore', backup, '--root', s.root], trash),
    () => adminCli('load', dump, '--root', loadRoot),
  ];
  const results = others.map((run) => passRan(s, folder, run));
  eq(results.map((r, i) => (r.none && !(r.stdout ?? r.notes ?? '').includes(LEAD) ? '' : i)).join(''), '',
    `set, load, move, write and the store-admin verbs fold --clear, ingest, check, backup, dump, migrate, restore and load run no round pass (${results.map((r) => r.out ?? `${r.code}${r.stderr.trim()}`).join(' | ')})`);
  eq(results.slice(5).map((r) => r.code).join(), '1,0,0,0,0,0,0,0', '...and each store-admin verb runs, fold --clear of no hold refused');
  const agentTools = ['plan-block.mjs', 'plan-pull.mjs', 'plan-entry.mjs', 'plan-save.mjs'];
  eq(agentTools.filter((name) => /\b(foldRoot|loadRoundFiles|loadNotesFolder)\b/.test(readFileSync(join(REPO_ROOT, 'tools', name), 'utf8'))).join(), '',
    'no agent tool names foldRoot or a load of the round pass');
  const pending = roundSources(s.root);
  const next = adminCli('fold', '--root', s.root, '--config-dir', s.config);
  ok(next.code === 0 && next.stdout.includes(`${LEAD}${folder}/odd-${probes}.md: ${NO_FORM()}\n`) && roundSources(s.root) > pending
    && textOf(s.root, 'runs/run-r/launch-1/risk-a1-r1.md') === `Risk ${probes}.\n`, `the next fold loads the folder (${next.code}: ${next.stderr.trim()})`);
  eq(checkLines(s.root), '', 'the store passes check');
}

section('import and adopt run no round pass, and the first fold after adopt loads the launch of a run that adopt\'s ingest wrote and not that of a run the import wrote');
{
  const s = storeRoot({ marker: false });
  writeRun(s.config, 'wf_i', { record: record(s, { runId: 'run-i', end: END_AT }) });
  const fileI = writeAt(s.root, 'runs/run-i/launch-1/odd.md', 'Odd.\n');
  const imported = adminCli('import', '--root', s.root, '--config-dir', s.config);
  writeRun(s.config, 'wf_a', { record: record(s, { runId: 'run-a', end: END_AT }) });
  const fileA = writeAt(s.root, 'runs/run-a/launch-1/odd.md', 'Odd.\n');
  const adopted = adminCli('adopt', '--root', s.root, '--config-dir', s.config);
  ok(imported.code === 0 && adopted.code === 0 && ![imported, adopted].some((r) => r.stdout.split('\n').some((line) => line.startsWith(LEAD))) && roundSources(s.root) === 0,
    `import and adopt exit 0, print no round line and write no row of the round load (${imported.stderr.trim()} | ${adopted.stderr.trim()})`);
  const next = adminCli('fold', '--root', s.root, '--config-dir', s.config);
  eq(next.stdout, `${LEAD}${fileA}: ${NO_FORM()}\n`, `the first fold after adopt loads the launch adopt's ingest wrote and not the imported one (${fileI})`);
  eq(checkLines(s.root), '', 'the store passes check');
}

section('the launch folders: each pass launch of each pass run in order, a reserved launch through its launch_dir, an unreserved one through launch-<n> of its state folder, no launch 0, no imported launch, no launch or run of another engine, and a launch_dir outside the runs folder on each fold');
{
  const s = loadedRoot();
  command(s.config, 'args', s.file, '--reserve', `${s.root}/runs/run-a`);
  insertLaunch(s.root, 'run-a', 2);
  insertLaunch(s.root, 'run-a', 0);
  insertLaunch(s.root, 'run-a', 3, { reserveCase: 'imported' });
  insertLaunch(s.root, 'run-a', 4, { engine: 'decide-cycle' });
  insertLaunch(s.root, 'run-o', 1, { engine: 'decide-cycle' });
  const outside = `${s.root}/deep/run-x/launch-1`;
  insertLaunch(s.root, 'run-x', 1, { launchDir: outside });
  const odd = (rel) => writeAt(s.root, `${rel}/odd.md`, 'Odd.\n');
  const [first, second] = ['runs/run-a/launch-1', 'runs/run-a/launch-2'].map(odd);
  for (const rel of ['runs/run-a/launch-0', 'runs/run-a/launch-3', 'runs/run-a/launch-4', 'runs/run-o/launch-1', 'deep/run-x/launch-1']) odd(rel);
  writeAt(s.root, 'runs/run-a/launch-0/risk-a1-r1.md', 'Risk of launch 0.\n');
  writeAt(s.root, 'runs/run-a/launch-1/risk-a1-r1.md', 'Risk.\n');
  const result = doFold(s);
  eq(json(roundOf(result)), json([`${first}: ${NO_FORM()}`, `${second}: ${NO_FORM()}`, outsideLine(s.root, outside)]),
    'the pass reads launches 1 and 2 of run-a in order, then gives the line of the launch_dir outside the runs folder, and reads no other folder');
  eq(rows(s.root, `SELECT d.title, u.key, o.n FROM document d JOIN unit u ON u.unit_id = d.unit_id JOIN round o ON o.round_id = d.round_id WHERE d.kind = 'risk'`)
    .map((row) => `${row.title}|${row.key}|${row.n}`).join(), 'runs/run-a/launch-1/risk-a1-r1.md|a1|1', '...and loads the risk file of the reserved launch into its unit and round, and none of launch 0');
  eq(checkLines(s.root), '', '...and the store passes check');
  const before = allRows(s.root);
  eq(json(roundOf(doFold(s))), json([outsideLine(s.root, outside)]), 'a second fold gives only the line of the launch_dir outside the runs folder');
  ok(allRows(s.root) === before, '...and writes no row');
}

section('the notes folders: a notes dir with spaces around it, read once for two pass runs and with the runs of the store that name it, a relative notes dir, a notes dir inside a launch folder, and one whose canonical path cannot be made');
{
  const s = storeRoot();
  const shared = `${s.root}/runs/shared-notes`;
  const inside = `${s.root}/runs/run-in/launch-1/in-notes`;
  writeRun(s.config, 'wf_n1', { record: record(s, { runId: 'run-n1', end: END_AT }) });
  writeRun(s.config, 'wf_n2', { record: record(s, { runId: 'run-n2', end: END_AT }) });
  writeRun(s.config, 'wf_d', { record: record(s, { runId: 'run-d', end: END_AT, workflowName: 'decide-cycle' }) });
  writeRun(s.config, 'wf_rel', { record: record(s, { runId: 'run-rel', end: END_AT }) });
  writeRun(s.config, 'wf_in', { record: record(s, { runId: 'run-in', end: END_AT }) });
  writeRun(s.config, 'wf_bad', { record: record(s, { runId: 'run-bad', end: END_AT }) });
  admin.ingestStore(s.root, { configDir: s.config, now: NOW });
  // Set in args_json after ingest, so each value reaches the pass as the store holds it.
  const notesOf = { wf_n1: `  ${shared}  `, wf_n2: shared, wf_d: shared, wf_rel: 'runs/rel-notes', wf_in: inside, wf_bad: `${s.root}/runs/bad${String.fromCharCode(0)}-notes` };
  raw(s.root, (db) => {
    for (const [wfId, dir] of Object.entries(notesOf)) db.prepare('UPDATE workflow_run SET args_json = ? WHERE wf_id = ?').run(json({ root: s.root, notes: { dir } }), wfId);
  });
  writeAt(s.root, 'runs/shared-notes/SURVEY.md', '# Survey\n');
  writeAt(s.root, 'runs/shared-notes/answers.md', 'Q1: yes\n');
  writeAt(s.root, 'runs/rel-notes/x.md', 'Relative.\n');
  const insideFile = writeAt(s.root, 'runs/run-in/launch-1/in-notes/y.md', 'Inside.\n');
  const keyOf = new Map(rows(s.root, 'SELECT run_id, key FROM run').map((row) => [row.run_id, row.key]));
  const calls = [];
  const loadNotes = (db, args) => {
    calls.push(`${args.folder}|${args.runIds.map((id) => keyOf.get(id)).sort().join(',')}`);
    return importer.loadNotesFolder(db, args);
  };
  const result = doFold(s, { loadNotes });
  eq(json(calls), json([`${inside}|run-in`, `${shared}|run-d,run-n1,run-n2`]),
    'the pass loads each distinct absolute notes dir once in the order of its text, with the run of each workflow run that names it, and no relative one or one of no canonical path');
  eq(json(roundOf(result)), json([`${insideFile}: ${NO_FORM()}`]), '...and a notes dir inside a launch folder gives the round load\'s line of no form for its file');
  eq(rows(s.root, "SELECT d.title, r.key FROM document d JOIN run r ON r.run_id = d.run_id WHERE d.kind IN ('survey-digest', 'survey-answers', 'notes') ORDER BY d.title")
    .map((row) => `${row.title}|${row.key}`).join(), 'runs/shared-notes/SURVEY.md|run-d,runs/shared-notes/answers.md|run-d', '...and loads the files of the shared folder alone');
  eq(checkLines(s.root), '', '...and the store passes check');
  const before = allRows(s.root);
  calls.length = 0;
  eq(json(roundOf(doFold(s, { loadNotes }))), '[]', 'a second fold gives no round line, since the line of no form comes once per text');
  ok(calls.length === 2 && allRows(s.root) === before, `...reads each notes folder once more and writes no row (${calls.join(' | ')})`);
}

section('a notes folder that a refine run\'s record names first stays with that run after its develop run names it too');
{
  const s = storeRoot();
  const notes = `${s.root}/runs/run-q-notes`;
  const refineRecord = record(s, { runId: 'run-q', end: END_AT, workflowName: 'refine-cycle' });
  writeRun(s.config, 'wf_qr', { record: { ...refineRecord, args: { ...refineRecord.args, launchDir: `${s.root}/runs/run-q-refine/launch-1`, notes: { dir: notes } } } });
  writeAt(s.root, 'runs/run-q-notes/first.md', 'First.\n');
  eq(json(roundOf(doFold(s))), '[]', 'the first fold gives no line');
  const developRecord = record(s, { runId: 'run-q', end: END_AT + 1_000 });
  writeRun(s.config, 'wf_qd', { record: { ...developRecord, args: { ...developRecord.args, notes: { dir: notes } } } });
  writeAt(s.root, 'runs/run-q-notes/second.md', 'Second.\n');
  eq(json(roundOf(doFold(s))), '[]', 'the fold after the develop record gives no line');
  eq(rows(s.root, "SELECT d.title, r.key FROM document d JOIN run r ON r.run_id = d.run_id WHERE d.kind = 'notes' ORDER BY d.title").map((row) => `${row.title}|${row.key}`).join(),
    'runs/run-q-notes/first.md|run-q-refine,runs/run-q-notes/second.md|run-q-refine', 'each file of the folder stays a document of the refine run');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('the lead and the order: store-admin fold prints the round lines after the ledger lines and before the entry lines and the write-back lines and exits 0, and args and refine note them on stderr');
{
  const s = loadedRoot();
  command(s.config, 'args', s.file, '--reserve', `${s.root}/runs/run-r`);
  writeRun(s.config, 'wf_r', { record: hostRecord(s, 'run-r', { edits: [statusEdit(s.file, 'a1'), statusEdit(s.file, 'zz')] }) });
  const ledger = writeAt(s.root, 'runs/run-r/gate/DISMISSED-x.md', '# a heading\n');
  const odd = writeAt(s.root, 'runs/run-r/launch-1/odd.md', 'Odd.\n');
  const entry = writeAt(s.root, 'backlog/nowhere/p.md', `${head()}${fixBlock('p1')}`);
  appendFileSync(s.file, 'An owner line.\n');
  const r = adminCli('fold', '--root', s.root, '--config-dir', s.config);
  eq(`${r.code}|${r.stdout}`, `0|${[`wf_r sets block zz of ${s.file}, which the plan holds no block of, so the edit is not applied`, `ledger ${ledger}: line 1: ${LEDGER_UNFIT}`,
    `${LEAD}${odd}: ${NO_FORM()}`, `entry ${entry}: ${NO_PROJECT}`, `the plan file ${s.file} keeps its old status lines, since its text is not the text the store last read or wrote`,
  ].join('\n')}\n`, `fold prints the round line after the ledger line and before the entry line and the write-back line (${r.stderr.trim()})`);

  const orderIn = (notes, k) => {
    const at = (line) => notes.indexOf(line);
    const round = `${LEAD}${s.root}/runs/run-r/launch-1/odd-${k}.md: ${NO_FORM()}`;
    return at(`ledger ${ledger}: line 1`) >= 0 && at(round) > at(`ledger ${ledger}: line 1`) && at(`entry ${s.root}/backlog/nowhere/q${k}.md`) > at(round);
  };
  for (const [k, argv] of [[1, ['args', s.file]], [2, ['refine', s.file]]]) {
    writeAt(s.root, 'runs/run-r/gate/DISMISSED-x.md', `# a heading ${k}\n`);
    writeAt(s.root, `runs/run-r/launch-1/odd-${k}.md`, 'Odd.\n');
    writeAt(s.root, `backlog/nowhere/q${k}.md`, `${head()}${fixBlock(`q${k}`)}`);
    const { out, notes } = command(s.config, ...argv);
    ok(!out.startsWith('error: ') && orderIn(notes, k), `${argv[0]} notes the round line after the ledger line and before the entry line (${out.slice(0, 60)}|${notes})`);
  }
  eq(checkLines(s.root), '', 'the store passes check');
}

section('a busy store at a load of the round pass stops it and throws with the ledger lines and the round lines before it and the write-back lines, fold exits 3 and args 1, a load that throws another error gives its folder line and the next launch loads, and a busy entry pass throws with the round lines before its own');
{
  const s = loadedRoot();
  command(s.config, 'args', s.file, '--reserve', `${s.root}/runs/run-r`);
  command(s.config, 'args', s.file, '--reserve', `${s.root}/runs/run-r`);
  writeRun(s.config, 'wf_r', { record: hostRecord(s, 'run-r', { launch: 2, edits: [statusEdit(s.file, 'a1')] }) });
  const ledger = writeAt(s.root, 'runs/run-r/gate/DISMISSED-x.md', '# a heading\n');
  const odd = writeAt(s.root, 'runs/run-r/launch-1/odd.md', 'Odd.\n');
  const oddTwo = writeAt(s.root, 'runs/run-r/launch-2/odd.md', 'Odd.\n');
  appendFileSync(s.file, 'An owner line.\n');
  const busyAtTwo = (db, args) => {
    if (args.folder.endsWith('/launch-2')) throw new storeDb.StoreError(storeDb.STORE_ERRORS.busy, 'The state store was busy, from a stand-in.');
    return importer.loadRoundFiles(db, args);
  };
  const busy = doFold(s, { loadRounds: busyAtTwo });
  eq(`${busy?.code}|${busy?.message}`, 'STORE_BUSY|The state store was busy, from a stand-in.', 'a busy store at a round load throws its own error');
  eq(json(busy?.lines), json([`ledger ${ledger}: line 1: ${LEDGER_UNFIT}`, `${LEAD}${odd}: ${NO_FORM()}`,
    `the plan file ${s.file} keeps its old status lines, since its text is not the text the store last read or wrote`]),
  '...with the ledger line, the round line of the load before it, then the write-back line of the plan the fold changed');
  eq(rows(s.root, "SELECT b.status FROM block b WHERE b.key = 'a1'")[0]?.status, 'done', '...after the fold committed');

  const throwsAtOne = (db, args) => {
    if (args.folder.endsWith('/launch-1')) throw new Error('a stand-in failure');
    return importer.loadRoundFiles(db, args);
  };
  eq(json(roundOf(doFold(s, { loadRounds: throwsAtOne }))), json([
    `${s.root}/runs/run-r/launch-1: the load wrote nothing for the folder, and the next load tries again: a stand-in failure`, `${oddTwo}: ${NO_FORM()}`,
  ]), 'a load that throws another error gives its folder line, and the next launch loads');
  eq(checkLines(s.root), '', 'the store passes check');

  const t = storeRoot({ project: [REPO, OTHER] });
  const fix = writeAt(t.root, 'plans/fix.md', `${head()}${fixBlock('f1')}`);
  // The newest launch's parent folder is missing, so the ledger pass opens no transaction and the held lock first stops a round load.
  insertLaunch(t.root, 'run-b', 1, { launchDir: `${t.root}/runs/run-b/launch-1` });
  insertLaunch(t.root, 'run-b', 2, { launchDir: `${t.root}/runs/gone/launch-2` });
  const oddB = writeAt(t.root, 'runs/run-b/launch-1/odd.md', 'Odd.\n');
  const empty = tempFolder();
  const lock = new DatabaseSync(join(t.root, 'aipg-store.db'));
  let folded = null;
  let argsRun = null;
  lock.exec('BEGIN IMMEDIATE');
  try {
    folded = adminCli('fold', '--root', t.root, '--config-dir', empty);
    argsRun = spawn(EDIT_CLI, ['args', fix], { CLAUDE_CONFIG_DIR: empty });
  } finally { lock.exec('ROLLBACK'); lock.close(); }
  ok(folded.code === 3 && folded.stderr.startsWith('store-admin: The state store was busy'), `fold exits 3 for a busy store at a round load (${folded.code}: ${folded.stderr.trim()})`);
  ok(argsRun.code === 1 && argsRun.stderr.includes('The state store was busy'), `args exits 1 for a busy store at a round load (${argsRun.code}: ${argsRun.stderr.trim()})`);
  const next = adminCli('fold', '--root', t.root, '--config-dir', empty);
  ok(next.code === 0 && next.stdout.startsWith(`${LEAD}${oddB}: ${NO_FORM()}\n`), `the next fold loads the folder (${next.code}: ${next.stdout}${next.stderr})`);
  eq(checkLines(t.root), '', 'the store passes check');

  // Stand-in loads that write nothing let the held lock first stop the entry pass, after a no-text file gives its line.
  const u = storeRoot({ project: [REPO, OTHER] });
  insertLaunch(u.root, 'run-u', 1);
  mkdirSync(`${u.root}/backlog/app`, { recursive: true });
  writeFileSync(`${u.root}/backlog/app/a.md`, Buffer.from([0xff, 0xfe, 0x00]));
  writeAt(u.root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  const held = new DatabaseSync(join(u.root, 'aipg-store.db'));
  let thrown = null;
  held.exec('BEGIN IMMEDIATE');
  try {
    fold.foldRoot(u.root, {
      configDir: empty, now: NOW, loadFolder: () => ({ lines: ['a line of a ledger load'] }), loadRounds: () => ({ lines: ['a line of a round load'] }),
      entries: { named: [], hint: null },
    });
  } catch (err) { thrown = err; } finally { held.exec('ROLLBACK'); held.close(); }
  eq(`${thrown?.code}|${json(thrown?.lines)}`, `STORE_BUSY|${json(['ledger a line of a ledger load', `${LEAD}a line of a round load`,
    `entry ${u.root}/backlog/app/a.md: the file is no UTF-8 text, so the load left it out`])}`, 'a busy entry pass throws with the ledger line, the round line, then its own line before the busy load');
}

section('the orders of arrival across commands: a round file before its record takes its call at the fold after the record\'s ingest with no new row, a record first, and a replay that changes a file');
{
  const agents = [{ id: 'a1', index: 1, label: 'develop a1 r1' }, { id: 'a2', index: 2, label: 'develop-closing a1' }];
  const callsOf = (root) => rows(root, `SELECT d.title, c.role, o.n FROM document d LEFT JOIN agent_call c ON c.agent_call_id = d.created_by_call_id
    LEFT JOIN round o ON o.round_id = c.round_id WHERE d.kind = 'risk' ORDER BY d.document_id`).map((row) => `${row.title.split('/').pop()}=${row.role === null ? '-' : `${row.role}@${row.n}`}`).join(',');
  const roundsOf = (root) => rows(root, 'SELECT u.key, o.n, o.is_closing FROM round o JOIN unit u ON u.unit_id = o.unit_id ORDER BY u.key, o.n').map((row) => `${row.key} r${row.n} ${row.is_closing}`).join(',');
  const settled = (s, name) => {
    const before = allRows(s.root);
    eq(json(roundOf(doFold(s))), '[]', `${name}: the next fold gives no round line`);
    ok(allRows(s.root) === before, `${name}: ...and writes no row`);
  };

  const fileFirst = loadedRoot();
  command(fileFirst.config, 'args', fileFirst.file, '--reserve', `${fileFirst.root}/runs/run-r`);
  writeAt(fileFirst.root, 'runs/run-r/launch-1/risk-a1-r1.md', 'Risk 1.\n');
  writeAt(fileFirst.root, 'runs/run-r/launch-1/risk-a1-r2.md', 'Risk 2.\n');
  eq(json(roundOf(doFold(fileFirst))), '[]', 'file first: the fold gives no round line');
  eq(`${callsOf(fileFirst.root)}|${roundsOf(fileFirst.root)}`, 'risk-a1-r1.md=-,risk-a1-r2.md=-|a1 r1 0,a1 r2 0', 'file first: each document holds no call, and its rounds have is_closing 0');
  const riskRows = (root) => json(rows(root, "SELECT document_id, seq, is_current FROM document WHERE kind = 'risk' ORDER BY document_id"));
  const riskBefore = riskRows(fileFirst.root);
  writeRun(fileFirst.config, 'wf_r', { record: hostRecord(fileFirst, 'run-r'), agents });
  eq(json(roundOf(doFold(fileFirst))), '[]', 'file first: the fold after the record gives no round line');
  eq(`${callsOf(fileFirst.root)}|${roundsOf(fileFirst.root)}`, 'risk-a1-r1.md=develop@1,risk-a1-r2.md=develop@2|a1 r1 0,a1 r2 1',
    'file first: each document takes its call and the closing round takes is_closing 1');
  eq(riskRows(fileFirst.root), riskBefore, '...on the same rows, with no new one');
  eq(checkLines(fileFirst.root), '', '...and the store passes check');
  settled(fileFirst, 'file first');

  const recordFirst = loadedRoot();
  command(recordFirst.config, 'args', recordFirst.file, '--reserve', `${recordFirst.root}/runs/run-r`);
  writeRun(recordFirst.config, 'wf_r', { record: hostRecord(recordFirst, 'run-r'), agents });
  eq(json(roundOf(doFold(recordFirst))), '[]', 'record first: the fold gives no round line');
  writeAt(recordFirst.root, 'runs/run-r/launch-1/risk-a1-r1.md', 'Risk 1.\n');
  writeAt(recordFirst.root, 'runs/run-r/launch-1/risk-a1-r2.md', 'Risk 2.\n');
  eq(json(roundOf(doFold(recordFirst))), '[]', 'record first: the fold after the files gives no round line');
  eq(`${callsOf(recordFirst.root)}|${roundsOf(recordFirst.root)}`, 'risk-a1-r1.md=develop@1,risk-a1-r2.md=develop@2|a1 r1 0,a1 r2 1', 'record first: each document takes its call, and the closing round keeps is_closing 1');
  writeAt(recordFirst.root, 'runs/run-r/launch-1/risk-a1-r2.md', 'Risk 2, changed.\n');
  writeRun(recordFirst.config, 'wf_r', { record: hostRecord(recordFirst, 'run-r', { end: END_AT + 1_000 }), agents });
  eq(json(roundOf(doFold(recordFirst))), '[]', 'a replay with a changed file: the fold gives no round line');
  eq(`${callsOf(recordFirst.root)}|${roundsOf(recordFirst.root)}|${textOf(recordFirst.root, 'runs/run-r/launch-1/risk-a1-r2.md')}`,
    'risk-a1-r1.md=develop@1,risk-a1-r2.md=develop@2,risk-a1-r2.md=develop@2|a1 r1 0,a1 r2 1|Risk 2, changed.\n', '...and the changed file replaces its document, which takes its call');
  eq(checkLines(recordFirst.root), '', '...and the store passes check');
  settled(recordFirst, 'the replay');
}

section('the usages name the round pass and its lines, and keep the phrases their tests pin');
{
  const adminUsage = adminCli('--help').stdout.replace(/\s+/g, ' ');
  ok(['then run the ledger pass, which loads the ledger files of each develop and refine run with a launch the import did not write',
    'then the round pass, which loads the round files of each such launch and the notes folders their runs name, then the entry pass, which loads every backlog file, audit issue file and plan file under <root>/plans/ with a fix block',
    'then the round pass\'s lines, each "round " and a line of a load, one per problem a load finds, then the entry pass\'s lines, each "entry " and a line of the pass',
  ].every((phrase) => adminUsage.includes(phrase)), 'the fold usage of store-admin.mjs names the round pass between the ledger pass and the entry pass, and its lines between theirs');
  const editUsage = (() => { try { planEdit.run(['bogus']); return ''; } catch (err) { return err.message.replace(/\s+/g, ' '); } })();
  ok(['That fold step also loads the ledger files of each develop and refine run with a launch the import did not write, with its lines on stderr.',
    'That fold step, in args and in refine, then loads the round files of each such launch and the notes folders their runs name, with their lines on stderr.',
    'After its file writes, and before --fold-only returns and --reserve reserves, args loads every entry file of the root', 'and refine loads them in its fold step',
  ].every((phrase) => editUsage.includes(phrase)), 'the usage of plan-edit.mjs names the round pass of args and refine');
  const guide = readFileSync(join(REPO_ROOT, 'CLAUDE.md'), 'utf8').replace(/\s+/g, ' ');
  ok(guide.includes('A plan file that holds a fix block and every backlog file stay file plans in store mode.')
    && guide.includes('loads every entry file into the store, `plan-edit.mjs args` after its own file writes')
    && guide.includes('Each command that folds also loads, as documents, the round files of each launch of engine `develop-cycle` or `refine-cycle`'),
  'the root guide keeps its pinned sentences and names the round pass');
}

section('one writer: the import of a root and the fold of the same root write the same documents of the round kinds and the notes kinds');
{
  const ROUND_KINDS = ['quality-review', 'acceptance-review', 'risk', 'commit-message', 'pulled-list', 'sweep-report', 'critique', 'plan-read', 'save-output'];
  const NOTES_KINDS = ['survey-digest', 'survey-answers', 'notes'];
  const sameRoot = (marker) => {
    const s = storeRoot({ marker });
    const dev = record(s, { runId: 'run-dev', end: END_AT });
    const devAgents = ['develop blk-a r1', 'quality blk-a r1', 'acceptance blk-a r1', 'develop-closing blk-a', 'final-sweep'].map((label, i) => ({ id: `d${i}`, index: i, label }));
    writeRun(s.config, 'wf_dev', { record: { ...dev, args: { ...dev.args, notes: { dir: `${s.root}/runs/run-dev-notes` } } }, agents: devAgents });
    const ref = record(s, { runId: 'run-ref', end: END_AT, workflowName: 'refine-cycle' });
    writeRun(s.config, 'wf_ref', {
      record: { ...ref, args: { ...ref.args, launchDir: `${s.root}/runs/run-ref-refine/launch-1` } },
      agents: [{ id: 'r0', index: 0, label: 'plan-critic r1' }, { id: 'r1', index: 1, label: 'plan-editor r1' }],
    });
    for (const rel of ['gate/quality-review-blk-a-r1.md', 'acceptance-review-blk-a-r1.md', 'risk-blk-a-r1.md', 'risk-blk-a-r2.md', 'commit-blk-a.txt', 'PULLED-blk-a.md', 'SWEEP.md']) {
      // A pulled list's lines are entry ids, so an empty one names no id that the store lacks.
      writeAt(s.root, `runs/run-dev/launch-1/${rel}`, rel.startsWith('PULLED-') ? '' : `Text of ${rel}.\n`);
    }
    for (const rel of ['plan-critique-1.md', 'plan-read-1.md', 'plan-save-1.txt']) writeAt(s.root, `runs/run-ref-refine/launch-1/${rel}`, `Text of ${rel}.\n`);
    writeAt(s.root, 'runs/run-dev-notes/SURVEY.md', '# Survey\n');
    writeAt(s.root, 'runs/run-dev-notes/answers.md', 'Q1: yes\n');
    writeAt(s.root, 'runs/run-dev-notes/plain.md', 'Plain.\n');
    writeAt(s.root, 'runs/run-dev-notes/sub/deep.md', 'Deep.\n');
    return s;
  };
  const documentsOf = (root) => rows(root, `SELECT d.kind, coalesce(rd.key, rl.key) AS run, l.n AS launch, u.key AS unit, o.n AS round, d.part, d.title, d.format, b.text,
      c.role, cu.key AS call_unit, co.n AS call_round
    FROM document d JOIN document_body b ON b.body_id = d.body_id LEFT JOIN run rd ON rd.run_id = d.run_id LEFT JOIN launch l ON l.launch_id = d.launch_id
    LEFT JOIN run rl ON rl.run_id = l.run_id LEFT JOIN unit u ON u.unit_id = d.unit_id LEFT JOIN round o ON o.round_id = d.round_id
    LEFT JOIN agent_call c ON c.agent_call_id = d.created_by_call_id LEFT JOIN unit cu ON cu.unit_id = c.unit_id LEFT JOIN round co ON co.round_id = c.round_id
    WHERE d.is_current = 1 AND d.kind IN (SELECT value FROM json_each(?))`, json([...ROUND_KINDS, ...NOTES_KINDS])).map((row) => json(row)).sort();

  const imported = sameRoot(false);
  importer.importStore(imported.root, { configDir: imported.config, now: NOW });
  const folded = sameRoot(true);
  const lines = linesOf(doFold(folded));
  const want = documentsOf(imported.root).map((line) => line.split(imported.root).join('<root>'));
  const got = documentsOf(folded.root).map((line) => line.split(folded.root).join('<root>'));
  ok(want.length === 14 && json(lines) === '[]', `the import writes a document of each round file and notes file, and the fold gives no line (${want.length} | ${lines.join(' | ')})`);
  eq(got.join('\n'), want.join('\n'), 'the fold writes the same documents by kind, run, launch, unit, round, part, title, format, body text and call');
  eq(`${checkLines(imported.root)}|${checkLines(folded.root)}`, '|', 'both stores pass check');
}

removeTempFolders();
