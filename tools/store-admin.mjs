// tools/store-admin.mjs: the operator's command for the care of the state store <root>/aipg-store.db. It creates the
// store, checks it, backs it up, restores a backup, and dumps the store to JSON Lines and loads a dump into a new store.
//
//   node tools/store-admin.mjs <verb> ... --root <root>     the verbs and exit codes are in USAGE below
//   import { initStore, checkStore, backupStore, restoreStore, dumpStore, loadStore } from './store-admin.mjs'
//
// An operator runs it and no agent does. Every write of the store goes through store-db.mjs, and every removal of a
// file the operator owns goes through trash.mjs. An expected failure throws a StoreError, a TrashError or an Error
// whose message names its cause, and the CLI prints it as one line.

import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, closeSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync,
  readdirSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  SCHEMA_PATH, SCHEMA_VERSION, STORE_ERRORS, StoreError, asBusyError, createStore, openStore, placeNewStore,
  prepareStoreCopy, quickCheck, removeOwnTempFiles, sideFiles, withWrite,
} from './store-db.mjs';
import { trash } from './trash.mjs';

export const STORE_FILE = 'aipg-store.db';
export const BACKUP_FOLDER = 'store-backups';
export const MANIFEST_FILE = 'manifest.json';
export const DAILY_KEEP = 7;
export const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const EXIT = Object.freeze({ ok: 0, failed: 1, problems: 2, busy: 3 });
const BACKUP_NAME_RE = /^aipg-store-(daily|manual)-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z(?:-(\d+))?\.db$/;
// Dump writes and load reads a table file in chunks of about this many characters or bytes, so a table is never one
// string, which Node caps at about 512 MiB.
const TABLE_CHUNK_SIZE = 1 << 20;
const VERB_POSITIONALS = Object.freeze({ init: 0, check: 0, backup: 0, restore: 1, dump: 1, load: 1 });

export const USAGE = `usage: node tools/store-admin.mjs <verb> ... --root <root>
  init --root <root>                    create <root>/${STORE_FILE} and print its path
  check --root <root>                   print one line per problem, and exit 0 only when there is none
  backup --root <root> [--daily]        copy the store into <root>/${BACKUP_FOLDER}/. With --daily, only when the
                                        newest daily backup is older than 24 hours, and keep the ${DAILY_KEEP} newest
  restore <backup file> --root <root>   move the store to the trash and put the backup in its place. Stop every
                                        run and tool that has the store open first
  dump <folder> --root <root>           write every table as JSON Lines and ${MANIFEST_FILE} into an empty folder
  load <folder> --root <root>           build a new store from a dump
  --help                                print this text
exit: ${EXIT.ok} done, ${EXIT.failed} refused or failed, ${EXIT.problems} check found problems, ${EXIT.busy} the store was busy, so run the same command again`;

const quoteName = (name) => `"${String(name).replaceAll('"', '""')}"`;
const isFile = (file) => existsSync(file) && statSync(file).isFile();
function sameFile(a, b) {
  const [statA, statB] = [statSync(a, { bigint: true }), statSync(b, { bigint: true })];
  return statA.dev === statB.dev && statA.ino === statB.ino;
}
export const storePathOf = (root) => path.join(path.resolve(root), STORE_FILE);

/** The creating tool's version a store records: the schema number and the start of the schema source's SHA-256. */
export function storeToolVersion() {
  const schemaHash = createHash('sha256').update(readFileSync(SCHEMA_PATH)).digest('hex');
  return `schema-${SCHEMA_VERSION}-${schemaHash.slice(0, 12)}`;
}

/** The store's tables in the order the schema creates them, which dump writes and load inserts in. */
function tableNames(db) {
  return db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid")
    .all().map((row) => row.name);
}

export function initStore(root) {
  return createStore(storePathOf(root), { toolVersion: storeToolVersion() });
}

// ---- check

