// tools/store-admin.mjs import with tools/store-import.mjs: the plan bus phase for the files that hold fix blocks, the
// backlog files, the hand inventories and fix blocks under plans/ and the audit issue files, with their entries. Every
// state root, store and host config folder is built under os.tmpdir() by the test, and no real state file or runtime
// record is read.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
const planEdit = await load('tools/plan-edit.mjs');
const settings = await load('tools/project-settings.mjs');

const T = 1_790_000_000_000;
const REPO = 'E:/repos/app';
const FOLDS = foldsCase(process.platform);
const tempRoots = [];

const json = (value) => JSON.stringify(value);
const iso = (offsetMs) => new Date(T + offsetMs).toISOString();
const slashed = (path) => path.replace(/\\/g, '/');

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-entries-'));
  tempRoots.push(folder);
  return folder;
}

/** A state root on its real path with a new store and a projects.json, and an empty host config folder. */
function setup() {
  const root = slashed(realpathSync(tempFolder()));
  const config = join(tempFolder(), 'config');
  const storePath = admin.initStore(root);
  writeFileSync(join(root, 'projects.json'), json({ [REPO]: {} }));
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

function importCli(s) {
  const run = spawnSync(process.execPath, [CLI, 'import', '--root', s.root, '--config-dir', s.config], { encoding: 'utf8' });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr, lines: run.stdout.trim().split('\n') };
}

/** Writes one runtime run with its record and an empty journal. */
function writeRun(config, wfId, root, args, workflowName) {
  const session = join(config, 'projects', 'proj', 'sess');
  const record = {
    timestamp: iso(600_000), taskId: 't', script: 'engine text', workflowName, status: 'completed', startTime: T,
    durationMs: 600_000, logs: [], result: { status: 'done' }, args: { root, target: { repo: REPO }, ...args }, runId: wfId, workflowProgress: [],
  };
  mkdirSync(join(session, 'workflows'), { recursive: true });
  mkdirSync(join(session, 'subagents', 'workflows', wfId), { recursive: true });
  writeFileSync(join(session, 'workflows', `${wfId}.json`), json(record));
  writeFileSync(join(session, 'subagents', 'workflows', wfId, 'journal.jsonl'), '');
}

/** A fix block with its header, preamble and body prose, then its entries. */
const fixBlock = (id, title, entries) => `## Plan: ${id}${title ? ` - ${title}` : ''}\nmode: fix\ngate: green\nstatus: todo\n\nBody of ${id}.\n\n${entries}`;
/** One entry with its key lines after `- id:` and the text below them. */
const entry = (id, keys, text) => `### [${id}] Title of ${id}\n- id: ${id}\n${keys}\n\n${text}\n\n`;
const BASIC_KEYS = (category, file = 'tools/basic.mjs:1') => `- status: open\n- file: ${file}\n- category: ${category}\n- decision: ACTIONABLE`;
const BASIC_TEXT = '**What:** A what.\n\n**Fix:** A fix.';

const B1_ONE = entry('b1-one', [
  '- status: needs-attention', '- file: tools/one.mjs:12', '- loc: 30', '- severity: high', '- category: correctness', '- size: small',
  '- decision: ACTIONABLE', '- lens: errors', '- theme: paths', '- branch: aipg-unfinished/x', '- ledger: E:/ledger.md',
].join('\n'), [
  '**What:** One what.\nMore what.', '**Evidence:** One evidence.', '**Fix:** One fix.', '**Options:** One options.',
  '**Recommendation:** One recommendation.', '**Triage:** First triage.', '**Triage:** Second triage.',
  '**Closed by:** block w1 r2 of run run-w.', '**Closed:** a second closing line.',
].join('\n\n'));
const B2_WHAT = '**What:** Two what. Supersedes: nope-id, which no entry holds.\nPulled: b1-one, dup-id, then the prose.\n```\n**Fix:** inside a fence\n```\n**Amended:** a label that is no marker.';
const b1Two = (root) => entry('b1-two', [
  '- file: tools/two.mjs:3-9', '- loc: many', '- category: feature', '- size: huge', '- decision: NEEDS_USER',
  `- origin: ${root}/plans/later/plan.md#l1, a free origin text`,
].join('\n'), `A stray line under no marker.\n\n${B2_WHAT}\n\n**Parked with:** block w9`);
const AUDIT_FRONTMATTER = '---\nunit: develop engine\nhash: abc\nreviewed: 2026-11-01\n---\n\n';
const auditFile = (id, keys) => `${AUDIT_FRONTMATTER}${fixBlock('develop-engine', 'Issues of develop engine', entry(id, keys, BASIC_TEXT))}## Rejected\n\nRejected prose.\n`;
const AUDIT_KEYS = '- status: open\n- file: workflows/x.js:5\n- severity: medium\n- category: correctness\n- effort: small\n- decision: ACTIONABLE';

