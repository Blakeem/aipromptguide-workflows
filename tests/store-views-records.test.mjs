// tools/store-schema.sql: the api_v1_* read views of run records, documents and status events, api_v1_dismissal,
// api_v1_decision, api_v1_amendment, api_v1_question, api_v1_document, api_v1_document_text and api_v1_status_event.
// One store holds two projects, and every row the seven views give is read back from it in full. Every store lives in a
// mkdtemp folder under os.tmpdir().
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { RECORD_VIEWS as VIEWS } from './store-record-views.mjs';

// Imported at run time, so a tree without the tools fails one assertion and not the entire file.
const admin = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-admin.mjs')).href).catch((err) => ({ loadError: err }));
const storeDb = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-db.mjs')).href).catch((err) => ({ loadError: err }));

// 2026-12-03T07:17:41.174Z
const T = 1796282261174;
const iso = (ms) => new Date(ms).toISOString();
const json = (value) => JSON.stringify(value);
const tempRoots = [];
const SOURCE_PATH = 'runs/run-a/gate/DISMISSED-b-one.md';

const ORDER = {
  api_v1_dismissal: 'dismissal_id', api_v1_decision: 'decision_id', api_v1_amendment: 'amendment_id',
  api_v1_question: 'question_id', api_v1_document: 'document_id', api_v1_document_text: 'document_id',
  api_v1_status_event: 'status_event_id',
};

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-views-records-'));
  tempRoots.push(folder);
  return folder;
}

function raw(storePath, fn) {
  const db = new DatabaseSync(storePath);
  try { return fn(db); } finally { db.close(); }
}

function insert(db, table, row) {
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO ${table}(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row));
}

/**
 * Two projects. run-a of p-one holds launches 1 and 2, and launch 1 holds units u-a and u-b. Each record table holds a
 * row of u-a, its round and b-one, a row of run-a alone and a row of run-b of p-two, and dismissal, decision and
 * amendment each a row that launch 2 retired. The retired rows are dismissal 3, decision 4 and amendment 5, and in the
 * two sibling tables each of those ids is a row of p-two or no row, so an event shows which table gave its project.
 * Decision 3 and question 3 link entry 3, which launch 3 retired and whose key the live entry 2 also holds. Decision 5
 * and question 4 link entry 4, which is gone and has its gone_at event.
 * Six documents sit at the five scopes: the project and run documents share one body, the launch document's body is
 * redacted, and the current unit document replaces an older one and names the call that wrote it. block 1's status has three events, two of one
 * effective_at, entry 1 has events of two fields, and each other covered table has a subject with one event.
 */
