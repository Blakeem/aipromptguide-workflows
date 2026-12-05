// tools/store-admin.mjs import with tools/store-import.mjs: the plan bus phase that loads the authored plans of a state
// root and the kept copies of their launches, the ingest phase, the history step, the report and every refusal of the
// command. Every state root, store and host config folder is built under os.tmpdir() by the test, and no real state
// file or runtime record is read.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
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
const planBlock = await load('tools/plan-block.mjs');
const settings = await load('tools/project-settings.mjs');

const T = 1_790_000_000_000;
const REPO = 'E:/repos/app';
const OTHER = 'E:/repos/other';
const FOLDS = foldsCase(process.platform);
// How long the processes of the concurrent case wait for each other to start before each goes on alone.
const READY_LIMIT_MS = 60_000;
const BUSY_LINE = 'store-admin: The state store was busy, since another command held its write lock past the busy timeout. Run the same command again.';
const tempRoots = [];

const json = (value) => JSON.stringify(value);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const iso = (offsetMs) => new Date(T + offsetMs).toISOString();
const slashed = (path) => path.replace(/\\/g, '/');

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-import-'));
  tempRoots.push(folder);
  return folder;
}

/** A state root on its real path with a new store and a projects.json, and an empty host config folder. */
function setup(projects = { [REPO]: { changePolicy: 'focused' }, [OTHER]: {} }) {
  const root = slashed(realpathSync(tempFolder()));
  const config = join(tempFolder(), 'config');
  const storePath = admin.initStore(root);
  writeFileSync(join(root, 'projects.json'), json(projects));
  mkdirSync(config);
  return { root, config, storePath };
}

function writeFile(root, rel, text) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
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

