// tools/store-runtime.mjs: reads the records Claude Code keeps of one Workflow run into plain values for the store.
//
//   import { callsOfLabels, findRuntimeRuns, readRuntimeRecord, readRuntimeRun } from './store-runtime.mjs'
//   findRuntimeRuns(configDir) -> [{ id, sessionId, projectFolder, recordPath, runFolder }], one per runtime run
//   readRuntimeRecord(entry)   -> { ...entry, record, recordSha256, tie, faults }, from the record file alone
//   readRuntimeRun(entry, readRuntimeRecord(entry))
//                              -> { ...entry, record, recordSha256, tie, journal, executions, wasResumed, startedAt,
//                                   faults }
//   callsOfLabels(record.workflowName, record.args, executions.map((e) => e.label))
//                              -> [{ role, unitKey, unitKind, round, isClosing, part, scope, blocks }], one per label
//   developUnit(record.args, unitKey)
//                              -> { unitKey, unitKind, blocks }, the unit of a develop unit key, which store-admin.mjs
//                                 reads for a ledger row
//   developUnitBlocks(record.args, unitKey)
//                              -> [{ id, planPath }], the blocks of a develop unit's call, which store-import.mjs reads
//   mainUnit()                 -> { unitKey, unitKind, blocks }, the main unit of an engine that has one
//   runIdArgOf(record, runKey) the runId the run row of a record stores, which store-admin.mjs reads
//   runIdOfKey(engine, runKey) the runId the run row of a state folder no record names stores, which store-import.mjs
//                              reads
//   isObject, isText, slashed  the value checks and the forward-slash path form, which store-admin.mjs and
//                              store-import.mjs share
//   pathUnder, isAbsolutePath  the engines' path resolution and absolute test, which store-import.mjs shares
//   SCOPES, USAGE_SOURCES      the values of a call's scope and of an execution's usage source
//   DEVELOP_ENGINE, REFINE_ENGINE, MAIN_UNIT, UNIT_KINDS
//                              the engine names, the main unit's key and the unit kinds, which store-admin.mjs,
//                              store-import.mjs and store-fold.mjs share
//   DEVELOP_ROLE               the develop agent's call role, which store-import.mjs reads
//
// It knows the host's file formats of a Workflow run, apart from what plan-edit.mjs reads of the run record. They are
// internal to Claude Code, so it checks each shape it reads. readRuntimeRecord and readRuntimeRun return a fault of a
// host file as { file, field, line, reason } and never throw for one. findRuntimeRuns throws for a folder it cannot
// list.
// callsOfLabels throws only when its labels are no array. It opens no store and writes no file. Every time it computes
// is in epoch milliseconds, and the record and journal lines it returns keep the host's own values.

