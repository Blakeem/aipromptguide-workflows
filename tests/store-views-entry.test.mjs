// tools/store-schema.sql: the api_v1_* read views of the entry side, api_v1_entry, api_v1_entry_note,
// api_v1_entry_origin, api_v1_entry_link and api_v1_unit_entry. One store holds two projects, and every row the five
// views give is read back from it in full. Every store lives in a mkdtemp folder under os.tmpdir().
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { ENTRY_VIEWS as VIEWS } from './store-entry-views.mjs';

// Imported at run time, so a tree without the tools fails one assertion and not the entire file.
const admin = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-admin.mjs')).href).catch((err) => ({ loadError: err }));
const storeDb = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-db.mjs')).href).catch((err) => ({ loadError: err }));

// 2026-12-03T07:17:41.174Z
const T = 1796282261174;
const iso = (ms) => new Date(ms).toISOString();
const json = (value) => JSON.stringify(value);
const tempRoots = [];

const ORDER = {
  api_v1_entry: 'entry_id', api_v1_entry_note: 'entry_note_id', api_v1_entry_origin: 'entry_origin_id',
  api_v1_entry_link: 'from_entry_id, to_entry_id, kind', api_v1_unit_entry: 'unit_id, entry_id, via',
};

// The rich entry's revision n 3 holds a lower id than n 2, so a view that takes the newest revision by id fails.
const RICH_REVISIONS = [[10, 1], [12, 2], [11, 3]];

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-views-entry-'));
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

const NO_LINKS = { writer_unit_id: null, held_for_block_id: null, hold_note: null, closed_by_round_id: null, closed_by_note: null };

