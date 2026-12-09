// tools/store-fold.mjs: the fold of a state root in store mode. It applies each status edit that an ended workflow run
// asked for on a block of a store plan to that block's store status, once per run and in the order the runs ended, so
// a block ends with the status foldRecords of plan-edit.mjs gives it from the same file and records, unless a status the
// operator set later stands. A status item of a run that cannot be read holds back the run's edits of the plan it names.
// Ingest stores no record that has a fault of its own, so the fold applies none of that record's edits.
//
//   import { SKIP_REASONS, foldStore, openHolds, holdRecoveries, foldRoot, clearHolds, writeBackLine, entryPass } from './store-fold.mjs'
//
// foldStore runs one withWrite transaction per workflow run on a connection its caller opened. foldRoot is the verb
// `store-admin.mjs fold`, which `plan-edit.mjs args` and `refine` run too: ingest, the fold, the ledger pass, which
// loads, through loadLedgerFolder of store-import.mjs, the state folder of each develop and refine run with a launch
// the import did not write, the round pass, which loads the round files of each such launch through loadRoundFiles and
// the notes folders those runs name through loadNotesFolder, with its `entries` option the entry pass, which loads
// every entry file of the root through loadEntryFiles of store-import.mjs, then the write-back of each store plan, and
// clearHolds is its `--clear` form.
// `plan-edit.mjs args` folds with no `entries` and runs entryPass itself after it writes its files. An expected
// failure throws a StoreError, a StorePlanError or an Error whose message names its cause. This module, store-plan.mjs,
// store-admin.mjs and store-import.mjs import each other in a cycle, so no top-level line here reads one of their
// bindings.

import path from 'node:path';
import { namesPlan, runRecordOf } from './plan-edit.mjs';
import { folded, heldPlanOf, ingestStore, openCheckedStore } from './store-admin.mjs';
import { STORE_ERRORS, STORE_SCHEMA, StoreError, withWrite } from './store-db.mjs';
import { STORE_FILE as PROJECTS_FILE, readStore as readProjects } from './project-settings.mjs';
import {
  DEFAULT_STATUS, FAMILIES, IMPORTED_CASE, OPERATOR_ACTOR, loadEntryFiles, loadFailureLine, loadLedgerFolder, loadNotesFolder, loadRoundFiles,
  planFiles, writeProjects,
} from './store-import.mjs';
import { checkMarker, samePath } from './store-mode.mjs';
import {
  STORE_PLAN_ERRORS, STORE_SOURCE, StorePlanError, WRITE_BACK, canonicalPathOf, firstLoadIn, newestEvent, setBlockStatus,
  writeBackIn,
} from './store-plan.mjs';
import { DEVELOP_ENGINE, REFINE_ENGINE, isAbsolutePath, isObject, isText, pathUnder, slashed } from './store-runtime.mjs';

export const SKIP_REASONS = Object.freeze({ fileFold: 'file-fold', laterEvent: 'later-event' });

const ENGINE_ACTOR = 'engine';
const STATUS_KEY = 'status';
const BLOCK_TABLE = 'block';
// A pass line names a file or a folder and no runtime id, so the lead of its pass tells it from a line of the fold.
const LEDGER_LEAD = 'ledger ';
const ROUND_LEAD = 'round ';

const isoOf = (ms) => new Date(ms).toISOString();
const planRow = (db, planId) => db.prepare('SELECT plan_id, source, working_path, file_synced_at FROM plan WHERE plan_id = ?').get(planId);
// A run that ended at or before the file's synced: value was applied to the file by the file fold.
const fileFolded = (plan, run) => plan.file_synced_at !== null && run.ended_at <= plan.file_synced_at;

/**
 * The open fold_hold rows of the canonical form of `planPath`, compared by samePath of store-mode.mjs, so a path
 * spelled in another case matches where the platform folds case.
 */
export function openHolds(db, planPath) {
  return openHoldsAt(db, canonicalPathOf(planPath));
}

/** The open fold_hold rows of the canonical path `file`. */
function openHoldsAt(db, file) {
  return db.prepare('SELECT * FROM fold_hold WHERE cleared_at IS NULL ORDER BY fold_hold_id').all()
    .filter((hold) => samePath(hold.plan_path, file));
}

/**
 * The canonical form of a plan path that the run names, or null with one line when its real path cannot be read, such
 * as on a share that cannot be reached, since a throw there would stop every later fold at this run.
 */
function readablePathOf(run, planPath, naming, out) {
  try {
    return canonicalPathOf(planPath);
  } catch (err) {
    out.lines.push(`${run.wf_id} ${naming} ${planPath}, whose real path cannot be read, so no status edit of the run is applied to it: ${err.message}`);
    return null;
  }
}

