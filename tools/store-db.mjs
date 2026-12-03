// tools/store-db.mjs: the state store module. It creates and opens the store, one SQLite file, and runs every write.
//
//   import { createStore, openStore, withWrite, storeBody } from './store-db.mjs'
//   createStore(path, { toolVersion })            -> the resolved path of a new store, created from store-schema.sql
//   openStore(path, { readOnly })                 -> a DatabaseSync connection to an existing store
//   withWrite(db, (db) => result, { schemaVersion }) -> result, after one BEGIN IMMEDIATE transaction commits
//   storeBody(db, text)                           -> the document_body row of text, inside withWrite
//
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
// A transaction a caller opened itself skips withWrite's version check, so storeBody asks for withWrite's own.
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

/**
 * Creates a new store at `storePath` and returns its resolved path. It writes the file under a temporary name beside
 * the target, sets WAL mode, and renames it, so no reader opens a store that is half made.
 */
export function createStore(storePath, { toolVersion } = {}) {
  const target = path.resolve(String(storePath ?? ''));
  const folder = path.dirname(target);
  const tempPath = `${target}.creating-${process.pid}-${randomUUID()}`;
  const occupied = occupiedPaths(target);
  const occupiedVerb = occupied.length === 1 ? 'exists' : 'exist';

  if (!storePath) throw new StoreError(STORE_ERRORS.badInput, 'createStore needs the path of the store to create.');
  if (typeof toolVersion !== 'string' || toolVersion.trim() === '') {
    throw new StoreError(STORE_ERRORS.badInput, 'createStore needs the creating tool\'s version as a non-empty string.');
  }
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new StoreError(STORE_ERRORS.missing, `The state store was not created, since its folder ${folder} does not exist or is no folder.`);
  }
  if (occupied.length > 0) {
    throw new StoreError(STORE_ERRORS.exists, `The state store was not created, since ${occupied.join(' and ')} already ${occupiedVerb}.`);
  }

  writeNewStore(tempPath, toolVersion);
  placeNewStore(tempPath, target);
  return target;
}

/**
 * createStore's first step, exported so a test reaches its failure path: writes a complete store at `tempPath` and
 * closes it, or removes `tempPath` and its side files, which no other writer shares, and throws.
 */
export function writeNewStore(tempPath, toolVersion) {
  let db = null;

  try {
    const schema = readFileSync(SCHEMA_PATH, 'utf8');
    db = new DatabaseSync(tempPath);
    configure(db);
    requireWal(db, tempPath);
    db.exec('BEGIN IMMEDIATE');
    db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${SCHEMA_VERSION};`);
    db.exec(schema);
    const insertMeta = db.prepare('INSERT INTO store_meta(key, value) VALUES (?, ?)');
    insertMeta.run(META_KEYS.createdAt, String(Date.now()));
    insertMeta.run(META_KEYS.toolVersion, toolVersion);
    insertMeta.run(META_KEYS.minWriterVersion, String(SCHEMA_VERSION));
    insertMeta.run(META_KEYS.released, '0');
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
 * quick check, sets WAL mode, since a copy that VACUUM INTO made keeps a rollback journal, and closes it. On a failure
 * it removes `tempPath` and its side files, which no other writer shares, and throws.
 */
export function prepareStoreCopy(tempPath) {
  let db = null;
  let problems = [];

  try {
    db = openStore(tempPath);
    problems = quickCheck(db);
    if (problems.length > 0) {
      throw new StoreError(STORE_ERRORS.notStore, `${tempPath} is a damaged state store: ${problems.join('; ')}`);
    }
    requireWal(db, tempPath);
    db.close();
  } catch (err) {
    if (db?.isOpen) db.close();
    removeOwnTempFiles(tempPath);
    if (err instanceof StoreError) throw err;
    throw new StoreError(STORE_ERRORS.openFailed, `The store copy at ${tempPath} could not be readied: ${err.message}`, { cause: err });
  }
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

/**
 * Runs `work(db)` in one BEGIN IMMEDIATE transaction and returns its result. It reads the store's schema number and
 * lowest writer number inside the transaction, refuses a caller whose `schemaVersion` does not fit them, and commits,
 * or rolls back on any error. `work` must be a plain synchronous function, since the transaction ends when it returns.
 */
export function withWrite(db, work, { schemaVersion = SCHEMA_VERSION } = {}) {
  const workKind = Object.prototype.toString.call(work).slice('[object '.length, -1);
  let result = null;

  if (!db?.isOpen) throw new StoreError(STORE_ERRORS.badInput, 'withWrite needs an open connection from openStore.');
  if (readOnlyConnections.has(db)) {
    throw new StoreError(STORE_ERRORS.badInput, 'withWrite needs a connection that openStore opened for writing, and this one was opened read-only.');
  }
  if (typeof work !== 'function') throw new StoreError(STORE_ERRORS.badInput, 'withWrite needs a function to run.');
  // An async or generator body runs on after the commit, outside the transaction and its version check.
  if (workKind !== 'Function') {
    throw new StoreError(STORE_ERRORS.badInput, `withWrite needs a plain synchronous function, got a function of kind ${workKind}.`);
  }
  if (!Number.isInteger(schemaVersion)) {
    throw new StoreError(STORE_ERRORS.badInput, `withWrite needs an integer schemaVersion, got ${JSON.stringify(schemaVersion)}.`);
  }
  // A nested call's failed BEGIN would reach the ROLLBACK below and end the caller's transaction.
  if (db.isTransaction) {
    throw new StoreError(STORE_ERRORS.badInput, 'withWrite was called inside an open transaction, and it runs only its own.');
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

/**
 * Returns the document_body row that holds `text`, found by the SHA-256 of its UTF-8 bytes as given, and adds the
 * row when none holds it. It runs inside withWrite.
 */
export function storeBody(db, text) {
  if (!writingConnections.has(db) || !db.isTransaction) throw new StoreError(STORE_ERRORS.badInput, 'storeBody writes the store, so it runs inside withWrite.');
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
