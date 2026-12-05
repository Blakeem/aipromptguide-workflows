// The builders of a state root in store mode that the store tests share. Every folder they make lies under os.tmpdir(),
// and removeTempFolders() removes each one, so a test file calls it last.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './harness.mjs';

// Imported at run time, so a tree without a tool fails the assertions of the test file and not its load.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const admin = await load('tools/store-admin.mjs');
const mode = await load('tools/store-mode.mjs');

export const T = 1_790_000_000_000;
// The modification time writeAt gives a file by default, so a first load with no synced: key dates its events here.
export const MTIME = T - 60_000;
export const REPO = 'E:/repos/app';
export const OTHER = 'E:/repos/other';
const tempFolders = [];

const slashed = (text) => text.replace(/\\/g, '/');
const iso = (ms) => new Date(ms).toISOString();

export function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-'));
  tempFolders.push(folder);
  return folder;
}

export function removeTempFolders() {
  for (const folder of tempFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
}

export function raw(root, fn) {
  const db = new DatabaseSync(join(root, 'aipg-store.db'));
  try { return fn(db); } finally { db.close(); }
}

export const rows = (root, sql, ...args) => raw(root, (db) => db.prepare(sql).all(...args));

/** Writes into `dir` a module for `node --import` that fails every import of node:sqlite, and returns its file URL. */
export function noSqliteHooks(dir) {
  const hooks = join(dir, 'no-sqlite.mjs');
  writeFileSync(hooks, `import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'node:sqlite') throw new Error('node:sqlite is blocked');
  return next(specifier, context);
} });
`);
  return pathToFileURL(hooks).href;
}

/** Writes the marker and the store_meta key plans_on_store, which together put the root in store mode. */
export function markRoot(root) {
  mode.writeMarker(root);
  raw(root, (db) => db.prepare("INSERT INTO store_meta(key, value) VALUES ('plans_on_store', '1')").run());
}

/**
 * A root under os.tmpdir() with a store, a project row and a projects.json key per key of `project`, an empty host config
 * folder and, with `marker`, store mode, as { root, config }.
 */
export function storeRoot({ project = [REPO, OTHER], marker = true } = {}) {
  const root = slashed(realpathSync.native(tempFolder()));
  const config = join(tempFolder(), 'config');
  const insert = 'INSERT INTO project(key, name, settings_json, created_at) VALUES (?, ?, \'{}\', ?)';

  admin.initStore(root);
  writeFileSync(join(root, 'projects.json'), JSON.stringify(Object.fromEntries(project.map((key) => [key, {}]))));
  mkdirSync(config);
  raw(root, (db) => { for (const key of project) db.prepare(insert).run(key, path.posix.basename(key), T); });
  if (marker) markRoot(root);
  return { root, config };
}

/** Writes a file below the root with the modification time `mtime`, and returns its path. */
export function writeAt(root, rel, text, mtime = MTIME) {
  const file = `${root}/${rel}`;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  utimesSync(file, new Date(mtime), new Date(mtime));
  return file;
}

// The time a run that record() builds ends at by default.
export const END = T + 600_000;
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
export function writeRun(config, wfId, { record, agents = [] }) {
  const workflows = join(sessionDir(config), 'workflows');
  const folder = join(sessionDir(config), 'subagents', 'workflows', wfId);
  const progress = agents.map((agent) => ({
    type: 'workflow_agent', index: agent.index, label: agent.label, model: 'claude-opus-5-5', state: 'done',
    agentId: agent.id, startedAt: T, queuedAt: T, durationMs: 4000, tokens: 9000, toolCalls: 3,
  }));
  mkdirSync(workflows, { recursive: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(workflows, `${wfId}.json`), JSON.stringify({ ...record, runId: wfId, workflowProgress: progress }));
  writeFileSync(join(folder, 'journal.jsonl'), agents.flatMap((agent) => [
    { type: 'started', agentId: agent.id, label: agent.label, phase: 'Develop' }, { type: 'result', agentId: agent.id, result: { answer: 'a' } },
  ]).map((line) => JSON.stringify(line)).join('\n') + '\n');
  for (const agent of agents) writeFileSync(join(folder, `agent-${agent.id}.jsonl`), `${JSON.stringify(assistant(`m-${agent.id}`))}\n`);
  return folder;
}

/** A develop record of `runId` in launch folder launch-<launch>, ended at `end`, whose result holds `edits`, or whose logs hold `logs` when `edits` is null. */
export function record(s, { runId = 'run-a', end = END, edits = null, logs = [], launch = 1, workflowName = 'develop-cycle', status = 'completed' } = {}) {
  return {
    timestamp: iso(end), taskId: 't', script: 'engine text', workflowName, status, startTime: T, durationMs: 1000, logs,
    result: edits === null ? { status: 'halted', haltReason: 'cut' } : { status: 'done', statusSync: edits },
    args: { root: s.root, runId, target: { repo: REPO }, launchDir: `${s.root}/runs/${runId}/launch-${launch}` },
  };
}

export const statusEdit = (file, id, value = 'done', extra = {}) => ({ planPath: file, id, key: 'status', value, ...extra });

/** A feature block, with a status line when `status` is not null. */
export const block = (id, status = 'todo') => `## Plan: ${id} - Title of ${id}\nmode: feature\ngate: green\n${status === null ? '' : `status: ${status}\n`}\nBody of ${id}.\n\n`;
export const fixBlock = (id) => `## Plan: ${id} - Fix ${id}\nmode: fix\ngate: green\n\n### [${id}-one] One\n- decision: ACTIONABLE\n\n**What:** w\n\n`;
/** The file keys and title of a plan, with a synced: key when `synced`, a time in milliseconds, is not null. */
export const head = (synced = null) => `goal: The goal\n${synced === null ? '' : `synced: ${iso(synced)}\n`}\n# The plan\n\n`;
export const planText = (ids, synced = null) => `${head(synced)}${ids.map((id) => block(id)).join('')}`;
