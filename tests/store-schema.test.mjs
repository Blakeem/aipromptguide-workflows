// tools/store-db.mjs and tools/store-schema.sql: how a state store is created and opened, its write path and body
// store, and every domain, key, pair and trigger rule its schema enforces. Each store lives in a mkdtemp folder under
// os.tmpdir(), and the processes the concurrency and busy cases start open only that folder's store.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';

const MODULE_PATH = join(REPO_ROOT, 'tools/store-db.mjs');
const MODULE_URL = pathToFileURL(MODULE_PATH).href;
// Imported at run time, so a tree without the module fails one assertion and not the entire file.
const store = await import(MODULE_URL).catch((err) => ({ loadError: err }));

const T = 1_700_000_000_000;
const tempRoots = [];
const openDbs = [];

const DOMAINS = {
  block_status: ['todo', 'done', 'skip', 'backlogged', 'blocked', 'parked'],
  block_mode: ['feature', 'section', 'fix'],
  gate: ['green', 'red-baseline', 'build-only'],
  plan_kind: ['authored', 'backlog', 'audit-issues', 'hand-inventory'],
  plan_state: ['draft', 'approved', 'closed'],
  revision_kind: ['draft', 'refined', 'approved', 'amended', 'launch-snapshot'],
  entry_status: ['open', 'needs-attention', 'fixed', 'stale', 'dropped'],
  entry_decision: ['ACTIONABLE', 'NEEDS_USER', 'DEFER', 'SKIP'],
  entry_kind: ['defect', 'feature', 'enhancement', 'cleanup'],
  entry_source: ['run', 'park', 'audit', 'enhance', 'survey', 'operator'],
  severity: ['critical', 'high', 'medium', 'low', 'nit'],
  impact: ['transformative', 'high', 'moderate', 'marginal'],
  size: ['trivial', 'small', 'medium', 'large'],
  priority: ['urgent', 'high', 'normal', 'low'],
  dismissal_kind: ['skipped', 'later', 'escalated', 'legacy-spec', 'declined', 'part-dropped', 'user-ruled'],
  later_case: ['prescribed', 'excluded', 'other-owner'],
  resolution_outcome: ['closed', 'declined', 'amended', 'backlogged', 'open-gap', 'open-nit'],
  question_state: ['open', 'answered', 'moot'],
  report_status: ['FIXED', 'STALE', 'SKIPPED', 'FAILED', 'UNREPORTED'],
  actor: ['engine', 'agent', 'operator', 'owner', 'tool', 'import'],
  link_case: ['linked', 'none', 'unresolved'],
  reserve_case: ['reserved', 'unreserved', 'imported'],
  scope_case: ['project', 'run', 'launch', 'unit', 'round'],
  unit_kind: ['block', 'pass', 'audit-unit', 'main'],
  pull_via: ['block', 'pulled'],
  entry_link_kind: ['supersedes', 'carries-pulled', 'reopens', 'duplicate-of', 'split-from'],
  commit_link_kind: ['block-commit', 'park-commit', 'kept-branch'],
  usage_source: ['transcript', 'none'],
  plan_source: ['store', 'file'],
};

// [table, column, domain, the rows the refused UPDATE touches]. status_event refuses every UPDATE, so it is an INSERT.
const DOMAIN_COLUMNS = [
  ['plan', 'kind', 'plan_kind'], ['plan', 'state', 'plan_state'], ['plan', 'writer_case', 'link_case'], ['plan', 'source', 'plan_source'],
  ['plan_revision', 'kind', 'revision_kind'], ['plan_revision', 'loaded_by', 'actor'],
  ['block', 'status', 'block_status'], ['block_revision', 'mode', 'block_mode'], ['block_revision', 'gate', 'gate'],
  ['entry', 'status', 'entry_status'], ['entry', 'decision', 'entry_decision'], ['entry', 'kind', 'entry_kind'],
  ['entry', 'source', 'entry_source'], ['entry', 'severity', 'severity'], ['entry', 'impact', 'impact'],
  ['entry', 'priority', 'priority'], ['entry', 'size', 'size'], ['entry', 'writer_case', 'link_case'],
  ['entry', 'held_case', 'link_case'], ['entry', 'closed_by_case', 'link_case'],
  ['entry_revision', 'actor', 'actor'], ['entry_origin', 'origin_case', 'link_case'],
  ['entry_link', 'kind', 'entry_link_kind'], ['entry_note', 'actor', 'actor'],
  ['launch', 'reserve_case', 'reserve_case', "reserve_case = 'imported'"], ['unit', 'kind', 'unit_kind'], ['unit_entry', 'via', 'pull_via'],
  ['round_entry', 'report_status', 'report_status'], ['agent_call', 'scope_case', 'scope_case'],
  ['agent_execution', 'usage_source', 'usage_source'],
  ['document', 'scope_case', 'scope_case'], ['dismissal', 'kind', 'dismissal_kind'],
  ['dismissal', 'later_case', 'later_case'], ['amendment', 'round_case', 'link_case', 'round_id IS NULL'],
  ['question', 'state', 'question_state'], ['question', 'answered_by', 'actor'], ['status_event', 'actor', 'actor'],
  ['commit_link', 'kind', 'commit_link_kind'],
];

const ENTITY_TABLES = [
  'import_source', 'document_body', 'project', 'plan', 'plan_revision', 'block', 'entry', 'entry_revision',
  'entry_origin', 'entry_note', 'run', 'launch', 'workflow_run', 'unit', 'round', 'agent_call', 'agent_execution',
  'document', 'dismissal', 'decision', 'amendment', 'question', 'status_edit', 'status_event', 'commit_link',
  'survey_question', 'survey_answer', 'fold_hold',
];
// The finding, finding_resolution, entry_pull, label, entry_label, landing, item and verdict tables are left to the
// stage that first writes them, so neither list holds them.
const OTHER_TABLES = [
  'store_meta', 'migration', 'known_value', 'block_revision', 'revision_entry', 'launch_plan', 'entry_file',
  'entry_link', 'launch_input', 'unit_block', 'unit_entry', 'round_entry', 'covered_field',
];

/** A new folder under os.tmpdir() that the end of the file removes. */
function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-schema-'));
  tempRoots.push(folder);
  return folder;
}

function newStorePath() {
  const storePath = join(tempFolder(), 'aipg-store.db');
  store.createStore(storePath, { toolVersion: 'test-tool 1' });
  return storePath;
}

function open(storePath, options) {
  const db = store.openStore(storePath, options);
  openDbs.push(db);
  return db;
}

/** The error a call throws, or null, so a refusal is an assertable value. */
function thrown(fn) {
  try { fn(); return null; } catch (err) { return err; }
}

/** The message of the first statement that fails, or '' when all succeed. A savepoint undoes them either way. */
function attempt(db, ...steps) {
  db.exec('SAVEPOINT attempt');
  try {
    for (const [sql, ...params] of steps) db.prepare(sql).run(...params);
    return '';
  } catch (err) {
    return String(err.message);
  } finally {
    db.exec('ROLLBACK TO attempt; RELEASE attempt');
  }
}

function insert(db, table, row) {
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO ${table}(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(row));
}

/** One INSERT step that copies the row `where` picks, with `overrides`, and without the table's surrogate key. */
function copyStep(db, table, where, overrides = {}) {
  const columns = db.prepare('SELECT name, pk FROM pragma_table_info(?)').all(table);
  const keyColumns = columns.filter((c) => c.pk > 0);
  const surrogate = keyColumns.length === 1 && keyColumns[0].name.endsWith('_id') ? keyColumns[0].name : null;
  const kept = columns.map((c) => c.name).filter((name) => name !== surrogate);
  const values = kept.map((name) => (name in overrides ? '?' : name));
  const params = kept.filter((name) => name in overrides).map((name) => overrides[name]);
  return [`INSERT INTO ${table}(${kept.join(', ')}) SELECT ${values.join(', ')} FROM ${table} WHERE ${where}`, ...params];
}

/** A store's schema objects as text lines, so two stores compare as strings. */
function schemaObjects(db) {
  return db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type, name")
    .all().map((o) => `${o.type} ${o.name} ON ${o.tbl_name}: ${o.sql}`);
}

function seededRows(db) {
  const lines = [];
  for (const table of [...Object.keys(DOMAINS), 'covered_field']) {
    for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()) lines.push(`${table} ${JSON.stringify(row)}`);
  }
  return lines;
}

