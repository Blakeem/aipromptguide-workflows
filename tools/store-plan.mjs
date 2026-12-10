// tools/store-plan.mjs: one plan of a state root whose plans live in the store, between its plan file and the store. A
// first load makes the store the source of the plan's block statuses, a load reads the edits of the file, a
// status change by hand sets one block's status, a render gives the text of a revision with the store statuses, and a
// write-back writes those statuses into the file.
//
//   import { planTextOf, firstLoad, load, setStatus, writeBack, renderOf, renderAt, renderBlockOf, placeOf, writeMissingIn, planStateOf, approveIn } from './store-plan.mjs'
//
// firstLoad, load, setStatus and writeBack each open the store of the root and run their form with the suffix In, such
// as loadIn, in one withWrite transaction. An In form runs inside a transaction that its caller opened. placeOf tells a
// store plan, a plan file a first load would read and any other path apart, writeMissingIn writes a missing working
// file from the store, planStateOf gives a plan's state and newest revision number, and approveIn approves the
// revision a launch reads. A plan fault
// throws a StorePlanError whose code names its cause and whose message names the way on. A store fault, such as a
// missing or busy store, throws the StoreError of store-db.mjs, whose code a caller maps as store-admin.mjs maps it. A
// path or marker that cannot be read throws the node:fs error that store-mode.mjs passes on. store-fold.mjs also imports
// canonicalPathOf, newestEvent, setBlockStatus and STORE_SOURCE, store-admin.mjs imports canonicalPathOf,
// firstLoadIn, FILE_PLACE_CODES, PLACES and STORE_SOURCE, and store-import.mjs imports addEvent, canonicalPathOf and
// STORE_SOURCE.
// This module, store-fold.mjs, store-admin.mjs and store-import.mjs import each other in a cycle, so no top-level line
// here reads one of their bindings.

import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { emitBlock, parseBlocks, parseFileKeys, validate, withoutBom } from './plan-block.mjs';
import { blockStatus, withKeyRemoved, withKeySet } from './plan-edit.mjs';
import { heldPlanOf, openCheckedStore, rowOfKey } from './store-admin.mjs';
import { STORE_SCHEMA, inWrite, storeBody, withWrite } from './store-db.mjs';
import {
  DEFAULT_STATUS, FIX_MODE, IMPORT_ACTOR, MTIME_NOTE, OPERATOR_ACTOR, PLAN_EXTENSION, PLANS_FOLDER, insertBlockRevisions,
  insertPlanRevision, isPlanFileBelowPlans, planNameBelowPlans, revisionOf, syncedOf,
} from './store-import.mjs';
import { MODE_FILE, canonicalPath, readMarker, samePath } from './store-mode.mjs';

export const STORE_PLAN_ERRORS = Object.freeze({
  missing: 'missing', unreadable: 'unreadable', notUtf8: 'not-utf8', unparsed: 'unparsed', fixBlock: 'fix-block',
  outside: 'outside', fileMode: 'file-mode', held: 'held', project: 'project', nameTaken: 'name-taken',
  statusLine: 'status-line', noSource: 'no-source', noPlan: 'no-plan', noBlock: 'no-block', noRevision: 'no-revision',
  badInput: 'bad-input', notPlanFile: 'not-plan-file', exists: 'exists', unwritable: 'unwritable',
});
export const LOADED = Object.freeze({ none: 'none', recorded: 'recorded', revision: 'revision' });
export const WRITE_BACK = Object.freeze({ missing: 'missing', changed: 'changed', same: 'same', written: 'written' });
export const PLACES = Object.freeze({ store: 'store', unloaded: 'unloaded', file: 'file' });
// The plan faults that make a path under a root a file plan, which a first load would refuse.
export const FILE_PLACE_CODES = new Set([
  STORE_PLAN_ERRORS.outside, STORE_PLAN_ERRORS.notPlanFile, STORE_PLAN_ERRORS.missing, STORE_PLAN_ERRORS.unreadable,
  STORE_PLAN_ERRORS.notUtf8, STORE_PLAN_ERRORS.unparsed, STORE_PLAN_ERRORS.fixBlock,
]);

const STATUS_KEY = 'status';
export const STORE_SOURCE = 'store';
const FIRST_LOAD_KIND = 'draft';
// The revision kinds a load writes, each with the plan state it leaves.
const STATE_AFTER = Object.freeze({ draft: 'draft', refined: 'draft', amended: 'approved' });
// The revision kind of an approval, which is also the plan state it leaves, and the kinds of a newest revision it approves.
const APPROVED_KIND = 'approved';
const APPROVED_FROM = new Set(['draft', 'refined']);
const NEW_PLAN = Object.freeze({ kind: 'authored', state: 'draft', writerCase: 'none' });
const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR']);
const DEFAULT_STATUS_COMMAND = 'setStatus of tools/store-plan.mjs';

