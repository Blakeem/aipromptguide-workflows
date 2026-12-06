// tools/plan-save.mjs — the save step the refine editor runs after it edits the working file of the plan. A plan read
// from its file is checked as `plan-block.mjs --list` checks it. A store plan's edits become a `refined` revision of the
// refine launch that wrote them.
//
// Why this is a separate file from plan-block.mjs and plan-edit.mjs. The run-time permission rule allowlists every
// subcommand of the tool it names, so plan-block.mjs stays read-only, and plan-edit.mjs, which rewrites any plan file,
// is never handed to an agent. This tool writes only into the store plan its launch reads: a revision of its working
// file and that file's status lines.
//
//   node tools/plan-save.mjs <plan.md|plan-name> [--launch <launchDir>]
//
// Exit 0 prints one line on stdout. Exit 1 means the file does not parse, or for a store plan is no UTF-8 text or holds
// a fix block, which the caller fixes. Exit 2 is every other refusal and store fault, a status line that disagrees with
// the store included, which the caller hands on. Under no state root in store mode it loads no store module and writes
// nothing.
//
// Ordinary Node, not an engine: no harness globals, no deps, `node --check` applies.

import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listObject, parseBlocks, parseFileKeys, readPlanFile, resolveRoadmap, validate } from './plan-block.mjs';
import { refuseHeld, statusCommandOf, writeBackNote } from './plan-edit.mjs';
import { checkMarker, rootOf, samePath, storeModules } from './store-mode.mjs';

const USAGE = `usage:
  node tools/plan-save.mjs <plan.md|plan-name> [--launch <launchDir>]
      save the plan file the refine editor edited. A plan read from its file is checked as
      plan-block.mjs --list checks it, and the tool prints "saved: file" and writes nothing.
      A store plan, under a state root in store mode, needs the --launch folder of a reserved
      refine launch that reads it. Its file's edits become a refined revision that the launch
      wrote, and the tool prints "saved: rev <n>", or "unchanged: rev <n>" with the newest
      revision when the file holds no new plan text. It then writes the store statuses into
      the file.

  Exit 0 prints that line, exit 1 means the file does not parse, or for a store plan is no
  UTF-8 text or holds a fix block, and exit 2 is every other refusal.`;

export const EXIT = Object.freeze({ saved: 0, unparsed: 1, refused: 2 });
const LAUNCH_FLAG = '--launch';
const LOAD_KIND = 'refined';
const RESERVED_CASE = 'reserved';
// A value of the actor table of store-schema.sql, since the refine editor, an agent, writes the revision and statuses.
const LOAD_ACTOR = 'agent';
// The editor that runs this tool is never handed plan-edit.mjs or store-admin.mjs, so a refusal says who runs them.
const OPERATOR_TAIL = '. The operator runs these commands, so hand this message on';

/** A plan file the caller can fix, such as one that fails the checks of `plan-block.mjs --list`. */
export class UnparsedError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'UnparsedError';
  }
}

/** The plan path and the resolved --launch folder (null for none) of `argv`, or a usage error. */
function parseArgv(argv) {
  const paths = [];
  let launchDir = null;

  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { paths.push(argv[i]); continue; }
    if (argv[i] !== LAUNCH_FLAG || launchDir !== null || !argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(USAGE);
    launchDir = resolve(argv[++i]);
  }
  if (paths.length !== 1 || paths[0] === '') throw new Error(USAGE);
  return { path: resolveRoadmap(paths[0]), launchDir };
}

const rootText = (root) => (root === null ? 'no state root in store mode' : `the state root ${root}`);

/**
 * The state root in store mode of the plan path and the --launch folder, else null. Where `rootOf` cannot place the plan
 * path, a read of the file fails first, as plan-block.mjs fails for that path. A launch folder under another root than
 * the plan's is refused.
 */
function rootOfSave({ path, launchDir }) {
  let planRoot = null;
  let launchRoot = null;

  try {
    planRoot = rootOf(path);
  } catch (err) {
    readPlanFile(path);
    throw err;
  }
  if (launchDir === null) return planRoot;
  launchRoot = rootOf(launchDir);
  if (planRoot === null && launchRoot === null) return null;
  if (planRoot !== null && launchRoot !== null && samePath(planRoot, launchRoot)) return planRoot;
  throw new Error(`the plan ${path} lies under ${rootText(planRoot)} and the ${LAUNCH_FLAG} folder ${launchDir} under ${rootText(launchRoot)}. Pass the launchDir that plan-edit.mjs refine --reserve printed for this plan, which lies under the plan's root, or under none when the plan lies under none`);
}

/** Throws an UnparsedError with the message `plan-block.mjs --list` gives for `text`, whose messages name `source`. */
function checkParses(text, source) {
  try {
    listObject(validate(parseBlocks(text), source), source, parseFileKeys(text));
  } catch (err) {
    throw new UnparsedError(err.message, { cause: err });
  }
}

/** The save of a plan read from its file: the checks of `--list`, and no write. */
function saveFile(path) {
  checkParses(readPlanFile(path), path);
  return 'saved: file\n';
}