/** One row or more in every table, linked so that each rule below has a row to break. */
function seed(db) {
  const body = store.storeBody(db, 'seed body').body_id;
  const base = { created_at: T };
  insert(db, 'import_source', { import_source_id: 1, path: 'backlog/a.md', sha256: 'aa', body_id: body, imported_at: T, importer_version: 'i1' });
  insert(db, 'known_value', { domain: 'model', value: 'opus' });
  insert(db, 'migration', { version: 1, name: 'fixture', source_sha256: 'bb', applied_at: T, tool_version: 't1' });
  for (const [id, key] of [[1, 'p1'], [2, 'p2']]) insert(db, 'project', { project_id: id, key, name: key, settings_json: '{}', ...base });
  const plan = { kind: 'authored', state: 'draft', writer_case: 'none', ...base };
  insert(db, 'plan', { plan_id: 1, project_id: 1, name: 'plan-a', working_path: 'plans/a.md', ...plan });
  insert(db, 'plan', { plan_id: 2, project_id: 1, name: 'plan-b', ...plan, kind: 'backlog' });
  insert(db, 'plan', { plan_id: 3, project_id: 2, name: 'plan-c', ...plan });
  const revision = { rev: 1, kind: 'approved', goal: 'g', is_ordered: 1, suite: 'green', sweep: 'none', loaded_by: 'operator', ...base };
  insert(db, 'plan_revision', { plan_revision_id: 1, plan_id: 1, ...revision });
  insert(db, 'plan_revision', { plan_revision_id: 2, plan_id: 2, ...revision });
  for (const [id, planId, key] of [[1, 1, 'blk-a'], [2, 1, 'blk-b'], [3, 2, 'blk-c'], [4, 3, 'blk-d']]) {
    insert(db, 'block', { block_id: id, plan_id: planId, key, status: 'todo', ...base });
  }
  insert(db, 'block_revision', { block_id: 1, plan_revision_id: 1, position: 1, title: 'A', mode: 'feature', gate: 'green', body_id: body });
  for (const [id, projectId, key] of [[1, 1, 'run-a'], [2, 1, 'run-b'], [3, 2, 'run-c']]) {
    insert(db, 'run', { run_id: id, project_id: projectId, key, run_id_arg: key, ...base });
    insert(db, 'launch', { launch_id: id, run_id: id, n: 1, engine: 'develop', reserve_case: 'reserved', target_repo: 'E:/wt', key_secret: 's', reserved_at: T, ...base });
    insert(db, 'workflow_run', { workflow_run_id: id, launch_id: id, wf_id: `wf_${id}`, was_resumed: 0, ...base });
  }
  insert(db, 'launch', { launch_id: 4, run_id: 2, n: 2, reserve_case: 'imported', ...base });
  insert(db, 'unit', { unit_id: 1, launch_id: 1, key: 'blk-a', kind: 'block', ...base });
  insert(db, 'unit', { unit_id: 2, launch_id: 2, key: 'blk-c', kind: 'block', ...base });
  insert(db, 'unit_block', { unit_id: 1, block_id: 1 });
  insert(db, 'unit_block', { unit_id: 2, block_id: 3 });
  insert(db, 'round', { round_id: 1, unit_id: 1, n: 1, is_closing: 0, ...base });
  insert(db, 'round', { round_id: 2, unit_id: 2, n: 1, is_closing: 0, ...base });
  const entry = {
    status: 'open', decision: 'ACTIONABLE', kind: 'defect', source: 'run', severity: 'low', impact: 'marginal',
    priority: 'normal', size: 'small', writer_case: 'none', held_case: 'none', closed_by_case: 'none', is_placeholder: 0, ...base,
  };
  insert(db, 'entry', { entry_id: 1, project_id: 1, plan_id: 1, block_id: 1, key: 'E1', ...entry });
  insert(db, 'entry', { entry_id: 2, project_id: 1, plan_id: 2, block_id: 3, key: 'E2', ...entry });
  const entryRevision = { n: 1, title: 'E', what_body_id: body, actor: 'agent', ...base };
  insert(db, 'entry_revision', { entry_revision_id: 1, entry_id: 1, ...entryRevision });
  insert(db, 'entry_revision', { entry_revision_id: 2, entry_id: 2, ...entryRevision });
  insert(db, 'entry_revision', { entry_revision_id: 3, entry_id: 1, ...entryRevision, n: 2 });
  insert(db, 'revision_entry', { plan_revision_id: 1, entry_revision_id: 1, block_id: 1, position: 1 });
  insert(db, 'launch_plan', { launch_id: 1, plan_id: 1, read_revision_id: 1 });
  insert(db, 'entry_file', { entry_id: 1, position: 1, file_path: 'tools/x.mjs' });
  insert(db, 'entry_origin', { entry_origin_id: 1, entry_id: 1, origin_case: 'none', origin_text: 'a commit', ...base });
  insert(db, 'entry_link', { from_entry_id: 1, to_entry_id: 2, kind: 'supersedes' });
  insert(db, 'entry_note', { entry_note_id: 1, entry_id: 1, kind: 'note', actor: 'agent', body_id: body, ...base });
  insert(db, 'unit_entry', { unit_id: 1, entry_id: 1, via: 'block', entry_revision_id: 1 });
  insert(db, 'round_entry', { round_id: 1, entry_id: 1, report_status: 'FIXED' });
  insert(db, 'agent_call', { agent_call_id: 1, launch_id: 1, unit_id: 1, round_id: 1, role: 'developer', part: '', scope_case: 'round', ...base });
  insert(db, 'agent_call', { agent_call_id: 2, launch_id: 1, role: 'final-reviewer', part: '', scope_case: 'launch', ...base });
  insert(db, 'agent_call', { agent_call_id: 3, launch_id: 2, unit_id: 2, round_id: 2, role: 'developer', part: '', scope_case: 'round', ...base });
  const execution = { agent_call_id: 1, workflow_run_id: 1, progress_index: 0, label: 'dev', state: 'done', is_cached: 0, ...base };
  insert(db, 'agent_execution', { agent_execution_id: 1, usage_source: 'none', ...execution });
  insert(db, 'agent_execution', { agent_execution_id: 2, runtime_agent_id: 'agent-a', usage_source: 'transcript', input_tokens: 10, ...execution });
  const document = { part: '', seq: 1, format: 'md', body_id: body, is_current: 1, ...base };
  insert(db, 'document', { document_id: 1, project_id: 1, launch_id: 1, unit_id: 1, round_id: 1, kind: 'review', scope_case: 'round', ...document });
  insert(db, 'document', { document_id: 2, project_id: 1, kind: 'digest', scope_case: 'project', ...document });
  insert(db, 'document', { document_id: 3, project_id: 1, run_id: 1, kind: 'ledger', scope_case: 'run', ...document });
  insert(db, 'launch_input', { launch_id: 1, name: 'brief', document_id: 1 });
  const scoped = { run_id: 1, unit_id: 1, round_id: 1, block_id: 1, content_key: 'k1', ...base };
  insert(db, 'dismissal', { dismissal_id: 1, domain: 'code', kind: 'later', later_case: 'prescribed', gist: 'g', ...scoped });
  insert(db, 'decision', { decision_id: 1, kind: 'focused', what_body_id: body, ...scoped });
  const amendment = { body_id: body, clause_body_id: body, defect_path: 'tools/x.mjs', defect_why_body_id: body, built_body_id: body };
  insert(db, 'amendment', { amendment_id: 1, round_case: 'linked', ...amendment, ...scoped });
  insert(db, 'amendment', { amendment_id: 2, round_case: 'none', ...amendment, ...scoped, round_id: null, content_key: 'k2' });
  insert(db, 'question', { question_id: 1, body_id: body, state: 'open', ...scoped });
  insert(db, 'status_edit', { status_edit_id: 1, launch_id: 1, workflow_run_id: 1, ordinal: 1, subject_table: 'entry', subject_id: 1, field: 'status', value: 'fixed', ...base });
  insert(db, 'status_event', { status_event_id: 1, at: T, effective_at: T, subject_table: 'entry', subject_id: 1, field: 'status', old_value: 'open', new_value: 'fixed', actor: 'engine' });
  insert(db, 'commit_link', { commit_link_id: 1, unit_id: 1, sha: 'abc123', kind: 'block-commit', ...base });
  insert(db, 'survey_question', { survey_question_id: 1, survey_version: 1, n: 1, text: 'q', ...base });
  insert(db, 'survey_answer', { survey_answer_id: 1, survey_question_id: 1, agent_execution_id: 1, is_none: 0, body_id: body, ...base });
  insert(db, 'fold_hold', { fold_hold_id: 1, workflow_run_id: 1, plan_path: 'E:/state/plans/a/plan.md', unread_text: 'u', ...base });
}

/** Runs `code` as an ES module in a new Node process. Resolves { code, stdout, stderr }. */
function runNode(code, { onStdout } = {}) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'pipe'] });
  const out = { code: null, stdout: '', stderr: '' };
  const done = new Promise((resolve) => {
    child.stdout.on('data', (chunk) => { out.stdout += chunk; onStdout?.(out.stdout); });
    child.stderr.on('data', (chunk) => { out.stderr += chunk; });
    child.on('close', (code) => { out.code = code; resolve(out); });
  });
  return { child, done };
}

