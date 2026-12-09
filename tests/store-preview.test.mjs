// tools/store-admin.mjs preview: its arguments, each row of its table of root states, the removal of an earlier
// preview, the outputs and summary on a root with every kind of gap, the problem lines of check, each failure after it
// made the store, and a busy store. Every root and host config folder lies under os.tmpdir(), and every trash call goes
// to the Linux backend with an XDG_DATA_HOME in such a folder, so a test sees a move to the trash that preview must not make.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { OTHER, REPO, fixBlock, planText, record, removeTempFolders, tempFolder, writeAt, writeRun } from './store-fixtures.mjs';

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
const xdgHome = join(tempFolder(), 'xdg');
mkdirSync(xdgHome);
const TRASH_ENV = { AIPG_TRASH_BACKEND: 'xdg', XDG_DATA_HOME: xdgHome };
Object.assign(process.env, TRASH_ENV);
const trashedNames = () => (existsSync(join(xdgHome, 'Trash', 'files')) ? readdirSync(join(xdgHome, 'Trash', 'files')) : []);

const slashed = (text) => text.replace(/\\/g, '/');
const filesOf = (root) => readdirSync(root).sort().join(',');
// The store, the preview store, the report file and each side file.
const storeFilesOf = (root) => readdirSync(root).filter((name) => name.startsWith('aipg-store.')).sort();
const linesOf = (text) => text.split('\n').filter((line) => line !== '');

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

/** A root whose one plan file a runtime record names, so the import holds a project, a plan, a run and a launch. */
function namedRoot() {
  const s = bareRoot();
  const named = record(s, { runId: 'run-p' });
  writeAt(s.root, 'plans/run-p/plan.md', planText(['p1']));
  writeRun(s.config, 'wf_p', { record: { ...named, args: { ...named.args, planPath: `${s.root}/plans/run-p/plan.md` } } });
  return s;
}

/**
 * namedRoot with a plan file no record names, a plan file the records of two projects name, a state folder and a notes
 * folder no record names, a backlog file whose folder names no key of projects.json and an audit issue file of a run
 * no record names.
 */
function gapRoot() {
  const s = namedRoot();
  const namingTwo = (runId, repo) => {
    const named = record(s, { runId });
    return { ...named, args: { ...named.args, planPath: `${s.root}/plans/two/plan.md`, target: { repo } } };
  };
  writeFileSync(join(s.root, 'projects.json'), JSON.stringify({ [REPO]: {}, [OTHER]: {} }));
  writeAt(s.root, 'plans/two/plan.md', planText(['t1']));
  writeRun(s.config, 'wf_t_app', { record: namingTwo('run-t', REPO) });
  writeRun(s.config, 'wf_t_other', { record: namingTwo('run-t2', OTHER) });
  writeAt(s.root, 'plans/loose.md', planText(['l1']));
  writeAt(s.root, 'runs/run-x/DECISIONS.md', 'A decision.\n');
  writeAt(s.root, 'runs/run-x-notes/develop-a-r1.md', 'A note.\n');
  writeAt(s.root, 'backlog/stray/x.md', fixBlock('bx'));
  writeAt(s.root, 'runs/run-y/issues/i.md', fixBlock('iy'));
  return s;
}

const preview = (s) => cli(['preview', '--root', s.root, '--config-dir', s.config]);

function rowLines(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return ['project', 'plan', 'entry', 'run', 'launch', 'document'].map((table) => `rows: ${table}: ${db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n}`);
  } finally {
    db.close();
  }
}

/** The error previewStore throws in-process, or null. */
function previewFailure(s, options) {
  try {
    admin.previewStore(s.root, { configDir: s.config, ...options });
    return null;
  } catch (err) {
    return err;
  }
}

/** Asserts that a failed preview left no store, no side file of it, no report file and no preview store. */
function leftNothing(root, label) {
  eq(storeFilesOf(root).join(','), '', `${label} leaves no store, no side file of it, no report file and no preview store`);
}

const noRerunStep = (text) => !text.includes('init') && !text.includes('import again');