/**
 * The key of each block of the plan whose status an engine event of a run that comes after `run` in fold order set,
 * since a status set by hand for the held run would replace it.
 */
function laterSetBlocks(db, run, planId) {
  return db.prepare(`SELECT DISTINCT b.key FROM block b
      JOIN status_event e ON e.subject_table = ? AND e.subject_id = b.block_id AND e.field = ? AND e.actor = ?
      JOIN workflow_run w ON w.workflow_run_id = e.cause_workflow_run_id
    WHERE b.plan_id = ? AND (w.ended_at, w.workflow_run_id) > (?, ?) ORDER BY b.key`)
    .all(BLOCK_TABLE, STATUS_KEY, ENGINE_ACTOR, planId, run.ended_at, run.workflow_run_id).map((row) => row.key);
}

/**
 * Opens the hold of `run` on the canonical path `file` with `text`, or sets the text of the open hold it holds there,
 * adds the hold to `out.holds` and prints its line, which names each block in `laterSet` to leave as it is.
 */
function writeHold(db, ctx, run, file, { text, cause, laterSet = [] }, out) {
  const open = openHoldsAt(db, file).find((hold) => hold.workflow_run_id === run.workflow_run_id);
  let holdId = open?.fold_hold_id ?? null;

  if (open) {
    db.prepare('UPDATE fold_hold SET unread_text = ? WHERE fold_hold_id = ?').run(text, holdId);
  } else {
    holdId = db.prepare('INSERT INTO fold_hold(workflow_run_id, plan_path, unread_text, created_at) VALUES (?, ?, ?, ?) RETURNING fold_hold_id')
      .get(run.workflow_run_id, file, text, ctx.now).fold_hold_id;
  }
  out.holds.add(holdId);
  out.lines.push(`${run.wf_id} holds ${file}, since ${cause}, so no status edit of the run is applied to it. ${holdRecovery(ctx.root, run.wf_id, file, laterSet)}`);
}

/** The recovery of the hold of the run `wfId` on `file`, which leaves each block in `laterSet` as a later run set it. */
function holdRecovery(root, wfId, file, laterSet) {
  const keep = laterSet.length === 0 ? '' : `, apart from block(s) ${laterSet.join(', ')}, whose status a later run set`;
  return `Set those statuses by hand${keep}, then run node tools/store-admin.mjs fold --root "${root}" --clear ${wfId} "${file}"`;
}

/**
 * The recovery of each open hold on `planPath`, as `For <wf id>: <recovery>`, with the blocks whose status a later run
 * set as the store holds them now.
 */
export function holdRecoveries(db, root, planPath) {
  const file = canonicalPathOf(planPath);
  const planId = heldPlanOf(db, file)?.plan_id ?? null;
  const runOf = db.prepare('SELECT workflow_run_id, wf_id, ended_at FROM workflow_run WHERE workflow_run_id = ?');

  return openHoldsAt(db, file).map((hold) => {
    const run = runOf.get(hold.workflow_run_id);
    return `For ${run.wf_id}: ${holdRecovery(root, run.wf_id, hold.plan_path, laterSetBlocks(db, run, planId))}`;
  });
}

/**
 * Whether the run's record holds an unread status item that names the store plan `plan`, when the run ended after
 * the plan's file_synced_at, and then opens the run's hold on the plan with the text of each such item. A plan whose
 * real path cannot be read gets a line in place of the hold.
 */
function holdsByUnread(db, ctx, run, record, plan, out) {
  if (fileFolded(plan, run)) return false;
  const items = record.unread.filter((item) => namesPlan(item.text, plan.working_path));
  if (items.length === 0) return false;

  const file = readablePathOf(run, plan.working_path, `names in ${items.length} status item(s) it cannot read the plan file`, out);
  if (file !== null) {
    writeHold(db, ctx, run, file, {
      text: items.map((item) => item.text).join('\n'), cause: `${items.length} status item(s) of the run that name it cannot be read`,
      laterSet: laterSetBlocks(db, run, plan.plan_id),
    }, out);
  }
  return true;
}

/**
 * The store plan the edit of a plan file the store holds no row for goes to, after the first load of that file with
 * the run's project, or null when the edit goes nowhere or to the file fold. The first load refuses a path outside
 * `<root>/plans/` and outside the canonical path of `<root>/plans` before it reads the file.
 */
