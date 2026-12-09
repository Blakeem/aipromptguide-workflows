// tools/plan-edit.mjs under a state root in store mode: load, write and set of a store plan and of a plan file the
// store does not hold yet, args with the store fold and the rows of a store plan, args --backlog with the holds that
// read a store plan from the store, the refusals of args, move as in file mode, the faults of the root's marker, and the
// ledger pass that the fold step of args and refine runs. Each root lies under os.tmpdir().
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import {
  OTHER as FIXTURE_OTHER, REPO as FIXTURE_REPO, T, block, fixBlock, head, noSqliteHooks, planText, raw, record, removeTempFolders, rows, statusEdit,
  storeRoot, tempFolder, writeAt, writeRun,
} from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const planEdit = await load('tools/plan-edit.mjs');
const grammar = await load('tools/plan-block.mjs');
const admin = await load('tools/store-admin.mjs');
const mode = await load('tools/store-mode.mjs');
const settings = await load('tools/project-settings.mjs');
const importer = await load('tools/store-import.mjs');

const CLI = join(REPO_ROOT, 'tools/plan-edit.mjs');
const FOLDS = foldsCase(process.platform);
const NOW = T + 50_000;
// load resolves --repo from the working folder, so each repo key here is a path that is absolute on this platform.
const hostKey = (text) => resolve(text).replace(/\\/g, '/');
const REPO = hostKey(FIXTURE_REPO);
const OTHER = hostKey(FIXTURE_OTHER);
const NEW_REPO = hostKey('E:/repos/fresh');
const ELSEWHERE = 'E:/elsewhere/repo';
const STORE = mode.loadError ? null : { ...(await mode.storeModules()), now: NOW };

eq(typeof planEdit.main, 'function', 'tools/plan-edit.mjs exports main');

/** What run returns for `argv` with the store modules and the fixed time, or `error: <message>` when it throws. */
function edit(...argv) {
  try {
    return planEdit.run(argv, () => {}, undefined, process.env, STORE);
  } catch (err) {
    return `error: ${err.message}`;
  }
}

/** The exit code, stdout and stderr of the CLI for `argv`. */
function cli(...argv) {
  const r = spawnSync(process.execPath, [CLI, ...argv], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const checkLines = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};
const planRows = (root) => rows(root, `SELECT p.*, j.key AS project_key, b.text AS recorded FROM plan p JOIN project j USING (project_id)
  LEFT JOIN document_body b ON b.body_id = p.working_body_id ORDER BY p.plan_id`);
const revisions = (root, file) => rows(root, 'SELECT r.rev, r.kind FROM plan_revision r JOIN plan p USING (plan_id) WHERE p.working_path = ? ORDER BY r.rev', file)
  .map((r) => `${r.rev}:${r.kind}`).join(',');
const statusesOf = (root, file) => Object.fromEntries(rows(root, 'SELECT b.key, b.status FROM block b JOIN plan p USING (plan_id) WHERE p.working_path = ? ORDER BY b.key', file)
  .map((row) => [row.key, row.status]));

// The end of each run the args cases fold, after every load of this file dates its first events and before NOW.
const END_AT = T + 10_000;
const slashed = (text) => text.replace(/\\/g, '/');

/** A develop record of the root of `s` whose result holds `edits`, for the project REPO as this platform spells it. */
function runRecord(s, options) {
  const rec = record(s, options);
  return { ...rec, args: { ...rec.args, target: { repo: REPO } } };
}

/** What run returns for `args <argv>` under the host config folder `config`, or `error: <message>`, with its notes, as { out, notes }. */
const argsIn = (config, ...argv) => argsWith(STORE, config, ...argv);

/** argsIn with the store modules `store`, such as STORE with one function that fails. */
const argsWith = (store, config, ...argv) => commandWith(store, config, ['args', ...argv]);

/** What run returns for `refine <argv>` with the store modules `store` under the host config folder `config`, as argsWith gives it. */
const refineWith = (store, config, ...argv) => commandWith(store, config, ['refine', ...argv]);
const refineIn = (config, ...argv) => refineWith(STORE, config, ...argv);

/** What run returns for `argv` with the store modules `store` under the host config folder `config`, or `error: <message>`, with its notes, as { out, notes }. */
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

/** The rows that args printed as `<id>:<status>[:<rev>]`, or the output itself when it is no JSON. */
const rowsOf = (out) => {
  try {
    return JSON.parse(out).plans.map((r) => `${r.id}:${r.status}${r.rev === undefined ? '' : `:${r.rev}`}`).join(',');
  } catch { return out; }
};

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
const allRows = (root) => raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
  .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => JSON.stringify(r)).sort().join(' | ')}`).join('\n'));

// The --backlog folder of the args cases, below the root.
const BACKLOG_REL = 'backlog/app';
// The tables whose rows the entry pass writes for a new backlog file of a project and a new one of no project.
const ENTRY_PASS_TABLES = 'block,block_revision,document_body,entry,entry_file,entry_revision,import_source,plan,plan_revision,revision_entry,status_event';

/**
 * A backlog file of the one fix block `name`, whose header names block `writer` of run run-w as its writer unless
 * `writer` is null, with one open ACTIONABLE entry per `[id, file, ...extra lines]`.
 */
function backlogText(name, writer, entries) {
  const title = writer === null ? `Fix ${name}` : `backlog from block ${writer} of run run-w`;
  return [`## Plan: ${name} - ${title}`, 'mode: fix', 'gate: green', 'status: todo', '',
    ...entries.flatMap(([id, file, ...extra]) => [`### [${id}] ${id}`, `- file: ${file}:1`, '- decision: ACTIONABLE', '- status: open', '', '**What:** w.', '**Fix:** f.', ...extra, ''])].join('\n');
}

/** A develop record of run run-w of the root of `s` on the backlog folder `dir`, whose args name the blocks `rows` and whose result holds `edits`. */
function backlogRecord(s, dir, rows, { edits = [] } = {}) {
  const rec = runRecord(s, { runId: 'run-w', end: END_AT, edits });
  return { ...rec, args: { ...rec.args, backlogDir: dir, plans: rows } };
}

/** A root in store mode that holds the projects REPO and OTHER, as { root, config }. */
const hostRoot = () => storeRoot({ project: [REPO, OTHER] });

/** A root in store mode whose plans/alpha.md a first load made a store plan of REPO, as { root, config, file, text }. */
function loadedRoot(text = planText(['a1', 'a2'])) {
  const s = hostRoot();
  const file = writeAt(s.root, 'plans/alpha.md', text);
  edit('load', file, '--repo', REPO);
  return { ...s, file, text };
}

/** Opens a fold hold of a workflow run on `file`, as the fold opens one for a run whose status item it cannot read. */
function holdOn(root, file) {
  raw(root, (db) => {
    const runId = db.prepare("INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, 'held-run', 'held-run', ?) RETURNING run_id").get(T).run_id;
    const launchId = db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, 1, 'develop-cycle', 'unreserved', ?) RETURNING launch_id").get(runId, T).launch_id;
    const wfId = db.prepare("INSERT INTO workflow_run(launch_id, wf_id, was_resumed, ended_at, folded_at, created_at) VALUES (?, 'wf_held', 0, ?, ?, ?) RETURNING workflow_run_id")
      .get(launchId, T, T, T).workflow_run_id;
    db.prepare("INSERT INTO fold_hold(workflow_run_id, plan_path, unread_text, created_at) VALUES (?, ?, 'an unread status item', ?)").run(wfId, file, T);
  });
}

/** Adds a workflow run that ended after the held run of holdOn, whose engine event set the status of block `key` of `file`. */
function laterEngineSet(root, file, key) {
  raw(root, (db) => {
    const launchId = db.prepare("SELECT l.launch_id FROM launch l JOIN run r USING (run_id) WHERE r.key = 'held-run'").get().launch_id;
    const wfId = db.prepare("INSERT INTO workflow_run(launch_id, wf_id, was_resumed, ended_at, folded_at, created_at) VALUES (?, 'wf_later', 0, ?, ?, ?) RETURNING workflow_run_id")
      .get(launchId, T + 10, T + 10, T + 10).workflow_run_id;
    const blockId = db.prepare('SELECT b.block_id FROM block b JOIN plan p USING (plan_id) WHERE p.working_path = ? AND b.key = ?').get(file, key).block_id;
    db.prepare("INSERT INTO status_event(at, effective_at, subject_table, subject_id, field, old_value, new_value, actor, cause_workflow_run_id) VALUES (?, ?, 'block', ?, 'status', 'todo', 'done', 'engine', ?)")
      .run(T + 10, T + 10, blockId, wfId);
  });
}