/** The reserved refine launch of the folder `launchDir`, found by the run key of its parent and its number, as ingest finds it. */
function refineLaunchOf(ctx, conn, launchDir) {
  const { admin, runtime } = ctx.store;
  const engine = runtime.REFINE_ENGINE;
  const runKey = basename(dirname(launchDir));
  const n = admin.launchNumberOf(runtime.slashed(launchDir));
  const run = n === 0 ? undefined : admin.rowOfKey(conn, 'run', 'run_id', runKey);
  const launch = run === undefined ? undefined : conn.prepare('SELECT launch_id, engine, reserve_case FROM launch WHERE run_id = ? AND n = ?').get(run.run_id, n);

  if (launch === undefined) {
    throw new Error(`the store holds no launch of the folder ${launchDir}, which names the launch launch-<n> of the run of its parent folder's name. Pass the launchDir that plan-edit.mjs refine --reserve printed`);
  }
  if (launch.engine !== engine || launch.reserve_case !== RESERVED_CASE) {
    throw new Error(`the launch of the folder ${launchDir} has the engine ${launch.engine ?? 'none'} and the reserve case ${launch.reserve_case}, and a save writes a revision of a reserved launch of ${engine}. Pass the launchDir of the refine launch that edits the plan`);
  }
  return launch;
}

/**
 * The load of the store plan's working file at `path` as a `refined` revision that the agent wrote. A file that is no
 * UTF-8 text, does not parse or holds a fix block throws an UnparsedError, since the editor fixes its own file.
 */
function loadWorking(ctx, conn, path) {
  const { plan } = ctx.store;
  const fileFaults = new Set([plan.STORE_PLAN_ERRORS.notUtf8, plan.STORE_PLAN_ERRORS.unparsed, plan.STORE_PLAN_ERRORS.fixBlock]);
  const statusCommand = `${statusCommandOf(path)}, which the operator runs`;

  try {
    return plan.loadIn(conn, ctx.root, path, LOAD_KIND, { now: ctx.now, statusCommand, actor: LOAD_ACTOR });
  } catch (err) {
    if (err instanceof plan.StorePlanError && fileFaults.has(err.code)) throw new UnparsedError(err.message, { cause: err });
    throw err;
  }
}

/**
 * The save of a store plan in the caller's transaction: the refusals, the load of its working file as a `refined`
 * revision, and the launch_plan row of the launch pointed at a revision the load wrote. Returns the line to print, or
 * null when `path` names no store plan.
 */
function saveIn(ctx, conn, { path, launchDir }) {
  const { plan, admin } = ctx.store;
  let launch = null;
  let planId = null;
  let loaded = null;

  if (plan.placeOf(conn, ctx.root, path).place !== plan.PLACES.store) return null;
  refuseHeld(ctx, conn, path, 'plan-save', '', OPERATOR_TAIL);
  if (!existsSync(path)) {
    throw new Error(`the store plan ${path} has no working file, so there is no edit to save. The operator writes it from the store with plan-edit.mjs refine or write, so hand this message on`);
  }
  if (launchDir === null) {
    throw new Error(`${path} is a store plan, so a save needs ${LAUNCH_FLAG} <launchDir>, the folder of the refine launch whose edits it saves`);
  }
  launch = refineLaunchOf(ctx, conn, launchDir);
  planId = admin.heldPlanOf(conn, path).plan_id;
  if (conn.prepare('SELECT 1 FROM launch_plan WHERE launch_id = ? AND plan_id = ?').get(launch.launch_id, planId) === undefined) {
    throw new Error(`the launch of the folder ${launchDir} reads no revision of the store plan ${path}. Pass the launchDir of the refine launch that reads this plan`);
  }
  checkParses(readPlanFile(path), path);
  loaded = loadWorking(ctx, conn, path);
  if (loaded.revision === null) return `unchanged: rev ${plan.planStateOf(conn, path).rev}\n`;

  conn.prepare(`UPDATE launch_plan SET written_revision_id = (SELECT plan_revision_id FROM plan_revision WHERE plan_id = ? AND rev = ?)
    WHERE launch_id = ? AND plan_id = ?`).run(planId, loaded.revision, launch.launch_id, planId);
  return `saved: rev ${loaded.revision}\n`;
}

/** The save under the state root in store mode `root`: one transaction, then the write-back of a store plan. */
function saveOnStore(request, root, note, store) {
  const ctx = { root, store, now: store.now ?? Date.now() };
  let db = null;
  let saved = null;

  checkMarker(root);
  db = store.admin.openCheckedStore(root, store.db.STORE_SCHEMA);
  try {
    saved = store.db.withWrite(db, (conn) => saveIn(ctx, conn, request));
    const kept = saved === null ? null : writeBackNote(ctx, db, request.path);
    if (kept !== null) note(`${kept}\n`);
  } finally {
    db.close();
  }
  return saved ?? saveFile(request.path);
}

// =============================================================================
// CLI
// =============================================================================

const toStderr = (line) => process.stderr.write(`plan-save: ${line}`);

/**
 * The line to print for `argv`. `store` is what storeModules() of store-mode.mjs resolves to, which a path under a state
 * root in store mode needs, so a caller without it calls main(argv). A `now` it holds dates every row the save writes
 * apart from a document_body row.
 */
export function run(argv, note = toStderr, store = null) {
  const request = parseArgv(argv);
  const root = rootOfSave(request);

  if (root === null) return saveFile(request.path);
  if (!store) {
    throw new Error(`${request.path} lies under the state root ${root}, whose plans are in the store, and run got no store modules. Call main(argv), which loads them`);
  }
  return saveOnStore(request, root, note, store);
}

/** What run returns for `argv`, with the store modules loaded only for a path under a state root in store mode. */
export async function main(argv, note = toStderr) {
  const request = parseArgv(argv);
  const root = rootOfSave(request);

  if (root === null) return saveFile(request.path);
  return saveOnStore(request, root, note, await storeModules());
}

// Node resolves the main module through realpath, so both sides are realpathed, as in plan-edit.mjs.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (out) => { process.stdout.write(out); },
    (err) => {
      toStderr(`${err.message}\n`);
      process.exitCode = err instanceof UnparsedError ? EXIT.unparsed : EXIT.refused;
    },
  );
}