function schemaObjects(db) {
  const objects = new Map();
  const rows = db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").all();
  for (const row of rows) objects.set(`${row.type} ${row.name}`, row.sql);
  return objects;
}

/** The schema objects of a store the current tool creates new, made in a temporary folder that is removed after. */
function newStoreSchema() {
  const folder = mkdtempSync(path.join(tmpdir(), 'aipg-store-reference-'));
  let db = null;
  try {
    db = openStore(createStore(path.join(folder, STORE_FILE), { toolVersion: storeToolVersion() }), { readOnly: true });
    return schemaObjects(db);
  } finally {
    if (db?.isOpen) db.close();
    rmSync(folder, { recursive: true, force: true });
  }
}

function schemaProblems(db) {
  const actual = schemaObjects(db);
  const expected = newStoreSchema();
  const problems = [];
  for (const [object, sql] of expected) {
    if (!actual.has(object)) problems.push(`schema: the store lacks the ${object}`);
    else if (actual.get(object) !== sql) problems.push(`schema: the ${object} differs from that of a new store`);
  }
  for (const object of actual.keys()) {
    if (!expected.has(object)) problems.push(`schema: the store holds the ${object}, which a new store lacks`);
  }
  return problems;
}

const quickCheckProblems = (db) => quickCheck(db).map((line) => `quick_check: ${line}`);

function foreignKeyProblems(db) {
  return db.prepare('PRAGMA foreign_key_check').all().map((row) => {
    const rowLabel = row.rowid === null ? 'a row' : `row ${row.rowid}`;
    return `foreign key: ${rowLabel} of ${row.table} names a ${row.parent} row that does not exist`;
  });
}

/** Each covered column whose value differs from the new_value of its newest status_event, newest by effective_at, then by id. */
function historyProblems(db) {
  const problems = [];
  for (const { subject_table: table, field } of db.prepare('SELECT subject_table, field FROM covered_field ORDER BY 1, 2').all()) {
    const columns = new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((column) => column.name));
    const keyColumn = `${table}_id`;
    if (!columns.has(field) || !columns.has(keyColumn)) {
      problems.push(`history: the covered field ${table}.${field} names no column of the store`);
      continue;
    }
    const value = `CAST(t.${quoteName(field)} AS TEXT)`;
    const stale = db.prepare(`SELECT e.status_event_id AS eventId, e.subject_id AS subjectId, e.new_value AS expected, ${value} AS actual
      FROM status_event e JOIN ${quoteName(table)} t ON t.${quoteName(keyColumn)} = e.subject_id
      WHERE e.subject_table = ? AND e.field = ? AND ${value} IS NOT e.new_value
        AND NOT EXISTS (SELECT 1 FROM status_event n WHERE n.subject_table = e.subject_table AND n.subject_id = e.subject_id
          AND n.field = e.field AND (n.effective_at > e.effective_at
            OR (n.effective_at = e.effective_at AND n.status_event_id > e.status_event_id)))
      ORDER BY e.subject_id`).all(table, field);
    for (const row of stale) {
      problems.push(`history: ${table} ${row.subjectId} holds ${field} ${JSON.stringify(row.actual)}, and its newest status_event ${row.eventId} sets ${JSON.stringify(row.expected)}`);
    }
  }
  return problems;
}

/**
 * The problems one part of check finds, or one problem line when a damaged store makes that part throw. Exported so
 * a test reaches its busy rethrow, which the busy store's open stops before any part runs.
 */
export function checkPart(label, findProblems) {
  try {
    return findProblems();
  } catch (err) {
    const failure = asBusyError(err);
    if (failure.code === STORE_ERRORS.busy) throw failure;
    return [`${label}: the check could not run: ${err.message}`];
  }
}

/** Every problem `check` finds in the store under `root`, one line each, or [] when it finds none. */
export function checkStore(root) {
  const db = openStore(storePathOf(root), { readOnly: true });
  try {
    return [
      ...checkPart('quick_check', () => quickCheckProblems(db)),
      ...checkPart('foreign key', () => foreignKeyProblems(db)),
      ...checkPart('schema', () => schemaProblems(db)),
      ...checkPart('history', () => historyProblems(db)),
    ];
  } finally {
    db.close();
  }
}