if (!planEdit.loadError && STORE !== null) {

section('load of a plan file the store does not hold, with --repo of a project the store holds and of one only projects.json holds');
{
  const s = storeRoot({ project: [REPO] });
  writeFileSync(join(s.root, 'projects.json'), JSON.stringify({ [REPO]: {}, [NEW_REPO]: { changePolicy: 'focused' } }));
  const alpha = writeAt(s.root, 'plans/alpha.md', `${head()}${block('a1', 'done')}`);
  const beta = writeAt(s.root, 'plans/team/beta.md', planText(['b1']));
  eq(edit('load', alpha, '--repo', `${REPO}/src`), `load ${alpha}: wrote revision 1. Its newest revision is 1\nstatus of a1: none -> done\n`,
    'a repo below a key of projects.json loads the plan, naming the revision and each status it set');
  eq(edit('load', beta, '--repo', NEW_REPO), `load ${beta}: wrote revision 1. Its newest revision is 1\nstatus of b1: none -> todo\n`, 'a repo of a key the store lacks loads the plan');
  eq(planRows(s.root).map((p) => `${p.name}|${p.source}|${p.project_key}`).join(','), `plans/alpha|store|${REPO},plans/team/beta|store|${NEW_REPO}`,
    '...each a store plan of the project of its repo');
  const added = rows(s.root, 'SELECT name, settings_json, created_at FROM project WHERE key = ?', NEW_REPO)[0];
  eq(`${added?.name}|${added?.settings_json}|${added?.created_at}`, `${settings.projectName?.(NEW_REPO, FOLDS)}|{"changePolicy":"focused"}|${NOW}`,
    '...and the new project row holds the name and settings ingest gives it, at the fixed time');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('load of a plan file the store does not hold is refused without --repo, with --amended and with a repo no rule resolves');
{
  const s = hostRoot();
  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1']));
  const cases = [
    ['no --repo', ['load', file], 'its first load needs --repo <repo>'],
    ['--amended', ['load', file, '--amended', '--repo', REPO], 'its first load writes no amended revision'],
    ['a repo no rule resolves', ['load', file, '--repo', ELSEWHERE], `names the project of the repo ${resolve(ELSEWHERE)}.`],
  ];
  for (const [label, argv, part] of cases) {
    const out = edit(...argv);
    ok(out.startsWith('error: ') && out.includes(part), `${label} is refused (${out})`);
  }
  ok(edit('load', file, '--repo', ELSEWHERE).includes('projects.json'), '...the last naming projects.json');
  eq(planRows(s.root).length, 0, '...and the store holds no row of the plan');
  for (const argv of [['load'], ['load', '--amended'], ['load', file, '--repo'], ['load', file, '--amended', '--amended'], ['load', file, '--other'], ['write'], ['write', file, 'x']]) {
    ok(/^error: usage:/.test(edit(...argv)), `${argv.join(' ')} is a usage error`);
  }
}

section('load of a store plan: a draft revision, an amended one, nothing for an equal file, a refused status line and a missing file');
{
  const { root, file, text } = loadedRoot();
  eq(edit('load', file), `load ${file}: found nothing to load, since the file holds the text the store last read or wrote. Its newest revision is 1\n`, 'an equal file loads nothing');
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  eq(edit('load', file), `load ${file}: wrote revision 2. Its newest revision is 2\n`, 'an edit of plan text writes a revision');
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, amended.'));
  eq(edit('load', file, '--amended'), `load ${file}: wrote revision 3. Its newest revision is 3\nstate of the plan: draft -> approved\n`,
    '...and with --amended another one, naming the state it changed');
  eq(`${revisions(root, file)}|${planRows(root)[0].state}`, '1:draft,2:draft,3:amended|approved', '...a draft and an amended revision, which leaves the plan approved');
  writeAt(root, 'plans/alpha.md', readFileSync(file, 'utf8').replace('Body of a2.', 'Body of a2.\n\nNew line.'));
  eq(edit('load', file), `load ${file}: wrote revision 4. Its newest revision is 4\nstate of the plan: approved -> draft\n`,
    'a load of an edit of an approved plan names its return to draft');
  const before = readFileSync(file, 'utf8').replace('status: todo\n\nBody of a1', 'status: skip\n\nBody of a1');
  writeAt(root, 'plans/alpha.md', before);
  const refusal = edit('load', file);
  ok(refusal.startsWith('error: the status lines of') && refusal.includes(`node tools/plan-edit.mjs set "${file}" <block id> status=<file status>`),
    `a changed status line is refused, naming the set command (${refusal})`);
  eq(readFileSync(file, 'utf8'), before, '...and the file is left as it was');
  eq(edit('set', file, 'a1', 'status=skip'), `set status on a1 in ${file}\nthe plan file ${file} keeps its old status lines, since its text is not the text the store last read or wrote\n`,
    'the set command the message names sets the store status');
  eq(edit('load', file), `load ${file}: recorded the text of the file and wrote no revision, since the newest revision holds its plan text. Its newest revision is 4\n`,
    '...and makes the same load pass');
  rmSync(file);
  const missing = edit('load', file);
  eq(missing, `load ${file}: found no working file to load. Run node tools/plan-edit.mjs write "${file}" to write it from the store. Its newest revision is 4\n`,
    'a missing working file loads nothing and names write');
}

section('load refuses a --repo of another project and a plan with an open hold');
{
  const { root, file, text } = loadedRoot();
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  const other = edit('load', file, '--repo', OTHER);
  ok(other.startsWith('error: ') && other.includes(`the project ${REPO}`) && other.includes(`names the project ${OTHER}`), `a --repo of another project is refused, naming both (${other})`);
  eq(edit('load', file, '--repo', `${REPO}/sub`), `load ${file}: wrote revision 2. Its newest revision is 2\n`, '...and a --repo of the plan\'s own project loads');
  if (FOLDS) eq(edit('load', file, '--repo', REPO.toLowerCase()).startsWith(`load ${file}: found nothing`), true, '...also typed in another case where case folds');
  holdOn(root, file);
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, held.'));
  const held = edit('load', file);
  ok(held.startsWith(`error: the fold holds ${file}`) && held.includes(`For wf_held: Set those statuses by hand, then run node tools/store-admin.mjs fold --root "${root}" --clear wf_held "${file}"`),
    `a plan with an open hold is refused with the recovery of the hold's line (${held})`);
  eq(revisions(root, file), '1:draft,2:draft', '...and no revision is written');
  laterEngineSet(root, file, 'a2');
  const later = edit('load', file);
  ok(later.includes('For wf_held: Set those statuses by hand, apart from block(s) a2, whose status a later run set, then run'),
    `...and names each block whose status a later run set, as the fold's hold line does (${later})`);
  const cwd = process.cwd();
  let relative = null;
  try {
    process.chdir(root);
    relative = raw(root, (db) => STORE.fold.holdRecoveries(db, root, 'plans/alpha.md')).join('. ');
  } finally {
    process.chdir(cwd);
  }
  ok(relative.includes('For wf_held: Set those statuses by hand, apart from block(s) a2, whose status a later run set, then run'),
    `...and holdRecoveries names them for a plan path relative to the working folder too (${relative})`);
}

section('load resolves a relative --repo from the working folder');
{
  const repo = realpathSync.native(tempFolder()).replace(/\\/g, '/');
  const s = storeRoot({ project: [repo] });
  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1']));
  const inRepo = (...argv) => spawnSync(process.execPath, [CLI, ...argv], { cwd: repo, encoding: 'utf8' });
  const elsewhere = inRepo('load', file, '--repo', '../elsewhere');
  ok(elsewhere.status === 1 && elsewhere.stderr.includes(`names the project of the repo ${resolve(repo, '../elsewhere')}.`),
    `a relative repo no rule resolves is refused, naming its absolute path (${elsewhere.status}: ${elsewhere.stderr.trim()})`);
  const loaded = inRepo('load', file, '--repo', '.');
  ok(loaded.status === 0 && loaded.stdout.startsWith(`load ${file}: wrote revision 1`), `--repo . loads the plan (${loaded.status}: ${loaded.stdout}${loaded.stderr})`);
  eq(planRows(s.root).map((p) => p.project_key).join(','), repo, '...into the project of the working folder, whose key projects.json holds');
}

section('load --repo resolves the project by the repo rules alone, so a catch-all run rule of the import map decides nothing');
{
  const s = hostRoot();
  writeFileSync(join(s.root, 'import-map.json'), JSON.stringify({ runs: { '*': OTHER } }));
  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1']));
  ok(edit('load', file, '--repo', REPO).startsWith(`load ${file}: wrote revision 1`), 'a first load with a catch-all run rule loads the plan');
  eq(planRows(s.root).map((p) => p.project_key).join(','), REPO, '...into the project of its repo');
}

section('load of a plan file the store holds as a file plan with a revision, as an import leaves it');
{
  const { root, file } = loadedRoot();
  raw(root, (db) => db.prepare("UPDATE plan SET source = 'file'").run());
  const other = edit('load', file, '--repo', OTHER);
  ok(other.startsWith('error: ') && other.includes(`the store holds ${file} in the project ${REPO}`) && other.includes(`names the project ${OTHER}`),
    `a --repo of another project is refused, naming both (${other})`);
  eq(edit('load', file, '--repo', REPO), `load ${file}: recorded the text of the file and wrote no revision, since the newest revision holds its plan text. Its newest revision is 1\n`,
    'a --repo of its project makes it a store plan and writes no revision');
  eq(`${planRows(root)[0].source}|${revisions(root, file)}`, 'store|1:draft', '...whose source is store, with its one revision');
  eq(checkLines(root), '', '...and the store passes check');
}

section('load refuses a file with a fix block, a file outside the plans folder and a path under no store root');
{
  const s = hostRoot();
  const fix = writeAt(s.root, 'plans/fix.md', `${head()}${fixBlock('f1')}`);
  const outside = writeAt(s.root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  const loose = join(tempFolder(), 'plan.md');
  writeFileSync(loose, planText(['l1']));
  for (const [label, path, part] of [['a fix block', fix, 'holds the fix block f1'], ['a file outside the plans folder', outside, 'does not lie under'],
    ['a missing file', `${s.root}/plans/gone.md`, 'does not exist']]) {
    const out = edit('load', path, '--repo', REPO);
    ok(out.startsWith(`error: load refuses ${path}, since `) && out.includes(part), `${label} is refused with its reason (${out})`);
  }
  const none = edit('load', loose, '--repo', REPO);
  ok(none.startsWith('error: load serves a plan of a state root in store mode'), `a path under no store root is refused (${none})`);
  eq(planRows(s.root).length, 0, '...and the store holds no plan row');
}

section('write: a missing working file is written with the render, and an existing file and a file plan are refused');
{
  const { root, file } = loadedRoot();
  edit('set', file, 'a2', 'status=done');
  const rendered = readFileSync(file, 'utf8');
  rmSync(file);
  eq(edit('write', file), `wrote revision 1 of the store plan to ${file}\n`, 'a missing working file is written');
  eq(readFileSync(file, 'utf8'), rendered, '...with the render, which holds the store status of a2');
  eq(edit('load', file), `load ${file}: found nothing to load, since the file holds the text the store last read or wrote. Its newest revision is 1\n`, '...and a load after it finds nothing to load');
  ok(/^error: the plan file .* exists, and a write writes only a missing plan file/.test(edit('write', file)), 'an existing file is refused');
  const backlog = writeAt(root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  rmSync(backlog);
  ok(edit('write', backlog).startsWith('error: the plan file') && edit('write', backlog).includes('does not lie under'), `a file plan is refused (${edit('write', backlog)})`);
  const unloaded = `${root}/plans/never.md`;
  ok(edit('write', unloaded).startsWith(`error: the store holds no store plan for ${unloaded}`), 'a plan path the store holds no store plan for is refused');
  const loose = join(tempFolder(), 'plan.md');
  ok(edit('write', loose).startsWith('error: write serves a plan of a state root in store mode'), 'a path under no store root is refused');
  eq(checkLines(root), '', 'the store passes check');
}

section('set status on a store plan: the store status, one operator event at the fixed time, the working file and plan-block.mjs, also under an open hold');
{
  const { root, file } = loadedRoot();
  eq(edit('set', file, 'a1', 'status=done'), `set status on a1 in ${file}\n`, 'set prints today\'s line');
  eq(JSON.stringify(statusesOf(root, file)), JSON.stringify({ a1: 'done', a2: 'todo' }), 'the store status changes');
  const events = rows(root, "SELECT e.old_value, e.new_value, e.actor, e.at, e.effective_at FROM status_event e JOIN block b ON b.block_id = e.subject_id WHERE e.subject_table = 'block' AND b.key = 'a1' ORDER BY e.status_event_id");
  eq(events.slice(1).map((e) => `${e.old_value}>${e.new_value}:${e.actor}@${e.at}/${e.effective_at}`).join(','), `todo>done:operator@${NOW}/${NOW}`, '...with one operator event at the fixed time');
  ok(readFileSync(file, 'utf8').includes(block('a1', 'done')), '...the working file holds the new status line');
  eq(await grammar.main([file, 'a1']), block('a1', 'done'), '...and plan-block.mjs shows the new status');
  holdOn(root, file);
  eq(edit('set', file, 'a2', 'status=skip'), `set status on a2 in ${file}\n`, 'set status passes under an open hold');
  eq(statusesOf(root, file).a2, 'skip', '...and sets the store status');
  ok(/^error: a block status is one of/.test(edit('set', file, 'a1', 'status=bogus')), 'a status the store does not know is refused');
  ok(/^error: the newest revision of .* holds no block z9/.test(edit('set', file, 'z9', 'status=done')), 'a block the plan lacks is refused');
  raw(root, (db) => db.exec("CREATE TRIGGER refuse_record BEFORE UPDATE OF working_body_id ON plan BEGIN SELECT RAISE(ABORT, 'record refused'); END"));
  const refusedBack = edit('set', file, 'a1', 'status=blocked');
  raw(root, (db) => db.exec('DROP TRIGGER refuse_record'));
  ok(refusedBack.startsWith(`set status on a1 in ${file}\ncannot write back the plan file ${file}: `) && refusedBack.includes('record refused'),
    `a write-back that fails prints its cause after the set line (${refusedBack})`);
  eq(statusesOf(root, file).a1, 'blocked', '...and the store status stays set');
  rmSync(file);
  eq(edit('set', file, 'a1', 'status=done'), `set status on a1 in ${file}\nthe plan file ${file} does not exist. Run node tools/plan-edit.mjs write "${file}" to write it from the store\n`,
    'set status on a store plan with no working file sets the store status and names write');
  eq(statusesOf(root, file).a1, 'done', '...and the store status is set');
}

section('set of another key on a store plan: the file, a draft revision and nothing left to load, and its refusals');
{
  const { root, file, text } = loadedRoot();
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, amended.'));
  edit('load', file, '--amended');
  eq(planRows(root)[0].state, 'approved', 'an amended load leaves the plan approved');
  eq(edit('set', file, 'a1', 'model=opus'), `set model on a1 in ${file}\nwrote the draft revision(s) 3, so the plan's state is draft\n`,
    'set prints today\'s line and the draft revision it wrote');
  ok(readFileSync(file, 'utf8').includes('gate: green\nstatus: todo\nmodel: opus\n\nBody of a1'), '...the file holds the key');
  eq(`${revisions(root, file)}|${planRows(root)[0].state}`, '1:draft,2:amended,3:draft|draft', '...the store holds a new draft revision, which returns the plan to draft');
  ok(edit('load', file).startsWith(`load ${file}: found nothing to load`), '...and a load after it finds nothing to load');
  writeAt(root, 'plans/alpha.md', readFileSync(file, 'utf8').replace('Body of a2.', 'Body of a2, edited.'));
  ok(/^error: unknown preamble key "modle"/.test(edit('set', file, 'a1', 'modle=opus')), 'an unknown key is refused');
  eq(revisions(root, file), '1:draft,2:amended,3:draft', '...before a load writes the file\'s edit as a revision');
  eq(edit('set', file, 'a1', 'model=sonnet'), `set model on a1 in ${file}\nwrote the draft revision(s) 4, 5, so the plan's state is draft\n`,
    'a set on a file with an edit of its own names both revisions');
  const owner = readFileSync(file, 'utf8').replace('status: todo\n\nBody of a2', 'status: blocked\n\nBody of a2');
  writeAt(root, 'plans/alpha.md', owner);
  ok(edit('set', file, 'a1', 'model=sonnet').startsWith('error: the status lines of'), 'an owner\'s changed status line refuses the set');
  eq(readFileSync(file, 'utf8'), owner, '...and the file\'s bytes stay');
  writeAt(root, 'plans/alpha.md', owner.replace('status: blocked\n', '').replace('Body of a2, edited.', 'Body of a2, edited twice.'));
  const storedBefore = `${revisions(root, file)}|${planRows(root)[0].recorded}`;
  const fixMode = edit('set', file, 'a1', 'mode=fix');
  ok(fixMode.startsWith(`error: the store did not load ${file} with mode set`), `a key the store refuses puts the file back (${fixMode})`);
  eq(readFileSync(file, 'utf8'), owner.replace('status: blocked\n', '').replace('Body of a2, edited.', 'Body of a2, edited twice.'), '...to its text from before the set');
  eq(`${revisions(root, file)}|${planRows(root)[0].recorded}`, storedBefore, '...and the store keeps no revision and no recorded text of the first load, since both loads share one transaction');
  rmSync(file);
  ok(/^error: the store plan .* has no working file to set model in\. Run node tools\/plan-edit\.mjs write/.test(edit('set', file, 'a1', 'model=opus')), 'a missing working file is refused, naming write');
  edit('write', file);
  holdOn(root, file);
  const held = edit('set', file, 'a1', 'model=haiku');
  ok(held.startsWith(`error: the fold holds ${file}`), `an open hold refuses the set (${held})`);
  ok(!readFileSync(file, 'utf8').includes('model: haiku'), '...and the file keeps its key');
}

section('set on a plan file the store does not hold is refused, and set on a backlog file under the root edits the file as today');
{
  const s = hostRoot();
  const fresh = writeAt(s.root, 'plans/fresh.md', planText(['f1']));
  const refused = edit('set', fresh, 'f1', 'status=done');
  ok(refused.startsWith(`error: the store holds no store plan for ${fresh}`) && refused.includes('plan-edit.mjs load'), `an unloaded plan is refused, naming load (${refused})`);
  eq(readFileSync(fresh, 'utf8'), planText(['f1']), '...and its file stays');
  const backlog = writeAt(s.root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  eq(edit('set', backlog, 'b1-one', 'status=fixed'), `set status on b1-one in ${backlog}\n`, 'a backlog file under the root takes set');
  ok(readFileSync(backlog, 'utf8').includes('- decision: ACTIONABLE\n- status: fixed\n'), '...in its file');
  eq(planRows(s.root).length, 0, '...and the store holds no plan row');
}

section('a --reserve folder under the root joins the root test, and move between backlog files works as today under the root and across it');
{
  const s = hostRoot();
  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1']));
  const backlog = writeAt(s.root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  const other = writeAt(s.root, 'backlog/app/c.md', `${head()}${fixBlock('c1')}`);
  const outsideDir = tempFolder();
  const outside = join(outsideDir, 'd.md');
  writeFileSync(outside, `${head()}${fixBlock('d1')}`);
  const stateDir = `${s.root}/runs/run-r`;
  const reserveOutside = edit('args', outside, '--reserve', stateDir);
  ok(reserveOutside.startsWith('error: the plan files lie under a state root and under none'), `a --reserve folder under the root joins the paths of the root test (${reserveOutside})`);
  const mixed = edit('args', file, outside);
  ok(mixed.startsWith('error: the plan files lie under a state root and under none'), `args with a plan under the root and one under none is refused (${mixed})`);
  eq(edit('move', backlog, 'b1-one', other, 'c1'), `moved b1-one to c1 in ${other}\n`, 'move between two backlog files under the root');
  ok(readFileSync(other, 'utf8').includes('### [b1-one]') && !readFileSync(backlog, 'utf8').includes('### [b1-one]'), '...moves the entry');
  eq(edit('move', other, 'b1-one', outside, 'd1'), `moved b1-one to d1 in ${outside}\n`, 'move from a file under the root to one under no root');
  ok(readFileSync(outside, 'utf8').includes('### [b1-one]'), '...moves the entry');
}

section('a marker of another schema refuses load, write, set and args before the store opens');
{
  const { root, config, file } = loadedRoot();
  const before = readFileSync(file, 'utf8');
  writeFileSync(join(root, mode.MODE_FILE), `${'a'.repeat(64)}\n`);
  renameSync(join(root, 'aipg-store.db'), join(root, 'away.db'));
  for (const argv of [['load', file], ['write', file], ['set', file, 'a1', 'status=done'], ['set', file, 'a1', 'model=opus']]) {
    const out = edit(...argv);
    ok(out.startsWith('error: ') && out.includes('holds the marker of schema'), `${argv[0]} ${argv.at(-1)} is refused by the marker (${out})`);
  }
  const args = argsIn(config, file);
  ok(args.out.startsWith('error: ') && args.out.includes('holds the marker of schema') && args.notes === '', `args is refused by the marker (${args.out})`);
  eq(readFileSync(file, 'utf8'), before, '...and the file stays');
}

section('run with no store modules refuses a path under a store root and names main, and the CLI loads them');
{
  const { root, file, text } = loadedRoot();
  const refusal = (() => { try { planEdit.run(['load', file]); return ''; } catch (err) { return err.message; } })();
  ok(refusal.includes('run got no store modules') && refusal.includes('main(argv)'), `run names main (${refusal})`);
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  const r = cli('load', file);
  ok(r.code === 0 && r.stdout === `load ${file}: wrote revision 2. Its newest revision is 2\n` && r.stderr === '', `the CLI loads through main and exits 0 (${r.code}: ${r.stdout}${r.stderr})`);
  const refused = cli('load', `${root}/plans/none.md`, '--repo', REPO);
  ok(refused.code === 1 && refused.stderr.startsWith('plan-edit: load refuses') && refused.stdout === '', `a refusal exits 1 with its reason (${refused.code}: ${refused.stderr.trim()})`);
  const args = (() => { try { planEdit.run(['args', file]); return ''; } catch (err) { return err.message; } })();
  ok(args.includes('run got no store modules') && args.includes('main(argv)'), `run names main for args too (${args})`);
  const dir = `${root}/backlog/app`;
  const backlogOnly = (() => { try { planEdit.run(['args', '--backlog', dir]); return ''; } catch (err) { return err.message; } })();
  ok(backlogOnly.startsWith(`${resolve(dir)} lies under the state root`) && backlogOnly.includes('main(argv)'),
    `...and for args with a --backlog folder and no plan, naming the folder (${backlogOnly})`);
}

section('args folds an ended run into a store plan and prints its rows from the store with its rev, and a second args changes nothing');
{
  const { root, config, file } = loadedRoot();
  writeRun(config, 'wf_1', { record: runRecord({ root }, { end: END_AT, edits: [statusEdit(file, 'a1')] }) });
  const first = argsIn(config, file);
  eq(rowsOf(first.out), 'a1:done:1,a2:todo:1', 'each row holds the status the fold set in the store and the plan\'s rev');
  const keys = (() => { try { return Object.keys(JSON.parse(first.out).plans[0]).join(','); } catch { return first.out; } })();
  eq(keys, 'id,title,mode,gate,status,planPath,rev', '...with rev after planPath');
  ok(readFileSync(file, 'utf8').includes(block('a1', 'done')), '...and the working file shows the status');
  ok(!readFileSync(file, 'utf8').includes('synced:'), '...and gains no synced: key');
  const before = `${allRows(root)}\n${readFileSync(file, 'utf8')}`;
  const second = argsIn(config, file);
  eq(second.out, first.out, 'a second args prints the same object');
  ok(`${allRows(root)}\n${readFileSync(file, 'utf8')}` === before, '...and writes no row and no file');
  eq(checkLines(root), '', 'the store passes check');
}

section('args counts a named store plan as known in the note on an unread status item of a record of another root');
{
  const { config, file } = loadedRoot();
  const unread = `status-sync {"planPath":${JSON.stringify(file)} cut`;
  const elsewhere = { root: slashed(tempFolder()) };
  writeRun(config, 'wf_named', { record: runRecord(elsewhere, { logs: [unread] }) });
  writeRun(config, 'wf_unnamed', { record: runRecord(elsewhere, { runId: 'run-u', logs: ['status-sync {"planPath":"E:/elsewhere/p.md" cut'] }) });
  const { out, notes } = argsIn(config, file);
  eq(rowsOf(out), 'a1:todo:1,a2:todo:1', 'args passes');
  ok(!notes.includes('in run wf_named') && notes.includes('skipped 1 status line(s) that are not JSON in run wf_unnamed'),
    `...and notes only the item that names no plan given here (${notes})`);
}

section('args loads an owner\'s edit of plan text as a draft revision, and refuses an owner\'s changed status line until set');
{
  const { root, config, file, text } = loadedRoot();
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  eq(rowsOf(argsIn(config, file).out), 'a1:todo:2,a2:todo:2', 'each row carries the number of the new revision');
  eq(revisions(root, file), '1:draft,2:draft', '...which is a draft revision');
  const changed = readFileSync(file, 'utf8').replace('status: todo\n\nBody of a1', 'status: done\n\nBody of a1');
  writeAt(root, 'plans/alpha.md', changed);
  const refused = argsIn(config, file).out;
  ok(refused.startsWith('error: the status lines of') && refused.includes(`node tools/plan-edit.mjs set "${file}" <block id> status=<file status>`),
    `a changed status line with no run to fold is refused, naming the set command (${refused})`);
  eq(readFileSync(file, 'utf8'), changed, '...and no file changes');
  edit('set', file, 'a1', 'status=done');
  eq(rowsOf(argsIn(config, file).out), 'a1:done:2,a2:todo:2', 'the set command the message names makes the same args pass');
}

section('args prints a store plan whose working file was deleted from the store, and notes the missing file');
{
  const { root, config, file } = loadedRoot();
  edit('set', file, 'a2', 'status=done');
  rmSync(file);
  const { out, notes } = argsIn(config, file);
  eq(rowsOf(out), 'a1:todo:1,a2:done:1', 'the rows hold the store statuses and the rev');
  ok(notes.includes(`the plan file ${file} does not exist. Run node tools/plan-edit.mjs write "${file}" to write it from the store\n`), `...and note gets the line of the missing file (${notes})`);
  ok(!existsSync(file), '...and no file is written');
  eq(checkLines(root), '', 'the store passes check');
}

section('args loads an unloaded plan with --repo, or with --pack and no --repo, refuses one with neither, and refuses a --repo of another project');
{
  const s = hostRoot();
  const one = writeAt(s.root, 'plans/one.md', planText(['o1']));
  eq(rowsOf(argsIn(s.config, one, '--repo', REPO).out), 'o1:todo:1', 'an unloaded plan with --repo is loaded and printed from the store');
  const unordered = `goal: The goal\nordered: false\n\n# The plan\n\n${block('t1')}`;
  const two = writeAt(s.root, 'plans/two.md', unordered);
  eq(rowsOf(argsIn(s.config, two, '--pack', OTHER).out), 't1:todo:1', 'one with --pack and no --repo is loaded too');
  eq(planRows(s.root).map((p) => `${p.name}|${p.project_key}`).join(','), `plans/one|${REPO},plans/two|${OTHER}`, '...each into the project of its repo');
  const three = writeAt(s.root, 'plans/three.md', planText(['h1']));
  const none = argsIn(s.config, three).out;
  ok(none.startsWith('error: the store holds no store plan for') && none.includes('needs --repo <repo>'), `one with neither is refused, naming --repo (${none})`);
  eq(planRows(s.root).length, 2, '...and the store holds no row of it');
  writeAt(s.root, 'plans/one.md', readFileSync(one, 'utf8').replace('Body of o1.', 'Body of o1, edited.'));
  const other = argsIn(s.config, one, '--repo', OTHER).out;
  ok(other.startsWith('error: ') && other.includes(`the project ${REPO}`) && other.includes(`names the project ${OTHER}`), `a store plan with a --repo of another project is refused, naming both (${other})`);
  eq(revisions(s.root, one), '1:draft', '...and loads nothing');
  eq(checkLines(s.root), '', 'the store passes check');
}

section('args loads all named plans in one transaction, so a refusal of the second leaves the first without a new revision');
{
  const { root, config, file, text } = loadedRoot();
  const beta = writeAt(root, 'plans/beta.md', planText(['b1']));
  edit('load', beta, '--repo', REPO);
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  writeAt(root, 'plans/beta.md', planText(['b1']).replace('status: todo', 'status: done'));
  const out = argsIn(config, file, beta).out;
  ok(out.startsWith('error: the status lines of'), `the second plan is refused (${out})`);
  eq(revisions(root, file), '1:draft', '...and the first holds no new revision');
}

section('args --expect passes for a folded run and fails for an id the store lacks and for a run that has not ended');
{
  const { root, config, file } = loadedRoot();
  writeRun(config, 'wf_1', { record: runRecord({ root }, { end: END_AT, edits: [statusEdit(file, 'a1')] }) });
  eq(rowsOf(argsIn(config, file, '--expect', 'wf_1').out), 'a1:done:1,a2:todo:1', 'a run the fold folded passes');
  eq(argsIn(config, file, '--expect', 'wf_none').out,
    `error: the store of the state root ${root} holds no workflow run wf_none, so --expect fails. The run has not written its record yet, its record names another root or none, or ingest skipped it for a fault or a project no rule resolves, which a line above names`,
    'an id the store lacks fails, saying so');
  raw(root, (db) => db.prepare("INSERT INTO workflow_run(launch_id, wf_id, was_resumed, created_at) VALUES ((SELECT launch_id FROM launch LIMIT 1), 'wf_open', 0, ?)").run(T));
  eq(argsIn(config, file, '--expect', 'wf_open').out,
    `error: the store of the state root ${root} holds the workflow run wf_open unfolded, since the run has not ended, so --expect fails`,
    'a run that has not ended fails, saying so');
}

section('args refuses a store plan with an open hold with its recovery, and passes after set and fold --clear');
{
  const { root, config, file } = loadedRoot();
  holdOn(root, file);
  const held = argsIn(config, file).out;
  ok(held.startsWith(`error: the fold holds ${file}`) && held.includes(`For wf_held: Set those statuses by hand, then run node tools/store-admin.mjs fold --root "${root}" --clear wf_held "${file}"`),
    `a held plan is refused with the recovery of the hold's line (${held})`);
  ok(argsIn(config, file, '--fold-only').out.startsWith(`error: the fold holds ${file}`), '...also with --fold-only');
  edit('set', file, 'a1', 'status=done');
  const cleared = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/store-admin.mjs'), 'fold', '--root', root, '--clear', 'wf_held', file], { encoding: 'utf8' });
  eq(cleared.status, 0, `fold --clear clears the hold (${cleared.stderr.trim()})`);
  eq(rowsOf(argsIn(config, file).out), 'a1:done:1,a2:todo:1', '...and the same args passes');
}

section('a store plan and a file plan with a fix block: the file plan takes the file fold with its synced: key, and the store plan takes none');
{
  const { root, config, file } = loadedRoot();
  const backlog = writeAt(root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  writeRun(config, 'wf_1', { record: runRecord({ root }, { end: END_AT, edits: [statusEdit(file, 'a1'), statusEdit(backlog, 'b1-one', 'fixed')] }) });
  eq(rowsOf(argsIn(config, file, backlog).out), 'a1:done:1,a2:todo:1,b1:todo', 'the rows of the store plan carry rev and those of the file plan do not');
  ok(readFileSync(backlog, 'utf8').startsWith(`goal: The goal\nsynced: ${new Date(END_AT).toISOString()}\n`) && readFileSync(backlog, 'utf8').includes('- decision: ACTIONABLE\n- status: fixed\n'),
    'the file plan folds from the records as today, with its synced: key');
  ok(!readFileSync(file, 'utf8').includes('synced:'), '...and the store plan\'s working file gains no synced: key');
}

section('args --fold-only runs the fold, loads no plan and prints nothing');
{
  const { root, config, file, text } = loadedRoot();
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  writeRun(config, 'wf_1', { record: runRecord({ root }, { end: END_AT, edits: [statusEdit(file, 'a1')] }) });
  const { out, notes } = argsIn(config, file, '--fold-only');
  eq(out, '', 'it prints nothing');
  eq(statusesOf(root, file).a1, 'done', '...the fold runs');
  eq(revisions(root, file), '1:draft', '...and no plan is loaded');
  ok(notes.includes(`the plan file ${file} keeps its old status lines, since its text is not the text the store last read or wrote`), `...and the fold's lines reach note (${notes})`);
}

section('args --fold-only gives a plan file the store does not hold yet the file fold and loads it into no project');
{
  const s = hostRoot();
  const file = writeAt(s.root, 'plans/fresh.md', planText(['f1']));
  writeRun(s.config, 'wf_far', { record: runRecord({ root: slashed(tempFolder()) }, { end: END_AT, edits: [statusEdit(file, 'f1')] }) });
  const { out } = argsIn(s.config, file, '--fold-only');
  eq(out, '', 'it prints nothing');
  const text = readFileSync(file, 'utf8');
  ok(text.includes(block('f1', 'done')) && text.includes(`synced: ${new Date(END_AT).toISOString()}\n`), `...the file gains the status and its synced: key (${text})`);
  eq(planRows(s.root).length, 0, '...and the store holds no plan row of it');
}

section('args notes a run that ingest skipped whose record edits a store plan after its synced: time, and no run of the root or before that time');
{
  const s = hostRoot();
  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1', 'a2'], END_AT - 5_000));
  edit('load', file, '--repo', REPO);
  const elsewhere = { root: slashed(tempFolder()) };
  writeRun(s.config, 'wf_old', { record: runRecord(elsewhere, { runId: 'run-o', end: END_AT - 6_000, edits: [statusEdit(file, 'a2')] }) });
  writeRun(s.config, 'wf_other', { record: runRecord(elsewhere, { runId: 'run-x', end: END_AT, edits: [statusEdit(file, 'a1'), statusEdit(file, 'a2')] }) });
  writeRun(s.config, 'wf_own', { record: runRecord({ root: s.root }, { runId: 'run-y', end: END_AT + 1_000, edits: [statusEdit(file, 'a2')] }) });
  const { out, notes } = argsIn(s.config, file);
  eq(rowsOf(out), 'a1:todo:1,a2:done:1', 'only the run of the root reaches the store');
  ok(notes.includes(`run wf_other (`) && notes.includes(`holds 1 status edit(s) of ${file}, which no fold applies, since the store holds no workflow run wf_other.`)
    && notes.includes(`node tools/plan-edit.mjs set "${file}" <block id> status=<status> sets a status by hand\n`),
    `the run of another root is noted with the set command, and its edit to the status the store holds counts for none (${notes})`);
  ok(!notes.includes('run wf_old (') && !notes.includes('run wf_own ('), `...and neither the run before the synced: time nor the run of the root is (${notes})`);
  try { planEdit.run(['set', file, 'a1', 'status=blocked'], () => {}, undefined, process.env, { ...STORE, now: END_AT }); } catch (err) { ok(false, `set at the run's end throws (${err.message})`); }
  const equal = argsIn(s.config, file);
  ok(rowsOf(equal.out) === 'a1:blocked:1,a2:done:1' && equal.notes.includes('run wf_other ('),
    `a set by hand at the time the run ended does not settle the run's edit, as the fold applies it then, so args still notes the run (${equal.out.slice(0, 200)} ${equal.notes})`);
  edit('set', file, 'a1', 'status=skip');
  const after = argsIn(s.config, file);
  eq(rowsOf(after.out), 'a1:skip:1,a2:done:1', 'a set by hand to a status other than the run\'s gives the block that status');
  ok(!after.notes.includes('run wf_other ('), `...and a later args notes the run no more (${after.notes})`);
}

section('args builds its rows in the load\'s transaction, so two store plans whose goal keys disagree are refused and load nothing');
{
  const { root, config, file, text } = loadedRoot();
  const beta = writeAt(root, 'plans/beta.md', planText(['b1']).replace('goal: The goal', 'goal: Another goal'));
  edit('load', beta, '--repo', REPO);
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  const out = argsIn(config, file, beta).out;
  ok(out.startsWith('error: ') && out.includes('disagree on goal'), `args is refused (${out})`);
  eq(revisions(root, file), '1:draft', '...and the first plan holds no new revision');
}

section('a fold that fails at one run passes its lines so far to note and writes no file plan');
{
  const { root, config, file } = loadedRoot();
  const backlog = writeAt(root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  const dup = writeAt(root, 'plans/dup.md', planText(['d1']));
  raw(root, (db) => db.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, writer_case, created_at) VALUES (1, 'plans/dup', 'authored', 'draft', ?, 'none', ?)").run(`${root}/elsewhere/dup.md`, T));
  writeRun(config, 'wf_before', { record: runRecord({ root }, { runId: 'run-p', end: END_AT, edits: [statusEdit(file, 'zz'), statusEdit(backlog, 'b1-one', 'fixed')] }) });
  writeRun(config, 'wf_dup', { record: runRecord({ root }, { runId: 'run-d', end: END_AT + 1_000, edits: [statusEdit(dup, 'd1')] }) });
  const backlogBefore = readFileSync(backlog, 'utf8');
  const { out, notes } = argsIn(config, file, backlog);
  ok(out.startsWith('error: The workflow run wf_dup was not folded, and the runs before it were.'), `args fails with the fold's error (${out})`);
  eq(notes, `wf_before sets block zz of ${file}, which the plan holds no block of, so the edit is not applied\n`, '...after note gets the lines so far');
  eq(readFileSync(backlog, 'utf8'), backlogBefore, '...and no file plan is written');
}

section('args passes with no run when the default host config folder does not exist and $CLAUDE_CONFIG_DIR is unset');
{
  const { file } = loadedRoot();
  const home = tempFolder();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'CLAUDE_CONFIG_DIR'));
  const r = spawnSync(process.execPath, [CLI, 'args', file], { encoding: 'utf8', env: { ...env, HOME: home, USERPROFILE: home } });
  ok(r.status === 0 && rowsOf(r.stdout) === 'a1:todo:1,a2:todo:1', `args exits 0 and prints the rows (${r.status}: ${r.stdout.slice(0, 200)}${r.stderr})`);
}

section('args typed with a link to the root and with its real path each ingest and fold a run whose record names the root through the link');
{
  const { root, config, file } = loadedRoot();
  const link = join(tempFolder(), 'link');
  let linked = true;
  try { symlinkSync(root, link, 'junction'); } catch { linked = false; }
  if (linked) {
    const linkRoot = { root: slashed(link) };
    const viaLink = `${linkRoot.root}/plans/alpha.md`;
    writeRun(config, 'wf_link_1', { record: runRecord(linkRoot, { end: END_AT, edits: [statusEdit(viaLink, 'a1')] }) });
    eq(rowsOf(argsIn(config, viaLink).out), 'a1:done:1,a2:todo:1', 'args typed with the link folds the run');
    writeRun(config, 'wf_link_2', { record: runRecord(linkRoot, { runId: 'run-b', end: END_AT + 1_000, edits: [statusEdit(viaLink, 'a2')] }) });
    eq(rowsOf(argsIn(config, file).out), 'a1:done:1,a2:done:1', 'args typed with the real path folds the next one');
    eq(rows(root, 'SELECT wf_id FROM workflow_run ORDER BY wf_id').map((r) => r.wf_id).join(','), 'wf_link_1,wf_link_2', '...and the store holds both runs');
  } else {
    ok(true, 'this platform lets the test make no link, so the case is skipped');
  }
}

section('args --backlog holds a file while its writer block in a store plan is todo in the store, and adds it once the store status is done, whatever the working file says');
{
  const { root, config, file, text } = loadedRoot();
  const dir = `${root}/${BACKLOG_REL}`;
  writeAt(root, `${BACKLOG_REL}/w.md`, backlogText('w', 'a1', [['w-1', 'src/w.js']]));
  writeRun(config, 'wf_w', { record: backlogRecord({ root }, dir, [{ id: 'a1', planPath: file }]) });
  const held = argsIn(config, '--backlog', dir);
  ok(held.out.endsWith('so there is nothing to build') && held.notes.includes(`left out ${join(dir, 'w.md')}: the block that wrote it, a1 (todo) in ${file}, is not done`),
    `the file is held while the store status of a1 is todo (${held.out.slice(0, 120)} ${held.notes})`);
  writeAt(root, 'plans/alpha.md', text.replace(block('a1'), block('a1', 'done')));
  ok(argsIn(config, '--backlog', dir).out.endsWith('nothing to build'), '...also when the working file says done');
  edit('set', file, 'a1', 'status=done');
  writeAt(root, 'plans/alpha.md', text);
  eq(rowsOf(argsIn(config, '--backlog', dir).out), 'w:todo', 'the file is added once the store status is done, also when the working file says todo');
  rmSync(file);
  eq(rowsOf(argsIn(config, '--backlog', dir).out), 'w:todo', '...and when the working file is missing');
  edit('set', file, 'a1', 'status=todo');
  ok(argsIn(config, '--backlog', dir).out.endsWith('nothing to build'), '...which also holds the file again once the store status is todo');
  ok(!existsSync(file), '...and no working file is written');
}

section('args --backlog cuts a parked-with line once its block in a store plan is done in the store, whatever the working file says');
{
  const { root, config, file, text } = loadedRoot();
  const dir = `${root}/${BACKLOG_REL}`;
  const parked = '**Parked with:** block a1. Hold this entry until that block is done or skip.';
  const backlog = writeAt(root, `${BACKLOG_REL}/p.md`, backlogText('p', 'a2', [['p-1', 'src/p.js', parked]]));
  writeRun(config, 'wf_w', { record: backlogRecord({ root }, dir, [{ id: 'a1', planPath: file }, { id: 'a2', planPath: file }]) });
  edit('set', file, 'a2', 'status=done');
  writeAt(root, 'plans/alpha.md', text.replace(block('a1'), block('a1', 'done')));
  ok(argsIn(config, '--backlog', dir).out.endsWith('nothing to build') && readFileSync(backlog, 'utf8').includes(parked),
    'the entry stays held while the store status of a1 is todo, also when the working file says done');
  edit('set', file, 'a1', 'status=done');
  writeAt(root, 'plans/alpha.md', text);
  eq(rowsOf(argsIn(config, '--backlog', dir).out), 'p:todo', 'the line is cut once the store status is done, also when the working file says todo, and the file is added');
  ok(!readFileSync(backlog, 'utf8').includes('**Parked with:**'), '...and the cut is written');
}

section('args --backlog holds a ready entry whose file a blocked block of a store plan names, by the store status and the text of the render');
{
  const { root, config, file } = loadedRoot(planText(['a1', 'a2']).replace('Body of a1.', 'Body of a1 changes src/x.js.'));
  const dir = `${root}/${BACKLOG_REL}`;
  writeAt(root, `${BACKLOG_REL}/h.md`, backlogText('h', null, [['h-1', 'src/x.js']]));
  const heldNote = (planPath) => `held h-1 in ${join(dir, 'h.md')}: block a1 (blocked) in ${planPath} names src/x.js`;
  edit('set', file, 'a1', 'status=blocked');
  rmSync(file);
  const named = argsIn(config, file, '--backlog', dir);
  ok(rowsOf(named.out) === 'a1:blocked:1,a2:todo:1' && named.notes.includes(heldNote(resolve(file))),
    `a named store plan with no working file holds the entry (${named.out.slice(0, 120)} ${named.notes})`);
  writeAt(root, 'plans/alpha.md', planText(['a1', 'a2']));
  writeRun(config, 'wf_b', { record: backlogRecord({ root }, dir, [{ id: 'a1', planPath: file }]) });
  const recorded = argsIn(config, '--backlog', dir);
  ok(recorded.out.endsWith('nothing to build') && recorded.notes.includes(heldNote(file)),
    `a store plan that only a record of the folder names holds it too, while its working file says todo and names no file (${recorded.out.slice(0, 120)} ${recorded.notes})`);
  edit('set', file, 'a1', 'status=done');
  eq(rowsOf(argsIn(config, '--backlog', dir).out), 'h:todo', 'the file is added once the store status is done');
}

section('args --backlog notes a run that ingest skipped whose record edits a store plan its holds read, once per plan');
{
  const { root, config, file } = loadedRoot(planText(['a1', 'a2']).replace('Body of a1.', 'Body of a1 changes src/x.js.'));
  const dir = `${root}/${BACKLOG_REL}`;
  writeAt(root, `${BACKLOG_REL}/h.md`, backlogText('h', null, [['h-1', 'src/x.js']]));
  writeRun(config, 'wf_far', { record: backlogRecord({ root: slashed(tempFolder()) }, dir, [{ id: 'a1', planPath: file }], { edits: [statusEdit(file, 'a1', 'blocked')] }) });
  const skipped = `holds 1 status edit(s) of ${file}, which no fold applies, since the store holds no workflow run wf_far.`;
  const alone = argsIn(config, '--backlog', dir);
  ok(rowsOf(alone.out) === 'h:todo' && alone.notes.includes('run wf_far (') && alone.notes.includes(skipped),
    `the entry follows the store status of a1, and the run whose edit no fold applies is noted (${alone.out.slice(0, 120)} ${alone.notes})`);
  const named = argsIn(config, file, '--backlog', dir);
  eq(named.notes.split('run wf_far (').length - 1, 1, `...once when the plan is also named (${named.notes})`);
}

section('args --backlog does not hold a file whose writer block the newest revision of its store plan left out, and notes it');
{
  const { root, config, file, text } = loadedRoot();
  const dir = `${root}/${BACKLOG_REL}`;
  writeAt(root, `${BACKLOG_REL}/g.md`, backlogText('g', 'a2', [['g-1', 'src/g.js']]));
  writeRun(config, 'wf_w', { record: backlogRecord({ root }, dir, [{ id: 'a2', planPath: file }]) });
  ok(argsIn(config, '--backlog', dir).out.endsWith('nothing to build'), 'the file is held while a2 is todo');
  writeAt(root, 'plans/alpha.md', text.replace(block('a2'), ''));
  edit('load', file);
  writeAt(root, 'plans/alpha.md', text);
  const gone = argsIn(config, '--backlog', dir);
  ok(rowsOf(gone.out) === 'g:todo' && gone.notes.includes(`${file} no longer holds a2, so its status does not hold back its backlog file\n`),
    `the file is added once the newest revision lacks a2, with the note, while the working file still holds a2 (${gone.out.slice(0, 120)} ${gone.notes})`);
  eq(statusesOf(root, file).a2, 'todo', '...while the store keeps the block row of a2 at todo');
}

section('args --backlog refuses a store plan its holds read that a fold holds, after the loads commit and before any file write');
{
  const { root, config, file } = loadedRoot();
  const dir = `${root}/${BACKLOG_REL}`;
  const backlog = writeAt(root, `${BACKLOG_REL}/w.md`, backlogText('w', 'a1', [['w-1', 'src/w.js'], ['w-2', 'src/v.js']]));
  writeRun(config, 'wf_w', { record: backlogRecord({ root }, dir, [{ id: 'a1', planPath: file }], { edits: [statusEdit(backlog, 'w-2', 'fixed')] }) });
  holdOn(root, file);
  const before = readFileSync(backlog, 'utf8');
  const recovery = `For wf_held: Set those statuses by hand, then run node tools/store-admin.mjs fold --root "${root}" --clear wf_held "${file}"`;
  const alone = argsIn(config, '--backlog', dir).out;
  ok(alone.startsWith(`error: the fold holds ${file}, a plan whose block statuses the holds of --backlog read, for a workflow run`) && alone.includes(recovery),
    `a held writer plan is refused with the recovery, ahead of nothing to build (${alone})`);
  eq(readFileSync(backlog, 'utf8'), before, '...and the backlog file is not written');
  const beta = writeAt(root, 'plans/beta.md', planText(['b1']));
  edit('load', beta, '--repo', REPO);
  writeAt(root, 'plans/beta.md', planText(['b1']).replace('Body of b1.', 'Body of b1, edited.'));
  const named = argsIn(config, beta, '--backlog', dir).out;
  ok(named.startsWith(`error: the fold holds ${file}, a plan whose`) && named.includes(recovery), `...also beside a named store plan (${named})`);
  eq(revisions(root, beta), '1:draft,2:draft', '...whose load commits before the refusal');
  eq(readFileSync(backlog, 'utf8'), before, '...and still no backlog file is written');
  edit('set', file, 'a1', 'status=done');
  const cleared = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/store-admin.mjs'), 'fold', '--root', root, '--clear', 'wf_held', file], { encoding: 'utf8' });
  eq(cleared.status, 0, `fold --clear clears the hold (${cleared.stderr.trim()})`);
  eq(rowsOf(argsIn(config, beta, '--backlog', dir).out), 'b1:todo:2,w:todo', '...and the same args passes');
  ok(readFileSync(backlog, 'utf8').includes('### [w-2] w-2\n- file: src/v.js:1\n- decision: ACTIONABLE\n- status: fixed\n'), '...and writes the fold of the backlog file');
}

section('args --backlog on a store busy while a hold reads a store plan fails with the busy message alone');
{
  const { root, config, file } = loadedRoot();
  const dir = `${root}/${BACKLOG_REL}`;
  writeAt(root, `${BACKLOG_REL}/w.md`, backlogText('w', 'a1', [['w-1', 'src/w.js']]));
  writeRun(config, 'wf_w', { record: backlogRecord({ root }, dir, [{ id: 'a1', planPath: file }]) });
  const busy = Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
  const { out } = argsWith({ ...STORE, plan: { ...STORE.plan, renderAt: () => { throw busy; } } }, config, '--backlog', dir);
  ok(out.startsWith('error: The state store was busy') && out.includes('Run the same command again'), `the busy failure alone names its way on (${out})`);
}

section('args with a store plan, a file plan with a fix block and a --backlog folder: the file plan and the backlog files fold from the records with their synced: keys');
{
  const { root, config, file } = loadedRoot();
  const dir = `${root}/${BACKLOG_REL}`;
  const fix = writeAt(root, 'backlog/other/fix.md', `${head()}${fixBlock('f1')}`);
  const backlog = writeAt(root, `${BACKLOG_REL}/b.md`, backlogText('b', null, [['b-1', 'src/b.js'], ['b-2', 'src/c.js']]));
  writeRun(config, 'wf_1', { record: runRecord({ root }, { end: END_AT, edits: [statusEdit(file, 'a1'), statusEdit(fix, 'f1-one', 'fixed'), statusEdit(backlog, 'b-1', 'fixed')] }) });
  eq(rowsOf(argsIn(config, file, fix, '--backlog', dir).out), 'a1:done:1,a2:todo:1,f1:todo,b:todo', 'the store plan\'s rows carry rev, and the file plan and the backlog file follow');
  const synced = `synced: ${new Date(END_AT).toISOString()}\n`;
  ok(readFileSync(fix, 'utf8').includes(synced) && readFileSync(fix, 'utf8').includes('- decision: ACTIONABLE\n- status: fixed\n'), 'the file plan folds from the records as today, with its synced: key');
  ok(readFileSync(backlog, 'utf8').includes(synced) && readFileSync(backlog, 'utf8').includes('### [b-1] b-1\n- file: src/b.js:1\n- decision: ACTIONABLE\n- status: fixed\n'),
    `...and so does the backlog file (${readFileSync(backlog, 'utf8')})`);
  ok(!readFileSync(file, 'utf8').includes('synced:'), '...and the store plan\'s working file gains no synced: key');
}

section('args --fold-only with a --backlog folder folds the backlog files, sets no done file to todo, loads no plan and prints nothing');
{
  const { root, config, file, text } = loadedRoot();
  const dir = `${root}/${BACKLOG_REL}`;
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  const backlog = writeAt(root, `${BACKLOG_REL}/b.md`, backlogText('b', null, [['b-1', 'src/b.js'], ['b-2', 'src/c.js']]).replace('status: todo', 'status: done'));
  writeRun(config, 'wf_1', { record: runRecord({ root }, { end: END_AT, edits: [statusEdit(backlog, 'b-1', 'fixed')] }) });
  eq(argsIn(config, file, '--backlog', dir, '--fold-only').out, '', 'it prints nothing');
  const folded = readFileSync(backlog, 'utf8');
  ok(folded.includes('- status: fixed\n') && folded.includes('mode: fix\ngate: green\nstatus: done\n'), `the backlog file folds and stays done (${folded})`);
  eq(revisions(root, file), '1:draft', '...and no plan is loaded');
}

section('args counts each --backlog file as known in the note on an unread status item of a record');
{
  const { root, config } = loadedRoot();
  const dir = `${root}/${BACKLOG_REL}`;
  const backlog = writeAt(root, `${BACKLOG_REL}/b.md`, `${head(END_AT + 1_000)}${backlogText('b', null, [['b-1', 'src/b.js']])}`);
  const elsewhere = { root: slashed(tempFolder()) };
  writeRun(config, 'wf_named', { record: runRecord(elsewhere, { end: END_AT, logs: [`status-sync {"planPath":${JSON.stringify(backlog)} cut`] }) });
  writeRun(config, 'wf_unnamed', { record: runRecord(elsewhere, { runId: 'run-u', end: END_AT, logs: ['status-sync {"planPath":"E:/elsewhere/p.md" cut'] }) });
  const { out, notes } = argsIn(config, '--backlog', dir);
  eq(rowsOf(out), 'b:todo', 'args passes');
  ok(!notes.includes('in run wf_named') && notes.includes('skipped 1 status line(s) that are not JSON in run wf_unnamed'),
    `...and notes only the item that names no plan or backlog file given here (${notes})`);
}

// The --reserve cases, each with the state folder runs/run-r of its root.
const RUN_KEY = 'run-r';
const stateDirOf = (root) => `${root}/runs/${RUN_KEY}`;
const launchesOf = (root) => rows(root, `SELECT l.launch_id, l.n, l.engine, l.reserve_case, l.key_secret, l.reserved_at, l.launch_dir, l.created_at,
    r.key AS run_key, r.run_id_arg, j.key AS project_key FROM launch l JOIN run r USING (run_id) JOIN project j ON j.project_id = r.project_id ORDER BY l.launch_id`);
/** Each unit as `<launch n>:<key>:<kind>:<member block keys>`. */
const unitsOf = (root) => rows(root, `SELECT u.unit_id, l.n, u.key, u.kind, b.key AS block_key FROM unit u JOIN launch l USING (launch_id)
    LEFT JOIN unit_block ub USING (unit_id) LEFT JOIN block b USING (block_id) ORDER BY u.unit_id, b.key`)
  .reduce((units, r) => {
    const last = units.at(-1);
    if (last?.id === r.unit_id) last.blocks.push(r.block_key);
    else units.push({ id: r.unit_id, text: `${r.n}:${r.key}:${r.kind}`, blocks: r.block_key === null ? [] : [r.block_key] });
    return units;
  }, []).map((u) => `${u.text}:${u.blocks.join('+')}`).join(',');
/** Each launch_plan row as `<launch n>:<plan name>:<rev>:<kind>` of the revision it reads. */
const readsOf = (root) => rows(root, `SELECT l.n, p.name, r.rev, r.kind FROM launch_plan lp JOIN launch l USING (launch_id) JOIN plan p ON p.plan_id = lp.plan_id
    JOIN plan_revision r ON r.plan_revision_id = lp.read_revision_id ORDER BY l.n, p.name`).map((r) => `${r.n}:${r.name}:${r.rev}:${r.kind}`).join(',');
const printedOf = (out) => { try { return JSON.parse(out); } catch { return { launchDir: out }; } };

section('args --reserve approves a draft store plan and writes the run, the launch, its units and the revision it reads, and set and load pass after it');
{
  const { root, config, file, text } = loadedRoot();
  edit('set', file, 'a2', 'status=done');
  const stateDir = stateDirOf(root);
  const { out } = argsIn(config, file, '--reserve', stateDir);
  const printed = printedOf(out);
  eq(rowsOf(out), 'a1:todo:2,a2:done:2', 'each row prints the number of the approved revision');
  eq(printed.launchDir, `${stateDir}/launch-1`, '...and launchDir names the reserved folder in the caller\'s spelling');
  ok(existsSync(`${stateDir}/launch-1`), '...which exists');
  eq(revisions(root, file), '1:draft,2:approved', 'the store holds an approved revision one number higher');
  const [one, two] = rows(root, `SELECT r.title, r.goal, r.is_ordered, r.suite, r.sweep, r.preamble_body_id, r.source_path, r.source_sha256, r.source_body_id,
    r.file_keys_json, r.import_source_id, r.loaded_by, r.created_at FROM plan_revision r JOIN plan p USING (plan_id) WHERE p.working_path = ? ORDER BY r.rev`, file);
  eq(JSON.stringify({ ...two, loaded_by: undefined, created_at: undefined }), JSON.stringify({ ...one, loaded_by: undefined, created_at: undefined }), '...with the text and columns of the draft');
  eq(`${two?.loaded_by}@${two?.created_at}`, `operator@${NOW}`, '...loaded by operator now');
  const blockRevs = rows(root, `SELECT r.rev, br.block_id, br.position, br.title, br.mode, br.gate, br.model, br.effort, br.test_selector, br.depends_on, br.body_id,
    br.tail_body_id FROM block_revision br JOIN plan_revision r USING (plan_revision_id) ORDER BY br.position, r.rev`);
  eq(blockRevs.length, 4, '...and one block_revision row per row of the draft');
  ok([0, 2].every((i) => JSON.stringify({ ...blockRevs[i], rev: 0 }) === JSON.stringify({ ...blockRevs[i + 1], rev: 0 })), '...with each column copied');
  eq(planRows(root)[0].state, 'approved', 'the plan state is approved');
  const stateEvents = rows(root, "SELECT old_value, new_value, actor, effective_at FROM status_event WHERE subject_table = 'plan' AND field = 'state' ORDER BY status_event_id");
  eq(stateEvents.slice(1).map((e) => `${e.old_value}>${e.new_value}:${e.actor}@${e.effective_at}`).join(','), `draft>approved:operator@${NOW}`, '...with one operator status_event now');
  eq(await grammar.main([file, '--rev', '2', 'a1']).catch((err) => err.message), block('a1'), 'plan-block.mjs --rev 2 prints the block');
  const launch = launchesOf(root)[0] ?? {};
  eq(`${launch.n}|${launch.engine}|${launch.reserve_case}|${launch.reserved_at}|${launch.created_at}|${launch.launch_dir}|${launch.run_key}|${launch.run_id_arg}|${launch.project_key}`,
    `1|develop-cycle|reserved|${NOW}|${NOW}|${stateDir}/launch-1|${RUN_KEY}|${RUN_KEY}|${REPO}`, 'the launch is reserved in a new run of the run key and the plan\'s project');
  ok(/^[0-9a-f]{64}$/.test(launch.key_secret), `...with 32 random bytes in hex as key_secret (${launch.key_secret})`);
  eq(unitsOf(root), '1:a1:block:a1', 'one unit per todo row, with its unit_block row');
  eq(readsOf(root), '1:plans/alpha:2:approved', 'one launch_plan row that reads the approved revision');
  eq(checkLines(root), '', 'the store passes check');
  ok(readFileSync(file, 'utf8') === text.replace(block('a2'), block('a2', 'done')), '...and the working file shows the store statuses');
  eq(edit('set', file, 'a1', 'status=blocked'), `set status on a1 in ${file}\n`, 'set status of a block passes after the reserve');
  ok(edit('load', file).includes('found nothing to load'), '...and a load of the unchanged file finds nothing to load');
}

section('a second args --reserve reads the approved revision, and an owner\'s edit between two reserves gives the second launch a new approved revision');
{
  const { root, config, file, text } = loadedRoot();
  const stateDir = stateDirOf(root);
  argsIn(config, file, '--reserve', stateDir);
  const second = argsIn(config, file, '--reserve', stateDir).out;
  eq(`${rowsOf(second)}|${printedOf(second).launchDir}`, `a1:todo:2,a2:todo:2|${stateDir}/launch-2`, 'a second reserve prints the same rev and the next launch');
  eq(revisions(root, file), '1:draft,2:approved', '...and writes no revision');
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  const third = argsIn(config, file, '--reserve', stateDir).out;
  eq(`${rowsOf(third)}|${printedOf(third).launchDir}`, `a1:todo:4,a2:todo:4|${stateDir}/launch-3`, 'after an owner\'s edit the rows print the newer approved revision');
  eq(revisions(root, file), '1:draft,2:approved,3:draft,4:approved', '...which follows the draft of the edit');
  eq(readsOf(root), '1:plans/alpha:2:approved,2:plans/alpha:2:approved,3:plans/alpha:4:approved', '...and each launch keeps the revision it read');
  eq(checkLines(root), '', 'the store passes check');
}

section('ingest of the reserved launch\'s runtime record finds its run, launch and units and adds none');
{
  const { root, config, file } = loadedRoot();
  const stateDir = stateDirOf(root);
  const printed = printedOf(argsIn(config, file, '--reserve', stateDir).out);
  const before = { launches: JSON.stringify(launchesOf(root)), units: unitsOf(root) };
  const rec = record({ root }, { runId: RUN_KEY, workflowName: 'develop-cycle' });
  writeRun(config, 'wf_reserved', {
    record: { ...rec, args: { ...printed, root, runId: RUN_KEY, target: { repo: REPO } } },
    agents: [{ id: 'ag1', index: 0, label: 'develop a1 r1' }, { id: 'ag2', index: 1, label: 'acceptance a1 r1' }],
  });
  admin.ingestStore(root, { configDir: config, now: NOW + 1 });
  eq(rows(root, 'SELECT count(*) AS n FROM run')[0].n, 1, 'the store holds one run');
  eq(JSON.stringify(launchesOf(root)), before.launches, '...one launch, still reserved');
  eq(unitsOf(root), before.units, '...and the same units with the same unit_block rows');
  eq(rows(root, 'SELECT count(*) AS n FROM agent_call WHERE unit_id IS NOT NULL')[0].n, 2, '...to which the two calls of the record belong');
  eq(rows(root, 'SELECT l.n FROM workflow_run w JOIN launch l USING (launch_id)').map((r) => r.n).join(), '1', '...as the workflow run does');
  eq(checkLines(root), '', 'the store passes check');
}

section('args --reserve takes the launch number one past the higher of the run\'s launch rows and its launch folders');
{
  const byFolder = loadedRoot();
  const folderState = stateDirOf(byFolder.root);
  mkdirSync(`${folderState}/launch-5`, { recursive: true });
  eq(printedOf(argsIn(byFolder.config, byFolder.file, '--reserve', folderState).out).launchDir, `${folderState}/launch-6`, 'a higher launch folder gives one past it');
  eq(launchesOf(byFolder.root).map((l) => l.n).join(), '6', '...as the launch row\'s n');
  const byRow = loadedRoot();
  const rowState = stateDirOf(byRow.root);
  raw(byRow.root, (db) => {
    const runId = db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, ?, ?, ?) RETURNING run_id').get(RUN_KEY, RUN_KEY, T).run_id;
    db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, 7, 'develop-cycle', 'unreserved', ?)").run(runId, T);
  });
  mkdirSync(`${rowState}/launch-2`, { recursive: true });
  eq(printedOf(argsIn(byRow.config, byRow.file, '--reserve', rowState).out).launchDir, `${rowState}/launch-8`, 'a higher launch row of the run gives one past it');
  eq(launchesOf(byRow.root).map((l) => `${l.n}:${l.reserve_case}`).join(), '7:unreserved,8:reserved', '...in the run the store holds');
  eq(checkLines(byRow.root), '', 'the store passes check');
}

section('args --reserve on a stateDir whose last segment is . writes the run of the folder it reserves, which ingest of its record finds');
{
  const { root, config, file } = loadedRoot();
  const stateDir = stateDirOf(root);
  const printed = printedOf(argsIn(config, file, '--reserve', `${stateDir}/.`).out);
  eq(printed.launchDir, `${stateDir}/./launch-1`, 'launchDir keeps the caller\'s spelling');
  const launch = launchesOf(root)[0] ?? {};
  eq(`${launch.run_key}|${launch.launch_dir}`, `${RUN_KEY}|${stateDir}/launch-1`, '...and the launch is in the run of the folder it names');
  const rec = record({ root }, { runId: RUN_KEY, workflowName: 'develop-cycle' });
  writeRun(config, 'wf_dot', { record: { ...rec, args: { ...printed, root, runId: RUN_KEY, target: { repo: REPO } } }, agents: [{ id: 'ag1', index: 0, label: 'develop a1 r1' }] });
  admin.ingestStore(root, { configDir: config, now: NOW + 1 });
  eq(rows(root, 'SELECT key FROM run').map((r) => r.key).join(), RUN_KEY, 'ingest of the launch\'s record adds no second run');
  eq(rows(root, 'SELECT l.n, l.reserve_case FROM workflow_run w JOIN launch l USING (launch_id)').map((r) => `${r.n}:${r.reserve_case}`).join(), '1:reserved',
    '...and ties the workflow run to the reserved launch');
}

section('args --reserve fails and removes its folder when another command writes a revision of a store plan after the args were read');
{
  const { root, config, file, text } = loadedRoot();
  const stateDir = stateDirOf(root);
  const racing = { ...STORE, admin: { ...STORE.admin, backupStore: (...backupArgs) => {
    writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
    edit('load', file);
    return STORE.admin.backupStore(...backupArgs);
  } } };
  const { out } = argsWith(racing, config, file, '--reserve', stateDir);
  ok(out.startsWith(`error: the store did not take the launch of the folder ${stateDir}/launch-1, so --reserve removed the folder: the store plan ${file} holds the revision 2, and the args were read at its revision 1`),
    `the command fails with the cause (${out})`);
  eq(`${existsSync(`${stateDir}/launch-1`)}|${launchesOf(root).length}|${revisions(root, file)}`, 'false|0|1:draft,2:draft', '...with no folder, no launch and no approval');
}

section('args --reserve refuses a shared block id, no project, two projects, a --repo of another project, a run of another project and a failed backup, with no folder, row or file change');
{
  const s = loadedRoot();
  const stateDir = stateDirOf(s.root);
  const dir = `${s.root}/${BACKLOG_REL}`;
  const beta = writeAt(s.root, 'plans/beta.md', planText(['a1']));
  edit('load', beta, '--repo', REPO);
  const gamma = writeAt(s.root, 'plans/gamma.md', planText(['g1']));
  edit('load', gamma, '--repo', OTHER);
  writeAt(s.root, `${BACKLOG_REL}/b.md`, backlogText('b', null, [['b-1', 'src/b.js']]));
  const sharing = writeAt(s.root, 'backlog/sharing/x.md', backlogText('a1', null, [['a1-1', 'src/a.js']]));
  const packed = [writeAt(s.root, 'backlog/packed/a2.md', backlogText('a2', null, [['a2-1', 'src/a2.js']])),
    writeAt(s.root, 'backlog/packed/c.md', backlogText('c', null, [['c-1', 'src/c.js']]))];
  const files = [s.file, beta, gamma, `${dir}/b.md`, sharing, ...packed];
  const filesText = () => files.map((f) => readFileSync(f, 'utf8')).join('\n');
  const snapshot = () => `${allRows(s.root)}\n${filesText()}`;
  const tableLines = () => new Map(allRows(s.root).split('\n').map((line) => [line.slice(0, line.indexOf(':')), line]));
  const refusals = [
    [[s.file, beta], (out) => out.startsWith(`error: the block id a1 is in ${s.file} and in ${beta}`), 'a block id two named plans hold'],
    [[s.file, '--backlog', `${s.root}/backlog/sharing`], (out) => out.startsWith(`error: the block id a1 is in ${s.file} and in ${resolve(sharing)}`),
      'a block id a named plan and a --backlog file hold'],
    [[s.file, '--backlog', `${s.root}/backlog/packed`, '--pack', REPO], (out) => out.startsWith(`error: the block id a2 is in ${s.file} and in ${resolve(packed[0])}`),
      'a block id a named plan and a member of a pass hold'],
    [['--backlog', dir], (out) => out.includes('no --repo, no named store plan and no --pack names one') && out.includes('--repo <repo>'), 'a launch of no project, naming --repo'],
    [[s.file, gamma], (out) => out.includes(`belong to the projects ${REPO} and ${OTHER}`), 'named store plans of two projects, naming both'],
  ];
  const before = snapshot();
  for (const [argv, matches, what] of refusals) {
    const { out } = argsIn(s.config, ...argv, '--reserve', stateDir);
    ok(matches(out), `${what} is refused (${out})`);
  }
  writeFileSync(join(s.root, 'import-map.json'), JSON.stringify({ runs: { [RUN_KEY]: OTHER } }));
  const repoOut = argsIn(s.config, s.file, '--repo', REPO, '--reserve', stateDir).out;
  ok(repoOut.includes(`the run rule of ${join(s.root, 'import-map.json')} for the run ${RUN_KEY}, which ingest reads before --repo ${REPO}, names the project ${OTHER}, and the store plan ${s.file} belongs to the project ${REPO}`)
    && repoOut.endsWith('Leave --repo out, or change that run rule'),
    `a --repo whose project, with the run rule of the run key, differs from a named store plan's is refused, naming both (${repoOut})`);
  rmSync(join(s.root, 'import-map.json'));
  raw(s.root, (db) => db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (2, ?, ?, ?)').run(RUN_KEY, RUN_KEY, T));
  const runOut = argsIn(s.config, s.file, '--reserve', stateDir).out;
  ok(runOut.includes(`the store holds the run ${RUN_KEY} in the project ${OTHER}, and this launch builds the plans of the project ${REPO}`), `a run of another project is refused, naming both (${runOut})`);
  const delta = writeAt(s.root, 'plans/delta.md', planText(['d1']));
  const deltaOut = argsIn(s.config, delta, '--repo', REPO, '--reserve', stateDir).out;
  ok(deltaOut.includes(`the store holds the run ${RUN_KEY} in the project ${OTHER}`) && revisions(s.root, delta) === '',
    `...and the refusal of a plan file the store did not hold rolls back its first load (${deltaOut}, revisions ${revisions(s.root, delta)})`);
  raw(s.root, (db) => db.prepare('DELETE FROM run WHERE key = ?').run(RUN_KEY));
  eq(snapshot(), before, '...and none writes a row or changes a file');
  const beforeTables = tableLines();
  const beforeFiles = filesText();
  writeFileSync(join(s.root, 'store-backups'), 'a file where the backup folder belongs');
  const backupOut = argsIn(s.config, s.file, '--reserve', stateDir).out;
  ok(backupOut.startsWith('error: the daily backup step of the store, which writes a backup and moves old ones to the trash, failed, so --reserve made no launch folder'),
    `a failed daily backup fails the command (${backupOut})`);
  const changedTables = [...tableLines()].filter(([name, line]) => beforeTables.get(name) !== line).map(([name]) => name);
  eq(`${filesText() === beforeFiles}|${changedTables.join()}`, `true|${ENTRY_PASS_TABLES}`,
    '...with no file change, and the rows differ only in the tables the entry pass writes for an entry file');
  eq(planRows(s.root).map((p) => p.working_path).filter((p) => p.includes('/backlog/')).join(), `${dir}/b.md`,
    '...whose one new plan is the backlog file of a project, since the folders sharing and packed name none');
  const passed = snapshot();
  rmSync(join(s.root, 'store-backups'));
  mkdirSync(join(s.root, 'store-backups'));
  for (let days = 2; days < 10; days++) {
    writeFileSync(join(s.root, 'store-backups', `aipg-store-daily-${new Date(NOW - days * admin.DAILY_INTERVAL_MS).toISOString().replace(/[-:.]/g, '')}.db`), 'x');
  }
  const notAFolder = writeAt(tempFolder(), 'data-file', 'x');
  const savedTrash = { AIPG_TRASH_BACKEND: process.env.AIPG_TRASH_BACKEND, XDG_DATA_HOME: process.env.XDG_DATA_HOME };
  let pruneOut = '';
  Object.assign(process.env, { AIPG_TRASH_BACKEND: 'xdg', XDG_DATA_HOME: notAFolder });
  try {
    pruneOut = argsIn(s.config, s.file, '--reserve', stateDir).out;
  } finally {
    for (const [key, value] of Object.entries(savedTrash)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
  ok(pruneOut.startsWith('error: the daily backup step of the store') && /was written, and the old daily backup .* could not be moved to the trash/.test(pruneOut),
    `a daily backup written whose prune of an old one fails also fails the command, and names both (${pruneOut})`);
  eq(snapshot(), passed, '...with no row and no file change, since its entry pass finds each file as the first left it');
  ok(!existsSync(stateDir), 'no refusal makes a folder');
}

section('args --reserve whose transaction fails removes the launch folder and leaves no row of the launch');
{
  const { root, config, file } = loadedRoot();
  const stateDir = stateDirOf(root);
  const failing = { ...STORE, admin: { ...STORE.admin, unitIdOf: () => { throw new Error('unit seam'); } } };
  const { out } = argsWith(failing, config, file, '--reserve', stateDir);
  ok(out.startsWith(`error: the store did not take the launch of the folder ${stateDir}/launch-1, so --reserve removed the folder: unit seam`), `the command fails with the cause (${out})`);
  ok(!existsSync(`${stateDir}/launch-1`), '...the folder is gone');
  eq(`${launchesOf(root).length}|${rows(root, 'SELECT count(*) AS n FROM run')[0].n}|${revisions(root, file)}|${planRows(root)[0].state}`, '0|0|1:draft|draft',
    '...and the store holds no launch, no run and no approval');
  eq(printedOf(argsIn(config, file, '--reserve', stateDir).out).launchDir, `${stateDir}/launch-1`, 'the next reserve takes the same number');
  const filling = { ...STORE, admin: { ...STORE.admin, unitIdOf: () => { writeFileSync(`${stateDir}/launch-2/held.txt`, 'x'); throw new Error('unit seam'); } } };
  const kept = argsWith(filling, config, file, '--reserve', stateDir).out;
  ok(kept.startsWith(`error: the store did not take the launch of the folder ${stateDir}/launch-2, so --reserve could not remove the folder (`) && kept.endsWith('so move it to the trash: unit seam'),
    `a folder the removal cannot remove is named with both causes (${kept})`);
  eq(launchesOf(root).length, 1, '...and the store holds no row of that launch');
}

section('a backlog-only args --reserve with --pack writes a pass unit and no launch_plan row, and nothing to build makes no folder');
{
  const s = hostRoot();
  const dir = `${s.root}/${BACKLOG_REL}`;
  const stateDir = stateDirOf(s.root);
  mkdirSync(dir, { recursive: true });
  const empty = argsIn(s.config, '--backlog', dir, '--pack', REPO, '--reserve', stateDir).out;
  ok(empty.endsWith('so there is nothing to build') && !existsSync(stateDir) && launchesOf(s.root).length === 0, `nothing to build makes no folder and no launch (${empty.slice(-60)})`);
  writeAt(s.root, `${BACKLOG_REL}/b.md`, backlogText('b', null, [['b-1', 'src/b.js']]));
  writeAt(s.root, `${BACKLOG_REL}/c.md`, backlogText('c', null, [['c-1', 'src/c.js']]));
  const { out } = argsIn(s.config, '--backlog', dir, '--pack', REPO, '--reserve', stateDir);
  eq(`${rowsOf(out)}|${printedOf(out).launchDir}`, `b-plus-1:todo|${stateDir}/launch-1`, 'the two backlog files pack into one pass');
  eq(unitsOf(s.root), '1:b-plus-1:pass:b+c', 'the pass row gets a unit of kind pass that holds both backlog blocks, which the entry pass loaded before the reserve');
  eq(`${readsOf(s.root)}|${launchesOf(s.root)[0]?.project_key}`,`|${REPO}`, '...no launch_plan row, and the launch is in the project of --pack');
  eq(checkLines(s.root), '', 'the store passes check');
}

// The refine cases, each with the state folder runs/run-r-refine of its root, the guide's default for the runId run-r.
const REFINE_KEY = `${RUN_KEY}-refine`;
const refineStateOf = (root) => `${root}/runs/${REFINE_KEY}`;
/** The launch rows of a root as `<n>|<engine>|<reserve_case>|<run key>|<run_id_arg>|<project>|<launch_dir>`. */
const refineLaunches = (root) => launchesOf(root).map((l) => `${l.n}|${l.engine}|${l.reserve_case}|${l.run_key}|${l.run_id_arg}|${l.project_key}|${l.launch_dir}`).join(',');

section('refine --reserve of a store plan writes the run, the launch of refine-cycle, its unit main and the newest revision it reads, and approves nothing');
{
  const { root, config, file } = loadedRoot();
  const stateDir = refineStateOf(root);
  const { out } = refineIn(config, file, '--reserve', stateDir);
  const printed = printedOf(out);
  eq(Object.keys(printed).join(), 'planPath,blockTool,toolForm,launchDir,rev', `it prints planPath, blockTool, toolForm, launchDir and rev (${out})`);
  eq(`${printed.planPath}|${printed.launchDir}|${printed.rev}`, `${file}|${stateDir}/launch-1|1`, '...with the newest revision\'s number as rev');
  eq(refineLaunches(root), `1|refine-cycle|reserved|${REFINE_KEY}|${RUN_KEY}|${REPO}|${stateDir}/launch-1`,
    'the launch of refine-cycle is reserved in a new run of the run key, whose run_id_arg has no -refine, in the plan\'s project');
  ok(/^[0-9a-f]{64}$/.test(launchesOf(root)[0]?.key_secret ?? ''), '...with a key_secret');
  eq(unitsOf(root), '1:main:main:', '...one unit main of kind main with no unit_block row');
  eq(readsOf(root), '1:plans/alpha:1:draft', '...and one launch_plan row that reads the newest revision');
  eq(`${revisions(root, file)}|${planRows(root)[0].state}`, '1:draft|draft', 'it writes no revision and leaves the plan draft');
  ok(!existsSync(`${stateDir}/launch-1/kept`), 'it writes no kept copy of a store plan');
  eq(checkLines(root), '', 'the store passes check');
  eq(printedOf(refineIn(config, file, '--reserve', stateDir).out).launchDir, `${stateDir}/launch-2`, 'a second call reserves launch-2');
  eq(rows(root, 'SELECT count(*) AS n FROM run')[0].n, 1, '...in the same run');
  const written = [];
  const recording = { ...STORE, plan: { ...STORE.plan, writeBackIn: (...writeArgs) => { written.push(writeArgs[2]); return STORE.plan.writeBackIn(...writeArgs); } } };
  refineWith(recording, config, file, '--reserve', stateDir);
  eq(written.join(), file, 'it writes back the store plan once');
  const r = spawnSync(process.execPath, [CLI, 'refine', file, '--reserve', stateDir], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: config } });
  eq(`${r.status}|${printedOf(r.stdout).launchDir}|${printedOf(r.stdout).rev}`, `0|${stateDir}/launch-4|1`, `the CLI loads the store modules and reserves launch-4 (${r.stderr})`);
}

section('refine under a store root fails a plan whose render or file fails the checks of --list, and rolls back its load');
{
  const s = hostRoot();
  const stateDir = refineStateOf(s.root);
  const noGate = '## Plan: a - A\nmode: feature\n\nbody\n';
  const beta = writeAt(s.root, 'plans/beta.md', `${head()}${noGate}`);
  const out = refineIn(s.config, beta, '--repo', REPO, '--reserve', stateDir).out;
  ok(out.startsWith('error: no gate for: a (mode feature) in revision 1 of ') && out.includes(beta), `the render of a loaded plan fails with the message of --list (${out})`);
  eq(revisions(s.root, beta), '', '...and its first load is rolled back');
  const drafted = writeAt(s.root, 'drafts/x.md', `${head()}${noGate}`);
  const fileOut = refineIn(s.config, drafted, '--repo', REPO, '--reserve', stateDir).out;
  ok(fileOut.startsWith('error: no gate for: a (mode feature) in ') && fileOut.includes(drafted), `the file of a plan that no load reads fails the same check (${fileOut})`);
  eq(`${existsSync(stateDir)}|${launchesOf(s.root).length}`, 'false|0', '...and neither makes a folder or a launch');
}

section('ingest of a refine launch\'s runtime record finds its run, launch and unit and adds none');
{
  const { root, config, file } = loadedRoot();
  const stateDir = refineStateOf(root);
  const printed = printedOf(refineIn(config, file, '--reserve', stateDir).out);
  const before = { launches: JSON.stringify(launchesOf(root)), units: unitsOf(root) };
  const rec = record({ root }, { runId: RUN_KEY, workflowName: 'refine-cycle' });
  writeRun(config, 'wf_refine', {
    record: { ...rec, args: { ...printed, root, runId: RUN_KEY, target: { repo: REPO } } },
    agents: [{ id: 'ag1', index: 0, label: 'plan-critic r1' }, { id: 'ag2', index: 1, label: 'plan-editor r1' }],
  });
  admin.ingestStore(root, { configDir: config, now: NOW + 1 });
  eq(rows(root, 'SELECT count(*) AS n FROM run')[0].n, 1, 'the store holds one run');
  eq(JSON.stringify(launchesOf(root)), before.launches, '...one launch, still reserved');
  eq(unitsOf(root), before.units, '...and the one unit main');
  eq(rows(root, 'SELECT count(*) AS n FROM agent_call WHERE unit_id IS NOT NULL')[0].n, 2, '...to which the two calls of the record belong');
  eq(rows(root, 'SELECT l.n FROM workflow_run w JOIN launch l USING (launch_id)').map((r) => r.n).join(), '1', '...as the workflow run does');
  eq(checkLines(root), '', 'the store passes check');
}

section('refine loads an owner\'s edit as a draft revision that the launch reads, and writes a deleted working file from the store');
{
  const { root, config, file, text } = loadedRoot();
  const stateDir = refineStateOf(root);
  writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
  const printed = printedOf(refineIn(config, file, '--reserve', stateDir).out);
  eq(`${printed.rev}|${revisions(root, file)}|${readsOf(root)}`, '2|1:draft,2:draft|1:plans/alpha:2:draft', 'the edit is revision 2, which rev names and the launch reads');
  rmSync(file);
  const again = printedOf(refineIn(config, file).out);
  eq(`${again.rev}|${again.launchDir}`, '2|undefined', 'with the file deleted it prints the newest revision and no launchDir');
  eq(existsSync(file) ? readFileSync(file, 'utf8') : null, await grammar.main([file, '--all']).catch((err) => err.message), '...and the file holds the render of the newest revision');
  ok(edit('load', file).includes('found nothing to load'), '...which a load after it finds nothing to load in');
}

section('refine without --reserve loads a plan file the store does not hold yet and reserves nothing');
{
  const s = hostRoot();
  const beta = writeAt(s.root, 'plans/beta.md', planText(['b1']));
  const printed = printedOf(refineIn(s.config, beta, '--repo', REPO).out);
  eq(`${Object.keys(printed).join()}|${printed.rev}`, 'planPath,blockTool,toolForm,rev|1', 'it prints the args with rev and no launchDir');
  eq(`${revisions(s.root, beta)}|${planRows(s.root)[0]?.project_key}`, `1:draft|${REPO}`, '...and the plan is a store plan of the project of --repo');
  eq(`${launchesOf(s.root).length}|${existsSync(refineStateOf(s.root))}`, '0|false', '...with no launch row and no folder');
}

section('refine refuses an owner\'s changed status line, an open hold, an unloaded plan without --repo, a --repo of another project and a run of another project, with no folder');
{
  const refusals = [
    ['an owner\'s changed status line', (s) => { writeAt(s.root, 'plans/alpha.md', s.text.replace(block('a1'), block('a1', 'done'))); return [s.file]; },
      (out) => out.includes('the status lines of') && out.includes('disagree with the store')],
    ['an open hold', (s) => { holdOn(s.root, s.file); return [s.file]; }, (out) => out.includes('so refine leaves the plan as it is') && out.includes('--clear wf_held')],
    ['an unloaded plan without --repo', (s) => [writeAt(s.root, 'plans/beta.md', planText(['b1']))], (out) => out.includes('its first load needs --repo <repo>')],
    ['a --repo of another project', (s) => [s.file, '--repo', OTHER], (out, s) => out.includes(`the store holds ${s.file} in the project ${REPO}, and --repo `) && out.includes(` names the project ${OTHER}.`)],
    ['a run of another project', (s) => {
      raw(s.root, (db) => db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (2, ?, ?, ?)').run(REFINE_KEY, RUN_KEY, T));
      return [s.file];
    }, (out) => out.includes(`the store holds the run ${REFINE_KEY} in the project ${OTHER}, and this launch builds the plans of the project ${REPO}`)],
  ];
  for (const [what, setUp, matches] of refusals) {
    const one = loadedRoot();
    const stateDir = refineStateOf(one.root);
    const { out } = refineIn(one.config, ...setUp(one), '--reserve', stateDir);
    ok(matches(out, one), `${what} is refused (${out})`);
    eq(`${existsSync(stateDir)}|${launchesOf(one.root).filter((l) => l.engine === 'refine-cycle').length}`, 'false|0', '...with no folder and no refine launch');
  }
  const s = loadedRoot();
  raw(s.root, (db) => db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (2, ?, ?, ?)').run(REFINE_KEY, RUN_KEY, T));
  const beta = writeAt(s.root, 'plans/beta.md', planText(['b1']));
  writeAt(s.root, 'plans/alpha.md', s.text.replace('Body of a1.', 'Body of a1, edited.'));
  ok(refineIn(s.config, beta, '--repo', REPO, '--reserve', refineStateOf(s.root)).out.includes('in the project'), 'a refused reserve of an unloaded plan...');
  ok(refineIn(s.config, s.file, '--reserve', refineStateOf(s.root)).out.includes('in the project'), '...and of an edited store plan...');
  eq(`${revisions(s.root, beta)}|${revisions(s.root, s.file)}`, '|1:draft', '...roll back their loads');
}

section('refine --reserve of a plan that no load reads keeps a copy of it and writes no launch_plan row, and needs --repo');
{
  const s = hostRoot();
  const stateDir = refineStateOf(s.root);
  const fix = writeAt(s.root, 'drafts/fix.md', `${head()}${fixBlock('f1')}`);
  const refused = refineIn(s.config, fix, '--reserve', stateDir).out;
  ok(refused.startsWith(`error: the store holds no store plan for ${fix}`) && refused.endsWith('Name the target repo with --repo <repo>'), `without --repo it is refused, naming --repo (${refused})`);
  ok(!existsSync(stateDir), '...with no folder');
  const { out } = refineIn(s.config, fix, '--repo', REPO, '--reserve', stateDir);
  const printed = printedOf(out);
  eq(Object.keys(printed).join(), 'planPath,blockTool,toolForm,launchDir', `with --repo it prints no rev (${out})`);
  eq(existsSync(`${stateDir}/launch-1/kept/fix.md`) ? readFileSync(`${stateDir}/launch-1/kept/fix.md`, 'utf8') : null, readFileSync(fix, 'utf8'), '...keeps a copy of the plan');
  eq(`${refineLaunches(s.root)}|${unitsOf(s.root)}|${readsOf(s.root)}`, `1|refine-cycle|reserved|${REFINE_KEY}|${RUN_KEY}|${REPO}|${stateDir}/launch-1|1:main:main:|`,
    '...and writes the run, the launch and its unit main, and no launch_plan row');
  eq(planRows(s.root).length, 0, '...and loads no plan');
  eq(checkLines(s.root), '', 'the store passes check');
}

section('refine --reserve whose transaction fails removes the launch folder with its kept copy, and one whose plan gained a revision fails too');
{
  const s = hostRoot();
  const stateDir = refineStateOf(s.root);
  const fix = writeAt(s.root, 'drafts/fix.md', `${head()}${fixBlock('f1')}`);
  const failing = { ...STORE, admin: { ...STORE.admin, unitIdOf: () => { throw new Error('unit seam'); } } };
  const { out } = refineWith(failing, s.config, fix, '--repo', REPO, '--reserve', stateDir);
  ok(out.startsWith(`error: the store did not take the launch of the folder ${stateDir}/launch-1, so --reserve removed the folder: unit seam`), `the command fails with the cause (${out})`);
  eq(`${existsSync(`${stateDir}/launch-1`)}|${launchesOf(s.root).length}|${rows(s.root, 'SELECT count(*) AS n FROM run')[0].n}`, 'false|0|0', '...with no folder, no launch and no run');
  const { root, config, file, text } = loadedRoot();
  const racingState = refineStateOf(root);
  const racing = { ...STORE, admin: { ...STORE.admin, backupStore: (...backupArgs) => {
    writeAt(root, 'plans/alpha.md', text.replace('Body of a1.', 'Body of a1, edited.'));
    edit('load', file);
    return STORE.admin.backupStore(...backupArgs);
  } } };
  const raced = refineWith(racing, config, file, '--reserve', racingState).out;
  ok(raced.includes(`so --reserve removed the folder: the store plan ${file} holds the revision 2, and refine read it at its revision 1`), `a revision written after the checks fails the command (${raced})`);
  eq(`${existsSync(`${racingState}/launch-1`)}|${launchesOf(root).length}`, 'false|0', '...with no folder and no launch');
}

// The base_commit cases. plan-edit's git child inherits process.env, so each case sets there no GIT_DIR, a ceiling at
// the test's temp folder and a git config of its own, and restores the variables after it.
const GIT_BASE = realpathSync.native(tempFolder());
const GIT_VARS = { GIT_DIR: undefined, GIT_CEILING_DIRECTORIES: GIT_BASE, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(GIT_BASE, 'gitconfig') };

/** What `fn` returns with `vars` in process.env, where an undefined value removes its variable, each restored after it. */
function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  const put = (values) => {
    for (const [key, value] of Object.entries(values)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  };
  put(vars);
  try { return fn(); } finally { put(saved); }
}

/** What `fn` returns with `folder` as the working folder, restored after it. */
function inFolder(folder, fn) {
  const saved = process.cwd();
  process.chdir(folder);
  try { return fn(); } finally { process.chdir(saved); }
}

/** A git repo GIT_BASE/<name> with one commit whose message is `name`, or none when `commit` is false, as { repo, head }. */
function gitRepo(name, commit = true) {
  const repo = join(GIT_BASE, name);
  const ident = { GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@example.com' };
  const git = (...args) => withEnv({ ...GIT_VARS, ...ident }, () => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' }));
  mkdirSync(repo);
  git('init', '-q');
  if (commit) git('commit', '--allow-empty', '-qm', name);
  const head = git('rev-parse', '--verify', 'HEAD');
  return { repo, head: head.status === 0 ? head.stdout.trim() : null };
}

section('--reserve writes the HEAD commit of --repo, else of --pack, as base_commit, and null for a folder that is no repo, a repo with no commit, no repo and a git that cannot start, refusing none');
{
  writeFileSync(join(GIT_BASE, 'gitconfig'), '[safe]\n\tdirectory = *\n');
  const main = gitRepo('main');
  const pack = gitRepo('pack');
  const empty = gitRepo('empty', false);
  // A git run on a null repo from the working folder GIT_BASE would read this repo, so a no-repo case run there shows it.
  gitRepo('null');
  const plain = join(GIT_BASE, 'plain');
  const noGit = join(GIT_BASE, 'no-git');
  mkdirSync(plain);
  mkdirSync(noGit);
  ok([main.head, pack.head].every((id) => /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(id ?? '')) && main.head !== pack.head && empty.head === null,
    `the two repos hold two commits and the empty one none (${main.head}, ${pack.head}, ${empty.head})`);

  const s = loadedRoot();
  const dir = `${s.root}/${BACKLOG_REL}`;
  const fix = writeAt(s.root, 'drafts/fix.md', `${head()}${fixBlock('f1')}`);
  // The run rules give each launch the project REPO, whatever repo --repo or --pack names.
  writeFileSync(join(s.root, 'import-map.json'), JSON.stringify({ runs: { [RUN_KEY]: REPO, [REFINE_KEY]: REPO } }));
  writeAt(s.root, `${BACKLOG_REL}/b.md`, backlogText('b', null, [['b-1', 'src/b.js']]));
  const cases = [
    [['--backlog', dir, '--repo', main.repo], main.head, 'args with --repo gives its HEAD'],
    [['--backlog', dir, '--pack', pack.repo], pack.head, 'args with --pack and no --repo gives the HEAD of --pack'],
    [['--backlog', dir, '--pack', pack.repo, '--repo', main.repo], main.head, 'args with --repo and --pack gives the HEAD of --repo'],
    [['--backlog', dir, '--repo', plain], null, 'a folder that is no repo gives null'],
    [['--backlog', dir, '--repo', empty.repo], null, 'a repo with no commit gives null'],
    [[s.file], null, 'a reserve that names only a store plan gives null and runs no git', {}, GIT_BASE],
    [['--backlog', dir, '--repo', main.repo], null, 'a git that cannot start gives null', { PATH: noGit }],
  ];
  const stateDir = stateDirOf(s.root);
  cases.forEach(([argv, expected, what, vars = {}, cwd = process.cwd()], i) => {
    const out = withEnv({ ...GIT_VARS, ...vars }, () => inFolder(cwd, () => argsIn(s.config, ...argv, '--reserve', stateDir).out));
    const launch = rows(s.root, 'SELECT base_commit FROM launch WHERE launch_dir = ?', `${stateDir}/launch-${i + 1}`)[0];
    eq(`${printedOf(out).launchDir}|${launch?.base_commit}`, `${stateDir}/launch-${i + 1}|${expected}`, `${what}${out.startsWith('error: ') ? ` (${out})` : ''}`);
  });

  const refineState = refineStateOf(s.root);
  withEnv(GIT_VARS, () => refineIn(s.config, fix, '--repo', main.repo, '--reserve', refineState));
  withEnv(GIT_VARS, () => inFolder(GIT_BASE, () => refineIn(s.config, s.file, '--reserve', refineState)));
  eq(rows(s.root, 'SELECT l.base_commit FROM launch l JOIN run r USING (run_id) WHERE r.key = ? ORDER BY l.n', REFINE_KEY).map((l) => `${l.base_commit}`).join('|'), `${main.head}|null`,
    'refine --reserve gives the HEAD of --repo, and null with no --repo');
  // Windows starts no script as git, so only another platform runs this case.
  if (process.platform !== 'win32') {
    const fakeBin = join(GIT_BASE, 'fake-bin');
    mkdirSync(fakeBin);
    writeFileSync(join(fakeBin, 'git'), '#!/bin/sh\necho not-a-commit-id\n', { mode: 0o755 });
    const out = withEnv({ ...GIT_VARS, PATH: fakeBin }, () => refineIn(s.config, fix, '--repo', main.repo, '--reserve', refineState).out);
    eq(`${printedOf(out).launchDir}|${rows(s.root, 'SELECT base_commit FROM launch WHERE launch_dir = ?', `${refineState}/launch-3`)[0]?.base_commit}`,
      `${refineState}/launch-3|null`, `a git that exits 0 and prints no commit id gives null${out.startsWith('error: ') ? ` (${out})` : ''}`);
  }
  eq(checkLines(s.root), '', 'the store passes check');
}

// The ledger pass cases: the fold step of args and refine loads the ledger files of each develop and refine run with a
// launch the import did not write.
const EM = String.fromCharCode(0x2014);
const LEAD = 'ledger ';
const UNFIT = 'a line that fits no form of a develop ledger line';
const declined = (id) => `tools/${id}.mjs:1 ${EM} gist ${id} ${EM} SKIPPED: why.`;
const sourceCount = (root) => rows(root, 'SELECT count(*) AS n FROM import_source')[0].n;
/** Each dismissal as `<gist id>:<kind>:<n of the launch that retired it, or ->`, in the order of dismissal_id. */
const declinesOf = (root) => rows(root, 'SELECT d.gist, d.kind, l.n FROM dismissal d LEFT JOIN launch l ON l.launch_id = d.retired_at_launch_id ORDER BY d.dismissal_id')
  .map((row) => `${row.gist.replace('gist ', '')}:${row.kind}:${row.n ?? '-'}`).join(',');

section('args runs the ledger pass: the first args --reserve of a new run loads nothing for it, a later args loads the parent of the launch_dir and notes each pass line on stderr with the args of the same command with no problem, two launches of one run, and a run in flight that another chain\'s args loads');
{
  const { root, config, file } = loadedRoot();
  const stateDir = `${root}/deep/${RUN_KEY}`;
  // The round pass reads each launch folder of the run, which lies outside the runs folder here, so each gives its line.
  const outside = (n) => `round ${stateDir}/launch-${n}: the folder lies outside the runs folder ${root}/runs, so the load read no file of it\n`;
  const gate = writeAt(root, `deep/${RUN_KEY}/gate/DISMISSED-a1.md`, `${declined('x')}\n# a heading\n`);
  writeAt(root, `runs/${RUN_KEY}/gate/DISMISSED-a1.md`, '# a heading\n');
  const first = argsIn(config, file, '--reserve', stateDir);
  eq(`${first.notes}|${sourceCount(root)}`, '|0', 'the first args --reserve of a new run loads nothing for it');
  const second = argsIn(config, file);
  eq(second.notes, `${LEAD}${gate}: line 2: ${UNFIT}\n${outside(1)}`, 'the next args loads the parent of the launch_dir and notes each pass line');
  eq(declinesOf(root), 'x:skipped:-', '...and loads the row of its record');
  writeAt(root, `deep/${RUN_KEY}/gate/DISMISSED-a1.md`, `${declined('x')}\n`);
  const clean = argsIn(config, file);
  eq(`${clean.notes}|${clean.out === second.out}`, `${outside(1)}|true`, 'args with a pass line prints the args of the same command with no problem');
  writeAt(root, `deep/${RUN_KEY}/gate/DISMISSED-a1.md`, `${declined('x')}\n# a heading\n`);
  const foldOnly = argsIn(config, file, '--fold-only');
  eq(`${foldOnly.out}|${foldOnly.notes}`, `|${LEAD}${gate}: line 2: ${UNFIT}\n${outside(1)}`, 'args --fold-only notes each pass line and prints nothing');
  writeAt(root, `deep/${RUN_KEY}/gate/DISMISSED-a1.md`, `${declined('x')}\n`);

  argsIn(config, file, '--reserve', stateDir);
  writeAt(root, `deep/${RUN_KEY}/gate/DISMISSED-a1.md`, `RETIRED launch 2: ${declined('x')}\n`);
  eq(`${argsIn(config, file).notes}|${declinesOf(root)}`, `${outside(1)}${outside(2)}|x:skipped:2`, 'the mark of the second launch of the run retires the row');

  const beta = writeAt(root, 'plans/beta.md', planText(['b1']));
  writeAt(root, `deep/${RUN_KEY}/gate/DISMISSED-a1.md`, `RETIRED launch 2: ${declined('x')}\n${declined('y')}\n`);
  const other = argsIn(config, beta, '--repo', REPO, '--reserve', `${root}/runs/run-q`);
  eq(`${other.notes}|${declinesOf(root)}`, `${outside(1)}${outside(2)}|x:skipped:2,y:skipped:-`, 'args of another chain loads the folder of the run in flight');
  eq(checkLines(root), '', 'the store passes check');
}

section('refine runs the ledger pass, which loads a refine state folder with a USER-RULED line and an answer section, and notes its lines on stderr');
{
  const { root, config, file } = loadedRoot();
  const stateDir = refineStateOf(root);
  refineIn(config, file, '--reserve', stateDir);
  writeAt(root, `runs/${REFINE_KEY}/DISMISSED-PLAN.md`, 'a1 - gist y - USER-RULED: the owner ruled\n');
  const needs = writeAt(root, `runs/${REFINE_KEY}/NEEDS-USER.md`, '## launch 1 r1 critic\n\nA question?\n\n## launch 1 r1 answer\n\nThe answer.\n');
  const refined = refineIn(config, file);
  eq(`${refined.notes}|${declinesOf(root)}`, '|y:user-ruled:-', 'refine loads the USER-RULED line');
  eq(rows(root, 'SELECT state FROM question').map((row) => row.state).join(), 'answered', '...and the question its answer section answers');
  writeAt(root, `runs/${REFINE_KEY}/DISMISSED-PLAN.md`, 'a1 - gist y - USER-RULED: the owner ruled\na bad line\n');
  eq(refineIn(config, file).notes, `${LEAD}${stateDir}/DISMISSED-PLAN.md: line 2: a line that fits no form of a refine ledger line\n`, 'refine notes each pass line on stderr');
  ok(existsSync(needs), '...and leaves the files in place');
  writeAt(root, `runs/${REFINE_KEY}/DISMISSED-PLAN.md`, 'a1 - gist y - USER-RULED: the owner ruled\nanother bad line\n');
  const reserved = refineIn(config, file, '--reserve', stateDir);
  eq(`${reserved.notes}|${printedOf(reserved.out).launchDir}`, `${LEAD}${stateDir}/DISMISSED-PLAN.md: line 2: a line that fits no form of a refine ledger line\n|${stateDir}/launch-2`,
    'refine --reserve notes each pass line before it reserves the next launch');
  eq(checkLines(root), '', 'the store passes check');
}

section('set, load, write and move run no ledger pass, and no agent tool runs the fold step');
{
  const { root, config, file } = loadedRoot();
  argsIn(config, file, '--reserve', stateDirOf(root));
  writeAt(root, `runs/${RUN_KEY}/gate/DISMISSED-a1.md`, '# a heading\n');
  const backlog = writeAt(root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  const target = writeAt(root, 'backlog/app/c.md', `${head()}${fixBlock('c1')}`);
  const results = [
    edit('set', file, 'a1', 'status=done'), edit('set', file, 'a1', 'model=opus'), edit('load', file), edit('move', backlog, 'b1-one', target, 'c1'),
  ];
  rmSync(file);
  results.push(edit('write', file));
  ok(results.every((out) => !out.startsWith('error: ')), `each command passes (${results.join(' | ')})`);
  eq(sourceCount(root), 0, '...and loads no ledger file');
  const agentTools = ['plan-block.mjs', 'plan-pull.mjs', 'plan-entry.mjs', 'risk-check.mjs', 'plan-save.mjs'];
  const folding = agentTools.filter((name) => /\bfoldRoot\b/.test(readFileSync(join(REPO_ROOT, 'tools', name), 'utf8')));
  eq(folding.join(), '', 'no agent tool names foldRoot');
  ok(edit('bogus').replace(/\s+/g, ' ').includes('That fold step also loads the ledger files of each develop and refine run with a launch the import did not write, with its lines on stderr.'),
    'the usage of plan-edit.mjs names the ledger pass and its lines on stderr');
  eq(argsIn(config, file).notes, `${LEAD}${stateDirOf(root)}/gate/DISMISSED-a1.md: line 1: ${UNFIT}\n`, 'the next args loads the file');
  eq(checkLines(root), '', 'set, load, write, move and args leave a store that passes check');
}

section('a busy store at a load fails args with the busy message after the pass lines before it, and the CLI exits 1');
{
  const s = hostRoot();
  const fix = writeAt(s.root, 'plans/fix.md', `${head()}${fixBlock('f1')}`);
  writeRun(s.config, 'wf_a', { record: runRecord(s, { runId: 'run-a', end: END_AT }) });
  writeRun(s.config, 'wf_b', { record: runRecord(s, { runId: 'run-b', end: END_AT }) });
  const fileA = writeAt(s.root, 'runs/run-a/gate/DISMISSED-x.md', '# a heading\n');
  writeAt(s.root, 'runs/run-b/gate/DISMISSED-x.md', '# a heading\n');
  const busyAtB = (db, args) => {
    if (args.folder.endsWith('/run-b')) throw new STORE.db.StoreError(STORE.db.STORE_ERRORS.busy, 'The state store was busy, from a stand-in.');
    return importer.loadLedgerFolder(db, args);
  };
  const busyStore = { ...STORE, fold: { ...STORE.fold, foldRoot: (root, options) => STORE.fold.foldRoot(root, { ...options, loadFolder: busyAtB }) } };
  const { out, notes } = argsWith(busyStore, s.config, fix);
  eq(`${out}|${notes}`, `error: The state store was busy, from a stand-in.|${LEAD}${fileA}: line 1: ${UNFIT}\n`, 'args fails with the busy error after the pass line of the load before it');

  // A host config folder with no run keeps ingest from writing, and no run is left to fold, so the held write lock first stops a load.
  const lock = new DatabaseSync(join(s.root, 'aipg-store.db'));
  lock.exec('BEGIN IMMEDIATE');
  let r = null;
  try {
    r = spawnSync(process.execPath, [CLI, 'args', fix], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: tempFolder() } });
  } finally { lock.exec('ROLLBACK'); lock.close(); }
  ok(r.status === 1 && r.stderr.includes('The state store was busy'), `the CLI exits 1 for a busy store at a load (${r.status}: ${r.stderr.trim()})`);
  eq(checkLines(s.root), '', 'the store passes check');
}

section('a root in file mode: args --reserve in a process that cannot load node:sqlite exits 0 and loads no ledger file');
{
  const s = storeRoot({ project: [REPO], marker: false });
  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1']));
  const stateDir = stateDirOf(s.root);
  writeAt(s.root, `runs/${RUN_KEY}/gate/DISMISSED-a1.md`, '# a heading\n');
  writeRun(s.config, 'wf_a', { record: runRecord(s, { runId: RUN_KEY, end: END_AT }) });
  const r = spawnSync(process.execPath, ['--import', noSqliteHooks(tempFolder()), CLI, 'args', file, '--reserve', stateDir],
    { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: s.config } });
  eq(`${r.status}|${printedOf(r.stdout).launchDir}|${r.stderr.includes(LEAD)}`, `0|${stateDir}/launch-1|false`, `args exits 0 and reserves the launch (${r.stderr.trim()})`);
  eq(`${sourceCount(s.root)}|${rows(s.root, 'SELECT count(*) AS n FROM run')[0].n}`, '0|0', '...and the store holds no row of the run and no ledger file');
  eq(checkLines(s.root), '', '...and args in file mode leaves a store that passes check');
}

}

removeTempFolders();