/**
 * The main fixture: in the app project's backlog folder a writer file of an existing run, a survey file by name, a file
 * of a writer run with no folder, a survey file by title and three files the import refuses; a backlog folder that
 * names no key; audit issue files of three runs that share one id, a clean marker and a run with no project; a plan
 * under plans/ with a feature and a fix block, and a hand inventory the map places.
 */
function mainFixture() {
  const s = setup();
  const backlog = `backlog/${settings.projectName(REPO, FOLDS)}`;
  writeFile(s.root, `${backlog}/b1.md`, fixBlock('b1', 'backlog from block w1 of run run-w', `${B1_ONE}${b1Two(s.root)}`));
  writeFile(s.root, `${backlog}/survey-asks.md`, fixBlock('s1', 'asks of run run-w', entry('s-one', BASIC_KEYS('comment'), BASIC_TEXT)));
  writeFile(s.root, `${backlog}/p1.md`, fixBlock('p1', 'backlog from block w2 of run run-gone',
    entry('p-one', BASIC_KEYS('unfinished', 'tools/bare.mjs'), BASIC_TEXT) + entry('p-two', BASIC_KEYS('efficiency', 'E:/abs/path.mjs'), BASIC_TEXT)));
  writeFile(s.root, `${backlog}/q.md`, fixBlock('q1', 'asks from the exit survey', entry('q-one', BASIC_KEYS('test'), BASIC_TEXT)));
  writeFile(s.root, `${backlog}/bad.md`, `${fixBlock('bad', '', entry('bad-one', BASIC_KEYS('test'), BASIC_TEXT))}## Plan bad-header\n\nText.\n`);
  writeFile(s.root, `${backlog}/nodecision.md`, fixBlock('nd', '', entry('nd-one', '- status: open\n- file: a.mjs:1\n- category: test', BASIC_TEXT)));
  writeFile(s.root, `${backlog}/nowhat.md`, fixBlock('nw', '', entry('nw-one', BASIC_KEYS('test'), '**Fix:** Only a fix.')));
  writeFile(s.root, 'backlog/nokey-folder/k.md', fixBlock('k1', '', entry('k-one', BASIC_KEYS('test'), BASIC_TEXT)));
  writeFile(s.root, 'runs/run-w/notes.txt', 'A run folder.\n');
  writeFile(s.root, 'runs/run-a/issues/develop_engine.md', auditFile('dup-id', AUDIT_KEYS));
  writeFile(s.root, 'runs/run-a/issues/clean_unit.md', '---\nunit: clean unit\n---\n\nNo findings.\n');
  writeFile(s.root, 'runs/run-b/issues/develop_engine.md', auditFile('dup-id', AUDIT_KEYS));
  writeFile(s.root, 'runs/run-c/issues/other.md', auditFile('dup-id', AUDIT_KEYS));
  writeFile(s.root, 'runs/run-z/issues/unit.md', auditFile('z-one', AUDIT_KEYS));
  writeFile(s.root, 'plans/later/plan.md', `## Plan: l1 - Feature\nmode: feature\ngate: green\nstatus: todo\n\nBody of l1.\n\n${fixBlock('l-fix', '',
    entry('l-one', '- status: open\n- file: tools/l.mjs:2\n- category: usability\n- effort: medium\n- decision: ACTIONABLE', BASIC_TEXT))}`);
  writeFile(s.root, 'plans/inv/plan.md', fixBlock('inv', '', entry('inv-one', BASIC_KEYS('note'), `**What:** ${planEdit.PLACEHOLDER}\n\n**Fix:** A fix.`)));
  writeFile(s.root, admin.IMPORT_MAP_FILE, json({ runs: { 'run-b': REPO, 'run-c': REPO }, plans: { 'plans/inv/plan': REPO } }));
  writeRun(s.config, 'wf_audit', s.root, { runId: 'run-a' }, 'audit');
  writeRun(s.config, 'wf_later', s.root, { runId: 'run-l', planPath: 'plans/later/plan.md' }, 'refine-cycle');
  return s;
}

