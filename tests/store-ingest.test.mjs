// tools/store-admin.mjs ingest: how it loads the runtime runs of a state root into the store, one transaction per run,
// with each state a run can be in at ingest, the project rules and the map, the rows it writes and updates, and its
// refusals. Every store, host config folder and state root is built under os.tmpdir() by the test, and no real record
// is read.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, appendFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { foldsCase } from '../tools/trash.mjs';

const CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
// Imported at run time, so a tree without the tool fails one assertion and not the entire file.
const admin = await import(pathToFileURL(CLI).href).catch((err) => ({ loadError: err }));
const storeDb = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-db.mjs')).href).catch((err) => ({ loadError: err }));
const settings = await import(pathToFileURL(join(REPO_ROOT, 'tools/project-settings.mjs')).href).catch((err) => ({ loadError: err }));
const mode = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-mode.mjs')).href).catch((err) => ({ loadError: err }));

const T = 1_790_000_000_000;
const REPO = 'E:/repos/app';
const FOLDS = foldsCase(process.platform);
const PLAN_PATH = 'plans/p/plan.md';
// How long the processes of the concurrent case wait for each other to start before each goes on alone.
const READY_LIMIT_MS = 60_000;
const tempRoots = [];

const json = (value) => JSON.stringify(value);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const iso = (offsetMs) => new Date(T + offsetMs).toISOString();
const slashed = (path) => path.replace(/\\/g, '/');

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-ingest-'));
  tempRoots.push(folder);
  return folder;
}

/** A state root with a new store and a projects.json, and an empty host config folder. */
function setup(projects = { [REPO]: { changePolicy: 'focused' } }) {
  const root = slashed(tempFolder());
  const config = join(tempFolder(), 'config');
  const storePath = admin.initStore(root);
  writeFileSync(join(root, 'projects.json'), json(projects));
  mkdirSync(config);
  return { root, config, storePath };
}

function raw(storePath, fn) {
  const db = new DatabaseSync(storePath);
  try { return fn(db); } finally { db.close(); }
}

