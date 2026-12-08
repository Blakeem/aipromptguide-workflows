// tools/store-schema.sql: the read view api_v1_unit_result, which joins each item a unit reported in the list results
// or pulled of its reported_json to the entries the item names. One store holds two projects, and every row the view
// gives is read back from it in full. Every store lives in a mkdtemp folder under os.tmpdir().
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { RESULT_VIEW as VIEW } from './store-result-views.mjs';

// Imported at run time, so a tree without the tools fails one assertion and not the entire file.
const admin = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-admin.mjs')).href).catch((err) => ({ loadError: err }));
const storeDb = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-db.mjs')).href).catch((err) => ({ loadError: err }));

// 2026-12-03T07:17:41.174Z
const T = 1796282261174;
const json = (value) => JSON.stringify(value);
const tempRoots = [];

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-views-result-'));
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

const NO_LINKS = { writer_case: 'none', held_case: 'none', closed_by_case: 'none' };
const result = (issue_id, status, extra = {}) => ({ issue_id, status, ...extra });
const pull = (issue_id, status, confirmed) => ({ issue_id, status, confirmed });

/**
 * Two projects. Launch 21 of run-a has n 2 and launch 22 has n 1. Unit u-main of launch 21 has the member blocks b-a
 * of plans/plan-a and b-b of plans/plan-b, and u-other of launch 22 has b-c, so T-3 lies in no member block of u-main.
 * T-2-new holds the original key T-2, T-4 and T-4-b both have the heading id T-4 in two member blocks, T-5 is gone, and
 * launch 22 retired the first of two entries T-6. The backlog plan backlog/p-one/bl-alpha holds bl-alpha-1, bl-alpha-2,
 * bl-alpha-3, bl-alpha-12, bl-alpha-x, bl-alpha- and bl-alpha-4 with the original key bl-alphaz1, which only a cut of
 * the last character before the digits would name. The entries old-bl-alpha-1 of the backlog plan
 * backlog/p-one/old-bl-alpha and pa-1 of the authored plan plans/bl-alpha both hold the original key bl-alpha-1, and
 * bl-beta-1 lies in the backlog plan of p-two, which u-beta's launch runs in. u-other reports results null, u-bare has
 * no reported_json, the refine unit main reports no list, u-object reports both lists as JSON objects and u-broken's
 * reported_json is no valid JSON.
 */