function firstLoaded(db, ctx, run, file, out) {
  const leftToFileFold = [STORE_PLAN_ERRORS.outside, STORE_PLAN_ERRORS.notPlanFile, STORE_PLAN_ERRORS.fixBlock];
  const unreadable = [STORE_PLAN_ERRORS.unparsed, STORE_PLAN_ERRORS.notUtf8];

  try {
    return planRow(db, firstLoadIn(db, ctx.root, file, run.project_key, { now: ctx.now }).planId);
  } catch (err) {
    if (!(err instanceof StorePlanError)) throw err;
    if (leftToFileFold.includes(err.code)) return null;
    if (err.code === STORE_PLAN_ERRORS.missing) {
      out.lines.push(`${run.wf_id} edits the plan file ${file}, which does not exist, so no status edit of the run is applied to it`);
      return null;
    }
    if (!unreadable.includes(err.code)) throw err;
    writeHold(db, ctx, run, file, { text: err.message, cause: err.message }, out);
    return null;
  }
}

/**
 * Each plan file under `<root>/plans/` that the store holds no row for and that an unread status item of the record
 * names, in canonical form, since no readable edit may name it and first load it.
 */
function unreadOnlyFiles(db, ctx, record) {
  const rootPath = canonicalPathOf(ctx.root);
  // planFiles walks through a plans/ link, and a hold, its clear and the route of an edit compare canonical paths.
  return planFiles(rootPath).files.map((rel) => canonicalPathOf(`${rootPath}/${rel}`))
    .filter((file) => heldPlanOf(db, file) === null && record.unread.some((item) => namesPlan(item.text, file)));
}

/** The store plan an edit of the canonical path `file` goes to, or null when the edit goes nowhere or to the file fold. */
function routedPlan(db, ctx, run, file, out) {
  const held = heldPlanOf(db, file);

  if (held === null) return firstLoaded(db, ctx, run, file, out);
  const plan = planRow(db, held.plan_id);
  return plan.source === STORE_SOURCE ? plan : null;
}

/** The later event that a run's status edit of `block` yields to, as one line, or null when none does. */
function laterEventLine(db, run, plan, block) {
  const newest = newestEvent(db, BLOCK_TABLE, block.block_id, STATUS_KEY);
  const at = `the run ended at ${isoOf(run.ended_at)}`;
  if (newest?.actor === OPERATOR_ACTOR && newest.effective_at > run.ended_at) {
    return `${run.wf_id} leaves block ${block.key} of ${plan.working_path} at ${block.status}, since the operator set it at ${isoOf(newest.effective_at)}, after ${at}`;
  }
  const engine = db.prepare(`SELECT w.wf_id, w.ended_at FROM status_event e JOIN workflow_run w ON w.workflow_run_id = e.cause_workflow_run_id
    WHERE e.subject_table = ? AND e.subject_id = ? AND e.field = ? AND e.actor = ? AND (w.ended_at, w.workflow_run_id) > (?, ?)
    ORDER BY w.ended_at DESC, w.workflow_run_id DESC, e.status_event_id DESC LIMIT 1`)
    .get(BLOCK_TABLE, block.block_id, STATUS_KEY, ENGINE_ACTOR, run.ended_at, run.workflow_run_id);
  if (engine === undefined) return null;
  const order = engine.ended_at > run.ended_at ? `after ${at}` : 'when the run ended too, and comes after it in fold order';
  return `${run.wf_id} leaves block ${block.key} of ${plan.working_path} at ${block.status}, since the workflow run ${engine.wf_id}, which ended at ${isoOf(engine.ended_at)}, ${order}, set it`;
}

/**
 * Writes the status_edit row of one edit, which takes the place of a row of another run of its launch for the block
 * when that run comes first in fold order, so the row holds the edit of the run that ended last.
 */
function writeStatusEdit(db, run, { ordinal, blockId, value, appliedAt, skippedReason, now }) {
  db.prepare(`INSERT INTO status_edit(launch_id, workflow_run_id, ordinal, subject_table, subject_id, field, value, guard_json,
      applied_at, skipped_reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
    ON CONFLICT(launch_id, subject_table, subject_id, field) DO UPDATE SET workflow_run_id = excluded.workflow_run_id,
      ordinal = excluded.ordinal, value = excluded.value, guard_json = excluded.guard_json, applied_at = excluded.applied_at,
      skipped_reason = excluded.skipped_reason, created_at = excluded.created_at
    WHERE (?, ?) >= (SELECT ended_at, workflow_run_id FROM workflow_run WHERE workflow_run_id = status_edit.workflow_run_id)`)
    .run(run.launch_id, run.workflow_run_id, ordinal, BLOCK_TABLE, blockId, STATUS_KEY, value, appliedAt, skippedReason, now,
      run.ended_at, run.workflow_run_id);
}

