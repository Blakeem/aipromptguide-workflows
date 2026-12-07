// tools/store-schema.sql: the api_v1_* read views of the plan side, api_v1_plan, api_v1_plan_revision, api_v1_block
// and api_v1_launch_plan. One store holds two projects, and every row the four views give is read back from it in
// full. Every store lives in a mkdtemp folder under os.tmpdir().
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { PLAN_VIEWS as VIEWS } from './store-plan-views.mjs';

// Imported at run time, so a tree without the tools fails one assertion and not the entire file.
const admin = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-admin.mjs')).href).catch((err) => ({ loadError: err }));
const storeDb = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-db.mjs')).href).catch((err) => ({ loadError: err }));

// 2026-12-03T07:17:41.174Z
const T = 1796282261174;
const iso = (ms) => new Date(ms).toISOString();
const json = (value) => JSON.stringify(value);
const tempRoots = [];

const ORDER = { api_v1_plan: 'plan_id', api_v1_plan_revision: 'plan_revision_id', api_v1_block: 'block_id', api_v1_launch_plan: 'launch_id, plan_id' };

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-views-plan-'));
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

const spend = (input, output, cacheRead, write5m, write1h) => ({
  usage_source: 'transcript', input_tokens: input, output_tokens: output, cache_read_tokens: cacheRead,
  cache_write_5m_tokens: write5m, cache_write_1h_tokens: write1h, thinking_tokens: 0, web_search_requests: 0,
  web_fetch_requests: 0, turns: 1, partial_messages: 0,
});
const NO_USAGE = { usage_source: 'none' };

const PLAN_ONE_KINDS = { 1: 'draft', 2: 'approved', 3: 'amended' };
// Rev 3 holds a lower id than rev 2, so a view that takes the newest revision by id and not by rev fails.
const REV_ID = { 1: 1, 2: 3, 3: 2 };
const planOneRevision = (rev) => ({
  plan_revision_id: REV_ID[rev], plan_id: 1, rev, kind: PLAN_ONE_KINDS[rev], title: `Plan one, rev ${rev}`, goal: `goal ${rev}`,
  is_ordered: rev === 3 ? 1 : 0, suite: `suite ${rev}`, sweep: `sweep ${rev}`, source_path: 'plans/one.md',
  source_sha256: `sha${rev}`, loaded_by: 'import', note: rev === 2 ? 'refined' : null, created_at: T + rev * 1000,
});

/**
 * Two projects. plan-one of p-one has three revisions: b-all is in each, b-first only in the first, b-newest only in
 * the newest, and b-none in none. backlog-linked was written by unit u-all-a and its block b-all, and
 * backlog-unresolved has an unresolved writer and no revision, block, entry or launch. Unit u-pair, with an odd
 * spent_tokens of 151, holds b-first and b-backlog of two plans. b-all is a member of u-all-a (1000 tokens) and
 * u-all-b (25 tokens), and u-all-b also holds b-none, so it holds two blocks of plan-one. u-none, whose execution has
 * no transcript, holds b-newest alone. Launch 1 reads plan-one and
 * backlog-linked, and launches 1 and 2 both read plan-one. Of the open entries of b-all, one is retired and one is
 * gone, with its gone_at event. p-two holds plan-two.
 */
