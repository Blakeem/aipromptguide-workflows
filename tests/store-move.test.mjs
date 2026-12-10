// tools/store-admin.mjs move: its arguments, each row of the table of root states, the move of a root with no gap, the
// gap check and --with-gaps, the run guard over each kind of folder and --idle, the cleanup of a check problem, a
// refusal and a failure before and after the commit of adopt, a busy store, and the removals after the marker. Every
// root and host config folder lies under os.tmpdir(), and every trash call goes to the Linux backend with an
// XDG_DATA_HOME in such a folder, so a test sees a move to the trash that move must not make.
import { spawnSync } from 'node:child_process';
import { existsSync, lutimesSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { END, REPO, planText, record, removeTempFolders, rows, tempFolder, writeAt, writeRun } from './store-fixtures.mjs';

const CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
// Imported at run time, so a tree without a tool fails the assertions of this file and not its load.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const admin = await load('tools/store-admin.mjs');
const storeDb = await load('tools/store-db.mjs');
const mode = await load('tools/store-mode.mjs');
const importer = await load('tools/store-import.mjs');

const STORE = 'aipg-store.db';
const PREVIEW = 'aipg-store.preview.db';
const REPORT = 'aipg-store.report.txt';
const PROPOSED = 'import-map.proposed.json';
const OFFER = 'aipg-store.offer';
const HOUR = 60 * 60 * 1000;
const xdgHome = join(tempFolder(), 'xdg');
mkdirSync(xdgHome);
const TRASH_ENV = { AIPG_TRASH_BACKEND: 'xdg', XDG_DATA_HOME: xdgHome };
Object.assign(process.env, TRASH_ENV);
const trashedNames = () => (existsSync(join(xdgHome, 'Trash', 'files')) ? readdirSync(join(xdgHome, 'Trash', 'files')) : []);

const slashed = (text) => text.replace(/\\/g, '/');
const filesOf = (root) => readdirSync(root).sort().join(',');
// The store, its side files, the preview store and the report file.
const storeFilesOf = (root) => readdirSync(root).filter((name) => name.startsWith('aipg-store.') && name !== OFFER).sort();
const backupsOf = (root) => (existsSync(join(root, 'store-backups')) ? readdirSync(join(root, 'store-backups')) : []);
const linesOf = (text) => text.split('\n').filter((line) => line !== '');
const json = (value) => JSON.stringify(value);
// The folders a refusal of the run guard names, each as runs/...
const namedFolders = (text) => text.match(/runs\/[^,\s(]+/g) ?? [];

function cli(args, env = {}) {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...TRASH_ENV, ...env } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

// The CLI's main with a schema of the test in the place of the repo's own.
const RUNNER = join(tempFolder(), 'run-with-schema.mjs');
writeFileSync(RUNNER, `import { readFileSync } from 'node:fs';
const admin = await import(process.argv[2]);
process.exitCode = admin.main(process.argv.slice(4), { schema: JSON.parse(readFileSync(process.argv[3], 'utf8')) });
`);

/** A schema file whose source is the repo's schema with `extra` after it, for the runner. */
function schemaWith(extra) {
  const source = join(tempFolder(), 'schema.sql');
  const file = join(tempFolder(), 'schema.json');
  writeFileSync(source, `${readFileSync(join(REPO_ROOT, 'tools/store-schema.sql'), 'utf8')}\n${extra}\n`);
  writeFileSync(file, JSON.stringify({ path: source, version: storeDb.STORE_SCHEMA?.version, migrations: [] }));
  return file;
}

function cliWith(schemaFile, args) {
  const run = spawnSync(process.execPath, [RUNNER, pathToFileURL(CLI).href, schemaFile, ...args], { encoding: 'utf8', env: { ...process.env, ...TRASH_ENV } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** A root on its real path with a projects.json and an empty host config folder, as { root, config }. */
function bareRoot() {
  const root = slashed(realpathSync.native(tempFolder()));
  const config = join(tempFolder(), 'config');
  mkdirSync(config);
  writeFileSync(join(root, 'projects.json'), JSON.stringify({ [REPO]: {} }));
  return { root, config };
}

/** A root whose one plan file the completed record of run-p names, with no folder under runs/. */
function namedRoot() {
  const s = bareRoot();
  const named = record(s, { runId: 'run-p' });
  writeAt(s.root, 'plans/run-p/plan.md', planText(['p1']));
  writeRun(s.config, 'wf_p', { record: { ...named, args: { ...named.args, planPath: `${s.root}/plans/run-p/plan.md` } } });
  return s;
}

/**
 * namedRoot with the records of `records`, each [wfId, record options, args to merge or a function of the root that
 * gives them], a file in each folder of
 * `folders` and each folder of `empty`, and a map whose runs texts tie each name of `mapRuns` to REPO, so no folder
 * is a gap that stays.
 */
function guardRoot({ records = [], folders = [], empty = [], mapRuns = [] } = {}) {
  const s = namedRoot();
  for (const [wfId, options, args = {}] of records) {
    const made = record(s, options);
    writeRun(s.config, wfId, { record: { ...made, args: { ...made.args, ...(typeof args === 'function' ? args(s) : args) } } });
  }
  for (const rel of folders) writeAt(s.root, `${rel}/x.md`, 'x\n');
  for (const rel of empty) mkdirSync(join(s.root, rel), { recursive: true });
  if (mapRuns.length > 0) writeFileSync(join(s.root, 'import-map.json'), JSON.stringify({ runs: Object.fromEntries(mapRuns.map((name) => [name, REPO])) }));
  return s;
}

/** Sets the time of `folder`, of each entry below it, and of the folder itself last, to `ms`. */
function ageTree(folder, ms) {
  for (const dirent of readdirSync(folder, { withFileTypes: true })) {
    const child = join(folder, dirent.name);
    if (dirent.isDirectory()) ageTree(child, ms);
    else utimesSync(child, new Date(ms), new Date(ms));
  }
  utimesSync(folder, new Date(ms), new Date(ms));
}

const move = (s, flags = []) => cli(['move', '--root', s.root, '--config-dir', s.config, ...flags]);

/** Asserts that a move of `s` refuses by its run guard naming `folders`, removes its store, and that --idle moves the root. */
function guardRefuses(s, label, folders, flags = []) {
  const run = move(s, flags);
  eq(run.code, 1, `${label}: move exits 1 (${run.stderr.trim()})`);
  ok(/that have no workflow run or whose newest workflow run has not completed, so a run may be writing them/.test(run.stderr) && /pass --idle when no run of the root is in flight and none will be resumed/.test(run.stderr),
    '...with the refusal of the run guard');
  eq(namedFolders(run.stderr).join(','), folders.join(','), '...that names each folder a run may be writing, by its path below the root');
  eq(storeFilesOf(s.root).join(','), REPORT, '...and leaves the report file and no store or side file of it');
  ok(!mode.readMarker(s.root), '...and no marker');
  const idle = move(s, [...flags, '--idle']);
  eq(idle.code, 0, `...and move --idle moves the root (${idle.stderr.trim()})`);
  ok(mode.readMarker(s.root) !== null, '...and writes the marker');
}

/** Asserts that a move of `s` passes the run guard with no flag. */
function guardPasses(s, label) {
  const run = move(s);
  eq(run.code, 0, `${label}: move exits 0 (${run.stderr.trim()})`);
  ok(mode.readMarker(s.root) !== null, '...and writes the marker');
}

if ([admin, storeDb, mode, importer].some((module) => module.loadError)) {
  ok(false, `the store tools load (${[admin, storeDb, mode, importer].find((module) => module.loadError).loadError.message})`);
} else {

section('move takes no positional, no --map, no --rest and no --daily, and --help names it');
{
  for (const [args, pattern] of [
    [['move', 'extra', '--root', 'x'], /move takes 0 arguments besides --root, and got 1/],
    [['move', '--root', 'x', '--map', 'm.json'], /unknown argument --map for move/],
    [['move', '--root', 'x', '--rest', 'E:/repos/app'], /unknown argument --rest for move/],
    [['move', '--root', 'x', '--daily'], /unknown argument --daily for move/],
    [['preview', '--root', 'x', '--idle'], /unknown argument --idle for preview/],
    [['adopt', '--root', 'x', '--with-gaps'], /unknown argument --with-gaps for adopt/],
  ]) {
    const run = cli(args);
    eq(run.code, 1, `"${args.join(' ')}" exits 1`);
    ok(pattern.test(run.stderr) && run.stderr.includes('usage: node tools/store-admin.mjs'), `...with its cause and the usage text (${run.stderr.split('\n')[0]})`);
  }
  ok(cli(['--help']).stdout.includes('move --root <root> [--config-dir <dir>] [--with-gaps] [--idle]'), '--help names the verb move');
}

section('move refuses a root by the table of root states with the messages of preview naming move, and removes no earlier preview');
{
  const refusal = (s, label, pattern) => {
    writeFileSync(join(s.root, PREVIEW), 'an earlier preview');
    writeFileSync(join(s.root, PROPOSED), '{}\n');
    const before = filesOf(s.root);
    const run = move(s);
    const after = readdirSync(s.root).sort();
    eq(run.code, 1, `move of a root that holds ${label} exits 1`);
    ok(pattern.test(run.stderr) && linesOf(run.stderr).length === 1, `...with the one line of preview that names the cause (${run.stderr.trim()})`);
    ok(/move (changed|makes)/.test(run.stderr) && !run.stderr.includes('preview'), '...and names move as the verb that changed nothing, and never preview');
    // A read-only read of the store's key may leave its -wal and -shm.
    eq(after.filter((name) => ![`${STORE}-wal`, `${STORE}-shm`].includes(name) || before.includes(name)).join(','), before, '...and leaves the root as it was, the earlier preview store and proposed map included');
  };

  const alone = bareRoot();
  admin.initStore(alone.root);
  refusal(alone, 'a store with no key and no marker', /holds .*aipg-store\.db.* move makes a store of its own there.*Move th(at file|ose files) to the trash, then run move again/);

  const wal = bareRoot();
  writeFileSync(join(wal.root, `${STORE}-wal`), 'x');
  refusal(wal, 'a lone -wal of the store', /holds .*aipg-store\.db-wal/);

  const notStore = bareRoot();
  writeFileSync(join(notStore.root, STORE), 'no SQLite database');
  refusal(notStore, 'a file at the store\'s name that is no SQLite database', /holds .*aipg-store\.db/);

  const keyed = bareRoot();
  admin.initStore(keyed.root);
  const db = new DatabaseSync(join(keyed.root, STORE));
  db.prepare("INSERT INTO store_meta(key, value) VALUES ('plans_on_store', '1')").run();
  db.close();
  refusal(keyed, 'a store with the key and no marker', /an adopt stopped before its marker.*Run store-admin\.mjs adopt, which writes the marker/);

  const storeMode = bareRoot();
  admin.initStore(storeMode.root);
  mode.writeMarker(storeMode.root);
  refusal(storeMode, 'the marker and the store', /holds the marker aipg-store\.mode and the store .*so it is in store mode/);

  const lost = bareRoot();
  mode.writeMarker(lost.root);
  refusal(lost, 'the marker and no store', /holds the marker aipg-store\.mode and no store .*store-backups/);

  const missing = join(bareRoot().root, 'absent');
  const run = cli(['move', '--root', missing, '--config-dir', bareRoot().config]);
  eq(run.code, 1, 'move of a root folder that does not exist exits 1');
  ok(/does not exist or is no folder/.test(run.stderr) && linesOf(run.stderr).length === 1, `...with the STORE_MISSING message of createStore (${run.stderr.trim()})`);
  ok(!existsSync(missing), '...and writes nothing');
}

section('move of a root with no gap and no folder a run may be writing switches it to store mode, and removes the preview store and the proposed map');
{
  const s = namedRoot();
  eq(cli(['preview', '--root', s.root, '--config-dir', s.config]).code, 0, 'a preview of the root exits 0');
  writeFileSync(join(s.root, `${PREVIEW}-wal`), 'stale');
  writeFileSync(join(s.root, PROPOSED), '{}\n');
  writeFileSync(join(s.root, OFFER), 'preview 2026-12-09\n');
  const run = move(s);
  const lines = linesOf(run.stdout);
  eq(run.code, 0, `move exits 0 (${run.stderr.trim()})`);
  ok(mode.readMarker(s.root) !== null, '...and writes the marker');
  eq(rows(s.root, "SELECT value FROM store_meta WHERE key = 'plans_on_store'").map((row) => row.value).join(','), '1', '...and the store holds the key');
  eq(cli(['check', '--root', s.root]).code, 0, '...and the store passes check');
  eq(rows(s.root, 'SELECT source FROM plan').map((row) => row.source).join(','), 'store', '...and the plan file the record names is a store plan');
  ok(lines[0]?.startsWith('rows: project: ') && lines.slice(0, 6).every((line) => line.startsWith('rows: ')), `...and prints the summary first (${lines.slice(0, 6).join(' | ')})`);
  const backupAt = lines.findIndex((line) => line.startsWith('backup '));
  ok(backupAt === 6 && lines.slice(backupAt).some((line) => line === 'store plans: 1'), `...then the lines of adopt (${lines.slice(6).join(' | ')})`);
  ok(!lines.some((line) => line.startsWith('proposal') || line.startsWith('next: ')), '...and no proposal line and no next line');
  ok(readFileSync(join(s.root, REPORT), 'utf8').startsWith('read: '), '...and holds the report file of its import');
  ok(!existsSync(join(s.root, PREVIEW)) && !existsSync(join(s.root, `${PREVIEW}-wal`)) && !existsSync(join(s.root, PROPOSED)),
    '...and removes the preview store, its side file and the proposed map');
  ok(existsSync(join(s.root, OFFER)), '...and keeps the offer file');
  eq(backupsOf(s.root).length, 1, '...and keeps the backup adopt wrote');
}

section('move refuses a gap that stays unless --with-gaps, and the gap folder stays out of the store');
{
  const s = namedRoot();
  writeAt(s.root, 'runs/run-x/DECISIONS.md', 'A decision.\n');
  writeAt(s.root, 'runs/run-y/DECISIONS.md', 'A decision.\n');
  writeAt(s.root, 'runs/run-x-notes/develop-a-r1.md', 'A note.\n');
  const run = move(s);
  eq(run.code, 1, 'move of a root with a gap that stays exits 1');
  ok(run.stderr.includes('holds 2 state folders and 1 notes folder that no run names') && run.stderr.includes('stay outside the store for good'),
    `...with the count of state folders and of notes folders, each noun by its count (${run.stderr.trim()})`);
  ok(run.stderr.includes('proposed map of preview') && run.stderr.includes('preview --rest <project key>') && run.stderr.includes('move --with-gaps'), '...and the ways on');
  ok(linesOf(run.stdout).includes('gap that stays: state folders with no run and no project: 2'), '...after the summary with its gap lines');
  eq(storeFilesOf(s.root).join(','), REPORT, '...and leaves the report file and no store or side file of it');
  eq(backupsOf(s.root).length, 0, '...and no backup');

  guardRefuses(s, 'young gap folders with --with-gaps', ['runs/run-x', 'runs/run-y'], ['--with-gaps']);

  const old = namedRoot();
  writeAt(old.root, 'runs/run-x/DECISIONS.md', 'A decision.\n');
  ageTree(join(old.root, 'runs/run-x'), Date.now() - 49 * HOUR);
  const withGaps = move(old, ['--with-gaps']);
  eq(withGaps.code, 0, `move --with-gaps of an old gap folder exits 0 (${withGaps.stderr.trim()})`);
  eq(rows(old.root, "SELECT count(*) AS n FROM run WHERE key = 'run-x'")[0].n, 0, '...and the gap folder stays out of the store');
}

section('the run guard judges each launch folder and each state folder with no launch folder by its newest workflow run and its newest time');
{
  guardRefuses(guardRoot({ folders: ['runs/run-p/launch-2'] }), 'a young launch folder with no workflow run', ['runs/run-p/launch-2']);
  guardRefuses(guardRoot({ records: [['wf_f', { runId: 'run-f', status: 'failed' }]], folders: ['runs/run-f/launch-1'] }),
    'a young launch folder whose newest workflow run failed', ['runs/run-f/launch-1']);
  guardRefuses(guardRoot({ records: [['wf_k', { runId: 'run-k', status: 'killed' }]], folders: ['runs/run-k/launch-1'] }),
    'a young launch folder whose newest workflow run was killed', ['runs/run-k/launch-1']);
  guardPasses(guardRoot({ records: [['wf_c', { runId: 'run-c' }]], folders: ['runs/run-c/launch-1'] }), 'a young launch folder whose workflow run completed');
  // Only a platform that folds case reads runs/Run-CC and runs/run-cc as one folder.
  if (admin.FOLDS_CASE === true) {
    guardPasses(guardRoot({ records: [['wf_cc', { runId: 'Run-CC' }]], folders: ['runs/run-cc/launch-1'] }),
      'a young launch folder whose completed workflow run names its state folder in another letter case');
  }

  // Two records of one launch, the newer by ended_at decides.
  const at = (offset) => END + offset;
  guardPasses(guardRoot({
    records: [['wf_o1', { runId: 'run-o', status: 'failed', end: at(0) }], ['wf_o0', { runId: 'run-o', status: 'completed', end: at(1000) }]],
    folders: ['runs/run-o/launch-1'],
  }), 'an older failed and a newer completed workflow run of one launch');
  guardRefuses(guardRoot({
    records: [['wf_o1', { runId: 'run-o', status: 'completed', end: at(0) }], ['wf_o0', { runId: 'run-o', status: 'killed', end: at(1000) }]],
    folders: ['runs/run-o/launch-1'],
  }), 'an older completed and a newer killed workflow run of one launch', ['runs/run-o/launch-1']);

  // Ingest writes the records of one session in id order, so wf_e2 has the higher workflow_run_id.
  guardRefuses(guardRoot({
    records: [['wf_e1', { runId: 'run-e', status: 'completed' }], ['wf_e2', { runId: 'run-e', status: 'failed' }]],
    folders: ['runs/run-e/launch-1'],
  }), 'two workflow runs of equal ended_at whose higher id failed', ['runs/run-e/launch-1']);
  guardPasses(guardRoot({
    records: [['wf_e1', { runId: 'run-e', status: 'failed' }], ['wf_e2', { runId: 'run-e', status: 'completed' }]],
    folders: ['runs/run-e/launch-1'],
  }), 'two workflow runs of equal ended_at whose higher id completed');

  // The folder's own time counts, so an empty launch folder that a reserve made, and one whose entries are old, are seen.
  guardRefuses(guardRoot({ records: [['wf_r', { runId: 'run-r' }]], folders: ['runs/run-r/launch-1'], empty: ['runs/run-r/launch-2'] }),
    'an empty launch folder that a reserve made', ['runs/run-r/launch-2']);
  const kept = guardRoot();
  writeAt(kept.root, 'runs/run-p/launch-3/kept/plan.md', planText(['k1']));
  ageTree(join(kept.root, 'runs/run-p/launch-3/kept'), Date.now() - 100 * HOUR);
  guardRefuses(kept, 'a young launch folder with an old kept copy inside', ['runs/run-p/launch-3']);

  guardRefuses(guardRoot({ folders: ['runs/lonely'], mapRuns: ['lonely'] }), 'a young state folder with no launch folder and no workflow run', ['runs/lonely']);
  guardPasses(guardRoot({ folders: ['runs/run-p-notes'] }), 'a young notes folder, which the guard does not judge');
  guardRefuses(guardRoot({ records: [['wf_n', { runId: 'run-j-notes', status: 'failed' }]], folders: ['runs/run-j-notes/launch-1'] }),
    'a young folder <id>-notes that a record names as its state folder', ['runs/run-j-notes/launch-1']);

  // Ingest ties a record of a launch folder past the safe range to launch 0, which the guard does not read as that folder's.
  const unsafe = 'launch-99999999999999999999';
  guardRefuses(guardRoot({ records: [['wf_u', { runId: 'run-u' }, (s) => ({ launchDir: `${s.root}/runs/run-u/${unsafe}` })]], folders: [`runs/run-u/${unsafe}`] }),
    'a young launch folder whose number is past the safe range', [`runs/run-u/${unsafe}`]);

  // A run whose record names no project has no workflow run, so its young folder refuses until --idle.
  guardRefuses(guardRoot({ records: [['wf_np', { runId: 'run-np' }, { target: { repo: 'E:/repos/none' } }]], folders: ['runs/run-np/launch-1'] }),
    'a young launch folder of a run of no project, with --with-gaps', ['runs/run-np/launch-1'], ['--with-gaps']);
}

section('the run guard judges no file and no link as a folder, and reads a link by its own time');
{
  const plain = guardRoot();
  writeAt(plain.root, 'runs/notes.txt', 'x\n', Date.now());
  guardPasses(plain, 'a plain file directly in runs/');
  const fileLaunch = guardRoot({ records: [['wf_c', { runId: 'run-c' }]], folders: ['runs/run-c/launch-1'] });
  writeFileSync(join(fileLaunch.root, 'runs/run-c/launch-9'), 'x\n');
  guardPasses(fileLaunch, 'a file named launch-9 in a state folder');

  // A junction needs no privilege on Windows, and POSIX ignores the type.
  const youngTarget = () => {
    const target = tempFolder();
    writeAt(target, 'launch-1/x.md', 'x\n', Date.now());
    return target;
  };
  const linkedState = guardRoot({ empty: ['runs'] });
  symlinkSync(youngTarget(), join(linkedState.root, 'runs/run-link'), 'junction');
  guardPasses(linkedState, 'a link directly in runs/ to a young folder');
  const linkedInside = guardRoot({ folders: ['runs/run-p/launch-2'] });
  const launch = join(linkedInside.root, 'runs/run-p/launch-2');
  const old = new Date(Date.now() - 100 * HOUR);
  symlinkSync(youngTarget(), join(launch, 'link'), 'junction');
  lutimesSync(join(launch, 'link'), old, old);
  utimesSync(join(launch, 'x.md'), old, old);
  utimesSync(launch, old, old);
  guardPasses(linkedInside, 'an old open launch folder that holds an old link to a young folder');
}

section('the run guard counts a folder whose newest time is less than 48 hours old, and names 20 folders and the count');
{
  const openRoot = () => guardRoot({
    records: [['wf_f', { runId: 'run-f', status: 'failed' }]],
    folders: ['runs/run-f/launch-1', 'runs/lonely'], empty: ['runs/run-p/launch-2'], mapRuns: ['lonely'],
  });
  const old = openRoot();
  ageTree(join(old.root, 'runs'), Date.now() - 49 * HOUR);
  guardPasses(old, 'open folders whose newest time is 49 hours old');
  const recent = openRoot();
  ageTree(join(recent.root, 'runs'), Date.now() - 47 * HOUR);
  guardRefuses(recent, 'open folders whose newest time is 47 hours old', ['runs/lonely', 'runs/run-f/launch-1', 'runs/run-p/launch-2']);

  // A whole second, so a file system that keeps whole-second times stores it as set.
  const bound = guardRoot({ folders: ['runs/run-p/launch-2'] });
  const aged = Math.floor((Date.now() - 48 * HOUR) / 1000) * 1000;
  ageTree(join(bound.root, 'runs'), aged);
  let early = null;
  try { admin.moveStore(bound.root, { configDir: bound.config, now: aged + 48 * HOUR - 1 }); } catch (err) { early = err; }
  ok(/a run may be writing them: runs\/run-p\/launch-2 /.test(String(early?.message)), `an open folder 1 ms short of 48 hours old refuses (${early?.message})`);
  let atBound = null;
  try { admin.moveStore(bound.root, { configDir: bound.config, now: aged + 48 * HOUR }); } catch (err) { atBound = err; }
  ok(atBound === null && mode.readMarker(bound.root) !== null, `...and one exactly 48 hours old moves (${atBound?.message})`);

  const many = guardRoot({ empty: Array.from({ length: 21 }, (_, i) => `runs/run-p/launch-${i + 2}`) });
  const run = move(many);
  const expected = Array.from({ length: 21 }, (_, i) => `runs/run-p/launch-${i + 2}`).sort().slice(0, 20);
  eq(run.code, 1, '21 young open folders refuse the move');
  eq(namedFolders(run.stderr).join(','), expected.join(','), '...and the refusal names the first 20 in the order of their paths');
  ok(run.stderr.includes('(21 in all)'), `...and their count (${run.stderr.trim()})`);
}

section('a check problem exits 2 and a failure before the commit of adopt exits 1, each removing the store it made and the backup adopt wrote');
{
  const problem = namedRoot();
  // A trigger of the schema sets the key plans_on_store, which check reports in a root with no marker.
  const keySchema = schemaWith("CREATE TRIGGER test_key AFTER INSERT ON project BEGIN INSERT OR IGNORE INTO store_meta(key, value) VALUES ('plans_on_store', '1'); END;");
  const problemRun = cliWith(keySchema, ['move', '--root', problem.root, '--config-dir', problem.config]);
  const problemLines = linesOf(problemRun.stdout);
  eq(problemRun.code, 2, `move whose check finds a problem exits 2 (${problemRun.stderr.trim()})`);
  ok(problemLines[0]?.startsWith('rows: project: ') && problemLines.at(-1)?.startsWith('mode: the store holds the store_meta key plans_on_store'),
    `...and prints the problem line after the summary (${problemLines.join(' | ')})`);
  eq(storeFilesOf(problem.root).join(','), REPORT, '...and leaves the report file and no store or side file of it');
  eq(backupsOf(problem.root).length, 0, '...and no backup');

  const refused = namedRoot();
  const adoptSchema = schemaWith("CREATE TRIGGER test_adopt BEFORE INSERT ON store_meta WHEN NEW.key = 'plans_on_store' BEGIN SELECT RAISE(ABORT, 'refused by the test'); END;");
  const refusedRun = cliWith(adoptSchema, ['move', '--root', refused.root, '--config-dir', refused.config]);
  eq(refusedRun.code, 1, `a failure of adopt before its commit exits 1 (${refusedRun.stderr.trim()})`);
  ok(/^store-admin: The move failed in the steps of adopt, so it removed the store it made and the backup .*aipg-store-manual-.*\.db\. Cause: .*refused by the test/.test(refusedRun.stderr),
    '...with a message that names the step, the backup it removed and the cause');
  eq(storeFilesOf(refused.root).join(','), REPORT, '...and leaves the report file and no store or side file of it');
  eq(backupsOf(refused.root).length, 0, '...and removes the backup adopt wrote');
  ok(!mode.readMarker(refused.root), '...and writes no marker');

  const badMap = namedRoot();
  writeFileSync(join(badMap.root, REPORT), 'the report of an earlier preview\n');
  writeFileSync(join(badMap.root, 'import-map.json'), '{');
  const mapRun = move(badMap);
  eq(mapRun.code, 1, 'a failure before the import returned, a map that is no JSON, exits 1');
  ok(mapRun.stderr.startsWith('store-admin: The move failed in the import, so it removed the store it made and the report file') && /is no JSON/.test(mapRun.stderr),
    `...with one line that names the cause (${mapRun.stderr.trim()})`);
  ok(!mapRun.stderr.includes('init') && !mapRun.stderr.includes('import again'), '...and no step to run init or import again');
  eq(storeFilesOf(badMap.root).join(','), '', '...and leaves no store, no side file of it and no report file');

  // A folder at the report file's name fails its write after the import returned, and the cleanup cannot remove that folder.
  const write = namedRoot();
  mkdirSync(join(write.root, REPORT));
  const reportRun = move(write);
  eq(reportRun.code, 1, 'a failure of the write of the report file exits 1');
  ok(reportRun.stderr.startsWith(`store-admin: The move failed in the write of ${join(write.root, REPORT)}, so it removed the store it made and the report file, apart from ${join(write.root, REPORT)} (`),
    `...with a message that names the step and the folder it could not remove (${reportRun.stderr.trim()})`);
  eq(storeFilesOf(write.root).join(','), REPORT, '...and leaves that folder alone, with no store and no side file of it');

  // Windows refuses the removal of a file a connection holds open, and Linux and macOS remove it.
  if (process.platform === 'win32') {
    const heldMove = (s, options) => {
      let holder = null;
      const held = (root, importOptions) => {
        const report = importer.importStore(root, importOptions);
        holder = new DatabaseSync(join(s.root, STORE), { readOnly: true });
        holder.prepare('SELECT count(*) FROM project').get();
        return report;
      };
      try {
        return admin.moveStore(s.root, { configDir: s.config, importRoot: held, ...options });
      } catch (err) {
        return err;
      } finally {
        holder?.close();
      }
    };
    const heldProblem = namedRoot();
    const problemResult = heldMove(heldProblem, { schema: JSON.parse(readFileSync(keySchema, 'utf8')) });
    ok(problemResult.problems?.length === 1 && problemResult.lines?.some((line) => line.startsWith(`move could not remove ${join(heldProblem.root, STORE)} (`) && line.endsWith('so remove it by hand')),
      `a store that move cannot remove after a check problem gives a line that names it (${json(problemResult.lines ?? problemResult.message)})`);
    const heldRefusal = guardRoot({ folders: ['runs/run-p/launch-2'] });
    const refusalError = heldMove(heldRefusal, {});
    ok(/a run may be writing them/.test(String(refusalError?.message)) && String(refusalError?.message).includes(`It removed the store it made, apart from ${join(heldRefusal.root, STORE)} (`),
      `a store that move cannot remove after a refusal is named in the refusal (${refusalError?.message})`);
  }

  const s = namedRoot();
  const sqliteBusy = Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
  let busy = null;
  try { admin.moveStore(s.root, { configDir: s.config, importRoot: () => { throw sqliteBusy; } }); } catch (err) { busy = err; }
  eq(busy?.code, storeDb.STORE_ERRORS.busy, `a busy store at the import throws the busy StoreError, which the CLI exits 3 for (${busy?.message})`);
  eq(storeFilesOf(s.root).join(','), '', '...and leaves no store and no side file of it');
}

section('a marker write that fails after the commit of adopt keeps the store and the backup, names adopt, and a later adopt writes the marker');
{
  const s = namedRoot();
  // readMarker reads a folder at the marker's name as no marker, and the marker write cannot replace it.
  mkdirSync(join(s.root, 'aipg-store.mode'));
  const run = move(s);
  eq(run.code, 1, `move whose marker write fails exits 1 (${run.stderr.trim()})`);
  ok(run.stderr.startsWith('store-admin: adopt committed its transaction') && run.stderr.includes('then run adopt again, which writes the marker'), '...with the message of adopt that names adopt');
  ok(linesOf(run.stdout)[0]?.startsWith('rows: project: ') && linesOf(run.stdout).some((line) => line.startsWith('backup ')), '...after the summary and the lines of adopt');
  ok(existsSync(join(s.root, STORE)) && backupsOf(s.root).length === 1, '...and keeps the store and the backup');
  rmdirSync(join(s.root, 'aipg-store.mode'));
  const adopt = cli(['adopt', '--root', s.root, '--config-dir', s.config]);
  eq(adopt.code, 0, `a later adopt exits 0 (${adopt.stderr.trim()})`);
  ok(mode.readMarker(s.root) !== null, '...and writes the marker');
}

// Windows refuses the removal of a file a connection holds open, and Linux and macOS remove it.
if (process.platform === 'win32') {
  section('a preview store that move cannot remove after the marker gives one line, and the exit stays 0');
  {
    const s = namedRoot();
    eq(cli(['preview', '--root', s.root, '--config-dir', s.config]).code, 0, 'a preview of the root exits 0');
    const held = new DatabaseSync(join(s.root, PREVIEW), { readOnly: true });
    let run = null;
    try { run = move(s); } finally { held.close(); }
    eq(run.code, 0, `move exits 0 (${run.stderr.trim()})`);
    ok(linesOf(run.stdout).some((line) => line.startsWith(`move could not remove ${join(s.root, PREVIEW)} (`) && line.endsWith('so remove it by hand')),
      '...and prints a line that names the preview store and says to remove it by hand');
  }
}

section('move moves no file to the trash');
{
  eq(trashedNames().join(','), '', 'the trash of this file\'s environment holds no file');
}

}

removeTempFolders();