const rows = (storePath, sql, ...args) => raw(storePath, (db) => db.prepare(sql).all(...args));
// An empty object for no row, so a broken case fails its own assertions and does not stop the file.
const one = (storePath, sql, ...args) => rows(storePath, sql, ...args)[0] ?? {};
const countOf = (storePath, table) => one(storePath, `SELECT count(*) AS n FROM ${table}`).n;

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
function allRows(storePath) {
  return raw(storePath, (db) => {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all();
    return tables.map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => json(r)).sort().join(' | ')}`).join('\n');
  });
}

const checkText = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};

/** What ingestStore returns, or the error it throws, so one broken case fails its own assertions and not the entire file. */
const ingest = (setupValue, options = {}) => {
  try {
    return admin.ingestStore(setupValue.root, { configDir: setupValue.config, now: T + 9_000_000, ...options });
  } catch (err) {
    return err;
  }
};

function cli(args, env = {}) {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

const sessionDir = (config, session = 'sess') => join(config, 'projects', 'proj', session);
const runFolderOf = (config, id, session) => join(sessionDir(config, session), 'subagents', 'workflows', id);

function writeLines(path, lines) {
  writeFileSync(path, lines.map((line) => (typeof line === 'string' ? line : json(line))).join('\n') + '\n');
}

/** One transcript line of type assistant with the given spend. */
function assistant(id, { input = 10, output = 5, at = 0 } = {}) {
  return {
    type: 'assistant', timestamp: iso(at), effort: 'high',
    message: {
      id, model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [],
      usage: {
        input_tokens: input, output_tokens: output, cache_read_input_tokens: 100, cache_creation_input_tokens: 50,
        cache_creation: { ephemeral_5m_input_tokens: 20, ephemeral_1h_input_tokens: 30 }, service_tier: 'standard',
        output_tokens_details: { thinking_tokens: 2 },
      },
    },
  };
}

/**
 * Writes one runtime run: its record, its journal with a started and a result line per agent of `agents`, and a
 * transcript per agent unless `transcript` is false. Each agent is { id, label, index, input, at, cached, transcript,
 * entry }, and an agent with no id is a record entry alone.
 */
function writeRun(config, wfId, { record, agents = [], session, journal = true, recordText }) {
  const workflows = join(sessionDir(config, session), 'workflows');
  const folder = runFolderOf(config, wfId, session);
  const progress = agents.map((agent) => ({
    type: 'workflow_agent', index: agent.index, label: agent.label, model: 'claude-opus-5-5', state: agent.state ?? 'done',
    ...(agent.id ? { agentId: agent.id, startedAt: T + (agent.at ?? 0), queuedAt: T, durationMs: 4000, tokens: 9000, toolCalls: 3 } : {}),
    ...(agent.cached ? { cached: true } : {}), ...agent.entry,
  }));
  mkdirSync(workflows, { recursive: true });
  mkdirSync(folder, { recursive: true });
  if (record !== null) writeFileSync(join(workflows, `${wfId}.json`), recordText ?? json({ ...record, runId: wfId, workflowProgress: progress }));
  if (journal) {
    writeLines(join(folder, 'journal.jsonl'), agents.filter((agent) => agent.id).flatMap((agent) => [
      { type: 'started', agentId: agent.id, label: agent.label, phase: 'Develop' },
      { type: 'result', agentId: agent.id, result: { answer: agent.label } },
    ]));
  }
  for (const agent of agents.filter((a) => a.id && a.transcript !== false)) {
    writeLines(join(folder, `agent-${agent.id}.jsonl`), [assistant(`m-${agent.id}`, { input: agent.input ?? 10, at: agent.at ?? 0 })]);
  }
  return folder;
}

function record(root, args = {}, overrides = {}) {
  return {
    timestamp: iso(600_000), taskId: 't', script: 'engine text', workflowName: 'develop-cycle', status: 'completed',
    startTime: T, durationMs: 600_000, logs: [], result: { status: 'done', haltReason: 'none left' },
    args: { root, runId: 'run-a', target: { repo: REPO }, changePolicy: 'focused', ...args }, ...overrides,
  };
}

const DEV_PLANS = [
  { id: 'blk', planPath: PLAN_PATH },
  { id: 'pass-1', blocks: [{ id: 'b1', planPath: PLAN_PATH }, { id: 'b2', planPath: PLAN_PATH }] },
];
const DEV_AGENTS = [
  { id: 'a1', index: 1, label: 'develop blk r1', input: 11 },
  { id: 'a2', index: 2, label: 'quality blk r1', input: 12 },
  { id: 'a3', index: 3, label: 'develop-closing blk', input: 13 },
  { id: 'a4', index: 4, label: 'develop pass-1 r1', input: 14 },
  { id: 'a5', index: 5, label: 'final-sweep', input: 15 },
  { index: 6, label: 'park:blk', state: 'error', entry: { error: 'never started' } },
];

/** A develop run of run-a in launch folder launch-2, with six agents. */
function writeDevRun(s, wfId = 'wf_dev', extra = {}) {
  return writeRun(s.config, wfId, {
    record: record(s.root, { plans: DEV_PLANS, launchDir: `${s.root}/runs/run-a/launch-2`, ...extra.args }, extra.overrides),
    agents: extra.agents ?? DEV_AGENTS,
  });
}

/** Seeds the project of REPO with a plan at the develop run's plan path that holds blocks b1 and b2. */
function seedPlan(s) {
  const db = storeDb.openStore(s.storePath);
  try {
    storeDb.withWrite(db, (d) => {
      d.prepare('INSERT INTO project(project_id, key, name, settings_json, created_at) VALUES (1, ?, ?, ?, ?)').run(REPO, settings.projectName(REPO, FOLDS), '{"seeded":true}', T);
      d.prepare("INSERT INTO plan(plan_id, project_id, name, kind, state, working_path, writer_case, created_at) VALUES (1, 1, 'plans/p/plan', 'authored', 'approved', ?, 'none', ?)").run(`${s.root}/${PLAN_PATH}`, T);
      d.prepare("INSERT INTO block(plan_id, key, status, created_at) VALUES (1, 'b1', 'todo', ?), (1, 'b2', 'todo', ?)").run(T, T);
    });
  } finally {
    db.close();
  }
}

const countsText = (result) => (result instanceof Error ? result.message
  : Object.entries(result.counts).filter(([, n]) => n > 0).map(([state, n]) => `${state} ${n}`).join(', '));
const linesOf = (result) => (result instanceof Error ? [result.message] : result.lines);

if (admin.loadError || storeDb.loadError || settings.loadError) {
  ok(false, `the store tools load (${(admin.loadError ?? storeDb.loadError ?? settings.loadError).message})`);
} else {

section('each state of a run at ingest: no record, no root named, other root, fault, no project and written, then unchanged');
{
  const s = setup();
  const otherRoot = slashed(tempFolder());
  writeRun(s.config, 'wf_a_folder', { record: null, agents: [{ id: 'x1', index: 1, label: 'develop blk r1' }] });
  writeRun(s.config, 'wf_b_noroot', { record: record(s.root, {}, { args: {} }) });
  writeRun(s.config, 'wf_c_other', { record: record(otherRoot) });
  // An absolute state folder outside a runs folder, with no root named, gives a tie whose root is null.
  writeRun(s.config, 'wf_c_rootless', { record: record(s.root, {}, { args: { stateDir: `${s.root}/elsewhere/run-x` } }) });
  writeRun(s.config, 'wf_d_fault', { record: record(s.root, { runId: 'run-f' }), agents: [{ id: 'f1', index: 1, label: 'develop blk r1', state: 5 }] });
  writeRun(s.config, 'wf_e_noproject', { record: record(s.root, { runId: 'lost-run', target: { repo: 'E:/nowhere/repo' } }) });
  writeDevRun(s);

  const run = cli(['ingest', '--root', s.root, '--config-dir', s.config]);
  eq(run.code, 0, `ingest exits 0 when it ran to its end, also with a fault and a run it could not place (${run.stderr.trim()})`);
  const out = run.stdout.trim().split('\n');
  for (const line of ['no record: 1', 'no root named: 1', 'other root: 2', 'fault: 1', 'no project: 1', 'written: 1', 'unchanged: 0', 'updated: 0', 'fault recorded: 0']) {
    ok(out.includes(line), `...and prints the count line "${line}"`);
  }
  ok(out.includes('wf_e_noproject no project: run lost-run'), '...and the run key of the run whose project no rule resolves, after its runtime id');
  ok(out.some((line) => /^wf_d_fault fault: .*wf_d_fault\.json workflowProgress\[0\]\.state: is missing or malformed$/.test(line)), `...and the fault of the faulty run (${out.find((l) => l.startsWith('wf_d_fault'))})`);
  eq(rows(s.storePath, 'SELECT wf_id FROM workflow_run').map((r) => r.wf_id).join(','), 'wf_dev', 'only the run it could place and that has no fault is written');
  eq(rows(s.storePath, 'SELECT key FROM run').map((r) => r.key).join(','), 'run-a', '...and no run row of a skipped run is written');
  eq(checkText(s.root), '', '...and the store passes check');

  const before = allRows(s.storePath);
  const again = ingest(s);
  eq(countsText(again), 'no record 1, no root named 1, other root 2, fault 1, no project 1, unchanged 1', 'a second ingest of the same files counts the written run as unchanged');
  ok(allRows(s.storePath) === before, '...and every table holds the same rows');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('ingest compares the root of a record with its own root in canonical form, so a link to the root names it and a relative root names none');
{
  const s = setup();
  const link = slashed(join(tempFolder(), 'link'));
  let linked = true;
  try { symlinkSync(s.root, link, 'junction'); } catch { linked = false; }
  if (linked) {
    writeRun(s.config, 'wf_link', { record: record(link) });
    writeRun(s.config, 'wf_other', { record: record(slashed(tempFolder()), { runId: 'run-o' }) });
    // From the folder above the root, the relative root would resolve to the root itself.
    writeRun(s.config, 'wf_relative', { record: record(basename(s.root), { runId: 'run-r', stateDir: `${s.root}/runs/run-r` }) });
    const cwd = process.cwd();
    let viaReal = null;
    let viaLink = null;
    try {
      process.chdir(dirname(s.root));
      viaReal = ingest(s);
      viaLink = ingest({ ...s, root: link });
    } finally {
      process.chdir(cwd);
    }
    eq(countsText(viaReal), 'other root 2, written 1', 'ingest typed with the real path takes the record that names the link, and counts the other root and the relative root as other roots');
    eq(countsText(viaLink), 'other root 2, unchanged 1', '...and so does ingest typed with the link');
    eq(rows(s.storePath, 'SELECT wf_id FROM workflow_run').map((r) => r.wf_id).join(','), 'wf_link', '...and the store holds that run alone');
  } else {
    ok(true, 'this platform lets the test make no link, so the case is skipped');
  }
}

section('a changed record updates its run, and a fault in a transcript of a run the store holds sets ingest_fault and, with the same record, changes nothing else');
{
  const s = setup();
  const folder = writeDevRun(s);
  ingest(s);
  const firstRecordDoc = one(s.storePath, 'SELECT raw_record_document_id AS id FROM workflow_run').id;
  writeDevRun(s, 'wf_dev', { overrides: { result: { status: 'halted', haltReason: 'blocked' } } });
  const updated = ingest(s);
  eq(countsText(updated), 'updated 1', 'a record whose hash changed is counted as updated');
  const wr = one(s.storePath, 'SELECT outcome, halt_reason, raw_record_document_id AS doc FROM workflow_run');
  eq(`${wr.outcome} ${wr.halt_reason}`, 'halted blocked', '...and its workflow run row takes the new values');
  eq(rows(s.storePath, "SELECT document_id, is_current, replaces_document_id FROM document WHERE kind = 'run-record' ORDER BY document_id").map((r) => `${r.is_current}:${r.replaces_document_id}`).join(','),
    `0:null,1:${firstRecordDoc}`, '...and a new current run-record document replaces the old one');
  eq(wr.doc === firstRecordDoc, false, '...which the workflow run names');
  eq(countOf(s.storePath, "document WHERE kind = 'journal'"), 1, 'an unchanged journal keeps its one document');
  eq(countOf(s.storePath, 'agent_execution'), 6, '...and no execution is added twice');
  eq(checkText(s.root), '', '...and the store passes check');

  const before = allRows(s.storePath);
  appendFileSync(join(folder, 'agent-a1.jsonl'), 'not json\n');
  const faulted = ingest(s);
  eq(countsText(faulted), 'fault recorded 1', 'a fault in a run the store holds is counted as fault recorded');
  ok(linesOf(faulted).some((line) => /^wf_dev fault recorded: .*agent-a1\.jsonl line 2: is not a JSON object$/.test(line)), `...and its fault is printed (${linesOf(faulted)[0]})`);
  ok(/agent-a1\.jsonl line 2: is not a JSON object$/.test(one(s.storePath, 'SELECT ingest_fault FROM workflow_run').ingest_fault), '...and set as ingest_fault');
  raw(s.storePath, (db) => db.exec('UPDATE workflow_run SET ingest_fault = NULL'));
  ok(allRows(s.storePath) === before, '...and nothing else changed');
  eq(checkText(s.root), '', '...and the store passes check');

  ingest(s);
  // The fault lay in a transcript, so the record's hash is the same once the transcript reads clean again.
  writeLines(join(folder, 'agent-a1.jsonl'), [assistant('m-a1', { input: 41 })]);
  const cleared = ingest(s);
  eq(countsText(cleared), 'updated 1', 'a held run whose fault is set and whose files read clean again is updated, though its record hash is the same');
  eq(one(s.storePath, 'SELECT ingest_fault FROM workflow_run').ingest_fault, null, '...and its ingest_fault is cleared');
  eq(one(s.storePath, "SELECT input_tokens FROM agent_execution WHERE runtime_agent_id = 'a1'").input_tokens, 41, '...and its executions take the spend of the transcript read again');
  eq(countsText(ingest(s)), 'unchanged 1', '...and the ingest after it counts the run as unchanged');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a run whose transcript has a fault and whose project no rule resolves is counted as no project with one line, and writes nothing');
{
  const s = setup();
  const folder = writeRun(s.config, 'wf_lost', { record: record(s.root, { runId: 'lost-run', target: { repo: 'E:/nowhere/repo' } }), agents: [{ id: 'l1', index: 1, label: 'develop blk r1' }] });
  appendFileSync(join(folder, 'agent-l1.jsonl'), 'not json\n');
  const result = ingest(s);
  eq(countsText(result), 'no project 1', 'the run is counted as no project');
  eq(linesOf(result).filter((line) => line.startsWith('wf_lost')).join(' | '), 'wf_lost no project: run lost-run', '...with the one line of its run key');
  eq(countOf(s.storePath, 'run'), 0, '...and no row is written');
}

section('a record that cannot be parsed names no root, so its run is counted as no root named and gets no line');
{
  const s = setup();
  writeRun(s.config, 'wf_cut', { record: record(s.root), recordText: json(record(s.root)).slice(0, 40) });
  const result = ingest(s);
  eq(countsText(result), 'no root named 1', 'a record cut short is counted as no root named');
  eq(linesOf(result).filter((line) => line.startsWith('wf_cut')).length, 0, '...and gets no line of its own');
  eq(countOf(s.storePath, 'run'), 0, '...and no row is written');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a run with two faults prints the first and how many more, and writes nothing');
{
  const s = setup();
  writeRun(s.config, 'wf_two', { record: record(s.root), agents: [{ id: 'g1', index: 1, label: 'develop blk r1', state: 5 }, { id: 'g2', index: 2, label: 'develop blk r1', state: 6 }] });
  const result = ingest(s);
  ok(/^wf_two fault: .*workflowProgress\[0\]\.state: is missing or malformed \(and 1 more\)$/.test(linesOf(result)[0]), `the first fault and the count of the others (${linesOf(result)[0]})`);
  eq(countOf(s.storePath, 'run'), 0, '...and no row is written');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a fraction or a number past the safe integers, which an INTEGER column refuses, gives null or a fault, and the runs after it still ingest; a fault of a transcript writes the run with no call');
{
  const s = setup();
  const agent = (id, extra) => ({ id, index: 1, label: 'develop blk r1', ...extra });
  writeRun(s.config, 'wf_a_times', { record: record(s.root, { runId: 'run-t' }), agents: [
    agent('t1', { entry: { durationMs: 4000.5, queuedAt: T + 0.5, toolCalls: 1e20, tokens: 2.5 } }),
    agent('t2', { index: 2, label: 'develop blk r99999999999999999999' }),
  ] });
  writeRun(s.config, 'wf_b_start', { record: record(s.root, { runId: 'run-s' }, { startTime: T + 0.5 }) });
  writeRun(s.config, 'wf_c_index', { record: record(s.root, { runId: 'run-i' }), agents: [agent('i1', { index: 1e20 })] });
  writeRun(s.config, 'wf_d_usage', { record: record(s.root, { runId: 'run-u' }), agents: [agent('u1', { input: 1e20 })] });
  writeRun(s.config, 'wf_e_launch', { record: record(s.root, { runId: 'run-l', launchDir: `${s.root}/runs/run-l/launch-99999999999999999999` }) });
  writeDevRun(s, 'wf_z_dev');
  const result = ingest(s);
  eq(countsText(result), 'fault 2, written 3, fault recorded 1', 'a run with such a value is written, counted as a fault or, for a value of a transcript, written with its fault, and the run after it is written');
  const lines = linesOf(result);
  for (const [wfId, state, field] of [['wf_b_start', 'fault', 'startTime'], ['wf_c_index', 'fault', 'workflowProgress\\[0\\]\\.index'], ['wf_d_usage', 'fault recorded', 'message\\.usage\\.input_tokens']]) {
    ok(lines.some((line) => new RegExp(`^${wfId} ${state}: .* ${field}.*: is missing or malformed$`).test(line)), `...and ${wfId} prints the fault of its ${field.replace(/\\/g, '')} (${lines.find((l) => l.startsWith(wfId))})`);
  }
  eq(rows(s.storePath, 'SELECT wf_id FROM workflow_run ORDER BY wf_id').map((r) => r.wf_id).join(','), 'wf_a_times,wf_d_usage,wf_e_launch,wf_z_dev', '...and a run whose record has a fault of its own gets no row');
  const usage = one(s.storePath, `SELECT w.ingest_fault, (SELECT count(*) FROM agent_execution e WHERE e.workflow_run_id = w.workflow_run_id) AS executions,
    (SELECT count(*) FROM document d WHERE d.part = w.wf_id) AS documents FROM workflow_run w WHERE w.wf_id = 'wf_d_usage'`);
  ok(/input_tokens.*: is missing or malformed$/.test(usage.ingest_fault ?? '') && usage.executions === 0 && usage.documents === 2,
    `...and the run whose transcript has the fault holds it in ingest_fault, its record and journal documents and no execution (${json(usage)})`);
  const before = allRows(s.storePath);
  eq(countsText(ingest(s, { now: T + 9_500_000 })), 'fault 2, unchanged 3, fault recorded 1', 'a second ingest at a later time counts the run with the same record hash and fault line as fault recorded');
  ok(allRows(s.storePath) === before, '...and writes nothing');
  const times = one(s.storePath, "SELECT queued_at, started_at, ended_at, tool_calls, context_tokens FROM agent_execution WHERE runtime_agent_id = 't1'");
  eq(json(times), json({ queued_at: null, started_at: T, ended_at: null, tool_calls: null, context_tokens: null }),
    'a fractional queue time, duration and context figure, and a tool count past the safe integers, are stored as null');
  const bigRound = one(s.storePath, "SELECT c.role, c.part, c.unit_id, c.round_id FROM agent_call c JOIN agent_execution e ON e.agent_call_id = c.agent_call_id WHERE e.runtime_agent_id = 't2'");
  eq(json(bigRound), json({ role: 'develop', part: 'blk r99999999999999999999', unit_id: null, round_id: null }),
    'a label whose round is past the safe integers parses as no form, a call of the launch with the rest of the label as its part');
  eq(one(s.storePath, "SELECT l.n FROM launch l JOIN run r ON r.run_id = l.run_id WHERE r.key = 'run-l'").n, 0, 'a launch folder whose number is past the safe integers gives launch 0');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('the rows of a new develop run: run, launch, workflow run, documents, units, rounds, calls, unit_block and executions');
{
  const s = setup();
  seedPlan(s);
  writeDevRun(s);
  const result = ingest(s);
  eq(countsText(result), 'written 1', 'the run is written');
  const run = one(s.storePath, 'SELECT * FROM run');
  eq(`${run.key} ${run.run_id_arg} ${run.project_id}`, 'run-a run-a 1', 'the run row has the state folder name as its key, args.runId, and the project the store holds');
  const launch = one(s.storePath, 'SELECT * FROM launch');
  eq(json([launch.n, launch.engine, launch.reserve_case, launch.key_secret, launch.reserved_at, launch.target_repo]), json([2, 'develop-cycle', 'unreserved', null, null, REPO]),
    'the launch is number 2 of the launch-2 folder, unreserved, with no secret or reserve time, and the record\'s engine and repo');
  const wr = one(s.storePath, 'SELECT * FROM workflow_run');
  const recordFile = readFileSync(join(sessionDir(s.config), 'workflows', 'wf_dev.json'));
  eq(json([wr.wf_id, wr.session_id, wr.engine, wr.target_repo, wr.was_resumed, wr.change_policy, wr.status, wr.outcome, wr.halt_reason, wr.started_at, wr.ended_at, wr.ingest_version, wr.ingest_fault, wr.ingested_at]),
    json(['wf_dev', 'sess', 'develop-cycle', REPO, 0, 'focused', 'completed', 'done', 'none left', T, T + 600_000, admin.INGEST_VERSION, null, T + 9_000_000]),
    'the workflow run holds the runtime id, session, engine, repo, resumed flag, change policy, status, outcome, halt reason, times and ingest version');
  eq(json([JSON.parse(wr.args_json ?? '{}').runId, JSON.parse(wr.result_json ?? '{}').status]), json(['run-a', 'done']), '...and the args and the result as JSON');
  eq(wr.record_sha256, createHash('sha256').update(recordFile).digest('hex'), '...and the hash of the record file');
  const docs = rows(s.storePath, `SELECT d.kind, d.part, d.format, d.scope_case, d.launch_id, d.run_id, b.text FROM document d JOIN document_body b ON b.body_id = d.body_id ORDER BY d.kind`);
  eq(docs.map((d) => `${d.kind}:${d.part}:${d.format}:${d.scope_case}:${d.launch_id}:${d.run_id}`).join(','), 'journal:wf_dev:jsonl:launch:1:null,run-record:wf_dev:json:launch:1:null',
    'the record and the journal are documents of the launch with the runtime id as part');
  const recordText = docs[1]?.text ?? '{}';
  ok(!recordText.includes('engine text') && JSON.parse(recordText).runId === 'wf_dev', '...and the record document holds the record without its script');
  eq((docs[0]?.text ?? '').trim().split('\n').length, 10, '...and the journal document holds each journal line');
  eq(rows(s.storePath, 'SELECT key, kind FROM unit ORDER BY key').map((u) => `${u.key}:${u.kind}`).join(','), 'blk:block,pass-1:pass', 'a unit per launch and key, with its kind');
  eq(rows(s.storePath, 'SELECT u.key, r.n, r.is_closing FROM round r JOIN unit u USING (unit_id) ORDER BY u.key, r.n').map((r) => `${r.key}:${r.n}:${r.is_closing}`).join(','), 'blk:1:0,blk:2:1,pass-1:1:0',
    'a round per unit and number, the closing pass one past the highest round with its flag');
  eq(rows(s.storePath, `SELECT c.role, c.part, c.scope_case, u.key AS unit, r.n FROM agent_call c LEFT JOIN unit u ON u.unit_id = c.unit_id
      LEFT JOIN round r ON r.round_id = c.round_id ORDER BY c.agent_call_id`).map((c) => `${c.role}:${c.unit}:${c.n}:${c.scope_case}`).join(','),
    'develop:blk:1:round,quality:blk:1:round,develop:blk:2:round,develop:pass-1:1:round,sweep:null:null:launch,park:blk:null:unit', 'a call per launch, unit, round, role and part, a call with no unit at launch scope');
  eq(rows(s.storePath, 'SELECT u.key, b.key AS block FROM unit_block ub JOIN unit u USING (unit_id) JOIN block b USING (block_id) ORDER BY b.key').map((r) => `${r.key}:${r.block}`).join(','), 'pass-1:b1,pass-1:b2',
    'the pass unit gets a unit_block row for each member block the store holds, and a unit whose block the store lacks gets none');
  const a1 = one(s.storePath, "SELECT * FROM agent_execution WHERE runtime_agent_id = 'a1'");
  eq(json([a1.progress_index, a1.label, a1.phase, a1.model_requested, a1.model_resolved, a1.effort, a1.service_tier, a1.state, a1.is_cached, a1.queued_at, a1.started_at, a1.ended_at, a1.tool_calls, a1.context_tokens, a1.usage_source]),
    json([1, 'develop blk r1', 'Develop', 'claude-opus-5-5', 'claude-opus-5-5', 'high', 'standard', 'done', 0, T, T, T + 4000, 3, 9000, 'transcript']), 'an execution holds the values the reader gives');
  eq(json([a1.input_tokens, a1.output_tokens, a1.cache_read_tokens, a1.cache_write_5m_tokens, a1.cache_write_1h_tokens, a1.thinking_tokens, a1.turns, a1.partial_messages, JSON.parse(a1.return_json ?? '{}').answer]),
    json([11, 5, 100, 20, 30, 2, 1, 0, 'develop blk r1']), '...and the spend of its transcript and its return');
  const parked = one(s.storePath, 'SELECT * FROM agent_execution WHERE runtime_agent_id IS NULL');
  eq(json([parked.progress_index, parked.state, parked.error, parked.usage_source, parked.input_tokens]), json([6, 'error', 'never started', 'none', null]), 'an entry with no agent id is an execution keyed by its index, with usage_source none');
  eq(countOf(s.storePath, 'project'), 1, 'the project the store held is used and no second one is added');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a held round that a closing call names takes is_closing 1, and a held round that no closing call names keeps 0');
{
  const s = setup();
  const launchDir = `${s.root}/runs/run-a/launch-1`;
  const roundsText = () => rows(s.storePath, 'SELECT u.key, r.n, r.is_closing FROM round r JOIN unit u USING (unit_id) ORDER BY u.key, r.n').map((r) => `${r.key}:${r.n}:${r.is_closing}`).join(',');
  // With no closing label in the first record, round 2 of each unit is held with is_closing 0.
  writeRun(s.config, 'wf_open', { record: record(s.root, { launchDir }), agents: [{ id: 'o1', index: 1, label: 'quality blk r2' }, { id: 'o2', index: 2, label: 'quality other r2' }] });
  ingest(s);
  eq(roundsText(), 'blk:2:0,other:2:0', 'the first record holds round 2 of each unit with is_closing 0');
  writeRun(s.config, 'wf_closing', { record: record(s.root, { launchDir }), agents: [{ id: 'c1', index: 1, label: 'develop blk r1' }, { id: 'c2', index: 2, label: 'develop-closing blk' }] });
  ingest(s);
  eq(roundsText(), 'blk:1:0,blk:2:1,other:2:0', 'a record whose closing label names round 2 of blk gives that held round is_closing 1, and round 2 of the other unit keeps 0');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('heldPlanOf finds a plan by its path with case folded where case folds, so a develop record that spells the plan path in another case links its unit');
{
  const OTHER_REPO = 'E:/repos/other';
  const SPELLED = 'Plans/P/Plan.md';
  const spelledPlans = DEV_PLANS.map((row) => ({ ...row, planPath: row.planPath && SPELLED, blocks: row.blocks?.map((b) => ({ ...b, planPath: SPELLED })) }));
  const s = setup({ [REPO]: {}, [OTHER_REPO]: {} });
  seedPlan(s);
  writeDevRun(s, 'wf_dev', { args: { plans: spelledPlans } });
  writeDevRun(s, 'wf_other', { args: { runId: 'run-o', target: { repo: OTHER_REPO }, plans: spelledPlans, launchDir: `${s.root}/runs/run-o/launch-1` } });
  eq(countsText(ingest(s)), 'written 2', 'both develop runs are written');
  eq(rows(s.storePath, "SELECT b.key FROM unit_block ub JOIN unit u USING (unit_id) JOIN launch l USING (launch_id) JOIN run r USING (run_id) JOIN block b USING (block_id) WHERE r.key = 'run-a' ORDER BY b.key").map((r) => r.key).join(','),
    FOLDS ? 'b1,b2' : '', `the pass whose record spells the plan path in another case ${FOLDS ? 'gets both unit_block rows' : 'gets none'} on ${process.platform}`);
  eq(countOf(s.storePath, "unit_block ub JOIN unit u USING (unit_id) JOIN launch l USING (launch_id) JOIN run r USING (run_id) WHERE r.key = 'run-o'"), 0,
    '...and a run of another project that names the same path gets none');
  eq(checkText(s.root), '', '...and the store passes check');

  // The file exists, so the canonical form of each spelling takes the case on disk. The canonical form stands for the
  // seeded path, since the root's text may differ from its real path, such as by a short name.
  mkdirSync(join(s.root, 'plans', 'p'), { recursive: true });
  writeFileSync(join(s.root, PLAN_PATH), 'plan');
  const exact = mode.canonicalPath?.(`${s.root}/${PLAN_PATH}`) ?? `${s.root}/${PLAN_PATH}`;
  raw(s.storePath, (d) => {
    d.prepare('UPDATE plan SET working_path = ? WHERE plan_id = 1').run(exact);
    d.prepare("INSERT INTO plan(plan_id, project_id, name, kind, state, working_path, writer_case, created_at) VALUES (2, 1, 'plans/p/upper', 'authored', 'draft', ?, 'none', ?)").run(exact.toUpperCase(), T);
  });
  const held = (planPath) => {
    const db = storeDb.openStore(s.storePath, { readOnly: true });
    try { return json(admin.heldPlanOf?.(db, planPath)); } finally { db.close(); }
  };
  const [one, two] = [json({ plan_id: 1, project_id: 1 }), json({ plan_id: 2, project_id: 1 })];
  eq(held(exact), one, 'heldPlanOf gives the plan whose working_path is the canonical form of the path');
  eq(held(exact.toUpperCase()), FOLDS ? one : two, FOLDS
    ? `...and on ${process.platform}, where the two rows name one file, the row whose text is the canonical form wins over the exact text`
    : `...and on ${process.platform}, where case does not fold, the other spelling is another file`);
  raw(s.storePath, (d) => d.prepare('UPDATE plan SET working_path = ? WHERE plan_id = 1').run(exact.replace('/plans/p/', '/plans/./p/')));
  eq(held(exact), FOLDS ? json(null) : one, FOLDS
    ? '...and when no row that names the file holds its canonical form, two rows give none'
    : '...and a path with a . segment still finds its one row');
  eq(held(null), json(null), '...and a path that is no text gives none');
}

section('the project row: its name from projectName and its settings from projects.json, or {} for a key from the map that file lacks');
{
  const s = setup();
  writeFileSync(join(s.root, admin.IMPORT_MAP_FILE), json({ runs: { 'lost-*': 'E:/mapped/repo' } }));
  writeRun(s.config, 'wf_1', { record: record(s.root) });
  writeRun(s.config, 'wf_2', { record: record(s.root, { runId: 'lost-run', target: { repo: 'E:/nowhere/repo' } }) });
  eq(countsText(ingest(s)), 'written 2', 'both runs are written, the second through the default map');
  eq(rows(s.storePath, 'SELECT key, name, settings_json FROM project ORDER BY key').map((p) => `${p.key}|${p.name}|${p.settings_json}`).join(','),
    `E:/mapped/repo|${settings.projectName('E:/mapped/repo', FOLDS)}|{},${REPO}|${settings.projectName(REPO, FOLDS)}|{"changePolicy":"focused"}`, 'one project row per key');
  const named = join(tempFolder(), 'other-map.json');
  writeFileSync(named, json({ repos: { 'E:/nowhere*': REPO } }));
  const s2 = setup();
  writeRun(s2.config, 'wf_3', { record: record(s2.root, { runId: 'lost-run', target: { repo: 'E:/nowhere/repo' } }) });
  const run = cli(['ingest', '--root', s2.root, '--map', named], { CLAUDE_CONFIG_DIR: s2.config });
  eq(run.code, 0, `--map names the map, and the config folder defaults to $CLAUDE_CONFIG_DIR (${run.stderr.trim()})`);
  ok(run.stdout.includes('written: 1'), '...and the run is written through the named map');
  eq(one(s2.storePath, 'SELECT p.key FROM run JOIN project p USING (project_id)').key, REPO, '...under the project the map names');
  eq(checkText(s.root) + checkText(s2.root), '', '...and both stores pass check');
  const s3 = setup();
  const rowsText = (storePath) => rows(storePath, 'SELECT key, name, settings_json FROM project ORDER BY key').map((p) => `${p.key}|${p.name}|${p.settings_json}`).join(',');
  const { projects } = admin.rootProjects?.(s3.root) ?? {};
  const ids = raw(s3.storePath, (d) => ['E:/mapped/repo', REPO, REPO, FOLDS ? REPO.toLowerCase() : REPO].map((key) => admin.projectIdOf?.(d, key, projects, T)));
  eq(rowsText(s3.storePath), rowsText(s.storePath), 'projectIdOf adds the project rows ingest adds, with the name and the settings of projects.json');
  eq(json(ids), json([1, 2, 2, 2]), '...and gives the held row for a key the store holds, also typed in another case where case folds');
  eq(checkText(s3.root), '', '...and the store passes check');
}

section('a run the store holds keeps its project, so with no rule that resolves it a fault is cleared, a changed record is updated and a new launch is written');
{
  const s = setup();
  const mapFile = join(tempFolder(), 'side-map.json');
  writeFileSync(mapFile, json({ runs: { 'lost-run': REPO } }));
  const lostArgs = { runId: 'lost-run', target: { repo: 'E:/nowhere/repo' } };
  const agents = [{ id: 'l1', index: 1, label: 'develop blk r1', input: 7 }];
  const folder = writeRun(s.config, 'wf_lost', { record: record(s.root, lostArgs), agents });
  eq(countsText(ingest(s, { mapFile })), 'written 1', 'the run is written through a named map');
  appendFileSync(join(folder, 'agent-l1.jsonl'), 'not json\n');
  eq(countsText(ingest(s)), 'fault recorded 1', 'with no map, a fault in the held run is recorded');
  writeLines(join(folder, 'agent-l1.jsonl'), [assistant('m-l1', { input: 8 })]);
  const cleared = ingest(s);
  eq(countsText(cleared), 'updated 1', 'with no map, the held run whose files read clean again is updated and not counted as no project');
  eq(linesOf(cleared).filter((line) => line.startsWith('wf_lost')).length, 0, '...and gets no line');
  eq(one(s.storePath, 'SELECT ingest_fault FROM workflow_run').ingest_fault, null, '...and its ingest_fault is cleared');
  writeRun(s.config, 'wf_lost', { record: record(s.root, lostArgs, { result: { status: 'halted', haltReason: 'blocked' } }), agents });
  eq(countsText(ingest(s)), 'updated 1', 'with no map, a changed record of the held run is updated');
  eq(one(s.storePath, 'SELECT outcome FROM workflow_run').outcome, 'halted', '...and its row takes the new values');
  writeRun(s.config, 'wf_lost2', { record: record(s.root, { ...lostArgs, launchDir: `${s.root}/runs/lost-run/launch-2` }) });
  eq(countsText(ingest(s)), 'written 1, unchanged 1', 'with no map, a new workflow run of a run the store holds is written');
  eq(rows(s.storePath, 'SELECT w.wf_id, l.n, p.key FROM workflow_run w JOIN launch l USING (launch_id) JOIN run r USING (run_id) JOIN project p USING (project_id) ORDER BY w.wf_id')
    .map((r) => `${r.wf_id}:${r.n}:${r.key}`).join(','), `wf_lost:0:${REPO},wf_lost2:2:${REPO}`, '...in a new launch of that run, under the run\'s project');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('runProject resolves the map, then backlogDir, then the repo key, then the work tree folder');
{
  const projects = { 'E:/repos/app': {}, 'E:/repos/app/sub': {}, 'E:/repos/other': {} };
  const map = { runs: [['r*', 'E:/m/prefix'], ['run-x', 'E:/m/exact'], ['run-xy*', 'E:/m/longer']], repos: [['E:/repos/other*', 'E:/m/repo']] };
  const empty = { runs: [], repos: [] };
  const name = (key) => settings.projectName(key, FOLDS);
  const cases = [
    ['run-x', {}, map, 'E:/m/exact', 'the map names the run key exactly'],
    ['run-xyz', {}, map, 'E:/m/longer', 'of several prefixes the longest text wins'],
    ['run-q', { target: { repo: 'E:/repos/other/wt' } }, map, 'E:/m/prefix', 'a run key match wins over a repo match'],
    ['zzz', { target: { repo: 'E:/repos/other/wt' } }, map, 'E:/m/repo', 'the map names a prefix of the repo path'],
    ['zzz', { backlogDir: `E:/state/backlog/${name('E:/repos/app')}`, target: { repo: 'E:/repos/other' } }, empty, 'E:/repos/app', 'the backlogDir folder name wins over the repo'],
    ['zzz', { backlogDir: 'E:/state/backlog/unknown-1234', target: { repo: 'E:/repos/other' } }, empty, 'E:/repos/other', 'a backlogDir that names no key falls through to the repo'],
    ['zzz', { target: { repo: 'E:/repos/app/sub/deep' } }, empty, 'E:/repos/app/sub', 'a repo below a key takes the longest key'],
    ['zzz', { target: { repo: 'E:\\repos\\app' } }, empty, 'E:/repos/app', 'a repo that is a key, with backslashes'],
    ['zzz', { target: { repo: `E:/aipg-wt/${name('E:/repos/other')}/wt-1` } }, empty, 'E:/repos/other', 'a work tree folder takes the key its project folder names'],
    ['zzz', { target: { repo: 'E:/nowhere/x' } }, empty, null, 'no rule resolves'],
    ['zzz', undefined, empty, null, 'a record with no args resolves through the map alone'],
    ['zzz', { target: { repo: 'E:/x' } }, { runs: [['zzz', 'e:/repos/app']], repos: [] }, FOLDS ? 'E:/repos/app' : 'e:/repos/app', 'a map key that projects.json holds in another case takes its spelling where case folds'],
    ['abc', {}, { runs: [['abc', 'E:/m/exact'], ['abc*', 'E:/m/prefix']], repos: [] }, 'E:/m/exact', 'an exact text wins over a prefix text of the same stem'],
    ['abc', {}, { runs: [['abc*', 'E:/m/prefix'], ['abc', 'E:/m/exact']], repos: [] }, 'E:/m/exact', '...whichever comes first in the map'],
    ['abcd', {}, { runs: [['abc', 'E:/m/exact'], ['abc*', 'E:/m/prefix']], repos: [] }, 'E:/m/prefix', '...and a text the exact text does not match takes the prefix text'],
    ['zzz', {}, { runs: [['zzz', 'E:\\repos\\app']], repos: [] }, 'E:/repos/app', 'a map key with backslashes names the key of projects.json'],
    ['zzz', {}, { runs: [['zzz', 'E:/repos/app//']], repos: [] }, 'E:/repos/app', 'a map key with a trailing slash names the key of projects.json'],
    ['zzz', {}, { runs: [['zzz', 'E:\\']], repos: [] }, 'E:/', '...and the slash of a drive root stays'],
    ['zzz', { target: { repo: 'E:/repos/app-tools/wt' } }, { runs: [], repos: [['E:/repos/app/*', 'E:/m/app']] }, null, 'a prefix text that ends in a slash keeps it, so a sibling folder with a longer name does not match'],
    ['zzz', { target: { repo: 'E:/repos/app' } }, { runs: [], repos: [['E:\\repos\\app\\*', 'E:/m/app']] }, 'E:/repos/app', '...nor the folder of the stem itself, with backslashes'],
    ['zzz', { target: { repo: 'E:/repos/app/wt' } }, { runs: [], repos: [['E:\\repos\\app\\*', 'E:/m/app']] }, 'E:/m/app', '...and a path below it matches'],
  ];
  for (const [runKey, args, mapValue, expected, label] of cases) eq(admin.runProject(runKey, args, projects, mapValue), expected, label);
}

section('the map file: a missing default is empty, and a named missing file, no JSON or another shape is refused with one line');
{
  const s = setup();
  writeRun(s.config, 'wf_1', { record: record(s.root) });
  const missing = cli(['ingest', '--root', s.root, '--config-dir', s.config, '--map', join(s.root, 'absent.json')]);
  eq(missing.code, 1, 'a named map that does not exist is refused');
  ok(/^store-admin: The import map .*absent\.json cannot be read: /.test(missing.stderr) && missing.stderr.trim().split('\n').length === 1, `...with one line (${missing.stderr.trim()})`);
  const badFile = join(s.root, 'bad.json');
  writeFileSync(badFile, '{ "runs": ');
  const bad = cli(['ingest', '--root', s.root, '--config-dir', s.config, '--map', badFile]);
  eq(bad.code, 1, 'a map that is no JSON is refused');
  ok(/^store-admin: The import map .*bad\.json is no JSON: /.test(bad.stderr) && bad.stderr.trim().split('\n').length === 1, `...with one line (${bad.stderr.trim()})`);
  for (const [label, value] of [['an array', []], ['an unknown section', { other: {} }], ['a value that is no text', { runs: { a: 5 } }], ['a section that is no object', { repos: ['x'] }], ['an empty value', { runs: { a: '' } }]]) {
    writeFileSync(badFile, json(value));
    const refusal = ingest(s, { mapFile: badFile });
    ok(/holds another shape\. It must be a JSON object whose "runs", "repos" and "plans"/.test(String(refusal?.message)), `a map with ${label} is refused (${refusal?.message})`);
  }
  eq(countOf(s.storePath, 'run'), 0, '...and a refused map writes nothing');
  writeFileSync(join(s.root, 'projects.json'), '[');
  const badProjects = ingest(s);
  ok(/projects\.json does not parse as JSON/.test(String(badProjects?.message)), `a projects.json that is no JSON is refused (${badProjects?.message})`);
  eq(checkText(s.root), '', '...and the store passes check');
}

section('the run key and run_id_arg, launch 0, and a launch the store already holds');
{
  const s = setup();
  writeRun(s.config, 'wf_refine', { record: record(s.root, { runId: 'run-r' }, { workflowName: 'refine-cycle' }) });
  const stateDir = `${s.root}/runs/no-args-run`;
  writeRun(s.config, 'wf_noargs', { record: { ...record(s.root), args: undefined, result: { stateDir } } });
  writeFileSync(join(s.root, admin.IMPORT_MAP_FILE), json({ runs: { 'no-args-run': REPO } }));
  const db = storeDb.openStore(s.storePath);
  storeDb.withWrite(db, (d) => {
    d.prepare('INSERT INTO project(project_id, key, name, settings_json, created_at) VALUES (1, ?, ?, ?, ?)').run(REPO, 'n', '{}', T);
    d.prepare("INSERT INTO run(run_id, project_id, key, run_id_arg, created_at) VALUES (1, 1, 'run-held', 'run-held', ?)").run(T);
    d.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, key_secret, reserved_at, created_at) VALUES (1, 3, 'reserved-engine', 'reserved', 's', ?, ?)").run(T, T);
  });
  db.close();
  writeRun(s.config, 'wf_held', { record: record(s.root, { runId: 'run-held', launchDir: `${s.root}/runs/run-held/launch-3` }) });
  eq(countsText(ingest(s)), 'written 3', 'the three runs are written');
  eq(rows(s.storePath, 'SELECT key, run_id_arg FROM run ORDER BY key').map((r) => `${r.key}=${r.run_id_arg}`).join(','), 'no-args-run=no-args-run,run-held=run-held,run-r-refine=run-r',
    'a refine run is keyed by its state folder, with args.runId as run_id_arg, and a record with no args takes the folder name for both');
  eq(rows(s.storePath, 'SELECT r.key, l.n, l.engine, l.reserve_case FROM launch l JOIN run r USING (run_id) ORDER BY r.key').map((l) => `${l.key}:${l.n}:${l.engine}:${l.reserve_case}`).join(','),
    'no-args-run:0:develop-cycle:unreserved,run-held:3:reserved-engine:reserved,run-r-refine:0:refine-cycle:unreserved', 'a run with no launch folder gets launch 0, and a launch the store holds is left as it is');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('run_id_arg of a run that a launch folder or args.stateDir ties');
{
  const s = setup();
  const refine = { workflowName: 'refine-cycle' };
  writeRun(s.config, 'wf_refused', { record: record(s.root, { runId: 'run-q-refine', launchDir: `${s.root}/runs/run-q-refine/launch-1` }, { ...refine, status: 'failed' }) });
  writeRun(s.config, 'wf_relaunch', { record: record(s.root, { runId: 'run-q', launchDir: `${s.root}/runs/run-q-refine/launch-2` }, refine) });
  writeRun(s.config, 'wf_state', { record: record(s.root, { runId: 'run-s', stateDir: `${s.root}/runs/state-s` }, refine) });
  writeRun(s.config, 'wf_case', { record: record(s.root, { runId: 'Run-C', launchDir: `${s.root}/runs/run-c/launch-1` }) });
  writeRun(s.config, 'wf_bare', { record: record(s.root, { runId: 'run-b', launchDir: `${s.root}/runs/-refine/launch-1` }, refine) });
  eq(countsText(ingest(s)), 'written 5', 'the five runs are written');
  eq(rows(s.storePath, 'SELECT key, run_id_arg FROM run ORDER BY key').map((r) => `${r.key}=${r.run_id_arg}`).join(','),
    `-refine=-refine,run-c=${FOLDS ? 'Run-C' : 'run-c'},run-q-refine=run-q,state-s=run-s`,
    'a refine run whose first record names a runId with the suffix stores the runId without it, a record that names args.stateDir keeps args.runId, a runId that names its launch folder in another case keeps its spelling where case folds, and a run key that is the suffix alone stays whole');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('two records of one launch folder give one launch with two workflow runs, and two engines with no launch folder share launch 0');
{
  const s = setup();
  writeRun(s.config, 'wf_x', { record: record(s.root, { launchDir: `${s.root}/runs/run-a/launch-1` }), agents: [{ id: 'x1', index: 1, label: 'develop blk r1' }] });
  writeRun(s.config, 'wf_y', { record: record(s.root, { launchDir: `${s.root}/runs/run-a/launch-1` }), agents: [{ id: 'y1', index: 1, label: 'develop blk r1' }] });
  writeRun(s.config, 'wf_z_dev', { record: record(s.root, { runId: 'run-b' }) });
  writeRun(s.config, 'wf_z_review', { record: record(s.root, { runId: 'run-b' }, { workflowName: 'review' }), agents: [{ id: 'r1', index: 1, label: 'review:u1/lens-a' }] });
  ingest(s);
  eq(rows(s.storePath, 'SELECT r.key, l.n, group_concat(w.wf_id) AS ids FROM workflow_run w JOIN launch l USING (launch_id) JOIN run r USING (run_id) GROUP BY l.launch_id ORDER BY r.key').map((l) => `${l.key}:${l.n}:${l.ids}`).join(','),
    'run-a:1:wf_x,wf_y,run-b:0:wf_z_dev,wf_z_review', 'one launch per launch folder, and one launch 0 for the records with none');
  eq(rows(s.storePath, "SELECT engine FROM workflow_run WHERE wf_id LIKE 'wf_z%' ORDER BY wf_id").map((r) => r.engine).join(','), 'develop-cycle,review', '...whose workflow runs hold the two engine names');
  eq(countOf(s.storePath, "unit WHERE key = 'blk'"), 1, 'the two workflow runs of one launch share its unit');
  eq(one(s.storePath, "SELECT c.part, u.key FROM agent_call c JOIN unit u USING (unit_id) WHERE c.role = 'review'").part, 'lens-a', 'a review label gives its unit and lens');
  eq(checkText(s.root), '', '...and the store passes check');
}

// The outcome columns of a workflow run and of the units it reports on.
const runOutcome = (storePath, wfId) => one(storePath, 'SELECT outcome, halt_kind FROM workflow_run WHERE wf_id = ?', wfId);
const unitOutcomes = (storePath, runKey) => rows(storePath, `SELECT u.key, u.kind, u.outcome, u.halt_kind, u.reported_rounds, u.reported_closing_pass,
  u.reported_regression, u.reported_json FROM unit u JOIN launch l USING (launch_id) JOIN run r USING (run_id) WHERE r.key = ? ORDER BY u.key`, runKey);
const unitLine = (u) => `${u.key}:${u.outcome}:${u.halt_kind}:${u.reported_rounds}:${u.reported_closing_pass}:${u.reported_regression}`;
const ledgerRow = (id, extra) => ({ id, status: 'done (staged)', outcome: 'done', haltKind: null, rounds: 2, closingPass: false, regression: false, ...extra });

section('a develop or refine record with the outcome fields writes them to its workflow run and to each unit it reports on');
{
  const s = setup();
  seedPlan(s);
  const ledger = [ledgerRow('blk', { status: 'BLOCKED (agent died)', outcome: 'blocked', haltKind: 'agent-dead', rounds: 3, closingPass: true, regression: true }), ledgerRow('pass-1')];
  writeDevRun(s, 'wf_dev', { agents: [], overrides: { result: { status: 'BLOCKED (x)', outcome: 'blocked', haltKind: 'agent-dead', haltReason: 'died', ledger } } });
  const refineResult = { status: 'needs-answers (x)', outcome: 'needs-answers', haltKind: 'needs-answers', halted: true, rounds: 2, nextStep: 'ask the user' };
  writeRun(s.config, 'wf_refine', { record: record(s.root, { runId: 'run-r' }, { workflowName: 'refine-cycle', result: refineResult }) });
  writeRun(s.config, 'wf_review', { record: record(s.root, { runId: 'run-v' }, { workflowName: 'review', result: { status: 'done (x)', outcome: 'other', haltKind: 'k' } }) });
  eq(countsText(ingest(s)), 'written 3', 'the runs are written');
  eq(json(runOutcome(s.storePath, 'wf_dev')), json({ outcome: 'blocked', halt_kind: 'agent-dead' }), 'a develop run takes outcome and halt_kind from the fields');
  eq(json(runOutcome(s.storePath, 'wf_refine')), json({ outcome: 'needs-answers', halt_kind: 'needs-answers' }), '...and so does a refine run');
  eq(json(runOutcome(s.storePath, 'wf_review')), json({ outcome: 'done (x)', halt_kind: null }), 'a record of another engine keeps its status as its outcome and gets no halt kind');
  const dev = unitOutcomes(s.storePath, 'run-a');
  eq(dev.map((u) => `${u.kind}:${unitLine(u)}`).join(','), 'block:blk:blocked:agent-dead:3:1:1,pass:pass-1:done:null:2:0:0',
    'a ledger with two rows gives each its unit\'s outcome, halt kind, rounds, closing pass and regression, adding a block and a pass unit the launch lacks');
  eq(dev.map((u) => JSON.parse(u.reported_json ?? '{}').id).join(','), 'blk,pass-1', '...and the entire row as reported_json');
  eq(rows(s.storePath, 'SELECT u.key, b.key AS block FROM unit_block ub JOIN unit u USING (unit_id) JOIN block b USING (block_id) ORDER BY b.key').map((r) => `${r.key}:${r.block}`).join(','),
    'pass-1:b1,pass-1:b2', '...and a pass unit it adds gets its unit_block rows');
  const main = unitOutcomes(s.storePath, 'run-r-refine');
  eq(main.map((u) => `${u.kind}:${unitLine(u)}`).join(','), 'main:main:needs-answers:needs-answers:2:null:null', 'a refine run gives its main unit the run\'s outcome and halt kind and its rounds');
  eq(json(JSON.parse(main[0]?.reported_json ?? '{}')), json({ status: 'needs-answers (x)', outcome: 'needs-answers', haltKind: 'needs-answers', halted: true, rounds: 2 }), '...and the result without nextStep as reported_json');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a develop or refine record with no outcome field takes the token of the longest phrase its status starts with');
{
  const s = setup();
  const statuses = [
    ['develop-cycle', 'done (all blocks staged)', 'done'], ['develop-cycle', 'run complete (1 block(s) parked)', 'run-complete'],
    ['develop-cycle', 'partial slice complete (x)', 'partial-slice'], ['develop-cycle', 'nothing to run (no todo blocks)', 'nothing-to-run'],
    ['develop-cycle', 'BLOCKED (x)', 'blocked'], ['develop-cycle', 'halted (x)', 'halted'], ['develop-cycle', 'stopped on token budget (x)', 'stopped'],
    ['develop-cycle', 'run complete with more words', 'run-complete'], ['develop-cycle', 'pending (x)', null], ['develop-cycle', undefined, null],
    ['refine-cycle', 'converged (x)', 'converged'], ['refine-cycle', 'needs-answers (x)', 'needs-answers'],
    ['refine-cycle', 'dismissal-contested (x)', 'dismissal-contested'], ['refine-cycle', 'rounds-exhausted (x)', 'rounds-exhausted'],
    ['refine-cycle', 'BLOCKED (x)', 'blocked'], ['refine-cycle', 'halted (x)', 'halted'], ['refine-cycle', 'done (x)', null],
  ];
  statuses.forEach(([engine, status], i) => {
    writeRun(s.config, `wf_s${String(i).padStart(2, '0')}`, { record: record(s.root, { runId: `run-${i}` }, { workflowName: engine, result: status === undefined ? { haltReason: '' } : { status } }) });
  });
  const ledgerStatuses = ['done (staged)', 'done-unstaged (x)', 'no-changes (x)', 'BLOCKED (x)', 'blocked (x)', 'backlogged (x)', 'parked (x)', 'pending (x)'];
  const ledger = ledgerStatuses.map((status, i) => ({ id: `u${i}`, status, rounds: 1 }));
  writeRun(s.config, 'wf_ledger', { record: record(s.root, { runId: 'run-ledger' }, { result: { status: 'done (x)', ledger } }) });
  ingest(s);
  statuses.forEach(([engine, status, expected], i) => {
    eq(json(runOutcome(s.storePath, `wf_s${String(i).padStart(2, '0')}`)), json({ outcome: expected, halt_kind: null }), `${engine} status ${JSON.stringify(status)} gives the outcome ${expected} and no halt kind`);
  });
  eq(unitOutcomes(s.storePath, 'run-ledger').map((u) => `${u.key}:${u.outcome}:${u.halt_kind}`).join(','),
    'u0:done:null,u1:done-unstaged:null,u2:no-changes:null,u3:blocked:null,u4:blocked:null,u5:backlogged:null,u6:parked:null,u7:null:null',
    'a ledger row with no outcome field takes the token of its status, and a status no phrase starts gives null');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('two workflow runs of one launch that report on one unit: the later ended_at gives its values, in either order of ingest');
{
  const launchDir = (s) => `${s.root}/runs/run-a/launch-1`;
  const devRecord = (s, at, status) => record(s.root, { launchDir: launchDir(s), plans: DEV_PLANS }, {
    timestamp: iso(at), result: { status: 'done (x)', outcome: 'done', haltKind: null, ledger: [ledgerRow('blk', { status: `${status} (x)`, outcome: status })] },
  });
  for (const order of [['wf_early', 'wf_late'], ['wf_late', 'wf_early']]) {
    const s = setup();
    const records = { wf_early: devRecord(s, 1_000, 'blocked'), wf_late: devRecord(s, 2_000, 'done') };
    for (const wfId of order) {
      writeRun(s.config, wfId, { record: records[wfId] });
      ingest(s);
    }
    eq(unitOutcomes(s.storePath, 'run-a').map((u) => `${u.key}:${u.outcome}`).join(','), 'blk:done', `ingested ${order.join(' then ')}, the run that ended later gives the unit its values`);
  }
  const s = setup();
  writeRun(s.config, 'wf_b', { record: devRecord(s, 1_000, 'blocked') });
  writeRun(s.config, 'wf_a', { record: devRecord(s, 1_000, 'done') });
  ingest(s);
  eq(unitOutcomes(s.storePath, 'run-a').map((u) => `${u.key}:${u.outcome}`).join(','), 'blk:blocked', 'with equal ended_at, the run with the higher workflow_run_id gives the values');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a replayed record replaces the outcome values, a row of an older ingest version is written again, and an unchanged record changes nothing');
{
  const s = setup();
  const result = (status, ledger) => ({ status: `${status} (x)`, outcome: status, haltKind: null, ledger });
  writeDevRun(s, 'wf_dev', { overrides: { result: result('done', [ledgerRow('blk'), ledgerRow('pass-1')]) } });
  ingest(s);
  writeDevRun(s, 'wf_dev', { overrides: { result: { ...result('halted', [ledgerRow('blk', { status: 'backlogged (x)', outcome: 'backlogged', haltKind: 'parked', rounds: 5 })]), haltKind: 'parked' } } });
  eq(countsText(ingest(s)), 'updated 1', 'a replayed record with other values is updated');
  eq(json(runOutcome(s.storePath, 'wf_dev')), json({ outcome: 'halted', halt_kind: 'parked' }), '...and its workflow run takes the new outcome and halt kind');
  eq(unitOutcomes(s.storePath, 'run-a').map(unitLine).join(','), 'blk:backlogged:parked:5:0:0,pass-1:null:null:null:null:null',
    '...and each unit the new ledger names takes its values, and a unit it no longer names holds null');

  raw(s.storePath, (db) => db.exec("UPDATE workflow_run SET ingest_version = 'ingest-1', outcome = 'halted (x)', halt_kind = NULL; UPDATE unit SET outcome = NULL"));
  eq(countsText(ingest(s)), 'updated 1', 'a row whose ingest_version is older is written again, though its record hash is unchanged');
  eq(json({ ...runOutcome(s.storePath, 'wf_dev'), version: one(s.storePath, 'SELECT ingest_version FROM workflow_run').ingest_version }),
    json({ outcome: 'halted', halt_kind: 'parked', version: admin.INGEST_VERSION }), '...and takes the outcome columns and the current version');
  eq(unitOutcomes(s.storePath, 'run-a').map((u) => `${u.key}:${u.outcome}`).join(','), 'blk:backlogged,pass-1:null', '...and its units take their values again');

  const before = allRows(s.storePath);
  eq(countsText(ingest(s)), 'unchanged 1', 'the unchanged record a second time is unchanged');
  ok(allRows(s.storePath) === before, '...and every table holds the same rows');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a launch takes the target_repo of its later workflow run that holds one, in either order of ingest, and keeps its value when none holds one');
{
  const launchRepo = (storePath, runKey) => one(storePath, 'SELECT l.target_repo FROM launch l JOIN run r USING (run_id) WHERE r.key = ?', runKey).target_repo;
  // The run rule gives every run its project, so a record that names another repo or none still ingests.
  const repoSetup = () => {
    const s = setup();
    writeFileSync(join(s.root, admin.IMPORT_MAP_FILE), json({ runs: { 'run-a': REPO } }));
    return s;
  };
  const repoRecord = (s, at, repo) => record(s.root, { launchDir: `${s.root}/runs/run-a/launch-1`, target: repo === null ? null : { repo } }, { timestamp: iso(at) });
  for (const order of [['wf_early', 'wf_late'], ['wf_late', 'wf_early']]) {
    const s = repoSetup();
    const records = { wf_early: repoRecord(s, 1_000, 'E:/repos/early'), wf_late: repoRecord(s, 2_000, 'E:/repos/late') };
    for (const wfId of order) {
      writeRun(s.config, wfId, { record: records[wfId] });
      ingest(s);
    }
    eq(launchRepo(s.storePath, 'run-a'), 'E:/repos/late', `ingested ${order.join(' then ')}, the run that ended later gives the launch its repo`);
  }
  const equal = repoSetup();
  writeRun(equal.config, 'wf_a', { record: repoRecord(equal, 1_000, 'E:/repos/a') });
  writeRun(equal.config, 'wf_b', { record: repoRecord(equal, 1_000, 'E:/repos/b') });
  ingest(equal);
  const higher = one(equal.storePath, 'SELECT target_repo FROM workflow_run ORDER BY workflow_run_id DESC LIMIT 1').target_repo;
  eq(`${launchRepo(equal.storePath, 'run-a')}|${countOf(equal.storePath, "workflow_run WHERE target_repo IN ('E:/repos/a', 'E:/repos/b')")}`, `${higher}|2`,
    'with equal ended_at, the run with the higher workflow_run_id gives the repo');
  const none = repoSetup();
  writeRun(none.config, 'wf_early', { record: repoRecord(none, 1_000, 'E:/repos/early') });
  writeRun(none.config, 'wf_late', { record: repoRecord(none, 2_000, null) });
  ingest(none);
  eq(launchRepo(none.storePath, 'run-a'), 'E:/repos/early', 'a later run that holds no repo leaves the launch the repo of the run that holds one');

  const s = setup();
  const db = storeDb.openStore(s.storePath);
  storeDb.withWrite(db, (d) => {
    d.prepare('INSERT INTO project(project_id, key, name, settings_json, created_at) VALUES (1, ?, ?, ?, ?)').run(REPO, 'n', '{}', T);
    const body = storeDb.storeBody(d, 'source');
    const source = d.prepare("INSERT INTO import_source(path, sha256, body_id, imported_at, importer_version) VALUES ('x', 'y', ?, ?, 'v') RETURNING import_source_id").get(body.body_id, T).import_source_id;
    d.prepare("INSERT INTO run(run_id, project_id, key, run_id_arg, created_at) VALUES (1, 1, 'run-held', 'run-held', ?), (2, 1, 'run-imp', 'run-imp', ?), (3, 1, 'run-kept', 'run-kept', ?)").run(T, T, T);
    d.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, key_secret, reserved_at, created_at) VALUES (1, 1, 'develop-cycle', 'reserved', 's', ?, ?)").run(T, T);
    d.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at, import_source_id, source_ordinal) VALUES (2, 1, 'develop-cycle', 'unreserved', ?, ?, 1)").run(T, source);
    d.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, target_repo, created_at) VALUES (3, 1, 'develop-cycle', 'unreserved', 'E:/repos/kept', ?)").run(T);
  });
  db.close();
  for (const runId of ['run-held', 'run-imp']) writeRun(s.config, `wf_${runId}`, { record: record(s.root, { runId, launchDir: `${s.root}/runs/${runId}/launch-1` }) });
  writeRun(s.config, 'wf_kept', { record: record(s.root, { runId: 'run-kept', launchDir: `${s.root}/runs/run-kept/launch-1`, target: null }) });
  const faulted = writeRun(s.config, 'wf_fault', { record: record(s.root, { runId: 'run-fault', launchDir: `${s.root}/runs/run-fault/launch-1` }), agents: [{ id: 'f1', index: 1, label: 'develop blk r1' }] });
  appendFileSync(join(faulted, 'agent-f1.jsonl'), 'not json\n');
  eq(countsText(ingest(s)), 'written 3, fault recorded 1', 'the four runs are written, one with a fault of its transcript');
  eq(['run-held', 'run-imp', 'run-fault'].map((runKey) => launchRepo(s.storePath, runKey)).join(), [REPO, REPO, REPO].join(),
    'a reserved launch, an imported launch and the launch of a run with a fault of its transcript take the repo of the record');
  eq(launchRepo(s.storePath, 'run-kept'), 'E:/repos/kept', 'a launch whose runs hold no repo keeps its value');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a unit takes the model and effort of its ledger row in its latest report, null where the row lacks the text, and refine\'s unit main holds null');
{
  const modelLines = (storePath, runKey) => rows(storePath, `SELECT u.key, u.model, u.effort FROM unit u JOIN launch l USING (launch_id) JOIN run r USING (run_id)
    WHERE r.key = ? ORDER BY u.key`, runKey).map((u) => `${u.key}:${u.model}:${u.effort}`).join(',');
  const devRecord = (s, at, ledger) => record(s.root, { launchDir: `${s.root}/runs/run-a/launch-1`, plans: DEV_PLANS }, {
    timestamp: iso(at), result: { status: 'done (x)', outcome: 'done', haltKind: null, ledger },
  });
  for (const order of [['wf_early', 'wf_late'], ['wf_late', 'wf_early']]) {
    const s = setup();
    const records = {
      wf_early: devRecord(s, 1_000, [ledgerRow('blk', { model: 'sonnet', effort: 'medium' }), ledgerRow('pass-1', { model: 'haiku', effort: 'low' })]),
      wf_late: devRecord(s, 2_000, [ledgerRow('blk', { model: 'opus', effort: 'high' })]),
    };
    for (const wfId of order) {
      writeRun(s.config, wfId, { record: records[wfId] });
      ingest(s);
    }
    eq(modelLines(s.storePath, 'run-a'), 'blk:opus:high,pass-1:haiku:low',
      `ingested ${order.join(' then ')}, the latest report gives a unit its model and effort, and a unit the later ledger lacks keeps the earlier one's`);
  }
  const s = setup();
  writeRun(s.config, 'wf_dev', { record: devRecord(s, 1_000, [ledgerRow('blk', { model: 'opus', effort: 7 }), ledgerRow('pass-1'), ledgerRow('u-num', { model: 7, effort: 'high' })]) });
  writeRun(s.config, 'wf_refine', { record: record(s.root, { runId: 'run-r' }, { workflowName: 'refine-cycle', result: { status: 'converged (x)', model: 'opus', effort: 'high' } }) });
  eq(countsText(ingest(s)), 'written 2', 'the runs are written');
  eq(modelLines(s.storePath, 'run-a'), 'blk:opus:null,pass-1:null:null,u-num:null:high', 'a row with no model or effort, or one that is no text, gives null');
  eq(modelLines(s.storePath, 'run-r-refine'), 'main:null:null', 'refine\'s unit main holds null, whatever its result holds');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a run whose stored ingest_version is ingest-2 is updated once, fills the repo, model and effort columns, and keeps its folded_at');
{
  const s = setup();
  writeDevRun(s, 'wf_dev', { overrides: { result: { status: 'done (x)', outcome: 'done', ledger: [ledgerRow('blk', { model: 'opus', effort: 'high' })] } } });
  ingest(s);
  raw(s.storePath, (db) => db.exec("UPDATE workflow_run SET ingest_version = 'ingest-2', folded_at = 123; UPDATE launch SET target_repo = NULL; UPDATE unit SET model = NULL, effort = NULL"));
  eq(countsText(ingest(s)), 'updated 1', 'the run of the older version is updated');
  eq(json(one(s.storePath, 'SELECT w.folded_at, w.ingest_version, l.target_repo, u.model, u.effort FROM workflow_run w JOIN launch l USING (launch_id) JOIN unit u ON u.launch_id = l.launch_id WHERE u.key = \'blk\'')),
    json({ folded_at: 123, ingest_version: admin.INGEST_VERSION, target_repo: REPO, model: 'opus', effort: 'high' }), '...keeps its folded_at and fills the three columns');
  eq(countsText(ingest(s)), 'unchanged 1', '...and the next ingest counts it unchanged');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a resumed run ingested before and after its resume is one workflow run with the first executions and their spend, and the new ones');
{
  const s = setup();
  const args = { plans: DEV_PLANS };
  writeRun(s.config, 'wf_res', { record: record(s.root, args), agents: DEV_AGENTS.slice(0, 2) });
  ingest(s);
  const before = rows(s.storePath, 'SELECT runtime_agent_id, input_tokens FROM agent_execution ORDER BY runtime_agent_id');
  // The resume rewrites the record: a later start time, the first agents cached with the resume's time, and a new agent.
  const resumed = [
    { ...DEV_AGENTS[0], cached: true, at: 3_600_000, transcript: false },
    { ...DEV_AGENTS[1], cached: true, at: 3_600_000, transcript: false },
    { id: 'a9', index: 3, label: 'develop blk r2', input: 99, at: 3_700_000 },
  ];
  const folder = runFolderOf(s.config, 'wf_res');
  const journal = readFileSync(join(folder, 'journal.jsonl'), 'utf8');
  writeRun(s.config, 'wf_res', { record: record(s.root, args, { startTime: T + 3_600_000 }), agents: resumed });
  writeFileSync(join(folder, 'journal.jsonl'), journal + readFileSync(join(folder, 'journal.jsonl'), 'utf8'));
  eq(countsText(ingest(s)), 'updated 1', 'the resumed record updates the run');
  eq(countOf(s.storePath, 'workflow_run'), 1, '...and the store holds one workflow run');
  const after = rows(s.storePath, 'SELECT runtime_agent_id, input_tokens, is_cached, started_at FROM agent_execution ORDER BY runtime_agent_id');
  eq(after.map((e) => `${e.runtime_agent_id}:${e.input_tokens}:${e.is_cached}`).join(','), 'a1:11:1,a2:12:1,a9:99:0', '...the first executions with their spend, now cached, and the new one');
  eq(json(before.map((e) => e.input_tokens)), json([11, 12]), '...the same spend as before the resume');
  eq(after[0]?.started_at, T, '...and a cached execution keeps its start from its transcript');
  const wr = one(s.storePath, 'SELECT was_resumed, started_at FROM workflow_run');
  eq(`${wr.was_resumed} ${wr.started_at}`, `1 ${T}`, 'the workflow run is resumed and keeps its earliest start');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('an execution whose transcript is removed between two ingests of a changed record keeps its spend');
{
  const s = setup();
  const folder = writeRun(s.config, 'wf_gone', { record: record(s.root), agents: [DEV_AGENTS[0]] });
  ingest(s);
  rmSync(join(folder, 'agent-a1.jsonl'));
  // As a resume does, the rewritten record starts later, and no transcript is left to give the earlier start.
  writeRun(s.config, 'wf_gone', { record: record(s.root, {}, { logs: ['changed'], startTime: T + 3_600_000 }), agents: [{ ...DEV_AGENTS[0], transcript: false }] });
  eq(countsText(ingest(s)), 'updated 1', 'the changed record updates the run');
  eq(one(s.storePath, 'SELECT started_at FROM workflow_run').started_at, T, '...and the workflow run keeps the earliest start an ingest saw');
  const a1 = one(s.storePath, 'SELECT usage_source, input_tokens, output_tokens, thinking_tokens, turns, model_resolved FROM agent_execution');
  eq(json(a1), json({ usage_source: 'transcript', input_tokens: 11, output_tokens: 5, thinking_tokens: 2, turns: 1, model_resolved: 'claude-opus-5-5' }), '...and the execution keeps its spend and usage_source transcript');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a transcript that gains a message with no thinking count gives an unknown thinking sum at the update');
{
  const s = setup();
  const folder = writeRun(s.config, 'wf_think', { record: record(s.root), agents: [DEV_AGENTS[0]] });
  ingest(s);
  const noThinking = assistant('m-a1-next', { input: 4 });
  delete noThinking.message.usage.output_tokens_details;
  writeRun(s.config, 'wf_think', { record: record(s.root, {}, { logs: ['changed'] }), agents: [{ ...DEV_AGENTS[0], transcript: false }] });
  appendFileSync(join(folder, 'agent-a1.jsonl'), `${json(noThinking)}\n`);
  eq(countsText(ingest(s)), 'updated 1', 'the changed record updates the run');
  const a1 = one(s.storePath, 'SELECT usage_source, input_tokens, thinking_tokens, turns FROM agent_execution');
  eq(json(a1), json({ usage_source: 'transcript', input_tokens: 15, thinking_tokens: null, turns: 2 }), '...and the execution takes the new sums with thinking unknown, not the stored sum');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('an execution whose label is gone at a changed record keeps its stored label and its call');
{
  const s = setup();
  const folder = writeRun(s.config, 'wf_label', { record: record(s.root, { plans: DEV_PLANS }), agents: [DEV_AGENTS[0]] });
  ingest(s);
  const before = one(s.storePath, 'SELECT label, agent_call_id FROM agent_execution');
  rmSync(join(folder, 'journal.jsonl'));
  writeRun(s.config, 'wf_label', { record: record(s.root, { plans: DEV_PLANS }, { logs: ['changed'] }), agents: [{ ...DEV_AGENTS[0], label: undefined }], journal: false });
  eq(countsText(ingest(s)), 'updated 1', 'the record whose entry lost its label updates the run');
  eq(json(one(s.storePath, 'SELECT label, agent_call_id FROM agent_execution')), json(before), '...and the execution keeps its label and its call');
  eq(countOf(s.storePath, "agent_call WHERE role = 'unknown'"), 0, '...and no call of an empty label is added');
  eq(checkText(s.root), '', '...and the store passes check');
}
section('project and run keys that differ only in case are one project and one run where case folds');
{
  const s = setup();
  writeFileSync(join(s.root, admin.IMPORT_MAP_FILE), json({ runs: { 'run-1': 'E:/X/repo', 'run-2': 'e:/x/repo' } }));
  writeRun(s.config, 'wf_k1', { record: record(s.root, { runId: 'run-1', target: { repo: 'E:/nowhere/a' } }) });
  writeRun(s.config, 'wf_k2', { record: record(s.root, { runId: 'run-2', target: { repo: 'E:/nowhere/a' } }) });
  writeRun(s.config, 'wf_k3', { record: record(s.root, { runId: 'Run-C', launchDir: `${s.root}/runs/Run-C/launch-1` }) });
  writeRun(s.config, 'wf_k4', { record: record(s.root, { runId: 'run-c', launchDir: `${s.root}/runs/run-c/launch-2` }) });
  eq(countsText(ingest(s)), 'written 4', 'the four runs are written');
  eq(countOf(s.storePath, "project WHERE lower(key) = 'e:/x/repo'"), FOLDS ? 1 : 2, `two map keys that differ only in case give ${FOLDS ? 'one project' : 'two projects'} on ${process.platform}`);
  eq(rows(s.storePath, "SELECT l.n FROM launch l JOIN run r USING (run_id) WHERE lower(r.key) = 'run-c' ORDER BY l.n").map((l) => l.n).join(','), '1,2', '...and two run keys that differ only in case keep both launches');
  eq(countOf(s.storePath, "run WHERE lower(key) = 'run-c'"), FOLDS ? 1 : 2, `...under ${FOLDS ? 'one run' : 'two runs'}`);
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a --config-dir or $CLAUDE_CONFIG_DIR that does not exist or is no folder is refused with one line');
{
  const s = setup();
  for (const [label, dir] of [['does not exist', join(s.root, 'nope')], ['is a file', join(s.root, 'projects.json')]]) {
    const run = cli(['ingest', '--root', s.root, '--config-dir', dir]);
    eq(run.code, 1, `a --config-dir that ${label} is refused`);
    ok(/^store-admin: The host config folder .* does not exist or is no folder\.$/.test(run.stderr.trim()) && run.stderr.trim().split('\n').length === 1, `...with one line (${run.stderr.trim()})`);
    const byEnv = cli(['ingest', '--root', s.root], { CLAUDE_CONFIG_DIR: dir });
    eq(byEnv.code, 1, `a $CLAUDE_CONFIG_DIR that ${label} is refused`);
    ok(/^store-admin: The host config folder .*, which \$CLAUDE_CONFIG_DIR names, does not exist or is no folder\.$/.test(byEnv.stderr.trim()) && byEnv.stderr.trim().split('\n').length === 1, `...with one line that names the variable (${byEnv.stderr.trim()})`);
  }
}

section('a write that fails rolls back its run, names it, and keeps the runs before it');
{
  const s = setup();
  writeRun(s.config, 'wf_0_plain', { record: record(s.root, { runId: 'run-ok' }) });
  writeRun(s.config, 'wf_1_fails', { record: record(s.root, { runId: 'run-fails' }), agents: [DEV_AGENTS[0]] });
  raw(s.storePath, (db) => db.exec("CREATE TRIGGER test_refusal BEFORE INSERT ON agent_execution BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"));
  const failure = ingest(s);
  ok(/^The runtime run wf_1_fails \(.*wf_1_fails\.json\) was not ingested, and the runs before it were\. Cause: refused by the test$/.test(String(failure?.message)), `the failure names the run and its cause (${failure?.message})`);
  eq(rows(s.storePath, 'SELECT key FROM run').map((r) => r.key).join(','), 'run-ok', '...the failed run left no row, and the run before it stays');
  eq(countOf(s.storePath, 'document'), 1, '...and none of its documents');
  // check compares the triggers with those of a new store, so the test's own trigger goes first.
  raw(s.storePath, (db) => db.exec('DROP TRIGGER test_refusal'));
  eq(checkText(s.root), '', '...and the store passes check');
}

section('four processes that ingest the same files at once all exit 0 or 3, and each run is in the store once');
{
  const s = setup();
  for (let i = 0; i < 8; i++) writeDevRun(s, `wf_p${i}`, { args: { runId: `run-${i}`, launchDir: `${s.root}/runs/run-${i}/launch-1` } });
  const processes = 4;
  const readyFolder = tempFolder();
  const runner = join(tempFolder(), 'ingest-at.mjs');
  writeFileSync(runner, `import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [href, readyFolder, ...args] = process.argv.slice(2);
const admin = await import(href);
writeFileSync(join(readyFolder, String(process.pid)), '');
for (const end = Date.now() + ${READY_LIMIT_MS}; readdirSync(readyFolder).length < ${processes} && Date.now() < end;) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}
process.exitCode = admin.main(args);
`);
  // The test holds the write lock while the processes make their first decision read, so a decision read outside the
  // transaction finds no row in every process, also on a loaded machine. The hold stays well under the busy timeout.
  const holder = new DatabaseSync(s.storePath);
  holder.exec('BEGIN IMMEDIATE');
  let runs = [];
  try {
    const children = Array.from({ length: processes }, () => new Promise((resolve) => {
      const child = spawn(process.execPath, [runner, pathToFileURL(CLI).href, readyFolder, 'ingest', '--root', s.root, '--config-dir', s.config]);
      let stderr = '';
      child.stderr.on('data', (data) => { stderr += data; });
      child.on('close', (code) => resolve({ code, stderr }));
    }));
    for (const end = Date.now() + READY_LIMIT_MS; readdirSync(readyFolder).length < processes && Date.now() < end;) await sleep(20);
    await sleep(3000);
    holder.exec('ROLLBACK');
    runs = await Promise.all(children);
  } finally {
    if (holder.isTransaction) holder.exec('ROLLBACK');
    holder.close();
  }
  ok(runs.length === processes && runs.every((r) => r.code === 0 || r.code === 3), `all four exit 0 or 3 (${runs.map((r) => `${r.code} ${r.stderr.trim()}`).join(' | ')})`);
  eq(countOf(s.storePath, 'workflow_run'), 8, '...each run is in the store once');
  eq(countOf(s.storePath, 'agent_execution'), 48, '...with each of its executions once');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a busy store exits 3 with the line the other verbs print');
{
  const s = setup();
  writeDevRun(s);
  // The busy timeout is 10,000 ms on every connection, so this case waits that long.
  const holder = new DatabaseSync(s.storePath);
  holder.exec('BEGIN IMMEDIATE');
  const run = cli(['ingest', '--root', s.root, '--config-dir', s.config]);
  holder.exec('ROLLBACK');
  holder.close();
  eq(run.code, 3, 'ingest of a store another connection holds the write lock of exits 3');
  eq(run.stderr.trim(), 'store-admin: The state store was busy, since another command held its write lock past the busy timeout. Run the same command again.', '...with the busy line of the other verbs');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a missing store is refused with one line, and --help and the usage errors name ingest');
{
  const root = slashed(tempFolder());
  const missing = cli(['ingest', '--root', root, '--config-dir', join(root, 'none')]);
  eq(missing.code, 1, 'ingest of a root with no store exits 1');
  ok(/^store-admin: No state store exists at /.test(missing.stderr) && missing.stderr.trim().split('\n').length === 1, `...with one line (${missing.stderr.trim()})`);
  const help = cli(['--help']);
  ok(help.stdout.includes('ingest --root <root> [--config-dir <dir>] [--map <file>]'), '--help names ingest with its arguments');
  ok(help.stdout.includes('An operator runs store-admin, and no agent does.'), '...and says that an operator runs it and no agent does');
  ok(/`ingest \[--config-dir <dir>\] \[--map <file>\]`/.test(readFileSync(join(REPO_ROOT, 'tools/CLAUDE.md'), 'utf8')), 'the store-admin row of tools/CLAUDE.md names ingest with its arguments');
  for (const [args, pattern] of [
    [['ingest', '--root', 'x', '--config-dir'], /--config-dir needs a folder/],
    [['ingest', '--root', 'x', '--map', '--config-dir', 'y'], /--map needs a file/],
    [['check', '--root', 'x', '--map', 'm'], /unknown argument --map for check/],
  ]) {
    const run = cli(args);
    eq(run.code, 1, `"${args.join(' ')}" exits 1`);
    ok(pattern.test(run.stderr), `...with its cause (${run.stderr.split('\n')[0]})`);
  }
  const saved = process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CLAUDE_CONFIG_DIR;
  eq(admin.hostConfigDir(null), join(homedir(), '.claude'), 'with no --config-dir and no CLAUDE_CONFIG_DIR the config folder is ~/.claude');
  if (saved !== undefined) process.env.CLAUDE_CONFIG_DIR = saved;
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
