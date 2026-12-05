// The builders of a state root in store mode that the store tests share. Every folder they make lies under os.tmpdir(),
// and removeTempFolders() removes each one, so a test file calls it last.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './harness.mjs';

// Imported at run time, so a tree without a tool fails the assertions of the test file and not its load.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const admin = await load('tools/store-admin.mjs');
const mode = await load('tools/store-mode.mjs');

export const T = 1_790_000_000_000;
// The modification time writeAt gives a file by default, so a first load with no synced: key dates its events here.
export const MTIME = T - 60_000;
export const REPO = 'E:/repos/app';
export const OTHER = 'E:/repos/other';
const tempFolders = [];

const slashed = (text) => text.replace(/\\/g, '/');
const iso = (ms) => new Date(ms).toISOString();

export function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-'));
  tempFolders.push(folder);
  return folder;
}

export function removeTempFolders() {
  for (const folder of tempFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
}

export function raw(root, fn) {
  const db = new DatabaseSync(join(root, 'aipg-store.db'));
  try { return fn(db); } finally { db.close(); }
}

export const rows = (root, sql, ...args) => raw(root, (db) => db.prepare(sql).all(...args));

/** Writes into `dir` a module for `node --import` that fails every import of node:sqlite, and returns its file URL. */
export function noSqliteHooks(dir) {
  const hooks = join(dir, 'no-sqlite.mjs');
  writeFileSync(hooks, `import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'node:sqlite') throw new Error('node:sqlite is blocked');
  return next(specifier, context);
} });
`);
  return pathToFileURL(hooks).href;
}

/** Writes the marker and the store_meta key plans_on_store, which together put the root in store mode. */
export function markRoot(root) {
  mode.writeMarker(root);
  raw(root, (db) => db.prepare("INSERT INTO store_meta(key, value) VALUES ('plans_on_store', '1')").run());
}

/**
 * A root under os.tmpdir() with a store, a project row and a projects.json key per key of `project`, an empty host config
 * folder and, with `marker`, store mode, as { root, config }.
 */
export function storeRoot({ project = [REPO, OTHER], marker = true } = {}) {
  const root = slashed(realpathSync.native(tempFolder()));
  const config = join(tempFolder(), 'config');
  const insert = 'INSERT INTO project(key, name, settings_json, created_at) VALUES (?, ?, \'{}\', ?)';

  admin.initStore(root);
  writeFileSync(join(root, 'projects.json'), JSON.stringify(Object.fromEntries(project.map((key) => [key, {}]))));
  mkdirSync(config);
  raw(root, (db) => { for (const key of project) db.prepare(insert).run(key, path.posix.basename(key), T); });
  if (marker) markRoot(root);
  return { root, config };
}

/** Writes a file below the root with the modification time `mtime`, and returns its path. */
export function writeAt(root, rel, text, mtime = MTIME) {
  const file = `${root}/${rel}`;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  utimesSync(file, new Date(mtime), new Date(mtime));
  return file;
}

/** A feature block, with a status line when `status` is not null. */
export const block = (id, status = 'todo') => `## Plan: ${id} - Title of ${id}\nmode: feature\ngate: green\n${status === null ? '' : `status: ${status}\n`}\nBody of ${id}.\n\n`;
export const fixBlock = (id) => `## Plan: ${id} - Fix ${id}\nmode: fix\ngate: green\n\n### [${id}-one] One\n- decision: ACTIONABLE\n\n**What:** w\n\n`;
/** The file keys and title of a plan, with a synced: key when `synced`, a time in milliseconds, is not null. */
export const head = (synced = null) => `goal: The goal\n${synced === null ? '' : `synced: ${iso(synced)}\n`}\n# The plan\n\n`;
export const planText = (ids, synced = null) => `${head(synced)}${ids.map((id) => block(id)).join('')}`;
