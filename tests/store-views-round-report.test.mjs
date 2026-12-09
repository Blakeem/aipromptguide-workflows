// tools/store-schema.sql: the read view api_v1_round_report, which gives the fields of the newest object return of each
// role at each round of a develop or refine launch. One store holds two projects, and every row the view gives is read
// back from it in full. Every store lives in a mkdtemp folder under os.tmpdir().
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { ROUND_REPORT_VIEW as VIEW } from './store-round-report-views.mjs';

// Imported at run time, so a tree without the tools fails one assertion and not the entire file.
const admin = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-admin.mjs')).href).catch((err) => ({ loadError: err }));
const storeDb = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-db.mjs')).href).catch((err) => ({ loadError: err }));

// 2026-12-03T07:17:41.174Z
const T = 1796282261174;
const json = (value) => JSON.stringify(value);
const tempRoots = [];

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-views-round-report-'));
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

const DEVELOP = { build_passed: false, test_outcome: 'passed', tests_run_count: '12', full_suite_outcome: 'passed', review_needed: true,
  risk_snapshot: null, plan_amendments: 1, dismissed_count: 2, backlog_entries: 3 };
const DEVELOP_CLOSING = { build_passed: true, test_outcome: 'failed-expected', tests_run_count: 40, full_suite_outcome: 'scoped-skip',
  review_needed: false, risk_snapshot: 'abc123', plan_amendments: 0, dismissed_count: 0, backlog_entries: 0, needs_user: true };
const ACCEPTANCE = { pass: true, gap_count: 0, risk_misclassified: false, regression: false, reachable: true, suite_result: 'green',
  committed: true, commit_sha: 'c0ffee' };

// [round_id, n, quality return, quality_is_nit_only] of each round of u-nit, which proves the quality_is_nit_only rule of api_v1_round_report in tools/store-schema.sql.
const NIT_CASES = [
  [381, 1, { issue_count: 2 }, null],
  [382, 2, { issue_count: 2, defect_count: 0, contested_dismissals: 0 }, 1],
  [383, 3, { issue_count: 2, defect_count: 0, contested_dismissals: 1 }, 0],
  [384, 4, { issue_count: 2, defect_count: 0 }, 1],
  [385, 5, { issue_count: 2, defect_count: 1, contested_dismissals: 0 }, 0],
  [386, 6, { issue_count: 0, defect_count: 0, contested_dismissals: 0 }, 0],
  [387, 7, { issue_count: 2, defect_count: null }, null],
  [388, 8, { issue_count: 2, defect_count: false, contested_dismissals: 0 }, 0],
  [389, 9, { issue_count: '0', defect_count: 0 }, 0],
  [390, 10, { issue_count: 2, defect_count: 0, contested_dismissals: '0' }, 1],
  [391, 11, { defect_count: 0 }, 0],
];

/**
 * Two projects. Launch 321 (run-a of p-one, n 2) is a develop-cycle launch with unit u-main, whose round 351 holds
 * develop, quality and acceptance calls, round 352 no call and closing round 353 a develop-closing call and a quality
 * call, and unit u-nit, whose rounds hold one quality return each. Launch 322 (run-b of p-two) is a refine-cycle launch
 * whose unit main has round 361 with a critic and an editor call and round 362 with a critic call. Launch 323 is an audit
 * launch whose round 371 holds a develop call. Execution ids run against the order of their times.
 */
