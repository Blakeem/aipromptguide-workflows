// tools/plan-save.mjs: the save step of the refine editor. A plan read from its file takes the checks of
// plan-block.mjs --list and nothing is written. A store plan's edits become a refined revision of the reserved refine
// launch that reads it, and every refusal leaves the store's tables as they were. Each root lies under os.tmpdir().
import { spawnSync } from 'node:child_process';
import fs, { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path, { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { foldsCase } from '../tools/trash.mjs';
import {
  REPO as FIXTURE_REPO, T, block, fixBlock, head, noSqliteHooks, planText, raw, removeTempFolders, rows, storeRoot, tempFolder, writeAt,
} from './store-fixtures.mjs';

// Imported at run time, so a tree without the tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const save = await load('tools/plan-save.mjs');
const planEdit = await load('tools/plan-edit.mjs');
const grammar = await load('tools/plan-block.mjs');
const admin = await load('tools/store-admin.mjs');
const mode = await load('tools/store-mode.mjs');

const CLI = join(REPO_ROOT, 'tools/plan-save.mjs');
const BLOCK_CLI = join(REPO_ROOT, 'tools/plan-block.mjs');
const NOW = T + 50_000;
const STORE = mode.loadError ? null : { ...(await mode.storeModules()), now: NOW };
// load resolves --repo from the working folder, so the repo key is a path that is absolute on this platform.
const REPO = resolve(FIXTURE_REPO).replace(/\\/g, '/');
const REFINE_KEY = 'run-r-refine';
const EDITED = 'Body of a1, edited.';
const NO_GATE = '## Plan: a1 - A\nmode: feature\n\nBody.\n';
const slashed = (text) => text.replace(/\\/g, '/');

eq(typeof save.main, 'function', 'tools/plan-save.mjs exports main');

/** The exit code, stdout and stderr of the CLI for `argv`, with `nodeArgs` before the script. */
function cli(argv, nodeArgs = []) {
  const r = spawnSync(process.execPath, [...nodeArgs, CLI, ...argv], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** The stderr of `plan-block.mjs <file> --list` without its prefix. */
const listMessage = (file) => spawnSync(process.execPath, [BLOCK_CLI, file, '--list'], { encoding: 'utf8' }).stderr.replace(/^plan-block: /, '');

/** What plan-edit.mjs run returns for `argv` with the store modules `store` under the host config folder `config`, or `error: <message>`. */
function editWith(store, config, ...argv) {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    return planEdit.run(argv, () => {}, undefined, process.env, store);
  } catch (err) {
    return `error: ${err.message}`;
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}
const editIn = (config, ...argv) => editWith(STORE, config, ...argv);

/** The launchDir that `refine --reserve` or `args --reserve` printed, or its output when it printed none. */
const launchDirOf = (out) => { try { return JSON.parse(out).launchDir; } catch { return out; } };

/** What run of plan-save.mjs returns for `argv`, or `threw: <message>`. */
const runSave = (argv, store) => { try { return save.run(argv, () => {}, store); } catch (err) { return `threw: ${err.message}`; } };

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
const allRows = (root) => raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
  .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => JSON.stringify(r)).sort().join(' | ')}`).join('\n'));

const checkLines = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};
const revisions = (root) => rows(root, 'SELECT rev, kind FROM plan_revision ORDER BY plan_id, rev').map((r) => `${r.rev}:${r.kind}`).join(',');
/** The rows of the read view api_v1_launch_plan as `<launch n>:<plan name>:<read rev>:<written rev>`. */
const viewReads = (root) => rows(root, 'SELECT launch_n, plan_name, read_rev, written_rev FROM api_v1_launch_plan ORDER BY launch_id, plan_id')
  .map((r) => `${r.launch_n}:${r.plan_name}:${r.read_rev}:${r.written_rev}`).join(',');
/** The rev of the revision launch_plan.written_revision_id names, read from the table, or null. */
const writtenRev = (root) => rows(root, `SELECT r.rev FROM launch_plan lp LEFT JOIN plan_revision r ON r.plan_revision_id = lp.written_revision_id
  AND r.plan_id = lp.plan_id`)[0]?.rev ?? null;

/**
 * A root in store mode whose plans/alpha.md a load made a store plan of REPO, which a reserved refine launch reads,
 * as { root, config, file, text, stateDir, launchDir }.
 */
function savedRoot(text = planText(['a1', 'a2'])) {
  const s = storeRoot({ project: [REPO] });
  const file = writeAt(s.root, 'plans/alpha.md', text);
  const stateDir = `${s.root}/runs/${REFINE_KEY}`;
  editIn(s.config, 'load', file, '--repo', REPO);
  return { ...s, file, text, stateDir, launchDir: launchDirOf(editIn(s.config, 'refine', file, '--reserve', stateDir)) };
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

if (!save.loadError && STORE !== null) {

section('a plan under no state root in store mode prints saved: file, with and without --launch, and writes nothing');
{
  const dir = tempFolder();
  const file = join(dir, 'plan.md');
  writeFileSync(file, planText(['a1']));
  const before = readFileSync(file);
  const plain = cli([file]);
  eq(`${plain.code}|${plain.stdout}|${plain.stderr}`, `${save.EXIT.saved}|saved: file\n|`, 'without --launch it exits 0 with saved: file');
  const launched = cli([file, '--launch', join(dir, 'runs', REFINE_KEY, 'launch-1')]);
  eq(`${launched.code}|${launched.stdout}`, '0|saved: file\n', '...and with --launch too');
  ok(readFileSync(file).equals(before), '...and the file keeps its bytes');
  writeFileSync(file, NO_GATE);
  const broken = readFileSync(file);
  const failed = cli([file]);
  eq(`${failed.code}|${failed.stdout}|${failed.stderr}`, `${save.EXIT.unparsed}||plan-save: ${listMessage(file)}`,
    `a plan that fails the checks of --list exits 1 with their message on stderr (${failed.stderr.trim()})`);
  ok(readFileSync(file).equals(broken), '...and the file keeps its bytes');
  const missing = cli([join(dir, 'gone.md')]);
  ok(missing.code === save.EXIT.refused && missing.stderr.startsWith('plan-save: no such plan file: '), `a missing plan exits 2 (${missing.stderr.trim()})`);
}

section('in a child process that fails every import of node:sqlite, a plan in file mode prints saved: file');
{
  const dir = tempFolder();
  const file = join(dir, 'plan.md');
  writeFileSync(file, planText(['a1']));
  const r = cli([file], ['--import', noSqliteHooks(dir)]);
  eq(`${r.code}|${r.stdout}`, '0|saved: file\n', `it loads no store module (${r.stderr.trim()})`);
}

section('each usage fault exits 2 with the usage and writes nothing');
{
  const s = savedRoot();
  const tables = allRows(s.root);
  const cases = [
    ['no argument', []],
    ['--launch with no value', [s.file, '--launch']],
    ['--launch=<dir> in one argument', [s.file, `--launch=${s.launchDir}`]],
    ['a flag where the value of --launch is due', [s.file, '--launch', '--other']],
    ['an unknown flag', [s.file, '--rev', '1']],
    ['a second plan path', [s.file, s.file, '--launch', s.launchDir]],
    ['a second --launch', [s.file, '--launch', s.launchDir, '--launch', s.launchDir]],
    ['an empty plan path', ['', '--launch', s.launchDir]],
  ];
  for (const [label, argv] of cases) {
    const r = cli(argv);
    ok(r.code === save.EXIT.refused && r.stdout === '' && r.stderr.startsWith('plan-save: usage:'), `${label}: exit 2 with the usage (${r.code}: ${r.stderr.slice(0, 40)})`);
  }
  ok(allRows(s.root) === tables, '...and the store\'s tables stay');
  eq(readFileSync(s.file, 'utf8'), s.text, '...and so does the working file');
}

section('a plan path that rootOf cannot place fails as plan-block.mjs fails for it');
{
  const dir = slashed(tempFolder());
  const blocked = `${dir}/blocked`;
  fs.mkdirSync(blocked);
  writeFileSync(`${blocked}/plan.md`, planText(['a1']));
  const realpath = fs.realpathSync;
  const refusing = (real) => (p, ...rest) => {
    if (slashed(path.resolve(p)).startsWith(blocked)) throw Object.assign(new Error(`EPERM: realpath '${p}'`), { code: 'EPERM' });
    return real(p, ...rest);
  };
  let outcomes = null;
  // syncBuiltinESMExports carries the stub into store-mode.mjs's named import of realpathSync.
  fs.realpathSync = Object.assign(refusing(realpath), { native: refusing(realpath.native) });
  syncBuiltinESMExports();
  try {
    outcomes = [`${blocked}/plan.md`, `${blocked}/gone.md`].map((p) => [runSave([p]), (() => {
      try { return grammar.run([p, '--list']); } catch (err) { return `threw: ${err.message}`; }
    })()]);
  } finally {
    fs.realpathSync = realpath;
    syncBuiltinESMExports();
  }
  ok(outcomes[0][0].startsWith(`threw: cannot tell whether ${blocked}/plan.md lies under a state root in store mode`) && outcomes[0][0] === outcomes[0][1],
    `a file that reads fails with the cause of rootOf, as plan-block.mjs fails (${outcomes[0][0]})`);
  ok(outcomes[1][0].startsWith('threw: no such plan file: ') && outcomes[1][0] === outcomes[1][1], `a missing file fails as its read fails (${outcomes[1][0]})`);
}

section('a store plan: an edit is a refined revision the launch wrote, a save with no edit writes no row, and the next edit moves the launch');
{
  const s = savedRoot();
  eq(viewReads(s.root), '1:plans/alpha:1:null', 'the refine launch reads revision 1 and has written none');
  const eventFloor = rows(s.root, 'SELECT max(status_event_id) AS m FROM status_event')[0].m;
  writeAt(s.root, 'plans/alpha.md', s.text.replace('Body of a1.', EDITED));
  const first = cli([s.file, '--launch', s.launchDir]);
  eq(`${first.code}|${first.stdout}|${first.stderr}`, '0|saved: rev 2\n|', 'an edit prints saved: rev 2');
  eq(revisions(s.root), '1:draft,2:refined', '...the store holds a refined revision 2');
  eq(`${writtenRev(s.root)}|${viewReads(s.root)}`, '2|1:plans/alpha:1:2', '...which written_revision_id names and api_v1_launch_plan shows');
  ok((await grammar.main([s.file, '--rev', '2', '--all']).catch((err) => err.message)).includes(EDITED), '...and plan-block.mjs --rev 2 prints the edit');
  eq(checkLines(s.root), '', 'the store passes check');
  const tables = allRows(s.root);
  const again = cli([s.file, '--launch', s.launchDir]);
  eq(`${again.code}|${again.stdout}`, '0|unchanged: rev 2\n', 'a save with no edit prints unchanged: rev 2');
  ok(allRows(s.root) === tables, '...and writes no row');
  eq(checkLines(s.root), '', 'the store passes check');
  writeAt(s.root, 'plans/alpha.md', `${s.text.replace('Body of a1.', EDITED).replace('Body of a2.', 'Body of a2, edited.')}${block('a3')}`);
  const second = cli([s.file, '--launch', s.launchDir.replace(/\//g, path.sep)]);
  eq(`${second.code}|${second.stdout}`, '0|saved: rev 3\n', 'a second edit prints saved: rev 3, with the launch folder in the platform\'s separators');
  eq(`${revisions(s.root)}|${viewReads(s.root)}`, '1:draft,2:refined,3:refined|1:plans/alpha:1:3', '...and moves written_revision_id to it');
  const actors = rows(s.root, `SELECT 'rev ' || rev || ' ' || loaded_by AS a FROM plan_revision WHERE rev > 1
    UNION ALL SELECT subject_table || ' ' || field || ' ' || actor FROM status_event WHERE status_event_id > ${eventFloor} ORDER BY 1`).map((r) => r.a).join(',');
  eq(actors, 'block status agent,rev 2 agent,rev 3 agent', '...and records the agent as the actor of each revision and of the status of the added block');
  eq(checkLines(s.root), '', 'the store passes check');
  if (foldsCase(process.platform)) {
    writeAt(s.root, 'plans/alpha.md', s.text.replace('Body of a1.', 'Body of a1, edited again.'));
    const folded = cli([s.file, '--launch', `${s.root}/runs/${REFINE_KEY.toUpperCase()}/launch-1`]);
    eq(`${folded.code}|${folded.stdout}`, '0|saved: rev 4\n', `a run folder typed in another letter case names the same run where the platform folds case (${folded.stderr.trim()})`);
  }
}

section('a store plan\'s save writes the store statuses back into the working file');
{
  const s = savedRoot();
  const noWriteBack = { ...STORE, plan: { ...STORE.plan, writeBackIn: () => STORE.plan.WRITE_BACK.same } };
  editWith(noWriteBack, s.config, 'set', s.file, 'a1', 'status=done');
  writeAt(s.root, 'plans/alpha.md', s.text.replace('Body of a1.', EDITED));
  const r = cli([s.file, '--launch', s.launchDir]);
  eq(`${r.code}|${r.stdout}`, '0|saved: rev 2\n', `a file whose status line the store changed saves (${r.stderr.trim()})`);
  eq(readFileSync(s.file, 'utf8'), s.text.replace(block('a1'), block('a1', 'done')).replace('Body of a1.', EDITED), '...and the file then holds the store status');
  eq(checkLines(s.root), '', 'the store passes check');
}

section('a store plan whose file holds no new plan text prints unchanged, and a write-back that keeps the old status lines notes it at exit 0');
{
  const s = savedRoot();
  writeAt(s.root, 'plans/alpha.md', s.text.replace(/\n/g, '\r\n'));
  const crlf = cli([s.file, '--launch', s.launchDir]);
  eq(`${crlf.code}|${crlf.stdout}|${revisions(s.root)}|${writtenRev(s.root)}`, '0|unchanged: rev 1\n|1:draft|null', 'new line ends alone print unchanged: rev 1 and write no revision');
  eq(checkLines(s.root), '', 'the store passes check');
  writeAt(s.root, 'plans/alpha.md', s.text.replace('Body of a1.', EDITED));
  const notes = [];
  const keeping = { ...STORE, plan: { ...STORE.plan, writeBackIn: () => STORE.plan.WRITE_BACK.changed } };
  const out = (() => { try { return save.run([s.file, '--launch', s.launchDir], (line) => notes.push(line), keeping); } catch (err) { return `threw: ${err.message}`; } })();
  eq(`${out}|${notes.join('')}`, `saved: rev 2\n|the plan file ${s.file} keeps its old status lines, since its text is not the text the store last read or wrote\n`,
    'run returns the save line and notes the kept status lines');
  eq(rows(s.root, 'SELECT created_at FROM plan_revision WHERE rev = 2')[0]?.created_at, NOW, '...and dates the revision by the now of the store modules');
}

section('a store plan: a file fault the editor can fix exits 1, each other refusal exits 2, and the store\'s tables stay');
{
  const refusals = [
    ['an edit that fails the checks of --list', save.EXIT.unparsed, (s) => { writeAt(s.root, 'plans/alpha.md', `${head()}${NO_GATE}`); return [s.file, '--launch', s.launchDir]; },
      (stderr, s) => stderr.startsWith(`plan-save: no gate for: a1 (mode feature) in ${s.file} `)],
    ['an edit that is no UTF-8 text', save.EXIT.unparsed, (s) => {
      writeAt(s.root, 'plans/alpha.md', Buffer.concat([Buffer.from(s.text.replace('Body of a1.', EDITED)), Buffer.from([0xff])]));
      return [s.file, '--launch', s.launchDir];
    }, (stderr, s) => stderr.startsWith(`plan-save: the plan file ${s.file} is no UTF-8 text`)],
    ['an edit that adds a fix block', save.EXIT.unparsed, (s) => { writeAt(s.root, 'plans/alpha.md', `${s.text}${fixBlock('f1')}`); return [s.file, '--launch', s.launchDir]; },
      (stderr, s) => stderr.startsWith(`plan-save: the plan file ${s.file} holds the fix block f1`)],
    ['a changed status line', save.EXIT.refused, (s) => { writeAt(s.root, 'plans/alpha.md', s.text.replace(block('a1'), block('a1', 'done'))); return [s.file, '--launch', s.launchDir]; },
      (stderr) => stderr.includes('the status lines of') && stderr.includes('disagree with the store') && stderr.includes('status=<file status>, which the operator runs')],
    ['an open hold', save.EXIT.refused, (s) => { holdOn(s.root, s.file); return [s.file, '--launch', s.launchDir]; },
      (stderr) => stderr.includes('so plan-save leaves the plan as it is') && stderr.includes('For wf_held')
        && stderr.trimEnd().endsWith('. The operator runs these commands, so hand this message on')],
    ['a deleted working file', save.EXIT.refused, (s) => { rmSync(s.file); return [s.file, '--launch', s.launchDir]; },
      (stderr, s) => stderr.includes(`the store plan ${s.file} has no working file`) && stderr.includes('The operator writes it from the store')],
    ['no --launch', save.EXIT.refused, (s) => [s.file], (stderr) => stderr.includes('so a save needs --launch <launchDir>')],
    ['a launch folder with no launch row', save.EXIT.refused, (s) => [s.file, '--launch', `${s.stateDir}/launch-9`],
      (stderr, s) => stderr.includes(`the store holds no launch of the folder ${path.resolve(`${s.stateDir}/launch-9`)}`)],
    ['a folder that is no launch folder', save.EXIT.refused, (s) => [s.file, '--launch', s.stateDir], (stderr) => stderr.includes('the store holds no launch of the folder')],
    ['a launch number past int64', save.EXIT.refused, (s) => [s.file, '--launch', `${s.stateDir}/launch-99999999999999999999`],
      (stderr) => stderr.includes('the store holds no launch of the folder')],
    ['an unreserved launch of refine-cycle', save.EXIT.refused, (s) => {
      raw(s.root, (db) => {
        const launchId = db.prepare(`INSERT INTO launch(run_id, n, engine, reserve_case, created_at) SELECT run_id, 2, 'refine-cycle', 'unreserved', ? FROM run
          WHERE key = ? RETURNING launch_id`).get(T, REFINE_KEY).launch_id;
        db.prepare('INSERT INTO launch_plan(launch_id, plan_id, read_revision_id) SELECT ?, plan_id, plan_revision_id FROM plan_revision WHERE rev = 1').run(launchId);
      });
      return [s.file, '--launch', `${s.stateDir}/launch-2`];
    }, (stderr) => stderr.includes('has the engine refine-cycle and the reserve case unreserved, and a save writes')],
    ['a damaged marker', save.EXIT.refused, (s) => { writeFileSync(join(s.root, mode.MODE_FILE), 'damaged\n'); return [s.file, '--launch', s.launchDir]; },
      (stderr) => stderr.includes('which is no hex SHA-256')],
    ['a launch of a develop reserve', save.EXIT.refused, (s) => [s.file, '--launch', launchDirOf(editIn(s.config, 'args', s.file, '--reserve', `${s.root}/runs/run-d`))],
      (stderr) => stderr.includes('has the engine develop-cycle and the reserve case reserved, and a save writes a revision of a reserved launch of refine-cycle')],
    ['a launch that read another plan', save.EXIT.refused, (s) => {
      const beta = writeAt(s.root, 'plans/beta.md', planText(['b1']));
      return [s.file, '--launch', launchDirOf(editIn(s.config, 'refine', beta, '--repo', REPO, '--reserve', `${s.root}/runs/run-b-refine`))];
    }, (stderr, s) => stderr.includes(`reads no revision of the store plan ${s.file}`)],
  ];
  for (const [label, code, setUp, matches] of refusals) {
    const s = savedRoot();
    const argv = setUp(s);
    const tables = allRows(s.root);
    const r = cli(argv);
    ok(r.code === code && r.stdout === '' && matches(r.stderr, s), `${label}: exit ${code} with its message (${r.code}: ${r.stderr.trim()})`);
    ok(allRows(s.root) === tables, `${label}: the store's tables stay`);
  }
}