function cli(args, env = {}) {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

const importCli = (s, extra = []) => cli(['import', '--root', s.root, '--config-dir', s.config, ...extra]);
const oneLine = (run) => run.stderr.trim().split('\n').length === 1;

/** Writes one runtime run: its record, and a journal with a started and a result line per agent. */
function writeRun(config, wfId, record, agents = []) {
  const session = join(config, 'projects', 'proj', 'sess');
  const folder = join(session, 'subagents', 'workflows', wfId);
  const progress = agents.map((agent) => ({
    type: 'workflow_agent', index: agent.index, label: agent.label, model: 'claude-opus-5-5', state: agent.state ?? 'done',
    agentId: agent.id, startedAt: T, queuedAt: T, durationMs: 4000, tokens: 9000, toolCalls: 3,
  }));
  mkdirSync(join(session, 'workflows'), { recursive: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(session, 'workflows', `${wfId}.json`), json({ ...record, runId: wfId, workflowProgress: progress }));
  const journal = agents.flatMap((agent) => [
    { type: 'started', agentId: agent.id, label: agent.label, phase: 'Develop' },
    { type: 'result', agentId: agent.id, result: { answer: agent.label } },
  ]);
  writeFileSync(join(folder, 'journal.jsonl'), journal.map((line) => `${json(line)}\n`).join(''));
}

function record(root, args, { workflowName = 'refine-cycle', start = 0, end = 600_000 } = {}) {
  return {
    timestamp: iso(end), taskId: 't', script: 'engine text', workflowName, status: 'completed', startTime: T + start,
    durationMs: end - start, logs: [], result: { status: 'done' }, args: { root, target: { repo: REPO }, ...args },
  };
}

/** A plan block with its header, preamble lines and body. */
const block = (id, preamble = 'mode: feature\ngate: green\nstatus: todo', title = ` - Title of ${id}`) => `## Plan: ${id}${title}\n${preamble}\n\nBody of ${id}.\n\n`;
const fixBlock = (id) => block(id, 'mode: fix\ngate: green\nstatus: todo', '') + `### [${id}-one] One\n- status: open\n\nText.\n\n`;

const ALPHA = 'plans/alpha/plan.md';
const ALPHA_SYNCED = '2026-11-01T00:00:00.000Z';
const ALPHA_TEXT = `---\ntitle: Alpha\n---\n\ngoal: Alpha goal\nsynced: ${ALPHA_SYNCED}\n\n# Alpha\n\nPreamble prose.\n\n`
  + block('a1', 'mode: feature\ngate: green\nstatus: done\nmodel: opus\neffort: high\ntest_selector: alpha\ndepends_on: a0')
  + block('a2', 'mode: feature');
// The early copy is in launch-2 and started first, so the start times and not the folder names order the snapshots.
const EARLY_COPY = `# Alpha\n\n${block('a1')}${block('gone', 'mode: feature\ngate: green\nstatus: skip')}`;
const LATE_COPY = `goal: Late goal\n\n# Alpha\n\n${block('a1')}${block('a2', 'mode: feature\ngate: build-only\nstatus: blocked')}`;
const BETA_TEXT = `goal: Beta goal\n\n# Beta\n\n${block('b-one', 'mode: section\ngate: red-baseline')}`;
const ZETA_TEXT = `# Zeta\n\n${block('z1')}`;

/**
 * The main fixture: plan files in each state of a plan file, kept copies, a map, and the records that name them. Alpha
 * is named by a develop record and two refine launches, beta by the map alone, gamma by records of two projects, delta
 * by a record with a fault alone, and zeta by refine records whose kept copies hold a fix block, a header the parser
 * refuses and no block.
 */
function mainFixture() {
  const s = setup();
  const runs = `${s.root}/runs`;
  writeFile(s.root, ALPHA, ALPHA_TEXT);
  writeFile(s.root, 'plans/alpha/scratch/notes.md', block('s1'));
  writeFile(s.root, 'plans/alpha/notes.txt', block('t1'));
  // Only a name that ends in `.md` in that case is a plan file, since `plan.MD` beside `plan.md` would give one plan name.
  writeFile(s.root, 'plans/alpha/upper.MD', block('u1'));
  writeFile(s.root, 'plans/beta/plan.md', BETA_TEXT);
  writeFile(s.root, 'plans/gamma/plan.md', block('g1'));
  writeFile(s.root, 'plans/delta/plan.md', block('d1'));
  writeFile(s.root, 'plans/eps/notes.md', '# Notes\n\nNo block here.\n');
  writeFile(s.root, 'plans/fix/plan.md', fixBlock('f1'));
  writeFile(s.root, 'plans/bad/plan.md', `${block('ok')}## Plan bad-header\n\nText.\n`);
  writeFile(s.root, 'plans/dup/plan.md', `${block('same')}${block('same')}`);
  writeFile(s.root, 'plans/zeta/plan.md', ZETA_TEXT);
  writeFile(s.root, 'runs/run-r-refine/launch-1/kept/plan.md', LATE_COPY);
  writeFile(s.root, 'runs/run-r-refine/launch-2/kept/plan.md', EARLY_COPY);
  writeFile(s.root, 'runs/run-g-refine/launch-1/kept/plan.md', block('g1'));
  writeFile(s.root, 'runs/run-z-refine/launch-1/kept/plan.md', fixBlock('zf'));
  writeFile(s.root, 'runs/run-z-refine/launch-2/kept/plan.md', `${block('zz')}## Plan zz-bad\n`);
  writeFile(s.root, 'runs/run-z-refine/launch-3/kept/plan.md', '# No block\n');
  writeFile(s.root, admin.IMPORT_MAP_FILE, json({ plans: { 'plans/be*': 'E:/repos/third', 'plans/beta/plan*': 'E:/repos/fourth/', 'plans/beta/plan': OTHER } }));
  // In seconds, since a Date drops the fraction of a millisecond that the import rounds down.
  utimesSync(join(s.root, 'plans/beta/plan.md'), T / 1000, (T + 5_000.7) / 1000);

  writeRun(s.config, 'wf_dev', record(s.root, {
    runId: 'run-d', launchDir: `${runs}/run-d/launch-1`,
    plans: [{ id: 'pass-1', blocks: [{ id: 'a1', planPath: ALPHA }, { id: 'a2', planPath: ALPHA }] }, { id: 'lost', planPath: ALPHA }],
  }, { workflowName: 'develop-cycle' }), [{ id: 'd1', index: 1, label: 'develop pass-1 r1' }, { id: 'd2', index: 2, label: 'develop lost r1' }]);
  writeRun(s.config, 'wf_r_late', record(s.root, { runId: 'run-r', planPath: `${s.root}/${ALPHA}`, launchDir: `${runs}/run-r-refine/launch-1` }, { start: 2_000, end: 900_000 }));
  writeRun(s.config, 'wf_r_early', record(s.root, { runId: 'run-r', planPath: `${s.root}/${ALPHA}`, launchDir: `${runs}/run-r-refine/launch-2` }, { start: 1_000, end: 800_000 }));
  writeRun(s.config, 'wf_g_app', record(s.root, { runId: 'run-g', planPath: `${s.root}/plans/gamma/plan.md`, launchDir: `${runs}/run-g-refine/launch-1` }));
  writeRun(s.config, 'wf_g_other', record(s.root, { runId: 'run-g2', planPath: 'plans/gamma/plan.md', target: { repo: OTHER } }));
  for (const n of [1, 2, 3]) {
    writeRun(s.config, `wf_z${n}`, record(s.root, { runId: 'run-z', planPath: `${s.root}/plans/zeta/plan.md`, launchDir: `${runs}/run-z-refine/launch-${n}` }, { start: n, end: 400_000 - n + 1 }));
  }
  // A record entry whose state is no text is a fault of the record, so this record stays out of the record index.
  writeRun(s.config, 'wf_delta_fault', record(s.root, { runId: 'run-x', planPath: 'plans/delta/plan.md' }), [{ id: 'x1', index: 1, label: 'refine r1', state: 5 }]);
  return s;
}

/** A small state root with one plan of REPO that a refine record names, for the cases of the command's states. */
function smallFixture() {
  const s = setup();
  writeFile(s.root, 'plans/p/plan.md', block('p1'));
  writeRun(s.config, 'wf_p', record(s.root, { runId: 'run-p', planPath: 'plans/p/plan.md' }));
  return s;
}

const importNow = (s, options = {}) => {
  try {
    return importer.importStore(s.root, { configDir: s.config, now: T + 9_000_000, ...options });
  } catch (err) {
    return err;
  }
};

if ([admin, importer, planBlock, settings].some((module) => module.loadError)) {
  ok(false, `the import tools load (${[admin, importer, planBlock, settings].find((module) => module.loadError).loadError.message})`);
} else {

section('import fills a new store: the plan bus phase, the ingest phase, the history step and the report, and the store passes check');
{
  const s = mainFixture();
  const run = importCli(s);
  const lines = run.stdout.trim().split('\n');
  const now = Number(one(s.storePath, 'SELECT imported_at FROM import_source LIMIT 1').imported_at);
  eq(run.code, 0, `import of the main fixture exits 0 (${run.stderr.trim()})`);
  ok(lines.every((line) => /^(read|written|left out|unfit|pair|rule|link|ingest): .+: .+$/.test(line)), `every report line is <section>: <label or path>: <count or reason> (${lines.find((line) => !/^(read|written|left out|unfit|pair|rule|link|ingest): .+: .+$/.test(line))})`);
  for (const line of [
    'read: plan file: 9', 'read: kept copy: 5', 'read: projects.json: 1', 'read: import map: 1', 'read: runtime record in the record index: 8',
    'written: project: 4', 'written: import_source: 10', 'written: plan: 3', 'written: plan_revision: 5', 'written: block: 5',
    'written: block_revision: 8', 'written: status_event: 8', `written: ${importer.UNLINKED_UNITS}: 1`,
    'left out: in a scratch folder: 1', 'left out: no plan block: 1', 'left out: an entry with no decision line or no What text: 1', 'left out: the parser refuses it: 2',
    'left out: no project: 1', 'left out: records of two or more projects: 1', 'left out: kept copy of a plan left out: 1',
    'left out: kept copy with no plan block: 1', 'left out: kept copy that holds a fix block: 1', 'left out: kept copy the parser refuses: 1',
    `left out: ${s.root}/plans/delta/plan.md: no project`, `left out: ${s.root}/plans/fix/plan.md: entry f1-one has no decision line`, 'unfit: block with no gate line: 1',
    `unfit: ${s.root}/${ALPHA}: block a2 has no gate line and takes gate green`, 'ingest: written: 8',
  ]) ok(lines.includes(line), `the report holds "${line}"`);
  ok(lines.some((line) => line.startsWith(`left out: ${s.root}/runs/run-z-refine/launch-2/kept/plan.md: malformed "## Plan:" header(s)`)), 'the report lists a kept copy the parser refuses, with the message');
  ok(lines.some((line) => line.startsWith(`left out: ${s.root}/plans/bad/plan.md: malformed "## Plan:" header(s)`)), 'the report lists a plan file whose header the parser refuses, with the message');
  ok(lines.some((line) => line.startsWith(`left out: ${s.root}/plans/dup/plan.md: plan id "same" appears twice in this file`)),
    '...and a plan file validate refuses, with the message, which names the file by the path the line starts with');
  const gammaLine = lines.find((line) => line.startsWith(`left out: ${s.root}/plans/gamma/plan.md: `)) ?? '';
  ok(gammaLine.includes('records of two or more projects') && gammaLine.includes(REPO) && gammaLine.includes(OTHER), `...and the plan named by records of two projects, with both keys (${gammaLine})`);
  ok(lines.indexOf('read: plan file: 9') < lines.indexOf('written: plan: 3') && lines.indexOf('written: plan: 3') < lines.indexOf('left out: no plan block: 1')
    && lines.indexOf('left out: no plan block: 1') < lines.indexOf('unfit: block with no gate line: 1') && lines.indexOf('unfit: block with no gate line: 1') < lines.indexOf('ingest: written: 8'),
  'the report sections come in the order read, written, left out, unfit, ingest');
  eq(checkText(s.root), '', 'the filled store passes check');

  eq(rows(s.storePath, 'SELECT name, kind, state, working_path, writer_case, source_ordinal FROM plan ORDER BY name').map((p) => `${p.name}|${p.kind}|${p.state}|${p.working_path}|${p.writer_case}|${p.source_ordinal}`).join(' ; '),
    `plans/alpha/plan|authored|approved|${s.root}/${ALPHA}|none|1 ; plans/beta/plan|authored|draft|${s.root}/plans/beta/plan.md|none|1 ; plans/zeta/plan|authored|draft|${s.root}/plans/zeta/plan.md|none|1`,
    'a plan row per imported file: the plan name, the plan path, kind authored, writer_case none, and approved only when a develop record names it');
  eq(rows(s.storePath, 'SELECT p.name, j.key FROM plan p JOIN project j USING (project_id) ORDER BY p.name').map((p) => `${p.name}=${p.key}`).join(','),
    `plans/alpha/plan=${REPO},plans/beta/plan=${OTHER},plans/zeta/plan=${REPO}`, 'a plan takes the exact map text over a prefix of the same stem and a shorter prefix, else the one project of its records');
  eq(rows(s.storePath, 'SELECT key, name, settings_json FROM project ORDER BY key').map((p) => `${p.key}|${p.name}|${p.settings_json}`).join(' ; '),
    [[REPO, '{"changePolicy":"focused"}'], [OTHER, '{}'], ['E:/repos/fourth', '{}'], ['E:/repos/third', '{}']].sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, value]) => `${key}|${settings.projectName(key, FOLDS)}|${value}`).join(' ; '),
    'a project row per key of projects.json and per key a map value names, in the key form, with its name and settings');

  const revisions = rows(s.storePath, `SELECT r.rev, r.kind, r.title, r.goal, r.is_ordered, r.suite, r.sweep, r.source_path, r.source_sha256, r.file_keys_json,
    r.loaded_by, r.source_ordinal, b.text AS preamble, s.path AS source FROM plan_revision r JOIN plan p USING (plan_id) LEFT JOIN document_body b ON b.body_id = r.preamble_body_id
    LEFT JOIN import_source s USING (import_source_id) WHERE p.name = 'plans/alpha/plan' ORDER BY r.rev`);
  eq(revisions.map((r) => `${r.rev}:${r.kind}:${r.source_path.replace(`${s.root}/`, '')}`).join(','),
    `1:launch-snapshot:runs/run-r-refine/launch-2/kept/plan.md,2:launch-snapshot:runs/run-r-refine/launch-1/kept/plan.md,3:approved:${ALPHA}`,
    'the two kept copies are revisions 1 and 2 by the start times of their launches, and the file is revision 3 of kind approved');
  eq(revisions.map((r) => `${r.goal}|${r.is_ordered}|${r.suite}|${r.sweep}|${r.title}`).join(','), '|0|green|none|null,Late goal|0|green|none|null,Alpha goal|0|green|none|null',
    'each revision takes the goal of its own source and the file defaults, and no title');
  eq(revisions[2]?.preamble, `---\ntitle: Alpha\n---\n\ngoal: Alpha goal\nsynced: ${ALPHA_SYNCED}\n\n# Alpha\n\nPreamble prose.\n\n`, 'the preamble body is the text before the first plan header');
  eq(revisions[2]?.file_keys_json, json({ frontmatter: { title: 'Alpha' }, synced: ALPHA_SYNCED }), 'file_keys_json holds the frontmatter keys and the synced key, which no column holds');
  eq(revisions[1]?.file_keys_json, null, '...and is null for a source with neither');
  eq(revisions.map((r) => `${r.loaded_by}:${r.source_ordinal}:${r.source === r.source_path}`).join(','), 'import:1:true,import:1:true,import:1:true', 'each revision is loaded by import from its own import source, line 1');
  eq(revisions[2]?.source_sha256, one(s.storePath, 'SELECT sha256 FROM import_source WHERE path = ?', `${s.root}/${ALPHA}`).sha256, '...and holds the SHA-256 of its source');
  eq(json(one(s.storePath, "SELECT r.is_ordered, r.suite, r.sweep, r.goal FROM plan_revision r JOIN plan p USING (plan_id) WHERE p.name = 'plans/beta/plan'")),
    json({ is_ordered: 1, suite: 'scoped', sweep: 'goal-coverage', goal: 'Beta goal' }), 'a file whose section block flips the defaults gets the section defaults');

  eq(rows(s.storePath, "SELECT b.key, b.status, b.source_ordinal, s.path FROM block b JOIN plan p USING (plan_id) JOIN import_source s ON s.import_source_id = b.import_source_id WHERE p.name = 'plans/alpha/plan' ORDER BY b.key")
    .map((b) => `${b.key}:${b.status}:${b.source_ordinal}:${b.path.replace(`${s.root}/`, '')}`).join(','),
    `a1:done:12:${ALPHA},a2:todo:23:${ALPHA},gone:skip:10:runs/run-r-refine/launch-2/kept/plan.md`,
    'a block per id of any revision: the file\'s status, todo for a file block with no status line over a snapshot\'s, and a block present only in a kept copy with its status, each from the line of its header');
  const blockRevisions = rows(s.storePath, `SELECT r.rev, b.key, br.position, br.title, br.mode, br.gate, br.model, br.effort, br.test_selector, br.depends_on, d.text AS body
    FROM block_revision br JOIN block b USING (block_id) JOIN plan_revision r USING (plan_revision_id) JOIN plan p ON p.plan_id = r.plan_id JOIN document_body d ON d.body_id = br.body_id
    WHERE p.name = 'plans/alpha/plan' ORDER BY r.rev, br.position`);
  eq(blockRevisions.map((b) => `${b.rev}.${b.position}:${b.key}:${b.gate}`).join(','), '1.1:a1:green,1.2:gone:green,2.1:a1:green,2.2:a2:build-only,3.1:a1:green,3.2:a2:green',
    'a block revision per block of each revision, at its position, and gate green for a block with no gate line');
  eq(json(blockRevisions[4] ?? {}), json({ rev: 3, key: 'a1', position: 1, title: 'Title of a1', mode: 'feature', gate: 'green', model: 'opus', effort: 'high', test_selector: 'alpha', depends_on: 'a0', body: '\nmode: feature\ngate: green\nstatus: done\nmodel: opus\neffort: high\ntest_selector: alpha\ndepends_on: a0\n\nBody of a1.\n\n' }),
    '...with the header title, mode, model, effort, test_selector, depends_on and the text after the header line as body');

  eq(rows(s.storePath, 'SELECT path, importer_version, imported_at FROM import_source ORDER BY path').map((r) => `${r.path.replace(`${s.root}/`, '')}|${r.importer_version}`).join(','),
    [admin.IMPORT_MAP_FILE, 'plans/alpha/plan.md', 'plans/bad/plan.md', 'plans/beta/plan.md', 'plans/dup/plan.md', 'plans/fix/plan.md', 'plans/zeta/plan.md', 'projects.json',
      'runs/run-r-refine/launch-1/kept/plan.md', 'runs/run-r-refine/launch-2/kept/plan.md'].map((path) => `${path}|import-1`).join(','),
    'an import_source row for each imported plan file, each plan file the parser refuses or whose entry lacks a decision line, each kept copy that gives a revision, projects.json and the map');
  eq(one(s.storePath, 'SELECT b.text FROM import_source s JOIN document_body b USING (body_id) WHERE s.path = ?', `${s.root}/plans/bad/plan.md`).text, `${block('ok')}## Plan bad-header\n\nText.\n`, '...with the file\'s text as its body');
  ok(Number.isSafeInteger(now) && rows(s.storePath, 'SELECT imported_at FROM import_source').every((r) => r.imported_at === now), '...and the one import time');

  eq(rows(s.storePath, `SELECT e.subject_table, coalesce(p.name, b.key) AS subject, e.field, e.old_value, e.new_value, e.actor, e.effective_at, e.note, e.at FROM status_event e
    LEFT JOIN plan p ON e.subject_table = 'plan' AND p.plan_id = e.subject_id LEFT JOIN block b ON e.subject_table = 'block' AND b.block_id = e.subject_id ORDER BY 1, 2`)
    .map((e) => `${e.subject_table} ${e.subject} ${e.field} ${e.old_value} ${e.new_value} ${e.actor} ${e.effective_at - T} ${e.note} ${e.at === now}`).join(' ; '),
  [
    `block a1 status null done import ${Date.parse(ALPHA_SYNCED) - T} null true`, `block a2 status null todo import ${Date.parse(ALPHA_SYNCED) - T} null true`,
    'block b-one status null todo import 5000 effective time from the file\'s modification time true', 'block gone status null skip import 900000 null true',
    'block z1 status null todo import 400000 null true', `plan plans/alpha/plan state null approved import ${Date.parse(ALPHA_SYNCED) - T} null true`,
    'plan plans/beta/plan state null draft import 5000 effective time from the file\'s modification time true', 'plan plans/zeta/plan state null draft import 400000 null true',
  ].join(' ; '),
  'a status_event per plan state and block status, effective at the synced: value, else the latest record end, else the modification time in whole ms with a note');

  eq(rows(s.storePath, "SELECT b.key FROM unit_block ub JOIN unit u USING (unit_id) JOIN block b USING (block_id) WHERE u.key = 'pass-1' ORDER BY b.key").map((r) => r.key).join(','), 'a1,a2',
    'the ingest phase finds the imported plan, so the develop pass that names two of its blocks gets two unit_block rows');
  eq(countOf(s.storePath, 'workflow_run'), 8, '...and ingests each record of the root that has no fault');

  const dump = join(tempFolder(), 'dump');
  const copy = slashed(tempFolder());
  admin.dumpStore(s.root, dump);
  const loaded = admin.loadStore(copy, dump);
  // ok rather than eq, since eq prints the entire store on every run.
  ok(allRows(loaded) === allRows(s.storePath), 'the filled store dumps and loads with equal rows in every table');

  const before = allRows(s.storePath);
  const again = importCli(s);
  eq(again.code, 1, 'a second import into the filled store exits 1');
  eq(again.stderr.trim(), `store-admin: Import fills only a store whose plan, run and import_source tables are empty, and this store holds plan rows: 3, run rows: ${countOf(s.storePath, 'run')}, import_source rows: ${countOf(s.storePath, 'import_source')}. Move ${admin.storePathOf(s.root)} and its side files to the trash, then run store-admin init and import again.`,
    '...with one line that names each count and says to move the store to the trash and create it again');
  ok(allRows(s.storePath) === before, '...and leaves every table as it was');
}