// ---- backup

const backupStamp = (now) => new Date(now).toISOString().replace(/[-:.]/g, '');

/**
 * The files under a daily backup name in `folder`, oldest first. An `empty` one is a name that a running backup, or one
 * that never finished, reserved.
 */
function dailyBackups(folder) {
  const backups = [];
  if (!existsSync(folder)) return backups;
  for (const name of readdirSync(folder)) {
    const match = BACKUP_NAME_RE.exec(name);
    const file = path.join(folder, name);
    if (!match || match[1] !== 'daily' || !isFile(file)) continue;
    const [year, month, day, hour, minute, second, ms] = match.slice(2, 9).map(Number);
    const time = Date.UTC(year, month - 1, day, hour, minute, second, ms);
    backups.push({ file, time, n: Number(match[9] ?? 0), empty: statSync(file).size === 0 });
  }
  return backups.sort((a, b) => a.time - b.time || a.n - b.n);
}

/** The daily backups the --daily rule moves to the trash: all but the DAILY_KEEP newest, and each stale empty one. */
function prunableDailyBackups(folder, now) {
  const backups = dailyBackups(folder);
  const complete = backups.filter((backup) => !backup.empty);
  const staleEmpty = backups.filter((backup) => backup.empty && now - backup.time > DAILY_INTERVAL_MS);
  return [...complete.slice(0, -DAILY_KEEP), ...staleEmpty];
}