function seededRoot() {
  const root = tempFolder();
  const storePath = admin.initStore(root);
  const db = storeDb.openStore(storePath);
  try {
    storeDb.withWrite(db, (d) => {
      insert(d, 'project', { project_id: 7, key: 'p-one', name: 'One', settings_json: '{}', created_at: T });
      insert(d, 'project', { project_id: 8, key: 'p-two', name: 'Two', settings_json: '{}', created_at: T });
      insert(d, 'run', { run_id: 11, project_id: 7, key: 'run-a', run_id_arg: 'run-a', created_at: T });
      insert(d, 'run', { run_id: 12, project_id: 8, key: 'run-b', run_id_arg: 'run-b', created_at: T });
      for (const [launchId, runId, n] of [[21, 11, 2], [22, 11, 1], [23, 12, 1]]) {
        insert(d, 'launch', { launch_id: launchId, run_id: runId, n, reserve_case: 'imported', created_at: T });
      }
      const plans = [[31, 7, 'plans/plan-a', 'authored'], [32, 7, 'plans/plan-b', 'authored'], [33, 7, 'backlog/p-one/bl-alpha', 'backlog'],
        [34, 7, 'backlog/p-one/old-bl-alpha', 'backlog'], [35, 7, 'plans/bl-alpha', 'authored'], [36, 8, 'backlog/p-two/bl-beta', 'backlog']];
      for (const [planId, projectId, name, kind] of plans) {
        insert(d, 'plan', { plan_id: planId, project_id: projectId, name, kind, state: 'approved', writer_case: 'none', created_at: T });
      }
      const blocks = [[41, 31, 'b-a'], [42, 32, 'b-b'], [43, 31, 'b-c'], [44, 33, 'bl-alpha'], [45, 34, 'old-bl-alpha'], [46, 35, 'pa'],
        [47, 36, 'bl-beta']];
      for (const [blockId, planId, key] of blocks) insert(d, 'block', { block_id: blockId, plan_id: planId, key, status: 'todo', created_at: T });
      const units = [
        [51, 21, 'u-main', 'block', {
          id: 'u-main',
          results: [result('T-1', 'FIXED', { confirmed: true }), result('T-2', 'FIXED'), result('T-2-new', 'FIXED'), result('T-3', 'FIXED'),
            result('T-4', 'NOT_FIXED'), result('T-5', 'FIXED'), result('T-6', 'FIXED'), 'T-1', 7, null],
          pulled: [pull('bl-alpha-1', 'FIXED', true), pull('bl-alpha-2', 'FIXED', false), pull('bl-alpha-3', 'UNREPORTED', false),
            pull('bl-alpha-12', 'FIXED', true), pull('bl-alpha-x', 'FIXED', false), pull('bl-alpha-', 'FIXED', false),
            pull('bl-alphaz1', 'FIXED', false), pull('bl-beta-1', 'FIXED', true), 'bl-alpha-1', 9, null],
        }],
        [52, 22, 'u-other', 'block', { id: 'u-other', results: null, pulled: [] }],
        [53, 22, 'u-bare', 'block', null],
        [54, 22, 'main', 'main', { terminal: 'converged', rounds: 2 }],
        [55, 23, 'u-beta', 'block', { id: 'u-beta', results: [result('T-1', 'FIXED')], pulled: [pull('bl-beta-1', 'FIXED', true)] }],
        [56, 21, 'u-object', 'block', { id: 'u-object', results: { a: result('T-1', 'FIXED') }, pulled: { b: pull('bl-alpha-1', 'FIXED', true) } }],
      ];
      for (const [unitId, launchId, key, kind, reported] of units) {
        insert(d, 'unit', { unit_id: unitId, launch_id: launchId, key, kind, reported_json: reported === null ? null : json(reported), created_at: T });
      }
      insert(d, 'unit', { unit_id: 57, launch_id: 21, key: 'u-broken', kind: 'block', reported_json: 'not json', created_at: T });
      for (const [unitId, blockId] of [[51, 41], [51, 42], [52, 43], [56, 41], [57, 41]]) {
        insert(d, 'unit_block', { unit_id: unitId, block_id: blockId });
      }
      const entries = [
        [61, 7, 31, 41, 'T-1', null], [62, 7, 32, 42, 'T-2-new', 'T-2'], [63, 7, 31, 43, 'T-3', null], [64, 7, 31, 41, 'T-4', null],
        [65, 7, 32, 42, 'T-4-b', 'T-4'], [66, 7, 31, 41, 'T-5', null], [67, 7, 33, 44, 'bl-alpha-1', null], [68, 7, 33, 44, 'bl-alpha-2', null],
        [69, 7, 33, 44, 'bl-alpha-3', null], [70, 7, 33, 44, 'bl-alpha-x', null], [71, 7, 33, 44, 'bl-alpha-', null],
        [72, 7, 34, 45, 'old-bl-alpha-1', 'bl-alpha-1'], [73, 7, 35, 46, 'pa-1', 'bl-alpha-1'], [74, 8, 36, 47, 'bl-beta-1', null],
        [75, 7, 31, 41, 'T-6', null], [76, 7, 31, 41, 'T-6', null], [77, 7, 33, 44, 'bl-alpha-4', 'bl-alphaz1'],
        [78, 7, 33, 44, 'bl-alpha-12', null],
      ];
      for (const [entryId, projectId, planId, blockId, key, originalKey] of entries) {
        insert(d, 'entry', { entry_id: entryId, project_id: projectId, plan_id: planId, block_id: blockId, key, original_key: originalKey,
          status: 'open', decision: 'ACTIONABLE', source: 'run', is_placeholder: 0, ...NO_LINKS, gone_at: entryId === 66 ? T + 50 : null,
          retired_at_launch_id: entryId === 75 ? 22 : null, created_at: T });
      }
      insert(d, 'status_event', { status_event_id: 1, at: T + 50, effective_at: T + 50, subject_table: 'entry', subject_id: 66, field: 'gone_at',
        old_value: null, new_value: String(T + 50), actor: 'tool' });
      insert(d, 'status_event', { status_event_id: 2, at: T + 50, effective_at: T + 50, subject_table: 'entry', subject_id: 75,
        field: 'retired_at_launch_id', old_value: null, new_value: '22', actor: 'tool' });
    });
  } finally {
    db.close();
  }
  return { root, storePath };
}

