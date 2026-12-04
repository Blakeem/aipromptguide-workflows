// tools/store-import.mjs: the `pair`, `rule` and `link` sections of the import report, which count over the filled store
// the rows that break each pair a trigger keeps, each rule that may become a CHECK or a trigger and each link no project
// or run rule checks. Every state root, store and host config folder is built under os.tmpdir() by the test, and no
// real state file or runtime record is read.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { foldsCase } from '../tools/trash.mjs';

const CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const admin = await load('tools/store-admin.mjs');
const importer = await load('tools/store-import.mjs');
const settings = await load('tools/project-settings.mjs');

const T = 1_790_000_000_000;
const REPO = 'E:/repos/app';
const FOLDS = foldsCase(process.platform);
const CENSUS = 'rule: entry: rows of each status and decision';
const tempRoots = [];

const json = (value) => JSON.stringify(value);
const slashed = (path) => path.replace(/\\/g, '/');
const keyOf = (rule) => `${rule.section}: ${rule.label}`;
const textOf = (lines) => lines.map((line) => `${line.section}: ${line.label}: ${line.value}`);
const valueAt = (lines, key) => lines.find((line) => `${line.section}: ${line.label}` === key)?.value ?? 'no line';
const counted = (key, n) => (key.startsWith('pair: ') ? `0 left out, ${n} in the store` : `${n}`);

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-report-'));
  tempRoots.push(folder);
  return folder;
}

function writeFile(root, rel, text) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

/**
 * A new store with clean rows of two projects, each with id 1 or 2 in every table, so a break points a row of project 1
 * at the row of project 2. Run 3 is a second run of project 1, with launch 3 and its document 3. Foreign keys are off,
 * so the rows go in table by table.
 */
