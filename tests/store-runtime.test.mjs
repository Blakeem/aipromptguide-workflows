// tools/store-runtime.mjs: how it finds the runtime runs under a host config folder and reads one run, its tie to a
// state folder, its journal and each agent execution with its token spend, and how it turns the labels of one run into
// logical calls. Every fixture is a host config folder the test builds in a mkdtemp folder under os.tmpdir(), and no
// real record is read.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without the module fails one assertion and not the entire file.
const runtime = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-runtime.mjs')).href).catch((err) => ({ loadError: err }));

const T = 1_790_000_000_000;
const FOLDS = foldsCase(process.platform);
const SCRIPT_TEXT = 'export const meta = { name: "engine source text that no returned value may hold" };';
const tempRoots = [];

const iso = (offsetMs) => new Date(T + offsetMs).toISOString();
const json = (value) => JSON.stringify(value);

function configFolder() {
  const dir = mkdtempSync(join(tmpdir(), 'aipg-runtime-'));
  tempRoots.push(dir);
  return dir;
}

const sessionDir = (config, project = 'proj', session = 'sess') => join(config, 'projects', project, session);

/** Writes a run record and returns its path. A string is written as it is. */
function writeRecord(config, id, record, place = {}) {
  const dir = join(sessionDir(config, place.project, place.session), 'workflows');
  const path = join(dir, `${id}.json`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, typeof record === 'string' ? record : json(record));
  return path;
}