export class StorePlanError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'StorePlanError';
    this.code = code;
  }
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isoOf = (ms) => new Date(ms).toISOString();
const bodyText = (db, bodyId) => (bodyId === null ? null : db.prepare('SELECT text FROM document_body WHERE body_id = ?').get(bodyId)?.text ?? null);
const blockRows = (db, planId) => new Map(db.prepare('SELECT block_id, key, status FROM block WHERE plan_id = ?').all(planId)
  .map((row) => [row.key, row]));

/**
 * The plan text of `text`: its byte order mark dropped, each block's status preamble line removed, and each line end
 * read as a line feed. Two texts hold the same plan when their plan texts are equal. `text` must parse.
 */
export function planTextOf(text) {
  const plain = withoutBom(text);
  const blocks = parseBlocks(plain);
  let stripped = plain;

  // From the last block to the first, so each removal leaves the positions of the blocks before it.
  for (const block of [...blocks].reverse()) stripped = withKeyRemoved({ path: 'a plan text', text: stripped, blocks }, block.id, STATUS_KEY);
  return stripped.replaceAll('\r\n', '\n');
}

function requireTransaction(db, caller) {
  if (!db?.isOpen || !inWrite(db)) {
    throw new StorePlanError(STORE_PLAN_ERRORS.badInput, `${caller} runs inside a write transaction that its caller opened with withWrite, and no withWrite transaction is open.`);
  }
}

function requirePaths(root, planPath) {
  if (typeof root !== 'string' || root === '' || typeof planPath !== 'string' || planPath === '') {
    throw new StorePlanError(STORE_PLAN_ERRORS.badInput, `a plan operation takes a root and a plan path as text, and got ${JSON.stringify(root)} and ${JSON.stringify(planPath)}`);
  }
}

/**
 * canonicalPath of `p` with the trailing slash of a root such as C:/ or / dropped, so a path built on it as
 * `${canonicalPathOf(root)}/plans/` holds one slash.
 */
export const canonicalPathOf = (p) => canonicalPath(p).replace(/\/$/, '');

/** The part of `file` after `prefix`, compared as samePath compares, or null when `file` does not start with it. */
const belowPrefix = (file, prefix) => (file.length > prefix.length && samePath(file.slice(0, prefix.length), prefix) ? file.slice(prefix.length) : null);

/**
 * The part of `file` below the canonical path of the plans folder of `rootPath`, or null when it lies elsewhere or that
 * folder has no canonical path, such as a link that loops, which leads to no file.
 */
function belowPlansTarget(file, rootPath) {
  let target = null;

  try {
    target = canonicalPathOf(`${rootPath}/${PLANS_FOLDER}`);
  } catch {
    return null;
  }
  return belowPrefix(file, `${target}/`);
}

/**
 * The canonical path of a plan file and its plan name, `plans/` and the path below the plans folder without `.md`, as
 * the import spells it in any case of the folder on disk, for a file under `<root>/plans/`, or under the canonical path
 * of `<root>/plans` when that folder is a link, that the import reads as a plan.
 */
function placeUnderRoot(root, planPath) {
  let rootPath = null;
  let file = null;
  let plansPrefix = null;
  let below = null;

  requirePaths(root, planPath);
  rootPath = canonicalPathOf(root);
  file = canonicalPathOf(planPath);
  plansPrefix = `${rootPath}/${PLANS_FOLDER}/`;
  // canonicalPath resolves a file under a plans/ link to the link's target, and the import and the entry walk read through the link.
  below = belowPrefix(file, plansPrefix) ?? belowPlansTarget(file, rootPath);
  if (below === null) {
    throw new StorePlanError(STORE_PLAN_ERRORS.outside, `the plan file ${file} does not lie under ${plansPrefix}, where the plans of the root ${rootPath} lie. Move it there`);
  }
  if (!isPlanFileBelowPlans(below)) {
    throw new StorePlanError(STORE_PLAN_ERRORS.notPlanFile, `the file ${file} is no plan file, since the import reads as a plan only a file under ${plansPrefix} whose name ends in ${PLAN_EXTENSION} and that lies in no scratch folder. Give the plan file such a path`);
  }
  return { file, name: planNameBelowPlans(below) };
}

/**
 * The bytes and text of the working file, or null when no file is there. The text is null for bytes that are no UTF-8
 * text, whose decoded form would replace each byte it cannot read when the text is written back.
 */