function cleanStore() {
  const storePath = admin.initStore(slashed(realpathSync(tempFolder())));
  const db = new DatabaseSync(storePath, { enableForeignKeyConstraints: false });
  db.exec("INSERT INTO document_body(body_id, sha256, bytes, text, created_at) VALUES (1, 'x', 0, '', 0)");
  for (const p of [1, 2]) {
    db.exec(`
      INSERT INTO project(project_id, key, name, settings_json, created_at) VALUES (${p}, 'proj-${p}', 'p', '{}', 0);
      INSERT INTO plan(plan_id, project_id, name, kind, state, writer_unit_id, writer_block_id, writer_case, created_at)
        VALUES (${p}, ${p}, 'plan', 'backlog', 'draft', ${p}, ${p}, 'linked', 0);
      INSERT INTO plan_revision(plan_revision_id, plan_id, rev, kind, goal, is_ordered, suite, sweep, loaded_by, created_at)
        VALUES (${p}, ${p}, 1, 'draft', '', 0, '', '', 'import', 0);
      INSERT INTO block(block_id, plan_id, key, status, created_at) VALUES (${p}, ${p}, 'blk', 'todo', 0);
      INSERT INTO block_revision(block_id, plan_revision_id, position, title, mode, gate, body_id) VALUES (${p}, ${p}, 1, 't', 'fix', 'green', 1);
      INSERT INTO run(run_id, project_id, key, run_id_arg, created_at) VALUES (${p}, ${p}, 'run-${p}', 'run-${p}', 0);
      INSERT INTO launch(launch_id, run_id, n, reserve_case, created_at) VALUES (${p}, ${p}, 1, 'imported', 0);
      INSERT INTO unit(unit_id, launch_id, key, kind, created_at) VALUES (${p}, ${p}, 'blk', 'block', 0);
      INSERT INTO unit_block(unit_id, block_id) VALUES (${p}, ${p});
      INSERT INTO round(round_id, unit_id, n, is_closing, created_at) VALUES (${p}, ${p}, 1, 0, 0);
      INSERT INTO entry(entry_id, project_id, plan_id, block_id, key, status, decision, kind, source, severity, writer_unit_id,
          writer_case, held_for_block_id, held_case, closed_by_round_id, closed_by_case, is_placeholder, created_at)
        VALUES (${p}, ${p}, ${p}, ${p}, 'blk-1', 'open', 'ACTIONABLE', 'defect', 'run', 'low', ${p}, 'linked', ${p}, 'linked', ${p}, 'linked', 0, 0);
      INSERT INTO entry_revision(entry_revision_id, entry_id, n, title, what_body_id, actor, created_at) VALUES (${p}, ${p}, 1, 't', 1, 'import', 0);
      INSERT INTO revision_entry(plan_revision_id, entry_revision_id, block_id, position) VALUES (${p}, ${p}, ${p}, 1);
      INSERT INTO entry_origin(entry_origin_id, entry_id, block_id, parked_unit_id, origin_case, created_at) VALUES (${p}, ${p}, ${p}, ${p}, 'linked', 0);
      INSERT INTO entry_link(from_entry_id, to_entry_id, kind) VALUES (${p}, ${p}, 'supersedes');
      INSERT INTO unit_entry(unit_id, entry_id, via, entry_revision_id) VALUES (${p}, ${p}, 'pulled', ${p});
      INSERT INTO round_entry(round_id, entry_id, report_status) VALUES (${p}, ${p}, 'FIXED');
      INSERT INTO document(document_id, project_id, launch_id, unit_id, round_id, part, kind, seq, format, body_id, is_current, scope_case, created_at)
        VALUES (${p}, ${p}, ${p}, ${p}, ${p}, 'x', 'k', 1, 'md', 1, 1, 'round', 0);
      INSERT INTO launch_input(launch_id, name, document_id) VALUES (${p}, 'in', ${p});
      INSERT INTO launch_plan(launch_id, plan_id, read_revision_id) VALUES (${p}, ${p}, ${p});
      INSERT INTO workflow_run(workflow_run_id, launch_id, wf_id, was_resumed, raw_record_document_id, journal_document_id, created_at)
        VALUES (${p}, ${p}, 'wf-${p}', 0, ${p}, ${p}, 0);
      INSERT INTO agent_call(agent_call_id, launch_id, unit_id, round_id, role, part, scope_case, created_at) VALUES (${p}, ${p}, ${p}, ${p}, 'r', 'x', 'round', 0);
      INSERT INTO agent_execution(agent_execution_id, agent_call_id, workflow_run_id, runtime_agent_id, label, state, is_cached, usage_source, created_at)
        VALUES (${p}, ${p}, ${p}, 'agent-${p}', 'l', 'done', 0, 'none', 0);
      INSERT INTO question(question_id, run_id, block_id, entry_id, body_id, state, content_key, created_at) VALUES (${p}, ${p}, ${p}, ${p}, 1, 'open', 'q', 0);
      INSERT INTO dismissal(dismissal_id, run_id, block_id, domain, kind, gist, question_id, content_key, created_at)
        VALUES (${p}, ${p}, ${p}, 'develop', 'skipped', 'g', ${p}, 'd', 0);
      INSERT INTO decision(decision_id, run_id, block_id, kind, what_body_id, entry_id, dismissal_id, content_key, created_at)
        VALUES (${p}, ${p}, ${p}, 'FOCUSED', 1, ${p}, ${p}, 'c', 0);
      INSERT INTO amendment(amendment_id, run_id, round_case, block_id, body_id, folded_revision_id, folded_entry_revision_id, content_key, created_at)
        VALUES (${p}, ${p}, 'none', ${p}, 1, ${p}, ${p}, 'a', 0);
    `);
  }
  db.exec(`
    INSERT INTO run(run_id, project_id, key, run_id_arg, created_at) VALUES (3, 1, 'run-3', 'run-3', 0);
    INSERT INTO launch(launch_id, run_id, n, reserve_case, created_at) VALUES (3, 3, 1, 'imported', 0);
    INSERT INTO document(document_id, project_id, launch_id, part, kind, seq, format, body_id, is_current, scope_case, created_at)
      VALUES (3, 1, 3, 'x', 'k', 1, 'md', 1, 1, 'launch', 0);
    UPDATE document SET replaces_document_id = document_id WHERE document_id IN (1, 2);
    UPDATE entry SET retired_at_launch_id = entry_id;
    UPDATE dismissal SET retired_at_launch_id = dismissal_id;
    UPDATE decision SET retired_at_launch_id = decision_id;
    UPDATE amendment SET retired_at_launch_id = amendment_id;
  `);
  return db;
}