function seededRoot() {
  const root = tempFolder();
  const storePath = admin.initStore(root);
  const db = storeDb.openStore(storePath);
  try {
    storeDb.withWrite(db, (d) => {
      const body = (text) => storeDb.storeBody(d, text).body_id;
      insert(d, 'project', { project_id: 1, key: 'p-one', name: 'One', settings_json: '{}', created_at: T });
      insert(d, 'project', { project_id: 2, key: 'p-two', name: 'Two', settings_json: '{}', created_at: T });
      insert(d, 'run', { run_id: 1, project_id: 1, key: 'run-a', run_id_arg: 'run-a', created_at: T });
      insert(d, 'run', { run_id: 2, project_id: 2, key: 'run-b', run_id_arg: 'run-b', created_at: T });
      for (const [launchId, runId, n] of [[1, 1, 1], [2, 1, 2], [3, 2, 1]]) {
        insert(d, 'launch', { launch_id: launchId, run_id: runId, n, reserve_case: 'imported', created_at: T });
        insert(d, 'workflow_run', { workflow_run_id: launchId, launch_id: launchId, wf_id: `wf_${launchId}`, was_resumed: 0, created_at: T });
      }
      insert(d, 'plan', { plan_id: 1, project_id: 1, name: 'plan-one', kind: 'authored', state: 'approved', working_path: 'plans/one.md',
        writer_case: 'none', created_at: T });
      insert(d, 'plan', { plan_id: 3, project_id: 1, name: 'backlog-unresolved', kind: 'backlog', state: 'draft', writer_case: 'unresolved',
        created_at: T + 300 });
      insert(d, 'plan', { plan_id: 4, project_id: 2, name: 'plan-two', kind: 'authored', state: 'approved', writer_case: 'none', created_at: T + 400 });
      for (const rev of [1, 2, 3]) insert(d, 'plan_revision', planOneRevision(rev));
      insert(d, 'plan_revision', { plan_revision_id: 5, plan_id: 4, rev: 1, kind: 'approved', title: 'Plan two', goal: 'goal two', is_ordered: 0,
        suite: 'suite two', sweep: 'sweep two', loaded_by: 'operator', created_at: T + 5000 });
      const blocks = [[1, 1, 'b-all', 'done'], [2, 1, 'b-first', 'todo'], [3, 1, 'b-newest', 'parked'], [6, 1, 'b-none', 'todo'],
        [5, 4, 'b-two', 'todo']];
      for (const [blockId, planId, key, status] of blocks) {
        insert(d, 'block', { block_id: blockId, plan_id: planId, key, status, created_at: T + blockId });
      }
      const blockRevision = (blockId, planRevisionId, position, title, extra = {}) => insert(d, 'block_revision', {
        block_id: blockId, plan_revision_id: planRevisionId, position, title, mode: 'feature', gate: 'green',
        body_id: body(`body of block ${blockId} in revision ${planRevisionId}`), ...extra,
      });
      blockRevision(1, 1, 1, 'All, rev 1', { mode: 'fix' });
      blockRevision(1, REV_ID[2], 1, 'All, rev 2', { mode: 'fix' });
      blockRevision(1, REV_ID[3], 2, 'All, rev 3', { gate: 'red-baseline', model: 'opus', effort: 'high', test_selector: 'store-views',
        depends_on: 'b-newest' });
      blockRevision(2, 1, 2, 'First', { mode: 'section', gate: 'build-only' });
      blockRevision(3, REV_ID[3], 1, 'Newest', { model: 'sonnet' });
      blockRevision(5, 5, 1, 'Two');
      const units = [[1, 1, 'u-pair'], [2, 1, 'u-all-a'], [3, 2, 'u-none'], [4, 2, 'u-all-b']];
      for (const [unitId, launchId, key] of units) {
        insert(d, 'unit', { unit_id: unitId, launch_id: launchId, key, kind: 'block', created_at: T });
        insert(d, 'agent_call', { agent_call_id: unitId, launch_id: launchId, unit_id: unitId, role: 'develop', part: key, scope_case: 'unit', created_at: T });
      }
      for (const [unitId, blockId] of [[2, 1], [3, 3], [4, 1], [4, 6], [1, 2]]) insert(d, 'unit_block', { unit_id: unitId, block_id: blockId });
      insert(d, 'plan', { plan_id: 2, project_id: 1, name: 'backlog-linked', kind: 'backlog', state: 'approved', writer_unit_id: 2,
        writer_block_id: 1, writer_case: 'linked', created_at: T + 200 });
      insert(d, 'plan_revision', { plan_revision_id: 4, plan_id: 2, rev: 1, kind: 'launch-snapshot', goal: 'backlog goal', is_ordered: 0,
        suite: '', sweep: '', loaded_by: 'engine', created_at: T + 4000 });
      insert(d, 'block', { block_id: 4, plan_id: 2, key: 'b-backlog', status: 'todo', created_at: T + 4 });
      blockRevision(4, 4, 1, 'Backlog');
      insert(d, 'unit_block', { unit_id: 1, block_id: 4 });
      const execution = (id, unitId, launchId, usage) => insert(d, 'agent_execution', {
        agent_execution_id: id, agent_call_id: unitId, workflow_run_id: launchId, runtime_agent_id: `a${id}`, label: `label ${id}`,
        state: 'done', is_cached: 0, ...usage, created_at: T,
      });
      execution(1, 1, 1, spend(10, 20, 30, 40, 51));
      execution(2, 2, 1, spend(100, 200, 300, 200, 200));
      execution(3, 3, 2, NO_USAGE);
      execution(4, 4, 2, spend(5, 5, 5, 5, 5));
      const entries = [[1, 1, 1, 'b-all-1', 'open', null, null], [2, 1, 1, 'b-all-2', 'needs-attention', null, null],
        [3, 1, 3, 'b-newest-1', 'fixed', null, null], [4, 1, 1, 'b-all-3', 'open', 2, null], [5, 2, 4, 'b-backlog-1', 'open', null, null],
        [6, 1, 1, 'b-all-4', 'open', null, T + 9]];
      for (const [entryId, planId, blockId, key, status, retiredAt, goneAt] of entries) {
        insert(d, 'entry', { entry_id: entryId, project_id: 1, plan_id: planId, block_id: blockId, key, status, decision: 'ACTIONABLE',
          source: 'run', writer_case: 'none', held_case: 'none', closed_by_case: 'none', is_placeholder: 0,
          retired_at_launch_id: retiredAt, gone_at: goneAt, created_at: T });
      }
      insert(d, 'status_event', { status_event_id: 1, at: T + 9, effective_at: T + 9, subject_table: 'entry', subject_id: 6, field: 'gone_at',
        old_value: null, new_value: String(T + 9), actor: 'tool' });
      for (const entryId of [1, 2]) {
        insert(d, 'entry_revision', { entry_revision_id: entryId, entry_id: entryId, n: 1, title: `entry ${entryId}`,
          what_body_id: body(`what of entry ${entryId}`), actor: 'agent', created_at: T });
      }
      for (const [planRevisionId, entryRevisionId, position] of [[REV_ID[2], 1, 1], [REV_ID[3], 1, 1], [REV_ID[3], 2, 2]]) {
        insert(d, 'revision_entry', { plan_revision_id: planRevisionId, entry_revision_id: entryRevisionId, block_id: 1, position });
      }
      for (const [launchId, planId, read, written] of [[1, 1, 1, REV_ID[2]], [1, 2, 4, null], [2, 1, REV_ID[2], REV_ID[3]], [3, 4, 5, null]]) {
        insert(d, 'launch_plan', { launch_id: launchId, plan_id: planId, read_revision_id: read, written_revision_id: written });
      }
    });
  } finally {
    db.close();
  }
  return { root, storePath };
}