/**
 * One line per open hold on the canonical path `file` of a run that comes before `run` in fold order, which names the
 * block that `run` set, since a status set by hand for the held run would replace it.
 */
function heldBeforeLines(db, run, file, where, status) {
  return db.prepare(`SELECT h.plan_path, w.wf_id FROM fold_hold h JOIN workflow_run w ON w.workflow_run_id = h.workflow_run_id
    WHERE h.cleared_at IS NULL AND (w.ended_at, w.workflow_run_id) < (?, ?) ORDER BY w.ended_at, w.workflow_run_id`).all(run.ended_at, run.workflow_run_id)
    .filter((hold) => samePath(hold.plan_path, file))
    .map((hold) => `${run.wf_id} sets ${where} to ${status}, and ${hold.wf_id}, an earlier run, holds the plan, so leave the block at ${status} when you set the statuses of ${hold.wf_id} by hand`);
}

/** Applies one status edit of a run to a store plan at the canonical path `file`, or prints why it is not applied. */
function applyEdit(db, ctx, run, plan, { edit, ordinal, file }, out) {
  const guarded = edit.expectPulled !== undefined || edit.expectNoOpen !== undefined;
  const status = edit.value ?? DEFAULT_STATUS;
  const where = `block ${edit.id} of ${plan.working_path}`;
  let block = null;
  let laterLine = null;
  let newest = null;

  if (edit.key !== STATUS_KEY || guarded) {
    out.lines.push(`${run.wf_id} ${guarded ? 'guards an edit of' : 'edits'} the ${edit.key} line of ${where}, and a store plan takes only a status edit with no guard, so the edit is not applied`);
    return;
  }
  if (!ctx.statuses.includes(status)) {
    out.lines.push(`${run.wf_id} sets ${where} to ${JSON.stringify(status)}, which is no block status, so the edit is not applied`);
    return;
  }
  block = db.prepare('SELECT block_id, key, status FROM block WHERE plan_id = ? AND key = ?').get(plan.plan_id, edit.id);
  if (block === undefined) {
    out.lines.push(`${run.wf_id} sets ${where}, which the plan holds no block of, so the edit is not applied`);
    return;
  }

  const base = { ordinal, blockId: block.block_id, value: edit.value, now: ctx.now };
  if (fileFolded(plan, run)) {
    writeStatusEdit(db, run, { ...base, appliedAt: null, skippedReason: SKIP_REASONS.fileFold });
    return;
  }
  laterLine = laterEventLine(db, run, plan, block);
  if (laterLine !== null) {
    writeStatusEdit(db, run, { ...base, appliedAt: null, skippedReason: SKIP_REASONS.laterEvent });
    out.lines.push(laterLine);
    return;
  }
  writeStatusEdit(db, run, { ...base, appliedAt: ctx.now, skippedReason: null });
  out.lines.push(...heldBeforeLines(db, run, file, where, status));
  if (status === block.status) return;
  newest = newestEvent(db, BLOCK_TABLE, block.block_id, STATUS_KEY);
  setBlockStatus(db, plan.plan_id, block.key, block, status, { actor: ENGINE_ACTOR, effectiveAt: run.ended_at, note: null, now: ctx.now, cause: run.workflow_run_id });
  out.changed.set(plan.plan_id, plan.working_path);
  if (newest?.actor === OPERATOR_ACTOR) {
    out.lines.push(`${run.wf_id} sets ${where} to ${status} in the place of ${block.status}, which the operator set at ${isoOf(newest.effective_at)}`);
  }
}

/** The develop record of a run's row, or null with one line when the row holds no record document the fold can read. */
function recordOf(run, out) {
  if (run.record_text === null) {
    out.lines.push(`${run.wf_id} holds no run record document, so the fold reads no status edit of it`);
    return null;
  }
  try {
    return runRecordOf(JSON.parse(run.record_text), `the run record document of ${run.wf_id}`);
  } catch (err) {
    out.lines.push(`${run.wf_id} holds a run record document the fold cannot read, so it reads no status edit of it: ${err.message}`);
    return null;
  }
}

/**
 * Folds one workflow run inside its own transaction, and returns its { lines, changed, holds }, empty when another fold
 * folded the run after this fold listed it.
 */