function readWorking(file) {
  let bytes = null;
  let text = null;
  try {
    bytes = readFileSync(file);
  } catch (err) {
    if (ABSENT_CODES.has(err.code)) return null;
    throw new StorePlanError(STORE_PLAN_ERRORS.unreadable, `cannot read the plan file ${file}: ${err.message}. Make it a readable file, then run this again`, { cause: err });
  }
  text = bytes.toString('utf8');
  return { bytes, text: Buffer.from(text, 'utf8').equals(bytes) ? text : null };
}

/** What `readWorking` reads, refused when no file is there. */
function existingWorking(file) {
  const read = readWorking(file);

  if (read === null) throw new StorePlanError(STORE_PLAN_ERRORS.missing, `the plan file ${file} does not exist. Write it, then load it`);
  return read;
}

/** The text of a working file that `readWorking` read. */
function utf8Text(read, file) {
  if (read.text === null) throw new StorePlanError(STORE_PLAN_ERRORS.notUtf8, `the plan file ${file} is no UTF-8 text. Save it as UTF-8, then load it`);
  return read.text;
}

/** The file keys and blocks of a plan text that parses and holds no fix block. */
function parsedPlan(text, file) {
  let parsed = null;
  try {
    parsed = { fileKeys: parseFileKeys(text), blocks: validate(parseBlocks(text), file) };
  } catch (err) {
    throw new StorePlanError(STORE_PLAN_ERRORS.unparsed, `the plan file ${file} does not parse: ${err.message}`, { cause: err });
  }
  const fixBlocks = parsed.blocks.filter((block) => block.mode === FIX_MODE).map((block) => block.id);
  if (fixBlocks.length > 0) {
    throw new StorePlanError(STORE_PLAN_ERRORS.fixBlock, `the plan file ${file} holds the fix block ${fixBlocks.join(', ')}, and a store plan holds no fix block. Move that block to a backlog file`);
  }
  return parsed;
}

/** `p` resolved against the working folder, as canonicalPath reads a relative path, since heldPlanOf finds no plan for one. */
const resolvedOf = (p) => (typeof p === 'string' && p !== '' ? path.resolve(p) : p);

/** The plan row the store holds as a store plan for `file`, compared as heldPlanOf compares paths, else null. */
function heldStorePlanOf(db, file) {
  const held = heldPlanOf(db, file);
  const plan = held === null ? null : db.prepare('SELECT * FROM plan WHERE plan_id = ?').get(held.plan_id);

  return plan?.source === STORE_SOURCE ? plan : null;
}

/** The plan row the store holds as a store plan for `file`. */
function storePlanOf(db, file) {
  const plan = heldStorePlanOf(db, file);

  if (plan === null) {
    throw new StorePlanError(STORE_PLAN_ERRORS.noPlan, `the store holds no store plan for ${file}. Run the first load of the plan file first`);
  }
  return plan;
}

/**
 * The place of `planPath` under the root `root`, as { place, reason, project }. `place` is a value of PLACES: `store` for
 * a store plan, whose project row { project_id, key } is `project`, `unloaded` for a plan file under `<root>/plans/`, or
 * under the canonical path of `<root>/plans` when that folder is a link, that a first load would read, and `file` for
 * every other path, with the reason a first load would refuse it as `reason`.
 */
export function placeOf(db, root, planPath) {
  const plan = heldStorePlanOf(db, resolvedOf(planPath));

  if (plan !== null) {
    return { place: PLACES.store, reason: null, project: db.prepare('SELECT project_id, key FROM project WHERE project_id = ?').get(plan.project_id) };
  }
  try {
    const { file } = placeUnderRoot(root, planPath);
    parsedPlan(utf8Text(existingWorking(file), file), file);
  } catch (err) {
    if (err instanceof StorePlanError && FILE_PLACE_CODES.has(err.code)) return { place: PLACES.file, reason: err.message, project: null };
    throw err;
  }
  return { place: PLACES.unloaded, reason: null, project: null };
}

/** The project row of `key`, compared as rowOfKey of store-admin.mjs compares a key. */
function projectOf(db, key) {
  const project = rowOfKey(db, 'project', 'project_id, key', key);

  if (project === undefined) throw new StorePlanError(STORE_PLAN_ERRORS.project, `the store holds no project ${key}. Name a project the store holds`);
  return project;
}

/** The newest status_event of one field with its actor, effective time and the wf_id of its cause, or null. */
export function newestEvent(db, table, id, field) {
  return db.prepare(`SELECT e.actor, e.effective_at, w.wf_id FROM status_event e
      LEFT JOIN workflow_run w ON w.workflow_run_id = e.cause_workflow_run_id
    WHERE e.subject_table = ? AND e.subject_id = ? AND e.field = ?
    ORDER BY e.effective_at DESC, e.status_event_id DESC LIMIT 1`).get(table, id, field) ?? null;
}

