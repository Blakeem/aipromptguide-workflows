// tools/store-schema.sql: the api_v1_* read views of runs, launches, workflow runs, units, rounds, agent executions
// and unit member blocks. One store holds two projects, and every row count, key, time, count and sum the views give
// is read back from it. Every store lives in a mkdtemp folder under os.tmpdir().
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { PLAN_VIEWS } from './store-plan-views.mjs';
import { ENTRY_VIEWS } from './store-entry-views.mjs';
import { RECORD_VIEWS } from './store-record-views.mjs';
import { RESULT_VIEW } from './store-result-views.mjs';
import { ROUND_REPORT_VIEW } from './store-round-report-views.mjs';

// Imported at run time, so a tree without the tools fails one assertion and not the entire file.
const admin = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-admin.mjs')).href).catch((err) => ({ loadError: err }));
const storeDb = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-db.mjs')).href).catch((err) => ({ loadError: err }));

// 2026-12-03T07:17:41.174Z
const T = 1796282261174;
const iso = (ms) => new Date(ms).toISOString();
const json = (value) => JSON.stringify(value);
const tempRoots = [];

const VIEWS = {
  api_v1_run: 'run', api_v1_launch: 'launch', api_v1_workflow_run: 'workflow_run', api_v1_unit: 'unit',
  api_v1_round: 'round', api_v1_agent_execution: 'agent_execution', api_v1_unit_block: 'unit_block',
};
const SPENT = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_5m_tokens', 'cache_write_1h_tokens'];
const SUMMED = [...SPENT, 'spent_tokens'];

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-views-'));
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

/**
 * Two projects. run-a has launch 1 with two workflow runs and launch 2 with an ended one and one that has not ended.
 * Unit u-one of launch 1 has two member blocks and three rounds, the last with no execution, and its round 2 holds a
 * cached execution with neither time. Unit u-two of launch 2 has one round, whose executions have no usage and one of
 * which has not ended. run-b has one launch at launch scope with a workflow run that has neither time, and run-c has a
 * launch with no workflow run.
 */