/** Creates a run folder and returns its path. */
function makeRunFolder(config, id, place = {}) {
  const dir = join(sessionDir(config, place.project, place.session), 'subagents', 'workflows', id);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Writes one line per item, an object as JSON and a string as it is. */
function writeLines(path, lines) {
  writeFileSync(path, lines.map((line) => (typeof line === 'string' ? line : json(line))).join('\n') + '\n');
}

function record(id, overrides = {}) {
  return {
    runId: id, timestamp: iso(600_000), taskId: 't1', script: SCRIPT_TEXT, scriptPath: 'E:\\x\\develop-cycle.mjs',
    workflowName: 'develop-cycle', status: 'completed', startTime: T, durationMs: 600_000, logs: [], result: {},
    args: { root: 'E:/state', runId: 'run-a' }, workflowProgress: [], ...overrides,
  };
}

function agentEntry(index, agentId, extra = {}) {
  const started = agentId
    ? { agentId, startedAt: T + index * 1000, queuedAt: T + index * 1000 - 5, durationMs: 4000, tokens: 9000 + index, toolCalls: index, phaseTitle: 'Develop' }
    : {};
  return { type: 'workflow_agent', index, label: `record label ${index}`, model: 'claude-opus-5-5', state: 'done', lastProgressAt: T, ...started, ...extra };
}

/** One transcript line of type assistant. */
function assistant(id, options = {}) {
  const usage = {
    input_tokens: options.input ?? 10, output_tokens: options.output ?? 5, cache_read_input_tokens: options.cacheRead ?? 100,
    cache_creation_input_tokens: (options.c5m ?? 20) + (options.c1h ?? 30),
    cache_creation: { ephemeral_5m_input_tokens: options.c5m ?? 20, ephemeral_1h_input_tokens: options.c1h ?? 30 },
  };
  const tier = 'tier' in options ? options.tier : 'standard';
  if (tier !== null) usage.service_tier = tier;
  if (options.thinking !== undefined) usage.output_tokens_details = { thinking_tokens: options.thinking };
  if (options.search !== undefined || options.fetch !== undefined) {
    usage.server_tool_use = { web_search_requests: options.search ?? 0, web_fetch_requests: options.fetch ?? 0 };
  }
  if (options.speed !== undefined) usage.speed = options.speed;
  const stop = 'stop' in options ? options.stop : 'end_turn';
  return {
    type: 'assistant', timestamp: iso(options.at ?? 0), effort: options.effort ?? 'high',
    message: { id, model: options.model ?? 'claude-opus-5-5', stop_reason: stop, usage, content: [] },
  };
}

const userLine = (at) => ({ type: 'user', timestamp: iso(at), message: { role: 'user', content: 'x' } });

function readRun(config, id) {
  const entry = runtime.findRuntimeRuns(config).find((e) => e.id === id);
  return runtime.readRuntimeRun(entry);
}

const execOf = (run, agentId) => run.executions.find((e) => e.agentId === agentId);
const faultOf = (run, predicate) => run.faults.find(predicate);

if (runtime.loadError) {
  ok(false, `tools/store-runtime.mjs loads (${runtime.loadError.message})`);
} else {

section('findRuntimeRuns lists one entry per runtime id found as a run record or a run folder, sorted');
{
  const config = configFolder();
  const both = writeRecord(config, 'wf_b', record('wf_b'));
  const bothFolder = makeRunFolder(config, 'wf_b');
  const recordOnly = writeRecord(config, 'wf_a', record('wf_a'), { project: 'proj', session: 'sess' });
  const folderOnly = makeRunFolder(config, 'wf_c', { project: 'other', session: 's2' });
  makeRunFolder(config, 'not-a-run');
  const runs = runtime.findRuntimeRuns(config);
  eq(runs.map((r) => r.id).join(','), 'wf_c,wf_a,wf_b', 'one entry per id, sorted by project folder, session id and id, and a folder that is no run is left out');
  eq(json(runs[2]), json({ id: 'wf_b', sessionId: 'sess', projectFolder: 'proj', recordPath: both, runFolder: bothFolder }), 'a run with a record and a folder holds its id, session id, project folder, record path and run folder');
  eq(json([runs[1].recordPath, runs[1].runFolder]), json([recordOnly, null]), 'a run with only a record has a null run folder');
  eq(json([runs[0].recordPath, runs[0].runFolder, runs[0].sessionId, runs[0].projectFolder]), json([null, folderOnly, 's2', 'other']), 'a run with only a folder has a null record path');
  eq(runtime.findRuntimeRuns(join(config, 'absent')).length, 0, 'a config folder with no projects folder holds no run');

  const fileConfig = configFolder();
  mkdirSync(join(sessionDir(fileConfig), 'subagents'), { recursive: true });
  writeFileSync(join(sessionDir(fileConfig), 'subagents', 'workflows'), 'a file where a folder belongs');
  let thrown = null;
  try {
    runtime.findRuntimeRuns(fileConfig);
  } catch (err) {
    thrown = err;
  }
  ok(thrown !== null && thrown.code !== 'ENOENT', `a folder it cannot list throws (${thrown?.code})`);
}

section('a record that holds script: the run holds the record without it, and the SHA-256 of the file bytes');
{
  const config = configFolder();
  const path = writeRecord(config, 'wf_s', record('wf_s', { workflowProgress: [agentEntry(1, 'a1')] }));
  makeRunFolder(config, 'wf_s');
  const run = readRun(config, 'wf_s');
  ok(!json(run).includes(SCRIPT_TEXT) && !('script' in run.record), 'no script text is anywhere in the returned value');
  eq(run.recordSha256, createHash('sha256').update(readFileSync(path)).digest('hex'), 'recordSha256 is the SHA-256 of the file bytes');
  eq(run.record.scriptPath, 'E:\\x\\develop-cycle.mjs', 'the other record fields stay');
  eq(run.faults.length, 0, 'a well-formed run has no fault');
}

section('a missing run record: the run with record null, its journal and its executions from the journal');
{
  const config = configFolder();
  const folder = makeRunFolder(config, 'wf_m');
  writeLines(join(folder, 'journal.jsonl'), [
    { type: 'launched' },
    { type: 'started', key: 'k1', agentId: 'a1', label: 'done agent', phase: 'P' },
    { type: 'result', key: 'k1', agentId: 'a1', result: { answer: 1 } },
    { type: 'started', key: 'k2', agentId: 'a2', label: 'failed agent' },
    { type: 'failed', key: 'k2', agentId: 'a2' },
    { type: 'started', key: 'k3', agentId: 'a3', label: 'running agent' },
  ]);
  const run = readRun(config, 'wf_m');
  eq(run.record, null, 'record is null');
  eq(run.recordSha256, null, '...and recordSha256 is null');
  eq(run.journal.length, 6, 'the journal lines are returned');
  eq(run.executions.map((e) => `${e.agentId}:${e.state}:${e.index}`).join(','), 'a1:done:null,a2:error:null,a3:start:null',
    'an agent id in the journal and in no record entry has no index, and its state is done from a result line, error from a failed line and start from a started line alone');
  eq(json(execOf(run, 'a1').result), json({ answer: 1 }), 'the result line gives the return');
  eq(execOf(run, 'a2').result, null, 'an execution with no result line has no return');
  eq(run.tie, null, 'a run with no record has no tie');
  eq(run.wasResumed, false, 'and is not resumed');

  const gone = { id: 'wf_g', sessionId: 'sess', projectFolder: 'proj', recordPath: join(sessionDir(config), 'workflows', 'wf_g.json'), runFolder: null };
  const goneRun = runtime.readRuntimeRun(gone);
  eq(json([goneRun.record, goneRun.faults]), json([null, []]), 'a record path that no longer exists gives record null and no fault');
}

section('readRuntimeRecord reads the record file alone, and readRuntimeRun builds on its result');
{
  const config = configFolder();
  const path = writeRecord(config, 'wf_h', record('wf_h', { workflowProgress: [agentEntry(1, 'a1')] }));
  const folder = makeRunFolder(config, 'wf_h');
  writeLines(join(folder, 'journal.jsonl'), ['not json']);
  writeLines(join(folder, 'agent-a1.jsonl'), ['not json']);
  const entry = runtime.findRuntimeRuns(config).find((e) => e.id === 'wf_h');
  // Read through the namespace, so a tree without the export fails these assertions and not the entire file.
  const head = typeof runtime.readRuntimeRecord === 'function' ? runtime.readRuntimeRecord(entry) : null;
  eq(json(head && [head.recordSha256, head.tie, head.faults, 'journal' in head, 'executions' in head]),
    json([createHash('sha256').update(readFileSync(path)).digest('hex'), { root: 'E:/state', stateDir: 'E:/state/runs/run-a', launchDir: null }, [], false, false]),
    'readRuntimeRecord gives the hash and tie of the record and no fault for a run whose journal and transcript are no JSON, since it reads no file of the run folder');
  writeFileSync(path, json(record('wf_h', { args: {} })));
  const run = head === null ? null : runtime.readRuntimeRun(entry, head);
  eq(json(run && [run.record.args.runId, run.tie?.root, run.recordSha256 === head.recordSha256]), json(['run-a', 'E:/state', true]),
    'readRuntimeRun takes the record, hash and tie of the result it is given and does not read the record file again');
  ok(Boolean(run?.faults.some((f) => f.file === join(folder, 'journal.jsonl'))), '...and adds the faults of the run folder');
  eq(head?.faults.length, 0, '...and leaves the faults of the result it is given as they were');
}

section('a run record that holds no JSON object is a fault that names the record file');
{
  for (const [name, text] of [['not JSON', '{ "runId": '], ['a JSON array', '[1, 2]']]) {
    const config = configFolder();
    const path = writeRecord(config, 'wf_x', text);
    makeRunFolder(config, 'wf_x');
    let run = null;
    try {
      run = readRun(config, 'wf_x');
    } catch (err) {
      ok(false, `readRuntimeRun does not throw for a record that is ${name} (${err.message})`);
      continue;
    }
    const found = faultOf(run, (f) => f.file === path);
    ok(Boolean(found) && found.field === null && found.line === null, `a record that is ${name} gives a fault naming the record file (${json(run.faults)})`);
    eq(run.record, null, `...and record null for ${name}`);
    ok(typeof run.recordSha256 === 'string', `...and still the SHA-256 of its bytes for ${name}`);
  }
}

section('a record that cannot be read is a fault, not a throw');
{
  const config = configFolder();
  const path = join(sessionDir(config), 'workflows', 'wf_d.json');
  mkdirSync(path, { recursive: true });
  let run = null;
  try {
    run = readRun(config, 'wf_d');
  } catch (err) {
    ok(false, `readRuntimeRun does not throw for a record it cannot read (${err.message})`);
  }
  ok(Boolean(run && faultOf(run, (f) => f.file === path && /cannot be read/.test(f.reason))), `a record path that is a folder gives a fault naming it (${json(run?.faults)})`);
}

section('a record whose fields fail envelopeFaults or the reader\'s own shape check gives a fault per field');
{
  const config = configFolder();
  const path = writeRecord(config, 'wf_f', record('wf_f', {
    status: 'bogus', startTime: 'soon', args: 'no object',
    workflowProgress: [
      'not an object',
      agentEntry(2, 'a2', { index: 2.5 }),
      agentEntry(3, 'a3', { state: undefined }),
      agentEntry(4, '../escape'),
      agentEntry(5, 'a5'),
      agentEntry(6, 'a5'),
      agentEntry(7, 'a7', { state: '' }),
      agentEntry(8, null),
      agentEntry(8, null),
    ],
  }));
  makeRunFolder(config, 'wf_f');
  const run = readRun(config, 'wf_f');
  const fields = run.faults.filter((f) => f.file === path).map((f) => f.field);
  for (const field of ['status', 'startTime', 'args', 'workflowProgress[0]', 'workflowProgress[1].index', 'workflowProgress[2].state', 'workflowProgress[3].agentId', 'workflowProgress[5].agentId', 'workflowProgress[6].state', 'workflowProgress[8].index']) {
    ok(fields.includes(field), `the fault names the record file and the field ${field} (${json(fields)})`);
  }
  ok(/repeats the agent id/.test(faultOf(run, (f) => f.field === 'workflowProgress[5].agentId')?.reason), 'the fault of a repeated agent id says it repeats one');
  ok(/repeats the index/.test(faultOf(run, (f) => f.field === 'workflowProgress[8].index')?.reason) && !fields.includes('workflowProgress[7].index'),
    'a second entry with no agent id and the index of an earlier one is a fault, and the first is none');
  ok(run.record !== null, 'the record is still returned beside its faults');
  const unsafe = run.executions.find((e) => e.index === 4);
  eq(json([unsafe?.agentId, unsafe?.usageSource]), json([null, 'none']), 'an entry whose agent id could leave the run folder is keyed by its index and reads no file');
  eq(run.executions.filter((e) => e.agentId === 'a5').length, 1, 'a repeated agent id gives one execution');

  const progressConfig = configFolder();
  const progressPath = writeRecord(progressConfig, 'wf_p', record('wf_p', { workflowProgress: { not: 'an array' } }));
  const progressRun = readRun(progressConfig, 'wf_p');
  ok(Boolean(faultOf(progressRun, (f) => f.file === progressPath && f.field === 'workflowProgress')), 'a workflowProgress that is no array is a fault');
  eq(progressRun.executions.length, 0, '...and gives no execution');
}

section('a missing journal: no journal lines, and each execution from the record alone');
{
  const config = configFolder();
  writeRecord(config, 'wf_j', record('wf_j', { workflowProgress: [agentEntry(1, 'a1')] }));
  makeRunFolder(config, 'wf_j');
  const run = readRun(config, 'wf_j');
  eq(run.journal.length, 0, 'no journal lines');
  eq(run.executions.map((e) => `${e.agentId}:${e.index}:${e.label}:${e.state}`).join(','), 'a1:1:record label 1:done', 'one execution, from its record entry');
  eq(run.faults.length, 0, 'a missing journal is no fault');
}

section('a journal line that is no JSON, or an agent line with no agent id, is a fault that names the file and the line');
{
  const config = configFolder();
  writeRecord(config, 'wf_jf', record('wf_jf'));
  const folder = makeRunFolder(config, 'wf_jf');
  const path = join(folder, 'journal.jsonl');
  writeLines(path, [
    { type: 'launched' },
    '{ not json',
    { type: 'started', key: 'k1', label: 'no id' },
    { type: 'result', key: 'k1', agentId: '../x' },
    { type: 'started', key: 'k2', agentId: 'a2', label: 'fine' },
    { type: 'started', key: 'k3', agentId: '' },
    { type: 'failed', key: 'k4' },
    { type: 'failed', key: 'k5', agentId: 0 },
  ]);
  const run = readRun(config, 'wf_jf');
  eq(json(run.faults.map((f) => [f.file, f.line, f.field])), json([[path, 2, null], [path, 3, 'agentId'], [path, 4, 'agentId'], [path, 6, 'agentId'], [path, 7, 'agentId'], [path, 8, 'agentId']]),
    'one fault per bad line, each with the file and its line number');
  eq(run.executions.map((e) => e.agentId).join(','), 'a2', 'the good lines still give their execution');

  const dirConfig = configFolder();
  writeRecord(dirConfig, 'wf_jd', record('wf_jd'));
  const dirJournal = join(makeRunFolder(dirConfig, 'wf_jd'), 'journal.jsonl');
  mkdirSync(dirJournal);
  let dirRun = null;
  try {
    dirRun = readRun(dirConfig, 'wf_jd');
  } catch (err) {
    ok(false, `readRuntimeRun does not throw for a journal it cannot read (${err.message})`);
  }
  ok(Boolean(dirRun && faultOf(dirRun, (f) => f.file === dirJournal && /cannot be read/.test(f.reason))), `a journal that cannot be read is a fault naming it (${json(dirRun?.faults)})`);
}

section('transcripts: missing, a line that is no JSON, one with no usage, a malformed usage and one that cannot be read');
{
  const config = configFolder();
  writeRecord(config, 'wf_t', record('wf_t', { workflowProgress: [agentEntry(1, 'a1'), agentEntry(2, 'a2'), agentEntry(3, 'a3'), agentEntry(4, 'a4'), agentEntry(5, 'a5')] }));
  const folder = makeRunFolder(config, 'wf_t');
  const badLine = join(folder, 'agent-a2.jsonl');
  writeLines(badLine, [assistant('m1', { input: 7 }), 'not json {']);
  writeLines(join(folder, 'agent-a3.jsonl'), [userLine(0), { type: 'attachment', timestamp: iso(1) }]);
  const badUsage = join(folder, 'agent-a4.jsonl');
  const malformed = assistant('m2');
  malformed.message.usage.input_tokens = 'many';
  const noId = assistant('m3', { input: 40 });
  delete noId.message.id;
  const noCacheWrite = assistant('m4', { input: 500 });
  delete noCacheWrite.message.usage.cache_creation;
  writeLines(badUsage, [assistant('m1', { input: 3 }), malformed, noId, noCacheWrite]);
  const unreadable = join(folder, 'agent-a5.jsonl');
  mkdirSync(unreadable);
  let run = null;
  try {
    run = readRun(config, 'wf_t');
  } catch (err) {
    ok(false, `readRuntimeRun does not throw for a transcript fault (${err.message})`);
  }
  if (run) {
    const missing = execOf(run, 'a1');
    eq(missing.usageSource, 'none', 'a missing transcript gives usageSource none');
    ok(['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWrite5mTokens', 'cacheWrite1hTokens', 'thinkingTokens', 'webSearchRequests', 'webFetchRequests', 'turns', 'partialMessages']
      .every((key) => key in missing && missing[key] === null), '...and every spend value null');
    ok(Boolean(faultOf(run, (f) => f.file === badLine && f.line === 2 && f.field === null)), 'a transcript line that is no JSON is a fault that names the file and line 2');
    eq(execOf(run, 'a2').inputTokens, 7, '...and the other lines still count');
    const none = execOf(run, 'a3');
    eq(json([none.usageSource, none.inputTokens, none.outputTokens, none.thinkingTokens, none.turns, none.partialMessages]), json(['transcript', 0, 0, 0, 0, 0]),
      'a transcript with no assistant line that holds a usage gives usageSource transcript, spend values 0 and turns 0');
    ok(Boolean(faultOf(run, (f) => f.file === badUsage && f.line === 2 && f.field === 'message.usage.input_tokens')), 'a usage count that is no count is a fault naming the field and line');
    ok(Boolean(faultOf(run, (f) => f.file === badUsage && f.line === 3 && f.field === 'message.id')), 'an assistant line with no message id is a fault naming message.id and line 3');
    ok(Boolean(faultOf(run, (f) => f.file === badUsage && f.line === 4 && f.field === 'message.usage.cache_creation.ephemeral_5m_input_tokens')),
      'a usage with no cache_creation is a fault naming its 5-minute cache write field and line 4');
    eq(execOf(run, 'a4').inputTokens, 3, '...and none of those lines counts');
    ok(Boolean(faultOf(run, (f) => f.file === unreadable && /cannot be read/.test(f.reason))), 'a transcript that cannot be read is a fault naming it');
    eq(execOf(run, 'a5').usageSource, 'none', '...and its execution has no spend');
  }
}

section('a record entry with no agent id is an execution keyed by its index, with no journal and no spend');
{
  const config = configFolder();
  writeRecord(config, 'wf_n', record('wf_n', { workflowProgress: [agentEntry(1, null, { state: 'error', error: 'no such model', model: 'no-such-model' })] }));
  const folder = makeRunFolder(config, 'wf_n');
  writeLines(join(folder, 'journal.jsonl'), [{ type: 'launched' }, { type: 'failed', key: 'k1', agentId: '' }]);
  const run = readRun(config, 'wf_n');
  const [execution] = run.executions;
  eq(json([run.faults.length, run.executions.length, run.journal.length]), json([0, 1, 2]),
    'a failed journal line with an empty agent id, the host\'s line for an agent it never started, is no fault and names no execution');
  eq(json([execution.agentId, execution.index, execution.state, execution.error, execution.label, execution.modelRequested]),
    json([null, 1, 'error', 'no such model', 'record label 1', 'no-such-model']), 'the execution holds its index, state, error, label and model');
  eq(json([execution.usageSource, execution.inputTokens, execution.result, execution.startedAt]), json(['none', null, null, null]), '...and no spend, return or time');
}

section('one execution per agent id of the record or the journal: label, phase, models, effort, times, tool calls and context figure');
{
  const config = configFolder();
  writeRecord(config, 'wf_l', record('wf_l', { workflowProgress: [agentEntry(1, 'a1'), agentEntry(2, 'a2'), agentEntry(3, 'a3'), agentEntry(4, 'a4', { label: '', phaseTitle: undefined })] }));
  const folder = makeRunFolder(config, 'wf_l');
  writeLines(join(folder, 'journal.jsonl'), [
    { type: 'launched' },
    { type: 'started', key: 'k1', agentId: 'a1', label: 'journal label', phase: 'Journal phase' },
    { type: 'result', key: 'k1', agentId: 'a1', result: { ok: true } },
    { type: 'started', key: 'k2', agentId: 'a2' },
    { type: 'started', key: 'k3', agentId: 'a3' },
    { type: 'started', key: 'k5', agentId: 'a5', label: 'journal only' },
  ]);
  writeFileSync(join(folder, 'agent-a1.meta.json'), json({ description: 'meta label', workflowPhase: 'Meta phase', model: 'opus' }));
  writeFileSync(join(folder, 'agent-a2.meta.json'), json({ description: 'meta label 2', workflowPhase: 'Meta phase 2', model: 'sonnet' }));
  const badMeta = join(folder, 'agent-a3.meta.json');
  writeFileSync(badMeta, '{ broken');
  writeLines(join(folder, 'agent-a1.jsonl'), [assistant('m1', { effort: 'xhigh', model: 'claude-opus-5-5' })]);
  writeLines(join(folder, 'agent-a2.jsonl'), [assistant('m1', { effort: 'high' }), assistant('m2', { effort: 'low', model: 'claude-sonnet-5' })]);
  const run = readRun(config, 'wf_l');
  const [a1, a2, a3, a4, a5] = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => execOf(run, id));
  eq(json([a1.label, a2.label, a3.label, a4.label]), json(['journal label', 'meta label 2', 'record label 3', '']),
    'label is the journal\'s, else the meta file\'s description, else the record entry\'s, else empty text');
  eq(json([a1.phase, a2.phase, a3.phase, a4.phase]), json(['Journal phase', 'Meta phase 2', 'Develop', null]), 'phase follows the same order');
  eq(json([a1.modelRequested, a2.modelRequested, a3.modelRequested]), json(['opus', 'sonnet', 'claude-opus-5-5']), 'the requested model is the meta file\'s, else the record entry\'s');
  eq(json([a1.modelResolved, a1.effort, a2.modelResolved, a2.effort, a3.modelResolved]), json(['claude-opus-5-5', 'xhigh', 'mixed', 'mixed', null]),
    'the resolved model and the effort are the transcript\'s one value, mixed for two, and null with no transcript');
  eq(json([a1.queuedAt, a1.startedAt, a1.endedAt, a1.toolCalls, a1.contextTokens, a1.cached]), json([T + 995, T + 1000, T + 5000, 1, 9001, false]),
    'queued and start time, end time as startedAt plus durationMs, tool calls, context figure and cached flag come from the record entry');
  eq(json(a1.result), json({ ok: true }), 'the return comes from the journal');
  ok(Boolean(faultOf(run, (f) => f.file === badMeta && f.line === null)), 'a meta file that is no JSON object is a fault naming it');
  eq(json([a5.index, a5.state, a5.label]), json([null, 'start', 'journal only']), 'an agent id only in the journal is an execution with no index');
  eq(run.executions.map((e) => e.agentId).join(','), 'a1,a2,a3,a4,a5', 'executions follow the record order, then the journal order');

  const metaDir = join(folder, 'agent-a4.meta.json');
  mkdirSync(metaDir);
  ok(Boolean(faultOf(readRun(config, 'wf_l'), (f) => f.file === metaDir && /cannot be read/.test(f.reason))), 'a meta file that cannot be read is a fault naming it');
}

section('spend: grouped by message id, the last line taken, synthetic messages left out');
{
  const config = configFolder();
  writeRecord(config, 'wf_sp', record('wf_sp', { workflowProgress: [agentEntry(1, 'a1'), agentEntry(2, 'a2'), agentEntry(3, 'a3')] }));
  const folder = makeRunFolder(config, 'wf_sp');
  writeLines(join(folder, 'agent-a1.jsonl'), [
    userLine(0),
    assistant('m1', { input: 10, cacheRead: 100, c5m: 20, c1h: 30, output: 2, stop: null, thinking: 1, speed: 'standard' }),
    assistant('m1', { input: 10, cacheRead: 100, c5m: 20, c1h: 30, output: 40, stop: null, thinking: 1, speed: 'standard' }),
    assistant('m1', { input: 10, cacheRead: 100, c5m: 20, c1h: 30, output: 90, stop: 'tool_use', thinking: 60, search: 1, fetch: 2, speed: 'standard' }),
    assistant('m2', { input: 1, cacheRead: 1000, c5m: 0, c1h: 7, output: 8, stop: null, thinking: 3, speed: 'standard' }),
    assistant('syn', { input: 999, output: 999, cacheRead: 999, model: '<synthetic>', speed: 'fast', tier: 'priority', effort: 'low' }),
  ]);
  writeLines(join(folder, 'agent-a2.jsonl'), [
    assistant('m1', { thinking: 4, speed: 'standard' }),
    assistant('m2', { tier: 'priority', speed: 'fast' }),
  ]);
  writeLines(join(folder, 'agent-a3.jsonl'), [assistant('m1', { tier: null })]);
  const run = readRun(config, 'wf_sp');
  const a1 = execOf(run, 'a1');
  eq(json([a1.inputTokens, a1.outputTokens, a1.cacheReadTokens, a1.cacheWrite5mTokens, a1.cacheWrite1hTokens]), json([11, 98, 1100, 20, 37]),
    'a message of three lines whose output grows counts once with the last line\'s figures, and the ids sum');
  eq(a1.turns, 2, 'turns counts the message ids, the synthetic one left out');
  eq(a1.partialMessages, 1, 'a message whose last line has no stop reason counts in partialMessages');
  eq(a1.thinkingTokens, 63, 'the thinking count sums over the ids');
  eq(json([a1.webSearchRequests, a1.webFetchRequests]), json([1, 2]), 'web search and fetch counts sum over the ids');
  eq(json([a1.speed, a1.serviceTier, a1.effort, a1.modelResolved]), json(['standard', 'standard', 'high', 'claude-opus-5-5']),
    'a synthetic message changes no figure, so speed, tier, effort and model stay one value');
  const a2 = execOf(run, 'a2');
  eq(a2.thinkingTokens, null, 'the thinking count is null when a counted id lacks it');
  eq(json([a2.speed, a2.serviceTier]), json(['mixed', 'mixed']), 'speed and tier are mixed when the lines state two values');
  const a3 = execOf(run, 'a3');
  eq(json([a3.speed, a3.serviceTier]), json([null, null]), 'speed and tier are null when no line states one');
}

section('a resumed run whose record lists two cached entries and one new one');
{
  const config = configFolder();
  const resumeAt = T + 3_600_000;
  writeRecord(config, 'wf_r', record('wf_r', {
    startTime: resumeAt,
    workflowProgress: [
      { type: 'workflow_agent', index: 1, label: 'c1', agentId: 'a1', model: 'm', state: 'done', cached: true, startedAt: resumeAt, lastProgressAt: resumeAt },
      { type: 'workflow_agent', index: 2, label: 'c2', agentId: 'a2', model: 'm', state: 'done', cached: true, startedAt: resumeAt, lastProgressAt: resumeAt },
      agentEntry(3, 'a3', { startedAt: resumeAt + 10, durationMs: 50 }),
    ],
  }));
  const folder = makeRunFolder(config, 'wf_r');
  writeLines(join(folder, 'agent-a1.jsonl'), [userLine(0), assistant('m1', { at: 500 })]);
  writeLines(join(folder, 'agent-a2.jsonl'), [userLine(1000), assistant('m1', { at: 2000 })]);
  writeLines(join(folder, 'agent-a3.jsonl'), [userLine(3_600_020), assistant('m1', { at: 3_600_040 })]);
  const run = readRun(config, 'wf_r');
  const [a1, a2, a3] = ['a1', 'a2', 'a3'].map((id) => execOf(run, id));
  eq(json([a1.cached, a1.startedAt, a1.endedAt, a2.startedAt, a2.endedAt]), json([true, T, T + 500, T + 1000, T + 2000]),
    'each cached execution takes its start and end time from the first and last timestamp of its transcript');
  eq(json([a3.cached, a3.startedAt, a3.endedAt]), json([false, resumeAt + 10, resumeAt + 60]), 'the new execution keeps the record\'s times');
  eq(run.wasResumed, true, 'the run is resumed');
  eq(run.startedAt, T, 'the run starts at its oldest transcript timestamp, older than the record\'s startTime');
}

section('wasResumed by a transcript older than the record\'s startTime alone, and a run that was not resumed');
{
  const config = configFolder();
  writeRecord(config, 'wf_o', record('wf_o', { startTime: T + 1000, workflowProgress: [agentEntry(1, 'a1')] }));
  writeLines(join(makeRunFolder(config, 'wf_o'), 'agent-a1.jsonl'), [userLine(0)]);
  const older = readRun(config, 'wf_o');
  eq(json([older.wasResumed, older.startedAt]), json([true, T]), 'a transcript older than the record\'s startTime marks the run resumed and gives its start');
  writeRecord(config, 'wf_y', record('wf_y', { startTime: T, workflowProgress: [agentEntry(1, 'a1')] }));
  writeLines(join(makeRunFolder(config, 'wf_y'), 'agent-a1.jsonl'), [userLine(5)]);
  const fresh = readRun(config, 'wf_y');
  eq(json([fresh.wasResumed, fresh.startedAt]), json([false, T]), 'a run whose transcripts start after its startTime is not resumed and starts at startTime');
}

section('the tie of a run: state root, state folder and launch folder, with forward slashes');
{
  const tieFor = (overrides) => {
    const config = configFolder();
    writeRecord(config, 'wf_tie', record('wf_tie', overrides));
    return readRun(config, 'wf_tie').tie;
  };
  eq(json(tieFor({ args: { root: 'E:\\state\\', runId: 'run-a', launchDir: 'E:\\state\\runs\\run-a\\launch-2 ' } })),
    json({ root: 'E:/state', stateDir: 'E:/state/runs/run-a', launchDir: 'E:/state/runs/run-a/launch-2' }), 'root and runId give the state folder, and launchDir the launch folder');
  eq(json(tieFor({ workflowName: 'refine-cycle', args: { root: 'E:/state', runId: 'plan-x' } })),
    json({ root: 'E:/state', stateDir: 'E:/state/runs/plan-x-refine', launchDir: null }), 'a record of engine name refine-cycle has a tie that ends in -refine');
  eq(json(tieFor({ workflowName: 'refine-cycle', args: { root: 'E:/state', runId: 'plan-y-refine', launchDir: 'E:/state/runs/plan-y-refine/launch-1' } })),
    json({ root: 'E:/state', stateDir: 'E:/state/runs/plan-y-refine', launchDir: 'E:/state/runs/plan-y-refine/launch-1' }),
    'a refine record whose runId ends in -refine takes the state folder of its launch folder, not one with a second suffix');
  eq(json(tieFor({ args: { root: 'E:/state', runId: 'run-e', launchDir: 'E:/state/runs/run-e/launch-3' } })),
    json({ root: 'E:/state', stateDir: 'E:/state/runs/run-e', launchDir: 'E:/state/runs/run-e/launch-3' }),
    'a develop record whose launch folder lies in its run folder keeps that run folder');
  eq(json(tieFor({ args: { root: 'E:/state', runId: 'run-f', launchDir: 'E:/elsewhere/run-f/launch-1' } })),
    json({ root: 'E:/state', stateDir: 'E:/state/runs/run-f', launchDir: 'E:/elsewhere/run-f/launch-1' }),
    'a launch folder outside <root>/runs/ leaves the state folder to the runId');
  eq(json(tieFor({ workflowName: 'refine-cycle', args: { root: 'E:/State', runId: 'plan-z-refine', launchDir: 'e:/state/runs/plan-z-refine/launch-2' } })),
    json({ root: 'E:/State', stateDir: FOLDS ? 'e:/state/runs/plan-z-refine' : 'E:/State/runs/plan-z-refine-refine', launchDir: 'e:/state/runs/plan-z-refine/launch-2' }),
    'a launch folder spelled in another case names the state folder only where the platform folds case');
  for (const name of ['..', '.', '']) {
    const launchDir = `E:/state/runs/${name}/launch-1`;
    eq(json(tieFor({ workflowName: 'refine-cycle', args: { root: 'E:/state', runId: 'plan-a', launchDir } })),
      json({ root: 'E:/state', stateDir: 'E:/state/runs/plan-a-refine', launchDir }),
      `a launch folder whose run segment is ${JSON.stringify(name)} leaves the state folder to the runId`);
  }
  eq(json(tieFor({ args: { root: 'E:/state', runId: 'run-a', stateDir: 'elsewhere/s' } })),
    json({ root: 'E:/state', stateDir: 'E:/state/elsewhere/s', launchDir: null }), 'args.stateDir names the folder, a relative one under the root');
  eq(json(tieFor({ args: { root: 'E:/state', runId: 'run-a', stateDir: '/abs/s' } })),
    json({ root: 'E:/state', stateDir: '/abs/s', launchDir: null }), '...and an absolute one as it is');
  eq(json(tieFor({ args: undefined, result: { stateDir: 'E:\\state\\runs\\run-b' } })),
    json({ root: 'E:/state', stateDir: 'E:/state/runs/run-b', launchDir: null }), 'a record with no args has a tie from result.stateDir');
  eq(json(tieFor({ args: { launchDir: '/s/runs/run-c/launch-1' } })),
    json({ root: '/s', stateDir: '/s/runs/run-c', launchDir: '/s/runs/run-c/launch-1' }), 'a launch folder alone names its state folder');
  eq(json(tieFor({ args: { root: 'E:/state', runId: 'run-a', launchDir: '  ' } })),
    json({ root: 'E:/state', stateDir: 'E:/state/runs/run-a', launchDir: null }), 'a blank launchDir names no launch folder');
  eq(tieFor({ args: { target: 'x' }, result: { stateDir: 'E:/state/runs/run-d' } }), null, 'a record with args that name no state folder has a tie of null');
  eq(tieFor({ args: { stateDir: 'relative/s' } }), null, 'a relative state folder with no root has a tie of null');
  eq(json(tieFor({ args: { stateDir: 'E:/elsewhere' } })), json({ root: null, stateDir: 'E:/elsewhere', launchDir: null }), 'a state folder outside a runs folder has no root');
}

section('a transcript is read line by line, across read chunks');
{
  const config = configFolder();
  writeRecord(config, 'wf_big', record('wf_big', { workflowProgress: [agentEntry(1, 'a1')] }));
  const folder = makeRunFolder(config, 'wf_big');
  const padded = assistant('m1', { input: 4 });
  padded.message.content = [{ type: 'text', text: 'é'.repeat(70_000) }];
  const lines = [padded];
  for (let i = 2; i <= 400; i++) lines.push(assistant(`m${i}`, { input: 1 }));
  writeLines(join(folder, 'agent-a1.jsonl'), lines);
  // The first line of the journal holds a label whose two-byte characters start at an odd byte offset, so one of them
  // straddles the 65,536-byte boundary of the first read chunk.
  const startedLine = (label) => json({ type: 'started', key: 'k1', agentId: 'a1', label });
  // The line with an empty label ends in `""}`, so its length less two is the byte offset where the label starts.
  const labelStart = startedLine('').length - 2;
  const label = `${labelStart % 2 === 0 ? 'x' : ''}${'é'.repeat(40_000)}`;
  ok(Buffer.byteLength(startedLine(label).split('é')[0]) % 2 === 1, 'the fixture\'s label places a character across the first chunk boundary');
  writeLines(join(folder, 'journal.jsonl'), [startedLine(label)]);
  const run = readRun(config, 'wf_big');
  eq(json([run.faults.length, execOf(run, 'a1').turns, execOf(run, 'a1').inputTokens]), json([0, 400, 403]),
    'a line longer than a read chunk that holds multibyte characters, and 399 more lines, all parse and count');
  ok(execOf(run, 'a1').label === label, 'a multibyte character split across two read chunks comes back unchanged');
}

// A call as [role, unitKey, unitKind, round, isClosing, part, scope], so one eq names every field a case pins.
const brief = (call) => json([call.role, call.unitKey, call.unitKind, call.round, call.isClosing, call.part, call.scope]);
const callsOf = (engine, args, labels) => runtime.callsOfLabels(engine, args, labels);
const callOfLabel = (engine, args, label) => callsOf(engine, args, [label])[0];
const call = (role, unitKey, unitKind, round, isClosing, part, scope) => json([role, unitKey, unitKind, round, isClosing, part, scope]);

if (typeof runtime.callsOfLabels !== 'function') {
  ok(false, 'tools/store-runtime.mjs exports callsOfLabels');
} else {

section('callsOfLabels: each develop-cycle form gives its role, its plans row unit and its round');
{
  const args = { plans: [{ id: 'blk', planPath: 'E:/p/plan.md', mode: 'feature' }] };
  const blockCalls = callsOf('develop-cycle', args, ['develop blk r2', 'quality blk r2', 'acceptance blk r3', 'park:blk', 'final-sweep']);
  eq(json(blockCalls.map(brief)), json([
    call('develop', 'blk', 'block', 2, false, '', 'round'),
    call('quality', 'blk', 'block', 2, false, '', 'round'),
    call('acceptance', 'blk', 'block', 3, false, '', 'round'),
    call('park', 'blk', 'block', null, false, '', 'unit'),
    call('sweep', null, null, null, false, '', 'launch'),
  ]), 'develop r<n>, quality r<n>, acceptance r<n>, park:<unit> and final-sweep each parse as their row states');
  eq(json(blockCalls[0].blocks), json([{ id: 'blk', planPath: 'E:/p/plan.md' }]), 'a block row\'s call holds the block with its plan path');
  eq(json(blockCalls[4].blocks), json([]), 'final-sweep names no unit and holds no block');
}

section('callsOfLabels: a pass unit holds its member blocks, and a unit no plans row names is a block with none');
{
  const args = {
    plans: [null, { id: 7 }, {
      id: 'fix-pass-1', mode: 'fix',
      blocks: [{ id: 'a-fix', planPath: 'E:/p/issues/a.md', issues: ['i1'] }, { id: 'b-fix', planPath: 'E:/p/issues/b.md', issues: ['i2'] }],
    }, { id: 'odd-pass', blocks: [1, null, { id: 'x' }, { planPath: 'E:/p/issues/y.md' }] }],
  };
  const pass = callOfLabel('develop-cycle', args, 'develop fix-pass-1 r1');
  eq(brief(pass), call('develop', 'fix-pass-1', 'pass', 1, false, '', 'round'), 'a row with blocks is a pass unit');
  eq(json(pass.blocks), json([{ id: 'a-fix', planPath: 'E:/p/issues/a.md' }, { id: 'b-fix', planPath: 'E:/p/issues/b.md' }]),
    'the pass call holds its two member blocks, each with its id and plan path');
  eq(json(callOfLabel('develop-cycle', args, 'develop odd-pass r1').blocks),
    json([{ id: 'x', planPath: null }, { id: null, planPath: 'E:/p/issues/y.md' }]),
    'a pass member that is no object is left out, and a member field that is missing is null');
  const unnamed = callOfLabel('develop-cycle', args, 'quality other r2');
  eq(json([brief(unnamed), unnamed.blocks]), json([call('quality', 'other', 'block', 2, false, '', 'round'), []]),
    'a unit that no plans row names keeps the label\'s key, kind block and no member block');
  const noArgs = callOfLabel('develop-cycle', undefined, 'develop blk r1');
  eq(json([brief(noArgs), noArgs.blocks]), json([call('develop', 'blk', 'block', 1, false, '', 'round'), []]),
    'a run with no args gives the label\'s unit key, kind block and no member block');
}

section('developUnitBlocks gives the blocks the call of a develop unit holds, the last plans row of an id included');
{
  const args = {
    root: 'E:/state',
    plans: [{ id: 'twice', planPath: 'plans/first.md' }, { id: 'pass', blocks: [{ id: 'm1', planPath: 'plans/m.md' }] }, { id: 'twice', planPath: 'plans/last.md' }],
  };
  const unitBlocks = (unitKey) => (typeof runtime.developUnitBlocks === 'function' ? json(runtime.developUnitBlocks(args, unitKey)) : 'no export');
  for (const unitKey of ['twice', 'pass', 'none']) {
    eq(unitBlocks(unitKey), json(callOfLabel('develop-cycle', args, `develop ${unitKey} r1`).blocks), `unit ${unitKey}: the blocks equal those of its call`);
  }
  eq(unitBlocks('twice'), json([{ id: 'twice', planPath: 'E:/state/plans/last.md' }]), '...and a duplicated id takes the last row, with its plan path under args.root');
  const unitOf = (unitKey) => (typeof runtime.developUnit === 'function' ? json(runtime.developUnit(args, unitKey)) : 'no export');
  for (const unitKey of ['twice', 'pass', 'none']) {
    const call = callOfLabel('develop-cycle', args, `develop ${unitKey} r1`);
    eq(unitOf(unitKey), json({ unitKey: call.unitKey, unitKind: call.unitKind, blocks: call.blocks }), `developUnit of ${unitKey} gives the unit key, kind and blocks of its call`);
  }
  const main = callOfLabel('refine-cycle', {}, 'plan-critic r1');
  eq(typeof runtime.mainUnit === 'function' ? json(runtime.mainUnit()) : 'no export', json({ unitKey: main.unitKey, unitKind: main.unitKind, blocks: main.blocks }),
    'mainUnit gives the unit key, kind and blocks of a main unit call');
}

section('callsOfLabels: a block\'s plan path comes back the way the develop engine resolves it');
{
  const args = {
    root: 'E:\\state\\',
    plans: [
      { id: 'back', planPath: 'E:\\p\\plan.md' },
      { id: 'rel', planPath: 'plans/x/plan.md' },
      { id: 'pass', blocks: [{ id: 'm', planPath: 'issues\\m.md' }] },
    ],
  };
  const planPaths = (unitArgs, label) => callOfLabel('develop-cycle', unitArgs, label).blocks.map((b) => b.planPath);
  eq(json(planPaths(args, 'develop back r1')), json(['E:/p/plan.md']), 'a backslash plan path comes back with forward slashes');
  eq(json(planPaths(args, 'develop rel r1')), json(['E:/state/plans/x/plan.md']), 'a relative plan path resolves under args.root');
  eq(json(planPaths(args, 'develop pass r1')), json(['E:/state/issues/m.md']), 'a pass member\'s relative plan path resolves under args.root');
  eq(json(planPaths({ plans: args.plans }, 'develop rel r1')), json(['plans/x/plan.md']),
    'with no args.root a relative plan path stays relative');
}

section('callsOfLabels: the closing pass takes one past the unit\'s highest develop round');
{
  const labels = ['develop u r1', 'develop u r2', 'develop u r3', 'develop u r4', 'develop u r5', 'quality u r5',
    'develop-closing u', 'quality u r6', 'acceptance u r6', 'develop other r9'];
  const calls = callsOf('develop-cycle', null, labels);
  eq(calls.map((c) => c.round).join(','), '1,2,3,4,5,5,6,6,6,9', 'a closing pass after rounds 1 to 5 is round 6');
  eq(calls.map((c) => c.isClosing).join(','), 'false,false,false,false,false,false,true,true,true,false',
    'each call of the closing round is closing, and no call of an earlier round or another unit is');
  eq(brief(calls[6]), call('develop', 'u', 'block', 6, true, '', 'round'), 'the closing develop call has role develop at round scope');
  const lone = callsOf('develop-cycle', null, ['develop-closing solo', 'quality solo r1']);
  eq(json(lone.map(brief)), json([call('develop', 'solo', 'block', 1, true, '', 'round'), call('quality', 'solo', 'block', 1, true, '', 'round')]),
    'a closing pass of a unit that no develop r<n> label names is round 1');
  const parkAfter = callOfLabel('develop-cycle', null, 'park:u');
  eq(parkAfter.isClosing, false, 'a park call has no round, so it is never closing');
}

section('callsOfLabels: refine-cycle forms');
{
  eq(json(callsOf('refine-cycle', {}, ['plan-critic r1', 'plan-editor r2']).map(brief)), json([
    call('critic', 'main', 'main', 1, false, '', 'round'),
    call('editor', 'main', 'main', 2, false, '', 'round'),
  ]), 'plan-critic r<n> and plan-editor r<n> are critic and editor of the main unit');
}

section('callsOfLabels: audit defects forms, under the names audit and review');
{
  const args = { units: [{ id: 'src' }, { id: 'src/lib/toolkit#p1' }, { id: '_root#p1' }, { id: '_root' }, 'not-a-unit', null] };
  for (const engine of ['audit', 'review']) {
    eq(json(callsOf(engine, args, ['review:src/lib/toolkit#p1', 'review:_root#p1/module-parity', 'verify:src/lib/toolkit#p1']).map(brief)), json([
      call('review', 'src/lib/toolkit#p1', 'audit-unit', null, false, '', 'unit'),
      call('review', '_root#p1', 'audit-unit', null, false, 'module-parity', 'unit'),
      call('verify', 'src/lib/toolkit#p1', 'audit-unit', null, false, '', 'unit'),
    ]), `${engine}: review:<unit>, review:<unit>/<lens> and verify:<unit> resolve through args.units`);
  }
  eq(brief(callOfLabel('audit', { kind: 'defects' }, 'review:_root#p1/module-parity')),
    call('review', '_root#p1', 'audit-unit', null, false, 'module-parity', 'unit'),
    'with no args.units the unit is the text up to the last / and the lens the text after it');
  eq(brief(callOfLabel('audit', null, 'review:pkg#p2')), call('review', 'pkg#p2', 'audit-unit', null, false, '', 'unit'),
    'with no args.units a text with no / is the unit');
  eq(brief(callOfLabel('audit', { units: [{ id: '_root' }] }, 'review:_root#p1/module-parity')),
    call('review', '_root#p1', 'audit-unit', null, false, 'module-parity', 'unit'),
    'a unit id the text starts with that no / follows is no match');
  eq(brief(callOfLabel('audit', { units: [{ id: 'other' }] }, 'review:a/b#p1/lens-x')),
    call('review', 'a/b#p1', 'audit-unit', null, false, 'lens-x', 'unit'),
    'a text that no unit id of args.units starts takes the unit up to the last /');
  eq(brief(callOfLabel('audit', null, 'review:/lens-x')), call('review', '/lens-x', 'audit-unit', null, false, '', 'unit'),
    'a text whose only / opens it is the unit, so no unit key is empty');
  eq(brief(callOfLabel('audit', null, 'verify:a/b#p1')), call('verify', 'a/b#p1', 'audit-unit', null, false, '', 'unit'),
    'verify:<unit> keeps a unit id that holds / entire, with no args.units');
  eq(brief(callOfLabel('review', { units: [{ id: 'src/lib#p1' }] }, 'review:src/lib#p1 p2')),
    call('review', 'src/lib#p1', 'audit-unit', null, false, 'p2', 'unit'),
    'review: the earlier review:<unit> p<n> form keeps the unit entire and gives the pass as its part');
  eq(brief(callOfLabel('audit', null, 'review:pkg#p1 p2')), call('review', 'pkg#p1 p2', 'audit-unit', null, false, '', 'unit'),
    'audit: no form strips a pass, since only the engine named review built one');
}

section('callsOfLabels: audit enhancements forms, under the name audit with kind enhancements and under enhance-cycle');
{
  for (const [engine, args] of [['audit', { kind: 'enhancements' }], ['enhance-cycle', null]]) {
    eq(json(callsOf(engine, args, ['find:security', 'verify:security+speed']).map(brief)), json([
      call('find', 'main', 'main', null, false, 'security', 'unit'),
      call('verify', 'main', 'main', null, false, 'security+speed', 'unit'),
    ]), `${engine}: find:<lens> and verify:<lens>+<lens> are calls of the main unit with the lens or lens list as part`);
  }
  eq(brief(callOfLabel('audit', {}, 'find:security')), call('find', null, null, null, false, 'security', 'launch'),
    'audit with no kind is the defects kind, which has no find form');
}

section('callsOfLabels: decide-cycle forms of today and of earlier versions');
{
  eq(json(callsOf('decide-cycle', {}, ['investigate i3', 'decide', 'review']).map(brief)), json([
    call('investigate', 'main', 'main', 3, false, '', 'round'),
    call('decide', 'main', 'main', null, false, '', 'unit'),
    call('review', 'main', 'main', null, false, '', 'unit'),
  ]), 'investigate i<k>, decide and review parse as their rows state');
  const earlier = ['analyst:cost', 'research:speed', 'decide r2', 'review r2', 'review r3 iss-4', 'check r1', 'check-setup r1',
    'research-issue r2 iss-9', 'check r3 rerun'];
  eq(json(callsOf('decide-cycle', {}, earlier).map(brief)), json([
    call('analyst', 'main', 'main', null, false, 'cost', 'unit'),
    call('research', 'main', 'main', null, false, 'speed', 'unit'),
    call('decide', 'main', 'main', 2, false, '', 'round'),
    call('review', 'main', 'main', 2, false, '', 'round'),
    call('review', 'main', 'main', 3, false, 'iss-4', 'round'),
    call('check', 'main', 'main', 1, false, '', 'round'),
    call('check', 'main', 'main', 1, false, '', 'round'),
    call('research', 'main', 'main', 2, false, 'iss-9', 'round'),
    call('check', 'main', 'main', 3, false, 'rerun', 'round'),
  ]), 'each earlier decide form gives the role key it ran under, the round of its r<n>, the unit main and the rest as its part');
}

section('callsOfLabels: brainstorm-cycle, investigate-cycle and docs-cycle forms');
{
  eq(brief(callOfLabel('brainstorm-cycle', {}, 'generate:minimal')), call('generate', 'main', 'main', null, false, 'minimal', 'unit'),
    'generate:<lens> is a call of the main unit with the lens as part');
  eq(json(callsOf('investigate-cycle', {}, ['criteria-critic', 'investigate r2', 'critique r2']).map(brief)), json([
    call('criteria', 'main', 'main', null, false, '', 'unit'),
    call('investigate', 'main', 'main', 2, false, '', 'round'),
    call('critique', 'main', 'main', 2, false, '', 'round'),
  ]), 'criteria-critic gives its role key criteria, and investigate r<n> and critique r<n> parse as their rows state');
  eq(json(callsOf('docs-cycle', {}, ['gather:node-api', 'scrub:node-api', 'gather:r2', 'curate:r2']).map(brief)), json([
    call('gather', 'main', 'main', null, false, 'node-api', 'unit'),
    call('scrub', 'main', 'main', null, false, 'node-api', 'unit'),
    call('gather', 'main', 'main', 2, false, '', 'round'),
    call('curate', 'main', 'main', 2, false, '', 'round'),
  ]), 'gather:<source>, scrub:<source>, gather:r<n> and curate:r<n> parse as their rows state');
}

section('callsOfLabels: the usage limit suffix, an unknown engine, an unparsed label and an empty one');
{
  eq(brief(callOfLabel('develop-cycle', null, 'develop blk r4 (after usage limit)')), call('develop', 'blk', 'block', 4, false, '', 'round'),
    'a trailing usage limit suffix is dropped before the parse');
  eq(brief(callOfLabel('review', null, 'review:a#p1/lens (after usage limit)')), call('review', 'a#p1', 'audit-unit', null, false, 'lens', 'unit'),
    'the suffix changes no part of an audit label');
  eq(json(callsOf('swarm-cycle', {}, ['worker:alpha beta', 'scout run 2', 'solo']).map(brief)), json([
    call('worker', null, null, null, false, 'alpha beta', 'launch'),
    call('scout', null, null, null, false, 'run 2', 'launch'),
    call('solo', null, null, null, false, '', 'launch'),
  ]), 'an unknown engine name gives the role before the first space or colon and the entire rest as part, at launch scope');
  eq(brief(callOfLabel('develop-cycle', null, 'develop blk')), call('develop', null, null, null, false, 'blk', 'launch'),
    'a label no form of its engine parses is a call at launch scope');
  eq(json(callsOf('develop-cycle', null, ['', ' (after usage limit)', ':orphan', null]).map(brief)), json([
    call('unknown', null, null, null, false, '', 'launch'),
    call('unknown', null, null, null, false, '', 'launch'),
    call('unknown', null, null, null, false, 'orphan', 'launch'),
    call('unknown', null, null, null, false, '', 'launch'),
  ]), 'an empty label, one that is only the suffix, one with no text before its colon and one that is no text give role unknown');
  let thrown = null;
  try {
    runtime.callsOfLabels('develop-cycle', null, 'develop blk r1');
  } catch (err) {
    thrown = err;
  }
  ok(thrown instanceof TypeError && /array of labels/.test(thrown.message), 'labels that are no array throw a TypeError that names the cause');
  eq(json(callsOf('develop-cycle', null, [])), json([]), 'no labels give no calls');
}

}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