function foldRun(db, ctx, workflowRunId) {
  const out = { lines: [], changed: new Map(), holds: new Set() };
  const run = db.prepare(`SELECT w.workflow_run_id, w.launch_id, w.wf_id, w.engine, w.ended_at, w.folded_at, j.key AS project_key, b.text AS record_text
      FROM workflow_run w JOIN launch l ON l.launch_id = w.launch_id JOIN run r ON r.run_id = l.run_id JOIN project j ON j.project_id = r.project_id
      LEFT JOIN document d ON d.document_id = w.raw_record_document_id LEFT JOIN document_body b ON b.body_id = d.body_id
    WHERE w.workflow_run_id = ?`).get(workflowRunId);
  if (run.folded_at !== null) return out;
  const record = run.engine === DEVELOP_ENGINE ? recordOf(run, out) : null;
  const held = new Map();
  const files = new Map();
  const routes = new Map();
  const isHeld = (plan) => {
    if (!held.has(plan.plan_id)) held.set(plan.plan_id, holdsByUnread(db, ctx, run, record, plan, out));
    return held.get(plan.plan_id);
  };
  // One route per plan file, so a run's edits of one file print a missing file or open a hold once.
  const routeOf = (file) => {
    if (!routes.has(folded(file))) routes.set(folded(file), routedPlan(db, ctx, run, file, out));
    return routes.get(folded(file));
  };

  db.prepare('DELETE FROM status_edit WHERE workflow_run_id = ?').run(workflowRunId);
  if (record !== null && record.unread.length > 0) {
    for (const { plan_id: planId } of db.prepare('SELECT plan_id FROM plan WHERE source = ? AND working_path IS NOT NULL').all(STORE_SOURCE)) {
      isHeld(planRow(db, planId));
    }
    for (const file of unreadOnlyFiles(db, ctx, record)) {
      const plan = routeOf(file);
      if (plan !== null) isHeld(plan);
    }
  }
  record?.edits.forEach((edit, ordinal) => {
    if (!files.has(edit.planPath)) files.set(edit.planPath, readablePathOf(run, edit.planPath, 'edits the plan file', out));
    const file = files.get(edit.planPath);
    const plan = file === null ? null : routeOf(file);
    if (plan !== null && !isHeld(plan)) applyEdit(db, ctx, run, plan, { edit, ordinal, file }, out);
  });
  // A replayed record can apply the edits an open hold of its earlier record held back, so that hold no longer stands.
  for (const { fold_hold_id: holdId } of db.prepare('SELECT fold_hold_id FROM fold_hold WHERE workflow_run_id = ? AND cleared_at IS NULL').all(workflowRunId)) {
    if (!out.holds.has(holdId)) db.prepare('UPDATE fold_hold SET cleared_at = ? WHERE fold_hold_id = ?').run(ctx.now, holdId);
  }
  db.prepare('UPDATE workflow_run SET folded_at = ? WHERE workflow_run_id = ?').run(ctx.now, workflowRunId);
  return out;
}

/**
 * Folds each workflow run of the store that has ended and holds no folded_at, in the order of ended_at, then of
 * workflow_run_id, one transaction per run. Returns { lines, changedPlans }: one line per edit that the fold leaves out
 * or that replaces a status set by hand, per hold or held earlier run, and per run whose record it cannot read, each
 * starting with the runtime id of its run, and the working path of each store plan whose store status it changed. A run
 * whose fold fails throws an error that holds in `lines` and `changedPlans` those of the runs folded before it, since
 * their transactions committed, and that names the run, apart from a busy store's error, which keeps its own message.
 * Each write checks the store against `schema.version`.
 */
export function foldStore(db, root, { now = Date.now(), schema = STORE_SCHEMA } = {}) {
  const lines = [];
  const changed = new Map();
  const ctx = { root, now, statuses: [] };
  const runs = db.prepare('SELECT workflow_run_id, wf_id FROM workflow_run WHERE ended_at IS NOT NULL AND folded_at IS NULL ORDER BY ended_at, workflow_run_id').all();

  ctx.statuses = db.prepare('SELECT value FROM block_status WHERE is_retired = 0').all().map((row) => row.value);
  for (const { workflow_run_id: workflowRunId, wf_id: wfId } of runs) {
    let out = null;
    try {
      out = withWrite(db, (conn) => foldRun(conn, ctx, workflowRunId), { schemaVersion: schema.version });
    } catch (err) {
      const code = err instanceof StoreError ? err.code : STORE_ERRORS.badInput;
      const failure = err.code === STORE_ERRORS.busy ? err
        : new StoreError(code, `The workflow run ${wfId} was not folded, and the runs before it were. Cause: ${err.message}`, { cause: err });
      failure.lines = lines;
      failure.changedPlans = [...changed.values()];
      throw failure;
    }
    lines.push(...out.lines);
    for (const [planId, planPath] of out.changed) changed.set(planId, planPath);
  }
  return { lines, changedPlans: [...changed.values()] };
}

