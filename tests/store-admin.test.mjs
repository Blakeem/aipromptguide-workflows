// tools/store-admin.mjs: init, check, backup, restore, dump and load of the state store, each refusal and failure,
// and the CLI's usage text and exit codes. Every store lives in a mkdtemp folder under os.tmpdir(), and every trash
// call goes to the Linux backend with an XDG_DATA_HOME in such a folder, so no test reaches the real trash.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, readdirSync, rmSync, writeFileSync,
  writeSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';

const CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
// Imported at run time, so a tree without the tool fails one assertion and not the entire file.
const admin = await import(pathToFileURL(CLI).href).catch((err) => ({ loadError: err }));
const storeDb = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-db.mjs')).href).catch((err) => ({ loadError: err }));

// Months before any run of this file, so a backup the CLI takes at the real time is a day or more later.
const T = Date.UTC(2026, 0, 2, 10, 11, 12, 345);
const DAY = 24 * 60 * 60 * 1000;
const tempRoots = [];

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-admin-'));
  tempRoots.push(folder);
  return folder;
}

const xdgHome = join(tempFolder(), 'xdg');
mkdirSync(xdgHome);
const TRASH_ENV = { AIPG_TRASH_BACKEND: 'xdg', XDG_DATA_HOME: xdgHome };
Object.assign(process.env, TRASH_ENV);
const trashedNames = () => (existsSync(join(xdgHome, 'Trash', 'files')) ? readdirSync(join(xdgHome, 'Trash', 'files')) : []);

function cli(args, env = {}) {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...TRASH_ENV, ...env } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

const lineCount = (text) => text.trim().split('\n').length;

function thrown(fn) {
  try { fn(); return null; } catch (err) { return err; }
}

/** A connection that bypasses the store module, so a test can break what the module would refuse. */
function raw(storePath, fn) {
  const db = new DatabaseSync(storePath);
  try { return fn(db); } finally { db.close(); }
}

function insert(db, table, row) {
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO ${table}(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row));
}

/** A new store under a new root, with rows in project, run, launch, document_body, plan, block, entry and status_event. */
function seededRoot() {
  const root = tempFolder();
  const storePath = admin.initStore(root);
  const db = storeDb.openStore(storePath);
  try {
    storeDb.withWrite(db, (d) => {
      const body = storeDb.storeBody(d, 'a body with a line break\nand text past ASCII: é ☃');
      insert(d, 'project', { project_id: 1, key: 'proj', name: 'Proj', settings_json: '{"a":1}', created_at: T });
      insert(d, 'run', { run_id: 1, project_id: 1, key: 'run-1', run_id_arg: 'run-1', created_at: T });
      insert(d, 'launch', { launch_id: 1, run_id: 1, n: 1, engine: 'develop', reserve_case: 'reserved', target_repo: 'E:/repo', key_secret: 'secret-7f3a', reserved_at: T, created_at: T });
      insert(d, 'plan', { plan_id: 1, project_id: 1, name: 'plan', kind: 'authored', state: 'draft', writer_case: 'none', created_at: T });
      insert(d, 'plan_revision', { plan_revision_id: 1, plan_id: 1, rev: 1, kind: 'draft', goal: 'g', is_ordered: 0, suite: 's', sweep: 'w', preamble_body_id: body.body_id, loaded_by: 'tool', created_at: T });
      insert(d, 'block', { block_id: 1, plan_id: 1, key: 'b1', status: 'done', created_at: T });
      insert(d, 'entry', { entry_id: 1, project_id: 1, plan_id: 1, block_id: 1, key: 'e1', status: 'open', decision: 'ACTIONABLE', source: 'run', writer_case: 'none', held_case: 'none', closed_by_case: 'none', is_placeholder: 0, created_at: T });
      insert(d, 'status_event', { status_event_id: 1, at: T, effective_at: T, subject_table: 'block', subject_id: 1, field: 'status', old_value: 'todo', new_value: 'done', actor: 'tool' });
      insert(d, 'status_event', { status_event_id: 2, at: T, effective_at: T, subject_table: 'entry', subject_id: 1, field: 'plan_id', old_value: null, new_value: '1', actor: 'tool' });
      // A plan writer and a dismissal whose triggers look for the unit_block row, so load must insert it in time.
      insert(d, 'unit', { unit_id: 1, launch_id: 1, key: 'u1', kind: 'block', created_at: T });
      insert(d, 'unit_block', { unit_id: 1, block_id: 1 });
      insert(d, 'dismissal', { dismissal_id: 1, run_id: 1, unit_id: 1, block_id: 1, domain: 'code', kind: 'skipped', gist: 'g', content_key: 'k1', created_at: T });
      d.exec("UPDATE plan SET writer_unit_id = 1, writer_block_id = 1, writer_case = 'linked' WHERE plan_id = 1");
    });
  } finally {
    db.close();
  }
  return { root, storePath };
}