const entryRow = (s, key) => one(s.storePath, `SELECT e.*, p.name AS plan_name, b.key AS block_key FROM entry e JOIN plan p USING (plan_id)
  JOIN block b ON b.block_id = e.block_id WHERE e.key = ?`, key);
const bodyOf = (s, id) => (id === null || id === undefined ? null : one(s.storePath, 'SELECT text FROM document_body WHERE body_id = ?', id).text);

if ([admin, planEdit, settings].some((module) => module.loadError)) {
  ok(false, `the import tools load (${[admin, planEdit, settings].find((module) => module.loadError).loadError.message})`);
} else {

section('import loads backlog files, hand inventories, fix blocks under plans/ and audit issue files with their entries, and the store passes check');
{
  const s = mainFixture();
  const run = importCli(s);
  const { lines } = run;
  eq(run.code, 0, `import of the entry fixture exits 0 (${run.stderr.trim()})`);
  for (const line of [
    'read: plan file: 2', 'read: backlog file: 8', 'read: audit issue file: 5', 'read: entry in plan kind backlog: 9',
    'read: entry in plan kind audit-issues: 4', 'read: entry in plan kind authored: 1', 'read: entry in plan kind hand-inventory: 1',
    'written: entry: 11', 'written: entry_revision: 11', 'written: revision_entry: 11', 'written: entry_file: 11', 'written: entry_origin: 2',
    'written: entry_link: 1', 'written: entry_note: 2', 'written: key with a -dup-<n> suffix: 2',
    'written: entry of kind defect: 5', 'written: entry of kind feature: 0', 'written: entry of kind enhancement: 2', 'written: entry of kind cleanup: 1',
    'written: entry of no kind: 3', 'written: entry of source run: 2', 'written: entry of source park: 1', 'written: entry of source audit: 3',
    'written: entry of source survey: 2', 'written: entry of source operator: 3', 'written: entry of source enhance: 0',
    'left out: the parser refuses it: 1', 'left out: an entry with no decision line or no What text: 2',
    'left out: audit issue file with no plan block, left for the run folder phase: 1', 'left out: no project: 2',
    'unfit: line under no marker: 1', 'unfit: line with a label that is no marker: 1', 'unfit: repeated marker whose text no row holds: 1',
    'unfit: entry file path that is absolute: 1', 'unfit: link id that names no entry: 1', 'unfit: link id that two or more entries hold: 1',
  ]) ok(lines.includes(line), `the report holds "${line}"`);
  const backlog = `${s.root}/backlog/${settings.projectName(REPO, FOLDS)}`;
  for (const line of [
    `left out: ${backlog}/nodecision.md: entry nd-one has no decision line`, `left out: ${backlog}/nowhat.md: entry nw-one has no What text`,
    `left out: ${s.root}/backlog/nokey-folder/k.md: no project`, `left out: ${s.root}/runs/run-z/issues/unit.md: no project`,
    `unfit: ${backlog}/b1.md: entry b1-two: supersedes nope-id: link id that names no entry`,
    `unfit: ${backlog}/b1.md: entry b1-two: carries-pulled dup-id: link id that two or more entries hold`,
    `unfit: ${backlog}/p1.md: entry p-two: entry file path that is absolute`,
  ]) ok(lines.includes(line), `the report lists "${line}"`);
  ok(lines.some((line) => line.startsWith(`left out: ${backlog}/bad.md: malformed "## Plan:" header(s)`)), 'the report lists a backlog file the parser refuses, with the message');
  for (const pattern of [/^unfit: .*\/b1\.md: line \d+: entry b1-two holds a line under no marker$/, /^unfit: .*\/b1\.md: line \d+: entry b1-two holds a label that is no marker/,
    /^unfit: .*\/b1\.md: line \d+: entry b1-one repeats the marker \*\*Closed:\*\*/]) {
    ok(lines.some((line) => pattern.test(line)), `the report lists a line ${pattern}`);
  }
  eq(checkText(s.root), '', 'the filled store passes check');

  eq(rows(s.storePath, 'SELECT name, kind, writer_case FROM plan ORDER BY name').map((p) => `${p.name.replace(/^backlog\/[^/]+\//, 'backlog/')}|${p.kind}|${p.writer_case}`).join(' ; '), [
    'backlog/b1|backlog|unresolved', 'backlog/p1|backlog|unresolved', 'backlog/q|backlog|none', 'backlog/survey-asks|backlog|none',
    'plans/inv/plan|hand-inventory|none', 'plans/later/plan|authored|none', 'runs/run-a/issues/develop_engine|audit-issues|none',
    'runs/run-b/issues/develop_engine|audit-issues|none', 'runs/run-c/issues/other|audit-issues|none',
  ].join(' ; '), 'a plan per imported file, of kind backlog, audit-issues, authored or hand-inventory, and writer_case unresolved for a backlog title of the writer form');
  eq(one(s.storePath, "SELECT r.file_keys_json FROM plan_revision r JOIN plan p USING (plan_id) WHERE p.name = 'runs/run-a/issues/develop_engine'").file_keys_json,
    json({ frontmatter: { unit: 'develop engine', hash: 'abc', reviewed: '2026-11-01' } }), 'the frontmatter keys of an audit issue file go into file_keys_json');
  const auditBlock = one(s.storePath, `SELECT br.body_id, br.tail_body_id FROM block_revision br JOIN block b USING (block_id) JOIN plan p ON p.plan_id = b.plan_id
    WHERE p.name = 'runs/run-a/issues/develop_engine'`);
  eq(bodyOf(s, auditBlock.body_id), '\nmode: fix\ngate: green\nstatus: todo\n\nBody of develop-engine.\n\n', 'a fix block body runs from its header line to its first entry');
  eq(bodyOf(s, auditBlock.tail_body_id), '## Rejected\n\nRejected prose.\n', '...and its tail is the text after its last entry');
  eq(one(s.storePath, "SELECT br.tail_body_id FROM block_revision br JOIN block b USING (block_id) WHERE b.key = 'b1'").tail_body_id, null, '...which is null when that text is blank');

  eq(rows(s.storePath, 'SELECT e.key, e.original_key, p.name FROM entry e JOIN plan p USING (plan_id) WHERE e.key LIKE ? ORDER BY e.key', 'dup-id%').map((e) => `${e.key}|${e.original_key}|${e.name}`).join(' ; '),
    'dup-id|null|runs/run-a/issues/develop_engine ; dup-id-dup-2|dup-id|runs/run-b/issues/develop_engine ; dup-id-dup-3|dup-id|runs/run-c/issues/other',
    'the file whose plan name sorts first keeps the bare id, the next gets -dup-2 and a third -dup-3, each with the id as original_key');

  const one1 = entryRow(s, 'b1-one');
  eq(json([one1.status, one1.decision, one1.kind, one1.source, one1.source_ref, one1.severity, one1.size, one1.lens, one1.theme, one1.loc, one1.branch,
    one1.topic, one1.impact, one1.priority, one1.writer_case, one1.closed_by_case, one1.closed_by_note, one1.held_case, one1.hold_note, one1.is_placeholder, one1.keys_json]),
  json(['needs-attention', 'ACTIONABLE', 'defect', 'run', 'run-w', 'high', 'small', 'errors', 'paths', 30, 'aipg-unfinished/x',
    null, null, null, 'unresolved', 'unresolved', '**Closed by:** block w1 r2 of run run-w.', 'none', null, 0, json({ category: 'correctness', ledger: 'E:/ledger.md' })]),
  'an entry takes the values of its file, a kind by its category, source run for a writer title whose run folder exists, and the first closing line as its note');
  const two = entryRow(s, 'b1-two');
  eq(json([two.status, two.kind, two.size, two.loc, two.keys_json, two.held_case, two.hold_note, two.closed_by_case]),
    json(['open', null, null, null, json({ loc: 'many', category: 'feature', size: 'huge' }), 'unresolved', '**Parked with:** block w9', 'none']),
  'an entry with no status line is open, a feature category leaves the kind null, a loc of text and a size outside the table stay null and go to keys_json, and a Parked with line is the hold note');
  const revOne = one(s.storePath, 'SELECT r.* FROM entry_revision r JOIN entry e USING (entry_id) WHERE e.key = ?', 'b1-one');
  eq(json([revOne.n, revOne.title, revOne.actor, bodyOf(s, revOne.what_body_id), bodyOf(s, revOne.evidence_body_id), bodyOf(s, revOne.fix_body_id),
    bodyOf(s, revOne.options_body_id), bodyOf(s, revOne.recommendation_body_id)]),
  json([1, 'Title of b1-one', 'import', 'One what.\nMore what.', 'One evidence.', 'One fix.', 'One options.', 'One recommendation.']),
  'the entry revision is n 1 by import with the heading title and the text under each body marker');
  const revTwo = one(s.storePath, 'SELECT r.* FROM entry_revision r JOIN entry e USING (entry_id) WHERE e.key = ?', 'b1-two');
  eq(bodyOf(s, revTwo.what_body_id), B2_WHAT.slice('**What:** '.length), 'a marker inside a fence and a label that is no marker stay in the text of the marker above them');
  eq(revTwo.fix_body_id, null, '...and an entry with no Fix text has no fix body');
  eq(rows(s.storePath, 'SELECT n.kind, n.actor, d.text FROM entry_note n JOIN entry e USING (entry_id) JOIN document_body d USING (body_id) WHERE e.key = ? ORDER BY n.entry_note_id', 'b1-one')
    .map((n) => `${n.kind}|${n.actor}|${n.text}`).join(' ; '), 'triage|operator|First triage. ; triage|operator|Second triage.', 'two Triage texts give two notes of kind triage by operator');
  eq(rows(s.storePath, 'SELECT r.position, e.key FROM revision_entry r JOIN entry_revision er USING (entry_revision_id) JOIN entry e USING (entry_id) WHERE e.key LIKE ? ORDER BY r.position', 'b1-%')
    .map((r) => `${r.position}:${r.key}`).join(','), '1:b1-one,2:b1-two', 'each entry sits in its plan\'s file revision at its position from 1 in its block');

  eq(rows(s.storePath, 'SELECT e.key, f.position, f.file_path, f.line_from, f.line_to FROM entry_file f JOIN entry e USING (entry_id) WHERE e.key IN (?, ?, ?, ?) ORDER BY e.key', 'b1-one', 'b1-two', 'p-one', 'p-two')
    .map((f) => `${f.key}|${f.position}|${f.file_path}|${f.line_from}|${f.line_to}`).join(' ; '),
  'b1-one|1|tools/one.mjs|12|null ; b1-two|1|tools/two.mjs|3|9 ; p-one|1|tools/bare.mjs|null|null ; p-two|1|E:/abs/path.mjs|null|null',
  'the file value at position 1 with a :line or :from-to suffix in its lines, a bare path with none and an absolute path kept as written');
  eq(rows(s.storePath, `SELECT o.origin_case, o.origin_text, b.key FROM entry_origin o JOIN entry e USING (entry_id) LEFT JOIN block b ON b.block_id = o.block_id
    WHERE e.key = 'b1-two' ORDER BY o.entry_origin_id`).map((o) => `${o.origin_case}|${o.origin_text}|${o.key}`).join(' ; '),
  'linked|null|l1 ; none|a free origin text|null', 'an origin that names a plan read after its own file is linked to the block, and free text is none with its text');
  eq(rows(s.storePath, `SELECT f.key AS from_key, t.key AS to_key, l.kind FROM entry_link l JOIN entry f ON f.entry_id = l.from_entry_id
    JOIN entry t ON t.entry_id = l.to_entry_id ORDER BY t.key`).map((l) => `${l.from_key}>${l.to_key}|${l.kind}`).join(' ; '),
  'b1-two>b1-one|carries-pulled', 'a Pulled line with two ids and prose after them links the one entry whose heading id is an id, and an id that names no entry or that three entries hold gives none');

  const sources = rows(s.storePath, 'SELECT key, source, source_ref, kind, writer_case FROM entry ORDER BY key').map((e) => `${e.key}|${e.source}|${e.source_ref}|${e.kind}|${e.writer_case}`);
  for (const expected of ['s-one|survey|null|cleanup|none', 'q-one|survey|null|defect|none', 'p-one|park|null|null|unresolved', 'p-two|operator|null|enhancement|unresolved',
    'dup-id|audit|run-a|defect|unresolved', 'l-one|operator|null|enhancement|none', 'inv-one|operator|null|null|none']) {
    ok(sources.includes(expected), `the entry row ${expected} (source, ref, kind, writer_case)`);
  }
  eq(json([entryRow(s, 'dup-id').size, entryRow(s, 'dup-id').keys_json]), json(['small', json({ category: 'correctness', effort: 'small' })]),
    'an audit entry with - effort: small gets size small and keeps the line in keys_json');
  eq(json([entryRow(s, 'l-one').size, entryRow(s, 'l-one').plan_name]), json(['medium', 'plans/later/plan']), 'a fix block under plans/ that holds - effort: is imported');
  eq(entryRow(s, 'inv-one').is_placeholder, 1, 'an entry that still holds the placeholder text is_placeholder 1');

  const events = rows(s.storePath, "SELECT e.field, e.new_value, e.actor FROM status_event e WHERE e.subject_table = 'entry' AND e.subject_id = ? ORDER BY e.field", one1.entry_id);
  eq(events.map((e) => `${e.field}=${e.new_value}`).join(','),
    `block_id=${one1.block_id},closed_by_case=unresolved,decision=ACTIONABLE,held_case=none,kind=defect,plan_id=${one1.plan_id},severity=high,status=needs-attention`,
    'the history step writes an event per covered entry field that is not null, plan_id and block_id included');

  const dump = join(tempFolder(), 'dump');
  const copy = slashed(tempFolder());
  admin.dumpStore(s.root, dump);
  ok(allRows(admin.loadStore(copy, dump)) === allRows(s.storePath), 'the filled store dumps and loads with equal rows in every table');

  const second = mainFixture();
  eq(importCli(second).code, 0, 'the same files in a second state root import into a second new store');
  const keysOf = (store) => rows(store.storePath, 'SELECT e.key, p.name FROM entry e JOIN plan p USING (plan_id) ORDER BY e.key')
    .map((e) => `${e.key}|${e.name.replace(/^backlog\/[^/]+\//, 'backlog/')}`).join(' ; ');
  eq(keysOf(second), keysOf(s), '...and gives every entry the same key');
  eq(checkText(second.root), '', '...and that store passes check');
}

section('a file of a refused state gives no row and no entry');
{
  const s = mainFixture();
  importCli(s);
  eq(rows(s.storePath, "SELECT name FROM plan WHERE name LIKE '%bad' OR name LIKE '%nodecision' OR name LIKE '%nowhat' OR name LIKE '%/k' OR name LIKE '%run-z%' OR name LIKE '%clean_unit'").length, 0,
    'the refused file, the entries with no decision or no What, the backlog folder with no key, the run with no project and the clean marker give no plan');
  eq(rows(s.storePath, "SELECT key FROM entry WHERE key IN ('bad-one', 'nd-one', 'nw-one', 'k-one', 'z-one')").length, 0, '...and no entry');
  const kept = rows(s.storePath, 'SELECT path FROM import_source').map((r) => r.path.replace(`${s.root}/`, '').replace(/^backlog\/[^/]+\//, 'backlog/'));
  ok(['backlog/bad.md', 'backlog/nodecision.md', 'backlog/nowhat.md'].every((p) => kept.includes(p)) && !kept.some((p) => /k\.md$|run-z/.test(p)),
    `a refused file and a file with an unfit entry keep their text in import_source, and the files with no project do not (${kept.join(', ')})`);
  ok(kept.includes('runs/run-a/issues/clean_unit.md'), '...and an audit issue file with no block keeps its text through the run folder phase');
  eq(checkText(s.root), '', 'the store passes check');
}

section('a number past the safe integers stays text, and a link under backlog/, at runs/<run> or at runs/<run>/issues is not followed');
// A junction stands for each link, since a symbolic link needs a privilege on Windows that a junction does not.
{
  const s = setup();
  const backlog = `backlog/${settings.projectName(REPO, FOLDS)}`;
  const big = '99999999999999999999';
  const target = slashed(tempFolder());
  writeFile(s.root, `${backlog}/big.md`, fixBlock('big', '', entry('big-one', `- file: tools/big.mjs:${big}\n- loc: ${big}\n- category: test\n- decision: SKIP`, BASIC_TEXT)));
  writeFile(s.root, `${backlog}/both.md`, fixBlock('both', '', entry('both-one', '- effort: small\n- size: small\n- decision: SKIP', BASIC_TEXT)));
  writeFile(s.root, `${backlog}/gap.md`, fixBlock('gap', '', `${entry('gap-one', BASIC_KEYS('test'), BASIC_TEXT)}### Notes\nGap prose.\n\n${entry('gap-two', BASIC_KEYS('test'), BASIC_TEXT)}`));
  writeFile(target, 'issues/linked.md', fixBlock('li', '', entry('li-one', BASIC_KEYS('test'), BASIC_TEXT)));
  mkdirSync(join(s.root, 'runs', 'run-q'), { recursive: true });
  symlinkSync(join(target, 'issues'), join(s.root, 'runs', 'run-q', 'issues'), 'junction');
  symlinkSync(join(target, 'issues'), join(s.root, 'backlog', 'linked'), 'junction');
  symlinkSync(join(target, 'issues'), join(s.root, backlog, 'inner'), 'junction');
  symlinkSync(target, join(s.root, 'runs', 'run-j'), 'junction');
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  const row = entryRow(s, 'big-one');
  eq(json([row.loc, row.keys_json]), json([null, json({ loc: big, category: 'test' })]), 'a loc of digits past the safe integers is null and stays in keys_json');
  eq(json(one(s.storePath, 'SELECT file_path, line_from, line_to FROM entry_file WHERE entry_id = ?', row.entry_id)), json({ file_path: `tools/big.mjs:${big}`, line_from: null, line_to: null }),
    '...and a file line past the safe integers stays in the path');
  ok(run.lines.includes('left out: a link the import does not follow: 4') && run.lines.includes(`left out: ${s.root}/backlog/linked: a link the import does not follow`)
    && run.lines.includes(`left out: ${s.root}/${backlog}/inner: a link the import does not follow`)
    && run.lines.includes(`left out: ${s.root}/runs/run-j: a link the import does not follow`)
    && run.lines.includes(`left out: ${s.root}/runs/run-q/issues: a link the import does not follow`), `the report lists the four links (${run.lines.filter((line) => line.includes('link')).join(' | ')})`);
  eq(countOf(s.storePath, 'plan'), 2, '...and imports no plan through them');
  eq(run.lines.filter((line) => /: line \d+: the line after entry gap-one is under no entry$/.test(line)).length, 2,
    'each filled line between two entries of a block, the heading that ends the first included, is listed as under no entry');
  eq(bodyOf(s, one(s.storePath, 'SELECT r.what_body_id FROM entry_revision r JOIN entry e USING (entry_id) WHERE e.key = ?', 'gap-one').what_body_id), 'A what.',
    '...and stays out of the text of the entry above it');
  const bothLine = run.lines.find((line) => line.startsWith(`left out: ${s.root}/${backlog}/both.md: `)) ?? '';
  ok(bothLine.includes('"size" is set twice') && bothLine.endsWith('(the import reads each "- effort:" line as "- size:")'),
    `an entry with both an effort and a size line is refused with a message that names the rewrite (${bothLine})`);
  eq(checkText(s.root), '', 'the store passes check');
}

section('plan-edit exports WRITER_TITLE, which reads the writer form of a backlog title');
{
  ok(planEdit.WRITER_TITLE instanceof RegExp && planEdit.WRITER_TITLE.test('backlog from block w1 of run run-w'), 'WRITER_TITLE is exported and matches the writer form');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
