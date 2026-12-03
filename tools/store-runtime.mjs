// tools/store-runtime.mjs: reads the records Claude Code keeps of one Workflow run into plain values for the store.
//
//   import { findRuntimeRuns, readRuntimeRun } from './store-runtime.mjs'
//   findRuntimeRuns(configDir) -> [{ id, sessionId, projectFolder, recordPath, runFolder }], one per runtime run
//   readRuntimeRun(entry)      -> { ...entry, record, recordSha256, tie, journal, executions, wasResumed, startedAt,
//                                   faults }
//
// It knows the host's file formats of a Workflow run, apart from what plan-edit.mjs reads of the run record. They are
// internal to Claude Code, so it checks each shape it reads. readRuntimeRun returns a fault of a host file as
// { file, field, line, reason } and never throws for one. findRuntimeRuns throws for a folder it cannot list. It opens
// no store and writes no file. Every time it computes is in epoch milliseconds, and the record and journal lines it
// returns keep the host's own values.

import { createHash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { envelopeFaults, findRunRecords } from './plan-edit.mjs';

const RUN_PREFIX = 'wf_';
const JOURNAL_NAME = 'journal.jsonl';
const AGENT_ENTRY = 'workflow_agent';
const AGENT_LINE_TYPES = ['started', 'result', 'failed'];
// The refine engine keeps its state folder beside develop's under the same runId (workflows/refine/src/entry.js).
const REFINE_ENGINE = 'refine-cycle';
const REFINE_SUFFIX = '-refine';
const SYNTHETIC_MODEL = '<synthetic>';
const MIXED = 'mixed';
const USAGE_SOURCES = Object.freeze({ transcript: 'transcript', none: 'none' });
// An agent id names files in the run folder, so one that could reach outside it is a fault.
const SAFE_AGENT_ID = /^[A-Za-z0-9_-]+$/;
const READ_CHUNK = 1 << 16;
const MALFORMED = 'is missing or malformed';
const NOT_AN_OBJECT = 'is not a JSON object';
const NO_SPEND = Object.freeze({
  inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWrite5mTokens: null, cacheWrite1hTokens: null,
  thinkingTokens: null, webSearchRequests: null, webFetchRequests: null, turns: null, partialMessages: null,
});

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value !== '';
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isAgentId = (value) => typeof value === 'string' && SAFE_AGENT_ID.test(value);
// The host writes a failed line with an empty agentId for an agent it never started, which the record lists with
// no agentId, so that line names no execution and is no fault.
const isUnspawnedFailure = (line) => line.type === 'failed' && line.agentId === '';
const numberOrNull = (value) => (Number.isFinite(value) ? value : null);
const firstText = (...values) => values.find(isText) ?? null;
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const fault = (file, field, line, reason) => ({ file, field, line, reason });
const slashed = (path) => String(path).replace(/\\/g, '/').replace(/\/+$/, '');
const isAbsolutePath = (path) => /^([a-zA-Z]:)?\//.test(path);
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
  if (!Number.isFinite(record.startTime)) found.push(['startTime', MALFORMED]);
  if (record.args !== undefined && record.args !== null && !isObject(record.args)) found.push(['args', MALFORMED]);
  if (!Array.isArray(record.workflowProgress)) return [...found, ['workflowProgress', MALFORMED]];
  record.workflowProgress.forEach((item, i) => {
    const at = `workflowProgress[${i}]`;
    if (!isObject(item)) {
      found.push([at, NOT_AN_OBJECT]);
      return;
    }
    if (item.type !== AGENT_ENTRY) return;
    if (!Number.isInteger(item.index)) found.push([`${at}.index`, MALFORMED]);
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
  const recordStart = numberOrNull(entry.startedAt);
  const recordDuration = numberOrNull(entry.durationMs);
  // A resume rewrites the record and gives each cached entry the resume's time, so its transcript keeps the real one.
  const startedAt = cached ? transcript?.firstAt ?? null : recordStart;
  const endedAt = cached ? transcript?.lastAt ?? null
    : recordStart !== null && recordDuration !== null ? recordStart + recordDuration : null;

  const execution = {
    agentId: slot.agentId,
    index: numberOrNull(entry.index),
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
    queuedAt: numberOrNull(entry.queuedAt),
    startedAt,
    endedAt,
    toolCalls: numberOrNull(entry.toolCalls),
    contextTokens: numberOrNull(entry.tokens),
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

/**
 * The state root, state folder and launch folder the record names, with forward slashes, the way the engines resolve
 * them in workflows/shared/paths.mjs, or null when the record names no absolute state folder.
 */
function tieOf(record) {
  const args = isObject(record?.args) ? record.args : null;
  const root = isText(args?.root) ? slashed(args.root) : null;
  const launchDir = isText(args?.launchDir) ? slashed(args.launchDir.trim()) || null : null;
  const suffix = record?.workflowName === REFINE_ENGINE ? REFINE_SUFFIX : '';
  let stateDir = null;
  if (!record) return null;

  if (isText(args?.stateDir)) {
    const named = slashed(args.stateDir);
    stateDir = root && !isAbsolutePath(named) ? `${root}/${named}` : named;
  } else if (root && isText(args?.runId)) {
    stateDir = `${root}/runs/${args.runId}${suffix}`;
  } else if (launchDir) {
    stateDir = launchDir.slice(0, launchDir.lastIndexOf('/'));
  } else if (!args && isText(record.result?.stateDir)) {
    stateDir = slashed(record.result.stateDir);
  }
  if (!stateDir || !isAbsolutePath(stateDir)) return null;
  return { root: root ?? rootOf(stateDir), stateDir, launchDir };
}

/**
 * One runtime run, from an entry of findRuntimeRuns, as plain values. `record` is null when the run has no readable
 * record object. `wasResumed` is true when a record entry is cached or a transcript starts before the record's
 * startTime, and `startedAt` is the older of the two, since a resume moves the record's startTime.
 */
export function readRuntimeRun(entry) {
  const faults = [];
  const { record, sha256 } = readRecord(entry.recordPath, faults);
  const journal = readJournal(entry.runFolder, faults);
  const executions = [];
  const transcriptStarts = [];
  const recordStart = numberOrNull(record?.startTime);

  for (const slot of slotsOf(record, journal)) {
    const { execution, transcriptStart } = executionOf(slot, entry.runFolder, faults);
    executions.push(execution);
    if (transcriptStart !== null) transcriptStarts.push(transcriptStart);
  }
  const starts = recordStart === null ? transcriptStarts : [recordStart, ...transcriptStarts];
  const wasResumed = executions.some((e) => e.cached)
    || (recordStart !== null && transcriptStarts.some((at) => at < recordStart));

  return {
    ...entry,
    record,
    recordSha256: sha256,
    tie: tieOf(record),
    journal,
    executions,
    wasResumed,
    startedAt: starts.length ? Math.min(...starts) : null,
    faults,
  };
}
