// tools/store-db.mjs: the state store module. It creates and opens the store, one SQLite file, and runs every write.
//
//   import { createStore, openStore, withWrite, storeBody, inWrite, applyMigration } from './store-db.mjs'
//   createStore(path, { toolVersion, schema })    -> the resolved path of a new store, created from the schema's source
//   openStore(path, { readOnly })                 -> a DatabaseSync connection to an existing store
//   withWrite(db, (db) => result, { schemaVersion }) -> result, after one BEGIN IMMEDIATE transaction commits
//   storeBody(db, text)                           -> the document_body row of text, inside withWrite
//   inWrite(db)                                   -> whether db is inside the transaction of a withWrite call
//   applyMigration(db, migration, { toolVersion, deadLaunches }) -> true, or false when the store held it
//
// A schema is { path, version, migrations }, and STORE_SCHEMA is this tool's own. A migration is { version, name,
// kind, sql }, of kind additive or rebuild, and the store's migration table holds the SHA-256 of each applied sql.
// A rebuild's sql runs with no view or trigger in the store, and the runner recreates each one the sql does not
// create, so a rebuild removes none, and refuses one that does not compile after it. check compares each object's
// SQL text with a new store's, so store-schema.sql writes each object as its migration leaves it, and a rebuilt
// table's name in double quotes, as SQLite's rename does.
// Every tool that changes the store calls this module, and no other code writes the file. A failure the module
// expects throws a StoreError whose `code` is a value of STORE_ERRORS. STORE_ERRORS.busy alone means that running
// the same command again may succeed. Needs Node 22.16 or a later Node 22, or Node 24 or later, and imports node:sqlite
// with no dependency.

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const NODE_FLOOR = '22.16';
// Node 23 has no DatabaseSync.isTransaction, which came in 22.16 and 24.0, so the floor skips that major.
const NODE_NEXT_MAJOR = 24;
export const SCHEMA_VERSION = 0;
// 'AIPG' in ASCII, so a file another program made is never taken for a store.
export const APPLICATION_ID = 0x41495047;
export const BUSY_TIMEOUT_MS = 10_000;
export const SCHEMA_PATH = fileURLToPath(new URL('./store-schema.sql', import.meta.url));
export const MIGRATION_KINDS = Object.freeze(['additive', 'rebuild']);
// Empty before the release, since until then a schema change edits store-schema.sql in place.
export const MIGRATIONS = Object.freeze([]);
export const STORE_SCHEMA = Object.freeze({ path: SCHEMA_PATH, version: SCHEMA_VERSION, migrations: MIGRATIONS });
export const META_KEYS = Object.freeze({
  createdAt: 'created_at', toolVersion: 'tool_version', minWriterVersion: 'min_writer_version', released: 'released',
});
export const STORE_ERRORS = Object.freeze({
  busy: 'STORE_BUSY',
  exists: 'STORE_EXISTS',
  missing: 'STORE_MISSING',
  notStore: 'STORE_NOT_A_STORE',
  writerTooOld: 'STORE_WRITER_TOO_OLD',
  needsMigrate: 'STORE_NEEDS_MIGRATE',
  migrationsDiffer: 'STORE_MIGRATIONS_DIFFER',
  launchOpen: 'STORE_LAUNCH_OPEN',
  migrationFailed: 'STORE_MIGRATION_FAILED',
  badInput: 'STORE_BAD_INPUT',
  createFailed: 'STORE_CREATE_FAILED',
  openFailed: 'STORE_OPEN_FAILED',
});

// Node 22 prints this once when node:sqlite loads. Node 24 prints nothing.
const SQLITE_WARNING_PREFIX = 'SQLite is an experimental feature';
const SQLITE_BUSY = 5;
const SQLITE_NOT_A_DATABASE = 26;
// SQLite keeps a rollback journal, a WAL and its index beside the store file. A stale one beside a new store corrupts it.
const SIDE_FILE_SUFFIXES = ['-journal', '-wal', '-shm'];
// DatabaseSync shows no read-only flag, and BEGIN IMMEDIATE succeeds on a read-only connection.
const readOnlyConnections = new WeakSet();
// A transaction a caller opened itself skips withWrite's version check, so inWrite asks for withWrite's own.
const writingConnections = new WeakSet();

export class StoreError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'StoreError';
    this.code = code;
  }
}

/** The one line that stops a tool on a Node below NODE_FLOOR or on Node 23, or '' when `version` meets the floor. */
export function nodeVersionProblem(version) {
  const match = /^(\d+)\.(\d+)\.\d+/.exec(String(version));
  const [floorMajor, floorMinor] = NODE_FLOOR.split('.').map(Number);
  const needs = `The state store needs Node ${NODE_FLOOR} or a later Node ${floorMajor}, or Node ${NODE_NEXT_MAJOR} or later`;
  if (!match) return `${needs}, and the Node version "${version}" cannot be read.`;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const meetsFloor = major >= NODE_NEXT_MAJOR || (major === floorMajor && minor >= floorMinor);
  return meetsFloor ? '' : `${needs}, and this is Node ${version}.`;
}

