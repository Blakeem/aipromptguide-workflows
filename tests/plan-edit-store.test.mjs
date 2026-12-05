// tools/plan-edit.mjs under a state root in store mode: load, write and set of a store plan and of a plan file the
// store does not hold yet, the refusal of args, move as in file mode, and the faults of the root's marker. Each root
// lies under os.tmpdir().
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { OTHER as FIXTURE_OTHER, REPO as FIXTURE_REPO, T, block, fixBlock, head, planText, raw, removeTempFolders, rows, storeRoot, tempFolder, writeAt } from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const planEdit = await load('tools/plan-edit.mjs');
const grammar = await load('tools/plan-block.mjs');
const admin = await load('tools/store-admin.mjs');
const mode = await load('tools/store-mode.mjs');
const settings = await load('tools/project-settings.mjs');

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

section('args under the root is refused, and move between backlog files works as today under the root and across it');
{
  const s = hostRoot();
  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1']));
  const backlog = writeAt(s.root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  const other = writeAt(s.root, 'backlog/app/c.md', `${head()}${fixBlock('c1')}`);
  const outsideDir = tempFolder();
  const outside = join(outsideDir, 'd.md');
  writeFileSync(outside, `${head()}${fixBlock('d1')}`);
  for (const [label, argv] of [['a plan', ['args', file]], ['a --backlog folder', ['args', '--backlog', `${s.root}/backlog/app`]]]) {
    const out = edit(...argv);
    ok(out.startsWith('error: ') && out.endsWith('args does not serve a root in store mode in this version'), `args with ${label} under the root is refused (${out})`);
  }
  const mixed = edit('args', file, outside);
  ok(mixed.startsWith('error: the plan files lie under a state root and under none'), `args with a plan under the root and one under none is refused (${mixed})`);
  eq(edit('move', backlog, 'b1-one', other, 'c1'), `moved b1-one to c1 in ${other}\n`, 'move between two backlog files under the root');
  ok(readFileSync(other, 'utf8').includes('### [b1-one]') && !readFileSync(backlog, 'utf8').includes('### [b1-one]'), '...moves the entry');
  eq(edit('move', other, 'b1-one', outside, 'd1'), `moved b1-one to d1 in ${outside}\n`, 'move from a file under the root to one under no root');
  ok(readFileSync(outside, 'utf8').includes('### [b1-one]'), '...moves the entry');
}

section('a marker of another schema refuses load, write and set before the store opens');
{
  const { root, file } = loadedRoot();
  const before = readFileSync(file, 'utf8');
  writeFileSync(join(root, mode.MODE_FILE), `${'a'.repeat(64)}\n`);
  renameSync(join(root, 'aipg-store.db'), join(root, 'away.db'));
  for (const argv of [['load', file], ['write', file], ['set', file, 'a1', 'status=done'], ['set', file, 'a1', 'model=opus']]) {
    const out = edit(...argv);
    ok(out.startsWith('error: ') && out.includes('holds the marker of schema'), `${argv[0]} ${argv.at(-1)} is refused by the marker (${out})`);
  }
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
}

}

removeTempFolders();
