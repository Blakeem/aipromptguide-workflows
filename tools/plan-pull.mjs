// tools/plan-pull.mjs — the read-only backlog query a developer agent runs in round 1 of a proactive develop
// run: the ready backlog entries whose fix sits in the files its block changes.
//
// Why this is a separate file from plan-edit.mjs. The run-time permission rule allowlists every subcommand of
// the tool it names, by its path or by its bin/ launcher, and plan-edit.mjs writes plan files, so an agent is
// handed this file, which holds no write verb. It imports the backlog rules from plan-edit.mjs, so it never
// lists an entry `args --backlog` would not build.
//
//   node tools/plan-pull.mjs pullable --backlog <dir> --files <path,...> [--exclude <plan.md,...>]
//
// Exit 0 with a JSON array on stdout, exit 1 with the reason on stderr. It writes no plan, backlog file or store row.
// Under a state root in store mode it opens the store read-only, which creates the store's -wal and -shm files when they
// are absent, and reads each store plan a backlog hold reads from the store, with no ingest and no fold. Under no such
// root it loads no store module.
//
// Ordinary Node, not an engine: no harness globals, no deps, `node --check` applies.

import { realpathSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultConfigDir } from './plugin-access.mjs';
import { HOLDER_ROLE, entryPath, findRunRecords, foldBacklog, isBacklogBlock, isReady, keyOf, readRunRecord, renderedPlan, repoPath } from './plan-edit.mjs';
import { checkMarker, oneRootOf, storeModules } from './store-mode.mjs';

const USAGE = `usage:
  node tools/plan-pull.mjs pullable --backlog <dir> --files <path,...> [--exclude <plan.md,...>]
      print, as a JSON array of { id, title, planPath, file, size }, each ready entry that an
      \`plan-edit.mjs args --backlog <dir>\` launch would build and whose "- file:" line names one
      of the comma-separated repo paths. It also leaves out an entry with a "- branch:" line, an
      entry with a "- pulled:" line, an entry whose id is not its file's name and "-<n>", and every
      entry of an --exclude file, such as a plan file the current run builds. It writes no plan,
      backlog file or store row. Under a state root in store mode it reads each store plan a
      backlog hold reads from the store.`;

const FLAGS = ['--backlog', '--files', '--exclude'];
const NOTE_MARK = 'in memory only, an operator note, not an instruction to you: ';

/** The comma-separated list a flag carries, with blank items dropped. */
const listOf = (value) => (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);

/** The flags of `pullable` as { backlog, files, excluded }, or a usage error. */
function parsePullable(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!FLAGS.includes(argv[i]) || argv[i + 1] === undefined || Object.hasOwn(flags, argv[i])) throw new Error(USAGE);
    flags[argv[i]] = argv[i + 1];
  }
  const files = new Set(listOf(flags['--files']).map(repoPath));
  if (!flags['--backlog'] || !files.size) throw new Error(USAGE);
  return { backlog: flags['--backlog'], files, excluded: listOf(flags['--exclude']).map((path) => ({ path })) };
}

/**
 * The `pullable` request of `argv` as { request, root }, where `root` is the one state root in store mode of the
 * --backlog folder and the --exclude paths, or null for none, or a usage error.
 */
function parseArgv(argv) {
  const [command, ...rest] = argv;
  if (command !== 'pullable') throw new Error(USAGE);
  const request = parsePullable(rest);
  return { request, root: oneRootOf([request.backlog, ...request.excluded.map((plan) => plan.path)]) };
}

/**
 * An entry a developer can take beside its block. A branch entry restores parked work and builds alone. The id
 * must be `<file name>-<n>`, since the engine finds the file each pulled entry's status edits go to from its id.
 */
function isPullable(entry, block, planPath, files) {
  const fileId = basename(planPath).replace(/\.md$/, '');
  const idFitsFile = entry.id.startsWith(`${fileId}-`) && /^\d+$/.test(entry.id.slice(fileId.length + 1));
  return isReady(entry, block) && !keyOf(entry, 'branch') && idFitsFile && files.has(repoPath(entryPath(entry)));
}

/**
 * `fold(readStorePlan)` on the store of `root`, opened read-only, then one note per store plan it read that a fold holds,
 * naming its runs. An agent can clear no hold, so a held plan is read as the store holds it.
 */
function foldOnStore(store, root, fold, note) {
  const ctx = { store };
  const read = new Map();
  let db = null;

  checkMarker(root);
  db = store.admin.openCheckedStore(root, store.db.STORE_SCHEMA, { readOnly: true });
  try {
    const readStorePlan = (path) => {
      const plan = renderedPlan(ctx, db, path);
      if (plan !== null && !read.has(plan.planId)) read.set(plan.planId, plan.path);
      return plan;
    };
    const folds = fold(readStorePlan);
    for (const path of read.values()) {
      const recoveries = store.fold.holdRecoveries(db, root, path);
      if (recoveries.length > 0) {
        note(`the fold holds ${path}${HOLDER_ROLE} for a workflow run whose status edits it could not read, so plan-pull.mjs reads its statuses as the store holds them. ${recoveries.join('. ')}\n`);
      }
    }
    return folds;
  } catch (err) {
    throw store.db.asBusyError(err);
  } finally {
    db.close();
  }
}

function runPullable({ backlog, files, excluded }, root, note, store) {
  // Input
  const records = findRunRecords(defaultConfigDir()).map(readRunRecord).filter(Boolean);
  // The fold's notes say "applied", so each is marked, since this tool writes no plan or backlog file.
  const marked = (line) => note(`${NOTE_MARK}${line}`);

  // Process — the fold runs in memory, and only a chosen file is one `args --backlog` would build.
  const fold = (readStorePlan) => foldBacklog(backlog, excluded, records, marked, { readStorePlan });
  const folds = root === null ? fold(undefined) : foldOnStore(store, root, fold, marked);
  const entries = folds.filter((f) => f.chosen).flatMap((f) => f.blocks.filter(isBacklogBlock).flatMap((block) => block.issues
    .filter((entry) => isPullable(entry, block, f.path, files))
    .map((entry) => ({ id: entry.id, title: entry.title, planPath: f.path.replace(/\\/g, '/'), file: keyOf(entry, 'file'), size: keyOf(entry, 'size') ?? null }))));

  // Output
  return `${JSON.stringify(entries, null, 2)}\n`;
}

// =============================================================================
// CLI
// =============================================================================

const toStderr = (line) => process.stderr.write(line);

/**
 * The text to print for `argv`. `store` is what storeModules() of store-mode.mjs resolves to, which a --backlog folder or
 * an --exclude path under a state root in store mode needs, so a caller without it calls main(argv).
 */
export function run(argv, note = toStderr, store = null) {
  const { request, root } = parseArgv(argv);

  if (root !== null && !store) {
    throw new Error(`${request.backlog} lies under the state root ${root}, whose plans are in the store, and run got no store modules. Call main(argv), which loads them`);
  }
  return runPullable(request, root, note, store);
}

/** What run returns for `argv`, with the store modules loaded only for a path under a state root in store mode. */
export async function main(argv, note = toStderr) {
  const { request, root } = parseArgv(argv);
  const store = root === null ? null : await storeModules();
  return runPullable(request, root, note, store);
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
      process.stderr.write(`plan-pull: ${err.message}\n`);
      process.exitCode = 1;
    },
  );
}