/** True for the one experimental warning node:sqlite emits on load. Takes process.emitWarning's first two arguments. */
export function isSqliteLoadWarning(warning, typeOrOptions) {
  const optionType = typeof typeOrOptions === 'string' ? typeOrOptions : typeOrOptions?.type;
  const name = warning instanceof Error ? warning.name : (optionType ?? 'Warning');
  const message = warning instanceof Error ? warning.message : String(warning);
  return name === 'ExperimentalWarning' && message.startsWith(SQLITE_WARNING_PREFIX);
}

/** Wraps process.emitWarning so the node:sqlite load warning is dropped and every other warning still reaches `emit`. */
export function dropSqliteLoadWarning(emit) {
  return function emitWarning(warning, ...rest) {
    if (isSqliteLoadWarning(warning, rest[0])) return undefined;
    return emit.call(this, warning, ...rest);
  };
}

/** Awaits `load()` with process.emitWarning wrapped by dropSqliteLoadWarning, and restores it however `load` ends. */
export async function loadWithoutSqliteWarning(load) {
  const originalEmit = process.emitWarning;
  process.emitWarning = dropSqliteLoadWarning(originalEmit);
  try {
    return await load();
  } finally {
    process.emitWarning = originalEmit;
  }
}

const nodeProblem = nodeVersionProblem(process.versions.node);
if (nodeProblem) {
  process.stderr.write(`${nodeProblem}\n`);
  process.exit(1);
}
const { DatabaseSync } = await loadWithoutSqliteWarning(() => import('node:sqlite'));

/** The paths of the rollback journal, WAL and WAL index that SQLite keeps beside the store at `storePath`. */
export const sideFiles = (storePath) => SIDE_FILE_SUFFIXES.map((suffix) => `${storePath}${suffix}`);
const isSqliteCode = (err, code) => err?.code === 'ERR_SQLITE_ERROR' && (err.errcode & 0xff) === code;

/** Every connection runs with the same busy timeout, sync level and foreign keys. */
function configure(db) {
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;`);
}

function requireWal(db, filePath) {
  const journalMode = db.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode;
  if (journalMode !== 'wal') {
    throw new StoreError(STORE_ERRORS.createFailed, `SQLite refused WAL mode for ${filePath} and kept "${journalMode}".`);
  }
}

function busyError(err) {
  return new StoreError(
    STORE_ERRORS.busy,
    'The state store was busy, since another command held its write lock past the busy timeout. Run the same command again.',
    { cause: err },
  );
}

/** The busy StoreError for a SQLite busy failure, and `err` itself for any other. */
export const asBusyError = (err) => (isSqliteCode(err, SQLITE_BUSY) ? busyError(err) : err);

/** Removes a file the caller made and its side files, which no other writer shares. */
export function removeOwnTempFiles(tempPath) {
  for (const file of [tempPath, ...sideFiles(tempPath)]) {
    try { unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
}

const occupiedPaths = (target) => [target, ...sideFiles(target)].filter((file) => existsSync(file));

export const quoteName = (name) => `"${String(name).replaceAll('"', '""')}"`;

/** The SHA-256 of a migration's sql as UTF-8, which the store's migration table holds for each applied one. */
export const migrationHash = (migration) => createHash('sha256').update(migration.sql, 'utf8').digest('hex');

/** What makes `migration` invalid as the one after number `previous`, or '' when it is valid. */
function migrationProblem(migration, previous = 0) {
  const label = `migration ${JSON.stringify(migration?.version)}`;

  if (!Number.isInteger(migration?.version) || migration.version <= previous) return `${label} is no whole number above ${previous}.`;
  if (typeof migration.name !== 'string' || migration.name.trim() === '') return `${label} has no name.`;
  if (!MIGRATION_KINDS.includes(migration.kind)) return `${label} has the kind ${JSON.stringify(migration.kind)}, which is not ${MIGRATION_KINDS.join(' or ')}.`;
  if (typeof migration.sql !== 'string' || migration.sql.trim() === '') return `${label} has no sql.`;
  return '';
}

function schemaDefinitionProblem(schema) {
  const migrations = schema?.migrations;
  let previous = 0;

  if (typeof schema?.path !== 'string' || schema.path === '') return 'it names no schema source.';
  if (!Number.isInteger(schema.version) || schema.version < 0) return `its version ${JSON.stringify(schema.version)} is no whole number.`;
  if (!Array.isArray(migrations)) return 'its migrations are no list.';
  for (const migration of migrations) {
    const problem = migrationProblem(migration, previous);
    if (problem) return problem;
    previous = migration.version;
  }
  // migrate sets the store's schema number to each migration's number, so the last one must reach the schema's.
  if (migrations.length > 0 && previous !== schema.version) return `its last migration is ${previous}, and its version is ${schema.version}.`;
  return '';
}

/** Throws a badInput StoreError unless `schema` names a source, a version and migrations numbered upward to it. */
export function validateSchema(schema) {
  const problem = schemaDefinitionProblem(schema);
  if (problem) throw new StoreError(STORE_ERRORS.badInput, `The schema definition is invalid: ${problem}`);
}

/**
 * Creates a new store at `storePath` from `schema` and returns its resolved path. It writes the file under a temporary
 * name beside the target, sets WAL mode, and renames it, so no reader opens a store that is half made.
 */
export function createStore(storePath, { toolVersion, schema = STORE_SCHEMA } = {}) {
  const target = path.resolve(String(storePath ?? ''));
  const folder = path.dirname(target);
  const tempPath = `${target}.creating-${process.pid}-${randomUUID()}`;
  const occupied = occupiedPaths(target);
  const occupiedVerb = occupied.length === 1 ? 'exists' : 'exist';

  if (!storePath) throw new StoreError(STORE_ERRORS.badInput, 'createStore needs the path of the store to create.');
  if (typeof toolVersion !== 'string' || toolVersion.trim() === '') {
    throw new StoreError(STORE_ERRORS.badInput, 'createStore needs the creating tool\'s version as a non-empty string.');
  }
  validateSchema(schema);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new StoreError(STORE_ERRORS.missing, `The state store was not created, since its folder ${folder} does not exist or is no folder.`);
  }
  if (occupied.length > 0) {
    throw new StoreError(STORE_ERRORS.exists, `The state store was not created, since ${occupied.join(' and ')} already ${occupiedVerb}.`);
  }

  writeNewStore(tempPath, toolVersion, schema);
  placeNewStore(tempPath, target);
  return target;
}