// One break per rule: the triggers it drops first, and the writes that make one row of project 1 break the rule.
const BREAKS = {
  'pair: block_revision_plan_insert': { drop: ['block_revision_plan_update'], sql: 'UPDATE block_revision SET plan_revision_id = 2, position = 9 WHERE block_id = 1' },
  'pair: plan_writer_insert': { sql: 'DELETE FROM unit_block WHERE unit_id = 1' },
  'pair: revision_entry_plan_insert': { drop: ['revision_entry_plan_update'], sql: 'UPDATE revision_entry SET block_id = 2 WHERE plan_revision_id = 1' },
  'pair: revision_entry_once_insert': {
    drop: ['revision_entry_once_insert'],
    sql: "INSERT INTO entry_revision(entry_revision_id, entry_id, n, title, what_body_id, actor, created_at) VALUES (3, 1, 2, 't', 1, 'import', 0); "
      + 'INSERT INTO revision_entry(plan_revision_id, entry_revision_id, block_id, position) VALUES (1, 3, 1, 2)',
  },
  'pair: launch_plan_project_insert': { drop: ['launch_plan_project_update'], sql: 'UPDATE launch_plan SET plan_id = 2, read_revision_id = 2 WHERE launch_id = 1' },
  'pair: unit_block_project_insert': { drop: ['unit_block_project_update'], sql: 'UPDATE unit_block SET block_id = 2 WHERE unit_id = 1' },
  'pair: agent_execution_launch_insert': { drop: ['agent_execution_launch_update'], sql: 'UPDATE agent_execution SET workflow_run_id = 2 WHERE agent_execution_id = 1' },
  'pair: document_project_insert': { drop: ['document_project_update'], sql: 'UPDATE document SET project_id = 2 WHERE document_id = 1' },
  'pair: document_run_insert': {
    drop: ['document_run_update'], sql: "UPDATE document SET run_id = 2, launch_id = NULL, unit_id = NULL, round_id = NULL, scope_case = 'run' WHERE document_id = 1",
  },
  ...Object.fromEntries(['dismissal', 'decision', 'amendment', 'question'].map((table) => [
    `pair: ${table}_run_insert`, { drop: [`${table}_run_update`], sql: `UPDATE ${table} SET unit_id = 2 WHERE ${table}_id = 1` },
  ])),
  'rule: entry: severity on a set kind other than defect': { sql: "UPDATE entry SET kind = 'cleanup' WHERE entry_id = 1" },
  'rule: entry: severity nit or critical': { sql: "UPDATE entry SET severity = 'nit' WHERE entry_id = 1" },
  'rule: entry: impact on a null kind or a kind other than enhancement or feature': { sql: "UPDATE entry SET impact = 'high' WHERE entry_id = 1" },
  'rule: entry: decision SKIP with a status other than dropped, fixed or stale': { sql: "UPDATE entry SET decision = 'SKIP' WHERE entry_id = 1" },
  'rule: entry: status dropped with a decision other than SKIP': { sql: "UPDATE entry SET status = 'dropped' WHERE entry_id = 1" },
  'rule: block: done fix block with an open or needs-attention entry': { sql: "UPDATE block SET status = 'done' WHERE block_id = 1" },
  'rule: dismissal: kind later and a set later_case disagree': { sql: "UPDATE dismissal SET kind = 'later' WHERE dismissal_id = 1" },
  'rule: question: state answered and a set answer_body_id disagree': { sql: "UPDATE question SET state = 'answered' WHERE question_id = 1" },
  'rule: agent_call: scope_case other than its most specific set column': { sql: "UPDATE agent_call SET scope_case = 'unit' WHERE agent_call_id = 1" },
  'rule: document: scope_case other than its most specific set column': { sql: "UPDATE document SET scope_case = 'launch' WHERE document_id = 1" },
  'rule: document_body: a null redacted_at and a set sha256 disagree': { sql: 'UPDATE document_body SET redacted_at = 1 WHERE body_id = 1' },
  'rule: revision_entry: entry of another plan': { drop: ['revision_entry_plan_update'], sql: 'UPDATE revision_entry SET entry_revision_id = 2 WHERE plan_revision_id = 1' },
  'rule: entry: moved from another file': { sql: "UPDATE entry SET key = 'other-1' WHERE entry_id = 1" },
  'link: unit_entry.entry_id: projects': { sql: 'UPDATE unit_entry SET entry_id = 2, entry_revision_id = 2 WHERE unit_id = 1' },
  'link: round_entry.entry_id: projects': { sql: 'UPDATE round_entry SET entry_id = 2 WHERE round_id = 1' },
  'link: launch_input.document_id: projects': { sql: 'UPDATE launch_input SET document_id = 2 WHERE launch_id = 1' },
  'link: launch_input.document_id: runs': { sql: 'UPDATE launch_input SET document_id = 2 WHERE launch_id = 1' },
  'link: entry_link.to_entry_id: projects': { sql: 'UPDATE entry_link SET to_entry_id = 2 WHERE from_entry_id = 1' },
  'link: entry_origin.block_id: projects': { sql: 'UPDATE entry_origin SET block_id = 2 WHERE entry_origin_id = 1' },
  'link: entry_origin.parked_unit_id: projects': { sql: 'UPDATE entry_origin SET parked_unit_id = 2 WHERE entry_origin_id = 1' },
  'link: entry.writer_unit_id: projects': { sql: 'UPDATE entry SET writer_unit_id = 2 WHERE entry_id = 1' },
  'link: entry.held_for_block_id: projects': { sql: 'UPDATE entry SET held_for_block_id = 2 WHERE entry_id = 1' },
  'link: entry.closed_by_round_id: projects': { sql: 'UPDATE entry SET closed_by_round_id = 2 WHERE entry_id = 1' },
  'link: plan.writer_unit_id: projects': { drop: ['plan_writer_update'], sql: 'UPDATE plan SET writer_unit_id = 2 WHERE plan_id = 1' },
  'link: plan.writer_block_id: projects': { drop: ['plan_writer_update'], sql: 'UPDATE plan SET writer_block_id = 2 WHERE plan_id = 1' },
  ...Object.fromEntries(['dismissal', 'decision', 'amendment', 'question'].map((table) => [
    `link: ${table}.block_id: projects`, { sql: `UPDATE ${table} SET block_id = 2 WHERE ${table}_id = 1` },
  ])),
  'link: decision.entry_id: projects': { sql: 'UPDATE decision SET entry_id = 2 WHERE decision_id = 1' },
  'link: question.entry_id: projects': { sql: 'UPDATE question SET entry_id = 2 WHERE question_id = 1' },
  'link: decision.dismissal_id: projects': { sql: 'UPDATE decision SET dismissal_id = 2 WHERE decision_id = 1' },
  'link: decision.dismissal_id: runs': { sql: 'UPDATE decision SET dismissal_id = 2 WHERE decision_id = 1' },
  'link: dismissal.question_id: projects': { sql: 'UPDATE dismissal SET question_id = 2 WHERE dismissal_id = 1' },
  'link: dismissal.question_id: runs': { sql: 'UPDATE dismissal SET question_id = 2 WHERE dismissal_id = 1' },
  'link: amendment.folded_revision_id: projects': { sql: 'UPDATE amendment SET folded_revision_id = 2 WHERE amendment_id = 1' },
  'link: amendment.folded_entry_revision_id: projects': { sql: 'UPDATE amendment SET folded_entry_revision_id = 2 WHERE amendment_id = 1' },
  'link: workflow_run.raw_record_document_id: projects': { sql: 'UPDATE workflow_run SET raw_record_document_id = 2 WHERE workflow_run_id = 1' },
  'link: workflow_run.raw_record_document_id: runs': { sql: 'UPDATE workflow_run SET raw_record_document_id = 2 WHERE workflow_run_id = 1' },
  'link: workflow_run.journal_document_id: projects': { sql: 'UPDATE workflow_run SET journal_document_id = 2 WHERE workflow_run_id = 1' },
  'link: workflow_run.journal_document_id: runs': { sql: 'UPDATE workflow_run SET journal_document_id = 2 WHERE workflow_run_id = 1' },
  'link: entry.retired_at_launch_id: projects': { sql: 'UPDATE entry SET retired_at_launch_id = 2 WHERE entry_id = 1' },
  ...Object.fromEntries(['dismissal', 'decision', 'amendment'].flatMap((table) => ['projects', 'runs'].map((scope) => [
    `link: ${table}.retired_at_launch_id: ${scope}`, { sql: `UPDATE ${table} SET retired_at_launch_id = 2 WHERE ${table}_id = 1` },
  ]))),
  'link: document.replaces_document_id: projects': { sql: 'UPDATE document SET replaces_document_id = 2 WHERE document_id = 1' },
  'link: document.replaces_document_id: runs': { sql: 'UPDATE document SET replaces_document_id = 2 WHERE document_id = 1' },
};

