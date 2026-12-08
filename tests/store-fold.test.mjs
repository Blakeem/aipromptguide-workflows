// tools/store-fold.mjs: the fold of the status edits of ended runs into the store plans of a root in store mode, its
// holds and their clear, its ledger pass, and the verb `store-admin.mjs fold`. Each case runs on a root under
// os.tmpdir() with a store and a marker, with run records written as tests/store-ingest.test.mjs writes them, and ends
// with a store that passes check.
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import {
  END, MTIME, OTHER, REPO, T, block, fixBlock, head, planText, raw, record, removeTempFolders, rows, statusEdit, storeRoot, tempFolder,
  writeAt, writeRun,
} from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const fold = await load('tools/store-fold.mjs');
const admin = await load('tools/store-admin.mjs');
const plan = await load('tools/store-plan.mjs');
const edit = await load('tools/plan-edit.mjs');
const grammar = await load('tools/plan-block.mjs');
const storeDb = await load('tools/store-db.mjs');
const mode = await load('tools/store-mode.mjs');
const importer = await load('tools/store-import.mjs');

const CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
const FOLDS = foldsCase(process.platform);
// The time each fold and ingest of this file runs at, later than every run's end.
const NOW = T + 9_000_000;

const json = (value) => JSON.stringify(value);
const slashed = (text) => text.replace(/\\/g, '/');
const iso = (ms) => new Date(ms).toISOString();

eq(fold.loadError?.message ?? null, null, 'tools/store-fold.mjs loads');