section('a store that holds a plan row, a run row or an import_source row is refused inside the plan bus transaction, and nothing is written');
{
  for (const [label, seed, counts] of [
    ['a plan row', "INSERT INTO project(project_id, key, name, settings_json, created_at) VALUES (1, 'k', 'n', '{}', 1); INSERT INTO plan(project_id, name, kind, state, writer_case, created_at) VALUES (1, 'x', 'authored', 'draft', 'none', 1)", 'plan rows: 1, run rows: 0, import_source rows: 0'],
    ['a run row', "INSERT INTO project(project_id, key, name, settings_json, created_at) VALUES (1, 'k', 'n', '{}', 1); INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, 'r', 'r', 1)", 'plan rows: 0, run rows: 1, import_source rows: 0'],
  ]) {
    const s = smallFixture();
    raw(s.storePath, (db) => db.exec(seed));
    const before = allRows(s.storePath);
    const run = importCli(s);
    eq(run.code, 1, `import of a store that holds ${label} exits 1`);
    ok(run.stderr.includes(`this store holds ${counts}.`) && oneLine(run), `...with one line that names each count (${run.stderr.trim()})`);
    ok(allRows(s.storePath) === before, '...and writes nothing');
  }

  // An import that took no plan and no run still wrote the import_source row of projects.json.
  const s = setup();
  const first = importCli(s);
  eq(`${first.code} ${countOf(s.storePath, 'plan')} ${countOf(s.storePath, 'run')} ${countOf(s.storePath, 'import_source')}`, '0 0 0 1',
    `an import of a root with no plan file and no run exits 0 and writes only the import_source row of projects.json (${first.stderr.trim()})`);
  eq(checkText(s.root), '', '...and the store passes check');
  const before = allRows(s.storePath);
  const again = importCli(s);
  eq(again.code, 1, 'a second import into that store exits 1');
  ok(again.stderr.includes('this store holds plan rows: 0, run rows: 0, import_source rows: 1.') && oneLine(again), `...with one line that names each count (${again.stderr.trim()})`);
  ok(allRows(s.storePath) === before, '...and writes nothing');
}