function seededRoot() {
  const root = tempFolder();
  const storePath = admin.initStore(root);
  const db = storeDb.openStore(storePath);
  try {
    storeDb.withWrite(db, (d) => {
      insert(d, 'project', { project_id: 301, key: 'p-one', name: 'One', settings_json: '{}', created_at: T });
      insert(d, 'project', { project_id: 302, key: 'p-two', name: 'Two', settings_json: '{}', created_at: T });
      insert(d, 'run', { run_id: 311, project_id: 301, key: 'run-a', run_id_arg: 'run-a', created_at: T });
      insert(d, 'run', { run_id: 312, project_id: 302, key: 'run-b', run_id_arg: 'run-b', created_at: T });
      for (const [launchId, runId, n, engine, workflowRunId] of [[321, 311, 2, 'develop-cycle', 331], [322, 312, 1, 'refine-cycle', 332],
        [323, 311, 1, 'audit', 333]]) {
        insert(d, 'launch', { launch_id: launchId, run_id: runId, n, engine, reserve_case: 'imported', created_at: T });
        insert(d, 'workflow_run', { workflow_run_id: workflowRunId, launch_id: launchId, wf_id: `wf_${workflowRunId}`, was_resumed: 0, created_at: T });
      }
      for (const [unitId, launchId, key, kind] of [[341, 321, 'u-main', 'block'], [344, 321, 'u-nit', 'block'], [342, 322, 'main', 'main'],
        [343, 323, 'main', 'main']]) {
        insert(d, 'unit', { unit_id: unitId, launch_id: launchId, key, kind, created_at: T });
      }
      const rounds = [[351, 341, 1, 0], [352, 341, 2, 0], [353, 341, 3, 1], [361, 342, 1, 0], [362, 342, 2, 0], [371, 343, 1, 0],
        ...NIT_CASES.map(([roundId, n]) => [roundId, 344, n, 0])];
      for (const [roundId, unitId, n, isClosing] of rounds) {
        insert(d, 'round', { round_id: roundId, unit_id: unitId, n, is_closing: isClosing, created_at: T });
      }
      const calls = [[401, 321, 341, 351, 'develop'], [402, 321, 341, 351, 'quality'], [403, 321, 341, 351, 'acceptance'],
        [404, 321, 341, 353, 'develop'], [405, 321, 341, 353, 'quality'], [406, 322, 342, 361, 'critic'], [407, 322, 342, 361, 'editor'],
        [408, 322, 342, 362, 'critic'], [409, 323, 343, 371, 'develop'], ...NIT_CASES.map(([roundId], i) => [420 + i, 321, 344, roundId, 'quality'])];
      for (const [callId, launchId, unitId, roundId, role] of calls) {
        insert(d, 'agent_call', { agent_call_id: callId, launch_id: launchId, unit_id: unitId, round_id: roundId, role, part: '',
          scope_case: 'round', created_at: T });
      }
      const workflowRunOf = { 321: 331, 322: 332, 323: 333 };
      const launchOf = Object.fromEntries(calls.map(([callId, launchId]) => [callId, launchId]));
      const execution = (id, callId, startedAt, endedAt, returnJson, extra = {}) => insert(d, 'agent_execution', {
        agent_execution_id: id, agent_call_id: callId, workflow_run_id: workflowRunOf[launchOf[callId]], runtime_agent_id: `a${id}`,
        label: `label ${id}`, state: 'done', is_cached: 0, usage_source: 'none', started_at: startedAt === null ? null : T + startedAt,
        ended_at: endedAt === null ? null : T + endedAt, return_json: returnJson, created_at: T, ...extra,
      });
      // Round 351, develop: 901 ended last of the object returns though it started before 905 and has the lower id.
      execution(905, 401, 300, 5000, json({ build_passed: true, tests_run_count: 99 }));
      execution(901, 401, 200, 6000, json(DEVELOP));
      execution(902, 401, 6500, 7000, null);
      execution(903, 401, 7100, 8000, 'not json');
      execution(904, 401, 8100, 9000, json([1, 2]));
      execution(906, 401, 9100, 9500, json('a string'));
      // Round 351, quality: 913 has not ended, and its start is later than 911's end.
      execution(911, 402, 1000, 3000, json({ clean: true, issue_count: 0, defect_count: 0 }));
      execution(913, 402, 4000, null, json({ clean: false, issue_count: 2, defect_count: 1, contested_dismissals: 1 }), { state: 'start' });
      // Round 351, acceptance: 929 has neither time, so the earlier id 920 with a time wins.
      execution(920, 403, 2000, 2500, json(ACCEPTANCE));
      execution(929, 403, null, null, json({ pass: false, gap_count: 3 }));
      // Round 353, closing: the develop-closing call, and a cached quality execution that is the latest.
      execution(931, 404, 20000, 21000, json(DEVELOP_CLOSING), { label: 'develop-closing u-main' });
      execution(933, 405, 21000, 22000, json({ clean: true, issue_count: 0, defect_count: 0, contested_dismissals: 0 }));
      execution(932, 405, 23000, 23000, json({ clean: false, issue_count: 2, defect_count: 0, contested_dismissals: 0 }), { is_cached: 1 });
      // Round 361: the editor's two returns have equal times, so the higher id 946 wins.
      execution(941, 406, 30000, 31000, json({ gap_count: 2, question_count: 1, fyi_count: 4 }));
      execution(946, 407, 32000, 33000, json({ folded: 2, declined: 1 }));
      execution(942, 407, 32000, 33000, json({ folded: 9, declined: 9 }));
      execution(947, 408, 34000, 35000, json({ gap_count: 0, question_count: 0, fyi_count: 1 }));
      execution(951, 409, 40000, 41000, json({ build_passed: true }));
      NIT_CASES.forEach(([, , quality], i) => execution(960 + i, 420 + i, 50000 + i, 50500 + i, json(quality)));
    });
  } finally {
    db.close();
  }
  return { root, storePath };
}