if (store.loadError) {
  ok(false, `tools/store-db.mjs loads (${store.loadError.message})`);
} else {

section('createStore writes the file beside its target under a temporary name, sets WAL mode, renames it, and refuses a path that exists');
{
  const folder = tempFolder();
  const storePath = join(folder, 'aipg-store.db');
  const created = store.createStore(storePath, { toolVersion: 'test-tool 1' });
  eq(created, storePath, 'createStore returns the resolved path of the new store');
  eq(readdirSync(folder).join(','), 'aipg-store.db', '...and leaves only the store in the folder, with no temporary or side file');
  const db = open(storePath);
  eq(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal', '...in WAL mode');
  const createdAt = db.prepare("SELECT value FROM store_meta WHERE key = 'created_at'").get().value;
  db.close();

  const again = thrown(() => store.createStore(storePath, { toolVersion: 'test-tool 2' }));
  eq(again?.code, store.STORE_ERRORS?.exists, 'a second createStore at the same path is refused');
  ok(String(again?.message).includes(storePath), `...with a message that names the path (${again?.message})`);
  const reopened = open(storePath, { readOnly: true });
  eq(reopened.prepare("SELECT value FROM store_meta WHERE key = 'created_at'").get().value, createdAt, '...and the store stays as it was');
  reopened.close();

  const staleFolder = tempFolder();
  const stalePath = join(staleFolder, 'aipg-store.db');
  writeFileSync(`${stalePath}-wal`, 'stale');
  eq(thrown(() => store.createStore(stalePath, { toolVersion: 't' }))?.code, store.STORE_ERRORS?.exists, 'createStore refuses a path whose -wal file exists');
  ok(!existsSync(stalePath), '...and creates no store there');
  eq(readdirSync(staleFolder).join(','), 'aipg-store.db-wal', '...and leaves no temporary file');

  // SQLite plays a hot rollback journal it finds beside a database into it at the first open.
  const journalFolder = tempFolder();
  const journalPath = join(journalFolder, 'aipg-store.db');
  writeFileSync(`${journalPath}-journal`, 'stale');
  const journalRefusal = thrown(() => store.createStore(journalPath, { toolVersion: 't' }));
  eq(journalRefusal?.code, store.STORE_ERRORS?.exists, 'createStore refuses a path whose -journal file exists');
  ok(String(journalRefusal?.message).endsWith(`since ${journalPath}-journal already exists.`), `...with a message that names the journal (${journalRefusal?.message})`);
  ok(!existsSync(journalPath), '...and creates no store there');
  eq(readdirSync(journalFolder).join(','), 'aipg-store.db-journal', '...and leaves no temporary file');

  const pairFolder = tempFolder();
  const pairPath = join(pairFolder, 'aipg-store.db');
  writeFileSync(pairPath, 'existing');
  writeFileSync(`${pairPath}-shm`, 'stale');
  const pairRefusal = thrown(() => store.createStore(pairPath, { toolVersion: 't' }));
  ok(String(pairRefusal?.message).endsWith(`since ${pairPath} and ${pairPath}-shm already exist.`), `a refusal for two paths names both with a plural verb (${pairRefusal?.message})`);

  const missingFolder = join(tempFolder(), 'absent', 'aipg-store.db');
  eq(thrown(() => store.createStore(missingFolder, { toolVersion: 't' }))?.code, store.STORE_ERRORS?.missing, 'createStore refuses a path whose folder is missing');
  const noVersion = join(tempFolder(), 'aipg-store.db');
  eq(thrown(() => store.createStore(noVersion, {}))?.code, store.STORE_ERRORS?.badInput, 'createStore refuses a call with no tool version');
  ok(!existsSync(noVersion), '...and creates no file');
  eq(thrown(() => store.createStore('', { toolVersion: 't' }))?.code, store.STORE_ERRORS?.badInput, 'createStore refuses an empty path');
  const fileParent = join(tempFolder(), 'a-file');
  writeFileSync(fileParent, 'not a folder');
  const underFile = thrown(() => store.createStore(join(fileParent, 'aipg-store.db'), { toolVersion: 't' }));
  eq(underFile?.code, store.STORE_ERRORS?.missing, 'createStore refuses a path whose parent is a file');
  ok(String(underFile?.message).includes(`${fileParent} does not exist or is no folder`), `...with a message that names the parent (${underFile?.message})`);

  const missingExport = (name) => () => { throw new Error(`${name} is not exported`); };
  const writeNewStore = store.writeNewStore ?? missingExport('writeNewStore');
  const placeNewStore = store.placeNewStore ?? missingExport('placeNewStore');
  const unreadable = 'not a database, only text that is long enough to fill a header '.repeat(4);
  const failFolder = tempFolder();
  const failTemp = join(failFolder, 'aipg-store.db.creating-test');
  writeFileSync(failTemp, unreadable);
  const writeFailure = thrown(() => writeNewStore(failTemp, 't'));
  ok(/not a database/.test(String(writeFailure?.message)), `a failure after SQLite opens the temporary file reaches the caller (${writeFailure?.message})`);
  eq(writeFailure?.code, store.STORE_ERRORS?.createFailed, '...with the create-failed code');
  ok(String(writeFailure?.message).includes(failTemp), '...and a message that names the temporary file');
  eq(readdirSync(failFolder).join(','), '', '...and the temporary file and its side files are removed');
  const unopenable = join(tempFolder(), 'absent', 'aipg-store.db.creating-test');
  const openFailure = thrown(() => writeNewStore(unopenable, 't'));
  eq(openFailure?.code, store.STORE_ERRORS?.createFailed, 'a temporary file SQLite cannot open is refused with the create-failed code');
  ok(String(openFailure?.message).includes(unopenable), `...with a message that names it (${openFailure?.message})`);

  const raceFolder = tempFolder();
  const raceTarget = join(raceFolder, 'aipg-store.db');
  const raceTemp = `${raceTarget}.creating-test`;
  const raceWrite = thrown(() => writeNewStore(raceTemp, 't'));
  eq(raceWrite?.message ?? '', '', 'writeNewStore writes a temporary store');
  writeFileSync(raceTarget, 'made meanwhile');
  const race = thrown(() => placeNewStore(raceTemp, raceTarget));
  eq(race?.code, store.STORE_ERRORS?.exists, 'a target that appeared while the store was being made is refused');
  ok(String(race?.message).includes('appeared while it was being made'), `...with a message that says so (${race?.message})`);
  eq(readdirSync(raceFolder).join(','), 'aipg-store.db', '...the temporary file is removed');
  eq(readFileSync(raceTarget, 'utf8'), 'made meanwhile', '...and the file at the target stays as it was');

  const sideFolder = tempFolder();
  const sideTarget = join(sideFolder, 'aipg-store.db');
  const sideTemp = `${sideTarget}.creating-test`;
  thrown(() => writeNewStore(sideTemp, 't'));
  writeFileSync(`${sideTemp}-wal`, 'stale');
  const side = thrown(() => placeNewStore(sideTemp, sideTarget));
  eq(side?.code, store.STORE_ERRORS?.createFailed, 'a side file left beside the temporary store is refused with the create-failed code');
  ok(String(side?.message).includes(`SQLite left ${sideTemp}-wal beside`), `...with a message that names the side file (${side?.message})`);
  eq(readdirSync(sideFolder).join(','), '', '...and the temporary file and its side file are removed, with no store at the target');

  // An in-memory database keeps journal mode "memory", the one WAL refusal every platform reproduces.
  const walRefusal = thrown(() => writeNewStore(':memory:', 't'));
  eq(walRefusal?.code, store.STORE_ERRORS?.createFailed, 'a database that refuses WAL mode is refused with the create-failed code');
  ok(/refused WAL mode/.test(String(walRefusal?.message)), `...with a message that names the journal mode kept (${walRefusal?.message})`);

  const moveFolder = tempFolder();
  const moveTemp = join(moveFolder, 'aipg-store.db.creating-test');
  const moveTarget = join(moveFolder, 'absent', 'aipg-store.db');
  thrown(() => writeNewStore(moveTemp, 't'));
  const move = thrown(() => placeNewStore(moveTemp, moveTarget));
  eq(move?.code, store.STORE_ERRORS?.createFailed, 'a rename that fails is refused with the create-failed code');
  ok(String(move?.message).includes(`moved from ${moveTemp} to ${moveTarget}`), `...with a message that names both paths (${move?.message})`);
  eq(readdirSync(moveFolder).join(','), '', '...and the temporary file is removed');
}

section('openStore opens an existing store for writing or for reading only, and refuses a missing path, a file that is no store, or a lock held past the busy timeout');
{
  const storePath = newStorePath();
  const readOnly = open(storePath, { readOnly: true });
  ok(/readonly/i.test(attempt(readOnly, ["INSERT INTO known_value(domain, value) VALUES ('a', 'b')"])), 'a store opened read-only refuses a write');
  readOnly.close();

  const missing = join(tempFolder(), 'aipg-store.db');
  eq(thrown(() => store.openStore(missing))?.code, store.STORE_ERRORS?.missing, 'openStore refuses a missing path');
  ok(!existsSync(missing), '...and creates no file there');
  const folder = tempFolder();
  const folderRefusal = thrown(() => store.openStore(folder));
  eq(folderRefusal?.code, store.STORE_ERRORS?.missing, 'openStore refuses a path that is a folder with the missing code');
  ok(String(folderRefusal?.message).includes(folder), `...with a message that names the folder (${folderRefusal?.message})`);
  eq(thrown(() => store.openStore(''))?.code, store.STORE_ERRORS?.badInput, 'openStore refuses an empty path');

  const textFile = join(tempFolder(), 'notes.db');
  writeFileSync(textFile, 'not a database, only text that is long enough to fill a header '.repeat(4));
  eq(thrown(() => store.openStore(textFile))?.code, store.STORE_ERRORS?.notStore, 'openStore refuses a file that is no SQLite database');

  const otherDb = join(tempFolder(), 'other.db');
  const other = new DatabaseSync(otherDb);
  other.exec('CREATE TABLE t(x)');
  other.close();
  const otherRefusal = thrown(() => store.openStore(otherDb));
  eq(otherRefusal?.code, store.STORE_ERRORS?.notStore, 'openStore refuses a SQLite file with another application_id');

  const corruptPath = newStorePath();
  writeFileSync(corruptPath, Buffer.concat([readFileSync(corruptPath).subarray(0, 100), Buffer.alloc(3000, 0xab)]));
  const corrupt = thrown(() => store.openStore(corruptPath));
  eq(corrupt?.code, store.STORE_ERRORS?.openFailed, 'openStore of a store whose first page is broken fails with the open-failed code');
  ok(String(corrupt?.message).includes(corruptPath), `...with a message that names the store (${corrupt?.message})`);

  // The busy timeout is 10,000 ms on every connection, so this case waits that long.
  const lockedPath = newStorePath();
  const holder = new DatabaseSync(lockedPath);
  holder.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
  let lockedDb = null;
  const lockedOpen = thrown(() => { lockedDb = store.openStore(lockedPath); });
  lockedDb?.close();
  holder.exec('ROLLBACK');
  holder.close();
  eq(lockedOpen?.code, store.STORE_ERRORS?.busy, 'openStore of a store another connection locks past the busy timeout fails with the busy code');
}

section('every connection sets a busy timeout of 10,000 ms and synchronous=FULL, and keeps foreign keys on');
{
  const storePath = newStorePath();
  for (const readOnly of [false, true]) {
    const db = open(storePath, { readOnly });
    const mode = readOnly ? 'read-only' : 'read-write';
    eq(db.prepare('PRAGMA busy_timeout').get().timeout, 10_000, `a ${mode} connection has a busy timeout of 10,000 ms`);
    eq(db.prepare('PRAGMA synchronous').get().synchronous, 2, `...synchronous=FULL`);
    eq(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, '...and foreign keys on');
    db.close();
  }
}

section('the file carries the application_id, schema number 0, and its creation facts in store_meta');
{
  const before = Date.now();
  const storePath = newStorePath();
  const db = open(storePath, { readOnly: true });
  eq(db.prepare('PRAGMA application_id').get().application_id, store.APPLICATION_ID, 'application_id is the store module\'s');
  ok(store.APPLICATION_ID !== 0, '...and is not the default 0');
  eq(db.prepare('PRAGMA user_version').get().user_version, 0, 'user_version holds schema number 0');
  const meta = Object.fromEntries(db.prepare('SELECT key, value FROM store_meta').all().map((r) => [r.key, r.value]));
  const createdAt = Number(meta.created_at);
  ok(Number.isInteger(createdAt) && createdAt >= before && createdAt <= Date.now(), `store_meta holds the creation time in unix ms (${meta.created_at})`);
  eq(meta.tool_version, 'test-tool 1', '...the creating tool\'s version');
  eq(meta.min_writer_version, '0', '...the lowest writer number 0');
  eq(meta.released, '0', '...and a released flag that is off');
  eq(Object.keys(meta).length, 4, '...and nothing else');
  db.close();
}

section('the schema has one source: a new store holds exactly the objects and seeded rows of tools/store-schema.sql');
{
  const source = readFileSync(store.SCHEMA_PATH, 'utf8');
  const fromSource = new DatabaseSync(':memory:');
  fromSource.exec(source);
  const db = open(newStorePath(), { readOnly: true });
  const storeObjects = schemaObjects(db);
  const sourceObjects = schemaObjects(fromSource);
  const differing = storeObjects.filter((o) => !sourceObjects.includes(o)).concat(sourceObjects.filter((o) => !storeObjects.includes(o)));
  ok(differing.length === 0 && storeObjects.length === sourceObjects.length,
    `the store's tables, indexes, triggers and views equal those the source creates${differing.length ? ` (first difference: ${differing[0].split('\n')[0]})` : ''}`);
  const createStatements = source.match(/^CREATE (?:UNIQUE )?(?:TABLE|INDEX|TRIGGER|VIEW) /gm) ?? [];
  eq(storeObjects.length, createStatements.length, 'the store holds one object per CREATE statement of the source');
  ok(seededRows(db).length > 0, 'the source seeds the domain and covered_field rows');
  ok(seededRows(db).join('\n') === seededRows(fromSource).join('\n'), '...and the store holds exactly those rows');
  fromSource.close();
  db.close();
}

section('a new store holds exactly the entity, other and domain tables, each STRICT, in its key form');
{
  const db = open(newStorePath(), { readOnly: true });
  const tables = db.prepare("SELECT name, strict, wr FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  const expected = [...ENTITY_TABLES, ...OTHER_TABLES, ...Object.keys(DOMAINS)].sort();
  eq(tables.map((t) => t.name).sort().join(','), expected.join(','), 'the tables are exactly ENTITY_TABLES, OTHER_TABLES and the DOMAINS tables');
  eq(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'view' AND name NOT LIKE 'api\\_v1\\_%' ESCAPE '\\'").all().map((v) => v.name).join(','), '',
    'every view of the store is an api_v1 read view');
  eq(tables.filter((t) => t.strict !== 1).map((t) => t.name).join(','), '', 'every table is STRICT');
  eq(tables.filter((t) => t.wr === 0).map((t) => t.name).sort().join(','), [...ENTITY_TABLES, 'migration'].sort().join(','),
    'the entity tables and migration keep a rowid, and every link, domain and natural-key table is WITHOUT ROWID');
  for (const table of ENTITY_TABLES) {
    const keyName = table === 'document_body' ? 'body_id' : `${table}_id`;
    const key = db.prepare('SELECT name, type, "notnull", pk FROM pragma_table_info(?) WHERE pk > 0').all(table);
    ok(key.length === 1 && key[0].name === keyName && key[0].type === 'INTEGER' && key[0].notnull === 1,
      `${table} has the surrogate key ${keyName} INTEGER PRIMARY KEY NOT NULL`);
  }
  for (const [table, column] of [['entry', 'source_finding_id'], ['question', 'finding_id']]) {
    const info = db.prepare('SELECT type, "notnull" FROM pragma_table_info(?) WHERE name = ?').get(table, column);
    const foreignKey = db.prepare('SELECT 1 FROM pragma_foreign_key_list(?) WHERE "from" = ?').get(table, column);
    ok(info?.type === 'INTEGER' && info.notnull === 0 && !foreignKey, `${table}.${column} is a nullable INTEGER with no foreign key`);
  }
  db.close();
}

section('each closed domain is a table of its own that holds its listed values');
{
  const db = open(newStorePath(), { readOnly: true });
  for (const [domain, values] of Object.entries(DOMAINS)) {
    const held = db.prepare(`SELECT value FROM ${domain} WHERE is_retired = 0`).all().map((r) => r.value);
    eq(held.sort().join(','), [...values].sort().join(','), `${domain} holds ${values.join(', ')}`);
  }
  const domainColumns = [];
  for (const { name } of db.prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%'").all()) {
    for (const fk of db.prepare('SELECT "table", "from" FROM pragma_foreign_key_list(?)').all(name)) {
      if (fk.table in DOMAINS) domainColumns.push(`${name}.${fk.from} -> ${fk.table}`);
    }
  }
  eq(domainColumns.sort().join('; '), DOMAIN_COLUMNS.map(([t, c, d]) => `${t}.${c} -> ${d}`).sort().join('; '),
    'the columns that reference a domain table are exactly the domain columns this file tests');
  db.close();
}

section('each domain column refuses a value outside its domain');
{
  const db = open(newStorePath());
  store.withWrite(db, seed);
  for (const [table, column, domain, where] of DOMAIN_COLUMNS) {
    const message = table === 'status_event'
      ? attempt(db, copyStep(db, 'status_event', 'status_event_id = 1', { actor: 'not-a-value' }))
      : attempt(db, [`UPDATE ${table} SET ${column} = 'not-a-value'${where ? ` WHERE ${where}` : ''}`]);
    // A scope_case must name the most specific set column, by a CHECK that refuses before the foreign key does.
    const refusal = column === 'scope_case' ? /CHECK constraint failed: scope_case = CASE/ : /FOREIGN KEY constraint failed/;
    ok(refusal.test(message), `${table}.${column} refuses a value outside ${domain} (${message || 'accepted'})`);
  }
  db.close();
}

section('each natural key refuses a second row, also where a key column is null, and a key among some rows is a partial unique index');
{
  const db = open(newStorePath());
  store.withWrite(db, seed);
  // [key, table, the row copied, overrides that keep every other key apart, the text the refusal names]
  const keys = [
    ['project key', 'project', 'project_id = 1', {}, 'project.key'],
    ['plan (project, name)', 'plan', 'plan_id = 1', { working_path: null }, 'plan.project_id, plan.name'],
    ['plan working_path where set', 'plan', 'plan_id = 1', { name: 'plan-z' }, 'plan.working_path'],
    ['plan revision (plan, rev)', 'plan_revision', 'plan_revision_id = 1', {}, 'plan_revision.plan_id, plan_revision.rev'],
    ['block (plan, key)', 'block', 'block_id = 1', {}, 'block.plan_id, block.key'],
    ['entry (project, key) among rows not retired', 'entry', 'entry_id = 1', {}, 'entry.project_id, entry.key'],
    ['run key', 'run', 'run_id = 1', {}, 'run.key'],
    ['launch (run, n)', 'launch', 'launch_id = 1', {}, 'launch.run_id, launch.n'],
    ['workflow run wf_id', 'workflow_run', 'workflow_run_id = 1', {}, 'workflow_run.wf_id'],
    ['unit (launch, key)', 'unit', 'unit_id = 1', {}, 'unit.launch_id, unit.key'],
    ['round (unit, n)', 'round', 'round_id = 1', {}, 'round.unit_id, round.n'],
    ['agent call (launch, unit, round, role, part)', 'agent_call', 'agent_call_id = 1', {}, "index 'agent_call_key'"],
    ['agent call with a null unit and round', 'agent_call', 'agent_call_id = 2', {}, "index 'agent_call_key'"],
    ['agent execution (workflow run, progress index) with no agent id', 'agent_execution', 'agent_execution_id = 1', {}, 'agent_execution.workflow_run_id, agent_execution.progress_index'],
    ['agent execution (workflow run, runtime agent id)', 'agent_execution', 'agent_execution_id = 2', { progress_index: 5 }, 'agent_execution.workflow_run_id, agent_execution.runtime_agent_id'],
    ['document among current rows', 'document', 'document_id = 1', {}, "index 'document_key'"],
    ['document with a null launch, unit and round', 'document', 'document_id = 2', {}, "index 'document_key'"],
    ['document of a run', 'document', 'document_id = 3', {}, "index 'document_key'"],
    ['store_meta key', 'store_meta', "key = 'released'", {}, 'store_meta.key'],
    ['migration version', 'migration', 'version = 1', {}, 'migration.version'],
    ['import source (path, sha256)', 'import_source', 'import_source_id = 1', {}, 'import_source.path, import_source.sha256'],
    ['commit link (unit, sha, kind)', 'commit_link', 'commit_link_id = 1', {}, 'commit_link.unit_id, commit_link.sha, commit_link.kind'],
    ['launch input (launch, name)', 'launch_input', 'launch_id = 1', {}, 'launch_input.launch_id, launch_input.name'],
    ['status edit ordinal per workflow run', 'status_edit', 'status_edit_id = 1', { subject_id: 2 }, 'status_edit.workflow_run_id, status_edit.ordinal'],
    ['one status edit per launch, subject and field', 'status_edit', 'status_edit_id = 1', { ordinal: 2 }, 'status_edit.launch_id, status_edit.subject_table, status_edit.subject_id, status_edit.field'],
    ['document body sha256', 'document_body', 'body_id = 1', {}, 'document_body.sha256'],
    ['dismissal content key in its run', 'dismissal', 'dismissal_id = 1', {}, 'dismissal.run_id, dismissal.content_key'],
    ['decision content key in its run', 'decision', 'decision_id = 1', {}, 'decision.run_id, decision.content_key'],
    ['amendment content key in its run', 'amendment', 'amendment_id = 1', {}, 'amendment.run_id, amendment.content_key'],
    ['question content key in its run', 'question', 'question_id = 1', {}, 'question.run_id, question.content_key'],
    ['survey question (version, n)', 'survey_question', 'survey_question_id = 1', {}, 'survey_question.survey_version, survey_question.n'],
    ['survey answer (question, execution)', 'survey_answer', 'survey_answer_id = 1', {}, 'survey_answer.survey_question_id, survey_answer.agent_execution_id'],
    ['fold hold (workflow run, plan path) among open holds', 'fold_hold', 'fold_hold_id = 1', {}, 'fold_hold.workflow_run_id, fold_hold.plan_path'],
  ];
  for (const [name, table, where, overrides, names] of keys) {
    const message = attempt(db, copyStep(db, table, where, overrides));
    ok(message === `UNIQUE constraint failed: ${names}`, `${name} refuses a second row (${message || 'accepted'})`);
  }
  eq(attempt(db, copyStep(db, 'plan', 'plan_id = 2', { name: 'plan-y' })), '', 'two plans with no working_path are allowed');
  eq(attempt(db, ['UPDATE entry SET retired_at_launch_id = 1 WHERE entry_id = 1'], copyStep(db, 'entry', 'entry_id = 1', { retired_at_launch_id: null })), '',
    'an entry key held only by a retired entry is free');
  eq(attempt(db, ['UPDATE entry SET gone_at = 1 WHERE entry_id = 1'], copyStep(db, 'entry', 'entry_id = 1', { gone_at: null })),
    'UNIQUE constraint failed: entry.project_id, entry.key', 'a gone entry keeps its key, so a second row of that key in the project is refused');
  eq(attempt(db, ['UPDATE document SET is_current = 0 WHERE document_id = 1'], copyStep(db, 'document', 'document_id = 1', { is_current: 1 })), '',
    'a document key held only by a replaced document is free');
  eq(attempt(db, copyStep(db, 'workflow_run', 'workflow_run_id = 1', { wf_id: 'wf_second' }), copyStep(db, 'workflow_run', 'workflow_run_id = 1', { wf_id: 'wf_third' })), '',
    'two workflow runs on one launch are accepted, and a third too');
  eq(attempt(db, copyStep(db, 'agent_execution', 'agent_execution_id = 2', { runtime_agent_id: 'agent-b' })), '',
    'two executions of one workflow run with different agent ids may share a progress index, which an execution with no agent id holds too');
  eq(attempt(db, copyStep(db, 'agent_execution', 'agent_execution_id = 1', { progress_index: 1 })), '',
    'two executions of one workflow run with no agent id and different progress indexes are accepted');
  eq(attempt(db, copyStep(db, 'document', 'document_id = 3', { run_id: 2 })), '', 'a document key held by a document of another run is free');
  eq(attempt(db, ['UPDATE fold_hold SET cleared_at = 1 WHERE fold_hold_id = 1'], copyStep(db, 'fold_hold', 'fold_hold_id = 1', { cleared_at: null })), '',
    'a fold hold key held only by a cleared hold is free');
  db.close();
}

section('each pair of columns that the schema ties together is kept in agreement on insert and on update');
{
  const db = open(newStorePath());
  store.withWrite(db, seed);
  const FK = /FOREIGN KEY constraint failed/;
  const CHECK = /CHECK constraint failed/;
  const refused = (pattern, message, what) => ok(pattern.test(message), `${what} (${message || 'accepted'})`);
  const executionPair = /agent_execution: the call and the workflow run belong to different launches/;
  refused(executionPair, attempt(db, copyStep(db, 'agent_execution', 'agent_execution_id = 1', { agent_call_id: 3, progress_index: 9 })), 'agent_execution: an insert whose call and workflow run belong to different launches is refused');
  refused(executionPair, attempt(db, ['UPDATE agent_execution SET agent_call_id = 3']), '...an update of the call too');
  refused(executionPair, attempt(db, ['UPDATE agent_execution SET workflow_run_id = 2']), '...and an update of the workflow run too');

  refused(FK, attempt(db, ["INSERT INTO unit_entry(unit_id, entry_id, via, entry_revision_id) VALUES (1, 1, 'pulled', 2)"]), 'unit_entry: an insert whose revision belongs to another entry is refused');
  refused(FK, attempt(db, ['UPDATE unit_entry SET entry_revision_id = 2']), '...and so is such an update');

  const revisionEntryPair = /revision_entry: the entry or the block is not in the plan of the revision/;
  refused(revisionEntryPair, attempt(db, ['INSERT INTO revision_entry VALUES (1, 2, 1, 2)']), 'revision_entry: an insert whose entry is in another plan is refused');
  refused(revisionEntryPair, attempt(db, ['DELETE FROM revision_entry'], ['INSERT INTO revision_entry VALUES (1, 3, 3, 2)']), '...and one whose block is in another plan');
  refused(revisionEntryPair, attempt(db, ['UPDATE revision_entry SET entry_revision_id = 2']), '...an update of the entry revision too');
  refused(revisionEntryPair, attempt(db, ['UPDATE revision_entry SET block_id = 3']), '...and an update of the block too');
  eq(attempt(db, ['DELETE FROM revision_entry'], ['INSERT INTO revision_entry VALUES (1, 3, 2, 1)']), '', '...while an entry and a block of the revision\'s plan are accepted');
  const moved = ['UPDATE entry SET plan_id = 2, block_id = 3 WHERE entry_id = 1'];
  eq(attempt(db, moved, ['UPDATE revision_entry SET block_id = block_id']), '', 'revision_entry: an update that keeps the row of an entry that moved to another plan is accepted');
  refused(revisionEntryPair, attempt(db, moved, ['UPDATE revision_entry SET entry_revision_id = 3']), '...while an update of its entry revision checks the entry half');
  refused(revisionEntryPair, attempt(db, moved, ['UPDATE revision_entry SET block_id = 3']), '...and an update of its block checks the block half');
  refused(revisionEntryPair, attempt(db, moved, copyStep(db, 'plan_revision', 'plan_revision_id = 1', { rev: 2 }),
    ['UPDATE revision_entry SET plan_revision_id = (SELECT max(plan_revision_id) FROM plan_revision)']),
    '...and an update of its plan revision, to another revision of its first plan, checks the entry half');

  const onceRule = /revision_entry: the revision already holds another revision of this entry/;
  const secondEntry = [
    copyStep(db, 'entry', 'entry_id = 1', { key: 'E9', block_id: 2 }),
    ['INSERT INTO entry_revision(entry_id, n, title, what_body_id, actor, created_at) SELECT (SELECT max(entry_id) FROM entry), n, title, what_body_id, actor, created_at FROM entry_revision WHERE entry_revision_id = 1'],
    ['INSERT INTO revision_entry VALUES (1, (SELECT max(entry_revision_id) FROM entry_revision), 2, 1)'],
  ];
  refused(onceRule, attempt(db, ['INSERT INTO revision_entry VALUES (1, 3, 2, 1)']), 'revision_entry: an insert of a second revision of an entry the revision holds is refused');
  refused(onceRule, attempt(db, ...secondEntry, ['UPDATE revision_entry SET entry_revision_id = 3 WHERE block_id = 2']), '...and so is an update to one');
  eq(attempt(db, ...secondEntry), '', '...while a revision of another entry is accepted');
  eq(attempt(db, ['UPDATE revision_entry SET entry_revision_id = 3']), '', '...and so is an update of a row to another revision of its own entry');

  const blockRevisionPair = /block_revision: the block and the revision belong to different plans/;
  refused(blockRevisionPair, attempt(db, ["INSERT INTO block_revision(block_id, plan_revision_id, position, title, mode, gate, body_id) VALUES (3, 1, 2, 'C', 'fix', 'green', 1)"]), 'block_revision: an insert whose block and revision belong to different plans is refused');
  refused(blockRevisionPair, attempt(db, ['UPDATE block_revision SET block_id = 3']), '...and so is such an update');

  refused(FK, attempt(db, copyStep(db, 'entry', 'entry_id = 1', { key: 'E9', block_id: 3 })), 'entry: an insert whose block belongs to another plan is refused');
  refused(FK, attempt(db, copyStep(db, 'entry', 'entry_id = 1', { key: 'E9', project_id: 2 })), '...and one whose plan belongs to another project');
  refused(FK, attempt(db, ['UPDATE entry SET block_id = 3 WHERE entry_id = 1']), '...an update of the block alone too');
  refused(FK, attempt(db, ['UPDATE entry SET project_id = 2 WHERE entry_id = 1']), '...and an update of the project alone too');
  eq(attempt(db, ['UPDATE entry SET plan_id = 2, block_id = 3 WHERE entry_id = 1']), '', '...while a move of plan and block together is accepted');

  for (const table of ['dismissal', 'decision', 'amendment', 'question']) {
    const pair = new RegExp(`${table}: the unit belongs to another run, or the block is no member of the unit`);
    const where = `${table}_id = 1`;
    refused(pair, attempt(db, copyStep(db, table, where, { unit_id: 2, round_id: 2, block_id: 3, content_key: 'x' })), `${table}: an insert whose unit belongs to another run is refused`);
    refused(pair, attempt(db, copyStep(db, table, where, { block_id: 2, content_key: 'x' })), '...and one whose block is no member of the unit');
    refused(FK, attempt(db, copyStep(db, table, where, { round_id: 2, content_key: 'x' })), '...and one whose round belongs to another unit');
    refused(CHECK, attempt(db, copyStep(db, table, where, { unit_id: null, content_key: 'x' })), '...and one with a round and no unit');
    refused(pair, attempt(db, [`UPDATE ${table} SET run_id = 2 WHERE ${where}`]), '...an update of the run alone too');
    refused(pair, attempt(db, [`UPDATE ${table} SET unit_id = 2, round_id = 2, block_id = 3 WHERE ${where}`]), '...an update to a unit of another run too');
    refused(pair, attempt(db, [`UPDATE ${table} SET block_id = 2 WHERE ${where}`]), '...an update to a block outside the unit too');
    refused(FK, attempt(db, [`UPDATE ${table} SET round_id = 2 WHERE ${where}`]), '...and an update to a round of another unit too');
    eq(attempt(db, copyStep(db, table, where, { content_key: 'x' })), '', '...while a row whose unit, round and block agree with its run is accepted');
  }

  const writerPair = /plan: the writer block is no member of the writer unit/;
  refused(writerPair, attempt(db, ["UPDATE plan SET writer_unit_id = 1, writer_block_id = 3, writer_case = 'linked' WHERE plan_id = 2"]), 'plan: an update whose writer block is no member of the writer unit is refused');
  refused(writerPair, attempt(db, copyStep(db, 'plan', 'plan_id = 2', { name: 'plan-w', writer_unit_id: 1, writer_block_id: 3, writer_case: 'linked' })), '...and so is such an insert');
  eq(attempt(db, ["UPDATE plan SET writer_unit_id = 1, writer_block_id = 1, writer_case = 'linked' WHERE plan_id = 2"]), '', '...while a member block is accepted');
  eq(attempt(db, ["UPDATE plan SET writer_block_id = 3, writer_case = 'linked' WHERE plan_id = 2"]), '', '...and a block with no unit is not checked');

  refused(FK, attempt(db, copyStep(db, 'agent_call', 'agent_call_id = 1', { role: 'r', unit_id: 2, round_id: 2 })), 'agent_call: an insert whose unit belongs to another launch is refused');
  refused(FK, attempt(db, copyStep(db, 'agent_call', 'agent_call_id = 1', { role: 'r', round_id: 2 })), '...and one whose round belongs to another unit');
  refused(CHECK, attempt(db, copyStep(db, 'agent_call', 'agent_call_id = 1', { role: 'r', unit_id: null })), '...and one with a round and no unit');
  refused(FK, attempt(db, ['UPDATE agent_call SET unit_id = 2, round_id = 2 WHERE agent_call_id = 1']), '...and an update to a unit of another launch');

  const documentPair = /document: the launch belongs to another project/;
  refused(FK, attempt(db, copyStep(db, 'document', 'document_id = 1', { seq: 2, unit_id: 2, round_id: 2 })), 'document: an insert whose unit belongs to another launch is refused');
  refused(FK, attempt(db, copyStep(db, 'document', 'document_id = 1', { seq: 2, round_id: 2 })), '...and one whose round belongs to another unit');
  refused(CHECK, attempt(db, copyStep(db, 'document', 'document_id = 1', { seq: 2, launch_id: null })), '...and one with a unit and no launch');
  refused(CHECK, attempt(db, copyStep(db, 'document', 'document_id = 1', { seq: 2, unit_id: null })), '...and one with a round and no unit');
  refused(documentPair, attempt(db, copyStep(db, 'document', 'document_id = 1', { seq: 2, project_id: 2 })), '...and one whose launch belongs to another project');
  refused(documentPair, attempt(db, ['UPDATE document SET project_id = 2 WHERE document_id = 1']), '...an update of the project too');
  refused(documentPair, attempt(db, ["UPDATE document SET launch_id = 3, scope_case = 'launch' WHERE document_id = 2"]), '...and an update to a launch of another project too');
  eq(attempt(db, ["UPDATE document SET launch_id = 1, scope_case = 'launch' WHERE document_id = 2"]), '', '...while a launch of its own project is accepted');
  refused(/CHECK constraint failed: run_id IS NULL OR launch_id IS NULL/, attempt(db, copyStep(db, 'document', 'document_id = 1', { seq: 2, run_id: 1 })), '...and a document with a run and a launch is refused');
  eq(attempt(db, copyStep(db, 'document', 'document_id = 3', { seq: 2 })), '', '...while a document with a run and no launch is accepted');
  const documentRunPair = /document: the run belongs to another project/;
  refused(documentRunPair, attempt(db, copyStep(db, 'document', 'document_id = 3', { seq: 2, run_id: 3 })), 'document: an insert whose run belongs to another project is refused');
  refused(documentRunPair, attempt(db, ['UPDATE document SET run_id = 3 WHERE document_id = 3']), '...an update to a run of another project too');
  refused(documentRunPair, attempt(db, ['UPDATE document SET project_id = 2 WHERE document_id = 3']), '...and an update of the project too');
  eq(attempt(db, ['UPDATE document SET run_id = 2 WHERE document_id = 3']), '', '...while a run of its own project is accepted');

  refused(FK, attempt(db, copyStep(db, 'status_edit', 'status_edit_id = 1', { workflow_run_id: 2, ordinal: 2, subject_id: 2 })), 'status_edit: an insert whose workflow run belongs to another launch is refused');
  refused(FK, attempt(db, ['UPDATE status_edit SET workflow_run_id = 2']), '...and so is such an update');

  refused(FK, attempt(db, ['UPDATE launch_plan SET read_revision_id = 2']), 'launch_plan: a read revision of another plan is refused');
  refused(FK, attempt(db, ['UPDATE launch_plan SET written_revision_id = 2']), '...and so is a written revision of another plan');
  const launchPlanPair = /launch_plan: the launch and the plan belong to different projects/;
  refused(launchPlanPair, attempt(db, ['INSERT INTO launch_plan(launch_id, plan_id, read_revision_id) VALUES (3, 1, 1)']), '...and an insert whose launch and plan belong to different projects');
  refused(launchPlanPair, attempt(db, ['UPDATE launch_plan SET launch_id = 3']), '...an update of the launch too');
  refused(launchPlanPair, attempt(db, ['UPDATE launch_plan SET plan_id = 3']), '...and an update of the plan too');
  eq(attempt(db, ['INSERT INTO launch_plan(launch_id, plan_id, read_revision_id) VALUES (2, 2, 2)']), '', '...while a launch and a plan of one project are accepted');

  const unitBlockPair = /unit_block: the unit and the block belong to different projects/;
  const otherProjectUnit = ["INSERT INTO unit(unit_id, launch_id, key, kind, created_at) VALUES (3, 3, 'blk-d', 'block', 0)"];
  refused(unitBlockPair, attempt(db, ['INSERT INTO unit_block VALUES (1, 4)']), 'unit_block: an insert whose unit and block belong to different projects is refused');
  refused(unitBlockPair, attempt(db, ['UPDATE unit_block SET block_id = 4 WHERE unit_id = 1']), '...an update of the block too');
  refused(unitBlockPair, attempt(db, otherProjectUnit, ['UPDATE unit_block SET unit_id = 3 WHERE unit_id = 1']), '...and an update of the unit too');
  eq(attempt(db, otherProjectUnit, ['INSERT INTO unit_block VALUES (3, 4)']), '', '...while a unit and a block of one project are accepted');

  // [table, an insert that names a missing row, an update that names one]. A pair trigger leaves both to the foreign key.
  const missingRow = [
    ['block_revision', ["INSERT INTO block_revision(block_id, plan_revision_id, position, title, mode, gate, body_id) VALUES (99, 1, 2, 'X', 'fix', 'green', 1)"], ['UPDATE block_revision SET plan_revision_id = 99']],
    ['revision_entry', ['INSERT INTO revision_entry VALUES (1, 99, 1, 2)'], ['UPDATE revision_entry SET block_id = 99']],
    ['agent_execution', copyStep(db, 'agent_execution', 'agent_execution_id = 1', { agent_call_id: 99, progress_index: 9 }), ['UPDATE agent_execution SET workflow_run_id = 99']],
    ['document', copyStep(db, 'document', 'document_id = 1', { seq: 2, launch_id: 99, unit_id: null, round_id: null, scope_case: 'launch' }),
      ["UPDATE document SET launch_id = 99, scope_case = 'launch' WHERE document_id = 2"]],
    ['document run', copyStep(db, 'document', 'document_id = 3', { seq: 2, run_id: 99 }), ['UPDATE document SET run_id = 99 WHERE document_id = 3']],
    ['plan', copyStep(db, 'plan', 'plan_id = 2', { name: 'plan-w', writer_unit_id: 99, writer_block_id: 1, writer_case: 'linked' }), ["UPDATE plan SET writer_unit_id = 1, writer_block_id = 99, writer_case = 'linked' WHERE plan_id = 2"]],
    ['launch_plan', ['INSERT INTO launch_plan(launch_id, plan_id, read_revision_id) VALUES (99, 1, 1)'], ['UPDATE launch_plan SET launch_id = 99']],
    ['unit_block', ['INSERT INTO unit_block VALUES (99, 1)'], ['UPDATE unit_block SET block_id = 99 WHERE unit_id = 1']],
    ...['dismissal', 'decision', 'amendment', 'question'].map((table) => [table,
      copyStep(db, table, `${table}_id = ${table === 'amendment' ? 2 : 1}`, { unit_id: 99, round_id: null, content_key: 'x' }),
      [`UPDATE ${table} SET block_id = 99 WHERE ${table}_id = 1`]]),
  ];
  for (const [table, insertStep, updateStep] of missingRow) {
    refused(FK, attempt(db, insertStep), `${table}: an insert that names a missing row fails on its foreign key, not on a pair rule`);
    refused(FK, attempt(db, updateStep), '...and so does an update that names one');
  }
  db.close();
}

section('each link case agrees with its link, and a status change names a covered field');
{
  const db = open(newStorePath());
  store.withWrite(db, seed);
  const CHECK = /CHECK constraint failed/;
  const cases = [
    ['plan', 'writer_case', 'writer_unit_id', 1, 'plan_id = 2'],
    ['entry', 'writer_case', 'writer_unit_id', 1, 'entry_id = 1'],
    ['entry', 'held_case', 'held_for_block_id', 2, 'entry_id = 1'],
    ['entry', 'closed_by_case', 'closed_by_round_id', 1, 'entry_id = 1'],
    ['entry_origin', 'origin_case', 'block_id', 1, 'entry_origin_id = 1'],
    ['amendment', 'round_case', 'round_id', 1, 'amendment_id = 2'],
  ];
  for (const [table, caseColumn, link, linkValue, where] of cases) {
    ok(CHECK.test(attempt(db, [`UPDATE ${table} SET ${caseColumn} = 'linked' WHERE ${where}`])), `${table}.${caseColumn} 'linked' is refused while ${link} is empty`);
    ok(CHECK.test(attempt(db, [`UPDATE ${table} SET ${link} = ? WHERE ${where}`, linkValue])), `...'none' is refused while ${link} is set`);
    ok(CHECK.test(attempt(db, [`UPDATE ${table} SET ${link} = ?, ${caseColumn} = 'unresolved' WHERE ${where}`, linkValue])), `...'unresolved' is refused while ${link} is set`);
    eq(attempt(db, [`UPDATE ${table} SET ${link} = ?, ${caseColumn} = 'linked' WHERE ${where}`, linkValue]), '', `...and 'linked' with ${link} set is accepted`);
  }
  ok(/FOREIGN KEY/.test(attempt(db, copyStep(db, 'status_edit', 'status_edit_id = 1', { ordinal: 2, field: 'title' }))), 'a status edit of a field that covered_field lacks is refused');
  ok(/FOREIGN KEY/.test(attempt(db, copyStep(db, 'status_event', 'status_event_id = 1', { field: 'title' }))), '...and so is a status event of one');
  db.close();
}

section('a launch holds a secret and a reserve time only when reserved, and an execution and a workflow run hold the facts of a runtime record');
{
  const db = open(newStorePath());
  store.withWrite(db, seed);
  const CHECK = /CHECK constraint failed/;
  const refused = (pattern, message, what) => ok(pattern.test(message), `${what} (${message || 'accepted'})`);
  const secretRule = /CHECK constraint failed: \(reserve_case = 'reserved'\) = \(key_secret IS NOT NULL\)/;
  const timeRule = /CHECK constraint failed: \(reserve_case = 'reserved'\) = \(reserved_at IS NOT NULL\)/;
  const launchCopy = (overrides) => copyStep(db, 'launch', 'launch_id = 1', { n: 2, ...overrides });
  refused(secretRule, attempt(db, launchCopy({ reserve_case: 'imported', reserved_at: null })), 'launch: a launch of case imported with a secret is refused');
  refused(timeRule, attempt(db, launchCopy({ reserve_case: 'unreserved', key_secret: null })), '...and one of case unreserved with a reserve time');
  refused(secretRule, attempt(db, launchCopy({ key_secret: null })), '...and a reserved one with no secret');
  refused(timeRule, attempt(db, launchCopy({ reserved_at: null })), '...and a reserved one with no reserve time');
  eq(attempt(db, launchCopy({ reserve_case: 'imported', key_secret: null, reserved_at: null, engine: null, target_repo: null })), '',
    '...while an imported launch with no secret, reserve time, engine or repo is accepted');
  eq(attempt(db, launchCopy({ reserve_case: 'unreserved', key_secret: null, reserved_at: null })), '', '...and so is an unreserved one');

  refused(/NOT NULL constraint failed: workflow_run.was_resumed/, attempt(db, copyStep(db, 'workflow_run', 'workflow_run_id = 1', { wf_id: 'wf_x', was_resumed: null })), 'workflow_run: a run with no was_resumed is refused');
  refused(CHECK, attempt(db, ['UPDATE workflow_run SET was_resumed = 2 WHERE workflow_run_id = 1']), '...and so is a was_resumed other than 0 or 1');
  refused(/NOT NULL constraint failed: workflow_run.launch_id/, attempt(db, copyStep(db, 'workflow_run', 'workflow_run_id = 1', { wf_id: 'wf_x', launch_id: null })), '...and a run with no launch');
  eq(attempt(db, ["UPDATE workflow_run SET was_resumed = 1, engine = 'develop', target_repo = 'E:/repo', record_sha256 = 'cc', ingest_fault = 'f' WHERE workflow_run_id = 1"]), '',
    '...while a resumed run with its engine, repo, record hash and ingest fault is accepted');

  refused(/CHECK constraint failed: runtime_agent_id IS NOT NULL OR progress_index IS NOT NULL/, attempt(db, copyStep(db, 'agent_execution', 'agent_execution_id = 1', { progress_index: null })),
    'agent_execution: an execution with neither an agent id nor a progress index is refused');
  eq(attempt(db, copyStep(db, 'agent_execution', 'agent_execution_id = 2', { runtime_agent_id: 'agent-c', progress_index: null })), '', '...while one with an agent id and no progress index is accepted');

  const spendColumns = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_5m_tokens', 'cache_write_1h_tokens',
    'thinking_tokens', 'web_search_requests', 'web_fetch_requests', 'partial_messages'];
  const noSpendRule = /CHECK constraint failed: usage_source <> 'none'/;
  for (const column of spendColumns) {
    refused(noSpendRule, attempt(db, [`UPDATE agent_execution SET ${column} = 1 WHERE agent_execution_id = 1`]), `agent_execution: ${column} is refused while usage_source is none`);
    eq(attempt(db, [`UPDATE agent_execution SET ${column} = 1 WHERE agent_execution_id = 2`]), '', `...and ${column} is accepted while usage_source is transcript`);
  }
  refused(noSpendRule, attempt(db, ["UPDATE agent_execution SET usage_source = 'none' WHERE agent_execution_id = 2"]), '...and an execution with spend cannot become one with none');
  refused(/NOT NULL constraint failed: agent_execution.usage_source/, attempt(db, copyStep(db, 'agent_execution', 'agent_execution_id = 1', { progress_index: 7, usage_source: null })), '...and an execution with no usage_source is refused');
  eq(attempt(db, ["UPDATE agent_execution SET turns = 3, speed = 'fast', service_tier = 'standard' WHERE agent_execution_id = 1"]), '',
    '...while turns, speed and service tier stay open to one with none');

  refused(/NOT NULL constraint failed: import_source.body_id/, attempt(db, copyStep(db, 'import_source', 'import_source_id = 1', { sha256: 'cc', body_id: null })), 'import_source: a source with no body is refused');
  refused(/FOREIGN KEY constraint failed/, attempt(db, copyStep(db, 'import_source', 'import_source_id = 1', { sha256: 'cc', body_id: 99 })), '...and one whose body is missing');
  eq(attempt(db, copyStep(db, 'import_source', 'import_source_id = 1', { sha256: 'cc' })), '', '...while one with its body is accepted');
  eq(attempt(db, [`UPDATE entry SET keys_json = '{"category":"bug"}' WHERE entry_id = 1`]), '', 'entry: keys_json is accepted');
  const noParts = { clause_body_id: null, defect_path: null, defect_line: null, defect_why_body_id: null, built_body_id: null, content_key: 'k3' };
  eq(attempt(db, copyStep(db, 'amendment', 'amendment_id = 2', noParts)), '', 'amendment: a row with its section text and no clause, defect or built text is accepted');
  refused(/NOT NULL constraint failed: amendment.body_id/, attempt(db, copyStep(db, 'amendment', 'amendment_id = 2', { ...noParts, body_id: null })), '...and one with no body_id is refused');
  db.close();
}

section('a question holds an answer only when answered, a call and a document take the scope of their most specific set column, and a body holds a hash only when not redacted');
{
  const db = open(newStorePath());
  store.withWrite(db, seed);
  const refused = (pattern, message, what) => ok(pattern.test(message), `${what} (${message || 'accepted'})`);
  const bodyId = db.prepare('SELECT min(body_id) AS id FROM document_body').get().id;

  const answerRule = /CHECK constraint failed: \(state = 'answered'\) = \(answer_body_id IS NOT NULL\)/;
  const question = (overrides) => attempt(db, copyStep(db, 'question', 'question_id = 1', { content_key: 'k9', ...overrides }));
  refused(answerRule, question({ state: 'answered' }), 'question: an answered question with no answer_body_id is refused');
  refused(answerRule, question({ answer_body_id: bodyId }), '...and an open one with an answer_body_id');
  refused(answerRule, question({ state: 'moot', answer_body_id: bodyId }), '...and a moot one with an answer_body_id');
  eq(question({ state: 'answered', answer_body_id: bodyId }), '', '...while an answered one with an answer_body_id is accepted');
  eq(question({}), '', '...and an open one with none');
  eq(question({ state: 'moot' }), '', '...and a moot one with none');

  const scopeRule = /CHECK constraint failed: scope_case = CASE/;
  const call = (overrides) => attempt(db, copyStep(db, 'agent_call', 'agent_call_id = 1', { role: 'r', ...overrides }));
  refused(scopeRule, call({ scope_case: 'unit' }), 'agent_call: a call with a round and scope unit is refused');
  refused(scopeRule, call({ round_id: null }), '...and one with a unit, no round and scope round');
  refused(scopeRule, call({ round_id: null, scope_case: 'launch' }), '...and one with a unit, no round and scope launch');
  refused(scopeRule, call({ unit_id: null, round_id: null }), '...and one with no unit and scope round');
  refused(scopeRule, call({ unit_id: null, round_id: null, scope_case: 'run' }), '...and one with no unit and scope run');
  refused(scopeRule, call({ unit_id: null, round_id: null, scope_case: 'project' }), '...and one with no unit and scope project');
  eq(call({}), '', '...while one with a round and scope round is accepted');
  eq(call({ round_id: null, scope_case: 'unit' }), '', '...and one with a unit, no round and scope unit');
  eq(call({ unit_id: null, round_id: null, scope_case: 'launch' }), '', '...and one with no unit and scope launch');

  const doc = (where, overrides) => attempt(db, copyStep(db, 'document', where, { seq: 2, ...overrides }));
  refused(scopeRule, doc('document_id = 1', { scope_case: 'unit' }), 'document: a document with a round and scope unit is refused');
  refused(scopeRule, doc('document_id = 1', { round_id: null }), '...and one with a unit, no round and scope round');
  refused(scopeRule, doc('document_id = 1', { round_id: null, unit_id: null, scope_case: 'unit' }), '...and one with a launch, no unit and scope unit');
  refused(scopeRule, doc('document_id = 3', { scope_case: 'project' }), '...and one with a run and scope project');
  refused(scopeRule, doc('document_id = 2', { scope_case: 'run' }), '...and one with no run or launch and scope run');
  eq(doc('document_id = 1', {}), '', '...while one with a round and scope round is accepted');
  eq(doc('document_id = 1', { round_id: null, scope_case: 'unit' }), '', '...and one with a unit, no round and scope unit');
  eq(doc('document_id = 1', { round_id: null, unit_id: null, scope_case: 'launch' }), '', '...and one with a launch, no unit and scope launch');
  eq(doc('document_id = 3', {}), '', '...and one with a run and scope run');
  eq(doc('document_id = 2', {}), '', '...and one with no run or launch and scope project');

  const hashRule = /CHECK constraint failed: \(redacted_at IS NULL\) = \(sha256 IS NOT NULL\)/;
  const body = (overrides) => attempt(db, copyStep(db, 'document_body', `body_id = ${bodyId}`, { sha256: 'cc', ...overrides }));
  refused(hashRule, body({ redacted_at: T }), 'document_body: a body with a sha256 and a redacted_at is refused');
  refused(hashRule, body({ sha256: null }), '...and one with neither');
  eq(body({}), '', '...while one with a sha256 and no redacted_at is accepted');
  eq(body({ sha256: null, redacted_at: T }), '', '...and a redacted one with no sha256');
  db.close();
}

section('a link that is identity refuses an UPDATE to another value, and accepts one that keeps it');
{
  const db = open(newStorePath());
  store.withWrite(db, seed);
  // [table, column, the row, another value of the column that names an existing row]
  const links = [
    ['launch', 'run_id', 'launch_id = 1', 2], ['unit', 'launch_id', 'unit_id = 1', 2], ['round', 'unit_id', 'round_id = 1', 2],
    ['workflow_run', 'launch_id', 'workflow_run_id = 1', 2], ['agent_call', 'launch_id', 'agent_call_id = 2', 2],
    ['block', 'plan_id', 'block_id = 2', 2], ['plan_revision', 'plan_id', 'plan_revision_id = 1', 3],
    ['entry_revision', 'entry_id', 'entry_revision_id = 3', 2],
    ['plan', 'project_id', 'plan_id = 3', 1], ['run', 'project_id', 'run_id = 3', 1],
  ];
  for (const [table, column, where, other] of links) {
    const message = attempt(db, [`UPDATE ${table} SET ${column} = ? WHERE ${where}`, other]);
    eq(message, `${table}.${column} is identity and cannot change`, `${table}.${column}: an UPDATE to another value is refused with a message that names the table and the column`);
    eq(attempt(db, [`UPDATE ${table} SET ${column} = ${column}`]), '', `...while an UPDATE of ${table}.${column} that keeps the value of every row is accepted`);
  }
  eq(attempt(db, ['UPDATE unit SET launch_id = 1, key = key, kind = kind WHERE unit_id = 1']), '', 'an UPDATE of unit.launch_id to the same launch, in a write of the row, is accepted');
  db.close();
}

section('status_event refuses UPDATE and DELETE');
{
  const db = open(newStorePath());
  store.withWrite(db, seed);
  const appendOnly = /status_event: rows are append-only/;
  ok(appendOnly.test(attempt(db, ["UPDATE status_event SET new_value = 'stale'"])), 'an UPDATE of a status_event row is refused');
  ok(appendOnly.test(attempt(db, ['DELETE FROM status_event'])), 'a DELETE of a status_event row is refused');
  eq(attempt(db, copyStep(db, 'status_event', 'status_event_id = 1', { new_value: 'stale' })), '', 'a new status_event row is accepted');
  db.close();
}

section('withWrite runs the work in one BEGIN IMMEDIATE transaction that reads both schema numbers, and commits or rolls back');
{
  const db = open(newStorePath());
  const result = store.withWrite(db, (d) => store.storeBody(d, 'committed').body_id);
  ok(Number.isInteger(result), 'withWrite returns what the work returns');
  eq(db.isTransaction, false, '...and leaves no transaction open');
  eq(db.prepare("SELECT count(*) AS n FROM document_body WHERE text = 'committed'").get().n, 1, '...after the work is committed');

  const boom = thrown(() => store.withWrite(db, (d) => { store.storeBody(d, 'rolled back'); throw new Error('boom'); }));
  eq(boom?.message, 'boom', 'an error in the work reaches the caller');
  eq(db.prepare("SELECT count(*) AS n FROM document_body WHERE text = 'rolled back'").get().n, 0, '...and the work is rolled back');
  eq(db.isTransaction, false, '...with no transaction left open');

  let asyncTailRan = false;
  const asyncWork = thrown(() => store.withWrite(db, async (d) => { store.storeBody(d, 'async'); await null; asyncTailRan = true; }));
  const generatorWork = thrown(() => store.withWrite(db, function* (d) { store.storeBody(d, 'generator'); }));
  const thenableWork = thrown(() => store.withWrite(db, (d) => { store.storeBody(d, 'thenable'); return Promise.reject(new Error('late')); }));
  await new Promise((resolve) => setImmediate(resolve));
  eq(asyncWork?.code, store.STORE_ERRORS?.badInput, 'an async work function is refused');
  eq(asyncTailRan, false, '...before its body runs, so nothing after its first await runs outside the transaction');
  eq(db.prepare("SELECT count(*) AS n FROM document_body WHERE text = 'async'").get().n, 0, '...and none of its writes persist');
  eq(generatorWork?.code, store.STORE_ERRORS?.badInput, 'a generator work function is refused');
  eq(thenableWork?.code, store.STORE_ERRORS?.badInput, 'a plain work function that returns a promise is refused');
  eq(db.prepare("SELECT count(*) AS n FROM document_body WHERE text = 'thenable'").get().n, 0, '...and its writes are rolled back, with its rejection handled');

  let ranNewer = false;
  const newer = thrown(() => store.withWrite(db, () => { ranNewer = true; }, { schemaVersion: 1 }));
  eq(newer?.code, store.STORE_ERRORS?.needsMigrate, 'a caller whose schema number is above the store\'s is refused');
  ok(String(newer?.message).includes('store-admin migrate'), `...with a message that names store-admin migrate (${newer?.message})`);
  eq(ranNewer, false, '...before its work runs');
  const noFunction = thrown(() => store.withWrite(db, 'x'));
  eq(noFunction?.code, store.STORE_ERRORS?.badInput, 'a work that is no function is refused');
  ok(String(noFunction?.message).includes('needs a function to run'), `...with a message that asks for a function (${noFunction?.message})`);
  const textVersion = thrown(() => store.withWrite(db, () => null, { schemaVersion: '1' }));
  eq(textVersion?.code, store.STORE_ERRORS?.badInput, 'a schemaVersion that is no integer is refused');

  let nested = null;
  const committedOuter = thrown(() => store.withWrite(db, (d) => {
    store.storeBody(d, 'outer before');
    nested = thrown(() => store.withWrite(d, (inner) => store.storeBody(inner, 'inner')));
    store.storeBody(d, 'outer after');
  }));
  eq(nested?.code, store.STORE_ERRORS?.badInput, 'a withWrite inside an open transaction is refused');
  eq(committedOuter?.message ?? '', '', '...and the outer work that catches the refusal goes on');
  eq(db.prepare("SELECT count(*) AS n FROM document_body WHERE text IN ('outer before', 'outer after', 'inner')").get().n, 2, '...and commits whole, without the nested work');
  const rolledOuter = thrown(() => store.withWrite(db, (d) => {
    store.storeBody(d, 'outer rolled back');
    thrown(() => store.withWrite(d, () => null));
    d.exec("INSERT INTO known_value(domain, value) VALUES ('nested', 'after')");
    throw new Error('outer');
  }));
  eq(rolledOuter?.message, 'outer', 'an outer work that fails after a nested refusal reaches the caller');
  eq(db.prepare("SELECT (SELECT count(*) FROM document_body WHERE text = 'outer rolled back') + (SELECT count(*) FROM known_value WHERE domain = 'nested') AS n").get().n, 0, '...and rolls back whole');

  db.exec("UPDATE store_meta SET value = '3' WHERE key = 'min_writer_version'; PRAGMA user_version = 3;");
  let ranOlder = false;
  const older = thrown(() => store.withWrite(db, () => { ranOlder = true; }, { schemaVersion: 2 }));
  eq(older?.code, store.STORE_ERRORS?.writerTooOld, 'a caller whose schema number is below the lowest writer number is refused');
  ok(/\b2\b/.test(String(older?.message)) && /\b3\b/.test(String(older?.message)), `...with a message that names both numbers (${older?.message})`);
  eq(ranOlder, false, '...before its work runs');
  eq(store.withWrite(db, () => 'fits', { schemaVersion: 3 }), 'fits', 'a caller at the store\'s schema number writes');
  db.close();
  eq(thrown(() => store.withWrite(db, () => 'closed'))?.code, store.STORE_ERRORS?.badInput, 'withWrite on a closed connection is refused');
  const readOnlyDb = open(newStorePath(), { readOnly: true });
  let ranReadOnly = false;
  eq(thrown(() => store.withWrite(readOnlyDb, () => { ranReadOnly = true; }))?.code, store.STORE_ERRORS?.badInput, 'withWrite on a read-only connection is refused');
  eq(ranReadOnly, false, '...before its work runs');

  const brokenMeta = [
    ['a missing lowest writer number', "DELETE FROM store_meta WHERE key = 'min_writer_version'"],
    ['an empty lowest writer number', "UPDATE store_meta SET value = '' WHERE key = 'min_writer_version'"],
    ['a padded lowest writer number', "UPDATE store_meta SET value = ' 0 ' WHERE key = 'min_writer_version'"],
  ];
  for (const [label, breakSql] of brokenMeta) {
    const brokenDb = open(newStorePath());
    let ranBroken = false;
    brokenDb.exec(breakSql);
    const refusal = thrown(() => store.withWrite(brokenDb, () => { ranBroken = true; }));
    eq(refusal?.code, store.STORE_ERRORS?.notStore, `a store with ${label} is refused as no state store`);
    ok(String(refusal?.message).includes('lowest writer number'), `...with a message that names the lowest writer number (${refusal?.message})`);
    eq(ranBroken, false, '...before its work runs');
    brokenDb.close();
  }
}

section('storeBody keeps one row per text, found by the SHA-256 of its UTF-8 bytes as given');
{
  const db = open(newStorePath());
  const text = 'line one\nline two é ✓';
  let bodies = [];
  const bodyError = thrown(() => { bodies = store.withWrite(db, (d) => [store.storeBody(d, text), store.storeBody(d, text), store.storeBody(d, text.replace('\n', '\r\n'))]); });
  eq(bodyError?.message ?? '', '', 'storeBody stores a text twice and a variant of it in one write');
  const [first, second, crlf] = bodies;
  eq(second?.body_id, first?.body_id, 'an equal text returns the row that holds it');
  eq(first?.sha256, createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex'), '...whose sha256 is that of the text\'s UTF-8 bytes');
  eq(first?.bytes, Buffer.byteLength(text, 'utf8'), '...whose bytes is their count');
  eq(first?.text, text, '...and whose text is the text');
  ok(crlf?.body_id !== first?.body_id, 'a text that differs only in its line endings gets a row of its own');
  eq(db.prepare('SELECT count(*) AS n FROM document_body').get().n, 2, '...so two rows exist');
  eq(thrown(() => store.storeBody(db, text))?.code, store.STORE_ERRORS?.badInput, 'storeBody outside withWrite is refused');
  db.exec('BEGIN');
  const ownTransaction = thrown(() => store.storeBody(db, 'own transaction'));
  db.exec('ROLLBACK');
  eq(ownTransaction?.code, store.STORE_ERRORS?.badInput, '...and so is storeBody in a transaction the caller opened itself');
  eq(thrown(() => store.withWrite(db, (d) => store.storeBody(d, 'lone \uD800 surrogate')))?.code, store.STORE_ERRORS?.badInput, 'a text with a lone surrogate is refused');
  eq(thrown(() => store.withWrite(db, (d) => store.storeBody(d, 42)))?.code, store.STORE_ERRORS?.badInput, 'a value that is no string is refused');
  db.close();
}

section('a write that still finds the store busy fails with the busy code and says to run the same command again');
{
  const storePath = newStorePath();
  const holderCode = `
    import { openStore } from ${JSON.stringify(MODULE_URL)};
    const db = openStore(${JSON.stringify(storePath)});
    db.exec('BEGIN IMMEDIATE');
    process.stdout.write('held\\n');
    process.stdin.on('end', () => { db.exec('ROLLBACK'); db.close(); });
    process.stdin.resume();
  `;
  let markHeld = null;
  const held = new Promise((resolve) => { markHeld = resolve; });
  const holder = runNode(holderCode, { onStdout: (text) => { if (text.includes('held')) markHeld(true); } });
  const guard = setTimeout(() => { markHeld(false); holder.child.kill(); }, 30_000);
  const holding = await Promise.race([held, holder.done.then(() => false)]);
  ok(holding, 'a second process holds a write transaction open');

  const db = open(storePath);
  db.exec('PRAGMA busy_timeout = 200');
  const busy = thrown(() => store.withWrite(db, (d) => store.storeBody(d, 'waits')));
  eq(busy?.code, store.STORE_ERRORS?.busy, 'a write past the busy timeout fails with the busy code');
  ok(/busy/.test(String(busy?.message)) && /run the same command again/i.test(String(busy?.message)), `...and a message that says the store was busy and to run the same command again (${busy?.message})`);
  eq(db.isTransaction, false, '...with no transaction left open');
  const codes = Object.values(store.STORE_ERRORS ?? {});
  eq(new Set(codes).size, codes.length, 'each failure the module expects has a code of its own');

  holder.child.stdin.end();
  const exit = await holder.done;
  clearTimeout(guard);
  eq(exit.code, 0, `the holding process ends cleanly (${exit.stderr.trim()})`);
  ok(Number.isInteger(store.withWrite(db, (d) => store.storeBody(d, 'waits').body_id)), 'the same write succeeds once the lock is released');
  db.close();
}

section('8 processes of 25 writes each, of a 100 KB body, all succeed and leave an intact store');
{
  const storePath = newStorePath();
  const writerCode = (tag) => `
    import { openStore, withWrite, storeBody } from ${JSON.stringify(MODULE_URL)};
    const db = openStore(${JSON.stringify(storePath)});
    const filler = 'x'.repeat(100 * 1024);
    for (let i = 0; i < 25; i++) withWrite(db, (d) => storeBody(d, ${JSON.stringify(tag)} + '-' + i + '-' + filler));
    db.close();
  `;
  const writers = Array.from({ length: 8 }, (_, n) => runNode(writerCode(`writer-${n}`)));
  const exits = await Promise.all(writers.map((w) => w.done));
  const failed = exits.filter((e) => e.code !== 0 || e.stderr !== '');
  eq(failed.length, 0, `no writer process fails${failed.length ? ` (${failed[0].stderr.trim().split('\n')[0]})` : ''}`);
  const db = open(storePath, { readOnly: true });
  eq(db.prepare('SELECT count(*) AS n FROM document_body').get().n, 200, 'the store holds 200 added rows');
  eq(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok', 'PRAGMA integrity_check returns ok');
  db.close();
}

section('on a Node below 22.16 or on Node 23 the module stops with one line, and only the node:sqlite load warning is dropped');
{
  const problem = store.nodeVersionProblem ?? (() => 'missing export');
  for (const version of ['22.15.1', '20.18.0', '18.0.0', '23.3.0', '23.11.0']) {
    const line = problem(version);
    ok(line.includes(version) && line.includes('22.16') && line.includes('Node 24') && !line.includes('\n'), `Node ${version} gets one line that names it, 22.16 and Node 24 (${line})`);
  }
  for (const version of ['22.16.0', '22.20.3', '24.0.0', '24.22.1', '25.1.0']) eq(problem(version), '', `Node ${version} meets the floor`);
  const unreadable = problem('not-a-version');
  ok(unreadable.includes('"not-a-version" cannot be read') && !unreadable.includes('\n'), `a version that cannot be read gets one line that names it (${unreadable})`);
  // store-mode.mjs holds the one copy of the rule, so a tool reads it without loading node:sqlite.
  const mode = await import(pathToFileURL(join(REPO_ROOT, 'tools', 'store-mode.mjs')).href);
  const modeProblem = mode.nodeVersionProblem ?? (() => 'missing export');
  for (const version of ['22.15.1', '20.18.0', '18.0.0', '23.3.0', '23.11.0', '22.16.0', '22.20.3', '24.0.0', '24.22.1', '25.1.0', 'not-a-version']) {
    eq(modeProblem(version), problem(version), `store-mode.mjs gives Node ${version} the line store-db.mjs gives`);
  }
  eq(mode.NODE_FLOOR, store.NODE_FLOOR, 'store-mode.mjs and store-db.mjs export one NODE_FLOOR');
  // process.versions.node is configurable, so a child process can pose as Node 23 before it imports the module.
  const stopped = await runNode(`
    Object.defineProperty(process.versions, 'node', { value: '23.3.0' });
    await import(${JSON.stringify(MODULE_URL)});
    process.stdout.write('not stopped');
  `).done;
  eq(stopped.code, 1, 'a process on Node 23 that imports the module exits 1');
  const stopLines = stopped.stderr.trimEnd().split('\n');
  ok(stopLines.length === 1 && stopLines[0].includes('23.3.0'), `...with one line that names its version (${stopped.stderr.trim()})`);
  eq(stopped.stdout, '', '...before the importing code goes on');

  const isLoadWarning = store.isSqliteLoadWarning ?? (() => null);
  const sqliteText = 'SQLite is an experimental feature and might change at any time';
  const sqliteError = Object.assign(new Error(sqliteText), { name: 'ExperimentalWarning' });
  eq(isLoadWarning(sqliteText, 'ExperimentalWarning'), true, 'the node:sqlite experimental warning is the one dropped');
  eq(isLoadWarning(sqliteText, { type: 'ExperimentalWarning' }), true, '...also when its type comes in an options object');
  eq(isLoadWarning(sqliteError), true, '...and when it comes as an Error');
  eq(isLoadWarning('WASI is an experimental feature and might change at any time', 'ExperimentalWarning'), false, 'another experimental warning is kept');
  eq(isLoadWarning(sqliteText, 'DeprecationWarning'), false, 'a warning of another type is kept');
  eq(isLoadWarning(sqliteText), false, 'a plain warning is kept');

  const received = [];
  const inner = function (...args) { received.push([this, ...args]); };
  const wrapped = (store.dropSqliteLoadWarning ?? (() => inner))(inner);
  wrapped.call(process, sqliteText, 'ExperimentalWarning');
  eq(received.length, 0, 'the wrapped emitWarning drops the node:sqlite load warning');
  wrapped.call(process, 'other', 'Warning', 'CODE1');
  eq(JSON.stringify(received.map(([, ...args]) => args)), JSON.stringify([['other', 'Warning', 'CODE1']]), '...and passes every other warning on with its arguments');
  eq(received[0]?.[0], process, '...and its this');

  const loadQuietly = store.loadWithoutSqliteWarning ?? (async (load) => load());
  const seen = [];
  const recorder = (warning, type) => { seen.push(`${type}: ${warning}`); };
  const realEmit = process.emitWarning;
  process.emitWarning = recorder;
  try {
    const loaded = await loadQuietly(() => {
      process.emitWarning(sqliteText, 'ExperimentalWarning');
      process.emitWarning('kept', 'ProbeWarning');
      return 'module';
    });
    eq(loaded, 'module', 'loadWithoutSqliteWarning returns what the load returns');
    eq(seen.join(' | '), 'ProbeWarning: kept', '...drops the node:sqlite warning the load emits and passes on every other warning');
    eq(process.emitWarning, recorder, '...and restores process.emitWarning after the load');
    const failure = await loadQuietly(() => { throw new Error('load failed'); }).then(() => null, (err) => err);
    eq(failure?.message, 'load failed', 'a load that throws reaches the caller');
    eq(process.emitWarning, recorder, '...and process.emitWarning is restored after it too');
  } finally {
    process.emitWarning = realEmit;
  }

  const probe = await runNode(`
    await import(${JSON.stringify(MODULE_URL)});
    process.emitWarning('probe after load', 'ProbeWarning');
  `).done;
  eq(probe.code, 0, 'a process that imports the module exits 0');
  ok(!/SQLite is an experimental feature/.test(probe.stderr), 'its output holds no node:sqlite warning');
  ok(probe.stderr.includes('ProbeWarning: probe after load'), `...and a later warning still reaches it (${probe.stderr.trim()})`);
}

}

for (const db of openDbs) if (db.isOpen) db.close();
for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