/** Every table's rows as sorted JSON lines, keyed by table, so two stores compare as strings. */
function allRows(storePath) {
  return raw(storePath, (db) => {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all();
    return tables.map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => JSON.stringify(r)).sort().join(' | ')}`);
  });
}

/** Writes 0xab over the root page of document_body, which page 1 does not hold, so the store opens and a read of that table fails. */
function corruptBodyTable(storePath) {
  const { rootpage, pageSize } = raw(storePath, (db) => ({
    rootpage: db.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'document_body'").get().rootpage,
    pageSize: db.prepare('PRAGMA page_size').get().page_size,
  }));
  const fd = openSync(storePath, 'r+');
  try { writeSync(fd, Buffer.alloc(pageSize, 0xab), 0, pageSize, (rootpage - 1) * pageSize); } finally { closeSync(fd); }
}

if (admin.loadError || storeDb.loadError) {
  ok(false, `tools/store-admin.mjs loads (${(admin.loadError ?? storeDb.loadError).message})`);
} else {

section('init creates <root>/aipg-store.db through the store module, prints its path, records the schema hash as its tool version, and refuses a store that exists');
{
  const root = tempFolder();
  const run = cli(['init', '--root', root]);
  const storePath = join(root, 'aipg-store.db');
  eq(run.code, 0, 'init exits 0');
  eq(run.stdout.trim(), storePath, '...and prints the store path');
  const schemaHash = createHash('sha256').update(readFileSync(join(REPO_ROOT, 'tools/store-schema.sql'))).digest('hex');
  const toolVersion = raw(storePath, (db) => db.prepare("SELECT value FROM store_meta WHERE key = 'tool_version'").get()?.value);
  eq(toolVersion, `schema-0-${schemaHash.slice(0, 12)}`, '...and records schema-<number>- and the first 12 hex characters of the schema SHA-256');
  eq(raw(storePath, (db) => db.prepare('PRAGMA journal_mode').get().journal_mode), 'wal', '...and the store is in WAL mode');

  const again = cli(['init', '--root', root]);
  eq(again.code, 1, 'init of a root whose store exists exits 1');
  ok(/already exists/.test(again.stderr) && lineCount(again.stderr) === 1, `...with one line that names the cause (${again.stderr.trim()})`);

  const noFolder = cli(['init', '--root', join(root, 'absent')]);
  eq(noFolder.code, 1, 'init under a root folder that does not exist exits 1');
  ok(/does not exist/.test(noFolder.stderr) && lineCount(noFolder.stderr) === 1, `...with one line that names the cause (${noFolder.stderr.trim()})`);
}

section('every verb other than init and load refuses with one line when the store is missing');
{
  const root = tempFolder();
  const backupFile = join(tempFolder(), 'backup.db');
  writeFileSync(backupFile, 'x');
  for (const args of [['check'], ['backup'], ['backup', '--daily'], ['restore', backupFile], ['dump', join(tempFolder(), 'd')]]) {
    const run = cli([...args, '--root', root]);
    eq(run.code, 1, `${args.join(' ')} with no store exits 1`);
    ok(/No state store exists at/.test(run.stderr) && lineCount(run.stderr) === 1, `...with one line that says no store exists (${run.stderr.trim()})`);
  }
  eq(readdirSync(root).join(','), '', '...and none of them writes into the root');
}

section('check passes a new store and a seeded one, and runs the quick check and the foreign key check');
{
  const fresh = tempFolder();
  admin.initStore(fresh);
  const clean = cli(['check', '--root', fresh]);
  eq(clean.code, 0, 'check of a new store exits 0');
  ok(/passed check/.test(clean.stdout), `...and says it passed (${clean.stdout.trim()})`);
  const { root } = seededRoot();
  eq(admin.checkStore(root).join(' | '), '', 'a seeded store whose covered columns match their newest events, an integer one included, has no problem');

  const fk = seededRoot();
  raw(fk.storePath, (db) => {
    db.exec('PRAGMA foreign_keys = OFF');
    insert(db, 'run', { run_id: 2, project_id: 99, key: 'run-2', run_id_arg: 'run-2', created_at: T });
  });
  const fkRun = cli(['check', '--root', fk.root]);
  eq(fkRun.code, 2, 'check of a store with a broken foreign key exits 2');
  ok(/^foreign key: row 2 of run names a project row that does not exist$/m.test(fkRun.stdout), `...and names the row (${fkRun.stdout.trim()})`);

  const damaged = seededRoot();
  corruptBodyTable(damaged.storePath);
  const quick = admin.checkStore(damaged.root);
  ok(quick.some((line) => line.startsWith('quick_check: ')), `check of a store with a damaged page reports the quick check (${quick.join(' | ')})`);
  ok(quick.includes('foreign key: the check could not run: database disk image is malformed'), '...and a part the damage stops as one line, and check goes on');
  eq(cli(['check', '--root', damaged.root]).code, 2, '...and exits 2');
}

section('check reports each table, index, trigger and view that differs from those of a new store');
{
  const lacks = seededRoot();
  raw(lacks.storePath, (db) => db.exec('DROP TABLE survey_answer'));
  const lacksRun = cli(['check', '--root', lacks.root]);
  eq(lacksRun.code, 2, 'check of a store that lacks a table exits 2');
  ok(/^schema: the store lacks the table survey_answer$/m.test(lacksRun.stdout), `...and reports a table the store lacks (${lacksRun.stdout.trim()})`);

  const { root, storePath } = seededRoot();
  raw(storePath, (db) => db.exec(`ALTER TABLE known_value ADD COLUMN extra TEXT;
    CREATE INDEX extra_index ON project(name); DROP TRIGGER status_event_no_update;
    CREATE VIEW extra_view AS SELECT 1; DROP INDEX status_event_subject`));
  const problems = admin.checkStore(root);
  for (const expected of [
    'schema: the table known_value differs from that of a new store',
    'schema: the store holds the index extra_index, which a new store lacks',
    'schema: the store lacks the trigger status_event_no_update',
    'schema: the store holds the view extra_view, which a new store lacks',
    'schema: the store lacks the index status_event_subject',
  ]) ok(problems.includes(expected), `check reports "${expected}"`);
}

section('check reports a covered column that differs from its newest event, newest by effective_at and then by id');
{
  const { root, storePath } = seededRoot();
  raw(storePath, (db) => db.exec("UPDATE block SET status = 'todo' WHERE block_id = 1"));
  const run = cli(['check', '--root', root]);
  eq(run.code, 2, 'check of a store whose covered column differs from its newest event exits 2');
  ok(run.stdout.includes('history: block 1 holds status "todo", and its newest status_event 1 sets "done"'), `...and names the row, the field, both values and the event (${run.stdout.trim()})`);

  const order = seededRoot();
  raw(order.storePath, (db) => {
    const event = (id, effectiveAt, value) => insert(db, 'status_event', { status_event_id: id, at: T, effective_at: effectiveAt, subject_table: 'block', subject_id: 1, field: 'status', new_value: value, actor: 'tool' });
    event(5, T + 10, 'todo');
    event(4, T + 20, 'parked');
    event(3, T + 20, 'skip');
    db.exec("UPDATE block SET status = 'parked' WHERE block_id = 1");
  });
  eq(admin.checkStore(order.root).join(' | '), '', 'the event with the greatest effective_at wins over one with a greater id');
  raw(order.storePath, (db) => insert(db, 'status_event', { status_event_id: 6, at: T, effective_at: T + 20, subject_table: 'block', subject_id: 1, field: 'status', new_value: 'blocked', actor: 'tool' }));
  ok(admin.checkStore(order.root).some((line) => line.includes('newest status_event 6 sets "blocked"')), 'of two events at the same effective_at, the one with the greater id wins');

  const unnamed = seededRoot();
  raw(unnamed.storePath, (db) => insert(db, 'covered_field', { subject_table: 'project', field: 'no_such_column' }));
  ok(admin.checkStore(unnamed.root).includes('history: the covered field project.no_such_column names no column of the store'), 'a covered field that names no column is reported');
}

section('backup writes a consistent copy with VACUUM INTO under a name that holds the time, and two backups in one millisecond give two files');
{
  const { root, storePath } = seededRoot();
  const run = cli(['backup', '--root', root]);
  eq(run.code, 0, 'backup exits 0');
  const written = run.stdout.trim();
  ok(/[\\/]store-backups[\\/]aipg-store-manual-\d{8}T\d{9}Z\.db$/.test(written), `...and prints a backup path under store-backups that holds the time (${written})`);
  ok(allRows(written).join('\n') === allRows(storePath).join('\n'), '...whose rows equal the store\'s');
  eq(thrown(() => storeDb.openStore(written, { readOnly: true }).close())?.message ?? null, null, '...and the store module opens it as a state store');

  const first = admin.backupStore(root, { now: T });
  const second = admin.backupStore(root, { now: T });
  ok(first.written !== second.written && existsSync(first.written) && existsSync(second.written), `two backups in one millisecond give two files (${first.written}, ${second.written})`);
  ok(first.written.endsWith('aipg-store-manual-20260102T101112345Z.db') && second.written.endsWith('aipg-store-manual-20260102T101112345Z-1.db'), '...both named by that time, the second with a counter');

  const damaged = seededRoot();
  corruptBodyTable(damaged.storePath);
  const failure = thrown(() => admin.backupStore(damaged.root, { now: T }));
  ok(failure !== null, `a backup whose VACUUM INTO fails throws (${failure?.message})`);
  eq(readdirSync(join(damaged.root, 'store-backups')).join(','), '', '...and leaves no file in store-backups');
}

section('backup --daily writes one only when the newest daily backup is older than 24 hours, and then keeps the seven newest daily backups');
{
  const { root } = seededRoot();
  const folder = join(root, 'store-backups');
  mkdirSync(folder);
  const stamp = (time) => new Date(time).toISOString().replace(/[-:.]/g, '');
  const olds = [9, 8, 7, 6, 5, 4, 3, 2].map((days) => join(folder, `aipg-store-daily-${stamp(T - days * DAY)}.db`));
  for (const file of olds) writeFileSync(file, 'x');
  const manual = join(folder, `aipg-store-manual-${stamp(T - 30 * DAY)}.db`);
  writeFileSync(manual, 'x');
  const unfinished = join(folder, `aipg-store-daily-${stamp(T - 1000)}.db`);
  writeFileSync(unfinished, '');

  const result = admin.backupStore(root, { daily: true, now: T });
  eq(result.written, join(folder, `aipg-store-daily-${stamp(T)}.db`), 'a daily backup is written when the newest daily one is two days old, and an empty file does not count as one');
  eq(result.trashed.join(','), olds.slice(0, 2).join(','), '...and the two oldest of the nine daily backups go to the trash');
  ok(olds.slice(2).every((file) => existsSync(file)) && existsSync(result.written), '...and the seven newest stay');
  ok(existsSync(manual), '...and a manual backup older than all of them stays');
  ok(trashedNames().some((name) => name.startsWith(`aipg-store-daily-${stamp(T - 9 * DAY)}`)), '...through tools/trash.mjs, whose trash holds the oldest');

  const skipped = admin.backupStore(root, { daily: true, now: T + DAY });
  eq(skipped.written, null, 'no daily backup is written when the newest is exactly 24 hours old');
  eq(skipped.skippedFor, result.written, '...and the result names that newest backup');
  const later = admin.backupStore(root, { daily: true, now: T + DAY + 1 });
  ok(later.written !== null, 'a daily backup is written once the newest is more than 24 hours old');
  const run = cli(['backup', '--daily', '--root', root]);
  eq(run.code, 0, 'backup --daily from the CLI exits 0');
  ok(/aipg-store-daily-\d{8}T\d{9}Z\.db$/m.test(run.stdout.split('\n')[0]), `...and writes one, since the newest daily backup is older than 24 hours now (${run.stdout.trim()})`);
  const skipRun = cli(['backup', '--daily', '--root', root]);
  ok(skipRun.code === 0 && /^No daily backup was written, since .* is not older than 24 hours\.$/.test(skipRun.stdout.trim()), `...and a second run right after it writes none and says why (${skipRun.stdout.trim()})`);

  const refusing = seededRoot();
  const refusingFolder = join(refusing.root, 'store-backups');
  mkdirSync(refusingFolder);
  for (let days = 2; days < 10; days++) writeFileSync(join(refusingFolder, `aipg-store-daily-${stamp(T - days * DAY)}.db`), 'x');
  const notAFolder = join(tempFolder(), 'data-file');
  writeFileSync(notAFolder, 'x');
  process.env.XDG_DATA_HOME = notAFolder;
  const failure = thrown(() => admin.backupStore(refusing.root, { daily: true, now: T }));
  process.env.XDG_DATA_HOME = xdgHome;
  ok(/was written, and the old daily backup .* could not be moved to the trash/.test(String(failure?.message)), `a trash refusal while it prunes names the written backup and the one left (${failure?.message})`);

  const crashed = seededRoot();
  const crashedFolder = join(crashed.root, 'store-backups');
  mkdirSync(crashedFolder);
  const staleEmpty = join(crashedFolder, `aipg-store-daily-${stamp(T - DAY - 1)}.db`);
  const freshEmpty = join(crashedFolder, `aipg-store-daily-${stamp(T - DAY)}.db`);
  writeFileSync(staleEmpty, '');
  writeFileSync(freshEmpty, '');
  const pruned = admin.backupStore(crashed.root, { daily: true, now: T });
  eq(pruned.trashed.join(','), staleEmpty, 'an empty daily file that an unfinished backup left goes to the trash once it is older than 24 hours');
  ok(existsSync(freshEmpty) && existsSync(pruned.written), '...and a newer empty one and the new backup stay');
}

section('restore replaces the store with a backup, beside a stale -wal file, and the store then opens, passes check and is in WAL mode');
{
  const { root, storePath } = seededRoot();
  const backup = admin.backupStore(root, { now: T }).written;
  const db = storeDb.openStore(storePath);
  storeDb.withWrite(db, (d) => insert(d, 'project', { project_id: 2, key: 'later', name: 'later', settings_json: '{}', created_at: T }));
  const staleWal = readFileSync(`${storePath}-wal`);
  db.close();
  writeFileSync(`${storePath}-wal`, staleWal);
  writeFileSync(`${storePath}-shm`, Buffer.alloc(32768, 0));

  const trashedBefore = trashedNames().length;
  const run = cli(['restore', backup, '--root', root]);
  eq(run.code, 0, `restore beside a stale -wal file exits 0 (${run.stderr.trim()})`);
  eq(run.stdout.trim(), storePath, '...and prints the store path');
  const check = cli(['check', '--root', root]);
  eq(check.code, 0, `...and check passes after it (${check.stdout.trim()})`);
  eq(raw(storePath, (d) => d.prepare('PRAGMA journal_mode').get().journal_mode), 'wal', '...and the store is in WAL mode');
  eq(raw(storePath, (d) => d.prepare('SELECT count(*) AS n FROM project').get().n), 1, '...and holds the backup\'s rows, not the row written after it');
  eq(trashedNames().length - trashedBefore, 3, '...and the store, its -wal and its -shm went to the trash');
  ok(readdirSync(root).every((name) => !name.includes('.restoring-')), '...and no temporary file is left');

  chmodSync(backup, 0o444);
  const readOnly = cli(['restore', backup, '--root', root]);
  eq(readOnly.code, 0, `restore of a read-only backup exits 0 (${readOnly.stderr.trim()})`);
  eq(admin.checkStore(root).join(' | '), '', '...and the store passes check');
  eq(raw(storePath, (d) => d.prepare('PRAGMA journal_mode').get().journal_mode), 'wal', '...and is in WAL mode');
  chmodSync(backup, 0o644);
}

section('restore refuses a missing backup, the live store itself, a file that is no state store, a damaged store, stops with the store in place when the trash refuses, and names the trashed store when the placement fails');
{
  const { root, storePath } = seededRoot();
  const refusal = (args, pattern, label, env) => {
    const run = cli(['restore', ...args, '--root', root], env);
    eq(run.code, 1, `${label} exits 1`);
    ok(pattern.test(run.stderr) && lineCount(run.stderr) === 1, `...with one line that names the cause (${run.stderr.trim()})`);
    ok(readdirSync(root).every((name) => !name.includes('.restoring-')), '...and leaves no temporary file');
  };
  refusal([join(root, 'absent.db')], /does not exist or is no file/, 'restore of a missing backup');
  refusal([storePath], /is the live store itself/, 'restore of the live store onto itself');
  const walBackup = admin.backupStore(root, { now: T - DAY }).written;
  writeFileSync(`${walBackup}-wal`, 'frames');
  refusal([walBackup], /has a non-empty .*-wal beside it/, 'restore of a backup with a non-empty -wal beside it');
  const textFile = join(tempFolder(), 'notes.db');
  writeFileSync(textFile, 'not a database, only text that is long enough to fill a header '.repeat(4));
  refusal([textFile], /was not restored: .*is not a state store/, 'restore of a file that is no state store');
  const damaged = seededRoot();
  corruptBodyTable(damaged.storePath);
  refusal([damaged.storePath], /was not restored: .*is a damaged state store/, 'restore of a damaged store');

  const backup = admin.backupStore(root, { now: T }).written;
  const readOnlyCopy = join(tempFolder(), 'read-only.db');
  cpSync(backup, readOnlyCopy);
  chmodSync(readOnlyCopy, 0o444);
  let readOnlyEnforced = true;
  try { closeSync(openSync(readOnlyCopy, 'r+')); readOnlyEnforced = false; } catch { /* read-only is honored here */ }
  if (readOnlyEnforced) {
    const prepared = thrown(() => storeDb.prepareStoreCopy(readOnlyCopy));
    eq(prepared?.code, storeDb.STORE_ERRORS?.openFailed, 'prepareStoreCopy of a read-only copy, which cannot take WAL mode, fails with the open-failed code');
    ok(/could not be readied/.test(String(prepared?.message)) && !existsSync(readOnlyCopy), `...names the cause and removes the copy (${prepared?.message})`);
  } else {
    ok(true, 'this user can write a read-only file, so prepareStoreCopy\'s refusal of one is not observable here');
  }

  const notAFolder = join(tempFolder(), 'data-file');
  writeFileSync(notAFolder, 'x');
  refusal([backup], /restore stopped before it placed .*nothing was moved/, 'restore whose trash refuses the live store', { XDG_DATA_HOME: notAFolder });
  eq(admin.checkStore(root).join(' | '), '', '...and the live store stays in place and passes check');

  const live = seededRoot();
  const copy = `${live.storePath}.restoring-test`;
  cpSync(admin.backupStore(live.root, { now: T }).written, copy);
  writeFileSync(`${copy}-wal`, 'frames');
  const trashedBefore = trashedNames().length;
  const stopped = thrown(() => admin.swapInStore(copy, live.storePath, 'backup.db'));
  ok(/^The restore stopped before it placed backup\.db, and .*aipg-store\.db.* already in the trash: SQLite left .* backup\.db is unchanged\. Move th(at file|ose files) back from the trash, then run the same restore again\.$/.test(String(stopped?.message)), `a placement that fails after the live store went to the trash names the trashed store and how to recover (${stopped?.message})`);
  ok(!existsSync(live.storePath) && trashedNames().length > trashedBefore, '...and the live store is in the trash');
  ok(!existsSync(copy) && !existsSync(`${copy}-wal`), '...and the copy and its side file are removed');
}

section('dump writes every table as JSON Lines and a manifest, and load builds a new store that holds the same rows, key_secret included, and passes check');
{
  const { root, storePath } = seededRoot();
  // Past the 1 MiB chunk a dump file is written in, so document_body.jsonl takes more than one write.
  const bigDb = storeDb.openStore(storePath);
  storeDb.withWrite(bigDb, (d) => storeDb.storeBody(d, 'long body line '.repeat(80_000)));
  bigDb.close();
  const dumpFolder = join(tempFolder(), 'dump');
  const run = cli(['dump', dumpFolder, '--root', root]);
  eq(run.code, 0, `dump exits 0 (${run.stderr.trim()})`);
  const manifest = JSON.parse(readFileSync(join(dumpFolder, 'manifest.json'), 'utf8'));
  eq(manifest.schemaVersion, 0, 'the manifest holds the schema number');
  const tableCount = raw(storePath, (db) => db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%'").get().n);
  eq(Object.keys(manifest.tables).length, tableCount, '...and a row count for every table');
  ok(Object.keys(manifest.tables).every((table) => existsSync(join(dumpFolder, `${table}.jsonl`))), '...and every table has its JSON Lines file');
  eq(manifest.tables.launch, 1, '...and the launch count is 1');
  ok(readFileSync(join(dumpFolder, 'launch.jsonl'), 'utf8').includes('"key_secret":"secret-7f3a"'), 'launch.jsonl holds key_secret');

  const loadRoot = tempFolder();
  const load = cli(['load', dumpFolder, '--root', loadRoot]);
  eq(load.code, 0, `load exits 0 (${load.stderr.trim()})`);
  eq(load.stdout.trim(), join(loadRoot, 'aipg-store.db'), '...and prints the new store path');
  const before = allRows(storePath);
  const after = allRows(join(loadRoot, 'aipg-store.db'));
  eq(after.length, before.length, 'the loaded store has as many tables');
  for (const table of ['project', 'run', 'launch', 'document_body', 'status_event', 'store_meta', 'block_status']) {
    eq(after.find((line) => line.startsWith(`${table}: `)), before.find((line) => line.startsWith(`${table}: `)), `...and the same ${table} rows`);
  }
  ok(after.join('\n') === before.join('\n'), '...and every table\'s rows are equal');
  eq(cli(['check', '--root', loadRoot]).code, 0, '...and it passes check');
  eq(raw(join(loadRoot, 'aipg-store.db'), (db) => db.prepare('PRAGMA journal_mode').get().journal_mode), 'wal', '...and is in WAL mode');
  ok(readdirSync(loadRoot).every((name) => !name.includes('.loading-')), '...and no temporary file is left');

  // A row past the 1 MiB chunk load reads in, with a 3-byte character whose first byte ends the first chunk.
  const longRow = join(tempFolder(), 'dump-long-row');
  cpSync(dumpFolder, longRow, { recursive: true });
  const prefix = '{"project_id":1,"key":"proj","name":"';
  const longName = `${'n'.repeat((1 << 20) - 1 - Buffer.byteLength(prefix))}☃ end`;
  writeFileSync(join(longRow, 'project.jsonl'), `${JSON.stringify({ project_id: 1, key: 'proj', name: longName, settings_json: '{"a":1}', created_at: T })}\n`);
  const longRoot = tempFolder();
  const longLoad = cli(['load', longRow, '--root', longRoot]);
  eq(longLoad.code, 0, `load of a row longer than one read chunk exits 0 (${longLoad.stderr.trim()})`);
  ok(raw(join(longRoot, 'aipg-store.db'), (db) => db.prepare('SELECT name FROM project').get().name) === longName, '...and a character that the chunk boundary splits arrives intact');
}

section('dump refuses a folder that holds any file or is a file');
{
  const { root } = seededRoot();
  const full = tempFolder();
  writeFileSync(join(full, 'other.txt'), 'x');
  const fullRun = cli(['dump', full, '--root', root]);
  eq(fullRun.code, 1, 'dump into a folder that holds a file exits 1');
  ok(/already holds files/.test(fullRun.stderr) && lineCount(fullRun.stderr) === 1, `...with one line that names the cause (${fullRun.stderr.trim()})`);
  eq(readdirSync(full).join(','), 'other.txt', '...and writes nothing there');
  const fileRun = cli(['dump', join(full, 'other.txt'), '--root', root]);
  eq(fileRun.code, 1, 'dump into a path that is a file exits 1');
  ok(/is a file/.test(fileRun.stderr), `...with a line that names the cause (${fileRun.stderr.trim()})`);
}

section('load refuses a store that exists, a missing or broken manifest, another schema number, other tables, a row count that differs, and rows the store refuses, and loads a last line with no line break');
{
  const { root } = seededRoot();
  const good = join(tempFolder(), 'dump');
  admin.dumpStore(root, good);
  const loadRoot = tempFolder();
  let n = 0;
  const variant = (mutate) => {
    const folder = join(tempFolder(), `dump-${n++}`);
    cpSync(good, folder, { recursive: true });
    mutate(folder);
    return folder;
  };
  const editManifest = (folder, edit) => {
    const file = join(folder, 'manifest.json');
    writeFileSync(file, JSON.stringify(edit(JSON.parse(readFileSync(file, 'utf8')))));
  };
  const editLines = (folder, table, edit) => {
    const file = join(folder, `${table}.jsonl`);
    writeFileSync(file, edit(readFileSync(file, 'utf8')));
  };
  const refusal = (folder, pattern, label, targetRoot = loadRoot) => {
    const run = cli(['load', folder, '--root', targetRoot]);
    eq(run.code, 1, `load of ${label} exits 1`);
    ok(pattern.test(run.stderr) && lineCount(run.stderr) === 1, `...with one line that names the cause (${run.stderr.trim()})`);
    if (targetRoot === loadRoot) eq(readdirSync(loadRoot).join(','), '', '...and leaves no file in the root');
  };

  refusal(good, /The dump was not loaded, since .*aipg-store\.db.* already exists?\./, 'a dump into a root whose store exists', root);
  refusal(variant((f) => rmSync(join(f, 'manifest.json'))), /holds no manifest\.json/, 'a dump with no manifest');
  refusal(variant((f) => writeFileSync(join(f, 'manifest.json'), '{')), /manifest\.json is no JSON/, 'a manifest that is no JSON');
  refusal(variant((f) => editManifest(f, (m) => ({ ...m, tables: [] }))), /no "tables" object/, 'a manifest with no tables object');
  refusal(variant((f) => editManifest(f, (m) => ({ ...m, schemaVersion: 1 }))), /schema number 1, and this tool loads schema number 0/, 'a dump of another schema number');
  refusal(variant((f) => editManifest(f, (m) => { delete m.tables.migration; m.tables.extra = 0; return m; })), /missing migration, extra extra/, 'a dump whose tables differ');
  refusal(variant((f) => rmSync(join(f, 'migration.jsonl'))), /has no migration\.jsonl/, 'a dump that lacks a table file');
  refusal(variant((f) => editManifest(f, (m) => ({ ...m, tables: { ...m.tables, project: 5 } }))), /project\.jsonl holds 1 rows, and manifest\.json says 5/, 'a dump whose row count differs from the manifest');
  refusal(variant((f) => { editLines(f, 'project', (t) => `${t}garbage\n`); editManifest(f, (m) => ({ ...m, tables: { ...m.tables, project: 2 } })); }), /line 2 is no JSON/, 'a line that is no JSON');
  refusal(variant((f) => editLines(f, 'project', () => '{"project_id":1}\n')), /line 1 is no row with the columns/, 'a row with other columns');
  refusal(variant((f) => editLines(f, 'project', (t) => t.replace(/"created_at":\d+/, '"created_at":"soon"'))), /line 1 was refused/, 'a row the store refuses');
  refusal(variant((f) => editLines(f, 'plan_revision', (t) => t.replace('"preamble_body_id":1', '"preamble_body_id":99'))), /was not loaded: .*FOREIGN KEY/, 'rows that break a foreign key');
  refusal(variant((f) => { editLines(f, 'unit_block', () => ''); editManifest(f, (m) => ({ ...m, tables: { ...m.tables, unit_block: 0 } })); }), /line 1 was refused: dismissal: .*no member of the unit/, 'rows that break a pair a trigger keeps');

  const twoProjects = seededRoot();
  raw(twoProjects.storePath, (db) => {
    insert(db, 'project', { project_id: 2, key: 'other', name: 'Other', settings_json: '{}', created_at: T });
    insert(db, 'run', { run_id: 2, project_id: 2, key: 'run-2', run_id_arg: 'run-2', created_at: T });
    insert(db, 'launch', { launch_id: 2, run_id: 2, n: 1, engine: 'develop', reserve_case: 'reserved', target_repo: 'E:/other', key_secret: 's2', reserved_at: T, created_at: T });
    insert(db, 'launch_plan', { launch_id: 1, plan_id: 1, read_revision_id: 1 });
  });
  const crossProject = join(tempFolder(), 'dump-cross-project');
  admin.dumpStore(twoProjects.root, crossProject);
  editLines(crossProject, 'launch_plan', (t) => t.replace('"launch_id":1', '"launch_id":2'));
  refusal(crossProject, /holds a launch_plan row that the store refuses: launch_plan: the launch and the plan belong to different projects/, 'a launch_plan row whose launch and plan belong to different projects, which the schema creates before launch and run');

  const noFinalBreak = variant((f) => editLines(f, 'status_event', (t) => t.replace(/\n$/, '')));
  ok(!readFileSync(join(noFinalBreak, 'status_event.jsonl'), 'utf8').endsWith('\n'), 'a status_event.jsonl with two rows and no final line break');
  const noBreakRoot = tempFolder();
  const noBreakLoad = cli(['load', noFinalBreak, '--root', noBreakRoot]);
  eq(noBreakLoad.code, 0, `...loads with exit 0 (${noBreakLoad.stderr.trim()})`);
  const statusRows = (storePath) => allRows(storePath).find((line) => line.startsWith('status_event: '));
  eq(statusRows(join(noBreakRoot, 'aipg-store.db')), statusRows(join(root, 'aipg-store.db')), '...and the loaded status_event rows equal the dumped ones');
}

section('the CLI prints its usage for --help and refuses an unknown verb or argument with that text');
{
  const help = cli(['--help']);
  eq(help.code, 0, '--help exits 0');
  for (const verb of ['init --root <root>', 'check --root <root>', 'backup --root <root> [--daily]', 'restore <backup file> --root <root>', 'dump <folder> --root <root>', 'load <folder> --root <root>']) {
    ok(help.stdout.includes(verb), `...and prints "${verb}"`);
  }
  ok(/exit: 0 done, 1 refused or failed, 2 check found problems, 3 the store was busy/.test(help.stdout), '...and the exit codes');
  for (const [args, pattern] of [
    [[], /no verb given/],
    [['bogus', '--root', 'x'], /unknown verb bogus/],
    [['check', '--root', 'x', '--daily'], /unknown argument --daily for check/],
    [['check'], /check needs --root <root>/],
    [['check', '--root'], /--root needs a folder/],
    [['restore', '--root', 'x'], /restore takes 1 argument besides --root, and got 0/],
    [['init', 'extra', '--root', 'x'], /init takes 0 arguments besides --root, and got 1/],
  ]) {
    const run = cli(args);
    eq(run.code, 1, `"${args.join(' ')}" exits 1`);
    ok(pattern.test(run.stderr) && run.stderr.includes('usage: node tools/store-admin.mjs'), `...with its cause and the usage text (${run.stderr.split('\n')[0]})`);
  }
}

section('a busy store exits with a code of its own and a line that says to run the command again');
{
  const { root, storePath } = seededRoot();
  // The busy timeout is 10,000 ms on every connection, so this case waits that long.
  const holder = new DatabaseSync(storePath);
  holder.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
  const run = cli(['check', '--root', root]);
  holder.exec('ROLLBACK');
  holder.close();
  eq(run.code, 3, 'check of a store another connection locks past the busy timeout exits 3');
  ok(/Run the same command again/.test(run.stderr) && lineCount(run.stderr) === 1, `...with one line that says to run it again (${run.stderr.trim()})`);
}

section('a store that turns busy after check opened it fails as busy, and is no problem line of a check part');
{
  const { storePath } = seededRoot();
  const holder = new DatabaseSync(storePath);
  // A raw connection has no busy timeout, so its statements fail at once while the holder keeps its exclusive lock.
  const late = new DatabaseSync(storePath, { readOnly: true });
  let partFailure = null;
  let quickFailure = null;
  try {
    holder.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
    partFailure = thrown(() => admin.checkPart('history', () => late.prepare('SELECT count(*) FROM block').get()));
    quickFailure = thrown(() => storeDb.quickCheck(late));
  } finally {
    if (holder.isTransaction) holder.exec('ROLLBACK');
    holder.close();
    late.close();
  }
  eq(partFailure?.code, storeDb.STORE_ERRORS.busy, `a check part whose statement meets a busy store throws the busy error (${partFailure?.message})`);
  eq(quickFailure?.code, storeDb.STORE_ERRORS.busy, `quickCheck of a busy store throws the busy error (${quickFailure?.message})`);
  eq(admin.checkPart('schema', () => { throw new Error('boom'); }).join(' | '), 'schema: the check could not run: boom', 'a check part that throws another error gives one problem line');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