function seededRoot() {
  const root = tempFolder();
  const storePath = admin.initStore(root);
  const db = storeDb.openStore(storePath);
  try {
    storeDb.withWrite(db, (d) => {
      insert(d, 'project', { project_id: 1, key: 'p-one', name: 'One', settings_json: '{}', created_at: T });
      insert(d, 'project', { project_id: 2, key: 'p-two', name: 'Two', settings_json: '{}', created_at: T });
      insert(d, 'run', { run_id: 1, project_id: 1, key: 'run-a', run_id_arg: 'run-a', created_at: T });
      insert(d, 'run', { run_id: 2, project_id: 2, key: 'run-b', run_id_arg: 'run-b', created_at: T });
      insert(d, 'run', { run_id: 3, project_id: 2, key: 'run-c', run_id_arg: 'run-c', created_at: T });
      insert(d, 'launch', { launch_id: 1, run_id: 1, n: 1, engine: 'develop', kind: 'develop', reserve_case: 'imported', created_at: T });
      insert(d, 'launch', { launch_id: 2, run_id: 1, n: 2, reserve_case: 'reserved', key_secret: 'secret', reserved_at: T, created_at: T });
      for (const [launchId, runId, n] of [[3, 2, 1], [4, 3, 1]]) {
        insert(d, 'launch', { launch_id: launchId, run_id: runId, n, reserve_case: 'imported', created_at: T });
      }
      insert(d, 'workflow_run', { workflow_run_id: 1, launch_id: 1, wf_id: 'wf_a1', engine: 'develop', target_repo: 'E:/repo',
        was_resumed: 0, status: 'completed', outcome: 'landed', halt_reason: null, started_at: T, ended_at: T + 5500, created_at: T });
      insert(d, 'workflow_run', { workflow_run_id: 2, launch_id: 1, wf_id: 'wf_a2', engine: 'develop', target_repo: 'E:/repo',
        was_resumed: 1, status: 'failed', outcome: 'halted', halt_kind: 'gate', halt_reason: 'gate red', ingest_fault: 'journal line 3: no type',
        started_at: T + 5800, ended_at: T + 13000, created_at: T });
      insert(d, 'workflow_run', { workflow_run_id: 3, launch_id: 2, wf_id: 'wf_a3', was_resumed: 0, started_at: T + 19000, created_at: T });
      insert(d, 'workflow_run', { workflow_run_id: 4, launch_id: 3, wf_id: 'wf_b1', was_resumed: 0, started_at: T + 30000,
        ended_at: T + 31000, created_at: T });
      insert(d, 'workflow_run', { workflow_run_id: 5, launch_id: 2, wf_id: 'wf_a4', was_resumed: 0, started_at: T + 15000,
        ended_at: T + 16000, created_at: T });
      insert(d, 'workflow_run', { workflow_run_id: 6, launch_id: 3, wf_id: 'wf_b2', was_resumed: 0, created_at: T });
      insert(d, 'plan', { plan_id: 1, project_id: 1, name: 'plan-one', kind: 'authored', state: 'approved', writer_case: 'none', created_at: T });
      for (const [blockId, key] of [[1, 'b-one'], [2, 'b-two'], [3, 'b-three']]) {
        insert(d, 'block', { block_id: blockId, plan_id: 1, key, status: 'todo', created_at: T });
      }
      insert(d, 'unit', { unit_id: 1, launch_id: 1, key: 'u-one', kind: 'block', outcome: 'landed', created_at: T });
      insert(d, 'unit', { unit_id: 2, launch_id: 2, key: 'u-two', kind: 'block', outcome: 'parked', halt_kind: 'agent-dead', created_at: T });
      for (const [unitId, blockId] of [[1, 1], [1, 2], [2, 3]]) insert(d, 'unit_block', { unit_id: unitId, block_id: blockId });
      for (const n of [1, 2, 3]) insert(d, 'round', { round_id: n, unit_id: 1, n, is_closing: n === 3 ? 1 : 0, created_at: T });
      insert(d, 'round', { round_id: 4, unit_id: 2, n: 1, is_closing: 0, created_at: T });
      const calls = [
        [1, 1, null, null, 'main', 'setup', 'launch'], [2, 1, 1, null, 'park', 'u-one', 'unit'],
        [3, 1, 1, 1, 'develop', 'u-one', 'round'], [4, 1, 1, 2, 'develop', 'u-one', 'round'],
        [5, 2, 2, 4, 'develop', 'u-two', 'round'], [6, 3, null, null, 'main', 'setup', 'launch'],
      ];
      for (const [id, launchId, unitId, roundId, role, part, scope] of calls) {
        insert(d, 'agent_call', { agent_call_id: id, launch_id: launchId, unit_id: unitId, round_id: roundId, role, part, scope_case: scope, created_at: T });
      }
      const execution = (id, callId, workflowRunId, startedAt, endedAt, usage, extra = {}) => insert(d, 'agent_execution', {
        agent_execution_id: id, agent_call_id: callId, workflow_run_id: workflowRunId, runtime_agent_id: `a${id}`,
        label: `label ${id}`, state: 'done', is_cached: 0, started_at: startedAt, ended_at: endedAt, ...usage, ...extra, created_at: T,
      });
      execution(1, 1, 1, T, T + 1000, { ...spend(10, 20, 30, 40, 50), thinking_tokens: 5, web_search_requests: 1,
        web_fetch_requests: 2, turns: 3, partial_messages: 1 }, { progress_index: 0, phase: 'setup', model_requested: 'opus',
        model_resolved: 'claude-opus-x', effort: 'high', speed: 'standard', service_tier: 'priority', queued_at: T - 500,
        tool_calls: 4, context_tokens: 600 });
      execution(2, 2, 1, T + 2000, T + 5000, spend(1, 2, 3, 4, 5));
      execution(3, 3, 2, T + 6000, T + 9000, spend(100, 200, 300, 400, 500));
      execution(4, 4, 2, T + 10000, T + 12000, NO_USAGE, { state: 'error', tool_calls: 3, context_tokens: 500 });
      execution(5, 3, 2, T + 6500, T + 7000, spend(1000, 2000, 3000, 4000, 5000), { is_cached: 1 });
      execution(6, 5, 3, T + 20000, null, NO_USAGE, { state: 'start' });
      execution(7, 6, 4, T + 30000, T + 31000, spend(7, 7, 7, 7, 7));
      execution(8, 5, 3, T + 19500, T + 19800, NO_USAGE);
      execution(9, 4, 2, null, null, NO_USAGE, { is_cached: 1 });
    });
  } finally {
    db.close();
  }
  return { root, storePath };
}