/** The line of a write-back result of a plan whose store status changed, or null when its file took the statuses. */
export function writeBackLine(planPath, result) {
  const keptCauses = { [WRITE_BACK.missing]: 'it does not exist', [WRITE_BACK.changed]: 'its text is not the text the store last read or wrote' };

  if (result?.failed) return result.failed;
  if (!Object.hasOwn(keptCauses, result)) return null;
  return `the plan file ${planPath} keeps its old status lines, since ${keptCauses[result]}`;
}

/**
 * Writes back each store plan, one transaction each, so a fold also writes a plan whose write-back an earlier fold did
 * not finish. Returns one line per plan of `changedPlans` whose file did not take its statuses, and one line when the
 * store was busy, which stops the write-back.
 */
function writeBackAll(db, root, changedPlans, schemaVersion) {
  const lines = [];
  const plans = db.prepare('SELECT working_path FROM plan WHERE source = ? AND working_path IS NOT NULL ORDER BY plan_id').all(STORE_SOURCE);

  for (const { working_path: planPath } of plans) {
    let result = null;
    try {
      result = withWrite(db, (conn) => writeBackIn(conn, root, planPath), { schemaVersion });
    } catch (err) {
      if (err.code === STORE_ERRORS.busy) {
        lines.push(`the store was busy, so the write-back stopped at the plan file ${planPath}. Run fold again to write back each plan file that holds older statuses`);
        break;
      }
      // An error of another kind, such as a real path that cannot be read, stops no write-back of another plan.
      result = { failed: err instanceof StorePlanError ? err.message : `cannot write back the plan file ${planPath}: ${err.message}` };
    }
    const line = changedPlans.includes(planPath) ? writeBackLine(planPath, result) : null;
    if (line !== null) lines.push(line);
  }
  return lines;
}

/** Each run that holds a develop or refine launch the import did not write, as { run_id, key }, in the order of run_id. */
function passRuns(db) {
  return db.prepare(`SELECT r.run_id, r.key FROM run r WHERE EXISTS (SELECT 1 FROM launch l
      WHERE l.run_id = r.run_id AND l.engine IN (?, ?) AND l.reserve_case <> ?) ORDER BY r.run_id`)
    .all(DEVELOP_ENGINE, REFINE_ENGINE, IMPORTED_CASE);
}

