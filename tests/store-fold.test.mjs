// tools/store-fold.mjs: the fold of the status edits of ended runs into the store plans of a root in store mode, its
// holds and their clear, and the verb `store-admin.mjs fold`. Each case runs on a root under os.tmpdir() with a store
// and a marker, with run records written as tests/store-ingest.test.mjs writes them, and ends with a store that passes
// check.
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const fold = await load('tools/store-fold.mjs');
const admin = await load('tools/store-admin.mjs');
const plan = await load('tools/store-plan.mjs');
const mode = await load('tools/store-mode.mjs');
const edit = await load('tools/plan-edit.mjs');
const grammar = await load('tools/plan-block.mjs');
const storeDb = await load('tools/store-db.mjs');

const CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
const T = 1_790_000_000_000;
// The time each fold and ingest of this file runs at, later than every run's end.
const NOW = T + 9_000_000;
const MTIME = T - 60_000;
const END = T + 600_000;
const REPO = 'E:/repos/app';
const OTHER = 'E:/repos/other';
const tempRoots = [];

const json = (value) => JSON.stringify(value);
const slashed = (text) => text.replace(/\\/g, '/');
const iso = (ms) => new Date(ms).toISOString();

eq(fold.loadError?.message ?? null, null, 'tools/store-fold.mjs loads');

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-fold-'));
  tempRoots.push(folder);
  return folder;
}

function raw(root, fn) {
  const db = new DatabaseSync(join(root, 'aipg-store.db'));
  try { return fn(db); } finally { db.close(); }
}

const rows = (root, sql, ...args) => raw(root, (db) => db.prepare(sql).all(...args));
const checkLines = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
function allRows(root) {
  return raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
    .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => json(r)).sort().join(' | ')}`).join('\n'));
}

/** A root under os.tmpdir() with a store, the projects REPO and OTHER, an empty host config folder and, with `marker`, store mode. */
function storeRoot({ marker = true } = {}) {
  const root = slashed(realpathSync.native(tempFolder()));
  const config = join(tempFolder(), 'config');
  admin.initStore(root);
  writeFileSync(join(root, 'projects.json'), json({ [REPO]: {}, [OTHER]: {} }));
  mkdirSync(config);
  raw(root, (db) => db.prepare("INSERT INTO project(key, name, settings_json, created_at) VALUES (?, 'app', '{}', ?), (?, 'other', '{}', ?)").run(REPO, T, OTHER, T));
  if (marker) {
    mode.writeMarker(root);
    raw(root, (db) => db.prepare("INSERT INTO store_meta(key, value) VALUES ('plans_on_store', '1')").run());
  }
  return { root, config };
}

/** Writes a file below the root with the modification time `mtime`, and returns its path. */
function writeAt(root, rel, text, mtime = MTIME) {
  const file = `${root}/${rel}`;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  utimesSync(file, new Date(mtime), new Date(mtime));
  return file;
}

const block = (id, status = 'todo') => `## Plan: ${id} - Title of ${id}\nmode: feature\ngate: green\n${status === null ? '' : `status: ${status}\n`}\nBody of ${id}.\n\n`;
const fixBlock = (id) => `## Plan: ${id} - Fix ${id}\nmode: fix\ngate: green\n\n### [${id}-one] One\n- decision: ACTIONABLE\n\n**What:** w\n\n`;
const head = (synced = null) => `goal: The goal\n${synced === null ? '' : `synced: ${iso(synced)}\n`}\n# The plan\n\n`;
const planText = (ids, synced = null) => `${head(synced)}${ids.map((id) => block(id)).join('')}`;

/** A plan file under plans/ that a first load put into the store, as its path. */
function storePlan(s, name, ids = ['a1', 'a2', 'a3'], { synced = null, project = REPO, mtime = MTIME } = {}) {
  const file = writeAt(s.root, `plans/${name}.md`, planText(ids, synced), mtime);
  plan.firstLoad(s.root, file, project, { now: T });
  return file;
}

const sessionDir = (config) => join(config, 'projects', 'proj', 'sess');

/** One transcript line of type assistant with some spend. */
const assistant = (id) => ({
  type: 'assistant', timestamp: iso(T), effort: 'high',
  message: {
    id, model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [],
    usage: {
      input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 50,
      cache_creation: { ephemeral_5m_input_tokens: 20, ephemeral_1h_input_tokens: 30 }, service_tier: 'standard',
      output_tokens_details: { thinking_tokens: 2 },
    },
  },
});

/** Writes one runtime run as tests/store-ingest.test.mjs writes it: its record, its journal and a transcript per agent. */
function writeRun(config, wfId, { record, agents = [] }) {
  const workflows = join(sessionDir(config), 'workflows');
  const folder = join(sessionDir(config), 'subagents', 'workflows', wfId);
  const progress = agents.map((agent) => ({
    type: 'workflow_agent', index: agent.index, label: agent.label, model: 'claude-opus-5-5', state: 'done',
    agentId: agent.id, startedAt: T, queuedAt: T, durationMs: 4000, tokens: 9000, toolCalls: 3,
  }));
  mkdirSync(workflows, { recursive: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(workflows, `${wfId}.json`), json({ ...record, runId: wfId, workflowProgress: progress }));
  writeFileSync(join(folder, 'journal.jsonl'), agents.flatMap((agent) => [
    { type: 'started', agentId: agent.id, label: agent.label, phase: 'Develop' }, { type: 'result', agentId: agent.id, result: { answer: 'a' } },
  ]).map(json).join('\n') + '\n');
  for (const agent of agents) writeFileSync(join(folder, `agent-${agent.id}.jsonl`), `${json(assistant(`m-${agent.id}`))}\n`);
  return folder;
}

/** A develop record of `runId` in launch folder launch-<launch>, ended at `end`, whose result holds `edits`, or whose logs hold `logs` when `edits` is null. */
function record(s, { runId = 'run-a', end = END, edits = null, logs = [], launch = 1, workflowName = 'develop-cycle', status = 'completed' } = {}) {
  return {
    timestamp: iso(end), taskId: 't', script: 'engine text', workflowName, status, startTime: T, durationMs: 1000, logs,
    result: edits === null ? { status: 'halted', haltReason: 'cut' } : { status: 'done', statusSync: edits },
    args: { root: s.root, runId, target: { repo: REPO }, launchDir: `${s.root}/runs/${runId}/launch-${launch}` },
  };
}

const statusEdit = (file, id, value = 'done', extra = {}) => ({ planPath: file, id, key: 'status', value, ...extra });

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

function cli(args) {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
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

section('store-admin --help names fold, and tools/CLAUDE.md has a row for store-fold.mjs');
{
  const help = cli(['--help']);
  ok(help.stdout.includes('fold --root <root> [--config-dir <dir>] [--map <file>]') && help.stdout.includes('fold --root <root> --clear <wf id> <plan path>'), 'the usage names both forms of fold');
  ok(/^\| `store-fold\.mjs` \|/m.test(readFileSync(join(REPO_ROOT, 'tools/CLAUDE.md'), 'utf8')), 'tools/CLAUDE.md has a row for store-fold.mjs');
  eq(json(fold.SKIP_REASONS), json({ fileFold: 'file-fold', laterEvent: 'later-event' }), 'SKIP_REASONS is exported');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
