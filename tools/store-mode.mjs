// tools/store-mode.mjs: whether a path lies under a state root whose plans live in the store, and the one form in which
// two spellings of a path compare. A root is in store mode when it holds the marker MODE_FILE beside its store file.
//
//   import { MODE_FILE, PLANS_ON_STORE_KEY, NODE_FLOOR, canonicalPath, samePath, rootOf, oneRootOf, writeMarker,
//     readMarker, checkMarker, schemaHash, nodeVersionProblem, storeModules } from './store-mode.mjs'
//
// It loads no node:sqlite when it loads, so a tool asks it about a root without opening the store, and a tool on a root
// in file mode cannot fail on a store fault. storeModules() loads the store modules, and with them node:sqlite, only
// when a tool calls it. It holds the Node floor rule, nodeVersionProblem with NODE_FLOOR, which store-db.mjs reads, so a
// tool tells whether this Node can open a store without loading node:sqlite. An expected failure throws an Error whose
// message names its cause.

import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldsCase } from './trash.mjs';

export const MODE_FILE = 'aipg-store.mode';
export const PLANS_ON_STORE_KEY = 'plans_on_store';
const SCHEMA_SOURCE = fileURLToPath(new URL('./store-schema.sql', import.meta.url));
const FOLDS_CASE = foldsCase(process.platform);
// A trailing slash goes, apart from that of a root such as C:/ or /.
const TRAILING_SLASH_RE = /([^/:])\/+$/;
// The errors that mean a path is absent. A file where a folder belongs gives ENOTDIR on Linux and macOS.
const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR']);
const HASH_RE = /^[0-9a-f]{64}$/;
export const NODE_FLOOR = '22.16';
// Node 23 has no DatabaseSync.isTransaction, which came in 22.16 and 24.0, so the floor skips that major.
const NODE_NEXT_MAJOR = 24;

const slashForm = (text) => text.split(path.sep).join('/').replace(TRAILING_SLASH_RE, '$1');
const markerPath = (root) => path.join(path.resolve(root), MODE_FILE);
/** The lower-case hex SHA-256 of the schema source at `schemaPath`, which the marker and a store's tool version hold. */
export const schemaHash = (schemaPath) => createHash('sha256').update(readFileSync(schemaPath)).digest('hex');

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

function requirePathText(p) {
  if (typeof p !== 'string' || p === '') throw new Error(`canonicalPath takes a path as text, and got ${JSON.stringify(p)}`);
}

/**
 * The one spelling of `p` that every spelling of its file shares: `path.resolve` of it, so `..` resolves before any
 * link is followed, then the real path of its nearest ancestor that exists, with the rest as given, in forward slashes.
 */
export function canonicalPath(p) {
  requirePathText(p);
  return realFormOf(p, realpathSync.native);
}

/** `path.resolve` of `p` with the real path `realpath` gives of its nearest ancestor that exists, in forward slashes. */
function realFormOf(p, realpath) {
  const rest = [];
  let ancestor = path.resolve(p);
  let real = null;

  while (real === null) {
    try {
      real = realpath(ancestor);
    } catch (err) {
      if (!ABSENT_CODES.has(err.code)) throw err;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) {
        real = ancestor;
      } else {
        rest.unshift(path.basename(ancestor));
        ancestor = parent;
      }
    }
  }
  return slashForm(path.join(real, ...rest));
}

/** Whether two canonical paths name one file, with case folded where the platform folds case. */
export const samePath = (a, b) => (FOLDS_CASE ? a.toLowerCase() === b.toLowerCase() : a === b);

// A marker is a file, so rootOf and readMarker both count a folder at its name as no marker.
function isMarkerFile(file) {
  try {
    return statSync(file).isFile();
  } catch (err) {
    if (ABSENT_CODES.has(err.code)) return false;
    throw err;
  }
}

const holdsMarker = (folder) => isMarkerFile(path.join(folder, MODE_FILE));

/**
 * The folder `p` names, or its nearest ancestor folder, that holds the marker, in canonical form, else null. Where the
 * native realpath fails, such as with EPERM on some Windows drives, Node's own realpath places `p`, and when that fails
 * too it throws, naming the native cause.
 */