/** The value of an args_json text, or null when the text is null or no JSON. */
function argsOf(text) {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The state folder of the run `run`: the parent folder of the launch_dir of its newest launch, else the absolute
 * stateDir of the args of its newest workflow run, resolved under their root as the engines resolve it, else
 * `<root>/runs/<run key>`.
 */
function stateFolderOf(db, root, run) {
  const launch = db.prepare('SELECT launch_dir FROM launch WHERE run_id = ? ORDER BY n DESC LIMIT 1').get(run.run_id);
  const newest = db.prepare(`SELECT w.args_json FROM workflow_run w JOIN launch l ON l.launch_id = w.launch_id
    WHERE l.run_id = ? ORDER BY w.workflow_run_id DESC LIMIT 1`).get(run.run_id);
  const args = argsOf(newest?.args_json ?? null);
  const stateDir = isText(args?.stateDir) ? pathUnder(isText(args.root) ? slashed(args.root) : null, args.stateDir) : null;

  if (isText(launch?.launch_dir)) return path.posix.dirname(launch.launch_dir);
  // A relative stateDir would resolve against the working folder of the command, which the run never saw.
  if (stateDir !== null && isAbsolutePath(stateDir)) return stateDir;
  return `${slashed(root)}/runs/${run.key}`;
}

/**
 * Adds each line of `load()`, a load of `folder`, to `lines` after `lead`. An error other than a busy store gives one
 * folder line, so one folder stops no command. A busy store throws its error with `lines` in its `lines`.
 */
function addLoadLines(lines, lead, folder, load) {
  let loaded = null;
  try {
    loaded = load().lines;
  } catch (err) {
    if (err.code === STORE_ERRORS.busy) {
      err.lines = lines;
      throw err;
    }
    loaded = [loadFailureLine(folder, err)];
  }
  lines.push(...loaded.map((line) => `${lead}${line}`));
}

/** The ledger pass: loads the state folder of each run passRuns gives with `loadFolder`, its lines after LEDGER_LEAD. */
function ledgerPass(db, root, { now, schema, loadFolder }) {
  const lines = [];

  for (const run of passRuns(db)) {
    const folder = stateFolderOf(db, root, run);
    addLoadLines(lines, LEDGER_LEAD, folder, () => loadFolder(db, { folder, runId: run.run_id, now, schema }));
  }
  return lines;
}

/** The launches of `runId` of develop-cycle or refine-cycle that the import did not write and not numbered 0, in the order of n. */
function passLaunchesOf(db, runId) {
  // Ingest gives n 0 to a record with no launch-<n> folder (launchNumberOf of store-admin.mjs), so launch 0 has no folder to load.
  return db.prepare('SELECT launch_id, n, launch_dir FROM launch WHERE run_id = ? AND engine IN (?, ?) AND reserve_case <> ? AND n <> 0 ORDER BY n')
    .all(runId, DEVELOP_ENGINE, REFINE_ENGINE, IMPORTED_CASE);
}

/**
 * The notes dir of an args_json text: its args.notes.dir trimmed and slashed in canonical form, or null when that is no
 * text, no absolute path or a path whose canonical form cannot be made. The import trims and checks args.notes.dir so too.
 */
function notesDirOf(argsJson) {
  const args = argsOf(argsJson);
  const dir = isObject(args?.notes) && isText(args.notes.dir) ? slashed(args.notes.dir.trim()) : null;

  if (dir === null || !isAbsolutePath(dir)) return null;
  try {
    return canonicalPathOf(dir);
  } catch {
    return null;
  }
}

/**
 * Each distinct notes dir that a workflow run of a run of `runs` names, as { folder, runIds } in the order of its text,
 * with `runIds` the id of each run of the store that holds a workflow run whose notes dir is the same text.
 */
function notesFoldersOf(db, runs) {
  const passIds = new Set(runs.map((run) => run.run_id));
  const runIdsOf = new Map();
  const named = new Set();

  for (const row of db.prepare('SELECT l.run_id, w.args_json FROM workflow_run w JOIN launch l ON l.launch_id = w.launch_id ORDER BY l.run_id').all()) {
    const dir = notesDirOf(row.args_json);
    if (dir === null) continue;
    runIdsOf.set(dir, (runIdsOf.get(dir) ?? new Set()).add(row.run_id));
    if (passIds.has(row.run_id)) named.add(dir);
  }
  return [...named].sort().map((folder) => ({ folder, runIds: [...runIdsOf.get(folder)] }));
}

/**
 * The round pass: `loadRounds` on the folder of each launch passLaunchesOf gives of each run passRuns gives, its
 * launch_dir, else `launch-<n>` in the run's state folder, then `loadNotes` once on each folder notesFoldersOf gives,
 * each line of the loads after ROUND_LEAD, with the error rule of addLoadLines.
 */
function roundPass(db, root, { now, schema, loadRounds, loadNotes }) {
  const lines = [];
  const runs = passRuns(db);

  for (const run of runs) {
    for (const launch of passLaunchesOf(db, run.run_id)) {
      const folder = isText(launch.launch_dir) ? launch.launch_dir : `${stateFolderOf(db, root, run)}/launch-${launch.n}`;
      addLoadLines(lines, ROUND_LEAD, folder, () => loadRounds(db, { root, launchId: launch.launch_id, folder, now, schema }));
    }
  }
  for (const { folder, runIds } of notesFoldersOf(db, runs)) {
    addLoadLines(lines, ROUND_LEAD, folder, () => loadNotes(db, { root, folder, runIds, now, schema }));
  }
  return lines;
}

/**
 * The canonical form of `p`, or `p` as given when canonicalPathOf refuses it, such as a blank path or a real path that
 * cannot be read, since then it names no entry file.
 */
function canonicalOrGiven(p) {
  try {
    return canonicalPathOf(p);
  } catch {
    return p;
  }
}

/**
 * The project rule of the entry pass, as the `projectsOf` of loadEntryFiles: a backlog file takes each project whose
 * name, folded, is its folder name, once a project row stands for each key of the root's projects.json, and an audit
 * issue file takes the project of each run whose key, folded, is its run folder name. A file these give no project
 * takes `hint`, a { key, projects } or null, when `named`, canonical paths, holds its path.
 */
function entryProjectsOf(root, { named, hint, now }) {
  const projectsPath = path.join(path.resolve(root), PROJECTS_FILE);

  return (conn, file) => {
    let ids = [];
    if (file.family === FAMILIES.backlog) {
      const projects = readProjects(projectsPath);
      writeProjects(conn, Object.keys(projects), projects, now);
      ids = conn.prepare('SELECT project_id, name FROM project ORDER BY project_id').all()
        .filter((row) => folded(row.name) === folded(file.folder)).map((row) => row.project_id);
    } else if (file.family === FAMILIES.issues) {
      ids = [...new Set(conn.prepare('SELECT project_id, key FROM run ORDER BY run_id').all()
        .filter((row) => folded(row.key) === folded(file.run)).map((row) => row.project_id))];
    }
    if (ids.length > 0 || hint === null || !named.some((p) => samePath(p, file.path))) return ids;
    return [writeProjects(conn, [hint.key], hint.projects, now).get(folded(hint.key))];
  };
}

/**
 * The entry pass: loadEntryFiles over `root` with the project rule of entryProjectsOf, for the plan paths `named` and
 * the project `hint`. Returns its lines, each starting `entry `, and throws only a busy store's StoreError, whose
 * `lines` hold the lines before it.
 */
export function entryPass(db, root, { now = Date.now(), schema = STORE_SCHEMA, named = [], hint = null } = {}) {
  const projectsOf = entryProjectsOf(root, { named: named.map(canonicalOrGiven), hint, now });
  return loadEntryFiles(db, { root, now, schema, projectsOf }).lines;
}

/**
 * The verb `store-admin.mjs fold`: on a root whose marker passes checkMarker, ingest, then the fold, then the ledger
 * pass, then the round pass, then with `entries`, a { named, hint } that entryPass takes, the entry pass, then the
 * write-back of each store plan. Returns the lines of ingest that start with a runtime id, the fold's lines, the ledger
 * pass's lines, the round pass's lines, the entry pass's lines and the lines of the write-back. When the fold of a run
 * fails, no pass runs, and when the store is busy at a load, the pass of that load stops. Either way it writes back,
 * then throws the error with all the lines before it and those of the write-back in its `lines`. A test passes
 * `loadFolder`, `loadRounds` and `loadNotes` in the place of loadLedgerFolder, loadRoundFiles and loadNotesFolder.
 */
export function foldRoot(root, {
  configDir = null, mapFile = null, schema = STORE_SCHEMA, now = Date.now(), loadFolder = loadLedgerFolder, loadRounds = loadRoundFiles,
  loadNotes = loadNotesFolder, entries = null,
} = {}) {
  let db = null;
  let result = null;
  let passLines = [];
  let roundLines = [];
  let entryLines = [];

  checkMarker(root, { schemaPath: schema.path });
  const { runLines } = ingestStore(root, { configDir, mapFile, schema, now });
  db = openCheckedStore(root, schema);
  try {
    try {
      result = foldStore(db, root, { now, schema });
      passLines = ledgerPass(db, root, { now, schema, loadFolder });
      roundLines = roundPass(db, root, { now, schema, loadRounds, loadNotes });
      if (entries !== null) entryLines = entryPass(db, root, { now, schema, ...entries });
    } catch (err) {
      const changedPlans = result?.changedPlans ?? err.changedPlans ?? [];
      err.lines = [
        ...runLines, ...(result?.lines ?? []), ...passLines, ...roundLines, ...(err.lines ?? []), ...writeBackAll(db, root, changedPlans, schema.version),
      ];
      throw err;
    }
    return [...runLines, ...result.lines, ...passLines, ...roundLines, ...entryLines, ...writeBackAll(db, root, result.changedPlans, schema.version)];
  } finally {
    db.close();
  }
}

/** The verb `store-admin.mjs fold --clear`: clears the open holds of the run `wfId` on `planPath`, and refuses when it has none. */
export function clearHolds(root, wfId, planPath, { schema = STORE_SCHEMA, now = Date.now() } = {}) {
  const db = openCheckedStore(root, schema);

  try {
    return withWrite(db, (conn) => {
      const file = canonicalPathOf(planPath);
      const run = conn.prepare('SELECT workflow_run_id FROM workflow_run WHERE wf_id = ?').get(wfId);
      const holds = run === undefined ? [] : openHolds(conn, file).filter((hold) => hold.workflow_run_id === run.workflow_run_id);
      if (holds.length === 0) {
        throw new StoreError(STORE_ERRORS.badInput, `The store holds no open hold of the workflow run ${wfId} on ${file}. Name a runtime id and a plan path that a line of fold printed`);
      }
      for (const hold of holds) conn.prepare('UPDATE fold_hold SET cleared_at = ? WHERE fold_hold_id = ?').run(now, hold.fold_hold_id);
      return [`${wfId} holds ${file} no more`];
    }, { schemaVersion: schema.version });
  } finally {
    db.close();
  }
}