section('the refusals before the plan bus phase: a missing store, other migrations, the map, projects.json and the config folder');
{
  const missingRoot = slashed(tempFolder());
  const missing = cli(['import', '--root', missingRoot, '--config-dir', missingRoot]);
  eq(missing.code, 1, 'import of a root with no store exits 1');
  ok(/^store-admin: No state store exists at /.test(missing.stderr) && oneLine(missing), `...with the line the other verbs print (${missing.stderr.trim()})`);

  const migrated = smallFixture();
  raw(migrated.storePath, (db) => db.prepare('INSERT INTO migration(version, name, source_sha256, applied_at, tool_version) VALUES (3, ?, ?, ?, ?)').run('elsewhere', 'f'.repeat(64), T, 'other'));
  const migrations = importCli(migrated);
  eq(migrations.code, 1, 'import of a store whose migrations differ exits 1');
  ok(/The state store holds migration 3 \(elsewhere\), which this tool's list lacks\./.test(migrations.stderr) && oneLine(migrations), `...as ingest refuses it (${migrations.stderr.trim()})`);

  const s = smallFixture();
  const absent = join(s.root, 'absent.json');
  const named = importCli(s, ['--map', absent]);
  eq(named.code, 1, 'a --map that names a missing file is refused');
  ok(named.stderr.includes(`The import map ${absent} cannot be read`) && oneLine(named), `...with one line that names the map file (${named.stderr.trim()})`);
  const badMap = join(s.root, 'bad-map.json');
  for (const [label, text, pattern] of [
    ['no JSON', '{', /is no JSON/],
    ['of another shape', json([]), /holds another shape/],
    ['with a plans value that is no text', json({ plans: { 'plans/*': 7 } }), /holds another shape/],
  ]) {
    writeFileSync(badMap, text);
    const run = importCli(s, ['--map', badMap]);
    eq(run.code, 1, `a map that is ${label} is refused`);
    ok(pattern.test(run.stderr) && run.stderr.includes(badMap) && oneLine(run), `...with one line that names the map file (${run.stderr.trim()})`);
  }
  writeFileSync(join(s.root, 'projects.json'), '[');
  const projects = importCli(s);
  eq(projects.code, 1, 'an unreadable projects.json is refused');
  ok(/projects\.json does not parse as JSON/.test(projects.stderr) && oneLine(projects), `...with the line readStore throws (${projects.stderr.trim()})`);
  writeFileSync(join(s.root, 'projects.json'), json({ [REPO]: {} }));
  const config = cli(['import', '--root', s.root, '--config-dir', join(s.root, 'nope')]);
  eq(config.code, 1, 'a --config-dir that does not exist is refused');
  ok(/^store-admin: The host config folder .*nope does not exist or is no folder\.$/.test(config.stderr.trim()), `...with the line ingest prints (${config.stderr.trim()})`);
  const byEnv = cli(['import', '--root', s.root], { CLAUDE_CONFIG_DIR: join(s.root, 'nope') });
  ok(byEnv.code === 1 && /, which \$CLAUDE_CONFIG_DIR names, does not exist or is no folder\.$/.test(byEnv.stderr.trim()), `...and so is a $CLAUDE_CONFIG_DIR that does not exist (${byEnv.stderr.trim()})`);
  eq(countOf(s.storePath, 'project') + countOf(s.storePath, 'plan') + countOf(s.storePath, 'import_source'), 0, '...and no refusal writes a row');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a busy store before the plan bus phase commits exits 3 and writes nothing');
{
  const s = smallFixture();
  // The busy timeout is 10,000 ms on every connection, so this case waits that long.
  const holder = new DatabaseSync(s.storePath);
  holder.exec('BEGIN IMMEDIATE');
  const run = importCli(s);
  holder.exec('ROLLBACK');
  holder.close();
  eq(run.code, 3, 'import of a store another connection holds the write lock of exits 3');
  eq(run.stderr.trim(), BUSY_LINE, '...with the busy line of the other verbs');
  eq(countOf(s.storePath, 'project') + countOf(s.storePath, 'plan'), 0, '...and writes nothing');
}

section('a failure after the plan bus phase committed names the failed phase and the committed phases, and says to move the store to the trash and create it again');
{
  for (const [phase, committed, table] of [['ingest', 'plan bus phase', 'workflow_run'], ['history', 'plan bus, ingest, run folder and ledger phases', 'status_event']]) {
    const s = smallFixture();
    raw(s.storePath, (db) => db.exec(`CREATE TRIGGER test_refusal BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'refused by the test'); END`));
    const run = importCli(s);
    eq(run.code, 1, `a failure in the ${phase} phase exits 1`);
    ok(run.stderr.startsWith(`store-admin: The import failed in the ${phase} phase after the ${committed} committed, so the store holds part of the import. Move ${admin.storePathOf(s.root)} and its side files to the trash, then run store-admin init and import again. Cause: `)
      && run.stderr.includes('refused by the test') && oneLine(run), `...with one line that names the phase, the committed phases and the cause (${run.stderr.trim()})`);
    eq(countOf(s.storePath, 'plan'), 1, '...and the plan bus phase\'s rows stay');
  }
  // A schema number past the store's makes withWrite refuse the plan bus phase before it writes.
  const failure = importNow(smallFixture(), { schema: { path: '', version: 99, migrations: [] } });
  ok(failure instanceof Error && !/^The import failed in/.test(failure.message), `a failure before the plan bus phase commits throws its own error, not a phase failure (${failure?.message})`);
}

section('the map\'s plans section: readImportMap returns it, a plans text matches a plan name, and ingest uses no value of it');
{
  const s = smallFixture();
  const mapFile = join(s.root, admin.IMPORT_MAP_FILE);
  // The run key and the repo texts would give the run OTHER if ingest matched a plans text against them.
  writeFileSync(mapFile, json({ plans: { 'plans/p/*': OTHER, 'run-p*': OTHER, 'E:/repos/*': OTHER } }));
  eq(json(admin.readImportMap(mapFile)), json({ runs: [], repos: [], plans: [['plans/p/*', OTHER], ['run-p*', OTHER], ['E:/repos/*', OTHER]] }), 'readImportMap returns the plans section beside runs and repos');
  eq(json(admin.readImportMap(join(s.root, 'none.json'))), json({ runs: [], repos: [], plans: [] }), '...and an empty one for a missing map');
  eq(admin.ingestStore(s.root, { configDir: s.config, now: T }).lines.at(-1) !== undefined, true, 'ingest reads a map with a plans section');
  eq(one(s.storePath, 'SELECT j.key FROM run r JOIN project j USING (project_id)').key, REPO, '...and a plans text changes no run\'s project');
  const t = smallFixture();
  writeFileSync(join(t.root, admin.IMPORT_MAP_FILE), json({ plans: { 'plans/p/*': OTHER } }));
  eq(importCli(t).code, 0, 'import with a plans text exits 0');
  eq(one(t.storePath, 'SELECT j.key FROM plan p JOIN project j USING (project_id)').key, OTHER, '...and the plans text gives the plan its project over the record\'s');
  eq(checkText(t.root), '', '...and the store passes check');

  const bare = setup();
  writeRun(bare.config, 'wf_bare', record(bare.root, { runId: 'run-b' }));
  const run = importCli(bare);
  const lines = run.stdout.trim().split('\n');
  eq(run.code, 0, 'import of a root with no plans folder and no map exits 0');
  ok(['read: plan file: 0', 'read: import map: 0', 'read: projects.json: 1', 'written: plan: 0', 'written: import_source: 1', 'ingest: written: 1'].every((line) => lines.includes(line)),
    `...reads no plan file and no map, keeps projects.json as an import source and ingests the run (${lines.join(' | ')})`);
  eq(checkText(bare.root), '', '...and the store passes check');
}

section('a root reached through a link keeps the form the command names, so ingest links the develop units to the plan');
{
  const real = slashed(tempFolder());
  const link = `${slashed(tempFolder())}/link`;
  // A junction needs no privilege on Windows, and other platforms ignore the type and make a symlink.
  symlinkSync(real, link, 'junction');
  const s = { root: link, config: join(tempFolder(), 'config'), storePath: admin.initStore(link) };
  mkdirSync(s.config);
  writeFileSync(join(link, 'projects.json'), json({ [REPO]: {} }));
  writeFile(link, 'plans/p/plan.md', `${block('p1')}${block('p2')}`);
  writeRun(s.config, 'wf_link', record(link, {
    runId: 'run-l', launchDir: `${link}/runs/run-l/launch-1`,
    plans: [{ id: 'pass-1', blocks: [{ id: 'p1', planPath: 'plans/p/plan.md' }, { id: 'p2', planPath: 'plans/p/plan.md' }] }],
  }, { workflowName: 'develop-cycle' }), [{ id: 'l1', index: 1, label: 'develop pass-1 r1' }]);
  const run = importCli(s);
  eq(run.code, 0, `import of a root reached through a link exits 0 (${run.stderr.trim()})`);
  eq(json(one(s.storePath, 'SELECT working_path, state FROM plan')), json({ working_path: `${link}/plans/p/plan.md`, state: 'approved' }),
    '...and the plan path is built on the root as the command names it, so the develop record names the plan');
  eq(countOf(s.storePath, 'unit_block'), 2, '...and ingest links the pass to both blocks');
  ok(run.stdout.includes(`written: ${importer.UNLINKED_UNITS}: 0`), `...and the report counts no unlinked unit (${run.stdout.trim().split('\n').join(' | ')})`);
  eq(checkText(link), '', '...and the store passes check');
}

section('on a platform that folds case, a develop record that spells the plan path in another case than two refine records still links its unit');
if (FOLDS) {
  const s = setup({ [REPO]: {} });
  writeFile(s.root, 'plans/p/plan.md', `${block('p1')}${block('p2')}`);
  for (const n of [1, 2]) writeRun(s.config, `wf_refine${n}`, record(s.root, { runId: `run-r${n}`, planPath: `${s.root}/plans/p/plan.md` }));
  writeRun(s.config, 'wf_spelled', record(s.root, {
    runId: 'run-s', plans: [{ id: 'pass-1', blocks: [{ id: 'p1', planPath: 'Plans/P/Plan.md' }, { id: 'p2', planPath: 'Plans/P/Plan.md' }] }],
  }, { workflowName: 'develop-cycle' }), [{ id: 's1', index: 1, label: 'develop pass-1 r1' }]);
  const run = importCli(s);
  eq(run.code, 0, `import of a plan whose records spell its path in two cases exits 0 (${run.stderr.trim()})`);
  eq(json(one(s.storePath, 'SELECT working_path, state FROM plan')), json({ working_path: `${s.root}/plans/p/plan.md`, state: 'approved' }),
    '...and the plan path is built on the root, whatever case the records spell it in');
  eq(countOf(s.storePath, 'unit_block'), 2, '...and ingest links the develop pass to both blocks');
  ok(run.stdout.includes(`written: ${importer.UNLINKED_UNITS}: 0`), `...and the report counts no unlinked unit (${run.stdout.trim().split('\n').join(' | ')})`);
  eq(checkText(s.root), '', '...and the store passes check');
}

section('records that spell the plan path with a `..` segment name the plan the way ingest finds it, so it is approved and takes its kept copy');
{
  const s = setup({ [REPO]: {} });
  const spelled = 'plans/x/../p/plan.md';
  const launchDir = `${s.root}/runs/run-d-refine/launch-1`;
  writeFile(s.root, 'plans/p/plan.md', `${block('p1')}${block('p2')}`);
  writeFile(s.root, 'runs/run-d-refine/launch-1/kept/plan.md', block('p1'));
  writeRun(s.config, 'wf_dots_refine', record(s.root, { runId: 'run-d', planPath: spelled, launchDir }));
  writeRun(s.config, 'wf_dots', record(s.root, {
    runId: 'run-e', plans: [{ id: 'pass-1', blocks: [{ id: 'p1', planPath: spelled }, { id: 'p2', planPath: spelled }] }],
  }, { workflowName: 'develop-cycle' }), [{ id: 'e1', index: 1, label: 'develop pass-1 r1' }]);
  const run = importCli(s);
  eq(run.code, 0, `import of a plan whose records spell its path with a \`..\` segment exits 0 (${run.stderr.trim()})`);
  eq(json(one(s.storePath, 'SELECT working_path, state FROM plan')), json({ working_path: `${s.root}/plans/p/plan.md`, state: 'approved' }),
    '...and the develop record makes the plan approved');
  eq(rows(s.storePath, 'SELECT rev, kind FROM plan_revision ORDER BY rev').map((r) => `${r.rev}:${r.kind}`).join(','), '1:launch-snapshot,2:approved',
    '...and the refine record\'s kept copy is its first revision');
  ok(run.stdout.includes('left out: file of a launch plan path that only records with no workflow run name: 0'),
    `...and the report counts the file of the refine record's launch plan path as named by a run (${run.stdout.trim().split('\n').join(' | ')})`);
  eq(countOf(s.storePath, 'unit_block'), 2, '...and ingest links the develop pass to both blocks');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a root typed in another case on a platform that folds case gives the plan path the typed spelling, and ingest links the develop units');
if (FOLDS) {
  const s = setup({ [REPO]: {} });
  const typed = s.root.toUpperCase() === s.root ? s.root.toLowerCase() : s.root.toUpperCase();
  writeFile(s.root, 'plans/p/plan.md', `${block('p1')}${block('p2')}`);
  writeRun(s.config, 'wf_case', record(s.root, {
    runId: 'run-c', plans: [{ id: 'pass-1', blocks: [{ id: 'p1', planPath: 'plans/p/plan.md' }, { id: 'p2', planPath: 'plans/p/plan.md' }] }],
  }, { workflowName: 'develop-cycle' }), [{ id: 'c1', index: 1, label: 'develop pass-1 r1' }]);
  const run = cli(['import', '--root', typed, '--config-dir', s.config]);
  eq(run.code, 0, `import of a root typed in another case exits 0 (${run.stderr.trim()})`);
  eq(json(one(s.storePath, 'SELECT p.working_path, r.source_path FROM plan p JOIN plan_revision r USING (plan_id)')),
    json({ working_path: `${typed}/plans/p/plan.md`, source_path: `${typed}/plans/p/plan.md` }), '...and the plan path and its source path are built on the root as typed');
  eq(one(s.storePath, "SELECT path FROM import_source WHERE path LIKE '%/plans/p/plan.md'").path, `${typed}/plans/p/plan.md`, '...and so is the path of its import source');
  eq(countOf(s.storePath, 'unit_block'), 2, '...and ingest links the pass to both blocks');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a link under plans/ is not followed, and the report lists it as left out');
{
  const s = smallFixture();
  const target = slashed(tempFolder());
  writeFile(target, 'plan.md', block('l1'));
  symlinkSync(target, join(s.root, 'plans', 'linked'), 'junction');
  const run = importCli(s);
  const lines = run.stdout.trim().split('\n');
  eq(run.code, 0, `import of a root with a linked plan folder exits 0 (${run.stderr.trim()})`);
  ok(lines.includes('left out: a link the import does not follow: 1') && lines.includes(`left out: ${s.root}/plans/linked: a link the import does not follow`),
    `...and the report counts and lists the link as left out (${lines.filter((line) => line.startsWith('left out')).join(' | ')})`);
  eq(rows(s.storePath, 'SELECT name FROM plan').map((r) => r.name).join(','), 'plans/p/plan', '...and imports no plan through it');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a kept copy whose launch has records that name two plans of its name is a snapshot of neither, and the report lists it as left out');
{
  const s = smallFixture();
  const launchDir = `${s.root}/runs/run-s-refine/launch-1`;
  writeFile(s.root, 'plans/q/plan.md', block('q1'));
  writeFile(s.root, 'runs/run-s-refine/launch-1/kept/plan.md', block('p1'));
  writeRun(s.config, 'wf_s1', record(s.root, { runId: 'run-s', planPath: 'plans/p/plan.md', launchDir }));
  writeRun(s.config, 'wf_s2', record(s.root, { runId: 'run-s', planPath: 'plans/q/plan.md', launchDir }));
  writeFile(s.root, 'plans/f/plan.md', fixBlock('f1'));
  writeRun(s.config, 'wf_s3', record(s.root, { runId: 'run-s', planPath: 'plans/f/plan.md', launchDir }));
  const run = importCli(s);
  const lines = run.stdout.split('\n');
  eq(run.code, 0, 'import of the shared kept copy exits 0');
  eq(countOf(s.storePath, "import_source WHERE path LIKE '%/kept/plan.md'"), 0, '...the kept copy is no import source');
  ok(lines.includes('read: kept copy: 0') && lines.includes('left out: kept copy of a plan left out: 0')
    && lines.includes('left out: kept copy of a launch that names two or more plans of its name: 1')
    && lines.includes(`left out: ${launchDir}/kept/plan.md: kept copy of a launch that names two or more plans of its name`),
  `...and the report counts and lists it once as shared, and not as read or as the copy of the plan left out (${lines.filter((line) => line.includes('kept copy')).join(' | ')})`);
  eq(rows(s.storePath, 'SELECT p.name, count(*) AS n FROM plan_revision r JOIN plan p USING (plan_id) GROUP BY p.name ORDER BY p.name').map((r) => `${r.name}:${r.n}`).join(','), 'plans/p/plan:1,plans/q/plan:1',
    '...and neither plan its launch names gets a snapshot');
  eq(countOf(s.storePath, "block WHERE key = 'p1'"), 1, '...so plan q gets no block of the copy');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a plan file not named plan.md takes the copy its launch keeps under the file\'s own name');
{
  const s = smallFixture();
  writeFile(s.root, 'plans/r/roadmap.md', block('r1'));
  writeFile(s.root, 'runs/run-m-refine/launch-1/kept/roadmap.md', `${block('r1')}${block('r0')}`);
  writeFile(s.root, 'plans/o/outline.md', fixBlock('o1'));
  writeFile(s.root, 'runs/run-o-refine/launch-1/kept/outline.md', block('o2'));
  writeRun(s.config, 'wf_m', record(s.root, { runId: 'run-m', planPath: 'plans/r/roadmap.md', launchDir: `${s.root}/runs/run-m-refine/launch-1` }));
  writeRun(s.config, 'wf_o', record(s.root, { runId: 'run-o', planPath: 'plans/o/outline.md', launchDir: `${s.root}/runs/run-o-refine/launch-1` }));
  const run = importCli(s);
  const lines = run.stdout.trim().split('\n');
  eq(run.code, 0, `import of a plan named roadmap.md with a kept copy exits 0 (${run.stderr.trim()})`);
  eq(rows(s.storePath, "SELECT r.rev, r.kind, r.source_path FROM plan_revision r JOIN plan p USING (plan_id) WHERE p.name = 'plans/r/roadmap' ORDER BY r.rev")
    .map((r) => `${r.rev}:${r.kind}:${r.source_path.replace(`${s.root}/`, '')}`).join(','),
  '1:launch-snapshot:runs/run-m-refine/launch-1/kept/roadmap.md,2:draft:plans/r/roadmap.md', '...the copy kept/roadmap.md is revision 1 and the file revision 2');
  eq(rows(s.storePath, "SELECT b.key FROM block b JOIN plan p USING (plan_id) WHERE p.name = 'plans/r/roadmap' ORDER BY b.key").map((r) => r.key).join(','), 'r0,r1',
    '...and the block only that copy holds gets a block row');
  ok(lines.includes('read: kept copy: 1') && lines.includes('left out: kept copy of a plan left out: 1'),
    `...and the report counts the copy read and the copy kept/outline.md of the plan left out (${lines.join(' | ')})`);
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a block with no header title takes its id as its title, and a goal-coverage sweep with no goal is listed as unfit with the plan tool\'s refusal');
{
  const s = smallFixture();
  writeFile(s.root, 'plans/n/plan.md', block('n1', 'mode: feature\ngate: green\nstatus: todo', ''));
  writeFile(s.root, 'plans/q/plan.md', `# Q\n\n${block('q1', 'mode: section\ngate: green')}`);
  writeRun(s.config, 'wf_n', record(s.root, { runId: 'run-n', planPath: 'plans/n/plan.md' }));
  writeRun(s.config, 'wf_q', record(s.root, { runId: 'run-q', planPath: 'plans/q/plan.md' }));
  const run = importCli(s);
  const lines = run.stdout.trim().split('\n');
  eq(run.code, 0, `import of a block with no title and a goalless sweep exits 0 (${run.stderr.trim()})`);
  eq(one(s.storePath, "SELECT r.title FROM block_revision r JOIN block b USING (block_id) WHERE b.key = 'n1'").title, 'n1',
    'a block with no header title is stored with its id as its title, as plan-block --list gives it');
  eq(json(one(s.storePath, "SELECT r.goal, r.sweep FROM plan_revision r JOIN plan p USING (plan_id) WHERE p.name = 'plans/q/plan'")),
    json({ goal: '', sweep: 'goal-coverage' }), 'a section plan with no goal is imported with sweep goal-coverage and an empty goal');
  ok(lines.includes('unfit: plan file that plan-block refuses for a goal-coverage sweep with no goal: 1')
    && lines.includes(`unfit: ${s.root}/plans/q/plan.md: sweep is goal-coverage but no goal is set in this file — add a "goal:" file key, or "sweep: none" to skip the sweep`),
  `...and the report counts and lists it with the refusal of plan-block --list (${lines.filter((line) => line.startsWith('unfit')).join(' | ')})`);
  ok(!lines.some((line) => line.startsWith(`unfit: ${s.root}/plans/n/plan.md`) || line.startsWith(`unfit: ${s.root}/plans/p/plan.md`)), '...and lists no plan whose head is fit');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('plan-block exports the file head with its defaults, and --help and tools/CLAUDE.md name import');
{
  eq(json(planBlock.fileHead?.([{ mode: 'feature' }])), json({ goal: '', ordered: false, suite: 'green', sweep: 'none' }), 'fileHead gives the defaults of a file with no section block and no file key');
  eq(json(planBlock.fileHead?.([{ mode: 'section' }], { values: { goal: 'G', ordered: 'false' } })), json({ goal: 'G', ordered: false, suite: 'scoped', sweep: 'goal-coverage' }),
    'fileHead takes a stated file key over the section defaults, and a section default for each key the file leaves out');
  ok(typeof planBlock.headRefusal === 'function' && planBlock.headRefusal({ goal: ' ', sweep: 'goal-coverage' }, 'f') !== null
    && planBlock.headRefusal({ goal: 'G', sweep: 'goal-coverage' }, 'f') === null && planBlock.headRefusal({ goal: '', sweep: 'none' }, 'f') === null,
  'headRefusal refuses a goal-coverage sweep with a blank goal and no other head');
  eq(json(planBlock.frontmatterFence?.('---\na: 1\n---\nrest')), json({ lines: ['a: 1'], end: 13 }), 'frontmatterFence gives the lines inside a fence and where the text after it starts');
  eq(planBlock.frontmatterFence?.('---\na: 1\nrest'), null, '...and null for a fence that never closes');
  const help = cli(['--help']).stdout;
  ok(help.includes('import --root <root> [--config-dir <dir>] [--map <file>]'), '--help names import with its arguments');
  ok(help.includes('fill a store that holds no plan, no run and no import_source row') && help.includes('"plans": {text: project key}') && help.includes("the map's plans section"), '...says it fills a store that holds no plan, no run and no import_source row, and names the map\'s plans section');
  const guide = readFileSync(join(REPO_ROOT, 'tools/CLAUDE.md'), 'utf8');
  ok(/`import \[--config-dir <dir>\] \[--map <file>\]`/.test(guide) && /"plans": \{text: project key\}/.test(guide), 'the store-admin row of tools/CLAUDE.md names import with its arguments and the map\'s plans section');
  ok(/^\| `store-import\.mjs` \|/m.test(guide), 'tools/CLAUDE.md has a row for store-import.mjs');
  for (const [args, pattern] of [[['import', '--root', 'x', 'extra'], /import takes 0 arguments besides --root, and got 1/], [['import', '--root', 'x', '--map'], /--map needs a file/]]) {
    const run = cli(args);
    ok(run.code === 1 && pattern.test(run.stderr), `"${args.join(' ')}" exits 1 with its cause (${run.stderr.split('\n')[0]})`);
  }
}

section('two processes that import the same root at once: one exits 0, the other is refused inside the plan bus transaction or busy, and each plan is in the store once');
{
  const s = setup();
  for (let i = 0; i < 6; i++) {
    writeFile(s.root, `plans/p${i}/plan.md`, block(`b${i}`));
    writeRun(s.config, `wf_${i}`, record(s.root, { runId: `run-${i}`, planPath: `plans/p${i}/plan.md` }));
  }
  const processes = 2;
  const readyFolder = tempFolder();
  const runner = join(tempFolder(), 'import-at.mjs');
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
  // The test holds the write lock until each process has started and read the store, so a count of the held rows read
  // outside the plan bus transaction finds none in both processes, also on a loaded machine.
  const holder = new DatabaseSync(s.storePath);
  holder.exec('BEGIN IMMEDIATE');
  let runs = [];
  try {
    const children = Array.from({ length: processes }, () => new Promise((resolve) => {
      const child = spawn(process.execPath, [runner, pathToFileURL(CLI).href, readyFolder, 'import', '--root', s.root, '--config-dir', s.config]);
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
  const codes = runs.map((r) => r.code).sort().join(',');
  const loser = runs.find((r) => r.code !== 0);
  ok(codes === '0,1' || codes === '0,3', `one process exits 0 and the other 1 or 3 (${runs.map((r) => `${r.code} ${r.stderr.trim()}`).join(' | ')})`);
  ok(loser !== undefined && (/^store-admin: Import fills only a store whose plan, run and import_source tables are empty, and this store holds plan rows: 6, run rows: \d+, import_source rows: \d+\./.test(loser.stderr.trim()) || loser.stderr.trim() === BUSY_LINE),
    `...refused by the count inside the plan bus transaction, or busy (${loser?.stderr.trim()})`);
  eq(countOf(s.storePath, 'plan'), 6, '...and the store holds each plan once');
  eq(countOf(s.storePath, 'workflow_run'), 6, '...and each run once');
  eq(checkText(s.root), '', '...and the store passes check');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