const checkLines = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
function allRows(root) {
  return raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
    .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => json(r)).sort().join(' | ')}`).join('\n'));
}

/** A plan file under plans/ that a first load put into the store, as its path. */
function storePlan(s, name, ids = ['a1', 'a2', 'a3'], { synced = null, project = REPO, mtime = MTIME } = {}) {
  const file = writeAt(s.root, `plans/${name}.md`, planText(ids, synced), mtime);
  plan.firstLoad(s.root, file, project, { now: T });
  return file;
}

/** What foldRoot returns, or the error it throws, so a broken case fails its own assertions. */
function doFold(s) {
  try { return fold.foldRoot(s.root, { configDir: s.config, now: NOW }); } catch (err) { return err; }
}

const linesOf = (result) => (result instanceof Error ? [result.message] : result);
const statusesOf = (root, file) => Object.fromEntries(rows(root, 'SELECT b.key, b.status FROM block b JOIN plan p USING (plan_id) WHERE p.working_path = ? ORDER BY b.key', file)
  .map((row) => [row.key, row.status]));
const editRows = (root) => rows(root, `SELECT w.wf_id, e.ordinal, b.key, e.value, e.applied_at, e.skipped_reason FROM status_edit e
    JOIN workflow_run w ON w.workflow_run_id = e.workflow_run_id JOIN block b ON b.block_id = e.subject_id ORDER BY w.wf_id, e.ordinal`)
  .map((r) => `${r.wf_id}:${r.ordinal}:${r.key}:${r.value}:${r.applied_at === null ? '-' : 'applied'}:${r.skipped_reason ?? '-'}`).join(',');
const foldedAt = (root, wfId) => rows(root, 'SELECT folded_at FROM workflow_run WHERE wf_id = ?', wfId)[0]?.folded_at;
const holdRows = (root) => rows(root, 'SELECT w.wf_id, h.plan_path, h.unread_text, h.cleared_at FROM fold_hold h JOIN workflow_run w ON w.workflow_run_id = h.workflow_run_id ORDER BY h.fold_hold_id');

/** The block statuses foldRecords of plan-edit.mjs gives the plan file text `text` from the records. */
function fileFoldStatuses(file, text, records) {
  const parsed = { path: file, text, blocks: grammar.validate(grammar.parseBlocks(text), file) };
  const folded = edit.foldRecords(parsed, records.map(([wfId, rec]) => edit.runRecordOf({ ...rec, runId: wfId }, wfId)), () => {});
  return Object.fromEntries(folded.blocks.map((b) => [b.id, edit.blockStatus(b)]));
}

function cli(args, env = {}) {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

if (!fold.loadError) {

section('a run that sets a block done: its status, event, status_edit row, folded_at and working file, and a second fold changes nothing');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  writeRun(s.config, 'wf_1', { record: record(s, { edits: [statusEdit(file, 'a1')] }) });
  const lines = linesOf(doFold(s));
  eq(lines.join(' | '), '', 'the fold prints no line for an edit it applies');
  eq(json(statusesOf(s.root, file)), json({ a1: 'done', a2: 'todo', a3: 'todo' }), 'the block takes the status the run set');
  const events = rows(s.root, `SELECT e.old_value, e.new_value, e.actor, e.effective_at, w.wf_id FROM status_event e JOIN block b ON b.block_id = e.subject_id
    LEFT JOIN workflow_run w ON w.workflow_run_id = e.cause_workflow_run_id WHERE e.subject_table = 'block' AND b.key = 'a1' ORDER BY e.status_event_id`);
  eq(events.map((e) => `${e.old_value}>${e.new_value}:${e.actor}@${e.effective_at}:${e.wf_id}`).join(','), `null>todo:import@${MTIME}:null,todo>done:engine@${END}:wf_1`,
    '...with an engine event caused by the run and effective at its end');
  eq(editRows(s.root), 'wf_1:0:a1:done:applied:-', '...and one applied status_edit row');
  eq(foldedAt(s.root, 'wf_1'), NOW, '...and the run is marked folded');
  ok(readFileSync(file, 'utf8').includes('## Plan: a1 - Title of a1\nmode: feature\ngate: green\nstatus: done\n'), '...and the write-back puts the status into the working file');
  eq(checkLines(s.root), '', '...and the store passes check');

  const before = allRows(s.root);
  const fileBefore = readFileSync(file, 'utf8');
  eq(linesOf(doFold(s)).join(' | '), '', 'a second fold prints no line');
  ok(allRows(s.root) === before && readFileSync(file, 'utf8') === fileBefore, '...and changes no row and no file');

  writeRun(s.config, 'wf_2', { record: record(s, { runId: 'run-b', end: END + 1_000, edits: [statusEdit(file, 'a1', null)] }) });
  doFold(s);
  eq(`${statusesOf(s.root, file).a1}:${editRows(s.root)}`, 'todo:wf_1:0:a1:done:applied:-,wf_2:0:a1:null:applied:-', 'an edit whose value is null sets the status todo and keeps the null value');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('the synced: value of the plan file: none, older than the run end, equal to it and newer, each as foldRecords gives it');
{
  for (const [label, synced, applied] of [['none', null, true], ['older', END - 1, true], ['equal', END, false], ['newer', END + 1, false]]) {
    const s = storeRoot();
    const file = storePlan(s, 'alpha', ['a1', 'a2'], { synced });
    const text = readFileSync(file, 'utf8');
    const rec = record(s, { edits: [statusEdit(file, 'a1'), statusEdit(file, 'a2', 'skip')] });
    writeRun(s.config, 'wf_s', { record: rec });
    eq(linesOf(doFold(s)).join(' | '), '', `${label}: the fold prints no line`);
    eq(json(statusesOf(s.root, file)), json(fileFoldStatuses(file, text, [['wf_s', rec]])), `${label}: the store statuses equal what foldRecords gives the file`);
    eq(editRows(s.root), applied ? 'wf_s:0:a1:done:applied:-,wf_s:1:a2:skip:applied:-' : 'wf_s:0:a1:done:-:file-fold,wf_s:1:a2:skip:-:file-fold',
      `${label}: the status_edit rows are ${applied ? 'applied' : 'skipped as applied by the file fold'}`);
    eq(checkLines(s.root), '', `${label}: the store passes check`);
  }
}

section('an import event later than the run end leaves the edit applied, as the newest event');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha', ['a1'], { mtime: END + 5_000 });
  writeRun(s.config, 'wf_1', { record: record(s, { edits: [statusEdit(file, 'a1')] }) });
  doFold(s);
  eq(statusesOf(s.root, file).a1, 'done', 'the edit is applied');
  eq(rows(s.root, "SELECT effective_at FROM status_event WHERE actor = 'engine'")[0]?.effective_at, END + 5_000, '...with an event dated at the import event, so it is the newest');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('two runs that arrive out of end order, and a status set by hand before and after a run ended');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  const text = readFileSync(file, 'utf8');
  const late = record(s, { runId: 'run-l', end: END + 1_000, edits: [statusEdit(file, 'a1')] });
  const early = record(s, { runId: 'run-e', end: END, edits: [statusEdit(file, 'a1', 'skip')] });
  writeRun(s.config, 'wf_late', { record: late });
  doFold(s);
  writeRun(s.config, 'wf_early', { record: early });
  const lines = linesOf(doFold(s));
  eq(statusesOf(s.root, file).a1, 'done', 'the run that ended later keeps its status');
  eq(statusesOf(s.root, file).a1, fileFoldStatuses(file, text, [['wf_early', early], ['wf_late', late]]).a1, '...as foldRecords gives it');
  ok(lines.some((line) => line === `wf_early leaves block a1 of ${file} at done, since the workflow run wf_late, which ended at ${iso(END + 1_000)}, after the run ended at ${iso(END)}, set it`),
    `...and the earlier run prints the later event (${lines.join(' | ')})`);
  eq(editRows(s.root), 'wf_early:0:a1:skip:-:later-event,wf_late:0:a1:done:applied:-', '...and its status_edit row is skipped');
  eq(checkLines(s.root), '', '...and the store passes check');

  plan.setStatus(s.root, file, 'a2', 'skip', { now: END + 5_000 });
  plan.setStatus(s.root, file, 'a3', 'skip', { now: END + 15_000 });
  writeRun(s.config, 'wf_hand', { record: record(s, { runId: 'run-h', end: END + 10_000, edits: [statusEdit(file, 'a2'), statusEdit(file, 'a3')] }) });
  const handLines = linesOf(doFold(s));
  eq(json(statusesOf(s.root, file)), json({ a1: 'done', a2: 'done', a3: 'skip' }), 'a status set by hand before the run ended is replaced, and one set after it stands');
  ok(handLines.includes(`wf_hand sets block a2 of ${file} to done in the place of skip, which the operator set at ${iso(END + 5_000)}`), `...with a line for the replaced status (${handLines.join(' | ')})`);
  ok(handLines.includes(`wf_hand leaves block a3 of ${file} at skip, since the operator set it at ${iso(END + 15_000)}, after the run ended at ${iso(END + 10_000)}`), '...and one for the status that stands');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('a replayed run whose new record orders its edits another way and leaves one block out');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  writeRun(s.config, 'wf_r', { record: record(s, { edits: [statusEdit(file, 'a1'), statusEdit(file, 'a2'), statusEdit(file, 'a3')] }) });
  doFold(s);
  const replay = record(s, { end: END + 1_000, edits: [statusEdit(file, 'a3', 'skip'), statusEdit(file, 'a1')] });
  writeRun(s.config, 'wf_r', { record: replay });
  admin.ingestStore(s.root, { configDir: s.config, now: NOW });
  eq(foldedAt(s.root, 'wf_r'), null, 'the ingest of the changed record clears folded_at');
  eq(linesOf(doFold(s)).join(' | '), '', 'the fold prints no line');
  eq(json(statusesOf(s.root, file)), json({ a1: 'done', a2: 'done', a3: 'skip' }), 'the replay sets its blocks, and the block it leaves out keeps its status');
  eq(editRows(s.root), 'wf_r:0:a3:skip:applied:-,wf_r:1:a1:done:applied:-', '...and the run holds the status_edit rows of its new record alone');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('two workflow runs of one launch that edit one block share one status_edit row');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  writeRun(s.config, 'wf_x', { record: record(s, { edits: [statusEdit(file, 'a1')] }) });
  writeRun(s.config, 'wf_y', { record: record(s, { end: END + 1_000, edits: [statusEdit(file, 'a1', 'skip')] }) });
  doFold(s);
  eq(rows(s.root, 'SELECT count(DISTINCT launch_id) AS n FROM workflow_run')[0].n, 1, 'both runs are in one launch');
  eq(editRows(s.root), 'wf_y:0:a1:skip:applied:-', 'the later run takes the place of the row of the earlier one');
  eq(statusesOf(s.root, file).a1, 'skip', '...and the block takes its status');
  eq(checkLines(s.root), '', '...and the store passes check');

  const s2 = storeRoot();
  const file2 = storePlan(s2, 'alpha');
  writeRun(s2.config, 'wf_y', { record: record(s2, { end: END + 1_000, edits: [statusEdit(file2, 'a1', 'skip')] }) });
  doFold(s2);
  writeRun(s2.config, 'wf_x', { record: record(s2, { edits: [statusEdit(file2, 'a1')] }) });
  doFold(s2);
  eq(editRows(s2.root), 'wf_y:0:a1:skip:applied:-', 'a run of the launch that ended earlier and is folded later leaves the row of the later run');
  eq(statusesOf(s2.root, file2).a1, 'skip', '...and the block keeps the status of the later run');
  eq(checkLines(s2.root), '', '...and the store passes check');
}

section('a replayed run leaves the status of a run that ended at the same time and comes after it in fold order');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  writeRun(s.config, 'wf_tie_a', { record: record(s, { runId: 'run-a', edits: [statusEdit(file, 'a1')] }) });
  doFold(s);
  writeRun(s.config, 'wf_tie_b', { record: record(s, { runId: 'run-b', edits: [statusEdit(file, 'a1', 'skip')] }) });
  doFold(s);
  writeRun(s.config, 'wf_tie_a', { record: record(s, { runId: 'run-a', edits: [statusEdit(file, 'a1'), statusEdit(file, 'a2')] }) });
  const lines = linesOf(doFold(s));
  eq(json(statusesOf(s.root, file)), json({ a1: 'skip', a2: 'done', a3: 'todo' }), 'the replay leaves the block the later run in fold order set, and sets another block');
  ok(lines.includes(`wf_tie_a leaves block a1 of ${file} at skip, since the workflow run wf_tie_b, which ended at ${iso(END)}, when the run ended too, and comes after it in fold order, set it`),
    `...and prints the later event (${lines.join(' | ')})`);
  eq(editRows(s.root), 'wf_tie_a:0:a1:done:-:later-event,wf_tie_a:1:a2:done:applied:-,wf_tie_b:0:a1:skip:applied:-', '...and its status_edit row of the block is skipped');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('a fold that listed a run another fold has since folded leaves that run as it is');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  writeRun(s.config, 'wf_1', { record: record(s, { runId: 'run-a', edits: [statusEdit(file, 'a1')] }) });
  writeRun(s.config, 'wf_2', { record: record(s, { runId: 'run-b', end: END + 1_000, edits: [statusEdit(file, 'a1', 'skip')] }) });
  admin.ingestStore(s.root, { configDir: s.config, now: NOW });
  const listed = rows(s.root, 'SELECT workflow_run_id, wf_id FROM workflow_run ORDER BY ended_at, workflow_run_id');
  doFold(s);
  const before = allRows(s.root);
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  // The connection of a fold whose list of unfolded runs was read before the other fold ran.
  const lagging = new Proxy(conn, {
    get: (target, key) => {
      if (key === 'prepare') return (sql) => (sql.includes('folded_at IS NULL ORDER BY') ? { all: () => listed } : target.prepare(sql));
      return typeof target[key] === 'function' ? target[key].bind(target) : target[key];
    },
  });
  let result = null;
  try { result = fold.foldStore(lagging, s.root, { now: NOW + 1 }); } catch (err) { result = err.message; } finally { conn.close(); }
  eq(json(result), json({ lines: [], changedPlans: [] }), 'the fold prints no line and changes no plan');
  ok(allRows(s.root) === before, '...and changes no row');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('a run whose transcript holds a fault is stored with its fault and no call, its edits are applied, and the fault gone writes the calls');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  const agents = [{ id: 'g1', index: 1, label: 'develop a1 r1' }];
  const folder = writeRun(s.config, 'wf_f', { record: record(s, { edits: [statusEdit(file, 'a1')] }), agents });
  appendFileSync(join(folder, 'agent-g1.jsonl'), 'not json\n');
  const lines = linesOf(doFold(s));
  ok(lines.some((line) => /^wf_f fault recorded: .*agent-g1\.jsonl line 2: is not a JSON object$/.test(line)), `the fold prints the ingest line of the fault (${lines.join(' | ')})`);
  ok(/agent-g1\.jsonl line 2/.test(rows(s.root, 'SELECT ingest_fault FROM workflow_run')[0]?.ingest_fault ?? ''), '...and the row holds the fault');
  eq(rows(s.root, 'SELECT (SELECT count(*) FROM agent_call) + (SELECT count(*) FROM agent_execution) AS n')[0].n, 0, '...and no call or execution row');
  eq(statusesOf(s.root, file).a1, 'done', '...and the edit is applied');

  writeRun(s.config, 'wf_f', { record: record(s, { end: END + 1_000, edits: [statusEdit(file, 'a1'), statusEdit(file, 'a2')] }), agents });
  appendFileSync(join(folder, 'agent-g1.jsonl'), 'not json\n');
  const changed = admin.ingestStore(s.root, { configDir: s.config, now: NOW });
  eq(changed.counts?.['fault recorded'], 1, 'a changed record with the fault still there counts as fault recorded');
  eq(foldedAt(s.root, 'wf_f'), null, '...and clears folded_at');
  doFold(s);
  eq(statusesOf(s.root, file).a2, 'done', '...so the fold applies its new edit');

  writeRun(s.config, 'wf_f', { record: record(s, { end: END + 1_000, edits: [statusEdit(file, 'a1'), statusEdit(file, 'a2')] }), agents });
  const cleared = admin.ingestStore(s.root, { configDir: s.config, now: NOW });
  eq(cleared.counts?.updated, 1, 'with the fault gone the run is updated');
  eq(rows(s.root, 'SELECT ingest_fault FROM workflow_run')[0]?.ingest_fault, null, '...its fault is cleared');
  eq(rows(s.root, 'SELECT count(*) AS n FROM agent_execution')[0].n, 1, '...and its execution is written');
  eq(foldedAt(s.root, 'wf_f'), NOW, '...and an unchanged record keeps folded_at');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('a cut status line that names plan a holds a, a readable edit of b applies, and --clear closes the hold');
{
  const s = storeRoot();
  const fileA = storePlan(s, 'a', ['a1', 'a2']);
  const fileB = storePlan(s, 'b', ['b1']);
  const cut = `status-sync [{"planPath":${json(fileA)},"id":"a2",\n\n... [500 characters truncated] ...\n\n"key":"status","value":"done"}]`;
  const readable = `status-sync ${json([statusEdit(fileA, 'a1'), statusEdit(fileB, 'b1')])}`;
  writeRun(s.config, 'wf_cut', { record: record(s, { status: 'failed', logs: [cut, readable] }) });
  const lines = linesOf(doFold(s));
  eq(json([statusesOf(s.root, fileA), statusesOf(s.root, fileB)]), json([{ a1: 'todo', a2: 'todo' }, { b1: 'done' }]), 'plan b takes its edit, and plan a takes none');
  const holds = holdRows(s.root);
  eq(holds.map((h) => `${h.wf_id}:${h.plan_path}:${h.cleared_at}`).join(','), `wf_cut:${fileA}:null`, '...and plan a gets one open hold');
  eq(holds[0]?.unread_text, cut, '...with the text of the cut line');
  ok(lines.some((line) => line.startsWith(`wf_cut holds ${fileA}, since 1 status item(s) of the run that name it cannot be read`)), `...and one line (${lines.join(' | ')})`);
  ok(lines.some((line) => line.endsWith(`then run node tools/store-admin.mjs fold --root "${s.root}" --clear wf_cut "${fileA}"`)), '...which names the runnable clear command with the root');
  eq(checkLines(s.root), '', '...and the store passes check');

  const recut = cut.replace('"id":"a2"', '"id":"a1"');
  writeRun(s.config, 'wf_cut', { record: record(s, { end: END + 1_000, status: 'failed', logs: [recut, readable] }) });
  doFold(s);
  eq(holdRows(s.root).map((h) => h.unread_text).join(','), recut, 'a fold of the changed record keeps one open hold and sets its text');

  const clear = cli(['fold', '--root', s.root, '--clear', 'wf_cut', fileA]);
  eq(clear.code, 0, `fold --clear exits 0 (${clear.stderr.trim()})`);
  eq(raw(s.root, (db) => fold.openHolds(db, fileA).length), 0, '...and the hold is no longer open');
  const again = cli(['fold', '--root', s.root, '--clear', 'wf_cut', fileA]);
  ok(again.code === 1 && /holds no open hold of the workflow run wf_cut/.test(again.stderr), `...and a second clear is refused (${again.stderr.trim()})`);
  ok(cli(['fold', '--root', s.root, '--clear', 'wf_none', fileA]).code === 1, '...as is a clear of a run the store lacks');

  const s2 = storeRoot();
  const syncedA = storePlan(s2, 'a', ['a1', 'a2'], { synced: END + 1 });
  const cut2 = cut.replace(json(fileA), json(syncedA));
  writeRun(s2.config, 'wf_cut', { record: record(s2, { status: 'failed', logs: [cut2] }) });
  doFold(s2);
  eq(holdRows(s2.root).length, 0, 'the same record when it ended before the plan\'s synced: value holds nothing');
  eq(checkLines(s.root) + checkLines(s2.root), '', '...and both stores pass check');
}

section('a replayed run whose new record holds no unread item for a held plan clears that hold and applies its edit');
{
  const s = storeRoot();
  const fileA = storePlan(s, 'a', ['a1', 'a2']);
  const cut = `status-sync [{"planPath":${json(fileA)},"id":"a2",\n\n... [500 characters truncated] ...\n\n"key":"status","value":"done"}]`;
  writeRun(s.config, 'wf_cut', { record: record(s, { status: 'failed', logs: [cut] }) });
  doFold(s);
  eq(holdRows(s.root).map((h) => String(h.cleared_at)).join(','), 'null', 'the cut record opens one hold');
  writeRun(s.config, 'wf_cut', { record: record(s, { end: END + 1_000, edits: [statusEdit(fileA, 'a2')] }) });
  eq(linesOf(doFold(s)).join(' | '), '', 'the fold of the replayed record prints no line');
  eq(holdRows(s.root).map((h) => String(h.cleared_at)).join(','), String(NOW), '...and clears the hold its new record no longer holds');
  eq(statusesOf(s.root, fileA).a2, 'done', '...and applies its edit');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('a hold names each block of its plan that a run which ended later set, in either fold order');
{
  const heldThenLater = storeRoot();
  const fileA = storePlan(heldThenLater, 'a', ['a1', 'a2']);
  const cutOf = (file) => `status-sync [{"planPath":${json(file)},"id":"a1",\n\n... [500 characters truncated] ...\n\n"key":"status","value":"done"}]`;
  writeRun(heldThenLater.config, 'wf_held', { record: record(heldThenLater, { runId: 'run-h', status: 'failed', logs: [cutOf(fileA)] }) });
  writeRun(heldThenLater.config, 'wf_later', { record: record(heldThenLater, { runId: 'run-l', end: END + 1_000, edits: [statusEdit(fileA, 'a1', 'skip')] }) });
  const lines = linesOf(doFold(heldThenLater));
  eq(statusesOf(heldThenLater.root, fileA).a1, 'skip', 'the later run applies its edit of the held plan');
  ok(lines.includes(`wf_later sets block a1 of ${fileA} to skip, and wf_held, an earlier run, holds the plan, so leave the block at skip when you set the statuses of wf_held by hand`),
    `...and prints a line that names the block and the held run (${lines.join(' | ')})`);
  ok(lines.some((line) => line.startsWith('wf_held holds ') && line.includes('Set those statuses by hand, then run ')), '...while the hold, folded first, names no block');
  eq(checkLines(heldThenLater.root), '', '...and the store passes check');

  const laterThenHeld = storeRoot();
  const fileB = storePlan(laterThenHeld, 'a', ['a1', 'a2']);
  writeRun(laterThenHeld.config, 'wf_later', { record: record(laterThenHeld, { runId: 'run-l', end: END + 1_000, edits: [statusEdit(fileB, 'a1', 'skip')] }) });
  doFold(laterThenHeld);
  writeRun(laterThenHeld.config, 'wf_held', { record: record(laterThenHeld, { runId: 'run-h', status: 'failed', logs: [cutOf(fileB)] }) });
  const heldLines = linesOf(doFold(laterThenHeld));
  ok(heldLines.length === 1 && heldLines[0].includes('Set those statuses by hand, apart from block(s) a1, whose status a later run set, then run'),
    `a hold folded after the later run names the block that run set (${heldLines.join(' | ')})`);
  eq(checkLines(laterThenHeld.root), '', '...and the store passes check');
}

section('a cut status line that names a plan file the store lacks loads that file and holds it, unless its synced: value is later');
{
  const s = storeRoot();
  const newFile = writeAt(s.root, 'plans/new.md', planText(['n1', 'n2']));
  const syncedFile = writeAt(s.root, 'plans/synced.md', planText(['m1'], END + 1));
  const brokenFile = writeAt(s.root, 'plans/broken.md', `${head()}## Plan: z1 - Z\nmode: bogus\ngate: green\n\nBody.\n`);
  const cutOf = (file) => `status-sync [{"planPath":${json(file)},"id":"x1",\n\n... [500 characters truncated] ...\n\n"key":"status","value":"done"}]`;
  const readable = `status-sync ${json([statusEdit(newFile, 'n1')])}`;
  const text = readFileSync(newFile, 'utf8');
  writeRun(s.config, 'wf_cut', { record: record(s, { status: 'failed', logs: [cutOf(newFile), cutOf(syncedFile), cutOf(brokenFile), readable] }) });
  const lines = linesOf(doFold(s));
  eq(json([statusesOf(s.root, newFile), statusesOf(s.root, syncedFile)]), json([{ n1: 'todo', n2: 'todo' }, { m1: 'todo' }]),
    'both plan files are loaded as store plans, and the readable edit of the held one is not applied');
  eq(holdRows(s.root).map((h) => `${h.plan_path}:${h.unread_text === cutOf(newFile)}`).join(','), `${brokenFile}:false,${newFile}:true`,
    '...the held file gets one hold with the cut line, a file that does not parse one with the parser message, and the file synced later none');
  eq(lines.filter((line) => line.startsWith('wf_cut holds ')).length, 2, `...with one line each (${lines.join(' | ')})`);
  eq(readFileSync(newFile, 'utf8'), text, '...and the held file keeps its text');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('a cut status line and an edit that name a file under a plans/ link that does not parse open one hold at its canonical path, which --clear of the link path closes');
{
  const s = storeRoot();
  const target = `${slashed(realpathSync.native(tempFolder()))}/t`;
  mkdirSync(target);
  symlinkSync(target, `${s.root}/plans`, process.platform === 'win32' ? 'junction' : 'dir');
  const linked = writeAt(s.root, 'plans/broken.md', `${head()}## Plan: z1 - Z\nmode: bogus\ngate: green\n\nBody.\n`);
  const cut = `status-sync [{"planPath":${json(linked)},"id":"z1",\n\n... [500 characters truncated] ...\n\n"key":"status","value":"done"}]`;
  writeRun(s.config, 'wf_cut', { record: record(s, { status: 'failed', logs: [cut, `status-sync ${json([statusEdit(linked, 'z1')])}`] }) });
  const lines = linesOf(doFold(s));
  eq(holdRows(s.root).map((h) => `${h.wf_id}:${h.plan_path}:${h.cleared_at}`).join(','), `wf_cut:${target}/broken.md:null`,
    'the file gets one open hold at the canonical path under the link target');
  ok(lines.filter((line) => line.startsWith('wf_cut holds ')).length === 1 && lines.some((line) => line.endsWith(`--clear wf_cut "${target}/broken.md"`)),
    `...with one line that names the clear command with that path (${lines.join(' | ')})`);
  const cleared = (() => { try { return fold.clearHolds(s.root, 'wf_cut', linked, { now: NOW }); } catch (err) { return err; } })();
  eq(linesOf(cleared).join(' | '), `wf_cut holds ${target}/broken.md no more`, '...and a clear that names the file by its link path closes the hold');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('an edit whose plan path has no readable real path prints one line, and a write-back that fails that way stops no fold');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  const other = storePlan(s, 'beta', ['b1']);
  // A NUL character makes every platform refuse the real path, as an unreachable share makes one platform refuse it.
  const badPath = `${s.root}/plans/bad${String.fromCharCode(0)}.md`;
  raw(s.root, (db) => db.prepare('UPDATE plan SET working_path = ? WHERE working_path = ?').run(badPath, other));
  writeRun(s.config, 'wf_bad', { record: record(s, { edits: [statusEdit(badPath, 'a1'), statusEdit(badPath, 'a2'), statusEdit(file, 'a3')] }) });
  const result = doFold(s);
  const lines = linesOf(result);
  ok(!(result instanceof Error) && lines.length === 1 && lines[0].startsWith(`wf_bad edits the plan file ${badPath}, whose real path cannot be read, so no status edit of the run is applied to it: `),
    `the edits of that path print one line, and the store plan whose working path it is fails no fold (${lines.join(' | ')})`);
  eq(`${foldedAt(s.root, 'wf_bad')}:${json(statusesOf(s.root, file))}`, `${NOW}:${json({ a1: 'todo', a2: 'todo', a3: 'done' })}`, '...and the run is folded with its other edit applied');

  const cut = `status-sync [{"planPath":${json(badPath)},"id":"b1",\n\n... [500 characters truncated] ...\n\n"key":"status","value":"done"}]`;
  writeRun(s.config, 'wf_badcut', { record: record(s, { end: END + 1_000, status: 'failed', logs: [cut, `status-sync ${json([statusEdit(file, 'a2')])}`] }) });
  const cutResult = doFold(s);
  const cutLines = linesOf(cutResult);
  ok(!(cutResult instanceof Error) && cutLines.length === 1
    && cutLines[0].startsWith(`wf_badcut names in 1 status item(s) it cannot read the plan file ${badPath}, whose real path cannot be read, so no status edit of the run is applied to it: `),
  `an unread status item that names that plan prints one line and fails no fold (${cutLines.join(' | ')})`);
  eq(`${foldedAt(s.root, 'wf_badcut')}:${statusesOf(s.root, file).a2}:${holdRows(s.root).length}`, `${NOW}:done:0`, '...and the run is folded with its other edit applied and no hold');
  raw(s.root, (db) => db.prepare('UPDATE plan SET working_path = ? WHERE working_path = ?').run(other, badPath));
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('the write-back: a file that keeps its statuses prints its cause, a later fold writes a file an earlier write-back missed, and a busy store stops it');
{
  const s = storeRoot();
  const unreadable = storePlan(s, 'unreadable', ['u1']);
  const edited = storePlan(s, 'edited', ['e1']);
  const gone = storePlan(s, 'gone', ['g1']);
  const good = storePlan(s, 'good', ['o1']);
  rmSync(unreadable);
  mkdirSync(unreadable);
  appendFileSync(edited, 'An owner line.\n');
  rmSync(gone);
  writeRun(s.config, 'wf_w', { record: record(s, { edits: [statusEdit(unreadable, 'u1'), statusEdit(edited, 'e1'), statusEdit(gone, 'g1'), statusEdit(good, 'o1')] }) });
  const result = doFold(s);
  const lines = linesOf(result);
  ok(!(result instanceof Error) && lines.some((line) => line.startsWith(`cannot read the plan file ${unreadable}: `)), `a plan file that is a folder prints the read failure (${lines.join(' | ')})`);
  ok(lines.includes(`the plan file ${edited} keeps its old status lines, since its text is not the text the store last read or wrote`), '...an edited file prints its cause');
  ok(lines.includes(`the plan file ${gone} keeps its old status lines, since it does not exist`), '...as does a removed file');
  eq(lines.length, 3, '...with one line each');
  ok(readFileSync(good, 'utf8').includes('gate: green\nstatus: done\n'), '...and the plan after them is written back');
  eq(json([statusesOf(s.root, unreadable), statusesOf(s.root, edited), statusesOf(s.root, gone)]), json([{ u1: 'done' }, { e1: 'done' }, { g1: 'done' }]), '...and each store status stays set');
  eq(linesOf(doFold(s)).join(' | '), '', 'a second fold prints no line for the files the first one could not write');

  // A store status set with no write-back stands for a write-back a fold did not finish. A host config folder with no
  // run keeps ingest from writing, so the held write lock first stops the write-back.
  plan.setStatus(s.root, good, 'o1', 'skip', { now: END + 5_000 });
  const noRuns = { root: s.root, config: tempFolder() };
  const db = new DatabaseSync(join(s.root, 'aipg-store.db'));
  db.exec('BEGIN IMMEDIATE');
  let busy = null;
  try { busy = linesOf(doFold(noRuns)); } finally { db.exec('ROLLBACK'); db.close(); }
  ok(busy.some((line) => line.startsWith('the store was busy, so the write-back stopped at the plan file ')), `a busy store stops the write-back with one line (${busy.join(' | ')})`);
  ok(readFileSync(good, 'utf8').includes('gate: green\nstatus: done\n'), '...and leaves the file as it was');
  eq(linesOf(doFold(s)).join(' | '), '', 'the next fold prints no line');
  ok(readFileSync(good, 'utf8').includes('gate: green\nstatus: skip\n'), '...and writes back the file whose statuses its store status changed before');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('foldStore passes a busy store through with the lines and plans of no run');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  writeRun(s.config, 'wf_1', { record: record(s, { edits: [statusEdit(file, 'a1')] }) });
  admin.ingestStore(s.root, { configDir: s.config, now: NOW });
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  const lock = new DatabaseSync(join(s.root, 'aipg-store.db'));
  conn.exec('PRAGMA busy_timeout = 0');
  lock.exec('BEGIN IMMEDIATE');
  let err = null;
  try { fold.foldStore(conn, s.root, { now: NOW }); } catch (caught) { err = caught; } finally { lock.exec('ROLLBACK'); lock.close(); conn.close(); }
  eq(`${err?.code}:${json(err?.lines)}:${json(err?.changedPlans)}`, 'STORE_BUSY:[]:[]', 'the busy error keeps its code and holds no line and no plan');
  ok(err?.message.startsWith('The state store was busy'), `...and its own message, which says to run the command again (${err?.message})`);
  eq(foldedAt(s.root, 'wf_1'), null, '...and the run stays unfolded');
}

section('an edit of a plan file the store lacks, for each case of its route');
{
  const s = storeRoot();
  const outside = slashed(realpathSync.native(tempFolder()));
  const outsideFile = writeAt(outside, 'plans/x.md', planText(['x1']));
  const notesFile = writeAt(s.root, 'notes/n.md', planText(['n1']));
  const scratchFile = writeAt(s.root, 'plans/scratch/s.md', planText(['s1']));
  const missingFile = `${s.root}/plans/gone.md`;
  const brokenFile = writeAt(s.root, 'plans/broken.md', `${head()}## Plan: z1 - Z\nmode: bogus\ngate: green\n\nBody.\n`);
  // The letter e-acute as the one byte 0xE9 that Windows-1252 writes, which is no UTF-8 text.
  const latinFile = writeAt(s.root, 'plans/latin.md', Buffer.from(planText(['l1']).replace('goal', `go${String.fromCharCode(0xe9)}l`), 'latin1'));
  const fixFile = writeAt(s.root, 'plans/fix.md', `${head()}${fixBlock('f1')}`);
  const newFile = writeAt(s.root, 'plans/new.md', planText(['n1', 'n2']));
  const filePlan = writeAt(s.root, 'plans/file-plan.md', planText(['p1']));
  const otherProject = storePlan(s, 'theirs', ['t1'], { project: OTHER });
  raw(s.root, (db) => {
    const planId = db.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, writer_case, created_at) VALUES (1, 'plans/file-plan', 'authored', 'draft', ?, 'none', ?) RETURNING plan_id").get(filePlan, T).plan_id;
    db.prepare("INSERT INTO block(plan_id, key, status, created_at) VALUES (?, 'p1', 'todo', ?)").run(planId, T);
  });
  const edits = [outsideFile, notesFile, scratchFile, missingFile, brokenFile, latinFile, fixFile, newFile, filePlan, otherProject]
    .map((file) => statusEdit(file, file === newFile ? 'n1' : file === otherProject ? 't1' : file === filePlan ? 'p1' : 'z1'));
  writeRun(s.config, 'wf_route', { record: record(s, { edits: [...edits, statusEdit(missingFile, 'z2')] }) });
  const lines = linesOf(doFold(s));
  eq(lines.filter((line) => line.startsWith(`wf_route edits the plan file ${missingFile}, which does not exist`)).length, 1, `a missing file gives one line for the run (${lines.join(' | ')})`);
  ok(lines.some((line) => line.startsWith(`wf_route holds ${brokenFile}, since the plan file ${brokenFile} does not parse`)), '...and a file that does not parse one hold line');
  eq(holdRows(s.root).map((h) => `${h.plan_path}:${/does not parse/.test(h.unread_text)}`).join(','), `${brokenFile}:true,${latinFile}:false`, '...with an open hold that holds the parser message');
  ok(lines.some((line) => line.startsWith(`wf_route holds ${latinFile}, since the plan file ${latinFile} is no UTF-8 text`)), '...and a file that is no UTF-8 text a hold line too');
  // A missing file keeps the case it is spelled in, so only the compare rule makes the two spellings meet.
  rmSync(brokenFile);
  eq(raw(s.root, (db) => fold.openHolds(db, brokenFile.replace('broken.md', 'BROKEN.md')).length), foldsCase(process.platform) ? 1 : 0,
    `openHolds finds the hold of a removed file spelled in another case ${foldsCase(process.platform) ? 'where case folds' : 'nowhere, since case does not fold'}`);
  eq(lines.length, 3, '...and no other case prints a line');
  eq(rows(s.root, 'SELECT p.name, p.source, j.key FROM plan p JOIN project j USING (project_id) ORDER BY p.name').map((p) => `${p.name}:${p.source}:${p.key}`).join(','),
    `plans/file-plan:file:${REPO},plans/new:store:${REPO},plans/theirs:store:${OTHER}`,
    'a path outside the root or the plans folder, in a scratch folder, missing, unparsed or with a fix block gives no plan row, and a plain plan file is loaded as a store plan');
  eq(json([statusesOf(s.root, newFile), statusesOf(s.root, filePlan), statusesOf(s.root, otherProject)]), json([{ n1: 'done', n2: 'todo' }, { p1: 'todo' }, { t1: 'done' }]),
    '...whose edit is applied, while a file plan is left to the file fold and a store plan of another project takes its edit');
  ok(readFileSync(newFile, 'utf8').includes('gate: green\nstatus: done\n'), '...and the new store plan\'s file is written back');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('an edit with a guard, of another key, of a value that is no status, of a block the newest revision lacks and of a block the plan never held');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  writeAt(s.root, 'plans/alpha.md', planText(['a1', 'a2']));
  plan.load(s.root, file, 'draft', { now: T + 1 });
  writeRun(s.config, 'wf_e', { record: record(s, { edits: [
    statusEdit(file, 'a1', 'done', { expectNoOpen: true }), { planPath: file, id: 'a1', key: 'gate', value: 'red' }, statusEdit(file, 'a1', 'bogus'),
    statusEdit(file, 'a3'), statusEdit(file, 'zz'),
  ] }) });
  const lines = linesOf(doFold(s));
  ok(lines.includes(`wf_e guards an edit of the status line of block a1 of ${file}, and a store plan takes only a status edit with no guard, so the edit is not applied`), `a guard gives one line (${lines.join(' | ')})`);
  ok(lines.includes(`wf_e edits the gate line of block a1 of ${file}, and a store plan takes only a status edit with no guard, so the edit is not applied`), '...as does another key');
  ok(lines.includes(`wf_e sets block a1 of ${file} to "bogus", which is no block status, so the edit is not applied`), '...and a value that is no block status');
  ok(lines.includes(`wf_e sets block zz of ${file}, which the plan holds no block of, so the edit is not applied`), '...and a block the plan never held');
  eq(lines.length, 4, '...and the block the newest revision lacks prints none');
  eq(json(statusesOf(s.root, file)), json({ a1: 'todo', a2: 'todo', a3: 'done' }), 'only the edit of the block the plan holds a row for is applied');
  eq(editRows(s.root), 'wf_e:3:a3:done:applied:-', '...with the one status_edit row at its ordinal');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('a run with no record document or one that is no JSON is marked folded with one line, a first load that fails another way stops the fold, and a failed write-back prints its cause');
{
  const s = storeRoot();
  const file = storePlan(s, 'alpha');
  writeRun(s.config, 'wf_nodoc', { record: record(s, { runId: 'run-n', edits: [statusEdit(file, 'a1')] }) });
  writeRun(s.config, 'wf_redacted', { record: record(s, { runId: 'run-r', edits: [statusEdit(file, 'a2')] }) });
  admin.ingestStore(s.root, { configDir: s.config, now: NOW });
  raw(s.root, (db) => {
    db.prepare("UPDATE workflow_run SET raw_record_document_id = NULL WHERE wf_id = 'wf_nodoc'").run();
    db.prepare(`UPDATE document_body SET text = '', sha256 = NULL, redacted_at = ? WHERE body_id =
      (SELECT d.body_id FROM document d JOIN workflow_run w ON w.raw_record_document_id = d.document_id WHERE w.wf_id = 'wf_redacted')`).run(T);
  });
  const lines = linesOf(doFold(s));
  ok(lines.includes('wf_nodoc holds no run record document, so the fold reads no status edit of it'), `a run with no record document prints one line (${lines.join(' | ')})`);
  ok(lines.some((line) => line.startsWith('wf_redacted holds a run record document the fold cannot read, so it reads no status edit of it: ')), '...and so does one whose document is no JSON');
  eq(`${foldedAt(s.root, 'wf_nodoc')}:${foldedAt(s.root, 'wf_redacted')}:${statusesOf(s.root, file).a1}:${statusesOf(s.root, file).a2}`, `${NOW}:${NOW}:todo:todo`, '...and both are marked folded with no edit applied');
  eq(checkLines(s.root), '', '...and the store passes check');

  const dup = writeAt(s.root, 'plans/dup.md', planText(['d1']));
  raw(s.root, (db) => db.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, writer_case, created_at) VALUES (1, 'plans/dup', 'authored', 'draft', ?, 'none', ?)").run(`${s.root}/elsewhere/dup.md`, T));
  writeRun(s.config, 'wf_before', { record: record(s, { runId: 'run-p', edits: [statusEdit(file, 'a3'), statusEdit(file, 'zz')] }) });
  writeRun(s.config, 'wf_dup', { record: record(s, { runId: 'run-d', end: END + 1_000, edits: [statusEdit(dup, 'd1')] }) });
  const stopped = cli(['fold', '--root', s.root, '--config-dir', s.config]);
  ok(stopped.code === 1 && /^store-admin: The workflow run wf_dup was not folded, and the runs before it were\. Cause: the project E:\/repos\/app holds a plan named plans\/dup/.test(stopped.stderr),
    `a first load that fails for a name another file holds stops the fold with the run and the cause (${stopped.stderr.trim()})`);
  eq(stopped.stdout, `wf_before sets block zz of ${file}, which the plan holds no block of, so the edit is not applied\n`, '...after the lines of the run folded before it');
  eq(foldedAt(s.root, 'wf_dup'), null, '...and leaves that run unfolded');
  ok(statusesOf(s.root, file).a3 === 'done' && readFileSync(file, 'utf8').includes('## Plan: a3 - Title of a3\nmode: feature\ngate: green\nstatus: done\n'),
    '...and the plan a run folded before it changed is written back');

  const s2 = storeRoot();
  const locked = storePlan(s2, 'alpha');
  writeRun(s2.config, 'wf_1', { record: record(s2, { edits: [statusEdit(locked, 'a1')] }) });
  // Root writes a read-only file on Linux and macOS, so the forced failure needs a user that a file mode stops.
  if (process.getuid?.() === 0) {
    ok(true, 'the failed write-back is not forced, since this process runs as root');
  } else {
    chmodSync(locked, 0o444);
    const failed = linesOf(doFold(s2));
    chmodSync(locked, 0o644);
    ok(failed.length === 1 && failed[0].startsWith(`cannot write the plan file ${locked}: `), `a write-back that fails prints its cause (${failed.join(' | ')})`);
    eq(statusesOf(s2.root, locked).a1, 'done', '...and the store status stays set');
  }
  eq(checkLines(s2.root), '', '...and the store passes check');
}

section('a run of the refine engine is marked folded and reads no edit');
{
  const s = storeRoot();
  writeRun(s.config, 'wf_refine', { record: record(s, { runId: 'run-r', workflowName: 'refine-cycle', edits: [] }) });
  writeRun(s.config, 'wf_refine2', { record: record(s, { runId: 'run-q', workflowName: 'refine-cycle', edits: [] }) });
  admin.ingestStore(s.root, { configDir: s.config, now: NOW });
  raw(s.root, (db) => db.prepare("UPDATE workflow_run SET raw_record_document_id = NULL WHERE wf_id = 'wf_refine2'").run());
  eq(linesOf(doFold(s)).join(' | '), '', 'the fold prints no line, also for a refine run with no record document');
  eq(`${foldedAt(s.root, 'wf_refine')}:${foldedAt(s.root, 'wf_refine2')}`, `${NOW}:${NOW}`, '...and marks both refine runs folded');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('fold refuses a root in file mode and a root whose marker holds another hash, and runs no ingest there');
{
  const fileMode = storeRoot({ marker: false });
  writeRun(fileMode.config, 'wf_1', { record: record(fileMode, { edits: [] }) });
  const refused = cli(['fold', '--root', fileMode.root, '--config-dir', fileMode.config]);
  ok(refused.code === 1 && /holds no aipg-store\.mode/.test(refused.stderr), `fold on a root in file mode exits 1 (${refused.stderr.trim()})`);
  const other = storeRoot();
  writeFileSync(join(other.root, 'aipg-store.mode'), `${'a'.repeat(64)}\n`);
  writeRun(other.config, 'wf_1', { record: record(other, { edits: [] }) });
  const otherHash = cli(['fold', '--root', other.root, '--config-dir', other.config]);
  ok(otherHash.code === 1 && /holds the marker of schema a{64}/.test(otherHash.stderr), `...and on a root whose marker holds another hash (${otherHash.stderr.trim()})`);
  eq(rows(fileMode.root, 'SELECT count(*) AS n FROM workflow_run')[0].n + rows(other.root, 'SELECT count(*) AS n FROM workflow_run')[0].n, 0, '...and neither ingests a run');
  const run = storeRoot();
  writeRun(run.config, 'wf_1', { record: record(run, { edits: [] }) });
  const done = cli(['fold', '--root', run.root, '--config-dir', run.config]);
  eq(`${done.code}:${done.stdout}`, '0:', `fold on a root in store mode exits 0 and prints no count line (${done.stderr.trim()})`);
}

// The ledger pass cases. passRoot gives a root whose plans/alpha.md is a store plan of PASS_REPO with the block blk-a,
// and whose run run-p holds a launch that `plan-edit.mjs args --reserve` wrote, so a decline of blk-a has its block.
const PASS_REPO = slashed(resolve(REPO));
const PASS_RUN = 'run-p';
const STORE = mode.loadError ? null : await mode.storeModules();
const EM = String.fromCharCode(0x2014);
const LEAD = 'ledger ';
const UNFIT = 'a line that fits no form of a develop ledger line';
let passClock = NOW;

const declined = (id) => `tools/${id}.mjs:1 ${EM} gist ${id} ${EM} SKIPPED: why.`;

/** What plan-edit.mjs run returns for `argv` under the host config folder `config` at the next time of the pass clock, or `error: <message>`. */
function planEditAt(config, ...argv) {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  passClock += 1_000;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    return edit.run(argv, () => {}, undefined, process.env, { ...STORE, now: passClock });
  } catch (err) {
    return `error: ${err.message}`;
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}

/** A root whose run run-p holds launch 1 of the block blk-a, reserved in the state folder `stateRel` below the root, as { root, config, file, stateDir }. */
function passRoot(stateRel = `runs/${PASS_RUN}`) {
  const s = storeRoot({ project: [PASS_REPO] });
  const file = writeAt(s.root, 'plans/alpha.md', planText(['blk-a']));
  const stateDir = `${s.root}/${stateRel}`;
  planEditAt(s.config, 'load', file, '--repo', PASS_REPO);
  planEditAt(s.config, 'args', file, '--reserve', stateDir);
  return { ...s, file, stateDir };
}

/** foldRoot at the next time of the pass clock with `options` added, or the error it throws. */
function passFold(s, options = {}) {
  passClock += 1_000;
  try { return fold.foldRoot(s.root, { configDir: s.config, now: passClock, ...options }); } catch (err) { return err; }
}

/** A develop record of `runId` on the root of `s` for PASS_REPO, with `args` added to its args. */
function passRecord(s, runId, { args = {}, ...options } = {}) {
  const rec = record(s, { runId, ...options });
  return { ...rec, args: { ...rec.args, target: { repo: PASS_REPO }, ...args } };
}

/** The pass lines of a foldRoot result or of the lines of its error, each without its lead. */
const ledgerOf = (result) => (result instanceof Error ? result.lines ?? [] : result).filter((line) => line.startsWith(LEAD)).map((line) => line.slice(LEAD.length));
/** Each dismissal as `<gist id>:<n of the launch that retired it, or ->`, in the order of dismissal_id. */
const declines = (root) => rows(root, 'SELECT d.gist, l.n FROM dismissal d LEFT JOIN launch l ON l.launch_id = d.retired_at_launch_id ORDER BY d.dismissal_id')
  .map((row) => `${row.gist.replace('gist ', '')}:${row.n ?? '-'}`).join(',');
const declineId = (root, id) => rows(root, 'SELECT dismissal_id FROM dismissal WHERE gist = ? ORDER BY dismissal_id', `gist ${id}`)[0]?.dismissal_id;
const countOf = (root, table) => rows(root, `SELECT count(*) AS n FROM ${table}`)[0].n;

section('the ledger pass: the first fold after a run loads each ledger form of its state folder, prints a load line after `ledger ` between the fold\'s lines and the write-back lines, and a second fold writes nothing');
{
  const s = passRoot();
  const dismissed = writeAt(s.root, `runs/${PASS_RUN}/gate/DISMISSED-blk-a.md`, `${declined('a')}\n${declined('b')}\n# a heading\n`);
  writeAt(s.root, `runs/${PASS_RUN}/DECISIONS.md`, `- FOCUSED blk-a: gist c ${EM} changed\n`);
  writeAt(s.root, `runs/${PASS_RUN}/AMENDED-blk-a.md`, '## Plan amendment: blk-a r1, launch 1\n\n**Defect:** tools/x.mjs:1 gist d\n');
  writeAt(s.root, `runs/${PASS_RUN}/NEEDS-USER.md`, '## Question: blk-a r1, launch 1\n\nShould we?\n');
  writeRun(s.config, 'wf_p', { record: passRecord(s, PASS_RUN, { edits: [statusEdit(s.file, 'blk-a'), statusEdit(s.file, 'zz')] }) });
  appendFileSync(s.file, 'An owner line.\n');
  const first = passFold(s);
  eq(json(linesOf(first)), json([
    `wf_p sets block zz of ${s.file}, which the plan holds no block of, so the edit is not applied`,
    `${LEAD}${dismissed}: line 3: ${UNFIT}`,
    `the plan file ${s.file} keeps its old status lines, since its text is not the text the store last read or wrote`,
  ]), 'the pass line of an unfit line comes after the fold\'s line and before the write-back line');
  eq(`${declines(s.root)}|${countOf(s.root, 'decision')}|${countOf(s.root, 'amendment')}|${countOf(s.root, 'question')}`, 'a:-,b:-|1|1|1',
    '...and each ledger form loads its rows in force');
  eq(checkLines(s.root), '', '...and the store passes check');
  const before = allRows(s.root);
  eq(json(ledgerOf(passFold(s))), '[]', 'a second fold prints no pass line');
  ok(allRows(s.root) === before, '...and writes no row, since no file\'s text or rows changed');
}

section('the ledger pass after a resumed run: the fold folds its changed record again, and the pass loads its folder, gives the pass line of a changed file and writes nothing for an unchanged one');
{
  const s = passRoot();
  const rel = `runs/${PASS_RUN}/gate/DISMISSED-blk-a.md`;
  writeAt(s.root, rel, `${declined('a')}\n${declined('b')}\n`);
  const kept = writeAt(s.root, `runs/${PASS_RUN}/DECISIONS.md`, `- FOCUSED blk-a: gist c ${EM} changed\n`);
  writeRun(s.config, 'wf_p', { record: passRecord(s, PASS_RUN, { edits: [statusEdit(s.file, 'blk-a')] }) });
  eq(json(ledgerOf(passFold(s))), '[]', 'the first fold loads the folder of the run');
  const firstFold = foldedAt(s.root, 'wf_p');
  const keptSource = json(rows(s.root, 'SELECT * FROM import_source WHERE path = ?', kept));
  const b = declineId(s.root, 'b');
  writeRun(s.config, 'wf_p', { record: passRecord(s, PASS_RUN, { end: END + 1_000, edits: [statusEdit(s.file, 'blk-a', 'skip')] }) });
  writeAt(s.root, rel, `${declined('a')}\n`);
  const resumed = passFold(s);
  ok(foldedAt(s.root, 'wf_p') === passClock && passClock !== firstFold, `the fold folds the changed record again (${linesOf(resumed).join(' | ')})`);
  eq(statusesOf(s.root, s.file)['blk-a'], 'skip', '...and its edit sets the block');
  eq(json(ledgerOf(resumed)), json([`${s.stateDir}/gate/DISMISSED-blk-a.md: dismissal ${b}: its record left the file, so the row is retired with launch 1`]),
    '...and the pass gives the pass line of the changed file');
  const keptNow = json(rows(s.root, 'SELECT * FROM import_source WHERE path = ?', kept));
  ok(keptSource !== '[]' && keptNow === keptSource, `...and writes no source row for the unchanged file, though ingest wrote the run again (${keptNow})`);
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('the ledger pass and the links: a file loaded before ingest wrote its run\'s calls takes its links at the fold after that ingest, with no row, event or line, and the fold after it writes nothing');
{
  const s = passRoot();
  writeAt(s.root, `runs/${PASS_RUN}/gate/DISMISSED-blk-a.md`, `${declined('a')}\n`);
  const amended = writeAt(s.root, `runs/${PASS_RUN}/AMENDED-blk-a.md`, '## Plan amendment: blk-a r1, launch 1\n\n**Defect:** tools/x.mjs:1 gist d\n');
  writeAt(s.root, `runs/${PASS_RUN}/NEEDS-USER.md`, '## Question: blk-a r1, launch 1\n\nShould we?\n');
  const callOf = (table) => `(SELECT coalesce(c.role || ' r' || o.n, '-') || ' at ' || coalesce('r' || ro.n, '-') FROM ${table} t
    LEFT JOIN agent_call c ON c.agent_call_id = t.created_by_call_id LEFT JOIN round o ON o.round_id = c.round_id LEFT JOIN round ro ON ro.round_id = t.round_id)`;
  const links = () => Object.values(rows(s.root, `SELECT (SELECT count(*) FROM dismissal WHERE unit_id IS NOT NULL) AS d, ${callOf('amendment')} AS a, ${callOf('question')} AS q`)[0]).join('|');
  const ledgerCounts = () => ['dismissal', 'amendment', 'question', 'import_source'].map((table) => countOf(s.root, table)).join('|')
    + `|${rows(s.root, "SELECT count(*) AS n FROM status_event WHERE subject_table IN ('dismissal', 'amendment', 'question')")[0].n}`;

  eq(json(ledgerOf(passFold(s))), '[]', 'a fold before the run wrote a record loads the folder');
  eq(links(), '1|- at -|- at -', '...and the declined finding takes its unit, while the amendment and the question take no call and no round, since the store holds none');
  const counts = ledgerCounts();
  const amendedAt = rows(s.root, 'SELECT imported_at FROM import_source WHERE path = ?', amended)[0]?.imported_at;
  writeRun(s.config, 'wf_p', { record: passRecord(s, PASS_RUN), agents: [{ id: 'ag1', index: 0, label: 'develop blk-a r1' }] });
  const linked = passFold(s);
  eq(json(ledgerOf(linked)), '[]', `the fold after ingest wrote the run's calls gives no pass line (${linesOf(linked).join(' | ')})`);
  eq(links(), '1|develop r1 at r1|develop r1 at r1', '...and the amendment and the question take the call and the round of their heading');
  eq(ledgerCounts(), counts, '...with no row, source row or event');
  eq(rows(s.root, 'SELECT imported_at FROM import_source WHERE path = ?', amended)[0]?.imported_at, amendedAt, '...and the last load of each file keeps its time, since its text is unchanged');
  eq(checkLines(s.root), '', '...and the store passes check');
  const before = allRows(s.root);
  eq(json(ledgerOf(passFold(s))), '[]', 'the fold after it gives no pass line');
  ok(allRows(s.root) === before, '...and writes no row, since no file\'s text or rows changed');
}

section('the ledger pass across commands of a killed run with no record: an added line, a removed line, a line edited in place, a line that returns, a mark of the next launch, a decline again after a retirement, a file removed and restored, a question that leaves its file and each line form');
{
  const s = passRoot();
  const rel = `runs/${PASS_RUN}/gate/DISMISSED-blk-a.md`;
  const file = `${s.stateDir}/gate/DISMISSED-blk-a.md`;
  const write = (...lines) => writeAt(s.root, rel, `${lines.join('\n')}\n`);
  write(declined('a'), declined('b'));
  eq(json(ledgerOf(passFold(s))), '[]', 'the first fold loads the files of a reserved run with no record');
  write(declined('a'), declined('b'), declined('c'));
  eq(`${json(ledgerOf(passFold(s)))}|${declines(s.root)}`, '[]|a:-,b:-,c:-', 'a line added between two commands loads in force with no line');
  const b = declineId(s.root, 'b');
  write(declined('a'), declined('c'));
  eq(json(ledgerOf(passFold(s))), json([`${file}: dismissal ${b}: its record left the file, so the row is retired with launch 1`]), 'a line removed by hand gives one pass line');
  eq(declines(s.root), 'a:-,b:1,c:-', '...and its row is retired with the newest launch');
  const a = declineId(s.root, 'a');
  write(declined('e'), declined('c'));
  eq(json(ledgerOf(passFold(s))), json([`${file}: dismissal ${a}: its record left the file, so the row is retired with launch 1`]), 'a line edited in place by hand gives the pass line of its old record');
  eq(declines(s.root), 'a:1,b:1,c:-,e:-', '...and its new text loads in force');
  write(declined('e'), declined('c'), declined('b'));
  eq(json(ledgerOf(passFold(s))), json([`${file}: line 3: the row dismissal ${b} returns to force, since its record stands in the file again`]), 'a removed line that returns gives one pass line');
  eq(declines(s.root), 'a:1,b:-,c:-,e:-', '...and its row is in force again');

  planEditAt(s.config, 'args', s.file, '--reserve', s.stateDir);
  write(declined('e'), `RETIRED launch 2: ${declined('c')}`, declined('b'));
  eq(json(ledgerOf(passFold(s))), '[]', 'a record that gains the mark of the next launch loads with no line');
  eq(declines(s.root), 'a:1,b:-,c:2,e:-', '...and its row is retired with that launch');
  write(declined('e'), `RETIRED launch 2: ${declined('c')}`, declined('b'), declined('c'));
  eq(`${json(ledgerOf(passFold(s)))}|${declines(s.root)}`, '[]|a:1,b:-,c:2,e:-,c:-', 'a decline again after a retirement loads a new row in force with no line');
  write(declined('e'), `RETIRED launch 9: ${declined('f')}`);
  const c = rows(s.root, 'SELECT dismissal_id FROM dismissal WHERE gist = ? AND retired_at_launch_id IS NULL', 'gist c')[0]?.dismissal_id;
  eq(json(ledgerOf(passFold(s))), json([
    `${file}: line 2: RETIRED launch 9: retired mark that names a launch its run lacks, so the row is retired with launch 2`,
    `${file}: dismissal ${b}: its record left the file, so the row is retired with launch 2`,
    `${file}: dismissal ${c}: its record left the file, so the row is retired with launch 2`,
  ]), 'a mark of a launch the run lacks gives a record line, and each removed line its row line');

  const inForce = rows(s.root, 'SELECT dismissal_id FROM dismissal WHERE retired_at_launch_id IS NULL ORDER BY dismissal_id').map((row) => row.dismissal_id);
  rmSync(file);
  eq(json(ledgerOf(passFold(s))), json([`${file}: the file is gone, so the load reads its text as empty`,
    ...inForce.map((id) => `${file}: dismissal ${id}: its record left the file, so the row is retired with launch 2`)]), 'a removed file gives its file line and a row line per row in force');
  write(declined('e'));
  eq(json(ledgerOf(passFold(s))), json([`${file}: line 1: the row dismissal ${declineId(s.root, 'e')} returns to force, since its record stands in the file again`]), 'a restored file returns the row of its record');

  const question = '## Question: blk-a r1, launch 1\n\nShould we?\n';
  writeAt(s.root, `runs/${PASS_RUN}/NEEDS-USER.md`, question);
  passFold(s);
  writeAt(s.root, `runs/${PASS_RUN}/NEEDS-USER.md`, 'Intro text.\n');
  eq(json(ledgerOf(passFold(s))), json([`${s.stateDir}/NEEDS-USER.md: line 1: text before the first section`,
    `${s.stateDir}/NEEDS-USER.md: question ${rows(s.root, 'SELECT question_id FROM question')[0]?.question_id}: its record left the file, and a question stays in the store`]),
  'a question that leaves its file gives a row line and stays');
  rmSync(`${s.stateDir}/NEEDS-USER.md`);
  eq(`${json(ledgerOf(passFold(s)))}|${countOf(s.root, 'question')}`, '[]|1', 'a question file gone gives no line, and its row stays');
  writeFileSync(`${s.stateDir}/AMENDED-x.md`, Buffer.from([0xc3, 0x28]));
  mkdirSync(`${s.stateDir}/DECISIONS.md`);
  eq(json(ledgerOf(passFold(s))), json([`${s.stateDir}/AMENDED-x.md: the file is no UTF-8 text, so the load left it out`, `${s.stateDir}/DECISIONS.md: the entry is no file, so the load left it out`]),
    'a file of no UTF-8 text and an entry that is no file give a file line each');
  write(declined('e'), declined('g'));
  // icacls denies the read on Windows, and a file mode does elsewhere for a user other than root.
  const denied = process.platform === 'win32'
    ? spawnSync('icacls', [file.replace(/\//g, '\\'), '/deny', '*S-1-1-0:(RD)'], { encoding: 'utf8' }).status === 0
    : process.getuid?.() !== 0 && (chmodSync(file, 0o000), true);
  let readable = true;
  try { readFileSync(file); } catch { readable = false; }
  if (!denied || readable) {
    ok(true, 'skipped: this platform or user makes no unreadable file');
  } else {
    let unreadable = [];
    try {
      unreadable = ledgerOf(passFold(s));
    } finally {
      if (process.platform === 'win32') spawnSync('icacls', [file.replace(/\//g, '\\'), '/remove:d', '*S-1-1-0'], { encoding: 'utf8' });
      else chmodSync(file, 0o644);
    }
    ok(unreadable.some((line) => line.startsWith(`${file}: the file cannot be read, so the load left it out: `)), `a file that cannot be read gives a file line (${unreadable.join(' | ')})`);
    eq(declineId(s.root, 'g'), undefined, '...and loads none of its records');
  }
  eq(checkLines(s.root), '', 'the store passes check');
}

section('the ledger pass loads no run of another engine and no run the import wrote, whose folders hold ledger files, a pass run with no state folder prints nothing, and a run the import wrote loads once it gains a launch the import did not write');
{
  const s = storeRoot({ project: [PASS_REPO] });
  writeRun(s.config, 'wf_m', { record: passRecord(s, 'run-m') });
  writeRun(s.config, 'wf_o', { record: passRecord(s, 'run-o', { workflowName: 'decide-cycle' }) });
  raw(s.root, (db) => {
    const runId = db.prepare("INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, 'run-i', 'run-i', ?) RETURNING run_id").get(T).run_id;
    db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, 1, 'develop-cycle', 'imported', ?)").run(runId, T);
  });
  for (const key of ['run-o', 'run-i']) writeAt(s.root, `runs/${key}/gate/DISMISSED-x.md`, '# a heading\n');
  const result = passFold(s);
  eq(`${json(ledgerOf(result))}|${countOf(s.root, 'import_source')}`, '[]|0', `no folder loads (${linesOf(result).join(' | ')})`);
  eq(rows(s.root, 'SELECT l.engine FROM launch l JOIN run r USING (run_id) WHERE r.key = ?', 'run-o')[0]?.engine, 'decide-cycle', '...while ingest wrote the run of another engine');
  raw(s.root, (db) => {
    db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) SELECT run_id, 2, 'develop-cycle', 'unreserved', ? FROM run WHERE key = 'run-i'").run(T);
  });
  const resumed = ledgerOf(passFold(s));
  eq(json(resumed.map((line) => line.slice(s.root.length + 1))), json([`runs/run-i/gate/DISMISSED-x.md: line 1: ${UNFIT}`]),
    'a run the import wrote that gains a launch the import did not write loads its folder');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('the state folder: the parent of the newest launch\'s launch_dir, the stateDir of an unreserved launch\'s record, <root>/runs/<run key>, and that folder for a relative stateDir or args that are no JSON');
{
  const s = passRoot(`deep/${PASS_RUN}`);
  writeRun(s.config, 'wf_s', { record: passRecord(s, 'run-s', { args: { stateDir: 'deep/run-s', launchDir: undefined } }) });
  writeRun(s.config, 'wf_n', { record: passRecord(s, 'run-n') });
  writeRun(s.config, 'wf_r', { record: passRecord(s, 'run-r') });
  writeRun(s.config, 'wf_j', { record: passRecord(s, 'run-j') });
  for (const rel of [`deep/${PASS_RUN}`, `runs/${PASS_RUN}`, 'deep/run-s', 'runs/run-s', 'runs/run-n', 'deep/run-r', 'runs/run-r', 'runs/run-j']) {
    writeAt(s.root, `${rel}/gate/DISMISSED-x.md`, '# a heading\n');
  }
  admin.ingestStore(s.root, { configDir: s.config, now: NOW });
  raw(s.root, (db) => {
    db.prepare("UPDATE workflow_run SET args_json = ? WHERE wf_id = 'wf_r'").run(json({ stateDir: 'deep/run-r' }));
    db.prepare("UPDATE workflow_run SET args_json = '{' WHERE wf_id = 'wf_j'").run();
  });
  const folderOf = { [PASS_RUN]: `deep/${PASS_RUN}`, 'run-s': 'deep/run-s', 'run-n': 'runs/run-n', 'run-r': 'runs/run-r', 'run-j': 'runs/run-j' };
  const expected = rows(s.root, 'SELECT key FROM run ORDER BY run_id').map((row) => folderOf[row.key]);
  // The load reads args_json too, so args that are no JSON give the folder line of the folder the pass chose.
  const loaded = ledgerOf(passFold(s)).map((line) => /^(.*?)(\/gate\/|: )/.exec(line)?.[1].slice(s.root.length + 1));
  eq(loaded.join(','), expected.join(','), 'each pass run loads one folder by the first rule that names one, in the order of run_id');
  eq(checkLines(s.root), '', '...and the store passes check');
}

section('a load that fails gives its folder line and the pass loads the next run, a stand-in load that throws gives one pass line, the next command loads the folder, and fold prints the pass lines on stdout at exit 0');
{
  const s = storeRoot({ project: [PASS_REPO] });
  writeRun(s.config, 'wf_a', { record: passRecord(s, 'run-a') });
  writeRun(s.config, 'wf_b', { record: passRecord(s, 'run-b') });
  const folderA = writeAt(s.root, 'runs/run-a', 'a file where the state folder belongs\n');
  const fileB = writeAt(s.root, 'runs/run-b/gate/DISMISSED-x.md', '# a heading\n');
  const failed = ledgerOf(passFold(s));
  ok(failed.length === 2 && failed[0].startsWith(`${folderA}: the load wrote nothing for the folder, and the next load tries again: `) && failed[1] === `${fileB}: line 1: ${UNFIT}`,
    `a folder whose load fails gives its folder line, and the next run loads (${failed.join(' | ')})`);
  rmSync(folderA);
  const fileA = writeAt(s.root, 'runs/run-a/gate/DISMISSED-x.md', '# a heading\n');
  eq(json(ledgerOf(passFold(s))), json([`${fileA}: line 1: ${UNFIT}`]), 'the next command loads the folder whose load failed, and gives no line for the unchanged file of the other run');

  writeAt(s.root, 'runs/run-b/gate/DISMISSED-x.md', '# a heading\n# another heading\n');
  const standIn = (db, args) => {
    if (args.folder.endsWith('/run-a')) throw new Error('a stand-in failure');
    return importer.loadLedgerFolder(db, args);
  };
  const thrown = passFold(s, { loadFolder: standIn });
  eq(json(ledgerOf(thrown)), json([`${s.root}/runs/run-a: the load wrote nothing for the folder, and the next load tries again: a stand-in failure`, `${fileB}: line 1: ${UNFIT}`, `${fileB}: line 2: ${UNFIT}`]),
    `a load that throws another error gives one folder line, and the pass goes on (${linesOf(thrown).join(' | ')})`);

  rmSync(`${s.root}/runs/run-a`, { recursive: true });
  writeAt(s.root, 'runs/run-a', 'a file again\n');
  writeAt(s.root, 'runs/run-b/gate/DISMISSED-x.md', '# a heading\n');
  const run = cli(['fold', '--root', s.root, '--config-dir', s.config]);
  const stdout = run.stdout.split('\n').filter(Boolean);
  ok(run.code === 0 && stdout.length === 2 && stdout[0].startsWith(`${LEAD}${folderA}: the load wrote nothing for the folder`) && stdout[1] === `${LEAD}${fileB}: line 1: ${UNFIT}` && run.stderr === '',
    `fold prints each pass line on stdout and exits 0 (${run.code}: ${run.stdout}${run.stderr})`);
  eq(checkLines(s.root), '', 'the store passes check');
}

section('a busy store at a load stops the pass and throws its error with the lines before it and those of the write-back, and fold exits 3');
{
  const s = storeRoot({ project: [PASS_REPO] });
  const alpha = storePlan(s, 'alpha', ['a1'], { project: PASS_REPO });
  writeRun(s.config, 'wf_a', { record: passRecord(s, 'run-a', { edits: [statusEdit(alpha, 'a1'), statusEdit(alpha, 'zz')] }) });
  writeRun(s.config, 'wf_b', { record: passRecord(s, 'run-b') });
  const fileA = writeAt(s.root, 'runs/run-a/gate/DISMISSED-x.md', '# a heading\n');
  writeAt(s.root, 'runs/run-b/gate/DISMISSED-x.md', '# a heading\n');
  appendFileSync(alpha, 'An owner line.\n');
  const busyAtB = (db, args) => {
    if (args.folder.endsWith('/run-b')) throw new storeDb.StoreError(storeDb.STORE_ERRORS.busy, 'The state store was busy, from a stand-in.');
    return importer.loadLedgerFolder(db, args);
  };
  const busy = passFold(s, { loadFolder: busyAtB });
  eq(`${busy?.code}|${busy?.message}`, 'STORE_BUSY|The state store was busy, from a stand-in.', 'a busy store at a load throws its own error');
  eq(json(busy?.lines), json([`wf_a sets block zz of ${alpha}, which the plan holds no block of, so the edit is not applied`, `${LEAD}${fileA}: line 1: ${UNFIT}`,
    `the plan file ${alpha} keeps its old status lines, since its text is not the text the store last read or wrote`]),
  '...with the fold\'s line, the pass line of the load before it, then the write-back line of the plan the fold changed');
  eq(`${foldedAt(s.root, 'wf_a')}|${statusesOf(s.root, alpha).a1}`, `${passClock}|done`, '...after the fold committed');
  eq(checkLines(s.root), '', '...and the pass stopped by a busy load leaves a store that passes check');

  const t = storeRoot({ project: [PASS_REPO] });
  writeRun(t.config, 'wf_a', { record: passRecord(t, 'run-a') });
  writeAt(t.root, 'runs/run-a/gate/DISMISSED-x.md', '# a heading\n');
  passFold(t);
  // A host config folder with no run keeps ingest from writing, and no run is left to fold, so the held write lock first stops the load.
  const lock = new DatabaseSync(join(t.root, 'aipg-store.db'));
  lock.exec('BEGIN IMMEDIATE');
  let stopped = null;
  try { stopped = cli(['fold', '--root', t.root, '--config-dir', tempFolder()]); } finally { lock.exec('ROLLBACK'); lock.close(); }
  ok(stopped.code === 3 && stopped.stderr.startsWith('store-admin: The state store was busy'), `fold exits 3 for a busy store at a load (${stopped.code}: ${stopped.stderr.trim()})`);
  eq(checkLines(t.root), '', 'the store passes check');
}

section('paths: a root named through a link and a stateDir in another letter case load the rows of the real path, and the next command writes nothing for each unchanged file');
{
  const s = storeRoot({ project: [PASS_REPO] });
  writeRun(s.config, 'wf_a', { record: passRecord(s, 'run-a') });
  const fileA = writeAt(s.root, 'runs/run-a/gate/DISMISSED-x.md', `${declined('a')}\n`);
  const link = join(tempFolder(), 'link');
  let linked = true;
  try { symlinkSync(s.root, link, 'junction'); } catch { linked = false; }
  if (linked) {
    const viaLink = cli(['fold', '--root', link, '--config-dir', s.config]);
    eq(`${viaLink.code}|${viaLink.stdout}|${declines(s.root)}`, '0||a:-', `fold --root through a link loads the folder (${viaLink.stderr.trim()})`);
    eq(rows(s.root, 'SELECT path FROM import_source').map((row) => row.path).join(), fileA, '...and records the real path');
    const before = allRows(s.root);
    eq(cli(['fold', '--root', s.root, '--config-dir', s.config]).stdout, '', 'a fold by the real path prints nothing');
    ok(allRows(s.root) === before, '...and writes nothing for the unchanged file');
  } else {
    ok(true, 'skipped: this platform makes no link to a folder');
  }
  if (FOLDS) {
    writeRun(s.config, 'wf_c', { record: passRecord(s, 'run-c', { args: { stateDir: `${s.root.toUpperCase()}/runs/run-c`, launchDir: undefined } }) });
    const fileC = writeAt(s.root, 'runs/run-c/gate/DISMISSED-x.md', `${declined('c')}\n`);
    eq(`${json(ledgerOf(passFold(s)))}|${declines(s.root)}`, '[]|a:-,c:-', 'a stateDir in another letter case loads its folder');
    eq(rows(s.root, 'SELECT path FROM import_source ORDER BY import_source_id').map((row) => row.path).join(), `${fileA},${fileC}`, '...and records the real path');
    const before = allRows(s.root);
    eq(json(ledgerOf(passFold(s))), '[]', 'the next fold prints no pass line');
    ok(allRows(s.root) === before, '...and writes nothing for the unchanged file');
  } else {
    ok(true, 'skipped: this platform does not fold case');
  }
  eq(checkLines(s.root), '', 'the store passes check');
}

section('store-admin ingest, check, backup, dump, migrate, restore, load and fold --clear run no ledger pass, and the next fold loads the folder');
{
  const s = storeRoot({ project: [PASS_REPO] });
  writeRun(s.config, 'wf_a', { record: passRecord(s, 'run-a') });
  const fileA = writeAt(s.root, 'runs/run-a/gate/DISMISSED-x.md', '# a heading\n');
  const dump = join(tempFolder(), 'dump');
  const loadRoot = slashed(realpathSync.native(tempFolder()));
  // restore moves the live store to the trash, so it goes to an XDG trash under os.tmpdir().
  const trash = { AIPG_TRASH_BACKEND: 'xdg', XDG_DATA_HOME: tempFolder() };
  const runs = [cli(['ingest', '--root', s.root, '--config-dir', s.config]), cli(['check', '--root', s.root]), cli(['backup', '--root', s.root])];
  runs.push(cli(['dump', dump, '--root', s.root]), cli(['migrate', '--root', s.root]), cli(['restore', runs[2].stdout.trim(), '--root', s.root], trash));
  runs.push(cli(['load', dump, '--root', loadRoot]), cli(['fold', '--root', s.root, '--clear', 'wf_a', `${s.root}/plans/none.md`]));
  eq(runs.map((run) => run.code).join(), '0,0,0,0,0,0,0,1', `each verb runs, and fold --clear of no hold is refused (${runs.map((run) => run.stderr.trim()).join(' | ')})`);
  ok(runs.every((run) => !run.stdout.split('\n').some((line) => line.startsWith(LEAD))), '...with no pass line');
  eq(`${countOf(s.root, 'import_source')}|${countOf(loadRoot, 'import_source')}`, '0|0', '...and no load');
  const next = cli(['fold', '--root', s.root, '--config-dir', s.config]);
  eq(next.stdout, `${LEAD}${fileA}: line 1: ${UNFIT}\n`, 'the next fold loads the folder');
  eq(checkLines(s.root), '', 'the store passes check');
  eq(checkLines(loadRoot), 'mode: the store holds the store_meta key plans_on_store and the root holds no marker, so run store-admin.mjs adopt, which writes the marker',
    '...and check of the store that load builds from a dump of a root in store mode names adopt as the way on');
  const adopted = cli(['adopt', '--root', loadRoot, '--config-dir', tempFolder()]);
  eq(`${adopted.code}|${checkLines(loadRoot)}`, '0|', `...and after adopt that store passes check (${adopted.stderr.trim()})`);
}

section('store-admin import and adopt run no ledger pass, and the first fold after adopt loads the folder of a run that adopt\'s ingest wrote and not that of a run the import wrote');
{
  const s = storeRoot({ project: [PASS_REPO], marker: false });
  writeRun(s.config, 'wf_i', { record: passRecord(s, 'run-i') });
  writeAt(s.root, 'runs/run-i/gate/DISMISSED-x.md', `${declined('i')}\n# a heading\n`);
  const imported = cli(['import', '--root', s.root, '--config-dir', s.config]);
  const importSources = countOf(s.root, 'import_source');
  writeRun(s.config, 'wf_a', { record: passRecord(s, 'run-a') });
  const fileA = writeAt(s.root, 'runs/run-a/gate/DISMISSED-x.md', '# a heading\n');
  const adopted = cli(['adopt', '--root', s.root, '--config-dir', s.config]);
  eq(`${imported.code}|${adopted.code}`, '0|0', `import and adopt exit 0 (${imported.stderr.trim()} | ${adopted.stderr.trim()})`);
  ok([imported, adopted].every((run) => !run.stdout.split('\n').some((line) => line.startsWith(LEAD))), '...with no pass line');
  eq(rows(s.root, 'SELECT r.key, l.reserve_case FROM launch l JOIN run r USING (run_id) ORDER BY r.key').map((row) => `${row.key}:${row.reserve_case}`).join(),
    'run-a:unreserved,run-i:imported', '...and adopt\'s ingest writes the run the import did not see as unreserved');
  eq(rows(s.root, 'SELECT count(*) AS n FROM import_source WHERE path = ?', fileA)[0].n, 0, '...and adopt loads no file of it');
  const next = cli(['fold', '--root', s.root, '--config-dir', s.config]);
  eq(`${next.stdout}|${countOf(s.root, 'import_source') - importSources}`, `${LEAD}${fileA}: line 1: ${UNFIT}\n|1`, 'the first fold after adopt loads the folder of that run alone');
  eq(checkLines(s.root), '', 'the store passes check');
}

section('store-admin --help names fold and the ledger pass, and tools/CLAUDE.md has a row for store-fold.mjs');
{
  const help = cli(['--help']);
  ok(help.stdout.includes('fold --root <root> [--config-dir <dir>] [--map <file>]') && help.stdout.includes('fold --root <root> --clear <wf id> <plan path>'), 'the usage names both forms of fold');
  ok(help.stdout.replace(/\s+/g, ' ').includes('then run the ledger pass, which loads the ledger files of each develop and refine run with a launch the import did not write'),
    '...and the ledger pass of fold with its lines');
  ok(/^\| `store-fold\.mjs` \|/m.test(readFileSync(join(REPO_ROOT, 'tools/CLAUDE.md'), 'utf8')), 'tools/CLAUDE.md has a row for store-fold.mjs');
  eq(json(fold.SKIP_REASONS), json({ fileFold: 'file-fold', laterEvent: 'later-event' }), 'SKIP_REASONS is exported');
}

}

removeTempFolders();