const rowsOf = (storePath) => raw(storePath, (db) => db.prepare(`SELECT * FROM ${VIEW} ORDER BY unit_id, report_list, issue_id, entry_id`).all()
  .map((row) => ({ ...row })));

const U_MAIN = { unit_id: 51, unit_key: 'u-main', launch_id: 21, launch_n: 2, run_id: 11, run_key: 'run-a', project_id: 7, project_key: 'p-one' };
const U_BETA = { unit_id: 55, unit_key: 'u-beta', launch_id: 23, launch_n: 1, run_id: 12, run_key: 'run-b', project_id: 8, project_key: 'p-two' };
const NO_ENTRY = { entry_id: null, entry_key: null, plan_id: null, plan_name: null, block_id: null, block_key: null, entry_is_retired: null,
  entry_is_gone: null };
const BLOCK_PLACES = { 41: [31, 'plans/plan-a', 'b-a'], 42: [32, 'plans/plan-b', 'b-b'], 44: [33, 'backlog/p-one/bl-alpha', 'bl-alpha'],
  47: [36, 'backlog/p-two/bl-beta', 'bl-beta'] };
function entry(entry_id, entry_key, block_id, { retired = 0, gone = 0 } = {}) {
  const [plan_id, plan_name, block_key] = BLOCK_PLACES[block_id];
  return { entry_id, entry_key, plan_id, plan_name, block_id, block_key, entry_is_retired: retired, entry_is_gone: gone };
}
const resultRow = (unit, issue_id, report_status, joined) => ({ ...unit, report_list: 'results', issue_id, report_status, is_confirmed: null, ...joined });
const pulledRow = (unit, issue_id, report_status, is_confirmed, joined) => ({ ...unit, report_list: 'pulled', issue_id, report_status, is_confirmed,
  ...joined });