function seededRoot() {
  const root = tempFolder();
  const storePath = admin.initStore(root);
  const db = storeDb.openStore(storePath);
  const bodies = {};
  try {
    storeDb.withWrite(db, (d) => {
      const body = (text) => {
        bodies[text] = storeDb.storeBody(d, text);
        return bodies[text].body_id;
      };
      insert(d, 'project', { project_id: 1, key: 'p-one', name: 'One', settings_json: '{}', created_at: T });
      insert(d, 'project', { project_id: 2, key: 'p-two', name: 'Two', settings_json: '{}', created_at: T });
      insert(d, 'run', { run_id: 1, project_id: 1, key: 'run-a', run_id_arg: 'run-a', created_at: T });
      insert(d, 'run', { run_id: 2, project_id: 2, key: 'run-b', run_id_arg: 'run-b', created_at: T });
      // run-a's launch numbers differ from their ids, so a view that reads the id as the number fails.
      for (const [launchId, runId, n] of [[1, 1, 2], [2, 1, 3], [3, 2, 1]]) {
        insert(d, 'launch', { launch_id: launchId, run_id: runId, n, reserve_case: 'imported', created_at: T });
      }
      for (const [planId, projectId, name] of [[1, 1, 'plan-one'], [2, 2, 'plan-two']]) {
        insert(d, 'plan', { plan_id: planId, project_id: projectId, name, kind: 'authored', state: 'approved', writer_case: 'none', created_at: T });
      }
      for (const [blockId, planId, key] of [[1, 1, 'b-one'], [2, 2, 'b-two']]) {
        insert(d, 'block', { block_id: blockId, plan_id: planId, key, status: 'todo', created_at: T });
      }
      for (const [unitId, launchId, key] of [[1, 1, 'u-a'], [2, 3, 'u-c'], [3, 1, 'u-b']]) {
        insert(d, 'unit', { unit_id: unitId, launch_id: launchId, key, kind: 'block', created_at: T });
      }
      insert(d, 'unit_block', { unit_id: 1, block_id: 1 });
      insert(d, 'unit_block', { unit_id: 2, block_id: 2 });
      insert(d, 'round', { round_id: 1, unit_id: 1, n: 2, is_closing: 0, created_at: T });
      insert(d, 'round', { round_id: 2, unit_id: 2, n: 1, is_closing: 0, created_at: T });
      const entry = { source: 'run', status: 'open', decision: 'ACTIONABLE', writer_case: 'none', held_case: 'none', closed_by_case: 'none',
        is_placeholder: 0, created_at: T };
      insert(d, 'entry', { entry_id: 1, project_id: 1, plan_id: 1, block_id: 1, key: 'b-one-1', ...entry });
      insert(d, 'entry', { entry_id: 2, project_id: 2, plan_id: 2, block_id: 2, key: 'b-two-1', ...entry });
      insert(d, 'entry', { entry_id: 3, project_id: 2, plan_id: 2, block_id: 2, key: 'b-two-1', ...entry, retired_at_launch_id: 3 });
      insert(d, 'entry', { entry_id: 4, project_id: 1, plan_id: 1, block_id: 1, key: 'b-one-2', ...entry, gone_at: T + 69 });
      insert(d, 'plan_revision', { plan_revision_id: 1, plan_id: 1, rev: 1, kind: 'approved', goal: 'goal', is_ordered: 0, suite: 'green',
        sweep: 'none', loaded_by: 'import', created_at: T });
      insert(d, 'entry_revision', { entry_revision_id: 1, entry_id: 1, n: 1, title: 'Entry one', what_body_id: body('entry what'), actor: 'agent',
        created_at: T });
      insert(d, 'workflow_run', { workflow_run_id: 1, launch_id: 1, wf_id: 'wf_a1', was_resumed: 0, created_at: T });
      insert(d, 'workflow_run', { workflow_run_id: 2, launch_id: 1, wf_id: 'wf_a2', was_resumed: 0, created_at: T });
      insert(d, 'agent_call', { agent_call_id: 1, launch_id: 1, role: 'developer', part: 'main', scope_case: 'launch', created_at: T });
      insert(d, 'import_source', { import_source_id: 1, path: SOURCE_PATH, sha256: 'f'.repeat(64), body_id: body('ledger file'),
        imported_at: T, importer_version: 'v1' });

      const linked = { unit_id: 1, round_id: 1, block_id: 1, import_source_id: 1 };
      insert(d, 'question', { question_id: 1, run_id: 1, ...linked, entry_id: 1, body_id: body('question one'), state: 'answered',
        answer_body_id: body('answer one'), answered_at: T + 7, answered_by: 'owner', content_key: 'q1', created_at: T + 1 });
      insert(d, 'question', { question_id: 2, run_id: 1, body_id: body('question two'), state: 'open', content_key: 'q2', created_at: T + 2 });
      insert(d, 'question', { question_id: 3, run_id: 2, entry_id: 3, body_id: body('question three'), state: 'moot', content_key: 'q3',
        created_at: T + 3 });
      insert(d, 'question', { question_id: 4, run_id: 1, entry_id: 4, body_id: body('question four'), state: 'open', content_key: 'q4',
        created_at: T + 4 });

      insert(d, 'dismissal', { dismissal_id: 1, run_id: 1, ...linked, domain: 'gate', kind: 'later', file_path: 'tools/a.mjs', line_from: 3,
        line_to: 5, gist: 'gist one', reason: 'the plan prescribes it', later_case: 'prescribed', cited_path: 'tools/b.mjs', cited_line: 9,
        question_id: 1, content_key: 'd1', created_at: T + 11 });
      insert(d, 'dismissal', { dismissal_id: 2, run_id: 1, domain: 'gate', kind: 'skipped', place_class: 'every caller of load',
        gist: 'gist two', reason: 'no input reaches it', content_key: 'd2', created_at: T + 12 });
      insert(d, 'dismissal', { dismissal_id: 3, run_id: 1, block_id: 1, domain: 'acceptance', kind: 'escalated', gist: 'gist three',
        retired_at_launch_id: 2, content_key: 'd3', created_at: T + 13 });
      insert(d, 'dismissal', { dismissal_id: 4, run_id: 2, domain: 'gate', kind: 'declined', gist: 'gist four', content_key: 'd4', created_at: T + 14 });

      insert(d, 'decision', { decision_id: 1, run_id: 1, ...linked, kind: 'focused', policy: 'focused', file_path: 'tools/a.mjs', line_from: 3,
        what_body_id: body('what one'), why_body_id: body('why one'), entry_id: 1, dismissal_id: 1, content_key: 'c1', created_at: T + 21 });
      insert(d, 'decision', { decision_id: 2, run_id: 1, kind: 'default', what_body_id: body('what two'), content_key: 'c2', created_at: T + 22 });
      insert(d, 'decision', { decision_id: 3, run_id: 2, kind: 'default', what_body_id: body('what three'), entry_id: 3, content_key: 'c3',
        created_at: T + 23 });
      insert(d, 'decision', { decision_id: 4, run_id: 1, block_id: 1, kind: 'default', what_body_id: body('what four'), retired_at_launch_id: 2,
        content_key: 'c4', created_at: T + 24 });
      insert(d, 'decision', { decision_id: 5, run_id: 1, kind: 'default', what_body_id: body('what five'), entry_id: 4, content_key: 'c5',
        created_at: T + 25 });

      insert(d, 'amendment', { amendment_id: 1, run_id: 1, ...linked, round_case: 'linked', body_id: body('amendment one'),
        clause_body_id: body('clause one'), defect_path: 'tools/c.mjs', defect_line: 4, defect_why_body_id: body('defect why one'),
        built_body_id: body('built one'), folded_revision_id: 1, folded_entry_revision_id: 1, content_key: 'a1', created_at: T + 31 });
      insert(d, 'amendment', { amendment_id: 2, run_id: 1, round_case: 'unresolved', body_id: body('amendment two'), content_key: 'a2',
        created_at: T + 32 });
      insert(d, 'amendment', { amendment_id: 3, run_id: 2, round_case: 'none', body_id: body('amendment three'), content_key: 'a3',
        created_at: T + 33 });
      insert(d, 'amendment', { amendment_id: 5, run_id: 1, block_id: 1, round_case: 'none', body_id: body('amendment five'),
        retired_at_launch_id: 2, content_key: 'a5', created_at: T + 35 });

      bodies.redacted = d.prepare('INSERT INTO document_body(sha256, bytes, text, redacted_at, created_at) VALUES (NULL, 0, ?, ?, ?) RETURNING *')
        .get('', T + 40, T);
      const document = (row) => insert(d, 'document', { run_id: null, launch_id: null, unit_id: null, round_id: null, title: null, format: 'md',
        is_current: 1, replaces_document_id: null, import_source_id: null, ...row });
      document({ document_id: 1, project_id: 1, part: 'plan', kind: 'plan-file', seq: 1, title: 'Plan', body_id: body('shared text'),
        scope_case: 'project', import_source_id: 1, created_at: T + 41 });
      document({ document_id: 2, project_id: 1, run_id: 1, part: 'run', kind: 'decisions', seq: 1, body_id: body('shared text'),
        scope_case: 'run', created_at: T + 42 });
      document({ document_id: 3, project_id: 1, launch_id: 2, part: 'launch', kind: 'journal', seq: 1, format: 'json',
        body_id: bodies.redacted.body_id, scope_case: 'launch', created_at: T + 43 });
      document({ document_id: 6, project_id: 1, launch_id: 1, unit_id: 1, part: 'unit', kind: 'review', seq: 1, body_id: body('review old'),
        is_current: 0, scope_case: 'unit', created_at: T + 44 });
      document({ document_id: 4, project_id: 1, launch_id: 1, unit_id: 1, part: 'unit', kind: 'review', seq: 1, body_id: body('review new'),
        replaces_document_id: 6, scope_case: 'unit', created_at: T + 45, created_by_call_id: 1 });
      document({ document_id: 5, project_id: 2, launch_id: 3, unit_id: 2, round_id: 2, part: 'round', kind: 'risk', seq: 2, title: 'Risk',
        body_id: body('risk text'), scope_case: 'round', created_at: T + 46 });

      // Event 1 holds the lowest id and the latest effective_at, and events 2 and 3 share one effective_at.
      const events = [
        [1, 'block', 1, 'status', 'parked', 'todo', 'operator', T + 60, 1, 1, 'back to todo'],
        [2, 'block', 1, 'status', null, 'todo', 'import', T + 50, null, null, null],
        [3, 'block', 1, 'status', 'todo', 'parked', 'engine', T + 50, null, null, null],
        [4, 'entry', 1, 'status', null, 'open', 'agent', T + 61, null, null, null],
        [5, 'entry', 1, 'decision', null, 'ACTIONABLE', 'agent', T + 62, null, null, null],
        [6, 'plan', 1, 'state', null, 'approved', 'operator', T + 63, null, null, null],
        [7, 'question', 1, 'state', 'open', 'answered', 'owner', T + 64, null, null, null],
        [8, 'dismissal', 3, 'retired_at_launch_id', null, '2', 'engine', T + 65, null, null, null],
        [9, 'decision', 4, 'retired_at_launch_id', null, '2', 'engine', T + 66, null, null, null],
        [10, 'amendment', 5, 'retired_at_launch_id', null, '2', 'engine', T + 67, null, null, null],
        [11, 'question', 3, 'state', 'open', 'moot', 'tool', T + 68, null, null, null],
        [12, 'entry', 4, 'gone_at', null, String(T + 69), 'tool', T + 69, null, null, null],
      ];
      for (const [id, table, subjectId, field, oldValue, newValue, actor, effectiveAt, causeRun, causeCall, note] of events) {
        insert(d, 'status_event', { status_event_id: id, at: T + 100 + id, effective_at: effectiveAt, subject_table: table, subject_id: subjectId,
          field, old_value: oldValue, new_value: newValue, actor, cause_workflow_run_id: causeRun, cause_call_id: causeCall, note });
      }
    });
  } finally {
    db.close();
  }
  return { root, storePath, bodies };
}