/**
 * The lowest writer number of a new store of `schema`, equal to that of a store migrate brings to it: the last
 * rebuild's number, else the number below the first migration, where the store the list starts from stands, or the
 * schema's own number when it has no migration.
 */
function newStoreMinWriter(schema) {
  const lastRebuild = schema.migrations.findLast((migration) => migration.kind === 'rebuild');
  if (lastRebuild) return lastRebuild.version;
  return schema.migrations.length > 0 ? schema.migrations[0].version - 1 : schema.version;
}

function recordMigration(db, migration, toolVersion, appliedAt) {
  db.prepare('INSERT INTO migration(version, name, source_sha256, applied_at, tool_version) VALUES (?, ?, ?, ?, ?)')
    .run(migration.version, migration.name, migrationHash(migration), appliedAt, toolVersion);
}

/**
 * createStore's first step, exported so a test reaches its failure path: writes a complete store at `tempPath` and
 * closes it, or removes `tempPath` and its side files, which no other writer shares, and throws. The schema source
 * already holds every migration's result, so the new store records each migration of `schema` as applied.
 */
export function writeNewStore(tempPath, toolVersion, schema = STORE_SCHEMA) {
  const now = Date.now();
  let db = null;

  try {
    const source = readFileSync(schema.path, 'utf8');
    db = new DatabaseSync(tempPath);
    configure(db);
    requireWal(db, tempPath);
    db.exec('BEGIN IMMEDIATE');
    db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${schema.version};`);
    db.exec(source);
    const insertMeta = db.prepare('INSERT INTO store_meta(key, value) VALUES (?, ?)');
    insertMeta.run(META_KEYS.createdAt, String(now));
    insertMeta.run(META_KEYS.toolVersion, toolVersion);
    insertMeta.run(META_KEYS.minWriterVersion, String(newStoreMinWriter(schema)));
    insertMeta.run(META_KEYS.released, '0');
    for (const migration of schema.migrations) recordMigration(db, migration, toolVersion, now);
    db.exec('COMMIT');
    db.close();
  } catch (err) {
    if (db?.isOpen) db.close();
    removeOwnTempFiles(tempPath);
    if (err instanceof StoreError) throw err;
    throw new StoreError(STORE_ERRORS.createFailed, `The state store could not be written at ${tempPath}: ${err.message}`, { cause: err });
  }
}

/**
 * createStore's second step, exported so a test reaches its refusals: renames the closed store at `tempPath` to
 * `target`, or removes `tempPath` and its side files and throws.
 */
export function placeNewStore(tempPath, target) {
  let leftSideFiles = [];
  let occupied = [];

  try {
    // The last connection's close folds the WAL into the file. A side file left here would not follow the rename.
    leftSideFiles = sideFiles(tempPath).filter((file) => existsSync(file));
    if (leftSideFiles.length > 0) {
      throw new StoreError(STORE_ERRORS.createFailed, `SQLite left ${leftSideFiles.join(' and ')} beside ${tempPath} after closing it.`);
    }
    occupied = occupiedPaths(target);
    if (occupied.length > 0) {
      throw new StoreError(STORE_ERRORS.exists, `The state store was not created, since ${occupied.join(' and ')} appeared while it was being made.`);
    }
    renameSync(tempPath, target);
  } catch (err) {
    removeOwnTempFiles(tempPath);
    if (err instanceof StoreError) throw err;
    throw new StoreError(STORE_ERRORS.createFailed, `The state store could not be moved from ${tempPath} to ${target}: ${err.message}`, { cause: err });
  }
}

/** The lines of SQLite's quick check of `db` other than 'ok', or the error of a check that a damaged page stops. */
export function quickCheck(db) {
  try {
    return db.prepare('PRAGMA quick_check').all().map((row) => row.quick_check).filter((line) => line !== 'ok');
  } catch (err) {
    if (isSqliteCode(err, SQLITE_BUSY)) throw busyError(err);
    return [err.message];
  }
}

/**
 * Readies a copy of a store at `tempPath` for placeNewStore: refuses a file that is no state store or fails SQLite's
 * quick check, sets WAL mode, since a copy that VACUUM INTO made keeps a rollback journal, and closes it. It returns the
 * storeMigrationDifferences between the copy and `migrations`, or one entry of kind 'unreadable' when the copy's
 * migration table cannot be read. On a failure it removes `tempPath` and its side files, which no other writer shares,
 * and throws.
 */
export function prepareStoreCopy(tempPath, migrations = STORE_SCHEMA.migrations) {
  let db = null;
  let problems = [];
  let differences = [];

  try {
    db = openStore(tempPath);
    problems = quickCheck(db);
    if (problems.length > 0) {
      throw new StoreError(STORE_ERRORS.notStore, `${tempPath} is a damaged state store: ${problems.join('; ')}`);
    }
    requireWal(db, tempPath);
    try {
      differences = storeMigrationDifferences(db, migrations);
    } catch (err) {
      // restore places any state store, and check reports a migration table the store cannot read.
      if (err.code !== STORE_ERRORS.notStore) throw err;
      differences = [{ version: null, kind: 'unreadable', text: err.message }];
    }
    db.close();
  } catch (err) {
    if (db?.isOpen) db.close();
    removeOwnTempFiles(tempPath);
    if (err instanceof StoreError) throw err;
    throw new StoreError(STORE_ERRORS.openFailed, `The store copy at ${tempPath} could not be readied: ${err.message}`, { cause: err });
  }
  return differences;
}

/** Opens an existing store for reading and writing, or with `readOnly` for reading only. */
export function openStore(storePath, { readOnly = false } = {}) {
  const target = path.resolve(String(storePath ?? ''));
  let db = null;
  let applicationId = null;

  if (!storePath) throw new StoreError(STORE_ERRORS.badInput, 'openStore needs the path of the store to open.');
  if (!existsSync(target) || !statSync(target).isFile()) {
    throw new StoreError(STORE_ERRORS.missing, `No state store exists at ${target}.`);
  }

  try {
    db = new DatabaseSync(target, { readOnly });
    configure(db);
    applicationId = db.prepare('PRAGMA application_id').get()?.application_id;
  } catch (err) {
    if (db?.isOpen) db.close();
    if (isSqliteCode(err, SQLITE_BUSY)) throw busyError(err);
    if (isSqliteCode(err, SQLITE_NOT_A_DATABASE)) {
      throw new StoreError(STORE_ERRORS.notStore, `${target} is not a state store: it is no SQLite database.`, { cause: err });
    }
    throw new StoreError(STORE_ERRORS.openFailed, `The state store at ${target} could not be opened: ${err.message}`, { cause: err });
  }
  if (applicationId !== APPLICATION_ID) {
    db.close();
    throw new StoreError(STORE_ERRORS.notStore, `${target} is not a state store: its application_id is ${applicationId}, not ${APPLICATION_ID}.`);
  }
  if (readOnly) readOnlyConnections.add(db);
  return db;
}

function readVersions(db) {
  const storeVersion = db.prepare('PRAGMA user_version').get()?.user_version;
  const minWriterText = db.prepare('SELECT value FROM store_meta WHERE key = ?').get(META_KEYS.minWriterVersion)?.value;
  // Number() reads '' as 0 and ' 3 ' as 3, so only plain digits count as a writer number.
  const minWriterVersion = /^\d+$/.test(minWriterText ?? '') ? Number(minWriterText) : NaN;
  if (!Number.isInteger(minWriterVersion)) {
    throw new StoreError(STORE_ERRORS.notStore, `The state store holds no lowest writer number in store_meta (found ${JSON.stringify(minWriterText ?? null)}).`);
  }
  return { storeVersion, minWriterVersion };
}

function versionRefusal({ storeVersion, minWriterVersion }, schemaVersion) {
  if (schemaVersion < minWriterVersion) {
    return new StoreError(STORE_ERRORS.writerTooOld, `This tool writes schema number ${schemaVersion}, and the state store accepts writers from number ${minWriterVersion}. Use a newer tool.`);
  }
  if (schemaVersion > storeVersion) {
    return new StoreError(STORE_ERRORS.needsMigrate, `This tool writes schema number ${schemaVersion}, and the state store is at number ${storeVersion}. Run store-admin migrate first.`);
  }
  return null;
}

/** Refuses a connection a write transaction of `caller` cannot run on. */
function refuseUnwritable(db, caller) {
  if (!db?.isOpen) throw new StoreError(STORE_ERRORS.badInput, `${caller} needs an open connection from openStore.`);
  if (readOnlyConnections.has(db)) {
    throw new StoreError(STORE_ERRORS.badInput, `${caller} needs a connection that openStore opened for writing, and this one was opened read-only.`);
  }
  // A nested call's failed BEGIN would reach the caller's ROLLBACK and end the outer transaction.
  if (db.isTransaction) {
    throw new StoreError(STORE_ERRORS.badInput, `${caller} was called inside an open transaction, and it runs only its own.`);
  }
}

/**
 * Runs `work(db)` in one BEGIN IMMEDIATE transaction and returns its result. It reads the store's schema number and
 * lowest writer number inside the transaction, refuses a caller whose `schemaVersion` does not fit them, and commits,
 * or rolls back on any error. `work` must be a plain synchronous function, since the transaction ends when it returns.
 */
export function withWrite(db, work, { schemaVersion = SCHEMA_VERSION } = {}) {
  const workKind = Object.prototype.toString.call(work).slice('[object '.length, -1);
  let result = null;

  refuseUnwritable(db, 'withWrite');
  if (typeof work !== 'function') throw new StoreError(STORE_ERRORS.badInput, 'withWrite needs a function to run.');
  // An async or generator body runs on after the commit, outside the transaction and its version check.
  if (workKind !== 'Function') {
    throw new StoreError(STORE_ERRORS.badInput, `withWrite needs a plain synchronous function, got a function of kind ${workKind}.`);
  }
  if (!Number.isInteger(schemaVersion)) {
    throw new StoreError(STORE_ERRORS.badInput, `withWrite needs an integer schemaVersion, got ${JSON.stringify(schemaVersion)}.`);
  }

  try {
    db.exec('BEGIN IMMEDIATE');
    const refusal = versionRefusal(readVersions(db), schemaVersion);
    if (refusal) throw refusal;
    writingConnections.add(db);
    result = work(db);
    if (typeof result?.then === 'function') {
      // The refusal leaves the promise unawaited, and its rejection would end the process.
      result.then(null, () => {});
      throw new StoreError(STORE_ERRORS.badInput, 'withWrite ran a work function that returned a promise. The work must be synchronous.');
    }
    db.exec('COMMIT');
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw asBusyError(err);
  } finally {
    writingConnections.delete(db);
  }
  return result;
}

/** Whether `db` is inside the transaction of a withWrite call. */
export const inWrite = (db) => writingConnections.has(db) && db.isTransaction;

/**
 * Returns the document_body row that holds `text`, found by the SHA-256 of its UTF-8 bytes as given, and adds the
 * row when none holds it. It runs inside withWrite.
 */
export function storeBody(db, text) {
  if (!inWrite(db)) throw new StoreError(STORE_ERRORS.badInput, 'storeBody writes the store, so it runs inside withWrite.');
  if (typeof text !== 'string') throw new StoreError(STORE_ERRORS.badInput, `storeBody needs a string, got ${typeof text}.`);
  // A lone surrogate has no UTF-8 form, so two different strings would share one hash.
  if (!text.isWellFormed()) throw new StoreError(STORE_ERRORS.badInput, 'storeBody needs well-formed text, and this text holds a lone surrogate.');

  const bytes = Buffer.from(text, 'utf8');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const existing = db.prepare('SELECT * FROM document_body WHERE sha256 = ?').get(sha256);
  if (existing) return existing;
  return db.prepare('INSERT INTO document_body(sha256, bytes, text, created_at) VALUES (?, ?, ?, ?) RETURNING *')
    .get(sha256, bytes.length, text, Date.now());
}

// ---- migrations

export const migrationLabel = (migration) => `migration ${migration.version} (${migration.name})`;
// The newest run decides, since a replay starts after its launch's first run ended. A launch with no run is open too.
const OPEN_LAUNCHES_SQL = `SELECT launch_id FROM launch l WHERE reserve_case = 'reserved'
  AND (SELECT ended_at FROM workflow_run w WHERE w.launch_id = l.launch_id ORDER BY workflow_run_id DESC LIMIT 1) IS NULL
  ORDER BY launch_id`;

/**
 * The store's applied migrations, lowest number first, as rows { version, name, source_sha256 }. It throws a busy
 * StoreError for a busy store, and one of code notStore when the store lacks a readable migration table.
 */
export function appliedMigrations(db) {
  try {
    return db.prepare('SELECT version, name, source_sha256 FROM migration ORDER BY version').all();
  } catch (err) {
    const failure = asBusyError(err);
    if (failure instanceof StoreError) throw failure;
    throw new StoreError(STORE_ERRORS.notStore, `The state store's migration table cannot be read, so its migrations cannot be compared with this tool's list: ${err.message}`, { cause: err });
  }
}

/**
 * Each number at which the applied migrations `applied` and the list `migrations` differ, lowest first, as
 * { version, kind, text }. The kind is 'missing' when the store lacks the migration, 'skipped' when it lacks it although
 * the store's schema number `storeVersion` is at or past it, 'unknown' when the list lacks it, and 'changed' when the
 * two source hashes differ.
 */
export function migrationDifferences(applied, migrations, storeVersion = 0) {
  const own = new Map(migrations.map((migration) => [migration.version, migration]));
  const stored = new Map(applied.map((row) => [row.version, row]));
  const versions = [...new Set([...own.keys(), ...stored.keys()])].sort((a, b) => a - b);
  const differences = [];

  for (const version of versions) {
    const mine = own.get(version);
    const row = stored.get(version);
    const ownHash = mine ? migrationHash(mine) : null;
    if (!row && version <= storeVersion) {
      differences.push({ version, kind: 'skipped', text: `The state store is at schema number ${storeVersion} and holds no row for ${migrationLabel(mine)}, so it did not reach that number through this tool's list` });
    } else if (!row) {
      differences.push({ version, kind: 'missing', text: `The state store lacks ${migrationLabel(mine)} of this tool's list` });
    } else if (!mine) {
      differences.push({ version, kind: 'unknown', text: `The state store holds ${migrationLabel(row)}, which this tool's list lacks` });
    } else if (row.source_sha256 !== ownHash) {
      differences.push({ version, kind: 'changed', text: `The state store's ${migrationLabel(row)} has the source hash ${row.source_sha256.slice(0, 12)}, and this tool's has ${ownHash.slice(0, 12)}` });
    }
  }
  return differences;
}