export function rootOf(p) {
  let real = null;

  requirePathText(p);
  try {
    real = canonicalPath(p);
  } catch (nativeErr) {
    try {
      real = realFormOf(p, realpathSync);
    } catch {
      throw new Error(`cannot tell whether ${p} lies under a state root in store mode: ${nativeErr.message}`, { cause: nativeErr });
    }
  }
  return markedFolderOf(real);
}

/** `start` or its nearest ancestor folder that holds the marker, else null. */
function markedFolderOf(start) {
  let folder = start;
  for (;;) {
    if (holdsMarker(folder)) return slashForm(folder);
    const parent = path.dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
}

/** The one root of `paths`, or null when none lies under a root. It throws when they lie under two roots, or some under none. */
export function oneRootOf(paths) {
  const placed = paths.map((p) => ({ path: p, root: rootOf(p) }));
  const roots = [];
  const unrooted = placed.some((entry) => entry.root === null);

  for (const { root } of placed) {
    if (root !== null && !roots.some((held) => samePath(held, root))) roots.push(root);
  }
  if (roots.length === 0) return null;
  if (roots.length === 1 && !unrooted) return roots[0];
  const spread = roots.length === 1 ? 'under a state root and under none' : 'under two or more state roots';
  const list = placed.map((entry) => `${entry.path} (${entry.root === null ? 'no root' : `root ${entry.root}`})`).join(', ');
  throw new Error(`the plan files lie ${spread}: ${list}. Move each plan file under one root, or reserve in a state folder under no root`);
}

/**
 * Writes the marker into `root`: the hex SHA-256 of the schema source, then a line feed. It writes a temporary file and
 * renames it, so a crash leaves no partial marker. Returns the marker's path.
 */
export function writeMarker(root, { schemaPath = SCHEMA_SOURCE } = {}) {
  const file = markerPath(root);
  const temp = `${file}.${process.pid}.tmp`;
  const text = `${schemaHash(schemaPath)}\n`;

  try {
    writeFileSync(temp, text);
    renameSync(temp, file);
  } catch (err) {
    rmSync(temp, { force: true });
    throw new Error(`cannot write the marker ${file}: ${err.message}`, { cause: err });
  }
  return file;
}

/** The text the marker of `root` holds, or null when the root holds no marker file. */
export function readMarker(root) {
  const file = markerPath(root);
  try {
    return isMarkerFile(file) ? readFileSync(file, 'utf8').replace(/\r?\n$/, '') : null;
  } catch (err) {
    if (ABSENT_CODES.has(err.code)) return null;
    throw err;
  }
}

/**
 * The store modules as { db, admin, plan, fold, runtime }: store-db.mjs, store-admin.mjs, store-plan.mjs, store-fold.mjs
 * and store-runtime.mjs. Each is a dynamic import, since store-db.mjs loads node:sqlite with a top-level await, and a plan
 * tool that store-plan.mjs or store-runtime.mjs imports back would stop with an unsettled top-level await if it awaited
 * them at its own top level.
 */
export async function storeModules() {
  const db = await import('./store-db.mjs');
  const admin = await import('./store-admin.mjs');
  const plan = await import('./store-plan.mjs');
  const fold = await import('./store-fold.mjs');
  const runtime = await import('./store-runtime.mjs');
  return { db, admin, plan, fold, runtime };
}

/** Throws when `root` holds no marker, a damaged one, or one whose hash is not that of the schema source. */
export function checkMarker(root, { schemaPath = SCHEMA_SOURCE } = {}) {
  const held = readMarker(root);
  const expected = schemaHash(schemaPath);

  if (held === null) throw new Error(`the state root ${root} holds no ${MODE_FILE}, so its plans are not in the store`);
  if (!HASH_RE.test(held)) {
    throw new Error(`the marker ${markerPath(root)} holds ${JSON.stringify(held)}, which is no hex SHA-256, so the marker is damaged. `
      + 'Write it again with the tool version that matches the root, or make a new root when the root is a test root');
  }
  if (held !== expected) {
    throw new Error(`the state root ${root} holds the marker of schema ${held}, and this tool's schema is ${expected}. `
      + 'Run the tool version that matches the root, or make a new root when the root is a test root');
  }
}