const rowsOf = (storePath, view) => raw(storePath, (db) => db.prepare(`SELECT * FROM ${view} ORDER BY 1`).all().map((row) => ({ ...row })));

/** The sum of `column` over `rows`, null when no row holds a value, as SQL's sum gives it. */
function sumOf(rows, column) {
  const values = rows.map((row) => row[column]).filter((value) => value !== null);
  return values.length === 0 ? null : values.reduce((total, value) => total + value, 0);
}

const totals = (counts, sums, times) => ({ ...times, ...counts, ...Object.fromEntries(SUMMED.map((column, i) => [column, sums[i]])) });
const TIMES_NONE = { started_at: null, ended_at: null, duration_ms: null };
const span = (from, to) => ({ started_at: iso(T + from), ended_at: to === null ? null : iso(T + to), duration_ms: to === null ? null : to - from });
const NO_SUMS = [null, null, null, null, null, null];

if (admin.loadError || storeDb.loadError) {
  ok(false, `tools/store-admin.mjs and tools/store-db.mjs load (${(admin.loadError ?? storeDb.loadError).message})`);
} else {

const { root, storePath } = seededRoot();
const rows = Object.fromEntries(Object.keys(VIEWS).map((view) => [view, rowsOf(storePath, view)]));
const byId = (view, idColumn, id) => rows[view].find((row) => row[idColumn] === id);
const executions = rows.api_v1_agent_execution;

section('a new store holds the twenty-five read views and passes check, and a seeded one passes check');
{
  const fresh = tempFolder();
  admin.initStore(fresh);
  const views = raw(admin.storePathOf(fresh), (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'view' ORDER BY name").all().map((row) => row.name));
  eq(views.join(','), [...Object.keys(VIEWS), ...Object.keys(PLAN_VIEWS), ...Object.keys(ENTRY_VIEWS), ...Object.keys(RECORD_VIEWS),
    RESULT_VIEW, ROUND_REPORT_VIEW].sort().join(','), 'a new store holds exactly the twenty-five api_v1 views');
  eq(admin.checkStore(fresh).join(' | '), '', 'a new store passes check');
  eq(admin.checkStore(root).join(' | '), '', 'the seeded store passes check');
}

section('each view returns one row per thing it names, also when that thing has several children');
for (const [view, table] of Object.entries(VIEWS)) {
  const tableRows = raw(storePath, (db) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n);
  eq(rows[view].length, tableRows, `${view} has as many rows as ${table} (${tableRows})`);
}

section('a time renders as ISO-8601 text in UTC with milliseconds, and a span is null when either end is null');
{
  eq(byId('api_v1_run', 'run_id', 1).started_at, '2026-12-03T07:17:41.174Z', `the start ${T} renders as 2026-12-03T07:17:41.174Z`);
  eq(byId('api_v1_workflow_run', 'workflow_run_id', 3).ended_at, null, 'a workflow run with no end has a null ended_at');
  eq(byId('api_v1_workflow_run', 'workflow_run_id', 3).duration_ms, null, '...and a null duration_ms');
}

section('api_v1_agent_execution holds its parents\' keys, its call, its own fields, every spend column and spent_tokens');
{
  eq(json(byId('api_v1_agent_execution', 'agent_execution_id', 1)), json({
    agent_execution_id: 1, runtime_agent_id: 'a1', progress_index: 0, workflow_run_id: 1, wf_id: 'wf_a1', launch_id: 1,
    launch_n: 1, run_id: 1, run_key: 'run-a', project_id: 1, project_key: 'p-one', unit_id: null, unit_key: null,
    round_id: null, round_n: null, agent_call_id: 1, role: 'main', part: 'setup', scope_case: 'launch', label: 'label 1',
    phase: 'setup', model_requested: 'opus', model_resolved: 'claude-opus-x', effort: 'high', speed: 'standard',
    service_tier: 'priority', state: 'done', is_cached: 0, usage_source: 'transcript', queued_at: iso(T - 500),
    started_at: iso(T), ended_at: iso(T + 1000), duration_ms: 1000, tool_calls: 4, context_tokens: 600, turns: 3,
    partial_messages: 1, input_tokens: 10, output_tokens: 20, cache_read_tokens: 30, cache_write_5m_tokens: 40,
    cache_write_1h_tokens: 50, thinking_tokens: 5, web_search_requests: 1, web_fetch_requests: 2, spent_tokens: 150,
  }), 'an execution at launch scope holds every column, with a null unit and round');
  const roundScoped = byId('api_v1_agent_execution', 'agent_execution_id', 5);
  eq(json([roundScoped.unit_id, roundScoped.unit_key, roundScoped.round_id, roundScoped.round_n, roundScoped.role, roundScoped.part, roundScoped.scope_case]),
    json([1, 'u-one', 1, 1, 'develop', 'u-one', 'round']), 'an execution at round scope holds its unit, its round and its call');
  eq(roundScoped.is_cached, 1, '...and its cached flag');
  eq(roundScoped.spent_tokens, 15000, '...and spent_tokens, the sum of input, output, cache read and the two cache writes');
  const unitScoped = byId('api_v1_agent_execution', 'agent_execution_id', 2);
  eq(json([unitScoped.unit_key, unitScoped.round_id, unitScoped.round_n, unitScoped.scope_case]), json(['u-one', null, null, 'unit']),
    'an execution at unit scope holds its unit and a null round');
  const noUsage = byId('api_v1_agent_execution', 'agent_execution_id', 4);
  const nullColumns = [...SUMMED, 'thinking_tokens', 'web_search_requests', 'web_fetch_requests', 'turns', 'partial_messages'];
  eq(json(nullColumns.filter((column) => noUsage[column] !== null)), '[]', 'an execution with usage source none has null spend columns and a null spent_tokens, never 0');
  eq(json([noUsage.usage_source, noUsage.tool_calls, noUsage.context_tokens]), json(['none', 3, 500]), '...and keeps its record\'s tool calls and context figure');
}

section('api_v1_run and api_v1_launch hold their keys, the span of their workflow runs, and the counts and sums of their executions');
{
  eq(json(byId('api_v1_run', 'run_id', 1)), json({ run_id: 1, run_key: 'run-a', project_id: 1, project_key: 'p-one',
    ...totals({ execution_count: 8, usage_none_count: 4 }, [1111, 2222, 3333, 4444, 5555, 16665], span(0, null)) }),
  'a run with two launches has a null end while one of its workflow runs has not ended, and sums all eight executions');
  eq(json(byId('api_v1_run', 'run_id', 2)), json({ run_id: 2, run_key: 'run-b', project_id: 2, project_key: 'p-two',
    ...totals({ execution_count: 1, usage_none_count: 0 }, [7, 7, 7, 7, 7, 35], span(30000, 31000)) }),
  'a run whose other workflow run has neither time takes its end from the one that ended');
  eq(json(byId('api_v1_run', 'run_id', 3)), json({ run_id: 3, run_key: 'run-c', project_id: 2, project_key: 'p-two',
    ...totals({ execution_count: 0, usage_none_count: 0 }, NO_SUMS, TIMES_NONE) }), 'a run with no workflow run has null times, zero counts and null sums');
  eq(json(byId('api_v1_launch', 'launch_id', 1)), json({ launch_id: 1, launch_n: 1, run_id: 1, run_key: 'run-a', project_id: 1,
    project_key: 'p-one', engine: 'develop', kind: 'develop', reserve_case: 'imported', ...totals({ execution_count: 6, usage_none_count: 2 }, [1111, 2222, 3333, 4444, 5555, 16665], span(0, 13000)) }),
  'a launch with two workflow runs sums the executions of both, the one at launch scope included, and holds its engine, kind and reserve case');
  eq(json(byId('api_v1_launch', 'launch_id', 2)), json({ launch_id: 2, launch_n: 2, run_id: 1, run_key: 'run-a', project_id: 1,
    project_key: 'p-one', engine: null, kind: null, reserve_case: 'reserved', ...totals({ execution_count: 2, usage_none_count: 2 }, NO_SUMS, span(15000, null)) }),
  'a launch with an ended workflow run and one that has not ended has a null end, and null sums when no execution has a transcript, and a reserved launch shows no key_secret');
  eq(json(byId('api_v1_launch', 'launch_id', 3)), json({ launch_id: 3, launch_n: 1, run_id: 2, run_key: 'run-b', project_id: 2,
    project_key: 'p-two', engine: null, kind: null, reserve_case: 'imported', ...totals({ execution_count: 1, usage_none_count: 0 }, [7, 7, 7, 7, 7, 35], span(30000, 31000)) }),
  'a launch whose other workflow run has neither time takes its end from the one that ended');
  eq(json(byId('api_v1_launch', 'launch_id', 4)), json({ launch_id: 4, launch_n: 1, run_id: 3, run_key: 'run-c', project_id: 2,
    project_key: 'p-two', engine: null, kind: null, reserve_case: 'imported', ...totals({ execution_count: 0, usage_none_count: 0 }, NO_SUMS, TIMES_NONE) }), 'a launch with no workflow run has null times');
}

section('api_v1_workflow_run holds its keys, its own fields and times, and the counts and sums of its executions');
{
  eq(json(byId('api_v1_workflow_run', 'workflow_run_id', 2)), json({ workflow_run_id: 2, wf_id: 'wf_a2', launch_id: 1, launch_n: 1,
    run_id: 1, run_key: 'run-a', project_id: 1, project_key: 'p-one', engine: 'develop', target_repo: 'E:/repo', status: 'failed',
    outcome: 'halted', halt_kind: 'gate', halt_reason: 'gate red', was_resumed: 1, ingest_fault: 'journal line 3: no type',
    ...totals({ execution_count: 4, usage_none_count: 2 }, [1100, 2200, 3300, 4400, 5500, 16500], span(5800, 13000)) }),
  'a workflow run with cached and usage-less executions counts and sums all four');
}

section('api_v1_unit and api_v1_round sum the executions whose call names them, and a call at launch scope counts for neither');
{
  eq(json(byId('api_v1_unit', 'unit_id', 1)), json({ unit_id: 1, unit_key: 'u-one', launch_id: 1, launch_n: 1, run_id: 1, run_key: 'run-a',
    project_id: 1, project_key: 'p-one', kind: 'block', outcome: 'landed', halt_kind: null,
    ...totals({ execution_count: 5, usage_none_count: 2 }, [1101, 2202, 3303, 4404, 5505, 16515], span(2000, 12000)) }),
  'a unit sums its executions at unit and at round scope over two workflow runs, spans their earliest start and latest end, and holds its kind and outcome');
  eq(json(byId('api_v1_unit', 'unit_id', 2)), json({ unit_id: 2, unit_key: 'u-two', launch_id: 2, launch_n: 2, run_id: 1, run_key: 'run-a',
    project_id: 1, project_key: 'p-one', kind: 'block', outcome: 'parked', halt_kind: 'agent-dead',
    ...totals({ execution_count: 2, usage_none_count: 2 }, NO_SUMS, span(19500, null)) }),
  'a unit with only executions of usage source none has null sums, and a null end while one of them has not ended, and holds its halt kind');
  const roundKeys = { unit_id: 1, unit_key: 'u-one', launch_id: 1, launch_n: 1, run_id: 1, run_key: 'run-a', project_id: 1, project_key: 'p-one' };
  eq(json(byId('api_v1_round', 'round_id', 1)), json({ round_id: 1, round_n: 1, ...roundKeys, is_closing: 0,
    ...totals({ execution_count: 2, usage_none_count: 0 }, [1100, 2200, 3300, 4400, 5500, 16500], span(6000, 9000)) }),
  'a round with two executions of one call has one row that sums both');
  eq(json(byId('api_v1_round', 'round_id', 2)), json({ round_id: 2, round_n: 2, ...roundKeys, is_closing: 0,
    ...totals({ execution_count: 2, usage_none_count: 2 }, NO_SUMS, span(10000, 12000)) }),
  'a round with only usage-less executions has null sums, and a cached one with neither time leaves its end to the other');
  eq(json(byId('api_v1_round', 'round_id', 3)), json({ round_id: 3, round_n: 3, ...roundKeys, is_closing: 1,
    ...totals({ execution_count: 0, usage_none_count: 0 }, NO_SUMS, TIMES_NONE) }), 'a round with no execution has zero counts, null sums and null times, and a closing round has is_closing 1');
  eq(json(byId('api_v1_round', 'round_id', 4)), json({ round_id: 4, round_n: 1, unit_id: 2, unit_key: 'u-two', launch_id: 2, launch_n: 2,
    run_id: 1, run_key: 'run-a', project_id: 1, project_key: 'p-one', is_closing: 0,
    ...totals({ execution_count: 2, usage_none_count: 2 }, NO_SUMS, span(19500, null)) }), 'a round has a null end while one of its executions has not ended');
}

section('the counts and sums of each parent view equal those over the rows of api_v1_agent_execution it covers');
for (const [view, idColumn] of [['api_v1_run', 'run_id'], ['api_v1_launch', 'launch_id'], ['api_v1_workflow_run', 'workflow_run_id'],
  ['api_v1_unit', 'unit_id'], ['api_v1_round', 'round_id']]) {
  const differing = rows[view].filter((row) => {
    const covered = executions.filter((execution) => execution[idColumn] === row[idColumn]);
    const expected = [covered.length, covered.filter((execution) => execution.usage_source === 'none').length, ...SUMMED.map((column) => sumOf(covered, column))];
    return json([row.execution_count, row.usage_none_count, ...SUMMED.map((column) => row[column])]) !== json(expected);
  });
  eq(json(differing.map((row) => row[idColumn])), '[]', `every row of ${view} matches the executions of its ${idColumn}`);
}

section('api_v1_unit_block holds one row per unit and member block, with the unit\'s keys, the block\'s key, its plan and the member count');
{
  const unitOne = { unit_id: 1, unit_key: 'u-one', launch_id: 1, launch_n: 1, run_id: 1, run_key: 'run-a', project_id: 1, project_key: 'p-one' };
  eq(json(rows.api_v1_unit_block.filter((row) => row.unit_id === 1)), json([
    { ...unitOne, block_id: 1, block_key: 'b-one', plan_id: 1, plan_name: 'plan-one', member_count: 2 },
    { ...unitOne, block_id: 2, block_key: 'b-two', plan_id: 1, plan_name: 'plan-one', member_count: 2 },
  ]), 'a unit with two member blocks has two rows, each with a member count of 2');
  eq(byId('api_v1_unit_block', 'unit_id', 2).member_count, 1, 'a unit with one member block has a member count of 1');
}

section('a store with rows dumps and loads with equal rows, and its views read the same');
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