/** True when migrate closes every one of migrationDifferences' entries `differences`, since the store only lacks some above its schema number. */
export const migrateCloses = (differences) => differences.every((difference) => difference.kind === 'missing');

/** The StoreError that stops a tool on migrationDifferences' entries `differences`, naming the first of them. */
export function migrationRefusal(differences) {
  const first = differences[0];
  if (migrateCloses(differences)) return new StoreError(STORE_ERRORS.needsMigrate, `${first.text}. Run store-admin migrate first.`);
  return new StoreError(STORE_ERRORS.migrationsDiffer, `${first.text}. Use the tool version whose migrations the store holds, or restore an earlier backup.`);
}

/** migrationDifferences between the store `db`, its applied migrations and its schema number, and `migrations`. */
export function storeMigrationDifferences(db, migrations) {
  // Read before the rows, so a migrate committed between the two reads adds only rows above the number, never 'skipped'.
  const storeVersion = db.prepare('PRAGMA user_version').get().user_version;
  const applied = appliedMigrations(db);
  return migrationDifferences(applied, migrations, storeVersion);
}

/** Refuses a store whose applied migrations differ from `migrations`, naming the first number that differs. */
export function requireSameMigrations(db, migrations) {
  const differences = storeMigrationDifferences(db, migrations);
  if (differences.length > 0) throw migrationRefusal(differences);
}