const rowsOf = (storePath, view) => raw(storePath, (db) => db.prepare(`SELECT * FROM ${view} ORDER BY ${ORDER[view]}`).all().map((row) => ({ ...row })));

const P_ONE = { project_id: 1, project_key: 'p-one' };
const P_TWO = { project_id: 2, project_key: 'p-two' };
const NO_WRITER = { writer_unit_id: null, writer_unit_key: null, writer_launch_id: null, writer_launch_n: null, writer_run_id: null,
  writer_run_key: null, writer_block_id: null, writer_block_key: null };
const NO_REVISION = { revision_count: 0, newest_revision_id: null, newest_rev: null };
const NO_BLOCK_REVISION = { position: null, title: null, mode: null, gate: null, model: null, effort: null, test_selector: null, depends_on: null };
const revisionFields = (revision) => {
  const { title, goal, is_ordered: isOrdered, suite, sweep } = revision;
  return { title, goal, is_ordered: isOrdered, suite, sweep };
};

if (admin.loadError || storeDb.loadError) {
  ok(false, `tools/store-admin.mjs and tools/store-db.mjs load (${(admin.loadError ?? storeDb.loadError).message})`);
} else {

const { root, storePath } = seededRoot();
const rows = Object.fromEntries(Object.keys(VIEWS).map((view) => [view, rowsOf(storePath, view)]));
const byId = (view, idColumn, id) => rows[view].find((row) => row[idColumn] === id);

section('a new store holds the four plan views and passes check, and the seeded store passes check');
{
  const fresh = tempFolder();
  admin.initStore(fresh);
  const views = raw(admin.storePathOf(fresh), (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'view'").all().map((row) => row.name));
  eq(json(Object.keys(VIEWS).filter((view) => !views.includes(view))), '[]', 'a new store holds api_v1_plan, api_v1_plan_revision, api_v1_block and api_v1_launch_plan');
  eq(admin.checkStore(fresh).join(' | '), '', 'a new store passes check');
  eq(admin.checkStore(root).join(' | '), '', 'the seeded store passes check');
}

section('each plan view returns one row per thing it names, also when that thing has several children');
for (const [view, table] of Object.entries(VIEWS)) {
  const tableRows = raw(storePath, (db) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n);
  eq(rows[view].length, tableRows, `${view} has as many rows as ${table} (${tableRows})`);
}

section('api_v1_plan holds its project, its writer, its newest revision and the counts of its children');
{
  eq(json(byId('api_v1_plan', 'plan_id', 1)), json({ plan_id: 1, plan_name: 'plan-one', ...P_ONE, kind: 'authored', state: 'approved',
    working_path: 'plans/one.md', created_at: iso(T), writer_case: 'none', ...NO_WRITER, revision_count: 3, newest_revision_id: REV_ID[3],
    newest_rev: 3, ...revisionFields(planOneRevision(3)), block_count: 4, done_block_count: 1, entry_count: 3, open_entry_count: 2,
    launch_count: 2, unit_count: 4, spent_tokens_even_split: 1100.5 }),
  'a plan with three revisions holds the fields of the newest, counts its four blocks, its entries that are neither retired nor gone, its two launches and its four units');
  eq(byId('api_v1_plan', 'plan_id', 1).newest_revision_id, REV_ID[3], 'the newest revision of a plan is its highest rev, not its highest plan_revision_id');
  eq(json(byId('api_v1_plan', 'plan_id', 2)), json({ plan_id: 2, plan_name: 'backlog-linked', ...P_ONE, kind: 'backlog', state: 'approved',
    working_path: null, created_at: iso(T + 200), writer_case: 'linked', writer_unit_id: 2, writer_unit_key: 'u-all-a', writer_launch_id: 1,
    writer_launch_n: 1, writer_run_id: 1, writer_run_key: 'run-a', writer_block_id: 1, writer_block_key: 'b-all', revision_count: 1,
    newest_revision_id: 4, newest_rev: 1, title: null, goal: 'backlog goal', is_ordered: 0, suite: '', sweep: '', block_count: 1,
    done_block_count: 0, entry_count: 1, open_entry_count: 1, launch_count: 1, unit_count: 1, spent_tokens_even_split: 75.5 }),
  'a backlog plan with a linked writer holds the writer unit, its launch, its run and the writer block');
  eq(json(byId('api_v1_plan', 'plan_id', 3)), json({ plan_id: 3, plan_name: 'backlog-unresolved', ...P_ONE, kind: 'backlog', state: 'draft',
    working_path: null, created_at: iso(T + 300), writer_case: 'unresolved', ...NO_WRITER, ...NO_REVISION, title: null, goal: null,
    is_ordered: null, suite: null, sweep: null, block_count: 0, done_block_count: 0, entry_count: 0, open_entry_count: 0, launch_count: 0,
    unit_count: 0, spent_tokens_even_split: null }),
  'a plan with an unresolved writer and no revision, block or launch has one row with null writer and revision columns and counts of 0');
  eq(json(byId('api_v1_plan', 'plan_id', 4)), json({ plan_id: 4, plan_name: 'plan-two', ...P_TWO, kind: 'authored', state: 'approved',
    working_path: null, created_at: iso(T + 400), writer_case: 'none', ...NO_WRITER, revision_count: 1, newest_revision_id: 5, newest_rev: 1,
    title: 'Plan two', goal: 'goal two', is_ordered: 0, suite: 'suite two', sweep: 'sweep two', block_count: 1, done_block_count: 0,
    entry_count: 0, open_entry_count: 0, launch_count: 1, unit_count: 0, spent_tokens_even_split: null }),
  'a plan of the second project holds its project, and a plan whose blocks no unit holds has a unit count of 0 and a null split');
}

section('api_v1_plan_revision holds its plan, its own fields and the counts of its blocks, entries and launches');
{
  const planOne = { plan_id: 1, plan_name: 'plan-one', plan_kind: 'authored', ...P_ONE };
  const revisionRow = (rev, counts) => {
    const { plan_revision_id: id, kind, title, goal, is_ordered: isOrdered, suite, sweep, source_path: sourcePath, source_sha256: sha,
      loaded_by: loadedBy, note, created_at: createdAt } = planOneRevision(rev);
    return { plan_revision_id: id, rev, kind, ...planOne, title, goal, is_ordered: isOrdered, suite, sweep, source_path: sourcePath,
      source_sha256: sha, loaded_by: loadedBy, note, created_at: iso(createdAt), ...counts };
  };
  eq(json(rows.api_v1_plan_revision.filter((row) => row.plan_id === 1).sort((a, b) => a.rev - b.rev)), json([
    revisionRow(1, { block_count: 2, entry_count: 0, read_launch_count: 1, written_launch_count: 0 }),
    revisionRow(2, { block_count: 1, entry_count: 1, read_launch_count: 1, written_launch_count: 1 }),
    revisionRow(3, { block_count: 2, entry_count: 2, read_launch_count: 0, written_launch_count: 1 }),
  ]), 'each revision of a plan has one row with its block_revision, revision_entry, read and written launch_plan counts');
  eq(json(byId('api_v1_plan_revision', 'plan_revision_id', 4)), json({ plan_revision_id: 4, rev: 1, kind: 'launch-snapshot', plan_id: 2,
    plan_name: 'backlog-linked', plan_kind: 'backlog', ...P_ONE, title: null, goal: 'backlog goal', is_ordered: 0, suite: '', sweep: '',
    source_path: null, source_sha256: null, loaded_by: 'engine', note: null, created_at: iso(T + 4000), block_count: 1, entry_count: 0,
    read_launch_count: 1, written_launch_count: 0 }), 'a revision of a backlog plan holds the plan kind backlog and null source columns');
}

section('api_v1_block holds its plan, its newest revision\'s fields, is_in_newest_revision and the counts of its children');
{
  const planOne = { plan_id: 1, plan_name: 'plan-one', plan_kind: 'authored', ...P_ONE };
  eq(json(byId('api_v1_block', 'block_id', 1)), json({ block_id: 1, block_key: 'b-all', ...planOne, status: 'done', created_at: iso(T + 1),
    revision_count: 3, newest_revision_id: REV_ID[3], newest_rev: 3, position: 2, title: 'All, rev 3', mode: 'feature', gate: 'red-baseline',
    model: 'opus', effort: 'high', test_selector: 'store-views', depends_on: 'b-newest', is_in_newest_revision: 1, entry_count: 2,
    open_entry_count: 2, unit_count: 2, spent_tokens_even_split: 1012.5 }),
  'a block in every revision holds the fields of the newest, reads is_in_newest_revision 1, skips its retired and its gone entry and sums both units');
  eq(json(byId('api_v1_block', 'block_id', 2)), json({ block_id: 2, block_key: 'b-first', ...planOne, status: 'todo', created_at: iso(T + 2),
    revision_count: 1, newest_revision_id: 1, newest_rev: 1, position: 2, title: 'First', mode: 'section', gate: 'build-only', model: null,
    effort: null, test_selector: null, depends_on: null, is_in_newest_revision: 0, entry_count: 0, open_entry_count: 0, unit_count: 1,
    spent_tokens_even_split: 75.5 }), 'a block only the first revision holds takes that revision and reads is_in_newest_revision 0');
  eq(json(byId('api_v1_block', 'block_id', 3)), json({ block_id: 3, block_key: 'b-newest', ...planOne, status: 'parked', created_at: iso(T + 3),
    revision_count: 1, newest_revision_id: REV_ID[3], newest_rev: 3, position: 1, title: 'Newest', mode: 'feature', gate: 'green', model: 'sonnet',
    effort: null, test_selector: null, depends_on: null, is_in_newest_revision: 1, entry_count: 1, open_entry_count: 0, unit_count: 1,
    spent_tokens_even_split: null }), 'a block only the newest revision holds reads is_in_newest_revision 1, and its only unit without a transcript gives a null split');
  eq(json(byId('api_v1_block', 'block_id', 6)), json({ block_id: 6, block_key: 'b-none', ...planOne, status: 'todo', created_at: iso(T + 6),
    ...NO_REVISION, ...NO_BLOCK_REVISION, is_in_newest_revision: null, entry_count: 0, open_entry_count: 0, unit_count: 1,
    spent_tokens_even_split: 12.5 }), 'a block no revision holds has null revision columns, a null is_in_newest_revision and entry counts of 0');
  eq(json(byId('api_v1_block', 'block_id', 4)), json({ block_id: 4, block_key: 'b-backlog', plan_id: 2, plan_name: 'backlog-linked',
    plan_kind: 'backlog', ...P_ONE, status: 'todo', created_at: iso(T + 4), revision_count: 1, newest_revision_id: 4, newest_rev: 1,
    position: 1, title: 'Backlog', mode: 'feature', gate: 'green', model: null, effort: null, test_selector: null, depends_on: null,
    is_in_newest_revision: 1, entry_count: 1, open_entry_count: 1, unit_count: 1, spent_tokens_even_split: 75.5 }),
  'a block of a backlog plan holds the plan kind backlog');
  eq(byId('api_v1_block', 'block_id', 5).project_key, 'p-two', 'a block of the second project holds its project');
}

section('spent_tokens_even_split divides each unit\'s spent_tokens as a real number among its member blocks');
{
  const pair = rows.api_v1_block.filter((row) => row.block_id === 2 || row.block_id === 4).map((row) => row.spent_tokens_even_split);
  eq(json(pair), json([75.5, 75.5]), 'each of the two member blocks of a unit with 151 spent tokens holds half of it, 75.5');
  eq(pair[0] + pair[1], 151, 'the split of the two member blocks adds up to their unit\'s spent_tokens');
  eq(byId('api_v1_block', 'block_id', 1).spent_tokens_even_split, 1000 + 25 / 2, 'a block of two units holds the sum of both shares');
  const unitBlocksOfPlanOne = raw(storePath, (db) => db.prepare('SELECT count(*) AS n FROM unit_block ub JOIN block b ON b.block_id = ub.block_id WHERE b.plan_id = 1').get().n);
  eq(`${unitBlocksOfPlanOne} ${byId('api_v1_plan', 'plan_id', 1).unit_count}`, '5 4', 'a unit that holds two blocks of one plan counts once in that plan\'s unit_count');
  // b-all's other share is u-all-a's 1000 tokens.
  const allShare = byId('api_v1_block', 'block_id', 1).spent_tokens_even_split - 1000;
  const noneShare = byId('api_v1_block', 'block_id', 6).spent_tokens_even_split;
  eq(allShare + noneShare, 25, '...and its shares of that plan\'s two blocks add up to its spent_tokens of 25');
  eq(byId('api_v1_block', 'block_id', 3).spent_tokens_even_split, null, 'a block whose only unit has no transcript has a null split');
  const planSplits = rows.api_v1_plan.map((plan) => {
    const shares = rows.api_v1_block.filter((block) => block.plan_id === plan.plan_id && block.spent_tokens_even_split !== null);
    const expected = shares.length === 0 ? null : shares.reduce((total, block) => total + block.spent_tokens_even_split, 0);
    return plan.spent_tokens_even_split === expected;
  });
  ok(planSplits.every(Boolean), 'a plan\'s split is the sum over its blocks, null when no block holds one');
}

section('api_v1_launch_plan holds the launch with its run and project, the plan and the revisions it read and wrote');
{
  const launchOne = { launch_id: 1, launch_n: 1, run_id: 1, run_key: 'run-a', ...P_ONE };
  eq(json(rows.api_v1_launch_plan), json([
    { ...launchOne, plan_id: 1, plan_name: 'plan-one', plan_kind: 'authored', read_revision_id: 1, read_rev: 1, written_revision_id: REV_ID[2], written_rev: 2 },
    { ...launchOne, plan_id: 2, plan_name: 'backlog-linked', plan_kind: 'backlog', read_revision_id: 4, read_rev: 1, written_revision_id: null,
      written_rev: null },
    { launch_id: 2, launch_n: 2, run_id: 1, run_key: 'run-a', ...P_ONE, plan_id: 1, plan_name: 'plan-one', plan_kind: 'authored',
      read_revision_id: REV_ID[2], read_rev: 2, written_revision_id: REV_ID[3], written_rev: 3 },
    { launch_id: 3, launch_n: 1, run_id: 2, run_key: 'run-b', ...P_TWO, plan_id: 4, plan_name: 'plan-two', plan_kind: 'authored',
      read_revision_id: 5, read_rev: 1, written_revision_id: null, written_rev: null },
  ]), 'a launch that reads two plans has two rows, a plan two launches read has two rows, and a launch that wrote nothing has null written columns');
}

section('the seeded store dumps and loads with equal rows, and the four plan views read the same');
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