const rowsOf = (storePath) => raw(storePath, (db) => db.prepare(`SELECT * FROM ${VIEW} ORDER BY round_id`).all().map((row) => ({ ...row })));

const DEVELOP_COLUMNS = ['develop_build_passed', 'develop_test_outcome', 'develop_tests_run_count', 'develop_suite_outcome',
  'develop_review_needed', 'develop_risk_snapshot', 'develop_plan_amendment_count', 'develop_dismissed_count', 'develop_backlog_entry_count',
  'develop_needs_user'];
const QUALITY_COLUMNS = ['quality_clean', 'quality_issue_count', 'quality_defect_count', 'quality_contested_dismissal_count', 'quality_is_nit_only'];
const ACCEPTANCE_COLUMNS = ['acceptance_passed', 'acceptance_gap_count', 'acceptance_risk_misclassified', 'acceptance_regression',
  'acceptance_reachable', 'acceptance_suite_result', 'acceptance_committed', 'acceptance_commit_sha'];
const CRITIC_COLUMNS = ['critic_gap_count', 'critic_question_count', 'critic_fyi_count'];
const EDITOR_COLUMNS = ['editor_folded_count', 'editor_declined_count'];

/** The role columns of one row, each list in its columns' order, and null for a role with no return. */
const roles = ({ develop = null, quality = null, acceptance = null, critic = null, editor = null }) => Object.fromEntries(
  [[DEVELOP_COLUMNS, develop], [QUALITY_COLUMNS, quality], [ACCEPTANCE_COLUMNS, acceptance], [CRITIC_COLUMNS, critic], [EDITOR_COLUMNS, editor]]
    .flatMap(([columns, values]) => columns.map((column, i) => [column, values === null ? null : values[i]])));

const RUN_A = { launch_id: 321, launch_n: 2, run_id: 311, run_key: 'run-a', project_id: 301, project_key: 'p-one' };
const RUN_B = { launch_id: 322, launch_n: 1, run_id: 312, run_key: 'run-b', project_id: 302, project_key: 'p-two' };
const U_MAIN = { unit_id: 341, unit_key: 'u-main', ...RUN_A };
const U_NIT = { unit_id: 344, unit_key: 'u-nit', ...RUN_A };
const REFINE_MAIN = { unit_id: 342, unit_key: 'main', ...RUN_B };
const row = (roundId, n, unit, isClosing, roleValues) => ({ round_id: roundId, round_n: n, ...unit, is_closing: isClosing, ...roles(roleValues) });