/**
 * Two projects. backlog-one of p-one holds b-backlog-1, the rich entry, with three revisions, two paths, two notes, two
 * origins, a link at each end, two pulls and every link case linked. b-backlog-2 has no fix text, no path, no note and
 * every link case none. b-backlog-3 has every link case unresolved and a link to itself. b-backlog-4 is retired and has
 * a note, an origin, a link and a pull. b-backlog-5 has no revision and no child. b-backlog-6 is gone, with its gone_at
 * event, and has a note, an origin, a link from it and one to it, each with b-backlog-4 at the other end, and a pull.
 * Unit u-a took b-backlog-1, b-backlog-3 and b-backlog-6, and units u-a and u-b both took b-backlog-1. p-two holds
 * b-other-1, which u-c took.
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
      }
      const plans = [[1, 1, 'plan-one', 'authored'], [2, 1, 'backlog-one', 'backlog'], [3, 2, 'plan-two', 'authored']];
      for (const [planId, projectId, name, kind] of plans) {
        insert(d, 'plan', { plan_id: planId, project_id: projectId, name, kind, state: 'approved', writer_case: 'none', created_at: T });
      }
      for (const [blockId, planId, key] of [[1, 1, 'b-one'], [2, 1, 'b-two'], [3, 2, 'b-backlog'], [4, 3, 'b-other']]) {
        insert(d, 'block', { block_id: blockId, plan_id: planId, key, status: 'todo', created_at: T });
      }
      for (const [unitId, launchId, key] of [[1, 1, 'u-a'], [2, 2, 'u-b'], [3, 3, 'u-c']]) {
        insert(d, 'unit', { unit_id: unitId, launch_id: launchId, key, kind: 'block', created_at: T });
      }
      insert(d, 'round', { round_id: 1, unit_id: 2, n: 3, is_closing: 0, created_at: T });
      const entry = (row) => insert(d, 'entry', { project_id: 1, plan_id: 2, block_id: 3, source: 'run', is_placeholder: 0, ...NO_LINKS, ...row });
      entry({ entry_id: 1, key: 'b-backlog-1', original_key: 'b-backlog-old-1', status: 'fixed', decision: 'ACTIONABLE', kind: 'defect',
        source_ref: 'run-a', topic: 'store', severity: 'high', priority: 'high', size: 'small', lens: 'correctness', theme: 'views', loc: 12,
        branch: 'aipg-unfinished/rich', keys_json: '["k-1"]', writer_unit_id: 1, writer_case: 'linked', held_for_block_id: 1,
        held_case: 'linked', hold_note: 'waits for b-one', closed_by_round_id: 1, closed_by_case: 'linked', closed_by_note: 'closed in round 3',
        created_at: T + 1 });
      entry({ entry_id: 2, key: 'b-backlog-2', status: 'open', decision: 'NEEDS_USER', kind: 'cleanup', writer_case: 'none', held_case: 'none',
        closed_by_case: 'none', created_at: T + 2 });
      entry({ entry_id: 3, key: 'b-backlog-3', status: 'needs-attention', decision: 'DEFER', kind: 'enhancement', source: 'enhance',
        impact: 'moderate', writer_case: 'unresolved', held_case: 'unresolved', hold_note: 'hold unresolved', closed_by_case: 'unresolved',
        closed_by_note: 'close unresolved', is_placeholder: 1, created_at: T + 3 });
      entry({ entry_id: 4, key: 'b-backlog-4', status: 'stale', decision: 'SKIP', kind: 'defect', severity: 'low', writer_case: 'none',
        held_case: 'none', closed_by_case: 'none', retired_at_launch_id: 2, created_at: T + 4 });
      entry({ entry_id: 5, project_id: 2, plan_id: 3, block_id: 4, key: 'b-other-1', status: 'open', decision: 'ACTIONABLE', kind: 'feature',
        impact: 'high', writer_case: 'none', held_case: 'none', closed_by_case: 'none', created_at: T + 5 });
      entry({ entry_id: 6, key: 'b-backlog-5', status: 'open', decision: 'ACTIONABLE', kind: 'defect', writer_case: 'none', held_case: 'none',
        closed_by_case: 'none', created_at: T + 6 });
      entry({ entry_id: 7, key: 'b-backlog-6', status: 'open', decision: 'ACTIONABLE', kind: 'defect', writer_case: 'none', held_case: 'none',
        closed_by_case: 'none', gone_at: T + 70, created_at: T + 7 });
      insert(d, 'status_event', { status_event_id: 1, at: T + 70, effective_at: T + 70, subject_table: 'entry', subject_id: 7, field: 'gone_at',
        old_value: null, new_value: String(T + 70), actor: 'tool' });
      const revision = (id, entryId, n, title, fix) => insert(d, 'entry_revision', {
        entry_revision_id: id, entry_id: entryId, n, title, what_body_id: body(`what of ${title}`), fix_body_id: fix ? body(`fix of ${title}`) : null,
        actor: 'agent', created_at: T + id,
      });
      for (const [id, n] of RICH_REVISIONS) revision(id, 1, n, `Rich, rev ${n}`, true);
      revision(20, 2, 1, 'Bare', false);
      revision(30, 3, 1, 'Unresolved', true);
      revision(40, 4, 1, 'Retired', true);
      revision(50, 5, 1, 'Other', true);
      revision(70, 7, 1, 'Gone', true);
      // The entry has a higher position beside its lowest one, so a view that takes the highest position fails.
      insert(d, 'entry_file', { entry_id: 1, position: 5, file_path: 'tools/late.mjs', line_from: 7, line_to: 9 });
      insert(d, 'entry_file', { entry_id: 1, position: 2, file_path: 'tools/early.mjs', line_from: 3, line_to: null });
      insert(d, 'entry_file', { entry_id: 5, position: 1, file_path: 'src/other.mjs', line_from: null, line_to: null });
      const notes = [[1, 1, 'triage', 'operator', 'note one'], [2, 1, 'comment', 'agent', 'note two'], [3, 4, 'triage', 'owner', 'retired note'],
        [4, 7, 'comment', 'agent', 'gone note']];
      for (const [noteId, entryId, kind, actor, text] of notes) {
        insert(d, 'entry_note', { entry_note_id: noteId, entry_id: entryId, kind, actor, body_id: body(text), created_at: T + 10 + noteId });
      }
      const origins = [[1, 1, 2, 1, 'linked', 'parked from b-two'], [2, 1, null, null, 'unresolved', 'from a lost run'], [3, 4, null, 2, 'none', null],
        [4, 7, null, null, 'none', null]];
      for (const [originId, entryId, blockId, parkedUnitId, originCase, originText] of origins) {
        insert(d, 'entry_origin', { entry_origin_id: originId, entry_id: entryId, block_id: blockId, parked_unit_id: parkedUnitId,
          origin_case: originCase, origin_text: originText, created_at: T + 20 + originId });
      }
      for (const [from, to, kind] of [[1, 3, 'reopens'], [4, 1, 'supersedes'], [3, 3, 'duplicate-of'], [7, 4, 'reopens'], [4, 7, 'supersedes']]) {
        insert(d, 'entry_link', { from_entry_id: from, to_entry_id: to, kind });
      }
      const pulls = [[1, 1, 'block', 11], [2, 1, 'pulled', 10], [1, 3, 'pulled', 30], [2, 4, 'pulled', 40], [3, 5, 'block', 50], [1, 7, 'pulled', 70]];
      for (const [unitId, entryId, via, revisionId] of pulls) {
        insert(d, 'unit_entry', { unit_id: unitId, entry_id: entryId, via, entry_revision_id: revisionId });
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
const BACKLOG = { plan_id: 2, plan_name: 'backlog-one', block_id: 3, block_key: 'b-backlog' };
const NO_WRITER = { writer_unit_id: null, writer_unit_key: null, writer_launch_id: null, writer_launch_n: null, writer_run_id: null,
  writer_run_key: null };
const NO_HOLD = { held_for_block_id: null, held_for_block_key: null, held_for_plan_id: null, held_for_plan_name: null };
const NO_CLOSE = { closed_by_round_id: null, closed_by_round_n: null, closed_by_unit_id: null, closed_by_unit_key: null,
  closed_by_launch_id: null, closed_by_launch_n: null, closed_by_run_id: null, closed_by_run_key: null };
const entryOwn = (fields) => ({ status: null, decision: null, kind: null, source: 'run', source_ref: null, topic: null, severity: null,
  impact: null, priority: null, size: null, lens: null, theme: null, loc: null, branch: null, is_placeholder: 0, keys_json: null, ...fields });

if (admin.loadError || storeDb.loadError) {
  ok(false, `tools/store-admin.mjs and tools/store-db.mjs load (${(admin.loadError ?? storeDb.loadError).message})`);
} else {

const { root, storePath } = seededRoot();
const rows = Object.fromEntries(Object.keys(VIEWS).map((view) => [view, rowsOf(storePath, view)]));
const byId = (view, idColumn, id) => rows[view].find((row) => row[idColumn] === id);

section('a new store holds the five entry views and passes check, and the seeded store passes check');
{
  const fresh = tempFolder();
  admin.initStore(fresh);
  const views = raw(admin.storePathOf(fresh), (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'view'").all().map((row) => row.name));
  eq(json(Object.keys(VIEWS).filter((view) => !views.includes(view))), '[]',
    'a new store holds api_v1_entry, api_v1_entry_note, api_v1_entry_origin, api_v1_entry_link and api_v1_unit_entry');
  eq(admin.checkStore(fresh).join(' | '), '', 'a new store passes check');
  eq(admin.checkStore(root).join(' | '), '', 'the seeded store passes check');
}

section('api_v1_entry has one row per entry that is neither retired nor gone, and each other entry view has the row count of its table');
{
  const counts = raw(storePath, (db) => db.prepare(`SELECT count(*) AS total,
    count(*) FILTER (WHERE retired_at_launch_id IS NULL AND gone_at IS NULL) AS kept FROM entry`).get());
  eq(`${counts.total} ${counts.kept} ${rows.api_v1_entry.length}`, '7 5 5', 'api_v1_entry has a row for each of the 5 entries that are neither retired nor gone, of 7');
  eq(json(rows.api_v1_entry.map((row) => row.entry_id)), json([1, 2, 3, 5, 6]), '...and leaves out the retired entry b-backlog-4 and the gone entry b-backlog-6');
  for (const [view, table] of Object.entries(VIEWS).filter(([view]) => view !== 'api_v1_entry')) {
    const tableRows = raw(storePath, (db) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n);
    eq(rows[view].length, tableRows, `${view} has as many rows as ${table} (${tableRows}), the rows of a retired and of a gone entry included`);
  }
}

section('api_v1_entry holds its parents, its own fields, its newest revision, its first path, its three links and its counts');
{
  eq(json(byId('api_v1_entry', 'entry_id', 1)), json({ entry_id: 1, entry_key: 'b-backlog-1', original_key: 'b-backlog-old-1', ...P_ONE,
    plan_id: 2, plan_name: 'backlog-one', plan_kind: 'backlog', block_id: 3, block_key: 'b-backlog',
    ...entryOwn({ status: 'fixed', decision: 'ACTIONABLE', kind: 'defect', source_ref: 'run-a', topic: 'store', severity: 'high', priority: 'high',
      size: 'small', lens: 'correctness', theme: 'views', loc: 12, branch: 'aipg-unfinished/rich', keys_json: '["k-1"]' }),
    created_at: iso(T + 1), revision_count: 3, newest_entry_revision_id: 11, title: 'Rich, rev 3', what_text: 'what of Rich, rev 3',
    fix_text: 'fix of Rich, rev 3', file_path: 'tools/early.mjs', line_from: 3, line_to: null, file_count: 2,
    writer_case: 'linked', writer_unit_id: 1, writer_unit_key: 'u-a', writer_launch_id: 1, writer_launch_n: 1, writer_run_id: 1,
    writer_run_key: 'run-a', held_case: 'linked', held_for_block_id: 1, held_for_block_key: 'b-one', held_for_plan_id: 1,
    held_for_plan_name: 'plan-one', hold_note: 'waits for b-one', closed_by_case: 'linked', closed_by_round_id: 1, closed_by_round_n: 3,
    closed_by_unit_id: 2, closed_by_unit_key: 'u-b', closed_by_launch_id: 2, closed_by_launch_n: 2, closed_by_run_id: 1,
    closed_by_run_key: 'run-a', closed_by_note: 'closed in round 3', note_count: 2, origin_count: 2, pull_count: 2, link_count: 2 }),
  'the rich entry holds its newest revision, its first path, its linked writer, hold and close, and counts each child once');
  eq(json(byId('api_v1_entry', 'entry_id', 2)), json({ entry_id: 2, entry_key: 'b-backlog-2', original_key: null, ...P_ONE,
    plan_id: 2, plan_name: 'backlog-one', plan_kind: 'backlog', block_id: 3, block_key: 'b-backlog',
    ...entryOwn({ status: 'open', decision: 'NEEDS_USER', kind: 'cleanup' }), created_at: iso(T + 2), revision_count: 1,
    newest_entry_revision_id: 20, title: 'Bare', what_text: 'what of Bare', fix_text: null, file_path: null, line_from: null, line_to: null,
    file_count: 0, writer_case: 'none', ...NO_WRITER, held_case: 'none', ...NO_HOLD, hold_note: null, closed_by_case: 'none', ...NO_CLOSE,
    closed_by_note: null, note_count: 0, origin_count: 0, pull_count: 0, link_count: 0 }),
  'an entry with no fix text, no path, no note and every link case none has one row with null fix and link columns and counts of 0');
  eq(json(byId('api_v1_entry', 'entry_id', 3)), json({ entry_id: 3, entry_key: 'b-backlog-3', original_key: null, ...P_ONE,
    plan_id: 2, plan_name: 'backlog-one', plan_kind: 'backlog', block_id: 3, block_key: 'b-backlog',
    ...entryOwn({ status: 'needs-attention', decision: 'DEFER', kind: 'enhancement', source: 'enhance', impact: 'moderate', is_placeholder: 1 }),
    created_at: iso(T + 3), revision_count: 1, newest_entry_revision_id: 30, title: 'Unresolved', what_text: 'what of Unresolved',
    fix_text: 'fix of Unresolved', file_path: null, line_from: null, line_to: null, file_count: 0, writer_case: 'unresolved', ...NO_WRITER,
    held_case: 'unresolved', ...NO_HOLD, hold_note: 'hold unresolved', closed_by_case: 'unresolved', ...NO_CLOSE,
    closed_by_note: 'close unresolved', note_count: 0, origin_count: 0, pull_count: 1, link_count: 2 }),
  'an entry with every link case unresolved has null link columns and keeps its hold and close notes');
  eq(json(byId('api_v1_entry', 'entry_id', 5)), json({ entry_id: 5, entry_key: 'b-other-1', original_key: null, ...P_TWO,
    plan_id: 3, plan_name: 'plan-two', plan_kind: 'authored', block_id: 4, block_key: 'b-other',
    ...entryOwn({ status: 'open', decision: 'ACTIONABLE', kind: 'feature', impact: 'high' }), created_at: iso(T + 5), revision_count: 1,
    newest_entry_revision_id: 50, title: 'Other', what_text: 'what of Other', fix_text: 'fix of Other', file_path: 'src/other.mjs',
    line_from: null, line_to: null, file_count: 1, writer_case: 'none', ...NO_WRITER, held_case: 'none', ...NO_HOLD, hold_note: null,
    closed_by_case: 'none', ...NO_CLOSE, closed_by_note: null, note_count: 0, origin_count: 0, pull_count: 1, link_count: 0 }),
  'an entry of the second project holds its project, its plan and its one path');
  eq(json(byId('api_v1_entry', 'entry_id', 6)), json({ entry_id: 6, entry_key: 'b-backlog-5', original_key: null, ...P_ONE,
    plan_id: 2, plan_name: 'backlog-one', plan_kind: 'backlog', block_id: 3, block_key: 'b-backlog',
    ...entryOwn({ status: 'open', decision: 'ACTIONABLE', kind: 'defect' }), created_at: iso(T + 6), revision_count: 0,
    newest_entry_revision_id: null, title: null, what_text: null, fix_text: null, file_path: null, line_from: null, line_to: null,
    file_count: 0, writer_case: 'none', ...NO_WRITER, held_case: 'none', ...NO_HOLD, hold_note: null, closed_by_case: 'none', ...NO_CLOSE,
    closed_by_note: null, note_count: 0, origin_count: 0, pull_count: 0, link_count: 0 }),
  'an entry with no revision has one row with a revision_count of 0 and null revision and text columns');
}

section('the text columns of api_v1_entry hold the text of the newest revision, and its path columns the lowest position');
{
  const rich = byId('api_v1_entry', 'entry_id', 1);
  eq(`${rich.newest_entry_revision_id} ${rich.title}`, '11 Rich, rev 3', 'the newest revision is the one with the highest n, not the highest entry_revision_id 12');
  eq(`${rich.what_text} | ${rich.fix_text}`, 'what of Rich, rev 3 | fix of Rich, rev 3', '...and what_text and fix_text are the text of its bodies');
  eq(`${rich.file_path} ${rich.line_from} ${rich.line_to}`, 'tools/early.mjs 3 null', 'the first path is the entry_file row with the lowest position, not the higher one');
}

section('link_count counts each entry_link row whose from end or to end is the entry once, and a link to itself once');
{
  eq(byId('api_v1_entry', 'entry_id', 3).link_count, 2, 'b-backlog-3, the to end of one link and both ends of another, has a link_count of 2');
  eq(byId('api_v1_entry', 'entry_id', 1).link_count, 2, 'b-backlog-1, the from end of one link and the to end of another, has a link_count of 2');
}

section('api_v1_entry_note holds one row per note with its entry, plan, block and project, its own fields and its text');
{
  const note = (id, entryId, entryKey, retired, gone, kind, actor, text) => ({ entry_note_id: id, entry_id: entryId, entry_key: entryKey,
    ...BACKLOG, ...P_ONE, entry_is_retired: retired, entry_is_gone: gone, kind, actor, text, created_at: iso(T + 10 + id) });
  eq(json(rows.api_v1_entry_note), json([
    note(1, 1, 'b-backlog-1', 0, 0, 'triage', 'operator', 'note one'),
    note(2, 1, 'b-backlog-1', 0, 0, 'comment', 'agent', 'note two'),
    note(3, 4, 'b-backlog-4', 1, 0, 'triage', 'owner', 'retired note'),
    note(4, 7, 'b-backlog-6', 0, 1, 'comment', 'agent', 'gone note'),
  ]), 'each note has one row, the note of the retired entry reads entry_is_retired 1, and that of the gone entry entry_is_gone 1');
}

section('api_v1_entry_origin holds one row per origin with its entry, its origin block and plan, and its parked unit');
{
  const origin = (id, entryId, entryKey, retired, gone, fields) => ({ entry_origin_id: id, entry_id: entryId, entry_key: entryKey, ...BACKLOG,
    ...P_ONE, entry_is_retired: retired, entry_is_gone: gone, ...fields, created_at: iso(T + 20 + id) });
  const noBlock = { origin_block_id: null, origin_block_key: null, origin_plan_id: null, origin_plan_name: null };
  const noParked = { parked_unit_id: null, parked_unit_key: null, parked_launch_id: null, parked_launch_n: null, parked_run_id: null,
    parked_run_key: null };
  eq(json(rows.api_v1_entry_origin), json([
    origin(1, 1, 'b-backlog-1', 0, 0, { origin_case: 'linked', origin_text: 'parked from b-two', origin_block_id: 2, origin_block_key: 'b-two',
      origin_plan_id: 1, origin_plan_name: 'plan-one', parked_unit_id: 1, parked_unit_key: 'u-a', parked_launch_id: 1, parked_launch_n: 1,
      parked_run_id: 1, parked_run_key: 'run-a' }),
    origin(2, 1, 'b-backlog-1', 0, 0, { origin_case: 'unresolved', origin_text: 'from a lost run', ...noBlock, ...noParked }),
    origin(3, 4, 'b-backlog-4', 1, 0, { origin_case: 'none', origin_text: null, ...noBlock, parked_unit_id: 2, parked_unit_key: 'u-b',
      parked_launch_id: 2, parked_launch_n: 2, parked_run_id: 1, parked_run_key: 'run-a' }),
    origin(4, 7, 'b-backlog-6', 0, 1, { origin_case: 'none', origin_text: null, ...noBlock, ...noParked }),
  ]), 'a linked origin holds its block, plan, parked unit and time, an unresolved one null link columns, and the origins of the retired and the gone entry their flags');
}

section('api_v1_entry_link holds one row per link with the project of its from end and both ends');
{
  const end = (side, id, key, retired, gone) => ({ [`${side}_entry_id`]: id, [`${side}_entry_key`]: key, [`${side}_plan_id`]: 2,
    [`${side}_plan_name`]: 'backlog-one', [`${side}_block_id`]: 3, [`${side}_block_key`]: 'b-backlog', [`${side}_entry_is_retired`]: retired,
    [`${side}_entry_is_gone`]: gone });
  eq(json(rows.api_v1_entry_link), json([
    { kind: 'reopens', ...P_ONE, ...end('from', 1, 'b-backlog-1', 0, 0), ...end('to', 3, 'b-backlog-3', 0, 0) },
    { kind: 'duplicate-of', ...P_ONE, ...end('from', 3, 'b-backlog-3', 0, 0), ...end('to', 3, 'b-backlog-3', 0, 0) },
    { kind: 'supersedes', ...P_ONE, ...end('from', 4, 'b-backlog-4', 1, 0), ...end('to', 1, 'b-backlog-1', 0, 0) },
    { kind: 'supersedes', ...P_ONE, ...end('from', 4, 'b-backlog-4', 1, 0), ...end('to', 7, 'b-backlog-6', 0, 1) },
    { kind: 'reopens', ...P_ONE, ...end('from', 7, 'b-backlog-6', 0, 1), ...end('to', 4, 'b-backlog-4', 1, 0) },
  ]), 'each link has one row, a link of one entry to itself included, a retired end reads its _entry_is_retired 1 and a gone end its _entry_is_gone 1');
}

section('api_v1_unit_entry holds one row per unit, entry and via, with the unit\'s launch, run and project and the entry\'s revision');
{
  const unit = (id, key, launchId, launchN, runId, runKey, project) => ({ unit_id: id, unit_key: key, launch_id: launchId, launch_n: launchN,
    run_id: runId, run_key: runKey, ...project });
  const uA = unit(1, 'u-a', 1, 1, 1, 'run-a', P_ONE);
  const uB = unit(2, 'u-b', 2, 2, 1, 'run-a', P_ONE);
  const pulled = (entryId, entryKey, retired, gone) => ({ entry_id: entryId, entry_key: entryKey, ...BACKLOG, entry_is_retired: retired,
    entry_is_gone: gone });
  eq(json(rows.api_v1_unit_entry), json([
    { ...uA, ...pulled(1, 'b-backlog-1', 0, 0), via: 'block', entry_revision_id: 11, entry_revision_n: 3 },
    { ...uA, ...pulled(3, 'b-backlog-3', 0, 0), via: 'pulled', entry_revision_id: 30, entry_revision_n: 1 },
    { ...uA, ...pulled(7, 'b-backlog-6', 0, 1), via: 'pulled', entry_revision_id: 70, entry_revision_n: 1 },
    { ...uB, ...pulled(1, 'b-backlog-1', 0, 0), via: 'pulled', entry_revision_id: 10, entry_revision_n: 1 },
    { ...uB, ...pulled(4, 'b-backlog-4', 1, 0), via: 'pulled', entry_revision_id: 40, entry_revision_n: 1 },
    { ...unit(3, 'u-c', 3, 1, 2, 'run-b', P_TWO), entry_id: 5, entry_key: 'b-other-1', plan_id: 3, plan_name: 'plan-two', block_id: 4,
      block_key: 'b-other', entry_is_retired: 0, entry_is_gone: 0, via: 'block', entry_revision_id: 50, entry_revision_n: 1 },
  ]), 'a unit that took three entries has three rows, an entry two units took has two rows, each row holds the revision it took, and the pulls of the retired and the gone entry their flags');
}

section('a link and a pull that cross two projects take the project of the from end and of the unit');
{
  // check reports a link or a pull across two projects, so these rows live in a store of their own.
  const cross = seededRoot();
  const db = storeDb.openStore(cross.storePath);
  try {
    storeDb.withWrite(db, (d) => {
      insert(d, 'entry_link', { from_entry_id: 5, to_entry_id: 1, kind: 'reopens' });
      insert(d, 'unit_entry', { unit_id: 3, entry_id: 2, via: 'pulled', entry_revision_id: 20 });
    });
  } finally {
    db.close();
  }
  const link = rowsOf(cross.storePath, 'api_v1_entry_link').find((row) => row.from_entry_id === 5);
  eq(json(link), json({ kind: 'reopens', ...P_TWO, from_entry_id: 5, from_entry_key: 'b-other-1', from_plan_id: 3, from_plan_name: 'plan-two',
    from_block_id: 4, from_block_key: 'b-other', from_entry_is_retired: 0, from_entry_is_gone: 0, to_entry_id: 1, to_entry_key: 'b-backlog-1',
    to_plan_id: 2, to_plan_name: 'backlog-one', to_block_id: 3, to_block_key: 'b-backlog', to_entry_is_retired: 0, to_entry_is_gone: 0 }),
  'a link from p-two to p-one holds p-two and the plan and block of each end');
  const pull = rowsOf(cross.storePath, 'api_v1_unit_entry').find((row) => row.unit_id === 3 && row.entry_id === 2);
  eq(json(pull), json({ unit_id: 3, unit_key: 'u-c', launch_id: 3, launch_n: 1, run_id: 2, run_key: 'run-b', ...P_TWO, entry_id: 2,
    entry_key: 'b-backlog-2', ...BACKLOG, entry_is_retired: 0, entry_is_gone: 0, via: 'pulled', entry_revision_id: 20, entry_revision_n: 1 }),
  'a pull of a p-one entry by a p-two unit holds p-two and the entry\'s plan and block');
}

section('the seeded store dumps and loads with equal rows, and the five entry views read the same');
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