section('a plan under a store root that is no store plan prints saved: file and writes no row');
{
  const s = savedRoot();
  const tables = allRows(s.root);
  const fix = writeAt(s.root, 'plans/fix.md', `${head()}${fixBlock('f1')}`);
  const r = cli([fix]);
  eq(`${r.code}|${r.stdout}`, '0|saved: file\n', `a file plan with a fix block prints saved: file (${r.stderr.trim()})`);
  const drafted = writeAt(s.root, 'drafts/x.md', `${head()}${NO_GATE}`);
  const failed = cli([drafted, '--launch', s.launchDir]);
  eq(`${failed.code}|${failed.stderr}`, `1|plan-save: ${listMessage(drafted)}`, 'a file plan that fails the checks of --list exits 1 with their message');
  ok(allRows(s.root) === tables, '...and neither writes a row');
}

section('run under a store root needs the store modules, and the plan and the launch folder must share one root');
{
  const s = savedRoot();
  ok(runSave([s.file, '--launch', s.launchDir]).startsWith(`threw: ${s.file} lies under the state root ${s.root}`) && runSave([s.file]).includes('Call main(argv)'),
    'run with no store modules names main');
  const free = join(tempFolder(), 'plan.md');
  writeFileSync(free, planText(['a1']));
  const wayOn = 'Pass the launchDir that plan-edit.mjs refine --reserve printed for this plan';
  const cases = [
    ['a plan under no root with a launch folder under one', free, s.launchDir, 'no state root in store mode', `the state root ${s.root}`],
    ['a plan under a root with a launch folder under none', s.file, join(tempFolder(), REFINE_KEY, 'launch-1'), `the state root ${s.root}`, 'no state root in store mode'],
  ];
  const other = savedRoot();
  cases.push(['a plan and a launch folder under two roots', s.file, other.launchDir, `the state root ${s.root}`, `the state root ${other.root}`]);
  for (const [label, plan, launchDir, planRoot, launchRoot] of cases) {
    const tables = allRows(s.root);
    const r = cli([plan, '--launch', launchDir]);
    ok(r.code === save.EXIT.refused && r.stdout === '' && r.stderr.startsWith(`plan-save: the plan ${plan} lies under ${planRoot} and the --launch folder ${resolve(launchDir)} under ${launchRoot}. ${wayOn}`),
      `${label} exits 2 and names both roots and the way on (${r.code}: ${r.stderr.trim()})`);
    ok(allRows(s.root) === tables, `${label}: the store's tables stay`);
  }
}

}

removeTempFolders();