/**
 * Refuses a rebuild while a reserved launch has no workflow run or a newest one that has not ended, unless
 * `deadLaunches` names each such launch.
 */
export function refuseOpenLaunches(db, deadLaunches = []) {
  const dead = new Set(deadLaunches);
  const open = db.prepare(OPEN_LAUNCHES_SQL).all().map((row) => row.launch_id).filter((id) => !dead.has(id));
  if (open.length === 0) return;
  const named = open.length === 1 ? `Launch ${open[0]} is` : `Launches ${open.join(', ')} are`;
  throw new StoreError(STORE_ERRORS.launchOpen, `${named} reserved with no workflow run or a newest one that has not ended, and a rebuild migration refuses to run beside such a launch. Let the runs end, or name each dead launch with --dead <launch id>.`);
}

/** One line per row of the store whose foreign key names no row, from SQLite's foreign key check. */
export function brokenForeignKeys(db) {
  return db.prepare('PRAGMA foreign_key_check').all().map((row) => {
    const rowLabel = row.rowid === null ? 'a row' : `row ${row.rowid}`;
    return `${rowLabel} of ${row.table} names a ${row.parent} row that does not exist`;
  });
}

/**
 * Refuses the rebuild `migration` while the store holds a row whose foreign key names no row, and lists each such row,
 * since check refuses a store that lacks a migration and so cannot list them.
 */