import { createHash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { envelopeFaults, findRunRecords } from './plan-edit.mjs';
import { foldsCase } from './trash.mjs';

const RUN_PREFIX = 'wf_';
const JOURNAL_NAME = 'journal.jsonl';
const AGENT_ENTRY = 'workflow_agent';
const AGENT_LINE_TYPES = ['started', 'result', 'failed'];
export const DEVELOP_ENGINE = 'develop-cycle';
// The refine engine keeps its state folder beside develop's under the same runId (workflows/refine/src/entry.js).
export const REFINE_ENGINE = 'refine-cycle';
const REFINE_SUFFIX = '-refine';
const FOLDS_CASE = foldsCase(process.platform);
const SYNTHETIC_MODEL = '<synthetic>';
const MIXED = 'mixed';
export const USAGE_SOURCES = Object.freeze({ transcript: 'transcript', none: 'none' });
// An agent id names files in the run folder, so one that could reach outside it is a fault.
const SAFE_AGENT_ID = /^[A-Za-z0-9_-]+$/;
const READ_CHUNK = 1 << 16;
const MALFORMED = 'is missing or malformed';
const NOT_AN_OBJECT = 'is not a JSON object';
const NO_SPEND = Object.freeze({
  inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWrite5mTokens: null, cacheWrite1hTokens: null,
  thinkingTokens: null, webSearchRequests: null, webFetchRequests: null, turns: null, partialMessages: null,
});

export const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isText = (value) => typeof value === 'string' && value !== '';
// The store binds each count, time and index to a STRICT INTEGER column, which refuses a fraction and a number past
// int64, so the reader takes safe integers only.
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const integerOrNull = (value) => (Number.isSafeInteger(value) ? value : null);
const isAgentId = (value) => typeof value === 'string' && SAFE_AGENT_ID.test(value);
// The host writes a failed line with an empty agentId for an agent it never started, which the record lists with
// no agentId, so that line names no execution and is no fault.
const isUnspawnedFailure = (line) => line.type === 'failed' && line.agentId === '';
const firstText = (...values) => values.find(isText) ?? null;
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const fault = (file, field, line, reason) => ({ file, field, line, reason });
export const slashed = (path) => String(path).replace(/\\/g, '/').replace(/\/+$/, '');
export const isAbsolutePath = (path) => /^([a-zA-Z]:)?\//.test(path);
// A path the way the engines resolve it, absUnder of workflows/shared/paths.mjs, with `root` already slashed.
export const pathUnder = (root, path) => {
  const named = slashed(path);
  return root && !isAbsolutePath(named) ? `${root}/${named}` : named;
};
// The one value the lines that state one share, `mixed` for two or more, and null for none.
const sharedValue = (values) => (values.size === 0 ? null : values.size === 1 ? [...values][0] : MIXED);

/** The folders directly inside `path`, none when it does not exist. */
function subdirs(path) {
  try {
    return readdirSync(path, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(path, d.name));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

/**
 * Every runtime run under `<configDir>/projects/<project folder>/<session id>/`, found as a run record or as a run
 * folder, keyed by its session folder and id, and sorted by project folder, session id and id.
 */
export function findRuntimeRuns(configDir) {
  const runs = new Map();
  const entryOf = (sessionDir, id) => {
    const key = join(sessionDir, id);
    if (!runs.has(key)) {
      runs.set(key, { id, sessionId: basename(sessionDir), projectFolder: basename(dirname(sessionDir)), recordPath: null, runFolder: null });
    }
    return runs.get(key);
  };

  for (const recordPath of findRunRecords(configDir)) {
    entryOf(dirname(dirname(recordPath)), basename(recordPath, '.json')).recordPath = recordPath;
  }
  for (const sessionDir of subdirs(join(configDir, 'projects')).flatMap(subdirs)) {
    for (const runFolder of subdirs(join(sessionDir, 'subagents', 'workflows'))) {
      if (basename(runFolder).startsWith(RUN_PREFIX)) entryOf(sessionDir, basename(runFolder)).runFolder = runFolder;
    }
  }
  return [...runs.values()].sort((a, b) => compareText(a.projectFolder, b.projectFolder)
    || compareText(a.sessionId, b.sessionId) || compareText(a.id, b.id));
}

/**
 * Each line of a file as { number, text, error }, read in chunks so a file of any size is never one string. A file
 * that cannot be opened or read ends the lines with one item whose `error` is the fs error.
 */
function* fileLines(path) {
  const decoder = new StringDecoder('utf8');
  const buffer = Buffer.alloc(READ_CHUNK);
  let fd = null;
  let rest = '';
  let number = 0;
  try {
    fd = openSync(path, 'r');
    for (let read = readSync(fd, buffer); read > 0; read = readSync(fd, buffer)) {
      const chunk = decoder.write(buffer.subarray(0, read));
      let start = 0;
      for (let end = chunk.indexOf('\n'); end >= 0; end = chunk.indexOf('\n', start)) {
        yield { number: ++number, text: rest + chunk.slice(start, end), error: null };
        rest = '';
        start = end + 1;
      }
      rest += chunk.slice(start);
    }
    rest += decoder.end();
    if (rest) yield { number: ++number, text: rest, error: null };
  } catch (err) {
    yield { number, text: null, error: err };
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** The JSON object a text holds, or null when it holds no JSON or another value. */
function parseObject(text) {
  try {
    const value = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/** Each field of the record this module reads that is faulty, beside those of envelopeFaults, as [field, reason]. */
function recordShapeFaults(record) {
  const found = [];
  const seenAgents = new Set();
  const seenIndexes = new Set();
  if (!Number.isSafeInteger(record.startTime)) found.push(['startTime', MALFORMED]);
  if (record.args !== undefined && record.args !== null && !isObject(record.args)) found.push(['args', MALFORMED]);
  if (!Array.isArray(record.workflowProgress)) return [...found, ['workflowProgress', MALFORMED]];
  record.workflowProgress.forEach((item, i) => {
    const at = `workflowProgress[${i}]`;
    if (!isObject(item)) {
      found.push([at, NOT_AN_OBJECT]);
      return;
    }
    if (item.type !== AGENT_ENTRY) return;
    if (!Number.isSafeInteger(item.index)) found.push([`${at}.index`, MALFORMED]);
    if (!isText(item.state)) found.push([`${at}.state`, MALFORMED]);
    if (isAgentId(item.agentId)) {
      if (seenAgents.has(item.agentId)) found.push([`${at}.agentId`, 'repeats the agent id of an earlier entry']);
      seenAgents.add(item.agentId);
      return;
    }
    if (item.agentId !== undefined) found.push([`${at}.agentId`, MALFORMED]);
    // An entry with no valid agent id gives an execution keyed by its index, so that index must not repeat.
    if (seenIndexes.has(item.index)) found.push([`${at}.index`, 'repeats the index of an earlier entry with no agent id']);
    seenIndexes.add(item.index);
  });
  return found;
}

/** The run record without its engine source text, and the SHA-256 of the file's bytes. */
function readRecord(path, faults) {
  let bytes = null;
  let data = null;
  if (!path) return { record: null, sha256: null };
  try {
    bytes = readFileSync(path);
  } catch (err) {
    if (err.code !== 'ENOENT') faults.push(fault(path, null, null, `cannot be read: ${err.message}`));
    return { record: null, sha256: null };
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  data = parseObject(bytes.toString('utf8'));
  if (!data) {
    faults.push(fault(path, null, null, NOT_AN_OBJECT));
    return { record: null, sha256 };
  }
  const record = { ...data };
  delete record.script;
  for (const field of envelopeFaults(record)) faults.push(fault(path, field, null, MALFORMED));
  for (const [field, reason] of recordShapeFaults(record)) faults.push(fault(path, field, null, reason));
  return { record, sha256 };
}

/** The journal's lines as objects, none when the run has no journal. */
function readJournal(runFolder, faults) {
  const lines = [];
  const path = runFolder ? join(runFolder, JOURNAL_NAME) : null;
  if (!path) return lines;
  for (const { number, text, error } of fileLines(path)) {
    if (error) {
      if (error.code !== 'ENOENT') faults.push(fault(path, null, null, `cannot be read: ${error.message}`));
      break;
    }
    if (!text.trim()) continue;
    const line = parseObject(text);
    if (!line) faults.push(fault(path, null, number, NOT_AN_OBJECT));
    else if (AGENT_LINE_TYPES.includes(line.type) && !isAgentId(line.agentId) && !isUnspawnedFailure(line)) {
      faults.push(fault(path, 'agentId', number, MALFORMED));
    } else lines.push(line);
  }
  return lines;
}

/** An agent's meta file as an object, or null when it is missing or faulty. */
function readMeta(path, faults) {
  let text = null;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') faults.push(fault(path, null, null, `cannot be read: ${err.message}`));
    return null;
  }
  const meta = parseObject(text);
  if (!meta) faults.push(fault(path, null, null, NOT_AN_OBJECT));
  return meta;
}

/** The first usage field of an assistant message that the spend needs and that is missing or malformed. */
function usageFault(message) {
  const usage = message.usage;
  if (!isText(message.id)) return 'message.id';
  for (const key of ['input_tokens', 'output_tokens', 'cache_read_input_tokens']) {
    if (!isCount(usage[key])) return `message.usage.${key}`;
  }
  for (const key of ['ephemeral_5m_input_tokens', 'ephemeral_1h_input_tokens']) {
    if (!isCount(usage.cache_creation?.[key])) return `message.usage.cache_creation.${key}`;
  }
  return null;
}

/** The spend summed over the last line of each message id, as the spend fields of an execution. */
function spendOf(messages) {
  const spend = {
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0,
    thinkingTokens: 0, webSearchRequests: 0, webFetchRequests: 0, turns: messages.size, partialMessages: 0,
  };
  for (const { usage, stopReason } of messages.values()) {
    const thinking = usage.output_tokens_details?.thinking_tokens;
    const searches = usage.server_tool_use?.web_search_requests;
    const fetches = usage.server_tool_use?.web_fetch_requests;
    spend.inputTokens += usage.input_tokens;
    spend.outputTokens += usage.output_tokens;
    spend.cacheReadTokens += usage.cache_read_input_tokens;
    spend.cacheWrite5mTokens += usage.cache_creation.ephemeral_5m_input_tokens;
    spend.cacheWrite1hTokens += usage.cache_creation.ephemeral_1h_input_tokens;
    // Claude Code 2.1.289 to 2.1.302 never wrote a message's final line when it ended in a tool call, so a partial
    // sum of thinking would pass for a full one.
    spend.thinkingTokens = spend.thinkingTokens !== null && isCount(thinking) ? spend.thinkingTokens + thinking : null;
    spend.webSearchRequests += isCount(searches) ? searches : 0;
    spend.webFetchRequests += isCount(fetches) ? fetches : 0;
    if (typeof stopReason !== 'string') spend.partialMessages += 1;
  }
  return spend;
}

/**
 * An agent's transcript as { firstAt, lastAt, spend, model, effort, speed, serviceTier }, or null when it is missing
 * or cannot be read. One message spans one line per content block, the input and cache counts repeat on each and
 * the output count grows, so the last line of each message id holds its spend.
 */
function readTranscript(path, faults) {
  const messages = new Map();
  const stated = { model: new Set(), effort: new Set(), speed: new Set(), serviceTier: new Set() };
  let firstAt = null;
  let lastAt = null;
  for (const { number, text, error } of fileLines(path)) {
    if (error) {
      if (error.code !== 'ENOENT') faults.push(fault(path, null, null, `cannot be read: ${error.message}`));
      return null;
    }
    if (!text.trim()) continue;
    const line = parseObject(text);
    if (!line) {
      faults.push(fault(path, null, number, NOT_AN_OBJECT));
      continue;
    }
    const at = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
    if (Number.isFinite(at)) {
      firstAt ??= at;
      lastAt = at;
    }
    const message = line.message;
    if (line.type !== 'assistant' || !isObject(message?.usage) || message.model === SYNTHETIC_MODEL) continue;
    const field = usageFault(message);
    if (field) {
      faults.push(fault(path, field, number, MALFORMED));
      continue;
    }
    messages.set(message.id, { usage: message.usage, stopReason: message.stop_reason });
    const values = { model: message.model, effort: line.effort, speed: message.usage.speed, serviceTier: message.usage.service_tier };
    for (const [key, value] of Object.entries(values)) if (isText(value)) stated[key].add(value);
  }
  return {
    firstAt, lastAt, spend: spendOf(messages), model: sharedValue(stated.model), effort: sharedValue(stated.effort),
    speed: sharedValue(stated.speed), serviceTier: sharedValue(stated.serviceTier),
  };
}

/** The state of an execution that has no record entry, from its journal lines alone. */
function journalState(slot) {
  if (slot.ended?.type === 'result') return 'done';
  if (slot.ended?.type === 'failed') return 'error';
  return 'start';
}

/** One execution from its record entry, journal lines, meta file and transcript. */
function executionOf(slot, runFolder, faults) {
  const entry = slot.entry ?? {};
  const files = slot.agentId && runFolder ? join(runFolder, `agent-${slot.agentId}`) : null;
  const meta = files ? readMeta(`${files}.meta.json`, faults) : null;
  const transcript = files ? readTranscript(`${files}.jsonl`, faults) : null;
  const cached = entry.cached === true;
  const recordStart = integerOrNull(entry.startedAt);
  const recordDuration = integerOrNull(entry.durationMs);
  // A resume rewrites the record and gives each cached entry the resume's time, so its transcript keeps the real one.
  const startedAt = cached ? transcript?.firstAt ?? null : recordStart;
  const endedAt = cached ? transcript?.lastAt ?? null
    : recordStart !== null && recordDuration !== null ? recordStart + recordDuration : null;

  const execution = {
    agentId: slot.agentId,
    index: integerOrNull(entry.index),
    label: firstText(slot.started?.label, meta?.description, entry.label) ?? '',
    phase: firstText(slot.started?.phase, meta?.workflowPhase, entry.phaseTitle),
    modelRequested: firstText(meta?.model, entry.model),
    modelResolved: transcript?.model ?? null,
    effort: transcript?.effort ?? null,
    speed: transcript?.speed ?? null,
    serviceTier: transcript?.serviceTier ?? null,
    state: slot.entry ? firstText(entry.state) : journalState(slot),
    cached,
    error: firstText(entry.error),
    queuedAt: integerOrNull(entry.queuedAt),
    startedAt,
    endedAt,
    toolCalls: integerOrNull(entry.toolCalls),
    contextTokens: integerOrNull(entry.tokens),
    usageSource: transcript ? USAGE_SOURCES.transcript : USAGE_SOURCES.none,
    ...(transcript ? transcript.spend : NO_SPEND),
    result: slot.ended?.type === 'result' ? slot.ended.result ?? null : null,
  };
  return { execution, transcriptStart: transcript?.firstAt ?? null };
}

/**
 * One slot per agent id that a record entry or the journal names, and per record entry with no agent id, in the
 * record's order and then the journal's.
 */
function slotsOf(record, journal) {
  const slots = [];
  const byAgent = new Map();
  const entries = Array.isArray(record?.workflowProgress) ? record.workflowProgress : [];
  for (const entry of entries) {
    if (!isObject(entry) || entry.type !== AGENT_ENTRY) continue;
    const agentId = isAgentId(entry.agentId) ? entry.agentId : null;
    if (agentId && byAgent.has(agentId)) continue;
    const slot = { agentId, entry, started: null, ended: null };
    slots.push(slot);
    if (agentId) byAgent.set(agentId, slot);
  }
  for (const line of journal) {
    if (!AGENT_LINE_TYPES.includes(line.type) || isUnspawnedFailure(line)) continue;
    if (!byAgent.has(line.agentId)) {
      const slot = { agentId: line.agentId, entry: null, started: null, ended: null };
      slots.push(slot);
      byAgent.set(line.agentId, slot);
    }
    const slot = byAgent.get(line.agentId);
    if (line.type === 'started') slot.started ??= line;
    else slot.ended = line;
  }
  return slots;
}

/** `<root>` of a state folder `<root>/runs/<name>`, else null. */
function rootOf(stateDir) {
  const parent = stateDir.slice(0, stateDir.lastIndexOf('/'));
  return parent.endsWith('/runs') ? parent.slice(0, -'/runs'.length) : null;
}

const caseFolded = (text) => (FOLDS_CASE ? text.toLowerCase() : text);

/**
 * Whether `folder` is a named folder directly in `<root>/runs/`, compared with case folded where the platform folds
 * case. An empty, `.` or `..` name names no run, as launchDirOf of workflows/shared/launch-dir.mjs drops it.
 */
function isRunsChild(folder, root) {
  const cut = folder.lastIndexOf('/');
  const name = folder.slice(cut + 1);
  return !['', '.', '..'].includes(name) && caseFolded(folder.slice(0, cut)) === caseFolded(`${root}/runs`);
}

/**
 * The state root, state folder and launch folder the record names, with forward slashes, the way the engines resolve
 * them in workflows/shared/paths.mjs, or null when the record names no absolute state folder.
 */
function tieOf(record) {
  const args = isObject(record?.args) ? record.args : null;
  const root = isText(args?.root) ? slashed(args.root) : null;
  const launchDir = isText(args?.launchDir) ? slashed(args.launchDir.trim()) || null : null;
  const launchParent = launchDir === null ? null : launchDir.slice(0, launchDir.lastIndexOf('/'));
  const suffix = record?.workflowName === REFINE_ENGINE ? REFINE_SUFFIX : '';
  let stateDir = null;
  if (!record) return null;

  if (isText(args?.stateDir)) {
    stateDir = pathUnder(root, args.stateDir);
  // A launch refused for a runId that already ends in -refine has its launch folder in the run's state folder, which
  // the runId and the suffix miss.
  } else if (root && launchParent && isAbsolutePath(launchDir) && isRunsChild(launchParent, root)) {
    stateDir = launchParent;
  } else if (root && isText(args?.runId)) {
    stateDir = `${root}/runs/${args.runId}${suffix}`;
  } else if (launchDir) {
    stateDir = launchParent;
  } else if (!args && isText(record.result?.stateDir)) {
    stateDir = slashed(record.result.stateDir);
  }
  if (!stateDir || !isAbsolutePath(stateDir)) return null;
  return { root: root ?? rootOf(stateDir), stateDir, launchDir };
}

/**
 * The runId the run row of a record stores: `args.runId` when it names the run's state folder `runKey` or the record
 * names its state folder in `args.stateDir`, else `runKey` without the refine suffix of a refine record, since tieOf
 * takes the state folder of such a record from its launch folder.
 */
export function runIdArgOf(record, runKey) {
  const args = isObject(record?.args) ? record.args : null;
  const suffix = record?.workflowName === REFINE_ENGINE ? REFINE_SUFFIX : '';
  if (!isText(args?.runId)) return runKey;
  if (isText(args.stateDir) || caseFolded(`${args.runId}${suffix}`) === caseFolded(runKey)) return args.runId;
  return runIdOfKey(record.workflowName, runKey);
}

/** The runId whose state folder `runKey` names for `engine`: `runKey` without the refine suffix of a refine run. */
export function runIdOfKey(engine, runKey) {
  const suffix = engine === REFINE_ENGINE ? REFINE_SUFFIX : '';
  return suffix && runKey.length > suffix.length && caseFolded(runKey).endsWith(suffix) ? runKey.slice(0, -suffix.length) : runKey;
}

/**
 * The record of one runtime run, from an entry of findRuntimeRuns, with its SHA-256, its tie and the faults of the
 * record file. It reads no file of the run folder, so a caller can skip a run before readRuntimeRun reads its
 * transcripts.
 */
export function readRuntimeRecord(entry) {
  const faults = [];
  const { record, sha256 } = readRecord(entry.recordPath, faults);
  return { ...entry, record, recordSha256: sha256, tie: tieOf(record), faults };
}

/**
 * One runtime run, from an entry of findRuntimeRuns and the readRuntimeRecord of that entry, as plain values. `record`
 * is null when the run has no readable record object. `wasResumed` is true when a record entry is cached or a
 * transcript starts before the record's startTime, and `startedAt` is the older of the two, since a resume moves the
 * record's startTime.
 */
export function readRuntimeRun(entry, head = readRuntimeRecord(entry)) {
  const faults = [...head.faults];
  const { record } = head;
  const journal = readJournal(entry.runFolder, faults);
  const executions = [];
  const transcriptStarts = [];
  const recordStart = integerOrNull(record?.startTime);

  for (const slot of slotsOf(record, journal)) {
    const { execution, transcriptStart } = executionOf(slot, entry.runFolder, faults);
    executions.push(execution);
    if (transcriptStart !== null) transcriptStarts.push(transcriptStart);
  }
  const starts = recordStart === null ? transcriptStarts : [recordStart, ...transcriptStarts];
  const wasResumed = executions.some((e) => e.cached)
    || (recordStart !== null && transcriptStarts.some((at) => at < recordStart));

  return {
    ...head,
    journal,
    executions,
    wasResumed,
    startedAt: starts.length ? Math.min(...starts) : null,
    faults,
  };
}

// Real records hold labels that end in this, and no engine builds it.
const USAGE_LIMIT_SUFFIX = ' (after usage limit)';
const UNKNOWN_ROLE = 'unknown';
export const MAIN_UNIT = 'main';
export const DEVELOP_ROLE = 'develop';
export const UNIT_KINDS = Object.freeze({ block: 'block', pass: 'pass', auditUnit: 'audit-unit', main: 'main' });
export const SCOPES = Object.freeze({ launch: 'launch', unit: 'unit', round: 'round' });
// How a form's unit resolves: through a develop plans row, as an audit unit and its lens, as an entire audit unit, or
// as the main unit.
const UNIT_TYPES = Object.freeze({ plansRow: 'plans-row', auditLens: 'audit-lens', audit: 'audit', main: 'main' });
const AUDIT_ENGINE = 'audit';
// The audit engine runs a missing `args.kind` as defects and refuses any kind but these two before an agent runs
// (workflows/audit/src/entry.js).
const ENHANCEMENTS_KIND = 'enhancements';

// Each engine's label forms, tried in order. A form's role is its `role`, else its `role` group. A fixed `role` is
// the role key the engine ran that label under, where the label's prefix differs from it.
const DEFECTS_FORMS = [
  { pattern: /^(?<role>review):(?<unit>.+)$/, unit: UNIT_TYPES.auditLens },
  { pattern: /^(?<role>verify):(?<unit>.+)$/, unit: UNIT_TYPES.audit },
];
const ENHANCEMENTS_FORMS = [{ pattern: /^(?<role>find|verify):(?<part>.+)$/, unit: UNIT_TYPES.main }];
const FORMS_BY_ENGINE = new Map([
  ['develop-cycle', [
    { pattern: /^(?<role>develop|quality|acceptance) (?<unit>\S+) r(?<round>\d+)$/, unit: UNIT_TYPES.plansRow },
    { pattern: /^develop-closing (?<unit>\S+)$/, role: DEVELOP_ROLE, unit: UNIT_TYPES.plansRow, closing: true },
    { pattern: /^park:(?<unit>\S+)$/, role: 'park', unit: UNIT_TYPES.plansRow },
    { pattern: /^final-sweep$/, role: 'sweep', unit: null },
  ]],
  ['refine-cycle', [
    { pattern: /^plan-critic r(?<round>\d+)$/, role: 'critic', unit: UNIT_TYPES.main },
    { pattern: /^plan-editor r(?<round>\d+)$/, role: 'editor', unit: UNIT_TYPES.main },
  ]],
  // The names of the audit engine's defects and enhancements kinds in earlier versions, which real records hold.
  // The engine named review built `review:<unit> p<n>` for a run of several review passes.
  ['review', [{ pattern: /^(?<role>review):(?<unit>.+) (?<part>p\d+)$/, unit: UNIT_TYPES.audit }, ...DEFECTS_FORMS]],
  ['enhance-cycle', ENHANCEMENTS_FORMS],
  ['decide-cycle', [
    { pattern: /^investigate i(?<round>\d+)$/, role: 'investigate', unit: UNIT_TYPES.main },
    { pattern: /^(?<role>decide|review)$/, unit: UNIT_TYPES.main },
    // Forms that only earlier decide versions built, which real records hold.
    { pattern: /^(?<role>analyst|research):(?<part>.+)$/, unit: UNIT_TYPES.main },
    { pattern: /^(?<role>decide|review|check) r(?<round>\d+)$/, unit: UNIT_TYPES.main },
    { pattern: /^check-setup r(?<round>\d+)$/, role: 'check', unit: UNIT_TYPES.main },
    { pattern: /^(?<role>review|check) r(?<round>\d+) (?<part>.+)$/, unit: UNIT_TYPES.main },
    { pattern: /^research-issue r(?<round>\d+) (?<part>.+)$/, role: 'research', unit: UNIT_TYPES.main },
  ]],
  ['brainstorm-cycle', [{ pattern: /^(?<role>generate):(?<part>.+)$/, unit: UNIT_TYPES.main }]],
  ['investigate-cycle', [
    { pattern: /^criteria-critic$/, role: 'criteria', unit: UNIT_TYPES.main },
    { pattern: /^(?<role>investigate|critique) r(?<round>\d+)$/, unit: UNIT_TYPES.main },
  ]],
  ['docs-cycle', [
    { pattern: /^(?<role>gather|curate):r(?<round>\d+)$/, unit: UNIT_TYPES.main },
    { pattern: /^(?<role>gather|scrub):(?<part>.+)$/, unit: UNIT_TYPES.main },
  ]],
]);

/** The label forms of an engine name, none for a name this module does not know. */
function formsOf(workflowName, args) {
  if (workflowName !== AUDIT_ENGINE) return FORMS_BY_ENGINE.get(workflowName) ?? [];
  return args?.kind === ENHANCEMENTS_KIND ? ENHANCEMENTS_FORMS : DEFECTS_FORMS;
}

/** A label no form parses: the role before the first space or colon and the rest as the part. */
function unparsedLabel(text) {
  const at = text.search(/[ :]/);
  const role = (at < 0 ? text : text.slice(0, at)) || UNKNOWN_ROLE;
  return { role, unit: null, round: null, part: at < 0 ? '' : text.slice(at + 1), closing: false };
}

/** A label as { role, unit: { type, text } or null, round, part, closing }, before its unit is resolved. */
function parseLabel(label, forms) {
  const raw = typeof label === 'string' ? label : '';
  const text = raw.endsWith(USAGE_LIMIT_SUFFIX) ? raw.slice(0, -USAGE_LIMIT_SUFFIX.length) : raw;
  for (const form of forms) {
    const match = form.pattern.exec(text);
    if (!match) continue;
    const groups = match.groups ?? {};
    const round = groups.round === undefined ? null : Number(groups.round);
    // The store's round.n is a STRICT INTEGER column, so a form whose round is no safe integer does not parse the label.
    if (round !== null && !Number.isSafeInteger(round)) continue;
    return {
      role: form.role ?? groups.role,
      unit: form.unit ? { type: form.unit, text: groups.unit ?? null } : null,
      round,
      part: groups.part ?? '',
      closing: form.closing === true,
    };
  }
  return unparsedLabel(text);
}

/**
 * The round of each develop unit that has a closing pass: one past the highest round a `develop <unit> r<n>` label
 * names, since the closing label states none.
 */
function closingRoundsOf(parsed) {
  const highest = new Map();
  const closing = new Map();
  for (const { role, unit, round, closing: isClosingLabel } of parsed) {
    if (unit?.type !== UNIT_TYPES.plansRow || role !== DEVELOP_ROLE) continue;
    if (isClosingLabel) closing.set(unit.text, null);
    else highest.set(unit.text, Math.max(highest.get(unit.text) ?? 0, round));
  }
  for (const key of closing.keys()) closing.set(key, (highest.get(key) ?? 0) + 1);
  return closing;
}

/** A member block of a develop unit as { id, planPath }, its plan path resolved under the run's root. */
const blockOf = (row, root) => ({ id: firstText(row.id), planPath: isText(row.planPath) ? pathUnder(root, row.planPath) : null });

/** The develop unit a plans row id names: a pass with its member blocks, or one block. */
function developUnitOf(key, plansById, root) {
  const row = plansById.get(key);
  if (!row) return { unitKey: key, unitKind: UNIT_KINDS.block, blocks: [] };
  if (Array.isArray(row.blocks)) {
    return { unitKey: key, unitKind: UNIT_KINDS.pass, blocks: row.blocks.filter(isObject).map((block) => blockOf(block, root)) };
  }
  return { unitKey: key, unitKind: UNIT_KINDS.block, blocks: [blockOf(row, root)] };
}

/** The run's root, slashed, and its plans rows by id, the last row of an id winning, from args that are an object. */
function plansOf(runArgs) {
  const root = isText(runArgs.root) ? slashed(runArgs.root) : null;
  const rows = Array.isArray(runArgs.plans) ? runArgs.plans.filter((row) => isObject(row) && isText(row.id)) : [];
  return { root, plansById: new Map(rows.map((row) => [row.id, row])) };
}

/** The develop unit `unitKey` as { unitKey, unitKind, blocks }, as the call of a label of that unit holds it. */
export function developUnit(args, unitKey) {
  const { root, plansById } = plansOf(isObject(args) ? args : {});
  return developUnitOf(unitKey, plansById, root);
}

/** The member blocks of the develop unit `unitKey`, as the call of a label of that unit holds them. */
export const developUnitBlocks = (args, unitKey) => developUnit(args, unitKey).blocks;

/** The main unit as { unitKey, unitKind, blocks }, which every call of an engine with no other unit names. */
export const mainUnit = () => ({ unitKey: MAIN_UNIT, unitKind: UNIT_KINDS.main, blocks: [] });

/**
 * The audit unit a `review:` text names, and the lens after it. A unit id may hold `/`, so the longest unit id of the
 * args that the text starts with wins, and with none the unit ends at the last `/`.
 */
function auditUnitOf(text, unitIds) {
  const matched = unitIds.filter((id) => text === id || text.startsWith(`${id}/`))
    .reduce((longest, id) => (longest === null || id.length > longest.length ? id : longest), null);
  const slash = text.lastIndexOf('/');
  if (matched !== null) return { unitKey: matched, part: text.slice(matched.length + 1) };
  if (slash > 0) return { unitKey: text.slice(0, slash), part: text.slice(slash + 1) };
  return { unitKey: text, part: '' };
}

/** A parsed label as a call, its unit resolved through the run's args. */
function callOf(parsed, plansById, unitIds, closingRounds, root) {
  const { role, unit } = parsed;
  let resolved = { unitKey: null, unitKind: null, blocks: [] };
  let part = parsed.part;
  let round = parsed.round;
  let isClosing = false;

  if (unit?.type === UNIT_TYPES.plansRow) {
    resolved = developUnitOf(unit.text, plansById, root);
    const closingRound = closingRounds.get(unit.text);
    if (parsed.closing) round = closingRound;
    isClosing = closingRound !== undefined && round === closingRound;
  } else if (unit?.type === UNIT_TYPES.auditLens) {
    const { unitKey, part: lens } = auditUnitOf(unit.text, unitIds);
    resolved = { unitKey, unitKind: UNIT_KINDS.auditUnit, blocks: [] };
    part = lens;
  } else if (unit?.type === UNIT_TYPES.audit) {
    resolved = { unitKey: unit.text, unitKind: UNIT_KINDS.auditUnit, blocks: [] };
  } else if (unit?.type === UNIT_TYPES.main) {
    resolved = mainUnit();
  }

  const scope = round !== null ? SCOPES.round : resolved.unitKey !== null ? SCOPES.unit : SCOPES.launch;
  return { role, unitKey: resolved.unitKey, unitKind: resolved.unitKind, round, isClosing, part, scope, blocks: resolved.blocks };
}

/**
 * The logical call each label of one runtime run names, in order, from the record's engine name and args. A develop
 * unit resolves through `args.plans`, each block's plan path under `args.root`, and an audit unit through
 * `args.units`. A label no form of its engine parses is a call at launch scope with its role and the rest of the
 * label as its part.
 */
export function callsOfLabels(workflowName, args, labels) {
  if (!Array.isArray(labels)) throw new TypeError(`callsOfLabels needs an array of labels, got ${typeof labels}`);
  const runArgs = isObject(args) ? args : {};
  const { root, plansById } = plansOf(runArgs);
  const unitIds = Array.isArray(runArgs.units) ? runArgs.units.filter((u) => isObject(u) && isText(u.id)).map((u) => u.id) : [];
  const forms = formsOf(workflowName, runArgs);

  const parsed = labels.map((label) => parseLabel(label, forms));
  const closingRounds = closingRoundsOf(parsed);
  return parsed.map((p) => callOf(p, plansById, unitIds, closingRounds, root));
}