const rowsOf = (storePath, view) => raw(storePath, (db) => db.prepare(`SELECT * FROM ${view} ORDER BY ${ORDER[view]}`).all().map((row) => ({ ...row })));

const P_ONE = { project_id: 1, project_key: 'p-one' };
const P_TWO = { project_id: 2, project_key: 'p-two' };
const RUN_A = { run_id: 1, run_key: 'run-a', ...P_ONE };
const RUN_B = { run_id: 2, run_key: 'run-b', ...P_TWO };
const UNIT_A = { unit_id: 1, unit_key: 'u-a', launch_id: 1, launch_n: 2, round_id: 1, round_n: 2 };
const NO_UNIT = { unit_id: null, unit_key: null, launch_id: null, launch_n: null, round_id: null, round_n: null };
const B_ONE = { block_id: 1, block_key: 'b-one', plan_id: 1, plan_name: 'plan-one' };
const NO_BLOCK = { block_id: null, block_key: null, plan_id: null, plan_name: null };
const KEPT = { is_retired: 0, retired_at_launch_id: null, retired_at_launch_n: null };
const RETIRED = { is_retired: 1, retired_at_launch_id: 2, retired_at_launch_n: 3 };

if (admin.loadError || storeDb.loadError) {
  ok(false, `tools/store-admin.mjs and tools/store-db.mjs load (${(admin.loadError ?? storeDb.loadError).message})`);
} else {

const { root, storePath, bodies } = seededRoot();
const rows = Object.fromEntries(Object.keys(VIEWS).map((view) => [view, rowsOf(storePath, view)]));
const byId = (view, idColumn, id) => rows[view].find((row) => row[idColumn] === id);

section('a new store holds the seven record views and passes check, and the seeded store passes check');
{
  const fresh = tempFolder();
  admin.initStore(fresh);
  const views = raw(admin.storePathOf(fresh), (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'view'").all().map((row) => row.name));
  eq(json(Object.keys(VIEWS).filter((view) => !views.includes(view))), '[]',
    'a new store holds api_v1_dismissal, api_v1_decision, api_v1_amendment, api_v1_question, api_v1_document, api_v1_document_text and api_v1_status_event');
  eq(admin.checkStore(fresh).join(' | '), '', 'a new store passes check');
  eq(admin.checkStore(root).join(' | '), '', 'the seeded store passes check');
}

section('each record view has the row count of its table');
for (const [view, table] of Object.entries(VIEWS)) {
  const tableRows = raw(storePath, (db) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n);
  eq(rows[view].length, tableRows, `${view} has as many rows as ${table} (${tableRows})`);
}

section('api_v1_dismissal holds its run, unit, launch, round, block and plan, its own fields, its retirement and its source');
{
  const own = (fields) => ({ domain: 'gate', kind: null, file_path: null, line_from: null, line_to: null, place_class: null, gist: null, reason: null,
    later_case: null, cited_path: null, cited_line: null, question_id: null, ...fields });
  eq(json(rows.api_v1_dismissal), json([
    { dismissal_id: 1, ...RUN_A, ...UNIT_A, ...B_ONE, ...own({ kind: 'later', file_path: 'tools/a.mjs', line_from: 3, line_to: 5, gist: 'gist one',
      reason: 'the plan prescribes it', later_case: 'prescribed', cited_path: 'tools/b.mjs', cited_line: 9, question_id: 1 }), ...KEPT,
    created_at: iso(T + 11), source_path: SOURCE_PATH },
    { dismissal_id: 2, ...RUN_A, ...NO_UNIT, ...NO_BLOCK, ...own({ kind: 'skipped', place_class: 'every caller of load', gist: 'gist two',
      reason: 'no input reaches it' }), ...KEPT, created_at: iso(T + 12), source_path: null },
    { dismissal_id: 3, ...RUN_A, ...NO_UNIT, ...B_ONE, ...own({ domain: 'acceptance', kind: 'escalated', gist: 'gist three' }), ...RETIRED,
      created_at: iso(T + 13), source_path: null },
    { dismissal_id: 4, ...RUN_B, ...NO_UNIT, ...NO_BLOCK, ...own({ kind: 'declined', gist: 'gist four' }), ...KEPT, created_at: iso(T + 14),
      source_path: null },
  ]), 'a linked row holds its unit, launch, round, block and plan, a run-only row null link columns, and a retired row its launch');
}

section('api_v1_decision holds its parents, its own fields, the text of its bodies, its entry and its retirement');
{
  const own = (fields) => ({ kind: 'default', policy: null, file_path: null, line_from: null, what_text: null, why_text: null, entry_id: null,
    entry_key: null, entry_is_retired: null, entry_is_gone: null, dismissal_id: null, ...fields });
  eq(json(rows.api_v1_decision), json([
    { decision_id: 1, ...RUN_A, ...UNIT_A, ...B_ONE, ...own({ kind: 'focused', policy: 'focused', file_path: 'tools/a.mjs', line_from: 3,
      what_text: 'what one', why_text: 'why one', entry_id: 1, entry_key: 'b-one-1', entry_is_retired: 0, entry_is_gone: 0, dismissal_id: 1 }),
    ...KEPT, created_at: iso(T + 21), source_path: SOURCE_PATH },
    { decision_id: 2, ...RUN_A, ...NO_UNIT, ...NO_BLOCK, ...own({ what_text: 'what two' }), ...KEPT, created_at: iso(T + 22), source_path: null },
    { decision_id: 3, ...RUN_B, ...NO_UNIT, ...NO_BLOCK, ...own({ what_text: 'what three', entry_id: 3, entry_key: 'b-two-1', entry_is_retired: 1,
      entry_is_gone: 0 }), ...KEPT, created_at: iso(T + 23), source_path: null },
    { decision_id: 4, ...RUN_A, ...NO_UNIT, ...B_ONE, ...own({ what_text: 'what four' }), ...RETIRED, created_at: iso(T + 24), source_path: null },
    { decision_id: 5, ...RUN_A, ...NO_UNIT, ...NO_BLOCK, ...own({ what_text: 'what five', entry_id: 4, entry_key: 'b-one-2', entry_is_retired: 0,
      entry_is_gone: 1 }), ...KEPT, created_at: iso(T + 25), source_path: null },
  ]), 'a decision with no why body has a null why_text, and each decision holds its entry key, whether that entry is retired or gone, and its retirement');
}

section('api_v1_amendment holds its parents, its round case, the text of its bodies, its folded revisions and its retirement');
{
  const own = (fields) => ({ round_case: 'none', text: null, clause_text: null, defect_path: null, defect_line: null, defect_why_text: null,
    built_text: null, folded_revision_id: null, folded_entry_revision_id: null, ...fields });
  eq(json(rows.api_v1_amendment), json([
    { amendment_id: 1, ...RUN_A, ...UNIT_A, ...B_ONE, ...own({ round_case: 'linked', text: 'amendment one', clause_text: 'clause one',
      defect_path: 'tools/c.mjs', defect_line: 4, defect_why_text: 'defect why one', built_text: 'built one', folded_revision_id: 1,
      folded_entry_revision_id: 1 }), ...KEPT, created_at: iso(T + 31), source_path: SOURCE_PATH },
    { amendment_id: 2, ...RUN_A, ...NO_UNIT, ...NO_BLOCK, ...own({ round_case: 'unresolved', text: 'amendment two' }), ...KEPT,
      created_at: iso(T + 32), source_path: null },
    { amendment_id: 3, ...RUN_B, ...NO_UNIT, ...NO_BLOCK, ...own({ text: 'amendment three' }), ...KEPT, created_at: iso(T + 33), source_path: null },
    { amendment_id: 5, ...RUN_A, ...NO_UNIT, ...B_ONE, ...own({ text: 'amendment five' }), ...RETIRED, created_at: iso(T + 35), source_path: null },
  ]), 'an amendment with only a body has null text columns for its other bodies, and the linked one holds every body\'s text');
}

section('api_v1_question holds its parents, its entry, its state, its text and its answer');
{
  eq(json(rows.api_v1_question), json([
    { question_id: 1, ...RUN_A, ...UNIT_A, ...B_ONE, entry_id: 1, entry_key: 'b-one-1', entry_is_retired: 0, entry_is_gone: 0, state: 'answered',
      text: 'question one', answer_text: 'answer one', answered_at: iso(T + 7), answered_by: 'owner', created_at: iso(T + 1), source_path: SOURCE_PATH },
    { question_id: 2, ...RUN_A, ...NO_UNIT, ...NO_BLOCK, entry_id: null, entry_key: null, entry_is_retired: null, entry_is_gone: null, state: 'open',
      text: 'question two', answer_text: null, answered_at: null, answered_by: null, created_at: iso(T + 2), source_path: null },
    { question_id: 3, ...RUN_B, ...NO_UNIT, ...NO_BLOCK, entry_id: 3, entry_key: 'b-two-1', entry_is_retired: 1, entry_is_gone: 0, state: 'moot',
      text: 'question three', answer_text: null, answered_at: null, answered_by: null, created_at: iso(T + 3), source_path: null },
    { question_id: 4, ...RUN_A, ...NO_UNIT, ...NO_BLOCK, entry_id: 4, entry_key: 'b-one-2', entry_is_retired: 0, entry_is_gone: 1, state: 'open',
      text: 'question four', answer_text: null, answered_at: null, answered_by: null, created_at: iso(T + 4), source_path: null },
  ]), 'an answered question holds its answer text and time, an open one null answer columns, and each its entry and whether it is retired or gone');
}

section('api_v1_document holds one row per document with its scope parents, its body\'s size and hash and no text');
{
  const shared = bodies['shared text'];
  const doc = (fields) => ({ document_id: null, ...P_ONE, run_id: null, run_key: null, launch_id: null, launch_n: null, unit_id: null,
    unit_key: null, round_id: null, round_n: null, scope_case: null, kind: null, part: null, seq: 1, title: null, format: 'md', is_current: 1,
    replaces_document_id: null, call_id: null, call_role: null, body_id: null, bytes: null, sha256: null, is_redacted: 0, created_at: null,
    source_path: null, ...fields });
  const sized = (text) => ({ body_id: bodies[text].body_id, bytes: bodies[text].bytes, sha256: bodies[text].sha256 });
  const unitA = { ...RUN_A, launch_id: 1, launch_n: 2, unit_id: 1, unit_key: 'u-a' };
  eq(json(rows.api_v1_document), json([
    doc({ document_id: 1, scope_case: 'project', kind: 'plan-file', part: 'plan', title: 'Plan', ...sized('shared text'), created_at: iso(T + 41),
      source_path: SOURCE_PATH }),
    doc({ document_id: 2, ...RUN_A, scope_case: 'run', kind: 'decisions', part: 'run', ...sized('shared text'), created_at: iso(T + 42) }),
    doc({ document_id: 3, ...RUN_A, launch_id: 2, launch_n: 3, scope_case: 'launch', kind: 'journal', part: 'launch', format: 'json',
      body_id: bodies.redacted.body_id, bytes: 0, sha256: null, is_redacted: 1, created_at: iso(T + 43) }),
    doc({ document_id: 4, ...unitA, scope_case: 'unit', kind: 'review', part: 'unit', replaces_document_id: 6, call_id: 1, call_role: 'developer',
      ...sized('review new'), created_at: iso(T + 45) }),
    doc({ document_id: 5, ...RUN_B, launch_id: 3, launch_n: 1, unit_id: 2, unit_key: 'u-c', round_id: 2, round_n: 1, scope_case: 'round',
      kind: 'risk', part: 'round', seq: 2, title: 'Risk', ...sized('risk text'), created_at: iso(T + 46) }),
    doc({ document_id: 6, ...unitA, scope_case: 'unit', kind: 'review', part: 'unit', is_current: 0, ...sized('review old'),
      created_at: iso(T + 44) }),
  ]), 'each scope gives its parents, a redacted body reads is_redacted 1 with a null sha256, a replaced document reads is_current 0, and the '
    + 'document that names a call gives its id and role while every other document gives null in both');
  eq(rows.api_v1_document.filter((row) => row.body_id === shared.body_id).length, 2, '...and two documents that share one body have one row each');
  ok(rows.api_v1_document.every((row) => !('text' in row)), '...and no row holds a text column');
}

section('a document with a launch holds the run of that launch');
{
  const launchScoped = byId('api_v1_document', 'document_id', 3);
  eq(`${launchScoped.run_id} ${launchScoped.run_key}`, '1 run-a', 'the launch document of launch 2, whose run_id column is null, holds run-a');
  const roundScoped = byId('api_v1_document', 'document_id', 5);
  eq(`${roundScoped.run_id} ${roundScoped.run_key} ${roundScoped.project_key}`, '2 run-b p-two', '...and the round document of launch 3 holds run-b');
}

section('api_v1_document_text holds one row per document with its document_id and the text of its body');
{
  eq(json(rows.api_v1_document_text), json([
    { document_id: 1, text: 'shared text' }, { document_id: 2, text: 'shared text' }, { document_id: 3, text: '' },
    { document_id: 4, text: 'review new' }, { document_id: 5, text: 'risk text' }, { document_id: 6, text: 'review old' },
  ]), 'each document has one text row, two documents of one body included');
}

section('api_v1_status_event holds the project and key of its subject, its own fields, its cause and its seq and is_newest');
{
  const event = (id, project, table, subjectId, subjectKey, field, oldValue, newValue, actor, effectiveAt, seq, isNewest, cause = {}) => ({
    status_event_id: id, ...project, subject_table: table, subject_id: subjectId, subject_key: subjectKey, field, old_value: oldValue,
    new_value: newValue, actor, at: iso(T + 100 + id), effective_at: iso(effectiveAt), note: null, cause_workflow_run_id: null,
    cause_wf_id: null, cause_call_id: null, ...cause, seq, is_newest: isNewest });
  eq(json(rows.api_v1_status_event), json([
    event(1, P_ONE, 'block', 1, 'b-one', 'status', 'parked', 'todo', 'operator', T + 60, 3, 1,
      { note: 'back to todo', cause_workflow_run_id: 1, cause_wf_id: 'wf_a1', cause_call_id: 1 }),
    event(2, P_ONE, 'block', 1, 'b-one', 'status', null, 'todo', 'import', T + 50, 1, 0),
    event(3, P_ONE, 'block', 1, 'b-one', 'status', 'todo', 'parked', 'engine', T + 50, 2, 0),
    event(4, P_ONE, 'entry', 1, 'b-one-1', 'status', null, 'open', 'agent', T + 61, 1, 1),
    event(5, P_ONE, 'entry', 1, 'b-one-1', 'decision', null, 'ACTIONABLE', 'agent', T + 62, 1, 1),
    event(6, P_ONE, 'plan', 1, 'plan-one', 'state', null, 'approved', 'operator', T + 63, 1, 1),
    event(7, P_ONE, 'question', 1, null, 'state', 'open', 'answered', 'owner', T + 64, 1, 1),
    event(8, P_ONE, 'dismissal', 3, null, 'retired_at_launch_id', null, '2', 'engine', T + 65, 1, 1),
    event(9, P_ONE, 'decision', 4, null, 'retired_at_launch_id', null, '2', 'engine', T + 66, 1, 1),
    event(10, P_ONE, 'amendment', 5, null, 'retired_at_launch_id', null, '2', 'engine', T + 67, 1, 1),
    event(11, P_TWO, 'question', 3, null, 'state', 'open', 'moot', 'tool', T + 68, 1, 1),
    event(12, P_ONE, 'entry', 4, 'b-one-2', 'gone_at', null, String(T + 69), 'tool', T + 69, 1, 1),
  ]), 'each event holds its subject\'s project and key, and the events of one subject and field count from 1');
}

section('the three events of one subject and field hold seq 1, 2 and 3 by effective_at and then id, and only the third is newest');
{
  const blockEvents = rows.api_v1_status_event.filter((row) => row.subject_table === 'block').sort((a, b) => a.seq - b.seq);
  eq(json(blockEvents.map((row) => [row.status_event_id, row.seq])), json([[2, 1], [3, 2], [1, 3]]),
    'events 2 and 3 share an effective_at and take seq 1 and 2 by id, and event 1, the lowest id with the latest effective_at, takes seq 3');
  eq(json(blockEvents.map((row) => row.is_newest)), json([0, 0, 1]), '...and only the third, event 1, has is_newest 1');
  const entryEvents = rows.api_v1_status_event.filter((row) => row.subject_table === 'entry' && row.subject_id === 1);
  eq(json(entryEvents.map((row) => `${row.field} ${row.seq} ${row.is_newest}`)), json(['status 1 1', 'decision 1 1']),
    '...and an entry\'s events of two fields each count in their own field');
}

section('a time renders as ISO-8601 text in UTC with milliseconds, also in the column at');
{
  const event = byId('api_v1_status_event', 'status_event_id', 1);
  eq(event.at, '2026-12-03T07:17:41.275Z', `the at ${T + 101} renders as 2026-12-03T07:17:41.275Z`);
  eq(event.effective_at, '2026-12-03T07:17:41.234Z', `...and the effective_at ${T + 60} as 2026-12-03T07:17:41.234Z`);
  eq(byId('api_v1_question', 'question_id', 2).answered_at, null, '...and a null time stays null');
}

section('the seeded store dumps and loads with equal rows, and the seven record views read the same');
{
  const dump = join(tempFolder(), 'dump');
  admin.dumpStore(root, dump);
  const loadRoot = tempFolder();
  admin.loadStore(loadRoot, dump);
  const loadedPath = admin.storePathOf(loadRoot);
  const tableRows = (path) => raw(path, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
    .map(({ name }) => `${name}: ${json(db.prepare(`SELECT * FROM ${name}`).all().map((row) => json(row)).sort())}`));
  ok(json(tableRows(loadedPath)) === json(tableRows(storePath)), 'the loaded store holds the same rows in every table');
  for (const view of Object.keys(VIEWS)) ok(json(rowsOf(loadedPath, view)) === json(rows[view]), `...and ${view} reads the same rows`);
  eq(admin.checkStore(loadRoot).join(' | '), '', '...and passes check');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
