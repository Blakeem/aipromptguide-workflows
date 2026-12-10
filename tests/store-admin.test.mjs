// tools/store-admin.mjs: init, check, backup, restore, dump, load and migrate of the state store, each refusal and
// failure, and the CLI's usage text and exit codes. The migrate cases carry their own fixture migrations and schema
// sources. Every store lives in a mkdtemp folder under os.tmpdir(), and every trash call goes to the Linux backend
// with an XDG_DATA_HOME in such a folder, so no test reaches the real trash.
import { spawn, spawnSync } from 'node:child_process';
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

/** What `fn` returns, or the error it throws, so a tree that lacks an export fails the assertions that read it and not the entire file. */
function resultOf(fn) {
  try { return fn(); } catch (err) { return err; }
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

section('every verb other than init, load, preview and move refuses with one line when the store is missing');
{
  const root = tempFolder();
  const backupFile = join(tempFolder(), 'backup.db');
  writeFileSync(backupFile, 'x');
  for (const args of [['check'], ['backup'], ['backup', '--daily'], ['restore', backupFile], ['dump', join(tempFolder(), 'd')], ['migrate']]) {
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

  const noMigrations = seededRoot();
  raw(noMigrations.storePath, (db) => db.exec('DROP TABLE migration'));
  const noMigrationsCheck = cli(['check', '--root', noMigrations.root]);
  eq(noMigrationsCheck.code, 2, `check of a store that lacks its migration table exits 2 (${noMigrationsCheck.stderr.trim()})`);
  ok(/^schema: the store lacks the table migration$/m.test(noMigrationsCheck.stdout), `...and reports that table (${noMigrationsCheck.stdout.trim()})`);
  for (const args of [['backup'], ['dump', join(tempFolder(), 'd')], ['migrate']]) {
    const run = cli([...args, '--root', noMigrations.root]);
    eq(run.code, 1, `${args[0]} of a store that lacks its migration table exits 1`);
    eq(run.stderr.trim(), "store-admin: The state store's migration table cannot be read, so its migrations cannot be compared with this tool's list: no such table: migration", '...with one line that names the table and the cause');
  }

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

  const gone = seededRoot();
  const goneEvent = (db, id, effectiveAt, value) => insert(db, 'status_event', { status_event_id: id, at: T, effective_at: effectiveAt,
    subject_table: 'entry', subject_id: 1, field: 'gone_at', new_value: value, actor: 'tool' });
  raw(gone.storePath, (db) => {
    db.exec(`UPDATE entry SET gone_at = ${T + 10} WHERE entry_id = 1`);
    goneEvent(db, 3, T + 10, String(T + 10));
  });
  eq(admin.checkStore(gone.root).join(' | '), '', 'an entry marked gone with a gone_at event of its time passes check');
  raw(gone.storePath, (db) => {
    db.exec('UPDATE entry SET gone_at = NULL WHERE entry_id = 1');
    goneEvent(db, 4, T + 20, null);
  });
  eq(admin.checkStore(gone.root).join(' | '), '', '...and so does its return with a newer gone_at event whose new_value is null');
  raw(gone.storePath, (db) => db.exec(`UPDATE entry SET gone_at = ${T + 30} WHERE entry_id = 1`));
  ok(admin.checkStore(gone.root).includes(`history: entry 1 holds gone_at "${T + 30}", and its newest status_event 4 sets null`),
    '...and a gone mark with no event on that returned entry is reported');

  const unnamed = seededRoot();
  raw(unnamed.storePath, (db) => insert(db, 'covered_field', { subject_table: 'project', field: 'no_such_column' }));
  ok(admin.checkStore(unnamed.root).includes('history: the covered field project.no_such_column names no column of the store'), 'a covered field that names no column is reported');
}

section('check reports each pair a trigger keeps and each link between two projects or two runs that the rows break');
{
  const pairOrLink = (lines) => lines.filter((line) => /^(pair|link): /.test(line)).join(' | ');
  // A second project with a plan, a block, a run, a launch and a launch document, for rows of project 1 to point at.
  const otherProject = (db) => db.exec(`
    INSERT INTO project(project_id, key, name, settings_json, created_at) VALUES (2, 'other', 'Other', '{}', ${T});
    INSERT INTO plan(plan_id, project_id, name, kind, state, writer_case, created_at) VALUES (2, 2, 'plan-2', 'authored', 'draft', 'none', ${T});
    INSERT INTO block(block_id, plan_id, key, status, created_at) VALUES (2, 2, 'b2', 'todo', ${T});
    INSERT INTO run(run_id, project_id, key, run_id_arg, created_at) VALUES (2, 2, 'run-2', 'run-2', ${T});
    INSERT INTO launch(launch_id, run_id, n, reserve_case, created_at) VALUES (2, 2, 1, 'imported', ${T});
    INSERT INTO document_body(body_id, sha256, bytes, text, created_at) VALUES (99, 'dd', 0, '', ${T});
    INSERT INTO document(document_id, project_id, launch_id, part, kind, seq, format, body_id, is_current, scope_case, created_at)
      VALUES (2, 2, 2, '', 'digest', 1, 'md', 99, 1, 'launch', ${T});`);

  const clean = seededRoot();
  raw(clean.storePath, otherProject);
  eq(pairOrLink(admin.checkStore(clean.root)), '', 'a store whose links no row fills across projects or runs has no pair or link line');

  const pair = seededRoot();
  raw(pair.storePath, (db) => {
    otherProject(db);
    const trigger = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'trigger' AND name = 'unit_block_project_insert'").get().sql;
    db.exec('DROP TRIGGER unit_block_project_insert; INSERT INTO unit_block(unit_id, block_id) VALUES (1, 2)');
    db.exec(trigger);
  });
  eq(admin.checkStore(pair.root).join(' | '), 'pair: unit_block_project_insert: 1 row breaks the pair', 'a row that breaks the pair of a trigger made again after it gives one pair line');

  const link = seededRoot();
  raw(link.storePath, (db) => {
    otherProject(db);
    db.exec("INSERT INTO launch_input(launch_id, name, document_id) VALUES (1, 'a', 2), (1, 'b', 2)");
  });
  eq(admin.checkStore(link.root).join(' | '), 'link: launch_input.document_id: 2 rows tie two projects | link: launch_input.document_id: 2 rows tie two runs',
    'rows that link two projects and two runs give the projects line and the runs line of their link');
  const linkRun = cli(['check', '--root', link.root]);
  eq(linkRun.code, 2, '...and check exits 2');

  const held = seededRoot();
  raw(held.storePath, (db) => {
    otherProject(db);
    db.exec("UPDATE entry SET held_for_block_id = 2, held_case = 'linked' WHERE entry_id = 1");
  });
  eq(admin.checkStore(held.root).join(' | '), 'link: entry.held_for_block_id: 1 row ties two projects', 'one row that links two projects gives one line of one row');

  const noPairTable = seededRoot();
  raw(noPairTable.storePath, (db) => db.exec('DROP TABLE unit_block'));
  ok(admin.checkStore(noPairTable.root).includes('pair: the check could not run: no such table: unit_block'), 'a pair query that fails gives one line of the pair part');
  const noLinkTable = seededRoot();
  raw(noLinkTable.storePath, (db) => db.exec('DROP TABLE launch_input'));
  ok(admin.checkStore(noLinkTable.root).includes('link: the check could not run: no such table: launch_input'), '...and a link query that fails one line of the link part');
}

section('load takes the dump of a store whose revision holds an entry that moved to another plan');
{
  const { root, storePath } = seededRoot();
  raw(storePath, (db) => db.exec(`
    INSERT INTO plan(plan_id, project_id, name, kind, state, writer_case, created_at) VALUES (2, 1, 'plan-2', 'authored', 'draft', 'none', ${T});
    INSERT INTO block(block_id, plan_id, key, status, created_at) VALUES (2, 2, 'b2', 'todo', ${T});
    INSERT INTO entry_revision(entry_revision_id, entry_id, n, title, what_body_id, actor, created_at) VALUES (1, 1, 1, 't', 1, 'tool', ${T});
    INSERT INTO revision_entry(plan_revision_id, entry_revision_id, block_id, position) VALUES (1, 1, 1, 1);
    UPDATE entry SET plan_id = 2, block_id = 2 WHERE entry_id = 1;
    INSERT INTO status_event(status_event_id, at, effective_at, subject_table, subject_id, field, old_value, new_value, actor)
      VALUES (3, ${T + 1}, ${T + 1}, 'entry', 1, 'plan_id', '1', '2', 'tool');`));
  const dumpFolder = join(tempFolder(), 'dump');
  admin.dumpStore(root, dumpFolder);
  const loadRoot = tempFolder();
  const load = cli(['load', dumpFolder, '--root', loadRoot]);
  eq(load.code, 0, `load exits 0 (${load.stderr.trim()})`);
  const loaded = resultOf(() => admin.checkStore(loadRoot));
  eq(Array.isArray(loaded) ? loaded.join(' | ') : loaded.message, '', '...and the loaded store passes check');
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
  const refusingEmpty = seededRoot();
  const refusingEmptyFolder = join(refusingEmpty.root, 'store-backups');
  mkdirSync(refusingEmptyFolder);
  writeFileSync(join(refusingEmptyFolder, `aipg-store-manual-${stamp(T - 2 * DAY)}.db`), '');
  process.env.XDG_DATA_HOME = notAFolder;
  const emptyFailure = thrown(() => admin.backupStore(refusingEmpty.root, { daily: true, now: T }));
  process.env.XDG_DATA_HOME = xdgHome;
  ok(/was written, and the empty manual backup file .* could not be moved to the trash/.test(String(emptyFailure?.message)), `...and a refusal for an empty file names its kind (${emptyFailure?.message})`);

  const crashed = seededRoot();
  const crashedFolder = join(crashed.root, 'store-backups');
  mkdirSync(crashedFolder);
  const staleManual = join(crashedFolder, `aipg-store-manual-${stamp(T - 3 * DAY)}.db`);
  const staleMigrate = join(crashedFolder, `aipg-store-migrate-${stamp(T - 2 * DAY)}.db`);
  const staleEmpty = join(crashedFolder, `aipg-store-daily-${stamp(T - DAY - 1)}.db`);
  const freshEmpty = join(crashedFolder, `aipg-store-daily-${stamp(T - DAY)}.db`);
  const freshManual = join(crashedFolder, `aipg-store-manual-${stamp(T - DAY)}.db`);
  const completeMigrate = join(crashedFolder, `aipg-store-migrate-${stamp(T - 5 * DAY)}.db`);
  for (const file of [staleManual, staleMigrate, staleEmpty, freshEmpty, freshManual]) writeFileSync(file, '');
  writeFileSync(completeMigrate, 'x');
  const pruned = admin.backupStore(crashed.root, { daily: true, now: T });
  eq(pruned.trashed.join(','), [staleManual, staleMigrate, staleEmpty].join(','), 'an empty file of each kind that an unfinished backup left goes to the trash once it is older than 24 hours');
  ok([freshEmpty, freshManual, completeMigrate, pruned.written].every((file) => existsSync(file)), '...and a newer empty one, a complete migrate backup and the new backup stay');
  const manualOnly = admin.backupStore(crashed.root, { now: T + 3 * DAY });
  eq(manualOnly.trashed.join(','), '', 'a backup without --daily moves no file to the trash');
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
  // Rows that fill the launch, workflow run, execution, document and import columns, so each one round-trips.
  storeDb.withWrite(bigDb, (d) => {
    const body = storeDb.storeBody(d, 'an imported file').body_id;
    insert(d, 'import_source', { import_source_id: 1, path: 'backlog/a.md', sha256: 'aa', body_id: body, imported_at: T, importer_version: 'i1' });
    insert(d, 'launch', { launch_id: 2, run_id: 1, n: 0, reserve_case: 'imported', created_at: T });
    insert(d, 'workflow_run', { workflow_run_id: 1, launch_id: 2, wf_id: 'wf-1', engine: 'develop', target_repo: 'E:/repo', was_resumed: 1, record_sha256: 'bb', ingest_fault: 'f', created_at: T });
    insert(d, 'workflow_run', { workflow_run_id: 2, launch_id: 2, wf_id: 'wf-2', engine: 'refine', was_resumed: 0, created_at: T });
    insert(d, 'agent_call', { agent_call_id: 1, launch_id: 2, role: 'developer', part: '', scope_case: 'launch', created_at: T });
    insert(d, 'agent_execution', { agent_execution_id: 1, agent_call_id: 1, workflow_run_id: 1, runtime_agent_id: 'agent-a', label: 'dev', speed: 'mixed', service_tier: 'standard', state: 'done', is_cached: 0, usage_source: 'transcript', input_tokens: 1, output_tokens: 2, cache_read_tokens: 3, cache_write_5m_tokens: 4, cache_write_1h_tokens: 5, thinking_tokens: 1, web_search_requests: 0, web_fetch_requests: 1, turns: 2, partial_messages: 1, created_at: T });
    insert(d, 'agent_execution', { agent_execution_id: 2, agent_call_id: 1, workflow_run_id: 1, progress_index: 4, label: 'dev', state: 'start', is_cached: 0, usage_source: 'none', created_at: T });
    insert(d, 'document', { document_id: 1, project_id: 1, run_id: 1, part: '', kind: 'ledger', seq: 1, format: 'md', body_id: body, is_current: 1, scope_case: 'run', created_at: T });
    d.exec(`UPDATE entry SET keys_json = '{"category":"bug"}' WHERE entry_id = 1`);
    d.prepare("UPDATE plan SET source = 'store', working_body_id = ?, file_synced_at = ? WHERE plan_id = 1").run(body, T);
    d.prepare('UPDATE plan_revision SET source_body_id = ? WHERE plan_revision_id = 1').run(body);
    d.exec("UPDATE launch SET launch_dir = 'E:/state/runs/run-1/launch-1' WHERE launch_id = 1");
    insert(d, 'fold_hold', { fold_hold_id: 1, workflow_run_id: 1, plan_path: 'E:/state/plans/p/plan.md', unread_text: 'an unread item', created_at: T, cleared_at: T + 1 });
  });
  bigDb.close();
  const dumpFolder = join(tempFolder(), 'dump');
  const run = cli(['dump', dumpFolder, '--root', root]);
  eq(run.code, 0, `dump exits 0 (${run.stderr.trim()})`);
  const manifest = JSON.parse(readFileSync(join(dumpFolder, 'manifest.json'), 'utf8'));
  eq(manifest.schemaVersion, 0, 'the manifest holds the schema number');
  const tableCount = raw(storePath, (db) => db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%'").get().n);
  eq(Object.keys(manifest.tables).length, tableCount, '...and a row count for every table');
  ok(Object.keys(manifest.tables).every((table) => existsSync(join(dumpFolder, `${table}.jsonl`))), '...and every table has its JSON Lines file');
  eq(manifest.tables.launch, 2, '...and the launch count is 2');
  ok(readFileSync(join(dumpFolder, 'launch.jsonl'), 'utf8').includes('"key_secret":"secret-7f3a"'), 'launch.jsonl holds key_secret');

  const loadRoot = tempFolder();
  const load = cli(['load', dumpFolder, '--root', loadRoot]);
  eq(load.code, 0, `load exits 0 (${load.stderr.trim()})`);
  eq(load.stdout.trim(), join(loadRoot, 'aipg-store.db'), '...and prints the new store path');
  const before = allRows(storePath);
  const after = allRows(join(loadRoot, 'aipg-store.db'));
  eq(after.length, before.length, 'the loaded store has as many tables');
  const modeColumns = raw(join(loadRoot, 'aipg-store.db'), (db) => db.prepare(`SELECT p.source, p.file_synced_at, w.text AS working,
      r.text AS revision, l.launch_dir, h.unread_text, h.cleared_at FROM plan p JOIN document_body w ON w.body_id = p.working_body_id
      JOIN plan_revision pr ON pr.plan_id = p.plan_id JOIN document_body r ON r.body_id = pr.source_body_id
      JOIN launch l ON l.launch_id = 1 JOIN fold_hold h ON h.fold_hold_id = 1`).get());
  eq(JSON.stringify(modeColumns ?? {}), JSON.stringify({ source: 'store', file_synced_at: T, working: 'an imported file', revision: 'an imported file',
    launch_dir: 'E:/state/runs/run-1/launch-1', unread_text: 'an unread item', cleared_at: T + 1 }),
  'the loaded store holds the value of each plan, plan_revision and launch column the mode of a root adds, and the fold_hold row');
  for (const table of ['project', 'run', 'launch', 'document_body', 'status_event', 'store_meta', 'block_status', 'import_source',
    'workflow_run', 'agent_execution', 'document', 'entry', 'usage_source', 'scope_case', 'plan', 'plan_revision', 'fold_hold']) {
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
  for (const verb of ['init --root <root>', 'check --root <root>', 'backup --root <root> [--daily]', 'restore <backup file> --root <root>', 'dump <folder> --root <root>', 'load <folder> --root <root>', 'migrate --root <root> [--dead <launch id>]...', 'adopt --root <root> [--config-dir <dir>] [--map <file>]', 'fold --root <root> --clear <wf id> <plan path>']) {
    ok(help.stdout.includes(verb), `...and prints "${verb}"`);
  }
  ok(help.stdout.includes('Every verb but migrate and restore refuses a store whose applied migrations differ'), '...and which verbs refuse a store whose migrations differ');
  ok(/migrate\s+takes one only when each migration that differs is one it lacks above its schema number/.test(help.stdout), '...and which such stores migrate takes');
  ok(/exit: 0 done, 1 refused or failed, 2 check found problems, 3 the store was busy/.test(help.stdout), '...and the exit codes');
  for (const [args, pattern] of [
    [[], /no verb given/],
    [['bogus', '--root', 'x'], /unknown verb bogus/],
    [['check', '--root', 'x', '--daily'], /unknown argument --daily for check/],
    [['check'], /check needs --root <root>/],
    [['check', '--root'], /--root needs a folder/],
    [['restore', '--root', 'x'], /restore takes 1 argument besides --root, and got 0/],
    [['init', 'extra', '--root', 'x'], /init takes 0 arguments besides --root, and got 1/],
    [['migrate', '--root', 'x', '--dead'], /--dead needs a launch id, a whole number above 0, and got ""/],
    [['migrate', '--dead', '0', '--root', 'x'], /--dead needs a launch id, a whole number above 0, and got "0"/],
    [['check', '--dead', '1', '--root', 'x'], /unknown argument --dead for check/],
    [['fold', '--root', 'x', 'extra'], /fold takes 0 arguments besides --root, and got 1/],
    [['fold', '--root', 'x', '--clear'], /--clear needs a runtime id and a plan path/],
    [['fold', '--root', 'x', '--clear', 'wf_1'], /--clear needs a runtime id and a plan path/],
    [['fold', '--root', 'x', '--clear', 'wf_1', '--map'], /--clear needs a runtime id and a plan path/],
    [['fold', '--root', 'x', '--clear', 'wf_1', 'p.md', '--config-dir', 'c'], /fold --clear takes no --config-dir or --map/],
    [['fold', '--root', 'x', '--map', 'm.json', '--clear', 'wf_1', 'p.md'], /fold --clear takes no --config-dir or --map/],
    [['ingest', '--root', 'x', '--clear', 'wf_1', 'p.md'], /unknown argument --clear for ingest/],
    [['adopt', '--root', 'x', '--daily'], /unknown argument --daily for adopt/],
    [['adopt', '--root', 'x', 'extra'], /adopt takes 0 arguments besides --root, and got 1/],
    [['adopt', '--root', 'x', '--map'], /--map needs a file/],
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
  let migrationsFailure = null;
  try {
    holder.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
    partFailure = thrown(() => admin.checkPart('history', () => late.prepare('SELECT count(*) FROM block').get()));
    quickFailure = thrown(() => storeDb.quickCheck(late));
    migrationsFailure = thrown(() => storeDb.appliedMigrations(late));
  } finally {
    if (holder.isTransaction) holder.exec('ROLLBACK');
    holder.close();
    late.close();
  }
  eq(partFailure?.code, storeDb.STORE_ERRORS.busy, `a check part whose statement meets a busy store throws the busy error (${partFailure?.message})`);
  eq(quickFailure?.code, storeDb.STORE_ERRORS.busy, `quickCheck of a busy store throws the busy error (${quickFailure?.message})`);
  eq(migrationsFailure?.code, storeDb.STORE_ERRORS.busy, `the read of the applied migrations of a busy store throws the busy error (${migrationsFailure?.message})`);
  eq(admin.checkPart('schema', () => { throw new Error('boom'); }).join(' | '), 'schema: the check could not run: boom', 'a check part that throws another error gives one problem line');
}

// ---- migrate, with fixture migrations and the schema sources that hold their results

const BASE_SOURCE = readFileSync(join(REPO_ROOT, 'tools/store-schema.sql'), 'utf8');
const PARENT_SQL = 'CREATE TABLE fixture_parent(parent_id INTEGER PRIMARY KEY NOT NULL, name TEXT NOT NULL) STRICT';
const CHILD_SQL = 'CREATE TABLE fixture_child(child_id INTEGER PRIMARY KEY NOT NULL, parent_id INTEGER NOT NULL REFERENCES fixture_parent ON DELETE CASCADE) STRICT';
const VIEW_SQL = 'CREATE VIEW fixture_parent_names AS SELECT parent_id, name FROM fixture_parent';
const TRIGGER_SQL = "CREATE TRIGGER fixture_parent_guard BEFORE UPDATE OF name ON fixture_parent BEGIN SELECT RAISE(ABORT, 'fixture_parent: the name is fixed'); END";
// SQLite's rename writes the new name quoted, so the schema source holds the rebuilt table under a quoted name.
const REBUILT_PARENT_SQL = `CREATE TABLE "fixture_parent"(parent_id INTEGER PRIMARY KEY NOT NULL, name TEXT NOT NULL CHECK (name <> '')) STRICT`;
const statements = (list) => list.map((sql) => `${sql};`).join('\n');
// The last step only counts, so the transaction holds the write lock while the other migrate processes read the store.
const SLOW_STEP = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000000) SELECT count(*) FROM n';
const ADDITIVE = { version: 1, name: 'fixture tables', kind: 'additive', sql: statements([PARENT_SQL, CHILD_SQL, VIEW_SQL, TRIGGER_SQL, SLOW_STEP]) };
const REBUILD = {
  version: 2, name: 'fixture parent check', kind: 'rebuild',
  sql: statements([
    "CREATE TABLE fixture_parent_new(parent_id INTEGER PRIMARY KEY NOT NULL, name TEXT NOT NULL CHECK (name <> '')) STRICT",
    'INSERT INTO fixture_parent_new(parent_id, name) SELECT parent_id, name FROM fixture_parent',
    'DROP TABLE fixture_parent',
    'ALTER TABLE fixture_parent_new RENAME TO fixture_parent',
  ]),
};

function fixtureSchema(version, migrations, objects) {
  const file = join(tempFolder(), `schema-${version}.sql`);
  writeFileSync(file, `${BASE_SOURCE}\n${statements(objects)}\n`);
  return { path: file, version, migrations };
}
const V1 = fixtureSchema(1, [ADDITIVE], [PARENT_SQL, CHILD_SQL, VIEW_SQL, TRIGGER_SQL]);
const V2 = fixtureSchema(2, [ADDITIVE, REBUILD], [REBUILT_PARENT_SQL, CHILD_SQL, VIEW_SQL, TRIGGER_SQL]);

function schemaFile(schema) {
  const file = join(tempFolder(), 'schema.json');
  writeFileSync(file, JSON.stringify(schema));
  return file;
}
const V1_FILE = schemaFile(V1);
const V2_FILE = schemaFile(V2);
// The CLI's main with a fixture schema in the place of the repo's own. With START_AT it waits until that time, so
// processes started one after another run main at once.
const RUNNER = join(tempFolder(), 'run-with-schema.mjs');
writeFileSync(RUNNER, `import { readFileSync } from 'node:fs';
const admin = await import(process.argv[2]);
const wait = Number(process.env.START_AT ?? 0) - Date.now();
if (wait > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
process.exitCode = admin.main(process.argv.slice(4), { schema: JSON.parse(readFileSync(process.argv[3], 'utf8')) });
`);
const runnerArgs = (file, args) => [RUNNER, pathToFileURL(CLI).href, file, ...args];

function cliWith(file, args) {
  const run = spawnSync(process.execPath, runnerArgs(file, args), { encoding: 'utf8', env: { ...process.env, ...TRASH_ENV } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

function cliWithAsync(file, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, runnerArgs(file, args), { env: { ...process.env, ...TRASH_ENV, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => { stdout += data; });
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const userVersion = (storePath) => raw(storePath, (db) => db.prepare('PRAGMA user_version').get().user_version);
const minWriter = (storePath) => raw(storePath, (db) => db.prepare("SELECT value FROM store_meta WHERE key = 'min_writer_version'").get().value);
const migrationVersions = (storePath) => raw(storePath, (db) => db.prepare('SELECT version FROM migration ORDER BY version').all().map((row) => row.version).join(','));
// A failed read gives its message, so one broken case fails its own assertion and not the entire file.
const count = (storePath, table) => {
  try { return raw(storePath, (db) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n); } catch (err) { return err.message; }
};
const checkText = (root, schema) => {
  try { return admin.checkStore(root, { schema }).join(' | '); } catch (err) { return err.message; }
};
const hasTable = (storePath, table) => raw(storePath, (db) => Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table)));
const seedFixtureRows = (storePath) => resultOf(() => raw(storePath, (db) => db.exec("INSERT INTO fixture_parent VALUES (1, 'a'), (2, 'b'); INSERT INTO fixture_child VALUES (1, 1), (2, 2), (3, 2);")));
const stamp = (time) => new Date(time).toISOString().replace(/[-:.]/g, '');

section('a new store records each migration of its schema as applied, and migrate of a store that lacks none takes no backup');
{
  const root = tempFolder();
  const storePath = admin.initStore(root, { schema: V2 });
  const rows = raw(storePath, (db) => db.prepare('SELECT version, name, source_sha256 FROM migration ORDER BY version').all());
  eq(rows.map((row) => `${row.version} ${row.name} ${row.source_sha256}`).join(' | '), [ADDITIVE, REBUILD].map((m) => `${m.version} ${m.name} ${sha256(m.sql)}`).join(' | '), 'a store created from a schema with two migrations records both, with the SHA-256 of each source');
  eq(userVersion(storePath), 2, '...and is at the number of its last migration');
  eq(checkText(root, V2), '', '...and passes check');
  const result = resultOf(() => admin.migrateStore(root, { schema: V2 }));
  eq(result.backup, null, 'migrate of a store that lacks no migration takes no backup');
  ok(!existsSync(join(root, 'store-backups')), '...and makes no backup folder');

  const plain = tempFolder();
  admin.initStore(plain);
  const run = cli(['migrate', '--root', plain]);
  eq(run.code, 0, `migrate through the CLI with the repo's own list exits 0 (${run.stderr.trim()})`);
  ok(/lacks no migration of this tool's list\.$/.test(run.stdout.trim()), `...and says the store lacks none (${run.stdout.trim()})`);
  eq(storeDb.MIGRATIONS?.length, 0, 'the repo holds no real migration');
}

section('eight processes that run migrate at once all exit 0, and each fixture migration is applied once');
{
  const root = tempFolder();
  const storePath = admin.initStore(root);
  // Past the start-up of eight Node processes, so all of them reach migrate's first read together.
  const startAt = String(Date.now() + 3000);
  const runs = await Promise.all(Array.from({ length: 8 }, () => cliWithAsync(V2_FILE, ['migrate', '--root', root], { START_AT: startAt })));
  eq(runs.map((run) => run.code).join(','), '0,0,0,0,0,0,0,0', `all eight exit 0 (${runs.map((run) => run.stderr.trim()).filter(Boolean).join(' | ')})`);
  const out = runs.map((run) => run.stdout).join('');
  eq((out.match(/^applied migration 1 \(fixture tables\)$/gm) ?? []).length, 1, 'exactly one process applied migration 1');
  eq((out.match(/^applied migration 2 \(fixture parent check\)$/gm) ?? []).length, 1, '...and exactly one applied migration 2');
  eq(migrationVersions(storePath), '1,2', '...and the store holds each once');
  eq(checkText(root, V2), '', '...and passes check');
}

section('a migrate committed between the two reads of the store\'s migrations gives no false difference');
{
  const root = tempFolder();
  const storePath = admin.initStore(root);
  const conn = storeDb.openStore(storePath, { readOnly: true });
  let reads = 0;
  let migrated = null;
  // Fires before the second read, whichever of the schema number and the migration rows the comparison reads first.
  const racing = { prepare: (sql) => { if (++reads === 2) migrated = resultOf(() => admin.migrateStore(root, { schema: V1 })); return conn.prepare(sql); } };
  const differences = resultOf(() => storeDb.storeMigrationDifferences(racing, V2.migrations));
  conn.close();
  eq(migrated?.applied?.map((m) => m.version).join(','), '1', `a migrate between the two reads applies migration 1 (${migrated?.message ?? 'no error'})`);
  eq(Array.isArray(differences) ? differences.map((d) => `${d.version} ${d.kind}`).join(',') : differences?.message, '2 missing', 'the comparison then finds only migration 2 missing, which migrate closes, and no skipped migration 1');
}

section('a rebuild keeps every child row, recreates the view and the trigger, raises the lowest writer number and leaves a store equal to a new one, and an additive migration leaves that number');
{
  const root = tempFolder();
  const storePath = admin.initStore(root);
  const first = resultOf(() => admin.migrateStore(root, { schema: V1, now: T }));
  eq(first.applied?.map((m) => m.version).join(','), '1', 'migrate applies the additive fixture');
  eq(minWriter(storePath), '0', '...and leaves the lowest writer number as it was');
  eq(minWriter(admin.initStore(tempFolder(), { schema: V1 })), '0', '...which a new store of that schema holds too');
  eq(userVersion(storePath), 1, '...and sets the schema number to 1');
  ok(/[\\/]store-backups[\\/]aipg-store-migrate-20260102T101112345Z\.db$/.test(String(first.backup)), `...after a backup of the migrate kind in store-backups (${first.backup})`);
  eq(first.backup ? userVersion(first.backup) : null, 0, '...taken before the migration');

  seedFixtureRows(storePath);
  const run = cliWith(V2_FILE, ['migrate', '--root', root]);
  eq(run.code, 0, `migrate of the rebuild fixture exits 0 (${run.stderr.trim()})`);
  ok(/^backup .*aipg-store-migrate-.*\.db\napplied migration 2 \(fixture parent check\)$/.test(run.stdout.trim()), `...and prints its backup and the migration it applied (${run.stdout.trim()})`);
  eq(count(storePath, 'fixture_child'), 3, 'the rebuild keeps every child row that ON DELETE CASCADE would have deleted');
  eq(count(storePath, 'fixture_parent_names'), 2, '...and the view reads the rebuilt table');
  ok(/the name is fixed/.test(String(thrown(() => raw(storePath, (db) => db.exec("UPDATE fixture_parent SET name = 'c'")))?.message)), '...and the trigger guards it again');
  ok(/CHECK constraint failed/.test(String(thrown(() => raw(storePath, (db) => db.exec("INSERT INTO fixture_parent VALUES (3, '')")))?.message)), '...and the table has the rebuild\'s new check');
  eq(minWriter(storePath), '2', '...and the lowest writer number is raised to the rebuild\'s number');
  eq(minWriter(admin.initStore(tempFolder(), { schema: V2 })), '2', '...which a new store of that schema holds too');
  eq(userVersion(storePath), 2, '...and the schema number is 2');
  eq(checkText(root, V2), '', '...and check finds no difference from a store the fixture schema creates new');

  const folder = join(root, 'store-backups');
  mkdirSync(folder, { recursive: true });
  for (let days = 2; days < 10; days++) writeFileSync(join(folder, `aipg-store-daily-${stamp(T - days * DAY)}.db`), 'x');
  const daily = admin.backupStore(root, { daily: true, now: T + 1, schema: V2 });
  eq(daily.trashed.length, 2, 'backup --daily trashes the two oldest of nine daily backups');
  ok(existsSync(first.backup) && readdirSync(folder).filter((name) => name.startsWith('aipg-store-migrate-')).length === 2, '...and keeps every migrate backup');
}

section('a rebuild refuses while a reserved launch has no workflow run or a newest one that has not ended and runs once --dead names it, and an additive migration runs beside that launch');
{
  const { root, storePath } = seededRoot();
  const additive = cliWith(V1_FILE, ['migrate', '--root', root]);
  eq(additive.code, 0, `an additive migration runs while launch 1 is reserved with no workflow run (${additive.stderr.trim()})`);
  const backupCount = () => (existsSync(join(root, 'store-backups')) ? readdirSync(join(root, 'store-backups')).length : 0);
  const backupsBefore = backupCount();
  const refused = cliWith(V2_FILE, ['migrate', '--root', root]);
  eq(refused.code, 1, 'a rebuild while that launch is open exits 1');
  ok(/^store-admin: Launch 1 is reserved with no workflow run or a newest one that has not ended, and a rebuild migration refuses to run beside such a launch\. .*--dead <launch id>\.$/.test(refused.stderr.trim()) && lineCount(refused.stderr) === 1, `...with one line that names the launch and --dead (${refused.stderr.trim()})`);
  eq(userVersion(storePath), 1, '...and applies nothing');
  eq(backupCount(), backupsBefore, '...and takes no backup');
  eq(cliWith(V2_FILE, ['migrate', '--dead', '7', '--root', root]).code, 1, '--dead that names another launch does not lift the refusal');
  const dead = cliWith(V2_FILE, ['migrate', '--dead', '1', '--root', root]);
  eq(dead.code, 0, `migrate --dead 1 exits 0 (${dead.stderr.trim()})`);
  eq(userVersion(storePath), 2, '...and applies the rebuild');
  eq(checkText(root, V2), '', '...and the seeded store, whose every trigger the rebuild dropped and recreated, passes check');

  const ended = seededRoot();
  resultOf(() => admin.migrateStore(ended.root, { schema: V1 }));
  raw(ended.storePath, (db) => insert(db, 'workflow_run', { workflow_run_id: 1, launch_id: 1, wf_id: 'wf-1', was_resumed: 0, ended_at: T, created_at: T }));
  eq(cliWith(V2_FILE, ['migrate', '--root', ended.root]).code, 0, 'a launch whose workflow run ended does not hold a rebuild back');

  const replay = seededRoot();
  resultOf(() => admin.migrateStore(replay.root, { schema: V1 }));
  raw(replay.storePath, (db) => {
    insert(db, 'workflow_run', { workflow_run_id: 1, launch_id: 1, wf_id: 'wf-1', was_resumed: 0, ended_at: T, created_at: T });
    insert(db, 'workflow_run', { workflow_run_id: 2, launch_id: 1, wf_id: 'wf-2', was_resumed: 0, created_at: T });
  });
  const replayRun = cliWith(V2_FILE, ['migrate', '--root', replay.root]);
  eq(replayRun.code, 1, `a launch whose first run ended and whose replay has not ended holds a rebuild back (${replayRun.stderr.trim()})`);
  eq(userVersion(replay.storePath), 1, '...and the rebuild is not applied');

  const crashed = seededRoot();
  resultOf(() => admin.migrateStore(crashed.root, { schema: V1 }));
  raw(crashed.storePath, (db) => {
    insert(db, 'workflow_run', { workflow_run_id: 1, launch_id: 1, wf_id: 'wf-1', was_resumed: 0, created_at: T });
    insert(db, 'workflow_run', { workflow_run_id: 2, launch_id: 1, wf_id: 'wf-2', was_resumed: 0, ended_at: T, created_at: T });
  });
  eq(cliWith(V2_FILE, ['migrate', '--root', crashed.root]).code, 0, 'a launch whose first run never ended and whose newest run, a replay, ended does not hold a rebuild back');

  const inside = seededRoot();
  resultOf(() => admin.migrateStore(inside.root, { schema: V1 }));
  raw(inside.storePath, (db) => insert(db, 'launch', { launch_id: 2, run_id: 1, n: 2, engine: 'develop', reserve_case: 'reserved', target_repo: 'E:/repo', key_secret: 's2', reserved_at: T, created_at: T }));
  const conn = storeDb.openStore(inside.storePath);
  const refusal = thrown(() => storeDb.applyMigration(conn, REBUILD, { toolVersion: 't' }));
  eq(refusal?.code, storeDb.STORE_ERRORS?.launchOpen, `applyMigration checks the open launches inside its own transaction too (${refusal?.message})`);
  ok(/^Launches 1, 2 are reserved/.test(String(refusal?.message)), '...and names each open launch');
  eq(conn.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, '...and switches foreign keys back on after the refusal');
  conn.close();
}

section('every verb other than migrate and restore refuses a store whose applied migrations differ, naming the first number that differs, and of those differences migrate stops only on a migration its list lacks or holds with another hash, or a missing one at or below the store\'s schema number');
{
  const lacking = tempFolder();
  admin.initStore(lacking);
  for (const args of [['check'], ['backup'], ['backup', '--daily'], ['dump', join(tempFolder(), 'd')]]) {
    const run = cliWith(V2_FILE, [...args, '--root', lacking]);
    eq(run.code, 1, `${args.join(' ')} of a store that lacks migrations 1 and 2 exits 1`);
    eq(run.stderr.trim(), "store-admin: The state store lacks migration 1 (fixture tables) of this tool's list. Run store-admin migrate first.", '...with one line that names migration 1 and migrate');
  }
  ok(!existsSync(join(lacking, 'store-backups')), '...and backup writes no file');

  const changed = tempFolder();
  const changedPath = admin.initStore(changed, { schema: V2 });
  // Schema number 0, so the store lacks migration 1 the way migrate closes, apart from the hash of migration 2.
  raw(changedPath, (db) => db.exec("UPDATE migration SET source_sha256 = 'ab12' || substr(source_sha256, 5) WHERE version = 2; DELETE FROM migration WHERE version = 1; PRAGMA user_version = 0"));
  const changedCheck = cliWith(V2_FILE, ['check', '--root', changed]).stderr.trim();
  ok(/lacks migration 1 \(fixture tables\)/.test(changedCheck), 'check of a store that lacks migration 1 and holds migration 2 with another hash names migration 1');
  ok(/\. Use the tool version whose migrations the store holds, or restore an earlier backup\.$/.test(changedCheck), `...and sends the operator to the tool version or a backup, not to a migrate that refuses (${changedCheck})`);
  const changedMigrate = cliWith(V2_FILE, ['migrate', '--root', changed]);
  eq(changedMigrate.code, 1, 'migrate of that store exits 1');
  ok(/^store-admin: The state store's migration 2 \(fixture parent check\) has the source hash ab12.*, and this tool's has .*\. Use the tool version whose migrations the store holds, or restore an earlier backup\.$/.test(changedMigrate.stderr.trim()), `...naming migration 2 and its hash (${changedMigrate.stderr.trim()})`);
  ok(!existsSync(join(changed, 'store-backups')), '...and takes no backup');

  const unknown = tempFolder();
  const unknownPath = admin.initStore(unknown, { schema: V1 });
  raw(unknownPath, (db) => insert(db, 'migration', { version: 3, name: 'elsewhere', source_sha256: 'f'.repeat(64), applied_at: T, tool_version: 'other' }));
  for (const verb of ['check', 'migrate']) {
    const run = cliWith(V1_FILE, [verb, '--root', unknown]);
    eq(run.code, 1, `${verb} of a store that holds a migration the list lacks exits 1`);
    ok(/The state store holds migration 3 \(elsewhere\), which this tool's list lacks\./.test(run.stderr), `...naming it (${run.stderr.trim()})`);
  }

  const skipped = tempFolder();
  const skippedPath = admin.initStore(skipped, { schema: V1 });
  raw(skippedPath, (db) => db.exec('DELETE FROM migration WHERE version = 1'));
  for (const verb of ['check', 'backup', 'migrate']) {
    const run = cliWith(V2_FILE, [verb, '--root', skipped]);
    eq(run.code, 1, `${verb} of a store at schema number 1 that holds no row for migration 1 exits 1`);
    eq(run.stderr.trim(), "store-admin: The state store is at schema number 1 and holds no row for migration 1 (fixture tables), so it did not reach that number through this tool's list. Use the tool version whose migrations the store holds, or restore an earlier backup.", `...with one line that sends the operator to the tool version or a backup, not to a migrate that refuses (${run.stderr.trim()})`);
  }
  ok(!existsSync(join(skipped, 'store-backups')), '...and neither backup nor migrate writes a backup');

  const good = tempFolder();
  admin.initStore(good, { schema: V2 });
  const dump = join(tempFolder(), 'dump');
  admin.dumpStore(good, dump, { schema: V2 });
  const loaded = cliWith(V2_FILE, ['load', dump, '--root', tempFolder()]);
  eq(loaded.code, 0, `load of a dump whose migration rows match the list exits 0 (${loaded.stderr.trim()})`);
  writeFileSync(join(dump, 'migration.jsonl'), readFileSync(join(dump, 'migration.jsonl'), 'utf8').replace(sha256(REBUILD.sql), 'ab12'.padEnd(64, '0')));
  const loadRoot = tempFolder();
  const refusedLoad = cliWith(V2_FILE, ['load', dump, '--root', loadRoot]);
  eq(refusedLoad.code, 1, 'load of a dump whose migration 2 carries another hash exits 1');
  ok(/was not loaded: The state store's migration 2 \(fixture parent check\) has the source hash ab12/.test(refusedLoad.stderr) && lineCount(refusedLoad.stderr) === 1, `...with one line that names it (${refusedLoad.stderr.trim()})`);
  eq(readdirSync(loadRoot).join(','), '', '...and leaves no file in the root');
}

section('restore puts a store whose migrations differ or whose migration table cannot be read in place and prints one line that says so, and a restored store that lacks migrations passes check only after migrate');
{
  const { root } = seededRoot();
  const backup = admin.backupStore(root, { now: T }).written;
  const target = tempFolder();
  admin.initStore(target, { schema: V2 });
  const run = cliWith(V2_FILE, ['restore', backup, '--root', target]);
  eq(run.code, 0, `restore of a backup that lacks the list's migrations exits 0 (${run.stderr.trim()})`);
  const lines = run.stdout.trim().split('\n');
  eq(lines.length, 2, '...and prints two lines');
  eq(lines[1], "The state store lacks migration 1 (fixture tables) of this tool's list. It passes check only after store-admin migrate.", '...the second saying the store passes check only after migrate');
  eq(cliWith(V2_FILE, ['check', '--root', target]).code, 1, 'check of the restored store exits 1');
  eq(cliWith(V2_FILE, ['migrate', '--dead', '1', '--root', target]).code, 0, 'migrate of it exits 0');
  const checked = cliWith(V2_FILE, ['check', '--root', target]);
  eq(checked.code, 0, `...and check passes after it (${checked.stdout.trim()} ${checked.stderr.trim()})`);

  const sameBackup = admin.backupStore(target, { now: T, schema: V2 }).written;
  const same = cliWith(V2_FILE, ['restore', sameBackup, '--root', target]);
  eq(same.code === 0 && same.stdout.trim().split('\n').length, 1, `restore of a backup whose migrations match the list prints only the store path (${same.stdout.trim()})`);
  raw(sameBackup, (db) => db.exec("UPDATE migration SET source_sha256 = 'ab12' || substr(source_sha256, 5) WHERE version = 2"));
  const changed = cliWith(V2_FILE, ['restore', sameBackup, '--root', target]);
  eq(changed.code, 0, `restore of a backup whose migration 2 carries another hash exits 0 (${changed.stderr.trim()})`);
  ok(/^The state store's migration 2 \(fixture parent check\) has the source hash ab12.*\. Every verb but restore refuses it\.$/.test(changed.stdout.trim().split('\n')[1] ?? ''), `...and its second line says every verb but restore refuses it (${changed.stdout.trim()})`);
  raw(sameBackup, (db) => db.exec('DELETE FROM migration WHERE version = 1; PRAGMA user_version = 0'));
  const mixed = cliWith(V2_FILE, ['restore', sameBackup, '--root', target]);
  eq(mixed.stdout.trim().split('\n')[1] ?? '', "The state store lacks migration 1 (fixture tables) of this tool's list. Every verb but restore refuses it.", `restore of a backup that lacks migration 1 and holds migration 2 with another hash names migration 1 and says no migrate closes it (${mixed.stderr.trim()})`);
  raw(sameBackup, (db) => db.exec(`UPDATE migration SET source_sha256 = '${sha256(REBUILD.sql)}' WHERE version = 2; PRAGMA user_version = 2`));
  const skipped = cliWith(V2_FILE, ['restore', sameBackup, '--root', target]);
  eq(skipped.stdout.trim().split('\n')[1] ?? '', "The state store is at schema number 2 and holds no row for migration 1 (fixture tables), so it did not reach that number through this tool's list. Every verb but restore refuses it.", `restore of a backup at schema number 2 that holds no row for migration 1 says no migrate closes it (${skipped.stderr.trim()})`);
  raw(sameBackup, (db) => db.exec('DROP TABLE migration'));
  const unreadable = cliWith(V2_FILE, ['restore', sameBackup, '--root', target]);
  eq(unreadable.code, 0, `restore of a backup that lacks its migration table exits 0 (${unreadable.stderr.trim()})`);
  eq(unreadable.stdout.trim().split('\n')[1] ?? '', "The state store's migration table cannot be read, so its migrations cannot be compared with this tool's list: no such table: migration. check reports it as a problem, and every verb but check and restore refuses it.", `...and its second line names the table and says check reports it (${unreadable.stdout.trim()})`);
  const unreadableCheck = cliWith(V2_FILE, ['check', '--root', target]);
  eq(unreadableCheck.code, 2, `check of that restored store exits 2 (${unreadableCheck.stderr.trim()})`);
  ok(/^schema: the store lacks the table migration$/m.test(unreadableCheck.stdout), `...and reports the table (${unreadableCheck.stdout.trim()})`);
  eq(cliWith(V2_FILE, ['backup', '--root', target]).code, 1, '...and backup of it exits 1');
}

section('the migration runner rolls back a failing step, a rebuild that leaves a broken foreign key, a view or trigger it cannot recreate or that does not compile, and steps that end its transaction, refuses a rebuild of a store that holds one and lists its rows, names the migrations a failed migrate applied first, and refuses an unusable call');
{
  const fresh = () => {
    const root = tempFolder();
    return { root, storePath: admin.initStore(root, { schema: V1 }) };
  };
  const withSecond = (migration) => ({ ...V1, version: 2, migrations: [ADDITIVE, migration] });

  const bad = fresh();
  const badStep = { version: 2, name: 'bad step', kind: 'additive', sql: 'CREATE TABLE half_done(a INTEGER) STRICT; INSERT INTO no_such_table VALUES (1);' };
  const badRun = cliWith(schemaFile(withSecond(badStep)), ['migrate', '--root', bad.root]);
  eq(badRun.code, 1, 'migrate whose step fails exits 1');
  ok(/^store-admin: The steps of migration 2 \(bad step\) failed and were rolled back: no such table: no_such_table\. The backup migrate took first is .*[\\/]store-backups[\\/]aipg-store-migrate-\d{8}T\d{9}Z\.db\.$/.test(badRun.stderr.trim()) && lineCount(badRun.stderr) === 1, `...with one line that names the migration, the cause and the backup (${badRun.stderr.trim()})`);
  ok(!hasTable(bad.storePath, 'half_done') && userVersion(bad.storePath) === 1 && migrationVersions(bad.storePath) === '1', '...and its first step, the record and the schema number are rolled back');

  const orphan = fresh();
  seedFixtureRows(orphan.storePath);
  const orphaning = { ...REBUILD, name: 'drops parent b', sql: REBUILD.sql.replace('FROM fixture_parent;', "FROM fixture_parent WHERE name <> 'b';") };
  const orphanFailure = thrown(() => admin.migrateStore(orphan.root, { schema: withSecond(orphaning) }));
  eq(orphanFailure?.code, storeDb.STORE_ERRORS?.migrationFailed, `a rebuild that leaves rows whose foreign key names no row fails (${orphanFailure?.message})`);
  ok(/leave 2 row\(s\) whose foreign key names no row, the first in fixture_child, so it was rolled back/.test(String(orphanFailure?.message)), '...and names the count and the table');
  ok(count(orphan.storePath, 'fixture_parent') === 2 && count(orphan.storePath, 'fixture_child') === 3 && userVersion(orphan.storePath) === 1, '...and every row and the schema number stay');
  ok(hasTable(orphan.storePath, 'fixture_parent') && !hasTable(orphan.storePath, 'fixture_parent_new'), '...and the rebuild\'s tables are rolled back');

  const stale = fresh();
  seedFixtureRows(stale.storePath);
  raw(stale.storePath, (db) => db.exec('PRAGMA foreign_keys = OFF; INSERT INTO fixture_child VALUES (4, 9);'));
  const staleRefusal = "The state store holds 1 row(s) whose foreign key names no row, and the rebuild migration 2 (fixture parent check) refuses such a store: row 4 of fixture_child names a fixture_parent row that does not exist. Repair or delete those rows, then run store-admin migrate again.";
  const staleRun = cliWith(V2_FILE, ['migrate', '--root', stale.root]);
  eq(staleRun.code, 1, 'migrate with a rebuild of a store that already holds a row whose foreign key names no row exits 1');
  eq(staleRun.stderr.trim(), `store-admin: ${staleRefusal}`, '...with one line that lists each such row, since check refuses a store that lacks a migration');
  ok(userVersion(stale.storePath) === 1 && count(stale.storePath, 'fixture_child') === 4, '...and applies nothing');
  ok(!existsSync(join(stale.root, 'store-backups')), '...and takes no backup');
  const staleConn = storeDb.openStore(stale.storePath);
  const staleFailure = thrown(() => storeDb.applyMigration(staleConn, REBUILD, { toolVersion: 't' }));
  staleConn.close();
  eq(staleFailure?.code, storeDb.STORE_ERRORS?.migrationFailed, `applyMigration refuses that store inside its own transaction too (${staleFailure?.message})`);
  eq(staleFailure?.message, staleRefusal, '...and names the rows as there before the migration, not as left by its steps');
  ok(userVersion(stale.storePath) === 1 && count(stale.storePath, 'fixture_child') === 4, '...and applies nothing');
  const repair = { version: 2, name: 'repair children', kind: 'additive', sql: 'DELETE FROM fixture_child WHERE parent_id NOT IN (SELECT parent_id FROM fixture_parent);' };
  const repaired = cliWith(schemaFile({ ...V1, version: 3, migrations: [ADDITIVE, repair, { ...REBUILD, version: 3 }] }), ['migrate', '--root', stale.root]);
  eq(repaired.code, 0, `a rebuild after an additive migration that repairs those rows applies (${repaired.stderr.trim()})`);
  ok(userVersion(stale.storePath) === 3 && count(stale.storePath, 'fixture_child') === 3, '...and the repair removes the row before the rebuild runs');

  const partial = { root: tempFolder() };
  partial.storePath = admin.initStore(partial.root);
  const partialRun = cliWith(schemaFile(withSecond(badStep)), ['migrate', '--root', partial.root]);
  eq(partialRun.code, 1, 'migrate whose second migration fails after the first applied exits 1');
  ok(/^store-admin: The steps of migration 2 \(bad step\) failed and were rolled back: no such table: no_such_table\. The store keeps migration 1 \(fixture tables\), which migrate applied before the failure\. The backup migrate took first is .*[\\/]store-backups[\\/]aipg-store-migrate-\d{8}T\d{9}Z\.db\.$/.test(partialRun.stderr.trim()) && lineCount(partialRun.stderr) === 1, `...with one line that names the migration it applied first and the backup (${partialRun.stderr.trim()})`);
  ok(migrationVersions(partial.storePath) === '1' && userVersion(partial.storePath) === 1, '...and the store keeps that migration');

  const ending = fresh();
  const endingStep = { version: 2, name: 'commits', kind: 'additive', sql: 'CREATE TABLE ended_early(a INTEGER) STRICT; COMMIT;' };
  const endFailure = thrown(() => admin.migrateStore(ending.root, { schema: withSecond(endingStep) }));
  eq(endFailure?.code, storeDb.STORE_ERRORS?.migrationFailed, `steps that end the runner's transaction fail (${endFailure?.message})`);
  ok(/ended the runner's transaction/.test(String(endFailure?.message)) && migrationVersions(ending.storePath) === '1' && userVersion(ending.storePath) === 1, '...and record neither the migration nor its number');

  const direct = fresh();
  const conn = storeDb.openStore(direct.storePath);
  conn.exec('BEGIN');
  const stayedOn = thrown(() => storeDb.switchForeignKeysOff(conn));
  const nested = thrown(() => storeDb.applyMigration(conn, REBUILD, { toolVersion: 't' }));
  conn.exec('ROLLBACK');
  eq(stayedOn?.code, storeDb.STORE_ERRORS?.migrationFailed, `switchForeignKeysOff inside an open transaction, where SQLite ignores the switch, throws (${stayedOn?.message})`);
  eq(nested?.code, storeDb.STORE_ERRORS?.badInput, 'applyMigration inside an open transaction is refused');
  eq(thrown(() => storeDb.applyMigration(conn, REBUILD, {}))?.code, storeDb.STORE_ERRORS?.badInput, 'applyMigration with no tool version is refused');
  const misKind = thrown(() => storeDb.applyMigration(conn, { ...REBUILD, kind: 'Rebuild' }, { toolVersion: 't' }));
  eq(misKind?.code, storeDb.STORE_ERRORS?.badInput, `applyMigration of a migration whose kind is neither additive nor rebuild is refused (${misKind?.message})`);
  ok(/^applyMigration needs a valid migration, and migration 2 has the kind "Rebuild"/.test(String(misKind?.message)), '...and names the kind');
  eq(thrown(() => storeDb.applyMigration(conn, null, { toolVersion: 't' }))?.code, storeDb.STORE_ERRORS?.badInput, 'applyMigration of no migration is refused with a StoreError');
  eq(migrationVersions(direct.storePath), '1', '...and neither refusal applies anything');
  const readOnly = storeDb.openStore(direct.storePath, { readOnly: true });
  eq(thrown(() => storeDb.applyMigration(readOnly, REBUILD, { toolVersion: 't' }))?.code, storeDb.STORE_ERRORS?.badInput, 'applyMigration on a read-only connection is refused');
  readOnly.close();
  eq(resultOf(() => storeDb.applyMigration(conn, ADDITIVE, { toolVersion: 't' })), false, 'applyMigration of a migration the store holds returns false');
  eq(resultOf(() => storeDb.applyMigration(conn, REBUILD, { toolVersion: 't' })), true, '...and of one it lacks returns true');
  eq(conn.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, '...and foreign keys are on again after the rebuild');
  const otherHash = thrown(() => storeDb.applyMigration(conn, { ...REBUILD, sql: `${REBUILD.sql}\n` }, { toolVersion: 't' }));
  eq(otherHash?.code, storeDb.STORE_ERRORS?.migrationsDiffer, `applyMigration of a migration the store holds with another hash is refused inside its transaction (${otherHash?.message})`);
  conn.close();

  const ownView = fresh();
  const viewConn = storeDb.openStore(ownView.storePath);
  const newViewSql = 'CREATE VIEW fixture_parent_names AS SELECT parent_id FROM fixture_parent';
  const viewRebuild = { ...REBUILD, sql: `${REBUILD.sql}\n${newViewSql};` };
  const viewFailure = thrown(() => storeDb.applyMigration(viewConn, viewRebuild, { toolVersion: 't' }));
  viewConn.close();
  eq(viewFailure?.message ?? null, null, 'a rebuild whose steps create a view of the same name anew applies');
  eq(raw(ownView.storePath, (db) => db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'fixture_parent_names'").get()?.sql), newViewSql, '...and the runner keeps the steps\' view in place of the one it dropped');

  const otherCase = fresh();
  const otherCaseConn = storeDb.openStore(otherCase.storePath);
  const otherCaseViewSql = 'CREATE VIEW Fixture_Parent_Names AS SELECT parent_id FROM fixture_parent';
  const otherCaseFailure = thrown(() => storeDb.applyMigration(otherCaseConn, { ...REBUILD, sql: `${REBUILD.sql}\n${otherCaseViewSql};` }, { toolVersion: 't' }));
  otherCaseConn.close();
  eq(otherCaseFailure?.message ?? null, null, 'a rebuild whose steps create a view of the same name anew in another case applies');
  eq(raw(otherCase.storePath, (db) => db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'view' AND name LIKE 'fixture_parent_names'").all().map((view) => view.sql).join('|')), otherCaseViewSql, '...and the store holds the steps\' view alone');

  const rebuildFailure = (migration, setup = '') => {
    const store = fresh();
    if (setup) raw(store.storePath, (db) => db.exec(setup));
    const failureConn = storeDb.openStore(store.storePath);
    const failure = thrown(() => storeDb.applyMigration(failureConn, migration, { toolVersion: 't' }));
    failureConn.close();
    return { store, failure };
  };
  const unchanged = (storePath) => userVersion(storePath) === 1 && migrationVersions(storePath) === '1' && count(storePath, 'fixture_parent_names') === 0;
  const noNameSteps = statements([
    'CREATE TABLE fixture_parent_new(parent_id INTEGER PRIMARY KEY NOT NULL) STRICT',
    'INSERT INTO fixture_parent_new(parent_id) SELECT parent_id FROM fixture_parent',
    'DROP TABLE fixture_parent',
    'ALTER TABLE fixture_parent_new RENAME TO fixture_parent',
  ]);
  const viewCase = rebuildFailure({ ...REBUILD, name: 'drops name', sql: noNameSteps });
  eq(viewCase.failure?.code, storeDb.STORE_ERRORS?.migrationFailed, `a rebuild that removes a column a recreated view reads fails (${viewCase.failure?.message})`);
  ok(/^The view fixture_parent_names does not compile after the steps of migration 2 \(drops name\), so it was rolled back: no such column: name\. Create it anew/.test(String(viewCase.failure?.message)), '...and names the view and the cause');
  ok(unchanged(viewCase.store.storePath), '...and the store keeps its schema number, its migrations and a view that reads');

  const namedTrigger = "CREATE TRIGGER fixture_parent_named AFTER INSERT ON fixture_parent BEGIN SELECT RAISE(ABORT, 'empty name') WHERE NEW.name = ''; END";
  const triggerCase = rebuildFailure({ ...REBUILD, name: 'drops name', sql: `${noNameSteps}\n${newViewSql};` }, `${namedTrigger};`);
  eq(triggerCase.failure?.code, storeDb.STORE_ERRORS?.migrationFailed, `a rebuild that removes a column a recreated trigger reads fails (${triggerCase.failure?.message})`);
  ok(/^The trigger that INSERT on fixture_parent fires does not compile after the steps of migration 2 \(drops name\), so it was rolled back: no such column: NEW\.name\./.test(String(triggerCase.failure?.message)), '...and names the write that fires it and the cause');
  ok(unchanged(triggerCase.store.storePath), '...and the store keeps its schema number and its migrations');
  const mixedCaseTrigger = "CREATE TRIGGER fixture_parent_mixed AFTER INSERT ON Fixture_Parent BEGIN SELECT RAISE(ABORT, 'empty name') WHERE NEW.name = ''; END";
  // Without the guard, whose own INSERT check would compile the mixed-case trigger, so the trigger's own check is the one tested.
  const mixedCase = rebuildFailure({ ...REBUILD, name: 'drops name', sql: `${noNameSteps}\n${newViewSql};` }, `DROP TRIGGER fixture_parent_guard;\n${mixedCaseTrigger};`);
  ok(/^The trigger that INSERT on Fixture_Parent fires does not compile after the steps of migration 2 \(drops name\), so it was rolled back: no such column: NEW\.name\./.test(String(mixedCase.failure?.message)), `a trigger whose table name differs in case from the table's fails the rebuild too (${mixedCase.failure?.message})`);
  ok(unchanged(mixedCase.store.storePath), '...and the store keeps its schema number and its migrations');

  const childTrigger = 'CREATE TRIGGER fixture_child_named AFTER UPDATE OF parent_id ON fixture_child BEGIN SELECT name FROM fixture_parent WHERE parent_id = NEW.parent_id; END';
  const updateCase = rebuildFailure({ ...REBUILD, name: 'drops name', sql: `${noNameSteps}\n${newViewSql};` }, `${childTrigger};`);
  ok(/^The trigger that UPDATE on fixture_child fires does not compile after the steps of migration 2 \(drops name\), so it was rolled back: no such column: name\./.test(String(updateCase.failure?.message)), `a trigger of an UPDATE OF a column other than the first that reads a removed column fails the rebuild (${updateCase.failure?.message})`);

  const viewTrigger = 'CREATE TRIGGER fixture_parent_names_add INSTEAD OF INSERT ON fixture_parent_names BEGIN INSERT INTO fixture_parent(parent_id, name) VALUES (NEW.parent_id, NEW.name); END';
  const viewTriggerOk = rebuildFailure(REBUILD, `${viewTrigger};`);
  eq(viewTriggerOk.failure?.message ?? null, null, 'a rebuild of a store whose view has an INSTEAD OF INSERT trigger that compiles applies, though a DELETE of that view fails');
  const viewTriggerCase = rebuildFailure({ ...REBUILD, name: 'drops name', sql: `${noNameSteps}\n${newViewSql};` }, `${viewTrigger};`);
  ok(/^The trigger that INSERT on fixture_parent_names fires does not compile after the steps of migration 2 \(drops name\), so it was rolled back: /.test(String(viewTriggerCase.failure?.message)), `...and its INSTEAD OF INSERT trigger fails the rebuild once the view's table lacks a column it writes (${viewTriggerCase.failure?.message})`);

  const dropCase = rebuildFailure({ ...REBUILD, name: 'drops parent', sql: 'DROP TABLE fixture_parent;' });
  eq(dropCase.failure?.code, storeDb.STORE_ERRORS?.migrationFailed, `a rebuild whose steps drop the table of a trigger fails (${dropCase.failure?.message})`);
  ok(/^The runner could not recreate the trigger fixture_parent_guard after the steps of migration 2 \(drops parent\), so it was rolled back: no such table: main\.fixture_parent\. A rebuild keeps every view and trigger/.test(String(dropCase.failure?.message)), '...and names the trigger the runner could not recreate, not the steps');
  ok(unchanged(dropCase.store.storePath) && hasTable(dropCase.store.storePath, 'fixture_parent'), '...and the store keeps the table, its schema number and its migrations');

  const ahead = fresh();
  raw(ahead.storePath, (db) => db.exec('PRAGMA user_version = 5'));
  const aheadConn = storeDb.openStore(ahead.storePath);
  const aheadFailure = thrown(() => storeDb.applyMigration(aheadConn, REBUILD, { toolVersion: 't' }));
  aheadConn.close();
  eq(aheadFailure?.code, storeDb.STORE_ERRORS?.migrationsDiffer, 'applyMigration of a store whose schema number is at or past the migration\'s with no row for it is refused');
  ok(/at schema number 5 and holds no row for migration 2 \(fixture parent check\)/.test(String(aheadFailure?.message)), `...naming both numbers (${aheadFailure?.message})`);
}

section('createStore and migrate refuse a schema whose migrations are not numbered upward to its version, or lack a name, a kind or sql');
{
  for (const [label, schema, pattern] of [
    ['migrations out of order', { ...V2, migrations: [REBUILD, ADDITIVE] }, /migration 1 is no whole number above 2\./],
    ['a last migration below its version', { ...V2, version: 3 }, /its last migration is 2, and its version is 3\./],
    ['an unknown kind', { ...V1, migrations: [{ ...ADDITIVE, kind: 'swap' }] }, /kind "swap", which is not additive or rebuild\./],
    ['a migration with no name', { ...V1, migrations: [{ ...ADDITIVE, name: ' ' }] }, /migration 1 has no name\./],
    ['a migration with no sql', { ...V1, migrations: [{ ...ADDITIVE, sql: '' }] }, /migration 1 has no sql\./],
    ['no migrations list', { ...V1, migrations: null }, /its migrations are no list\./],
    ['a version that is no whole number', { ...V1, version: 1.5 }, /its version 1\.5 is no whole number\./],
    ['no schema source', { ...V1, path: '' }, /it names no schema source\./],
  ]) {
    const refusal = thrown(() => storeDb.createStore(join(tempFolder(), 'aipg-store.db'), { toolVersion: 't', schema }));
    eq(refusal?.code, storeDb.STORE_ERRORS?.badInput, `createStore refuses a schema with ${label}`);
    ok(pattern.test(String(refusal?.message)), `...and names the cause (${refusal?.message})`);
  }
  const root = tempFolder();
  admin.initStore(root);
  eq(thrown(() => admin.migrateStore(root, { schema: { ...V2, version: 3 } }))?.code, storeDb.STORE_ERRORS?.badInput, 'migrate refuses such a schema too');
  ok(!existsSync(join(root, 'store-backups')), '...before it takes a backup');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