/** The report's lines after `writes` and the dropped triggers, rolled back after, so each case starts from the clean rows. */
function linesAfter(db, { drop = [], sql = '' }, leftOut = {}) {
  db.exec('BEGIN');
  try {
    for (const trigger of drop) db.exec(`DROP TRIGGER ${trigger}`);
    if (sql) db.exec(sql);
    return importer.ruleReport(db, leftOut);
  } finally {
    db.exec('ROLLBACK');
  }
}

/** Writes one runtime run: its record, and a journal with a started and a result line per label. */
function writeRun(config, wfId, root, args, workflowName, labels) {
  const session = join(config, 'projects', 'proj', 'sess');
  const folder = join(session, 'subagents', 'workflows', wfId);
  const agents = labels.map((label, i) => ({ id: `${wfId}-a${i + 1}`, index: i + 1, label }));
  const progress = agents.map((agent) => ({
    type: 'workflow_agent', index: agent.index, label: agent.label, model: 'claude-opus-5-5', state: 'done',
    agentId: agent.id, startedAt: T, queuedAt: T, durationMs: 4000, tokens: 9000, toolCalls: 3,
  }));
  const record = {
    timestamp: new Date(T + 600_000).toISOString(), taskId: 't', script: 'engine text', workflowName, status: 'completed', startTime: T,
    durationMs: 600_000, logs: [], result: { status: 'done' }, args: { root, target: { repo: REPO }, ...args }, runId: wfId, workflowProgress: progress,
  };
  mkdirSync(join(session, 'workflows'), { recursive: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(session, 'workflows', `${wfId}.json`), json(record));
  const journal = agents.flatMap((agent) => [
    { type: 'started', agentId: agent.id, label: agent.label, phase: 'Run' },
    { type: 'result', agentId: agent.id, result: { answer: agent.label } },
  ]);
  writeFileSync(join(folder, 'journal.jsonl'), journal.map((line) => `${json(line)}\n`).join(''));
}

const entry = (id, keys) => `### [${id}] Title of ${id}\n- id: ${id}\n- status: open\n${keys}\n\n**What:** A what.\n\n`;

if ([admin, importer, settings].some((module) => module.loadError)) {
  ok(false, `the import tools load (${[admin, importer, settings].find((module) => module.loadError).loadError.message})`);
} else {

section('the exported list holds one pair line per insert trigger of the schema, and one break of this test per rule');
{
  const db = cleanStore();
  const triggers = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger' AND name LIKE '%\\_insert' ESCAPE '\\' ORDER BY name").all().map((t) => t.name);
  const pairs = (importer.REPORT_RULES ?? []).filter((rule) => rule.section === 'pair').map((rule) => rule.label).sort();
  eq(pairs.join(', '), triggers.join(', '), 'each insert trigger of the schema has one pair line');
  const keys = (importer.REPORT_RULES ?? []).map(keyOf).filter((key) => key !== CENSUS);
  eq(keys.filter((key) => !Object.hasOwn(BREAKS, key)).join(', '), '', 'every rule of the list but the census has a break in this test');
  eq(Object.keys(BREAKS).filter((key) => !keys.includes(key)).join(', '), '', 'every break of this test names a rule of the list');
  db.close();
}

section('each query counts 0 over clean rows and 1 over one breaking row');
{
  const db = cleanStore();
  const clean = importer.ruleReport(db, {});
  for (const key of Object.keys(BREAKS)) eq(valueAt(clean, key), counted(key, 0), `${key} counts 0 over clean rows`);
  for (const [key, change] of Object.entries(BREAKS)) eq(valueAt(linesAfter(db, change), key), counted(key, 1), `${key} counts 1 over one breaking row`);
  const sameProject = linesAfter(db, { sql: 'UPDATE launch_input SET document_id = 3 WHERE launch_id = 1' });
  eq(`${valueAt(sameProject, 'link: launch_input.document_id: projects')} ${valueAt(sameProject, 'link: launch_input.document_id: runs')}`, '0 1',
    'a link to a document of another run of the same project counts under runs and not under projects');
  const withUnit = linesAfter(db, { drop: ['dismissal_run_update'], sql: 'UPDATE dismissal SET unit_id = 1, block_id = 2 WHERE dismissal_id = 1' });
  eq(`${valueAt(withUnit, 'link: dismissal.block_id: projects')} | ${valueAt(withUnit, 'pair: dismissal_run_insert')}`, '0 | 0 left out, 1 in the store',
    'a ledger row with a unit has its block counted under its pair trigger and not under the link');
  const nullKind = linesAfter(db, { sql: "UPDATE entry SET kind = NULL, impact = 'high' WHERE entry_id = 1" });
  eq(`${valueAt(nullKind, 'rule: entry: severity on a set kind other than defect')} ${valueAt(nullKind, 'rule: entry: impact on a null kind or a kind other than enhancement or feature')}`,
    '0 1', 'an entry of a null kind with a severity and an impact counts under the impact rule and not under the severity rule');
  const census = textOf(linesAfter(db, { sql: "UPDATE entry SET status = 'fixed' WHERE entry_id = 1" })).filter((line) => line.startsWith('rule: entry: rows of '));
  eq(census.join(' | '), 'rule: entry: rows of status fixed and decision ACTIONABLE: 1 | rule: entry: rows of status open and decision ACTIONABLE: 1',
    'the census prints one line per pair of status and decision the rows hold, with its count');
  eq(valueAt(importer.ruleReport(db, { unit_block_project_insert: 3 }), 'pair: unit_block_project_insert'), '3 left out, 0 in the store',
    'a pair line counts the rows the phases left out for its trigger beside the rows the store holds');
  db.close();
}

section('a link no row fills prints empty in place of its count');
{
  const db = cleanStore();
  const lines = linesAfter(db, { sql: 'UPDATE entry SET closed_by_round_id = NULL, closed_by_case = \'none\'' });
  eq(valueAt(lines, 'link: entry.closed_by_round_id: projects'), 'empty', 'a link column null on every row prints empty');
  eq(valueAt(lines, 'link: entry.held_for_block_id: projects'), '0', '...and a filled link beside it prints its count');
  db.close();
}

section('a query that fails prints one line that names its rule and the error, and the other rules still print');
{
  const db = cleanStore();
  const clean = importer.ruleReport(db, {});
  const lines = linesAfter(db, { sql: 'ALTER TABLE unit_block RENAME TO unit_block_gone; ALTER TABLE document_body RENAME COLUMN redacted_at TO redacted_gone' }, { unit_block_project_insert: 2 });
  eq(valueAt(lines, 'pair: unit_block_project_insert'), '2 left out, query failed: no such table: unit_block', 'a pair line keeps its left out count and names the error');
  eq(valueAt(lines, 'rule: document_body: a null redacted_at and a set sha256 disagree'), 'query failed: no such column: redacted_at', 'a rule line names the error');
  eq(lines.length, clean.length, '...and every other rule still prints one line');
  eq(valueAt(lines, 'rule: entry: severity nit or critical'), '0', '...with its count');
  db.close();
}

section('import prints the pair, rule and link sections over the store it filled');
{
  const root = slashed(realpathSync(tempFolder()));
  const config = join(tempFolder(), 'config');
  const storePath = admin.initStore(root);
  const runs = `${root}/runs`;
  mkdirSync(config);
  writeFileSync(join(root, 'projects.json'), json({ [REPO]: {} }));
  writeFile(root, `backlog/${settings.projectName(REPO, FOLDS)}/loose.md`, `## Plan: wk - loose findings\nmode: fix\ngate: green\nstatus: todo\n\nBody.\n\n${[
    entry('wk-skip', '- category: correctness\n- decision: SKIP'),
    entry('wk-feature', '- category: feature\n- severity: high\n- decision: ACTIONABLE'),
  ].join('')}`);
  writeFile(root, 'plans/ref/plan.md', '## Plan: r1 - Title of r1\nmode: feature\ngate: green\nstatus: todo\n\nBody of r1.\n');
  writeFile(root, 'runs/run-ref-refine/launch-1/plan-critique-1.md', 'Critique.\n');
  writeFile(root, 'runs/run-ref-refine/NEEDS-USER.md', '## launch 1 r1 critic\n\nA critic question?\n\n## launch 1 r1 answer, by the operator, 2026-12-01\n\nThe answer.\n');
  writeRun(config, 'wf_ref', root, { runId: 'run-ref', planPath: 'plans/ref/plan.md', launchDir: `${runs}/run-ref-refine/launch-1` }, 'refine-cycle', ['plan-critic r1']);
  const run = spawnSync(process.execPath, [CLI, 'import', '--root', root, '--config-dir', config], { encoding: 'utf8' });
  const lines = run.stdout.trim().split('\n');
  eq(run.status, 0, `import exits 0 (${run.stderr.trim()})`);
  const missing = (importer.REPORT_RULES ?? []).map(keyOf).filter((key) => key !== CENSUS && !lines.some((line) => line.startsWith(`${key}: `)));
  eq(missing.join(' | '), '', 'the report prints a line for each rule of the list');
  for (const line of [
    'rule: entry: decision SKIP with a status other than dropped, fixed or stale: 1',
    'rule: entry: severity on a set kind other than defect: 0',
    'rule: question: state answered and a set answer_body_id disagree: 0',
    'rule: entry: rows of status open and decision ACTIONABLE: 1', 'rule: entry: rows of status open and decision SKIP: 1',
    'link: entry_link.to_entry_id: projects: empty',
    'pair: unit_block_project_insert: 0 left out, 0 in the store',
  ]) ok(lines.includes(line), `the report holds "${line}"`);
  const db = new DatabaseSync(storePath, { readOnly: true });
  try {
    eq(db.prepare("SELECT kind, severity FROM entry WHERE key = 'wk-feature'").all().map((e) => `${e.kind}|${e.severity}`).join(), 'null|high',
      'the entry of category feature holds a severity and a null kind');
    eq(db.prepare("SELECT count(*) AS n FROM question WHERE state = 'answered' AND answer_body_id IS NOT NULL").get().n, 1, 'the question is answered with an answer body');
  } finally {
    db.close();
  }
  const first = (section) => lines.findIndex((line) => line.startsWith(`${section}: `));
  const last = (section) => lines.findLastIndex((line) => line.startsWith(`${section}: `));
  ok(last('unfit') < first('pair') && last('pair') < first('rule') && last('rule') < first('link') && last('link') < first('ingest'),
    'the sections come in the order unfit, pair, rule, link, ingest');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