if ([admin, storeDb, mode, importer].some((module) => module.loadError)) {
  ok(false, `the store tools load (${[admin, storeDb, mode, importer].find((module) => module.loadError).loadError.message})`);
} else {

section('preview takes no positional and no --map, and --config-dir needs a folder');
{
  for (const [args, pattern] of [
    [['preview', 'extra', '--root', 'x'], /preview takes 0 arguments besides --root, and got 1/],
    [['preview', '--root', 'x', '--map', 'm.json'], /unknown argument --map for preview/],
    [['preview', '--root', 'x', '--daily'], /unknown argument --daily for preview/],
    [['preview', '--root', 'x', '--config-dir'], /--config-dir needs a folder/],
  ]) {
    const run = cli(args);
    eq(run.code, 1, `"${args.join(' ')}" exits 1`);
    ok(pattern.test(run.stderr) && run.stderr.includes('usage: node tools/store-admin.mjs'), `...with its cause and the usage text (${run.stderr.split('\n')[0]})`);
  }
  ok(cli(['--help']).stdout.includes('preview --root <root> [--config-dir <dir>]'), '--help names the verb preview');
}

section('preview refuses a root by the table of its marker, its store and the store\'s key, and changes nothing there');
{
  const refusal = (s, label, pattern) => {
    const before = filesOf(s.root);
    const run = preview(s);
    const after = readdirSync(s.root).sort();
    eq(run.code, 1, `preview of a root that holds ${label} exits 1`);
    ok(pattern.test(run.stderr) && linesOf(run.stderr).length === 1, `...with one line that names the cause of ${label} (${run.stderr.trim()})`);
    // A read-only read of the store's key may leave its -wal and -shm.
    eq(after.filter((name) => ![`${STORE}-wal`, `${STORE}-shm`].includes(name) || before.includes(name)).join(','), before, '...and leaves the root as it was, apart from the side files of a read of the store');
    return { run, after };
  };
  const namesHeld = (s, { run, after }, label) => {
    const held = after.filter((name) => name.startsWith(STORE));
    ok(held.length > 0 && held.every((name) => run.stderr.includes(join(s.root, name))), `...and names ${label} and each side file the root holds (${held.join(', ')})`);
    ok(/Move th(at file|ose files) to the trash/.test(run.stderr), `...to move ${label} to the trash`);
  };

  const alone = bareRoot();
  admin.initStore(alone.root);
  namesHeld(alone, refusal(alone, 'a store with no key and no marker', /holds .*aipg-store\.db.* preview makes a store of its own there/), 'the store');

  const wal = bareRoot();
  writeFileSync(join(wal.root, `${STORE}-wal`), 'x');
  namesHeld(wal, refusal(wal, 'a lone -wal of the store', /holds .*aipg-store\.db-wal/), 'the -wal');

  const notStore = bareRoot();
  writeFileSync(join(notStore.root, STORE), 'no SQLite database');
  namesHeld(notStore, refusal(notStore, 'a file at the store\'s name that is no SQLite database', /holds .*aipg-store\.db/), 'that file');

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
  const run = cli(['preview', '--root', missing, '--config-dir', bareRoot().config]);
  eq(run.code, 1, 'preview of a root folder that does not exist exits 1');
  ok(/does not exist or is no folder/.test(run.stderr) && linesOf(run.stderr).length === 1, `...with the STORE_MISSING message of createStore (${run.stderr.trim()})`);
  ok(!existsSync(missing), '...and writes nothing');

  const folderMarker = namedRoot();
  mkdirSync(join(folderMarker.root, 'aipg-store.mode'));
  eq(preview(folderMarker).code, 0, 'a folder at the marker\'s name is no marker, so preview runs');
}

section('preview removes an earlier preview store with its side files, and a lone side file of one');
{
  const s = namedRoot();
  eq(preview(s).code, 0, 'a first preview exits 0');
  writeFileSync(join(s.root, `${PREVIEW}-wal`), 'stale');
  eq(preview(s).code, 0, 'a second preview over an earlier preview store and its -wal exits 0');
  eq(storeFilesOf(s.root).join(','), `${PREVIEW},${REPORT}`, '...and the -wal is gone');

  const lone = namedRoot();
  writeFileSync(join(lone.root, `${PREVIEW}-shm`), 'stale');
  eq(preview(lone).code, 0, 'a preview over a lone -shm of a preview store exits 0');
  eq(storeFilesOf(lone.root).join(','), `${PREVIEW},${REPORT}`, '...and the -shm is gone');

  // Windows refuses the removal of a file a connection holds open, and Linux and macOS remove it.
  if (process.platform === 'win32') {
    const held = new DatabaseSync(join(s.root, PREVIEW), { readOnly: true });
    let run = null;
    try { run = preview(s); } finally { held.close(); }
    eq(run.code, 1, 'a preview store that a connection holds open refuses the verb');
    ok(run.stderr.includes(join(s.root, PREVIEW)) && /cannot remove the earlier preview file/.test(run.stderr), `...with its name and cause (${run.stderr.trim()})`);
    ok(!existsSync(join(s.root, STORE)), '...and makes no store');
  }
}

section('preview writes the report and the preview store, removes the store and prints the summary with every kind of gap');
{
  const s = gapRoot();
  const run = preview(s);
  const lines = linesOf(run.stdout);
  eq(run.code, 0, `preview of a root with gaps exits 0 (${run.stderr.trim()})`);
  eq(filesOf(s.root), `${PREVIEW},${REPORT},backlog,plans,projects.json,runs`, '...and the root holds the preview store and the report file and no store or side file of it');
  eq(lines.slice(0, 6).join(' | '), rowLines(join(s.root, PREVIEW)).join(' | '), '...and the rows: lines equal the row counts of the preview store');
  eq(lines.slice(6).join('\n'), [
    'left out: no project: 3',
    'left out: records of two or more projects: 1',
    'left out: state folder with no run and no project: 2',
    'left out: notes folder with no run and no project: 1',
    'left out: file of a launch plan path that is no launch input and no plan the store holds: 1',
    'gap that stays: state folders with no run and no project: 2',
    'gap that stays: notes folders with no run and no project: 1',
    'A state folder or notes folder that the store lacks at the switch to store mode stays outside the store for good, with its documents and ledger rows.',
    'gap that closes later: plan files under plans/: 2',
    'A plan file under plans/ loads at the first plan-edit.mjs args or refine that names it with --repo, and one that holds no fix block also loads with plan-edit.mjs load <file> --repo <repo>.',
    'gap that closes later: backlog files: 1',
    'A backlog file loads at the first fold after projects.json holds a key whose backlog folder name is its folder.',
    'gap that closes later: audit issue files: 1',
    'An audit issue file loads at the first fold after the store holds a run whose key is its run folder name.',
  ].join('\n'), '...and the counts above 0 and each gap line, each with what follows');
  const preview2 = new DatabaseSync(join(s.root, PREVIEW), { readOnly: true });
  eq(preview2.prepare('PRAGMA journal_mode').get().journal_mode, 'delete', '...and the preview store is a VACUUM INTO copy, which keeps no WAL');
  preview2.close();
  const report = readFileSync(join(s.root, REPORT), 'utf8');

  const again = preview(s);
  eq(`${again.code}|${again.stdout}`, `0|${run.stdout}`, 'a second preview gives the same summary');

  // The report file holds the lines an import of the same root gives.
  eq(cli(['init', '--root', s.root]).code, 0, 'init of the previewed root exits 0');
  const imported = cli(['import', '--root', s.root, '--config-dir', s.config]);
  eq(imported.code, 0, `...and its import exits 0 (${imported.stderr.trim()})`);
  ok(report.endsWith('\n') && report === imported.stdout, '...and the report file holds each line of that import\'s report, each with a line feed');

  const plain = namedRoot();
  const quiet = preview(plain);
  eq(quiet.code, 0, 'preview of a root with no gap exits 0');
  ok(linesOf(quiet.stdout).length === 6 && !/gap/.test(quiet.stdout), `...and prints the rows: lines and no gap line (${linesOf(quiet.stdout).join(' | ')})`);
}

section('the gap lines take the path below a root whose text ends in a separator, as a drive root does');
{
  // A test cannot write at a drive root, so it calls the rule with the paths an import of such a root lists.
  for (const root of ['E:/', '/']) {
    const listed = ['plans/loose.md', 'backlog/stray/x.md', 'runs/run-y/issues/i.md'].map((rel) => ({ section: 'left out', path: `${root}${rel}`, reason: 'no project' }));
    eq((admin.gapLines?.(root, listed) ?? []).filter((line) => line.startsWith('gap')).join(' | '),
      'gap that closes later: plan files under plans/: 1 | gap that closes later: backlog files: 1 | gap that closes later: audit issue files: 1',
      `a root of the text ${root} counts each kind of a gap that closes later`);
  }
}

section('a check problem exits 2, prints the problem lines after the summary, and keeps the preview store and the report');
{
  const s = namedRoot();
  // A trigger of the schema sets the key plans_on_store, which check reports in a root with no marker.
  const schemaFile = schemaWith("CREATE TRIGGER test_key AFTER INSERT ON project BEGIN INSERT OR IGNORE INTO store_meta(key, value) VALUES ('plans_on_store', '1'); END;");
  const run = cliWith(schemaFile, ['preview', '--root', s.root, '--config-dir', s.config]);
  const lines = linesOf(run.stdout);
  eq(run.code, 2, `preview whose check finds a problem exits 2 (${run.stderr.trim()})`);
  eq(lines.slice(6).join(' | '), 'mode: the store holds the store_meta key plans_on_store and the root holds no marker, so run store-admin.mjs adopt, which writes the marker',
    '...and prints the problem line after the summary');
  ok(lines[0]?.startsWith('rows: project: '), '...whose summary comes first');
  eq(storeFilesOf(s.root).join(','), `${PREVIEW},${REPORT}`, '...and leaves the preview store and the report file and no store');
}

section('a failure after preview made the store removes the store, its side files, the report file and the preview store');
{
  const badMap = namedRoot();
  eq(preview(badMap).code, 0, 'a first preview writes a report file and a preview store');
  writeFileSync(join(badMap.root, 'import-map.json'), '{');
  const mapRun = preview(badMap);
  eq(mapRun.code, 1, 'a failure before the import\'s first commit, a map that is no JSON, exits 1');
  ok(mapRun.stderr.startsWith('store-admin: The preview failed in the import') && /is no JSON/.test(mapRun.stderr) && linesOf(mapRun.stderr).length === 1,
    `...with one line that names the cause (${mapRun.stderr.trim()})`);
  ok(noRerunStep(mapRun.stderr), '...and no step to run init or import again');
  leftNothing(badMap.root, '...and');

  const phase = namedRoot();
  const refusing = schemaWith("CREATE TRIGGER test_refusal BEFORE INSERT ON workflow_run BEGIN SELECT RAISE(ABORT, 'refused by the test'); END;");
  const phaseRun = cliWith(refusing, ['preview', '--root', phase.root, '--config-dir', phase.config]);
  eq(phaseRun.code, 1, 'a failure after the import\'s first commit exits 1');
  ok(phaseRun.stderr.startsWith('store-admin: The preview failed in the ingest phase of the import') && phaseRun.stderr.includes('refused by the test'),
    `...with a message that names the phase and the cause (${phaseRun.stderr.trim()})`);
  ok(noRerunStep(phaseRun.stderr), '...and no step to run init or import again');
  leftNothing(phase.root, '...and');

  const noConfig = namedRoot();
  const configRun = cli(['preview', '--root', noConfig.root, '--config-dir', join(noConfig.config, 'absent')]);
  eq(configRun.code, 1, 'a --config-dir that names no folder exits 1');
  ok(/host config folder .* does not exist or is no folder/.test(configRun.stderr) && noRerunStep(configRun.stderr), `...with the cause and no step to run init or import again (${configRun.stderr.trim()})`);
  leftNothing(noConfig.root, '...and');

  // A preview store that is there when the copy runs makes VACUUM INTO fail after the report file was written.
  const copy = namedRoot();
  const placed = (root, options) => {
    writeFileSync(join(copy.root, PREVIEW), 'in the way');
    return importer.importStore(root, options);
  };
  const copyFailure = previewFailure(copy, { importRoot: placed });
  ok(/^The preview failed in the copy into /.test(String(copyFailure?.message)), `a failure of the copy names its step (${copyFailure?.message})`);
  leftNothing(copy.root, '...and');

  // A store that is gone when check opens it fails the check step.
  const check = namedRoot();
  const removed = (root, options) => {
    const report = importer.importStore(root, options);
    unlinkSync(join(check.root, STORE));
    return report;
  };
  const checkFailure = previewFailure(check, { importRoot: removed });
  ok(/^The preview failed in the check, /.test(String(checkFailure?.message)) && /No state store exists/.test(String(checkFailure?.message)),
    `a failure of check names its step and the cause (${checkFailure?.message})`);
  leftNothing(check.root, '...and');

  // A folder at the report file's name fails the write, and the cleanup cannot remove that folder.
  const write = namedRoot();
  const blocked = (root, options) => {
    mkdirSync(join(write.root, REPORT));
    return importer.importStore(root, options);
  };
  const writeFailure = String(previewFailure(write, { importRoot: blocked })?.message);
  ok(writeFailure.startsWith(`The preview failed in the write of ${join(write.root, REPORT)}, `), `a failure of the write of the report names its step (${writeFailure})`);
  ok(writeFailure.includes(`apart from ${join(write.root, REPORT)} (`) && writeFailure.includes('which the root still holds'), '...and the file it could not remove');
  eq(storeFilesOf(write.root).join(','), REPORT, '...and leaves that folder alone, with no store, no side file of it and no preview store');

  // Windows refuses the removal of a file a connection holds open, and Linux and macOS remove it.
  if (process.platform === 'win32') {
    const removal = namedRoot();
    let holder = null;
    const held = (root, options) => {
      const report = importer.importStore(root, options);
      holder = new DatabaseSync(join(removal.root, STORE), { readOnly: true });
      holder.prepare('SELECT count(*) FROM project').get();
      return report;
    };
    let removalFailure = '';
    try { removalFailure = String(previewFailure(removal, { importRoot: held })?.message); } finally { holder?.close(); }
    ok(removalFailure.startsWith(`The preview failed in the removal of ${join(removal.root, STORE)}, `) && removalFailure.includes('could not be removed after the copy'),
      `a store that a connection holds open fails the removal step (${removalFailure})`);
    ok(removalFailure.includes(`apart from ${join(removal.root, STORE)} (`), '...and names the store as a file the root still holds');
    ok(!existsSync(join(removal.root, PREVIEW)) && !existsSync(join(removal.root, REPORT)), '...and removes the report file and the preview store');
  }
}

section('a busy store fails with the busy code, which the CLI exits 3 for, after preview removed the store it made');
{
  const s = namedRoot();
  const sqliteBusy = Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
  const busy = previewFailure(s, { importRoot: () => { throw sqliteBusy; } });
  eq(busy?.code, storeDb.STORE_ERRORS.busy, `a busy store at the import throws the busy StoreError (${busy?.message})`);
  ok(String(busy?.message).includes('Run the same command again'), '...whose message says to run the command again');
  leftNothing(s.root, '...and');

  const inPhase = namedRoot();
  const busyPhase = Object.assign(new Error('The import failed in the ingest phase. Move it to the trash, then run store-admin init and import again.'), {
    phase: 'ingest', cause: new storeDb.StoreError(storeDb.STORE_ERRORS.busy, 'The state store was busy. Run the same command again.'),
  });
  const phaseBusy = previewFailure(inPhase, { importRoot: () => { throw busyPhase; } });
  eq(phaseBusy?.code, storeDb.STORE_ERRORS.busy, `a busy cause of an import phase failure throws the busy StoreError (${phaseBusy?.message})`);
  ok(/^The preview failed in the ingest phase of the import/.test(String(phaseBusy?.message)) && noRerunStep(String(phaseBusy?.message)), '...that names the phase and no step to run init or import again');
  leftNothing(inPhase.root, '...and');

  // The busy timeout is 10,000 ms on every connection, so this case waits that long.
  const locked = bareRoot();
  admin.initStore(locked.root);
  const holder = new DatabaseSync(join(locked.root, STORE));
  let lockedFailure = null;
  try {
    holder.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
    lockedFailure = previewFailure(locked, {});
  } finally {
    if (holder.isTransaction) holder.exec('ROLLBACK');
    holder.close();
  }
  eq(lockedFailure?.code, storeDb.STORE_ERRORS.busy, `a busy store at the read of its key throws the busy StoreError before preview writes (${lockedFailure?.message})`);
  ok(!existsSync(join(locked.root, PREVIEW)) && !existsSync(join(locked.root, REPORT)), '...and writes no preview store and no report file');
}

section('preview moves no file to the trash');
{
  eq(trashedNames().join(','), '', 'the trash of this file\'s environment holds no file');
}

}

removeTempFolders();