if (admin.loadError || storeDb.loadError) {
  ok(false, `tools/store-admin.mjs and tools/store-db.mjs load (${(admin.loadError ?? storeDb.loadError).message})`);
} else {

const { root, storePath } = seededRoot();
const rows = rowsOf(storePath);
const byId = (roundId) => rows.find((each) => each.round_id === roundId) ?? null;

section('a new store holds api_v1_round_report and passes check, and the seeded store passes check');
{
  const fresh = tempFolder();
  admin.initStore(fresh);
  const views = raw(admin.storePathOf(fresh), (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'view'").all().map((each) => each.name));
  ok(views.includes(VIEW), 'a new store holds api_v1_round_report');
  eq(admin.checkStore(fresh).join(' | '), '', 'a new store passes check');
  eq(admin.checkStore(root).join(' | '), '', 'the seeded store passes check');
}

section('the view gives one row per round of a develop-cycle or refine-cycle launch, a round with no call included');
eq(json(rows.map((each) => each.round_id)), json([351, 352, 353, 361, 362, ...NIT_CASES.map(([roundId]) => roundId)]),
  'each round of the develop and the refine launch has one row, and round 371 of the audit launch has none');

section('each role column holds its field of the newest object return of its role at the round');
eq(json(byId(351)), json(row(351, 1, U_MAIN, 0, {
  develop: [0, 'passed', '12', 'passed', 1, null, 1, 2, 3, null],
  quality: [0, 2, 1, 1, 0],
  acceptance: [1, 0, 0, 0, 1, 'green', 1, 'c0ffee'],
})), 'round 351 takes develop 901, which ended last though 905 started later and has the higher id, over the later null, broken, '
  + 'array and string returns, quality 913, whose start is later than the end of 911, and acceptance 920 over 929 with neither time. '
  + 'A boolean false is 0, a JSON null and a missing field are null, a string tests_run_count stays text, and the critic and editor '
  + 'columns, _count columns included, are null');
eq(json(byId(352)), json(row(352, 2, U_MAIN, 0, {})), 'a round with no call has a row whose role columns are all null');
eq(json(byId(353)), json(row(353, 3, U_MAIN, 1, {
  develop: [1, 'failed-expected', 40, 'scoped-skip', 0, 'abc123', 0, 0, 0, 1],
  quality: [0, 2, 0, 0, 1],
})), 'the closing round takes its develop-closing return, and the cached quality execution that is the latest');
eq(json(byId(361)), json(row(361, 1, REFINE_MAIN, 0, { critic: [2, 1, 4], editor: [2, 1] })),
  'a refine round holds its critic and editor returns, and of two editor returns with equal times the higher id 946');
eq(json(byId(362)), json(row(362, 2, REFINE_MAIN, 0, { critic: [0, 0, 1] })), 'a round with no editor return has null editor columns');

section('quality_is_nit_only follows the develop engine\'s nit-only rule, and is null where the return holds no defect_count');
for (const [roundId, n, quality, nitOnly] of NIT_CASES) {
  const expected = row(roundId, n, U_NIT, 0, {
    quality: [null, quality.issue_count ?? null, quality.defect_count === false ? 0 : quality.defect_count ?? null,
      quality.contested_dismissals ?? null, nitOnly],
  });
  eq(json(byId(roundId)), json(expected), `the quality return ${json(quality)} gives quality_is_nit_only ${nitOnly}`);
}

section('the seeded store dumps and loads with equal rows, and api_v1_round_report reads the same');
{
  const dump = join(tempFolder(), 'dump');
  admin.dumpStore(root, dump);
  const loadRoot = tempFolder();
  admin.loadStore(loadRoot, dump);
  ok(json(rowsOf(admin.storePathOf(loadRoot))) === json(rows), 'the loaded store reads the same rows of api_v1_round_report');
  eq(admin.checkStore(loadRoot).join(' | '), '', '...and passes check');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