export function refuseBrokenForeignKeys(db, migration) {
  const broken = brokenForeignKeys(db);
  if (broken.length === 0) return;
  throw new StoreError(STORE_ERRORS.migrationFailed, `The state store holds ${broken.length} row(s) whose foreign key names no row, and the rebuild ${migrationLabel(migration)} refuses such a store: ${broken.join(', ')}. Repair or delete those rows, then run store-admin migrate again.`);
}

/** Switches foreign keys off for a rebuild and asserts that they are off, since SQLite ignores the switch inside a transaction. */
export function switchForeignKeysOff(db) {
  db.exec('PRAGMA foreign_keys = OFF');
  if (db.prepare('PRAGMA foreign_keys').get().foreign_keys !== 0) {
    throw new StoreError(STORE_ERRORS.migrationFailed, 'Foreign keys stayed on, since a transaction is open on the connection, and a rebuild migration runs only with them off.');
  }
}

/** True when the store lacks `migration`, false when it holds it with the same hash. Runs inside the transaction. */
function migrationIsPending(db, migration) {
  const row = db.prepare('SELECT version, name, source_sha256 FROM migration WHERE version = ?').get(migration.version);
  const storeVersion = db.prepare('PRAGMA user_version').get().user_version;
  const differences = migrationDifferences(row ? [row] : [], [migration], storeVersion);

  if (!migrateCloses(differences)) throw migrationRefusal(differences);
  return differences.length > 0;
}