if (admin.loadError || storeDb.loadError) {
  ok(false, `tools/store-admin.mjs and tools/store-db.mjs load (${(admin.loadError ?? storeDb.loadError).message})`);
} else {

const { root, storePath } = seededRoot();
const rows = rowsOf(storePath);
const rowsOfUnit = (unitId, list) => rows.filter((row) => row.unit_id === unitId && row.report_list === list);

section('a new store holds api_v1_unit_result and passes check, and the seeded store passes check');
{
  const fresh = tempFolder();
  admin.initStore(fresh);
  const views = raw(admin.storePathOf(fresh), (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'view'").all().map((row) => row.name));
  ok(views.includes(VIEW), 'a new store holds api_v1_unit_result');
  eq(admin.checkStore(fresh).join(' | '), '', 'a new store passes check');
  eq(admin.checkStore(root).join(' | '), '', 'the seeded store passes check');
}

section('a results item joins each entry of a member block of its unit whose original key, or key when that is null, is its issue_id');
eq(json(rowsOfUnit(51, 'results')), json([
  resultRow(U_MAIN, 'T-1', 'FIXED', entry(61, 'T-1', 41)),
  resultRow(U_MAIN, 'T-2', 'FIXED', entry(62, 'T-2-new', 42)),
  resultRow(U_MAIN, 'T-2-new', 'FIXED', NO_ENTRY),
  resultRow(U_MAIN, 'T-3', 'FIXED', NO_ENTRY),
  resultRow(U_MAIN, 'T-4', 'NOT_FIXED', entry(64, 'T-4', 41)),
  resultRow(U_MAIN, 'T-4', 'NOT_FIXED', entry(65, 'T-4-b', 42)),
  resultRow(U_MAIN, 'T-5', 'FIXED', entry(66, 'T-5', 41, { gone: 1 })),
  resultRow(U_MAIN, 'T-6', 'FIXED', entry(75, 'T-6', 41, { retired: 1 })),
  resultRow(U_MAIN, 'T-6', 'FIXED', entry(76, 'T-6', 41)),
]), 'T-1 joins its entry with a null is_confirmed though the item holds confirmed, T-2 joins through original_key, T-2-new and T-3 '
  + 'join none, T-4 joins the entries of two member blocks in two rows that name each plan and block, the gone T-5 has entry_is_gone 1, '
  + 'and T-6 joins its retired entry with entry_is_retired 1 and its live one with 0');
eq(json(rowsOfUnit(55, 'results')), json([resultRow(U_BETA, 'T-1', 'FIXED', NO_ENTRY)]),
  'a results item of a p-two unit with no member block joins no entry, though p-one holds the entry T-1');

section('a pulled item joins each entry of the backlog plan of its unit\'s project named by its issue_id without the last -<n>');
eq(json(rowsOfUnit(51, 'pulled')), json([
  pulledRow(U_MAIN, 'bl-alpha-', 'FIXED', 0, NO_ENTRY),
  pulledRow(U_MAIN, 'bl-alpha-1', 'FIXED', 1, entry(67, 'bl-alpha-1', 44)),
  pulledRow(U_MAIN, 'bl-alpha-12', 'FIXED', 1, entry(78, 'bl-alpha-12', 44)),
  pulledRow(U_MAIN, 'bl-alpha-2', 'FIXED', 0, entry(68, 'bl-alpha-2', 44)),
  pulledRow(U_MAIN, 'bl-alpha-3', 'UNREPORTED', 0, entry(69, 'bl-alpha-3', 44)),
  pulledRow(U_MAIN, 'bl-alpha-x', 'FIXED', 0, NO_ENTRY),
  pulledRow(U_MAIN, 'bl-alphaz1', 'FIXED', 0, NO_ENTRY),
  pulledRow(U_MAIN, 'bl-beta-1', 'FIXED', 1, NO_ENTRY),
]), 'bl-alpha-1 joins its backlog entry with is_confirmed 1 and not the entries of old-bl-alpha or of an authored plan, bl-alpha-12 '
  + 'cuts its two-digit suffix, bl-alpha-2 has is_confirmed 0, an UNREPORTED item joins, the ids with no -<n> suffix join none, '
  + 'bl-alphaz1 names no plan bl-alpha though an entry there holds it, and a backlog plan of another project joins none');
eq(json(rowsOfUnit(55, 'pulled')), json([pulledRow(U_BETA, 'bl-beta-1', 'FIXED', 1, entry(74, 'bl-beta-1', 47))]),
  'a pulled item of a p-two unit joins the backlog entry of p-two');

section('only an item that is a JSON object in a JSON array gives a row');
eq(json([...new Set(rows.map((row) => row.unit_id))]), json([51, 55]),
  'a unit whose results is null, a unit with no reported_json, the refine unit main, a unit whose lists are JSON objects and a unit '
  + 'whose reported_json is no valid JSON give no row');
eq(rows.length, 19, 'the strings, numbers and nulls in u-main\'s lists give no row, so the view holds 19 rows');

section('the seeded store dumps and loads with equal rows, and api_v1_unit_result reads the same');
{
  const dump = join(tempFolder(), 'dump');
  admin.dumpStore(root, dump);
  const loadRoot = tempFolder();
  admin.loadStore(loadRoot, dump);
  ok(json(rowsOf(admin.storePathOf(loadRoot))) === json(rows), 'the loaded store reads the same rows of api_v1_unit_result');
  eq(admin.checkStore(loadRoot).join(' | '), '', '...and passes check');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