/**
 * Appends one status_event. It takes the effective time of the newest event the field holds when that is later than
 * `effectiveAt`, and then no note, so the new event is the newest and the history part of check holds. `cause` is the
 * workflow_run_id of the run that caused it, or null.
 */
export function addEvent(db, { table, id, field, from, to, actor, effectiveAt, note, now, cause = null }) {
  const newest = newestEvent(db, table, id, field);
  const later = newest !== null && newest.effective_at > effectiveAt;

  db.prepare(`INSERT INTO status_event(at, effective_at, subject_table, subject_id, field, old_value, new_value, actor,
      cause_workflow_run_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(now, later ? newest.effective_at : effectiveAt, table, id, field, from, to, actor, cause, later ? null : note);
}

/**
 * Sets the store status of block `key`, adding its row when `row` is undefined, with one status_event of `event`
 * ({ actor, effectiveAt, note, now, cause }). Returns { blockId, from, to }, or null for no change.
 */
export function setBlockStatus(db, planId, key, row, to, event) {
  let rowId = row?.block_id ?? null;

  if (row?.status === to) return null;
  if (row === undefined) {
    rowId = db.prepare('INSERT INTO block(plan_id, key, status, created_at) VALUES (?, ?, ?, ?) RETURNING block_id')
      .get(planId, key, to, event.now).block_id;
  } else {
    db.prepare('UPDATE block SET status = ? WHERE block_id = ?').run(to, rowId);
  }
  addEvent(db, { table: 'block', id: rowId, field: 'status', from: row?.status ?? null, to, ...event });
  return { blockId: key, from: row?.status ?? null, to };
}

/** The newest revision of a plan, null when it has none, with the text it was read from as `source_text`, null when none was kept. */
const newestRevision = (db, planId) => db.prepare(`SELECT r.plan_revision_id, r.rev, b.text AS source_text FROM plan_revision r
    LEFT JOIN document_body b ON b.body_id = r.source_body_id
  WHERE r.plan_id = ? ORDER BY r.rev DESC LIMIT 1`).get(planId) ?? null;

const needsRevision = (newest, text) => newest === null || newest.source_text === null || planTextOf(newest.source_text) !== planTextOf(text);

/**
 * Writes a revision of kind `kind` from the working file's bytes, with a block_revision row per block, and sets the
 * plan state that kind leaves, with an event of the actor `loadedBy` at `stateTime`. Returns the new revision's rev.
 */
function writeRevision(db, { plan, file, read, parsed, kind, loadedBy, stateTime }) {
  const rev = (db.prepare('SELECT max(rev) AS rev FROM plan_revision WHERE plan_id = ?').get(plan.plan_id).rev ?? 0) + 1;
  const source = { path: file, text: read.text, sha256: sha256(read.bytes), mtime: null };
  const revision = revisionOf(source, parsed, kind);
  const blockIds = new Map([...blockRows(db, plan.plan_id)].map(([key, row]) => [key, row.block_id]));
  const state = STATE_AFTER[kind];
  const revisionId = insertPlanRevision(db, { planId: plan.plan_id, rev, revision, loadedBy, now: stateTime.now });

  insertBlockRevisions(db, revisionId, revision.blocks, blockIds);
  if (plan.state !== state) {
    db.prepare('UPDATE plan SET state = ? WHERE plan_id = ?').run(state, plan.plan_id);
    addEvent(db, { table: 'plan', id: plan.plan_id, field: 'state', from: plan.state, to: state, actor: loadedBy, ...stateTime });
  }
  return rev;
}

/**
 * What a first load reads, before it writes: the plan file under `<root>/plans/`, or under the canonical path of
 * `<root>/plans` when that folder is a link, parsed, its project row, and the plan row the store holds for it as a file
 * plan, or null. With `adopting` it takes a root with no marker.
 */
function firstLoadTarget(db, root, planPath, projectKey, adopting) {
  let held = null;
  let plan = null;
  let named = undefined;

  if (typeof projectKey !== 'string' || projectKey === '') {
    throw new StorePlanError(STORE_PLAN_ERRORS.badInput, `a first load needs a project key, and got ${JSON.stringify(projectKey)}`);
  }
  const { file, name } = placeUnderRoot(root, planPath);
  // The file-mode tools of an unmarked root read each status from the file and would never see the store status.
  if (!adopting && readMarker(root) === null) {
    throw new StorePlanError(STORE_PLAN_ERRORS.fileMode, `the state root ${root} holds no ${MODE_FILE}, so its plans are not in the store. Load a plan of a root in store mode`);
  }
  const read = existingWorking(file);
  const parsed = parsedPlan(utf8Text(read, file), file);
  const project = projectOf(db, projectKey);

  held = heldPlanOf(db, file);
  plan = held === null ? null : db.prepare('SELECT p.*, j.key AS project_key FROM plan p JOIN project j USING (project_id) WHERE plan_id = ?').get(held.plan_id);
  if (plan?.source === STORE_SOURCE) throw new StorePlanError(STORE_PLAN_ERRORS.held, `the store holds ${file} as a store plan already. Load it with a load, not a first load`);
  if (plan !== null && plan.project_id !== project.project_id) {
    throw new StorePlanError(STORE_PLAN_ERRORS.project, `the store holds ${file} in the project ${plan.project_key}, and the first load names the project ${project.key}. Name the project ${plan.project_key}`);
  }
  // UNIQUE(project_id, name) would refuse the new row with a bare constraint error.
  named = plan === null ? db.prepare('SELECT working_path FROM plan WHERE project_id = ? AND name = ?').get(project.project_id, name) : undefined;
  if (named !== undefined) {
    throw new StorePlanError(STORE_PLAN_ERRORS.nameTaken, `the project ${project.key} holds a plan named ${name} at ${named.working_path}, which names another file than ${file}. Move one of the two plan files`);
  }
  return { file, name, read, parsed, project, plan };
}

/**
 * The first load of a plan file under `<root>/plans/`, or under the canonical path of `<root>/plans` when that folder is
 * a link, that the store holds no row for, or holds as a file plan: the plan becomes a store plan, each block's store
 * status becomes its file status, and the file's text becomes the recorded text. Returns { planId, revision, statuses }.
 * The option `adopting`, which `store-admin.mjs adopt` and `move` alone pass, takes a root with no marker, since
 * the steps of adopt write the marker after their first loads commit.
 */
export function firstLoadIn(db, root, planPath, projectKey, { now = Date.now(), adopting = false } = {}) {
  let revision = null;
  let time = null;
  const statuses = [];

  requireTransaction(db, 'firstLoadIn');
  const { file, name, read, parsed, project, plan: held } = firstLoadTarget(db, root, planPath, projectKey, adopting);
  const synced = syncedOf(parsed.fileKeys);
  let plan = held;

  time = synced === null ? { effectiveAt: Math.floor(statSync(file).mtimeMs), note: MTIME_NOTE, now } : { effectiveAt: synced, note: null, now };
  if (plan === null) {
    plan = db.prepare(`INSERT INTO plan(project_id, name, kind, state, working_path, source, writer_case, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
      .get(project.project_id, name, NEW_PLAN.kind, NEW_PLAN.state, file, STORE_SOURCE, NEW_PLAN.writerCase, now);
    addEvent(db, { table: 'plan', id: plan.plan_id, field: 'state', from: null, to: plan.state, actor: IMPORT_ACTOR, ...time });
  } else {
    db.prepare('UPDATE plan SET source = ? WHERE plan_id = ?').run(STORE_SOURCE, plan.plan_id);
  }
  const rows = blockRows(db, plan.plan_id);
  for (const block of parsed.blocks) {
    const set = setBlockStatus(db, plan.plan_id, block.id, rows.get(block.id), blockStatus(block), { actor: IMPORT_ACTOR, ...time });
    if (set !== null) statuses.push(set);
  }
  if (needsRevision(newestRevision(db, plan.plan_id), read.text)) {
    revision = writeRevision(db, { plan, file, read, parsed, kind: FIRST_LOAD_KIND, loadedBy: IMPORT_ACTOR, stateTime: time });
  }
  db.prepare('UPDATE plan SET file_synced_at = ?, working_body_id = ? WHERE plan_id = ?').run(synced, storeBody(db, read.text).body_id, plan.plan_id);
  return { planId: plan.plan_id, revision, statuses };
}

/** The status each block of the recorded text states, by block id, or none when there is no recorded text. */
const recordedStatuses = (text) => new Map(text === null ? [] : parseBlocks(text).map((block) => [block.id, blockStatus(block)]));

/** The message of a status-line refusal, which names each refused block with the newest event of its store status. */
function statusLineRefusal(db, file, refused, statusCommand) {
  const lines = refused.map(({ block, fileStatus, row }) => {
    const event = newestEvent(db, 'block', row.block_id, 'status');
    const cause = event === null ? 'which no status_event sets'
      : `set by ${event.actor} at ${isoOf(event.effective_at)}${event.wf_id === null ? '' : ` in the workflow run ${event.wf_id}`}`;
    return `Block ${block.id} holds the status line ${fileStatus}, and the store holds ${row.status}, ${cause}`;
  });
  return new StorePlanError(STORE_PLAN_ERRORS.statusLine, `the status lines of ${file} disagree with the store, so nothing of the plan was loaded. ${lines.join('. ')}. `
    + `Set each such line to the store status, or change the store status to the file status with ${statusCommand}`);
}

/**
 * The load of a store plan's working file: a revision of `kind` when its plan text changed, the store status of each
 * block the recorded text lacks, and the file's text as the recorded text. A status line that differs from both the
 * store status and the recorded status refuses the load. It leaves file_synced_at as the first load set it, since the
 * fold dates the runs the file fold applied by it. `actor` loads the revision and sets the statuses. Returns
 * { loaded, revision, statuses }.
 */
export function loadIn(db, root, planPath, kind, { now = Date.now(), statusCommand = DEFAULT_STATUS_COMMAND, actor = OPERATOR_ACTOR } = {}) {
  let revision = null;
  const statuses = [];
  const refused = [];
  const toSet = [];
  const nothing = { loaded: LOADED.none, revision: null, statuses };

  requireTransaction(db, 'loadIn');
  if (!Object.hasOwn(STATE_AFTER, kind)) {
    throw new StorePlanError(STORE_PLAN_ERRORS.badInput, `a load writes a revision of kind ${Object.keys(STATE_AFTER).join(', ')}, and got ${JSON.stringify(kind)}`);
  }
  const { file } = placeUnderRoot(root, planPath);
  const plan = storePlanOf(db, file);
  const read = readWorking(file);
  const recordedText = bodyText(db, plan.working_body_id);
  if (read === null || utf8Text(read, file) === recordedText) return nothing;
  const parsed = parsedPlan(read.text, file);
  const recorded = recordedStatuses(recordedText);
  const rows = blockRows(db, plan.plan_id);

  for (const block of parsed.blocks) {
    const fileStatus = blockStatus(block);
    const row = rows.get(block.id);
    if (!recorded.has(block.id) || row === undefined) toSet.push({ block, row, fileStatus });
    else if (fileStatus !== row.status && fileStatus !== recorded.get(block.id)) refused.push({ block, row, fileStatus });
  }
  if (refused.length > 0) throw statusLineRefusal(db, file, refused, statusCommand);
  for (const { block, row, fileStatus } of toSet) {
    const set = setBlockStatus(db, plan.plan_id, block.id, row, fileStatus, { actor, effectiveAt: now, note: null, now });
    if (set !== null) statuses.push(set);
  }
  if (needsRevision(newestRevision(db, plan.plan_id), read.text)) {
    revision = writeRevision(db, { plan, file, read, parsed, kind, loadedBy: actor, stateTime: { effectiveAt: now, note: null, now } });
  }
  db.prepare('UPDATE plan SET working_body_id = ? WHERE plan_id = ?').run(storeBody(db, read.text).body_id, plan.plan_id);
  return { loaded: revision === null ? LOADED.recorded : LOADED.revision, revision, statuses };
}

/** A status change by hand of one block of the newest revision of a store plan. Returns { blockId, from, to }, or null for no change. */
export function setStatusIn(db, root, planPath, blockId, status, { now = Date.now() } = {}) {
  requireTransaction(db, 'setStatusIn');
  const { file } = placeUnderRoot(root, planPath);
  const plan = storePlanOf(db, file);
  const known = db.prepare('SELECT value FROM block_status WHERE is_retired = 0 ORDER BY value').all().map((row) => row.value);
  if (!known.includes(status)) throw new StorePlanError(STORE_PLAN_ERRORS.badInput, `a block status is one of ${known.join(', ')}, and got ${JSON.stringify(status)}`);
  const row = db.prepare(`SELECT b.block_id, b.key, b.status FROM block b JOIN block_revision br USING (block_id)
    WHERE br.plan_revision_id = ? AND b.key = ?`).get(newestRevision(db, plan.plan_id)?.plan_revision_id ?? null, blockId);
  if (row === undefined) throw new StorePlanError(STORE_PLAN_ERRORS.noBlock, `the newest revision of ${file} holds no block ${blockId}. Name a block of it`);

  return setBlockStatus(db, plan.plan_id, blockId, row, status, { actor: OPERATOR_ACTOR, effectiveAt: now, note: null, now });
}

/**
 * The approval of a store plan for a launch: when the newest revision is a `draft` or `refined` one, a revision of kind
 * `approved` with the next number that copies its text, its columns and its block_revision rows, and the plan state
 * `approved`. A newest revision of another kind is the one the launch reads as it is. Returns { planRevisionId, rev }
 * of the revision the launch reads.
 */
export function approveIn(db, root, planPath, { now = Date.now() } = {}) {
  requireTransaction(db, 'approveIn');
  const { file } = placeUnderRoot(root, planPath);
  const plan = storePlanOf(db, file);
  const newest = db.prepare('SELECT * FROM plan_revision WHERE plan_id = ? ORDER BY rev DESC LIMIT 1').get(plan.plan_id);
  if (newest === undefined) throw new StorePlanError(STORE_PLAN_ERRORS.noRevision, `the store holds no revision of the plan ${file}, so a launch has no revision to read`);
  if (!APPROVED_FROM.has(newest.kind)) return { planRevisionId: newest.plan_revision_id, rev: newest.rev };

  const rev = newest.rev + 1;
  const planRevisionId = db.prepare(`INSERT INTO plan_revision(plan_id, rev, kind, title, goal, is_ordered, suite, sweep,
      preamble_body_id, source_path, source_sha256, source_body_id, file_keys_json, loaded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING plan_revision_id`)
    .get(plan.plan_id, rev, APPROVED_KIND, newest.title, newest.goal, newest.is_ordered, newest.suite, newest.sweep,
      newest.preamble_body_id, newest.source_path, newest.source_sha256, newest.source_body_id, newest.file_keys_json,
      OPERATOR_ACTOR, now).plan_revision_id;
  db.prepare(`INSERT INTO block_revision(block_id, plan_revision_id, position, title, mode, gate, model, effort, test_selector,
      depends_on, body_id, tail_body_id)
    SELECT block_id, ?, position, title, mode, gate, model, effort, test_selector, depends_on, body_id, tail_body_id
    FROM block_revision WHERE plan_revision_id = ?`).run(planRevisionId, newest.plan_revision_id);
  if (plan.state !== APPROVED_KIND) {
    db.prepare('UPDATE plan SET state = ? WHERE plan_id = ?').run(APPROVED_KIND, plan.plan_id);
    addEvent(db, { table: 'plan', id: plan.plan_id, field: 'state', from: plan.state, to: APPROVED_KIND, actor: OPERATOR_ACTOR, effectiveAt: now, note: null, now });
  }
  return { planRevisionId, rev };
}

/** `text` with each block's status key set to its store status, apart from a block with no status key whose store status is todo. */
function withStoreStatuses(db, planId, text, label) {
  const blocks = parseBlocks(text);
  const rows = blockRows(db, planId);
  let rendered = text;

  // From the last block to the first, so each edit leaves the positions of the blocks before it.
  for (const block of [...blocks].reverse()) {
    const status = rows.get(block.id)?.status ?? blockStatus(block);
    if (block.preamble.values.status === undefined && status === DEFAULT_STATUS) continue;
    rendered = withKeySet({ path: label, text: rendered, blocks }, block.id, STATUS_KEY, status);
  }
  return rendered;
}

/** The text a revision was read from, with each block's status key set to the store status. */
export function renderOf(db, planRevisionId) {
  const revision = db.prepare(`SELECT r.plan_id, r.rev, r.source_body_id, b.text FROM plan_revision r
      LEFT JOIN document_body b ON b.body_id = r.source_body_id WHERE r.plan_revision_id = ?`).get(planRevisionId);

  if (revision === undefined) throw new StorePlanError(STORE_PLAN_ERRORS.noRevision, `the store holds no plan revision ${planRevisionId}`);
  if (revision.source_body_id === null) {
    throw new StorePlanError(STORE_PLAN_ERRORS.noSource, `plan revision ${planRevisionId} holds no text it was read from, so it has no render`);
  }
  return withStoreStatuses(db, revision.plan_id, revision.text, `plan revision ${planRevisionId}`);
}

/**
 * The revision `rev` of the store plan at `planPath`, the newest when `rev` is null, as { planId, planRevisionId, rev,
 * kind, text } with its render as `text`, or null when the path names no store plan. It reads only, in no transaction.
 */
export function renderAt(db, planPath, rev = null) {
  const plan = heldStorePlanOf(db, planPath);
  let newest = null;
  let revision = undefined;

  if (plan === null) return null;
  newest = newestRevision(db, plan.plan_id);
  if (newest === null) {
    throw new StorePlanError(STORE_PLAN_ERRORS.noRevision, `the store holds no revision of the plan ${planPath}, so the plan has no text to render`);
  }
  revision = db.prepare('SELECT plan_revision_id, rev, kind FROM plan_revision WHERE plan_id = ? AND rev = ?').get(plan.plan_id, rev ?? newest.rev);
  if (revision === undefined) {
    throw new StorePlanError(STORE_PLAN_ERRORS.noRevision, `the store holds no revision ${rev} of the plan ${planPath}, whose newest revision is ${newest.rev}. Name a revision the plan holds`);
  }
  return { planId: plan.plan_id, planRevisionId: revision.plan_revision_id, rev: revision.rev, kind: revision.kind, text: renderOf(db, revision.plan_revision_id) };
}

/**
 * The state of the plan the store holds for `planPath`, of any source, and the number of its newest revision, null
 * when it has none, as { state, rev }, or null when the store holds no plan for the path. It reads only.
 */
export function planStateOf(db, planPath) {
  const held = heldPlanOf(db, resolvedOf(planPath));

  if (held === null) return null;
  return db.prepare('SELECT p.state, max(r.rev) AS rev FROM plan p LEFT JOIN plan_revision r USING (plan_id) WHERE p.plan_id = ?').get(held.plan_id);
}

/** One block of the render of a revision, as emitBlock of plan-block.mjs gives it. */
export function renderBlockOf(db, planRevisionId, blockId) {
  const blocks = parseBlocks(renderOf(db, planRevisionId));

  if (!blocks.some((block) => block.id === blockId)) {
    throw new StorePlanError(STORE_PLAN_ERRORS.noBlock, `plan revision ${planRevisionId} holds no block ${blockId}. It holds ${blocks.map((block) => block.id).join(', ')}`);
  }
  return emitBlock(blocks, blockId, `plan revision ${planRevisionId}`);
}

/**
 * The write-back of a store plan's statuses into its working file, built from the recorded text. It writes only a file
 * whose text is the recorded text, at the real path canonicalPath gives, so a link stays a link. Returns a value of
 * WRITE_BACK, or { failed } when the write fails, which leaves the recorded text as it was. It writes the file before
 * its transaction commits, so it runs in a transaction after the one that wrote the statuses it renders.
 */
export function writeBackIn(db, root, planPath) {
  requireTransaction(db, 'writeBackIn');
  const { file } = placeUnderRoot(root, planPath);
  const plan = storePlanOf(db, file);
  const read = readWorking(file);
  if (read === null) return WRITE_BACK.missing;
  const recordedText = bodyText(db, plan.working_body_id);
  if (read.text === null || read.text !== recordedText) return WRITE_BACK.changed;
  const text = withStoreStatuses(db, plan.plan_id, recordedText, file);
  if (read.text === text) return WRITE_BACK.same;

  try {
    writeFileSync(file, text);
  } catch (err) {
    return { failed: `cannot write the plan file ${file}: ${err.message}` };
  }
  db.prepare('UPDATE plan SET working_body_id = ? WHERE plan_id = ?').run(storeBody(db, text).body_id, plan.plan_id);
  return WRITE_BACK.written;
}

/**
 * Writes the render of the newest revision of a store plan whose working file is missing to that file, and records
 * that text as the recorded text. It refuses a file that exists, whose edits a load reads. It writes the file before its
 * transaction commits, as writeBackIn does. Returns the number of the revision it wrote.
 */
export function writeMissingIn(db, root, planPath) {
  requireTransaction(db, 'writeMissingIn');
  const { file } = placeUnderRoot(root, planPath);
  const plan = storePlanOf(db, file);
  if (readWorking(file) !== null) {
    throw new StorePlanError(STORE_PLAN_ERRORS.exists, `the plan file ${file} exists, and a write writes only a missing plan file. Load the file to read its edits`);
  }
  const render = renderAt(db, file);

  try {
    writeFileSync(file, render.text);
  } catch (err) {
    throw new StorePlanError(STORE_PLAN_ERRORS.unwritable, `cannot write the plan file ${file}: ${err.message}`, { cause: err });
  }
  db.prepare('UPDATE plan SET working_body_id = ? WHERE plan_id = ?').run(storeBody(db, render.text).body_id, plan.plan_id);
  return render.rev;
}

/** Runs `work(db)` in one withWrite transaction on the store of `root`, and closes the store. */
function inStore(root, planPath, work) {
  let db = null;

  requirePaths(root, planPath);
  db = openCheckedStore(root, STORE_SCHEMA);
  try {
    return withWrite(db, () => work(db));
  } finally {
    db.close();
  }
}

export const firstLoad = (root, planPath, projectKey, options) => inStore(root, planPath, (db) => firstLoadIn(db, root, planPath, projectKey, options));
export const load = (root, planPath, kind, options) => inStore(root, planPath, (db) => loadIn(db, root, planPath, kind, options));
export const setStatus = (root, planPath, blockId, status, options) => inStore(root, planPath, (db) => setStatusIn(db, root, planPath, blockId, status, options));
export const writeBack = (root, planPath) => inStore(root, planPath, (db) => writeBackIn(db, root, planPath));