function runSteps(db, migration) {
  db.exec(migration.sql);
  // The record and the schema number are written after the steps, inside the same transaction.
  if (!db.isTransaction) {
    throw new StoreError(STORE_ERRORS.migrationFailed, `The steps of ${migrationLabel(migration)} ended the runner's transaction, so the steps before that point may be committed with no record. Restore a backup taken before it.`);
  }
}

/** Recreates the view or trigger `object` that the runner dropped before the steps of the rebuild `migration`. */
function recreateObject(db, object, migration) {
  try {
    db.exec(object.sql);
  } catch (err) {
    throw new StoreError(STORE_ERRORS.migrationFailed, `The runner could not recreate the ${object.type} ${object.name} after the steps of ${migrationLabel(migration)}, so it was rolled back: ${err.message}. A rebuild keeps every view and trigger, so drop it in an additive migration before this one or create it anew in the steps.`, { cause: err });
  }
}

const WRITES = ['DELETE', 'INSERT', 'UPDATE'];
const INSTEAD_OF_WRITE = /\bINSTEAD\s+OF\s+(DELETE|INSERT|UPDATE)\b/i;

/** A `write` to the table or view `owner` as a statement to prepare, which compiles each trigger the write fires. */
function writeStatement(db, owner, write) {
  const quoted = quoteName(owner);
  if (write === 'DELETE') return `DELETE FROM ${quoted}`;
  if (write === 'INSERT') return `INSERT INTO ${quoted} DEFAULT VALUES`;
  // Every column, since a trigger of UPDATE OF compiles only into an update that sets one of its columns.
  const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all(owner).map((column) => quoteName(column.name));
  return `UPDATE ${quoted} SET ${columns.map((column) => `${column} = ${column}`).join(', ')}`;
}

/**
 * Refuses a view or trigger that does not compile after the steps of the rebuild `migration`, since SQLite creates
 * either one without checking the columns it reads. A trigger compiles into each write that fires it, and a view's
 * trigger fires only on its INSTEAD OF write, since any other write to a view fails.
 */