/** Creates an empty file under a backup name that holds the time, with a counter when the name is taken, and returns it. */
function reserveBackupName(folder, kind, now) {
  const stem = `aipg-store-${kind}-${backupStamp(now)}`;
  for (let n = 0; ; n++) {
    const file = path.join(folder, `${stem}${n === 0 ? '' : `-${n}`}.db`);
    try {
      closeSync(openSync(file, 'wx'));
      return file;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

/**
 * Writes a consistent copy of the store with VACUUM INTO and returns { written, skippedFor, trashed }. With `daily`
 * it writes one only when the newest daily backup is older than DAILY_INTERVAL_MS, and then moves every daily backup
 * but the DAILY_KEEP newest, and each empty daily file older than DAILY_INTERVAL_MS, to the trash.
 */
export function backupStore(root, { daily = false, now = Date.now() } = {}) {
  const folder = path.join(path.resolve(root), BACKUP_FOLDER);
  const db = openStore(storePathOf(root), { readOnly: true });
  const trashed = [];
  let written = null;

  try {
    const newest = daily ? dailyBackups(folder).filter((backup) => !backup.empty).at(-1) : null;
    if (newest && now - newest.time <= DAILY_INTERVAL_MS) return { written, skippedFor: newest.file, trashed };
    mkdirSync(folder, { recursive: true });
    written = reserveBackupName(folder, daily ? 'daily' : 'manual', now);
    try {
      db.prepare('VACUUM INTO ?').run(written);
    } catch (err) {
      removeOwnTempFiles(written);
      throw err;
    }
  } finally {
    db.close();
  }
  if (!daily) return { written, skippedFor: null, trashed };
  for (const old of prunableDailyBackups(folder, now)) {
    try {
      trash(old.file);
    } catch (err) {
      throw new Error(`The backup ${written} was written, and the old daily backup ${old.file} could not be moved to the trash: ${err.message}`, { cause: err });
    }
    trashed.push(old.file);
  }
  return { written, skippedFor: null, trashed };
}

// ---- restore

/**
 * Replaces the store under `root` with a copy of `backupFile`: it readies the copy under a temporary name, moves the
 * live store and its side files to the trash, and renames the copy into place, so no reader opens a half-written store.
 */
export function restoreStore(root, backupFile) {
  const target = storePathOf(root);
  const source = path.resolve(String(backupFile ?? ''));
  const tempPath = `${target}.restoring-${process.pid}-${randomUUID()}`;

  if (!isFile(target)) throw new StoreError(STORE_ERRORS.missing, `No state store exists at ${target}.`);
  if (!isFile(source)) throw new StoreError(STORE_ERRORS.missing, `The backup ${source} does not exist or is no file.`);
  if (sameFile(source, target)) {
    throw new StoreError(STORE_ERRORS.badInput, `The backup ${source} is the live store itself, so there is nothing to restore.`);
  }
  // A copy of the file alone would lack the writes its WAL still holds.
  if (isFile(`${source}-wal`) && statSync(`${source}-wal`).size > 0) {
    throw new StoreError(STORE_ERRORS.badInput, `The backup ${source} has a non-empty ${source}-wal beside it. Close every connection to it, or take a copy with store-admin backup, and restore that.`);
  }

  try {
    copyFileSync(source, tempPath, constants.COPYFILE_EXCL);
    // The copy keeps a read-only backup's mode, and SQLite cannot set WAL mode on a read-only file.
    chmodSync(tempPath, 0o600);
    prepareStoreCopy(tempPath);
  } catch (err) {
    removeOwnTempFiles(tempPath);
    const code = err instanceof StoreError ? err.code : STORE_ERRORS.openFailed;
    throw new StoreError(code, `The backup ${source} was not restored: ${err.message}`, { cause: err });
  }
  swapInStore(tempPath, target, source);
  return target;
}

/**
 * restoreStore's last step, exported so a test reaches its failures: moves the live store at `target` and its side
 * files to the trash and renames the readied copy at `tempPath` into place. On a failure it removes `tempPath` and
 * throws a message that names each file already in the trash and how to recover.
 */
export function swapInStore(tempPath, target, source) {
  const moved = [];

  try {
    for (const file of [target, ...sideFiles(target)].filter((side) => existsSync(side))) {
      trash(file);
      moved.push(file);
    }
    placeNewStore(tempPath, target);
  } catch (err) {
    removeOwnTempFiles(tempPath);
    const movedText = moved.length > 0 ? `${moved.join(' and ')} ${moved.length === 1 ? 'is' : 'are'} already in the trash` : 'nothing was moved';
    const recovery = moved.length > 0 ? ` ${source} is unchanged. Move ${moved.length === 1 ? 'that file' : 'those files'} back from the trash, then run the same restore again.` : '';
    throw new Error(`The restore stopped before it placed ${source}, and ${movedText}: ${err.message}${recovery}`, { cause: err });
  }
}

// ---- dump and load

function writeTableLines(db, table, file) {
  const fd = openSync(file, 'wx');
  let chunk = '';
  let count = 0;
  try {
    for (const row of db.prepare(`SELECT * FROM ${quoteName(table)}`).iterate()) {
      chunk += `${JSON.stringify(row)}\n`;
      count += 1;
      if (chunk.length >= TABLE_CHUNK_SIZE) {
        // writeFileSync on a descriptor loops until every byte is written, and writeSync may write part of a chunk.
        writeFileSync(fd, chunk);
        chunk = '';
      }
    }
    if (chunk) writeFileSync(fd, chunk);
  } finally {
    closeSync(fd);
  }
  return count;
}

/** Writes each table of the store as `<table>.jsonl` into `folder`, then the manifest, and returns the manifest. */
export function dumpStore(root, folder) {
  const target = path.resolve(String(folder ?? ''));
  const db = openStore(storePathOf(root), { readOnly: true });
  const manifest = { schemaVersion: null, tables: {} };

  try {
    if (existsSync(target) && !statSync(target).isDirectory()) {
      throw new StoreError(STORE_ERRORS.badInput, `The dump folder ${target} is a file.`);
    }
    if (existsSync(target) && readdirSync(target).length > 0) {
      throw new StoreError(STORE_ERRORS.badInput, `The dump folder ${target} already holds files, and a dump goes only into an empty folder.`);
    }
    mkdirSync(target, { recursive: true });
    // One read transaction, so every table comes from the same moment of the store.
    db.exec('BEGIN');
    manifest.schemaVersion = db.prepare('PRAGMA user_version').get().user_version;
    for (const table of tableNames(db)) manifest.tables[table] = writeTableLines(db, table, path.join(target, `${table}.jsonl`));
    db.exec('COMMIT');
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    db.close();
  }
  // Written last, so a dump that stopped part way has no manifest and load refuses it.
  writeFileSync(path.join(target, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  return manifest;
}

function readManifest(folder) {
  const file = path.join(folder, MANIFEST_FILE);
  let manifest = null;

  if (!isFile(file)) throw new StoreError(STORE_ERRORS.badInput, `${folder} holds no ${MANIFEST_FILE}, so it is no complete dump.`);
  try {
    manifest = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new StoreError(STORE_ERRORS.badInput, `${file} is no JSON: ${err.message}`, { cause: err });
  }
  const counts = Object.values(manifest?.tables ?? {});
  if (typeof manifest?.tables !== 'object' || manifest.tables === null || Array.isArray(manifest.tables)
    || !counts.every((count) => Number.isInteger(count) && count >= 0)) {
    throw new StoreError(STORE_ERRORS.badInput, `${file} holds no "tables" object that maps each table to its row count.`);
  }
  if (manifest.schemaVersion !== SCHEMA_VERSION) {
    throw new StoreError(STORE_ERRORS.badInput, `The dump in ${folder} is of schema number ${JSON.stringify(manifest.schemaVersion)}, and this tool loads schema number ${SCHEMA_VERSION}.`);
  }
  return manifest;
}

/**
 * Calls `onLine(line, number)` for each line of `file`, read in chunks so the file is never one string, and returns
 * the line count. A last line with no line break counts, and an empty text after the last line break does not.
 */
function forEachLine(file, onLine) {
  const fd = openSync(file, 'r');
  const buffer = Buffer.alloc(TABLE_CHUNK_SIZE);
  // Joins a character whose UTF-8 bytes two chunks split.
  const decoder = new StringDecoder('utf8');
  let parts = [];
  let count = 0;

  try {
    for (let bytes = readSync(fd, buffer); bytes > 0; bytes = readSync(fd, buffer)) {
      const text = decoder.write(buffer.subarray(0, bytes));
      let start = 0;
      for (let end = text.indexOf('\n'); end !== -1; end = text.indexOf('\n', start)) {
        parts.push(text.slice(start, end));
        count += 1;
        onLine(parts.join(''), count);
        parts = [];
        start = end + 1;
      }
      parts.push(text.slice(start));
    }
    parts.push(decoder.end());
  } finally {
    closeSync(fd);
  }
  const last = parts.join('');
  if (last === '') return count;
  count += 1;
  onLine(last, count);
  return count;
}

/** Inserts the rows of the dump file of `table`, and refuses a row the store refuses or a count the manifest lacks. */
function insertTableRows(db, folder, table, expectedCount) {
  const file = path.join(folder, `${table}.jsonl`);
  const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((column) => column.name);
  const expectedKeys = [...columns].sort().join(',');
  const insert = db.prepare(`INSERT INTO ${quoteName(table)}(${columns.map(quoteName).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);

  const count = forEachLine(file, (line, number) => {
    let row = null;
    try {
      row = JSON.parse(line);
    } catch (err) {
      throw new StoreError(STORE_ERRORS.badInput, `${file} line ${number} is no JSON: ${err.message}`, { cause: err });
    }
    if (typeof row !== 'object' || row === null || Object.keys(row).sort().join(',') !== expectedKeys) {
      throw new StoreError(STORE_ERRORS.badInput, `${file} line ${number} is no row with the columns ${columns.join(', ')}.`);
    }
    try {
      insert.run(...columns.map((column) => row[column]));
    } catch (err) {
      throw new StoreError(STORE_ERRORS.badInput, `${file} line ${number} was refused: ${err.message}`, { cause: err });
    }
  });
  if (count !== expectedCount) {
    throw new StoreError(STORE_ERRORS.badInput, `${file} holds ${count} rows, and ${MANIFEST_FILE} says ${expectedCount}.`);
  }
}

/**
 * Fires each pair trigger of the schema once on the loaded rows, since an insert trigger that reads a table load has
 * not filled yet is silent. Each `<name>_update` trigger with an `<name>_insert` twin repeats the twin's check, so an
 * UPDATE that sets each column the update trigger names to itself runs that check on every row.
 */
function checkTriggerPairs(db, folder) {
  const triggers = db.prepare("SELECT name, tbl_name AS tableName, sql FROM sqlite_schema WHERE type = 'trigger'").all();
  const names = new Set(triggers.map((trigger) => trigger.name));
  const columnsByTable = new Map();

  for (const { name, tableName, sql } of triggers) {
    const columnList = /\bBEFORE\s+UPDATE\s+OF\s+(\w+(?:\s*,\s*\w+)*)\s+ON\b/i.exec(sql)?.[1];
    if (!name.endsWith('_update') || !names.has(name.replace(/_update$/, '_insert')) || !columnList) continue;
    const columns = columnsByTable.get(tableName) ?? new Set();
    for (const column of columnList.split(',')) columns.add(column.trim());
    columnsByTable.set(tableName, columns);
  }
  for (const [table, columns] of columnsByTable) {
    try {
      db.exec(`UPDATE ${quoteName(table)} SET ${[...columns].map((column) => `${quoteName(column)} = ${quoteName(column)}`).join(', ')}`);
    } catch (err) {
      throw new StoreError(STORE_ERRORS.badInput, `The dump in ${folder} holds a ${table} row that the store refuses: ${err.message}`, { cause: err });
    }
  }
}

/** Replaces every row of the new store `db` with the dump's rows. Runs inside withWrite. */
function fillFromDump(db, folder, manifest) {
  const tables = tableNames(db);
  const missing = tables.filter((table) => !Object.hasOwn(manifest.tables, table));
  const extra = Object.keys(manifest.tables).filter((table) => !tables.includes(table));
  const absentFile = tables.find((table) => !isFile(path.join(folder, `${table}.jsonl`)));

  if (missing.length > 0 || extra.length > 0) {
    throw new StoreError(STORE_ERRORS.badInput, `The tables of ${MANIFEST_FILE} differ from those of a new store: missing ${missing.join(', ') || 'none'}, extra ${extra.join(', ') || 'none'}.`);
  }
  if (absentFile) throw new StoreError(STORE_ERRORS.badInput, `The dump in ${folder} has no ${absentFile}.jsonl.`);
  // The tables reference each other in a cycle, so foreign keys are checked once, at the commit.
  db.exec('PRAGMA defer_foreign_keys = ON');
  for (const table of tables) db.exec(`DELETE FROM ${quoteName(table)}`);
  for (const table of tables) insertTableRows(db, folder, table, manifest.tables[table]);
  checkTriggerPairs(db, folder);
}

/** Builds a new store under `root` from the dump in `folder`, under a temporary name it renames into place. */
export function loadStore(root, folder) {
  const target = storePathOf(root);
  const source = path.resolve(String(folder ?? ''));
  const loadPath = `${target}.loading-${process.pid}-${randomUUID()}`;
  const occupied = [target, ...sideFiles(target)].filter((file) => existsSync(file));
  let db = null;

  if (occupied.length > 0) {
    throw new StoreError(STORE_ERRORS.exists, `The dump was not loaded, since ${occupied.join(' and ')} already ${occupied.length === 1 ? 'exists' : 'exist'}.`);
  }
  const manifest = readManifest(source);
  createStore(loadPath, { toolVersion: storeToolVersion() });
  try {
    db = openStore(loadPath);
    withWrite(db, (conn) => fillFromDump(conn, source, manifest));
    db.close();
  } catch (err) {
    if (db?.isOpen) db.close();
    removeOwnTempFiles(loadPath);
    if (err instanceof StoreError) throw err;
    throw new StoreError(STORE_ERRORS.badInput, `The dump in ${source} was not loaded: ${err.message}`, { cause: err });
  }
  placeNewStore(loadPath, target);
  return target;
}

// ---- CLI

class UsageError extends Error {}

/** Reads argv into { help } or { verb, root, positional, daily }, or throws a UsageError. */
export function parseArgs(argv) {
  const [verb, ...rest] = argv;
  const positional = [];
  let root = null;
  let daily = false;

  if (argv.includes('--help')) return { help: true };
  if (!Object.hasOwn(VERB_POSITIONALS, verb ?? '')) throw new UsageError(verb ? `unknown verb ${verb}` : 'no verb given');
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--root') {
      root = rest[++i] ?? null;
      if (!root || root.startsWith('--')) throw new UsageError('--root needs a folder');
    } else if (arg === '--daily' && verb === 'backup') {
      daily = true;
    } else if (arg.startsWith('--')) {
      throw new UsageError(`unknown argument ${arg} for ${verb}`);
    } else {
      positional.push(arg);
    }
  }
  if (!root) throw new UsageError(`${verb} needs --root <root>`);
  if (positional.length !== VERB_POSITIONALS[verb]) {
    throw new UsageError(`${verb} takes ${VERB_POSITIONALS[verb]} argument${VERB_POSITIONALS[verb] === 1 ? '' : 's'} besides --root, and got ${positional.length}`);
  }
  return { help: false, verb, root, positional, daily };
}

/** Runs one verb and returns { lines, exit }. */
function runVerb({ verb, root, positional, daily }) {
  if (verb === 'init') return { lines: [initStore(root)], exit: EXIT.ok };
  if (verb === 'check') {
    const problems = checkStore(root);
    if (problems.length > 0) return { lines: problems, exit: EXIT.problems };
    return { lines: [`The state store at ${storePathOf(root)} passed check.`], exit: EXIT.ok };
  }
  if (verb === 'backup') {
    const result = backupStore(root, { daily });
    if (!result.written) return { lines: [`No daily backup was written, since ${result.skippedFor} is not older than 24 hours.`], exit: EXIT.ok };
    return { lines: [result.written, ...result.trashed.map((file) => `trashed ${file}`)], exit: EXIT.ok };
  }
  if (verb === 'restore') return { lines: [restoreStore(root, positional[0])], exit: EXIT.ok };
  if (verb === 'dump') {
    const manifest = dumpStore(root, positional[0]);
    return { lines: [`${path.resolve(positional[0])} holds ${Object.keys(manifest.tables).length} tables.`], exit: EXIT.ok };
  }
  return { lines: [loadStore(root, positional[0])], exit: EXIT.ok };
}

const oneLine = (text) => String(text).replace(/\r?\n/g, ' ');

export function main(argv) {
  let args = null;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    process.stderr.write(`store-admin: ${err.message}\n${USAGE}\n`);
    return EXIT.failed;
  }
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return EXIT.ok;
  }
  try {
    const { lines, exit } = runVerb(args);
    process.stdout.write(lines.map((line) => `${oneLine(line)}\n`).join(''));
    return exit;
  } catch (err) {
    const failure = asBusyError(err);
    process.stderr.write(`store-admin: ${oneLine(failure.message)}\n`);
    return failure.code === STORE_ERRORS.busy ? EXIT.busy : EXIT.failed;
  }
}

// Realpath BOTH sides: a symlink or junction in the script path makes argv[1] differ from import.meta.url,
// and a false `invokedDirectly` prints nothing at exit 0. Holds under `--preserve-symlinks-main` too.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

if (invokedDirectly) process.exitCode = main(process.argv.slice(2));