function refuseUncompiledObjects(db, migration) {
  const views = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'view' ORDER BY rowid").all();
  const triggers = db.prepare("SELECT t.tbl_name AS owner, o.type AS ownerType, t.sql FROM sqlite_schema AS t JOIN sqlite_schema AS o ON o.name = t.tbl_name COLLATE NOCASE AND o.type IN ('table', 'view') WHERE t.type = 'trigger' ORDER BY t.rowid").all();
  const checks = new Map();

  for (const view of views) checks.set(`SELECT * FROM ${quoteName(view.name)} LIMIT 0`, `view ${view.name}`);
  for (const trigger of triggers) {
    const viewWrite = trigger.ownerType === 'view' ? trigger.sql.match(INSTEAD_OF_WRITE)?.[1].toUpperCase() : null;
    const writes = trigger.ownerType === 'view' ? [viewWrite].filter(Boolean) : WRITES;
    for (const write of writes) checks.set(writeStatement(db, trigger.owner, write), `trigger that ${write} on ${trigger.owner} fires`);
  }
  for (const [statement, what] of checks) {
    try {
      db.prepare(statement);
    } catch (err) {
      throw new StoreError(STORE_ERRORS.migrationFailed, `The ${what} does not compile after the steps of ${migrationLabel(migration)}, so it was rolled back: ${err.message}. Create it anew in the steps with SQL that reads the rebuilt tables.`, { cause: err });
    }
  }
}

/**
 * The runner's part of a rebuild, in the documented twelve steps of sqlite.org: it drops every view and trigger, since
 * the rename that ends a rebuild fails while a view reads the table, runs the steps, recreates each view and trigger
 * the steps did not create anew, refuses one that does not compile, and refuses a row whose foreign key names no row.
 * It refuses a store that holds such a row before the steps, so the check after them blames only rows the steps left.
 */
function rebuild(db, migration, deadLaunches) {
  const saved = db.prepare("SELECT type, name, lower(name) AS folded, sql FROM sqlite_schema WHERE type IN ('view', 'trigger') AND sql IS NOT NULL ORDER BY rowid").all();
  let present = null;
  let broken = [];

  refuseOpenLaunches(db, deadLaunches);
  refuseBrokenForeignKeys(db, migration);
  for (const object of saved) db.exec(`DROP ${object.type.toUpperCase()} IF EXISTS ${quoteName(object.name)}`);
  runSteps(db, migration);
  // lower() folds ASCII alone, as SQLite does when it resolves a name, so a name the steps wrote in another case matches.
  present = new Set(db.prepare('SELECT type, lower(name) AS folded FROM sqlite_schema').all().map((object) => `${object.type} ${object.folded}`));
  for (const object of saved) if (!present.has(`${object.type} ${object.folded}`)) recreateObject(db, object, migration);
  refuseUncompiledObjects(db, migration);
  broken = db.prepare('PRAGMA foreign_key_check').all();
  if (broken.length > 0) {
    throw new StoreError(STORE_ERRORS.migrationFailed, `The steps of ${migrationLabel(migration)} leave ${broken.length} row(s) whose foreign key names no row, the first in ${broken[0].table}, so it was rolled back.`);
  }
}

/** A failure of applyMigration as a StoreError: a busy store and a refusal as they are, any other error as failed. */
function migrationFailure(err, migration) {
  const failure = asBusyError(err);
  if (failure instanceof StoreError) return failure;
  return new StoreError(STORE_ERRORS.migrationFailed, `The steps of ${migrationLabel(migration)} failed and were rolled back: ${err.message}`, { cause: err });
}

/**
 * Applies `migration` in one BEGIN IMMEDIATE transaction that reads the store's migrations and schema number inside
 * it, so of several processes exactly one applies it, and returns false when the store already holds it. It records
 * the migration, sets the schema number to its number, and for a rebuild raises the lowest writer number to it. A
 * rebuild runs with foreign keys off, which the runner switches before the transaction and back on after it.
 */
export function applyMigration(db, migration, { toolVersion, deadLaunches = [] } = {}) {
  const isRebuild = migration?.kind === 'rebuild';
  const problem = migrationProblem(migration);
  let applied = false;

  refuseUnwritable(db, 'applyMigration');
  if (typeof toolVersion !== 'string' || toolVersion.trim() === '') {
    throw new StoreError(STORE_ERRORS.badInput, 'applyMigration needs the migrating tool\'s version as a non-empty string.');
  }
  if (problem) throw new StoreError(STORE_ERRORS.badInput, `applyMigration needs a valid migration, and ${problem}`);
  if (isRebuild) switchForeignKeysOff(db);
  try {
    db.exec('BEGIN IMMEDIATE');
    applied = migrationIsPending(db, migration);
    if (applied) {
      if (isRebuild) rebuild(db, migration, deadLaunches);
      else runSteps(db, migration);
      recordMigration(db, migration, toolVersion, Date.now());
      db.exec(`PRAGMA user_version = ${migration.version}`);
      if (isRebuild) db.prepare('UPDATE store_meta SET value = ? WHERE key = ?').run(String(migration.version), META_KEYS.minWriterVersion);
    }
    db.exec('COMMIT');
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw migrationFailure(err, migration);
  } finally {
    if (isRebuild) db.exec('PRAGMA foreign_keys = ON');
  }
  return applied;
}
