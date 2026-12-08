// tools/store-import.mjs loadEntryFiles: the walk of the entry load over the entry files of a store root, its cases of
// a file against its plan row and of an entry against the rows of its plan, its keys, its gone marks and returns, its
// lines, its one transaction per file, the first check of the root before it, the sweep of the plans whose file left
// or holds no fix block after it, and a second pass that writes nothing. Every root and store lies under os.tmpdir(),
// and a stand-in gives the projects of a file.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path, { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { OTHER, REPO, T, block, raw, record, removeTempFolders, rows, storeRoot, tempFolder, writeAt, writeRun } from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails the assertions of this file and not its load.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const importer = await load('tools/store-import.mjs');
const admin = await load('tools/store-admin.mjs');
const storeDb = await load('tools/store-db.mjs');
const planEdit = await load('tools/plan-edit.mjs');
const storePlan = await load('tools/store-plan.mjs');

const NOW = T + 50_000;
const FOLDS = foldsCase(process.platform);
const json = (value) => JSON.stringify(value);
const iso = (ms) => new Date(ms).toISOString();
const sha = (text) => createHash('sha256').update(text).digest('hex');
let clock = NOW;

const checkText = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
const allRows = (root) => raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
  .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => json(r)).sort().join(' | ')}`).join('\n'));

const firstProject = () => [1];
// The tables the entry load writes.
const LOAD_TABLES = [
  'document_body', 'import_source', 'plan', 'plan_revision', 'block', 'block_revision', 'entry', 'entry_revision', 'revision_entry', 'entry_file',
  'entry_note', 'entry_origin', 'status_event',
];

/** What loadEntryFiles returns for the root of `s` at the next time of the clock, with that time as `now`. */
function pass(s, { now = (clock += 1_000), root = s.root, projectsOf = s.projectsOf ?? firstProject, conn = null } = {}) {
  if (typeof importer.loadEntryFiles !== 'function') return { lines: ['store-import.mjs exports no loadEntryFiles'], now };
  const db = conn ?? admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try {
    return { ...importer.loadEntryFiles(db, { root, now, projectsOf }), now };
  } finally {
    if (conn === null) db.close();
  }
}

/** Checks that a pass over the unchanged root writes no row, source row or event and gives only `eachPass`, the lines of each pass. */
function settles(s, name, eachPass = []) {
  const before = allRows(s.root);
  const again = pass(s);
  ok(json(again.lines) === json(eachPass) && allRows(s.root) === before,
    `${name}: a second pass writes no row and no event and gives only the lines of each pass (${again.lines.join(' | ')})`);
  eq(checkText(s.root), '', `${name}: the store passes check`);
}

/** An entry: its heading, its key lines, the decision line unless `decision` is null, then `lead`, its What text and `more`. */
const entryText = (id, { title = `Title of ${id}`, keys = [], decision = 'ACTIONABLE', lead = null, what = `What of ${id}.`, more = [] } = {}) => [
  `### [${id}] ${title}`, ...keys.map((key) => `- ${key}`), ...(decision === null ? [] : [`- decision: ${decision}`]), '',
  ...(lead === null ? [] : [lead, '']), ...(what === null ? [] : [`**What:** ${what}`, '']), ...more.flatMap((text) => [text, '']),
].join('\n');
/** A fix block with its entries, with a status line when `status` is not null. */
const fixText = (id, entries, { status = null, title = `Fix ${id}` } = {}) => `## Plan: ${id} - ${title}\nmode: fix\ngate: green\n${status === null ? '' : `status: ${status}\n`}\nBody of ${id}.\n\n${entries.join('')}`;
const lineIn = (text, part) => text.slice(0, text.indexOf(part)).split('\n').length;

const lastEvent = (s) => rows(s.root, 'SELECT coalesce(max(status_event_id), 0) AS n FROM status_event')[0].n;

/**
 * The events after event `since` as `<subject>.<field>:<old>><new>`, a subject and a block or plan value named by its key
 * or name, and checks each holds the actor tool, `at` the pass's now, no cause and no note, effective at `effective`.
 */
function eventsSince(s, since, now, effective = now) {
  const names = {
    entry: new Map(rows(s.root, 'SELECT entry_id AS id, key FROM entry').map((row) => [row.id, row.key])),
    block: new Map(rows(s.root, 'SELECT block_id AS id, key FROM block').map((row) => [row.id, row.key])),
    plan: new Map(rows(s.root, 'SELECT plan_id AS id, name AS key FROM plan').map((row) => [row.id, row.key])),
  };
  const events = rows(s.root, 'SELECT * FROM status_event WHERE status_event_id > ? ORDER BY status_event_id', since);
  const shown = (field, value) => (value === null ? '-' : field === 'block_id' ? names.block.get(Number(value)) : field === 'plan_id' ? names.plan.get(Number(value)) : value);
  ok(events.every((e) => e.actor === 'tool' && e.at === now && e.effective_at === effective && e.cause_workflow_run_id === null && e.cause_call_id === null && e.note === null),
    `...each event holds the actor tool, at the pass's now, effective at ${effective}, and no cause and no note (${json(events.filter((e) => e.at !== now || e.effective_at !== effective))})`);
  return events.map((e) => `${names[e.subject_table].get(e.subject_id)}.${e.field}:${shown(e.field, e.old_value)}>${shown(e.field, e.new_value)}`);
}

/** The events an inserted entry of block `blockKey` and plan `plan` gets, one per covered field it sets, in field order. */
const insertEvents = (key, blockKey, plan, { status = 'open', decision = 'ACTIONABLE', kind = null, severity = null, held = 'none', closed = 'none' } = {}) => [
  `${key}.block_id:->${blockKey}`, `${key}.closed_by_case:->${closed}`, `${key}.decision:->${decision}`, `${key}.held_case:->${held}`,
  ...(kind === null ? [] : [`${key}.kind:->${kind}`]), `${key}.plan_id:->${plan}`, ...(severity === null ? [] : [`${key}.severity:->${severity}`]),
  `${key}.status:->${status}`,
];

/** Each entry row as `<plan>:<block>:<key>`, with `<<original key>`, ` gone` and ` retired` where they apply, in id order. */
const entriesOf = (s) => rows(s.root, `SELECT e.key, e.original_key, e.gone_at, e.retired_at_launch_id, b.key AS block, p.name AS plan
  FROM entry e JOIN block b ON b.block_id = e.block_id JOIN plan p ON p.plan_id = e.plan_id ORDER BY e.entry_id`)
  .map((e) => `${e.plan}:${e.block}:${e.key}${e.original_key === null ? '' : `<${e.original_key}`}${e.gone_at === null ? '' : ' gone'}${e.retired_at_launch_id === null ? '' : ' retired'}`);
const entryRow = (s, key) => rows(s.root, 'SELECT * FROM entry WHERE key = ? ORDER BY entry_id DESC LIMIT 1', key)[0] ?? {};
const bodyOf = (s, id) => (id === null || id === undefined ? null : rows(s.root, 'SELECT text FROM document_body WHERE body_id = ?', id)[0]?.text);
/** The revisions of an entry as `<n>:<title>:<actor>`, oldest first. */
const revisionsOf = (s, key) => rows(s.root, 'SELECT r.n, r.title, r.actor FROM entry_revision r JOIN entry e USING (entry_id) WHERE e.key = ? ORDER BY r.n', key)
  .map((r) => `${r.n}:${r.title}:${r.actor}`);
const triageOf = (s, key) => rows(s.root, `SELECT b.text FROM entry_note n JOIN entry e USING (entry_id) JOIN document_body b ON b.body_id = n.body_id
  WHERE e.key = ? AND n.kind = 'triage' ORDER BY n.entry_note_id`, key).map((row) => row.text);
const fileOf = (s, key) => rows(s.root, 'SELECT f.file_path, f.line_from, f.line_to FROM entry_file f JOIN entry e USING (entry_id) WHERE e.key = ?', key)
  .map((f) => `${f.file_path}:${f.line_from ?? '-'}:${f.line_to ?? '-'}`).join();
/** The revision_entry rows of revision `rev` of the plan `plan` as `<block>:<position>:<key>@<n>`. */
const revisionEntriesOf = (s, plan, rev) => rows(s.root, `SELECT b.key AS block, re.position, e.key, r.n FROM revision_entry re
  JOIN plan_revision v ON v.plan_revision_id = re.plan_revision_id JOIN plan p ON p.plan_id = v.plan_id JOIN block b ON b.block_id = re.block_id
  JOIN entry_revision r ON r.entry_revision_id = re.entry_revision_id JOIN entry e ON e.entry_id = r.entry_id
  WHERE p.name = ? AND v.rev = ? ORDER BY b.key, re.position`, plan, rev).map((row) => `${row.block}:${row.position}:${row.key}@${row.n}`);
const sourcesOf = (s, filePath) => rows(s.root, 'SELECT sha256, importer_version, imported_at FROM import_source WHERE path = ? ORDER BY imported_at, import_source_id', filePath);
const lastLoadOf = (s, filePath) => rows(s.root, 'SELECT sha256 FROM import_source WHERE path = ? ORDER BY imported_at DESC, import_source_id DESC LIMIT 1', filePath)[0]?.sha256;
/** The rows of the plans named in `names` and of their blocks, revisions and entries, as one string. */
const planRowsOf = (s, names) => json(names.map((name) => ({
  plan: rows(s.root, 'SELECT * FROM plan WHERE name = ?', name),
  blocks: rows(s.root, 'SELECT b.* FROM block b JOIN plan p USING (plan_id) WHERE p.name = ?', name),
  revisions: rows(s.root, 'SELECT v.* FROM plan_revision v JOIN plan p USING (plan_id) WHERE p.name = ?', name),
  entries: rows(s.root, 'SELECT e.* FROM entry e JOIN plan p USING (plan_id) WHERE p.name = ?', name),
})));

/** Imports the root of `s` at `now`, with an import map that gives each plan name of `names` the project REPO. */
function importRoot(s, names, now = NOW) {
  writeFileSync(join(s.root, admin.IMPORT_MAP_FILE), json({ plans: Object.fromEntries(names.map((name) => [name, REPO])) }));
  importer.importStore(s.root, { configDir: s.config, now });
}

/** A connection that runs `seam` once, after the first COMMIT it runs, so a test acts between two files of one pass. */
function seamed(conn, seam) {
  let fired = false;
  return new Proxy(conn, {
    get(target, prop) {
      if (prop === 'exec') {
        return (sql) => {
          const out = target.exec(sql);
          if (sql === 'COMMIT' && !fired) {
            fired = true;
            seam();
          }
          return out;
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** Denies reading the file at `target` where the platform and user allow it, and returns whether it did. */
function denyRead(target) {
  if (process.platform === 'win32') return spawnSync('icacls', [target.replace(/\//g, '\\'), '/deny', '*S-1-1-0:(RD)'], { encoding: 'utf8' }).status === 0;
  if (process.getuid?.() === 0) return false;
  chmodSync(target, 0o000);
  return true;
}

/** Undoes denyRead. */
function allowRead(target) {
  if (process.platform === 'win32') spawnSync('icacls', [target.replace(/\//g, '\\'), '/remove:d', '*S-1-1-0'], { encoding: 'utf8' });
  else chmodSync(target, 0o644);
}

const NO_FILE = 'no file is there';
const NO_FIX = 'the file holds no fix block';
const goneLine = (filePath, id, cause) => `entry ${filePath}: entry ${id}: ${cause}, so its row of key ${id} is marked gone`;
const returnLine = (filePath, id) => `entry ${filePath}: entry ${id}: the entry stands in the file again, so its row of key ${id} is no longer gone`;
const notTextLine = (filePath) => `entry ${filePath}: the file is no UTF-8 text, so the load left it out`;
// The SQL text of the first check's read and of the sweep's read of the plans it visits.
const FIRST_CHECK_READ = 'FROM plan WHERE working_path IS NOT NULL ORDER BY plan_id';
const SWEEP_READ = 'FROM plan p WHERE p.working_path IS NOT NULL';
const busyRead = () => Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });

/**
 * Adds launch `n` of run `runKey` of the project REPO, and the run when the store lacks it, with one unit per item of
 * `units` as { key, members, rounds }: `members` the keys of the project's blocks the unit holds, `rounds` its round
 * numbers. Returns the id of each unit by its key and of each round as `<unit key> r<n>`.
 */
function addLaunch(s, runKey, n, units) {
  return raw(s.root, (db) => {
    const runId = db.prepare('SELECT run_id FROM run WHERE key = ?').get(runKey)?.run_id
      ?? db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, ?, ?, ?) RETURNING run_id').get(runKey, runKey, T).run_id;
    const launchId = db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, ?, 'develop-cycle', 'unreserved', ?) RETURNING launch_id").get(runId, n, T).launch_id;
    const blocksOfKey = db.prepare('SELECT b.block_id FROM block b JOIN plan p USING (plan_id) WHERE p.project_id = 1 AND b.key = ?');
    const ids = {};
    for (const { key, members = [], rounds = [] } of units) {
      ids[key] = db.prepare("INSERT INTO unit(launch_id, key, kind, created_at) VALUES (?, ?, 'block', ?) RETURNING unit_id").get(launchId, key, T).unit_id;
      for (const member of members.flatMap((blockKey) => blocksOfKey.all(blockKey))) db.prepare('INSERT INTO unit_block(unit_id, block_id) VALUES (?, ?)').run(ids[key], member.block_id);
      for (const round of rounds) {
        ids[`${key} r${round}`] = db.prepare('INSERT INTO round(unit_id, n, is_closing, created_at) VALUES (?, ?, 0, ?) RETURNING round_id').get(ids[key], round, T).round_id;
      }
    }
    return ids;
  });
}

const blockIdOf = (s, plan, key) => rows(s.root, 'SELECT b.block_id FROM block b JOIN plan p USING (plan_id) WHERE p.name = ? AND b.key = ?', plan, key)[0]?.block_id;
const orDash = (value) => value ?? '-';
/** The writer of the plan `name` as `<case>:<unit key>@<launch n>:<writer block key>`, a dash for no value. */
const planWriterOf = (s, name) => rows(s.root, `SELECT p.writer_case, u.key AS unit, l.n, b.key AS block FROM plan p LEFT JOIN unit u ON u.unit_id = p.writer_unit_id
  LEFT JOIN launch l ON l.launch_id = u.launch_id LEFT JOIN block b ON b.block_id = p.writer_block_id WHERE p.name = ?`, name)
  .map((p) => `${p.writer_case}:${orDash(p.unit)}@${orDash(p.n)}:${orDash(p.block)}`)[0];
/** The writer of the newest entry row of key `key` as `<case>:<unit key>@<launch n>`. */
const writerOf = (s, key) => rows(s.root, `SELECT e.writer_case, u.key AS unit, l.n FROM entry e LEFT JOIN unit u ON u.unit_id = e.writer_unit_id
  LEFT JOIN launch l ON l.launch_id = u.launch_id WHERE e.key = ? ORDER BY e.entry_id DESC LIMIT 1`, key).map((e) => `${e.writer_case}:${orDash(e.unit)}@${orDash(e.n)}`)[0];
/** The hold of the entry row of key `key` as `<case>:<plan name>#<block key>:<note>`. */
const holdOf = (s, key) => rows(s.root, `SELECT e.held_case, p.name AS plan, b.key AS block, e.hold_note FROM entry e LEFT JOIN block b ON b.block_id = e.held_for_block_id
  LEFT JOIN plan p ON p.plan_id = b.plan_id WHERE e.key = ?`, key).map((e) => `${e.held_case}:${orDash(e.plan)}#${orDash(e.block)}:${orDash(e.hold_note)}`)[0];
/** The closing round of the entry row of key `key` as `<case>:<unit key>@<launch n>r<round n>:<note>`. */
const closingOf = (s, key) => rows(s.root, `SELECT e.closed_by_case, u.key AS unit, l.n, o.n AS round, e.closed_by_note FROM entry e
  LEFT JOIN round o ON o.round_id = e.closed_by_round_id LEFT JOIN unit u ON u.unit_id = o.unit_id LEFT JOIN launch l ON l.launch_id = u.launch_id WHERE e.key = ?`, key)
  .map((e) => `${e.closed_by_case}:${orDash(e.unit)}@${orDash(e.n)}r${orDash(e.round)}:${orDash(e.closed_by_note)}`)[0];
/** The origins of the entry row of key `key` in entry_origin_id order, each `<case>:<plan name>#<block key>:<text>`. */
const originsOf = (s, key) => rows(s.root, `SELECT o.origin_case, p.name AS plan, b.key AS block, o.origin_text FROM entry_origin o JOIN entry e ON e.entry_id = o.entry_id
  LEFT JOIN block b ON b.block_id = o.block_id LEFT JOIN plan p ON p.plan_id = b.plan_id WHERE e.key = ? ORDER BY o.entry_origin_id`, key)
  .map((o) => `${o.origin_case}:${orDash(o.plan)}#${orDash(o.block)}:${orDash(o.origin_text)}`);
/** Every entry_link row as `<from key>><to key>:<kind>`, sorted. */
const entryLinksOf = (s) => rows(s.root, `SELECT f.key AS from_key, t.key AS to_key, k.kind FROM entry_link k JOIN entry f ON f.entry_id = k.from_entry_id
  JOIN entry t ON t.entry_id = k.to_entry_id ORDER BY 1, 2, 3`).map((k) => `${k.from_key}>${k.to_key}:${k.kind}`);

/** A connection whose prepare throws `makeErr()` for each SQL text that holds `part`, so a test fails one read of a pass. */
function refusing(conn, part, makeErr) {
  return new Proxy(conn, {
    get(target, prop) {
      if (prop === 'prepare') {
        return (sql) => {
          if (sql.includes(part)) throw makeErr();
          return target.prepare(sql);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** A pass over the root of `s` on a connection with busy_timeout 0 while a second connection holds the write lock, as { out, err }. */
function passUnderLock(s) {
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  const lock = new DatabaseSync(join(s.root, 'aipg-store.db'));
  let out = null;
  let err = null;
  conn.exec('PRAGMA busy_timeout = 0');
  lock.exec('BEGIN IMMEDIATE');
  try {
    out = importer.loadEntryFiles(conn, { root: s.root, now: clock += 1_000, projectsOf: firstProject });
  } catch (caught) {
    err = caught;
  } finally {
    lock.exec('ROLLBACK');
    lock.close();
    conn.close();
  }
  return { out, err };
}

/** A pass over the root of `s` on a connection that `wrap` wraps. */
function passWrapped(s, wrap) {
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  let caught = null;
  let out = null;
  try {
    out = pass(s, { conn: wrap(conn) });
  } catch (err) {
    caught = err;
  } finally {
    conn.close();
  }
  return { out, err: caught };
}

if ([importer, admin, storeDb, planEdit, storePlan].some((module) => module.loadError)) {
  ok(false, `the store tools load (${[importer, admin, storeDb, planEdit, storePlan].find((module) => module.loadError).loadError.message})`);
} else {

eq(typeof importer.loadEntryFiles, 'function', 'tools/store-import.mjs exports loadEntryFiles');

section('a new plan of each family: its row, blocks, revision 1, entries, notes, files, origins and events, its lines on its first text, and a second pass that writes nothing');
{
  const s = storeRoot();
  mkdirSync(`${s.root}/runs/run-w`, { recursive: true });
  const wOne = entryText('wb-one', {
    keys: ['status: needs-attention', 'severity: high', 'category: correctness', 'size: small', 'lens: errors', 'theme: paths', 'loc: 30',
      'branch: aipg-unfinished/x', 'file: tools/one.mjs:12', 'origin: plans/x.md#blk, a free origin'],
    more: ['**Fix:** One fix.', '**Evidence:** One evidence.', '**Triage:** First triage.', '**Triage:** Second triage.',
      '**Closed by:** block w1 r2 of run run-w.', '**Parked with:** block w9'],
  });
  const wTwo = entryText('wb-two', { keys: ['category: unfinished', 'file: E:/abs/two.mjs'], lead: 'A stray line.' });
  const texts = {
    'backlog/app/w.md': fixText('wb', [wOne, wTwo], { title: 'backlog from block w1 of run run-w', status: 'todo' }),
    'plans/inv.md': `synced: ${iso(T)}\n\n${fixText('inv', [entryText('inv-one')], { status: 'blocked' })}`,
    'plans/mixed.md': `${block('feat')}${fixText('mix', [entryText('mix-one', { keys: ['category: efficiency'] })])}`,
    'runs/run-a/issues/unit.md': `---\nunit: develop engine\n---\n\n${fixText('unit', [entryText('ia-one', { keys: ['category: test', 'severity: medium'] })])}`,
  };
  for (const [rel, text] of Object.entries(texts)) writeAt(s.root, rel, text);
  const calls = [];
  const since = lastEvent(s);
  const out = pass(s, { projectsOf: (conn, file) => { calls.push({ ...file, inTransaction: conn.isTransaction }); return [1]; } });
  const w = `${s.root}/backlog/app/w.md`;
  const wText = texts['backlog/app/w.md'];
  eq(json(out.lines), json([`entry ${w}: line ${lineIn(wText, 'A stray line.')}: entry wb-two holds a line under no marker`, `entry ${w}: entry wb-two: entry file path that is absolute`]),
    'a new text gives a place line per line of an entry under no marker and an entry line per absolute entry file path, each starting entry');
  eq(json(calls), json([
    { path: w, rel: 'backlog/app/w.md', family: 'backlog', folder: 'app', run: null, inTransaction: true },
    { path: `${s.root}/plans/inv.md`, rel: 'plans/inv.md', family: 'plans', folder: null, run: null, inTransaction: true },
    { path: `${s.root}/plans/mixed.md`, rel: 'plans/mixed.md', family: 'plans', folder: null, run: null, inTransaction: true },
    { path: `${s.root}/runs/run-a/issues/unit.md`, rel: 'runs/run-a/issues/unit.md', family: 'issues', folder: null, run: 'run-a', inTransaction: true },
  ]), 'projectsOf is called inside each file\'s transaction with its canonical path, its path below the root, its family, folder and run, in the order of the paths');
  const plans = rows(s.root, `SELECT p.*, j.key AS project, (SELECT text FROM document_body WHERE body_id = p.working_body_id) AS body,
    s.importer_version, s.sha256, s.path AS source_path FROM plan p JOIN project j USING (project_id) JOIN import_source s ON s.import_source_id = p.import_source_id ORDER BY p.name`);
  eq(json(plans.map((p) => `${p.name}|${p.kind}|${p.state}|${p.source}|${p.writer_case}|${p.project}|${p.file_synced_at}|${p.created_at}|${p.source_ordinal}`)), json([
    `backlog/app/w|backlog|draft|file|unresolved|${REPO}|null|${out.now}|1`, `plans/inv|hand-inventory|draft|file|none|${REPO}|${T}|${out.now}|1`,
    `plans/mixed|authored|draft|file|none|${REPO}|null|${out.now}|1`, `runs/run-a/issues/unit|audit-issues|draft|file|none|${REPO}|null|${out.now}|1`,
  ]), 'each plan takes its name, its kind by family and blocks, state draft, source file, its writer case, its project, its synced: value and the pass\'s now');
  ok(plans.every((p) => p.working_path === `${s.root}/${p.name}.md` && p.body === texts[`${p.name}.md`] && p.importer_version === 'entry-load-1'
    && p.sha256 === sha(texts[`${p.name}.md`]) && p.source_path === p.working_path), '...its canonical path as working_path, its text as working_body_id, and the text\'s source row of entry-load-1');
  eq(json(rows(s.root, 'SELECT p.name, b.key, b.status, b.created_at, b.source_ordinal FROM block b JOIN plan p USING (plan_id) ORDER BY p.name, b.key').map((b) => `${b.name}:${b.key}:${b.status}:${b.created_at === out.now}:${b.source_ordinal}`)),
    json(['backlog/app/w:wb:todo:true:1', 'plans/inv:inv:blocked:true:3', 'plans/mixed:feat:todo:true:1', 'plans/mixed:mix:todo:true:8', 'runs/run-a/issues/unit:unit:todo:true:5']),
    'one block row per block with its status line\'s value, todo when it has none, and its line');
  eq(json(rows(s.root, `SELECT p.name, v.rev, v.kind, v.loaded_by, v.source_sha256 = s.sha256 AS same, v.import_source_id = p.import_source_id AS src,
    (SELECT count(*) FROM block_revision br WHERE br.plan_revision_id = v.plan_revision_id) AS blocks, a.entry_count
    FROM plan_revision v JOIN plan p USING (plan_id) JOIN import_source s ON s.import_source_id = p.import_source_id
    JOIN api_v1_plan_revision a ON a.plan_revision_id = v.plan_revision_id ORDER BY p.name`).map((v) => `${v.name}:${v.rev}:${v.kind}:${v.loaded_by}:${v.same}:${v.src}:${v.blocks}:${v.entry_count}`)),
    json(['backlog/app/w:1:draft:tool:1:1:1:2', 'plans/inv:1:draft:tool:1:1:1:1', 'plans/mixed:1:draft:tool:1:1:2:1', 'runs/run-a/issues/unit:1:draft:tool:1:1:1:1']),
    'revision 1 of kind draft loaded by tool, read from the text\'s source row, with a block revision per block and a revision_entry per entry');
  const one = entryRow(s, 'wb-one');
  eq(json([one.status, one.decision, one.kind, one.severity, one.size, one.lens, one.theme, one.loc, one.branch, one.source, one.source_ref, one.writer_case,
    one.held_case, one.hold_note, one.closed_by_case, one.closed_by_note, one.is_placeholder, one.keys_json, one.created_at, one.source_ordinal, one.gone_at, one.original_key]),
  json(['needs-attention', 'ACTIONABLE', 'defect', 'high', 'small', 'errors', 'paths', 30, 'aipg-unfinished/x', 'run', 'run-w', 'unresolved', 'unresolved',
    '**Parked with:** block w9', 'unresolved', '**Closed by:** block w1 r2 of run run-w.', 0, '{"category":"correctness"}', out.now, lineIn(wText, '### [wb-one]'), null, null]),
  'an inserted entry takes the columns of entryOf, its source and writer case as the plan bus phase gives them, its hold and closing notes, the pass\'s now and its line');
  const two = entryRow(s, 'wb-two');
  eq(`${two.source}|${two.source_ref}|${two.kind}|${two.writer_case}|${two.held_case}|${two.closed_by_case}`, 'park|null|null|unresolved|none|none', '...a parked entry of a writer file takes source park');
  eq(json(['ia-one', 'inv-one', 'mix-one'].map((key) => { const row = entryRow(s, key); return `${key}:${row.source}:${row.source_ref}:${row.writer_case}:${row.kind}`; })),
    json(['ia-one:audit:run-a:unresolved:defect', 'inv-one:operator:null:none:null', 'mix-one:operator:null:none:enhancement']), '...an audit issue entry takes source audit and its run, and a plans/ entry source operator');
  const revision = rows(s.root, 'SELECT r.* FROM entry_revision r WHERE r.entry_id = ?', one.entry_id)[0] ?? {};
  eq(json([revision.n, revision.title, revision.actor, bodyOf(s, revision.what_body_id), bodyOf(s, revision.fix_body_id), bodyOf(s, revision.evidence_body_id),
    revision.options_body_id, revision.import_source_id === one.import_source_id, revision.created_at]),
  json([1, 'Title of wb-one', 'tool', 'What of wb-one.', 'One fix.', 'One evidence.', null, true, out.now]), '...revision 1 by the actor tool with its title and texts');
  eq(json(triageOf(s, 'wb-one')), json(['First triage.', 'Second triage.']), '...one triage note per **Triage:** section in file order');
  eq(json(rows(s.root, 'SELECT actor, import_source_id FROM entry_note WHERE entry_id = ?', one.entry_id).map((n) => `${n.actor}:${n.import_source_id === one.import_source_id}`)),
    json(['operator:true', 'operator:true']), '...each of the actor operator from the text\'s source row');
  eq(`${fileOf(s, 'wb-one')}|${fileOf(s, 'wb-two')}`, 'tools/one.mjs:12:-|E:/abs/two.mjs:-:-', '...an entry_file at position 1 for each - file: value');
  eq(json(rows(s.root, 'SELECT block_id, origin_case, origin_text, source_ordinal FROM entry_origin WHERE entry_id = ? ORDER BY entry_origin_id', one.entry_id)),
    json([{ block_id: null, origin_case: 'none', origin_text: 'plans/x.md#blk', source_ordinal: lineIn(wText, '- origin:') },
      { block_id: null, origin_case: 'none', origin_text: 'a free origin', source_ordinal: lineIn(wText, '- origin:') }]),
    '...one unlinked entry_origin per - origin: value');
  eq(json(revisionEntriesOf(s, 'backlog/app/w', 1)), json(['wb:1:wb-one@1', 'wb:2:wb-two@1']), '...and one revision_entry in revision 1 at its block and position');
  eq(rows(s.root, 'SELECT count(*) AS n FROM entry_link')[0].n, 0, '...and no entry_link row');
  eq(json(eventsSince(s, since, out.now)), json([
    'backlog/app/w.state:->draft', 'wb.status:->todo',
    ...insertEvents('wb-one', 'wb', 'backlog/app/w', { status: 'needs-attention', kind: 'defect', severity: 'high', held: 'unresolved', closed: 'unresolved' }),
    ...insertEvents('wb-two', 'wb', 'backlog/app/w'),
    'plans/inv.state:->draft', 'inv.status:->blocked', ...insertEvents('inv-one', 'inv', 'plans/inv'),
    'plans/mixed.state:->draft', 'feat.status:->todo', 'mix.status:->todo', ...insertEvents('mix-one', 'mix', 'plans/mixed', { kind: 'enhancement' }),
    'runs/run-a/issues/unit.state:->draft', 'unit.status:->todo', ...insertEvents('ia-one', 'unit', 'runs/run-a/issues/unit', { kind: 'defect', severity: 'medium' }),
  ]), 'one event per plan state, block status and covered entry field that is not null');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'new plans');
  writeAt(s.root, 'backlog/app/w.md', fixText('wb', [wOne, entryText('wb-two', { keys: ['category: unfinished'] })], { title: 'backlog from block w1 of run run-w', status: 'todo' }));
  eq(json(pass(s).lines), '[]', 'a text with no unfit line and no absolute path gives no line');
  writeAt(s.root, 'backlog/app/w.md', wText);
  eq(json(pass(s).lines), json(out.lines), '...and the earlier text, when it returns, gives its lines again');
  settles(s, 'a returned text');
}

section('the cases of a file against its plan row: refused, no decision line, store plan, no project, two projects, same text and changed text, each line on its first text and again when that text returns');
{
  const s = storeRoot();
  const good = (id) => fixText(id, [entryText(`${id}-one`)]);
  const texts = {
    imp: good('imp'), ch: good('ch'), r1: good('r1'), nd1: good('nd1'),
  };
  for (const [name, text] of Object.entries(texts)) writeAt(s.root, `backlog/app/${name}.md`, text);
  importRoot(s, Object.keys(texts).map((name) => `backlog/app/${name}`));
  const imported = ['backlog/app/r1', 'backlog/app/nd1'];
  const importedRows = planRowsOf(s, imported);
  const refused = (id, title = 'Fix') => `${fixText(id, [entryText(`${id}-one`, { title })])}## Plan bad-header\n\nText.\n`;
  const noDecision = (id, title = 'Fix') => fixText(id, [entryText(`${id}-one`, { decision: null, title })]);
  const noWhat = (id, title = 'Fix') => fixText(id, [entryText(`${id}-one`, { what: null, more: ['**Fix:** Only a fix.'], title })]);
  const cases = {
    'backlog/app/nd1.md': noDecision('nd1'), 'backlog/app/nd2.md': noWhat('nd2'), 'backlog/app/nd3.md': noDecision('nd3'), 'backlog/app/np.md': good('np'), 'backlog/app/r1.md': refused('r1'),
    'backlog/app/r2.md': refused('r2'), 'backlog/app/two.md': good('two'), 'plans/store.md': fixText('st', [entryText('st-one')]),
  };
  const alternates = {
    'backlog/app/nd1.md': noDecision('nd1', 'Other'), 'backlog/app/nd2.md': noWhat('nd2', 'Other'), 'backlog/app/nd3.md': noDecision('nd3', 'Other'), 'backlog/app/np.md': fixText('np', [entryText('np-one', { title: 'Other' })]),
    'backlog/app/r1.md': refused('r1', 'Other'), 'backlog/app/r2.md': refused('r2', 'Other'), 'backlog/app/two.md': fixText('two', [entryText('two-one', { title: 'Other' })]),
    'plans/store.md': fixText('st', [entryText('st-one', { title: 'Other' })]),
  };
  for (const [rel, text] of Object.entries(cases)) writeAt(s.root, rel, text);
  writeAt(s.root, 'backlog/app/ch.md', fixText('ch', [entryText('ch-one', { title: 'Changed title' })]));
  raw(s.root, (db) => db.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, source, writer_case, created_at) VALUES (1, 'plans/store', 'authored', 'draft', ?, 'store', 'none', ?)")
    .run(`${s.root}/plans/store.md`, T));
  s.projectsOf = (conn, file) => ({ 'backlog/app/np.md': [], 'backlog/app/two.md': [2, 1] })[file.rel] ?? [1];
  const at = (rel) => `entry ${s.root}/${rel}`;
  const sourceCount = rows(s.root, 'SELECT count(*) AS n FROM import_source')[0].n;
  const out = pass(s);
  const want = [
    `${at('backlog/app/nd1.md')}: entry nd1-one has no decision line, so the load leaves the file's rows as they are`,
    `${at('backlog/app/nd2.md')}: entry nd2-one has no What text, so the load leaves the file's rows as they are`,
    `${at('backlog/app/nd3.md')}: entry nd3-one has no decision line, so the load leaves the file's rows as they are`,
    `${at('backlog/app/np.md')}: the file belongs to no project, so the load leaves it out`,
    `${at('backlog/app/r1.md')}: the parser refuses the file, so the load leaves its rows as they are: `,
    `${at('backlog/app/r2.md')}: the parser refuses the file, so the load leaves its rows as they are: `,
    `${at('backlog/app/two.md')}: the file belongs to the projects ${REPO} and ${OTHER}, so the load leaves it out`,
    `${at('plans/store.md')}: the store holds the file as a store plan, which holds no fix block, so the load leaves it out`,
  ];
  const fits = (lines) => lines.length === want.length && want.every((line, i) => (line.endsWith(': ') ? lines[i].startsWith(line) : lines[i] === line));
  ok(fits(out.lines), `each left-out case gives its one file line on its first text, in the order of the paths, and the same text and the changed text give none (${out.lines.join(' | ')})`);
  ok(planRowsOf(s, imported) === importedRows, '...a refused file and a file with an entry with no decision line keep the rows of their plan');
  eq(rows(s.root, "SELECT count(*) AS n FROM plan WHERE name IN ('backlog/app/nd2', 'backlog/app/nd3', 'backlog/app/np', 'backlog/app/r2', 'backlog/app/two')")[0].n, 0,
    '...each other left-out file gets no plan row');
  eq(rows(s.root, "SELECT count(*) AS n FROM block b JOIN plan p USING (plan_id) WHERE p.name = 'plans/store'")[0].n, 0, '...a store plan\'s file gets no block, revision or entry');
  eq(rows(s.root, "SELECT count(*) AS n FROM import_source WHERE importer_version = 'entry-load-1'")[0].n, 9, '...and each new text, the changed one included, gets one source row of entry-load-1');
  eq(rows(s.root, 'SELECT count(*) AS n FROM import_source')[0].n - sourceCount, 9, '...and the same text gets none');
  eq(json(rows(s.root, "SELECT v.rev, v.kind FROM plan_revision v JOIN plan p USING (plan_id) WHERE p.name = 'backlog/app/imp'")), json([{ rev: 1, kind: 'draft' }]),
    'a file whose text equals its newest revision writes no revision');
  eq(json(revisionsOf(s, 'ch-one')), json(['1:Title of ch-one:import', '2:Changed title:tool']), 'a changed file writes its entry\'s new revision');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'the left-out cases');
  for (const [rel, text] of Object.entries(alternates)) writeAt(s.root, rel, text);
  const other = pass(s);
  ok(fits(other.lines), `another text of each case gives its line again (${other.lines.join(' | ')})`);
  for (const [rel, text] of Object.entries(cases)) writeAt(s.root, rel, text);
  const back = pass(s);
  ok(fits(back.lines), `a text that returns to the earlier text gives its line again (${back.lines.join(' | ')})`);
  ok(planRowsOf(s, imported) === importedRows, '...and the refused files\' rows still keep their values');
  settles(s, 'the returned texts');
}

section('a text first left out for its project gives its unfit lines on the pass that writes its plan');
{
  const s = storeRoot();
  const rel = 'backlog/app/sl.md';
  const text = fixText('sl', [entryText('sl-one', { lead: 'A stray line.' })]);
  writeAt(s.root, rel, text);
  const filePath = `${s.root}/${rel}`;
  const unfit = `entry ${filePath}: line ${lineIn(text, 'A stray line.')}: entry sl-one holds a line under no marker`;
  eq(json(pass(s, { projectsOf: () => [] }).lines), json([`entry ${filePath}: the file belongs to no project, so the load leaves it out`]),
    'a new text left out for its project gives its project line alone');
  eq(json(pass(s, { projectsOf: () => [2, 1] }).lines), '[]', '...and the same text left out for two projects gives no line');
  const written = pass(s);
  eq(json(written.lines), json([unfit]), 'the pass that writes the plan of that text gives its unfit lines');
  eq(json(entriesOf(s)), json(['backlog/app/sl:sl:sl-one']), '...and writes its entry');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'a text first left out for its project');
}

section('a changed file: a gained block, a block status, a moved entry, a dropped block and a changed text, in a revision of kind amended');
{
  const s = storeRoot();
  const rel = 'plans/inv.md';
  const first = `${fixText('f1', [entryText('e1'), entryText('e2')])}${fixText('f2', [entryText('e3')], { status: 'blocked' })}${fixText('f9', [entryText('e9')])}`;
  writeAt(s.root, rel, first);
  pass(s);
  const changed = `synced: ${iso(T + 5_000)}\n\n${fixText('f1', [entryText('e1', { what: 'A changed what.' })], { status: 'done' })}${fixText('f9', [entryText('e2'), entryText('e9')])}${fixText('f3', [entryText('e4')])}`;
  writeAt(s.root, rel, changed);
  const since = lastEvent(s);
  const out = pass(s);
  eq(json(out.lines), json([`entry ${s.root}/${rel}: entry e3: the entry left the file, so its row of key e3 is marked gone`]), 'the entry of the dropped block is marked gone with its entry line');
  eq(json(eventsSince(s, since, out.now)), json([
    'f1.status:todo>done', 'f3.status:->todo', 'e2.block_id:f1>f9', ...insertEvents('e4', 'f3', 'plans/inv'), `e3.gone_at:->${out.now}`,
  ]), 'events for the block status it changes, the block it inserts, the moved entry\'s block, the new entry and the gone mark, and none for the plan state');
  eq(json(rows(s.root, "SELECT b.key, b.status FROM block b JOIN plan p USING (plan_id) WHERE p.name = 'plans/inv' ORDER BY b.block_id").map((b) => `${b.key}:${b.status}`)),
    json(['f1:done', 'f2:blocked', 'f9:todo', 'f3:todo']), 'the gained block gets a row with its status, and the dropped block keeps its row and its last status');
  const revision = rows(s.root, `SELECT v.*, a.entry_count, p.state, p.file_synced_at, (SELECT text FROM document_body WHERE body_id = p.working_body_id) AS body
    FROM plan_revision v JOIN plan p USING (plan_id) JOIN api_v1_plan_revision a ON a.plan_revision_id = v.plan_revision_id WHERE p.name = 'plans/inv' AND v.rev = 2`)[0] ?? {};
  eq(json([revision.kind, revision.loaded_by, revision.source_sha256, revision.entry_count, revision.state, revision.file_synced_at, revision.body === changed]),
    json(['amended', 'tool', sha(changed), 4, 'draft', T + 5_000, true]), 'revision 2 of kind amended by tool, its entry count, the plan state unchanged, file_synced_at and working_body_id set');
  eq(json(rows(s.root, `SELECT b.key, br.position FROM block_revision br JOIN block b USING (block_id) JOIN plan_revision v USING (plan_revision_id)
    WHERE v.rev = 2 ORDER BY br.position`).map((b) => `${b.position}:${b.key}`)), json(['1:f1', '2:f9', '3:f3']), '...one block revision per block of the file');
  eq(json(revisionEntriesOf(s, 'plans/inv', 2)), json(['f1:1:e1@2', 'f3:1:e4@1', 'f9:1:e2@1', 'f9:2:e9@1']), '...one revision_entry per entry at its newest revision, its block and its position');
  eq(json(revisionsOf(s, 'e1')), json(['1:Title of e1:tool', '2:Title of e1:tool']), '...after the changed text\'s new revision');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'a changed file');
  const unsynced = changed.replace(/^synced: .*\n\n/, '');
  writeAt(s.root, rel, unsynced);
  pass(s);
  eq(rows(s.root, "SELECT file_synced_at FROM plan WHERE name = 'plans/inv'")[0]?.file_synced_at, null, 'a changed file with no synced: value clears file_synced_at');
  eq(rows(s.root, "SELECT count(*) AS n FROM plan_revision v JOIN plan p USING (plan_id) WHERE p.name = 'plans/inv'")[0].n, 3, '...in its next revision');
  settles(s, 'a cleared synced: value');
}

section('an entry against the rows of its plan: an added entry, each compared column, a text, a file path, the triage notes, a gone mark and a return');
{
  const s = storeRoot();
  const rel = 'backlog/app/c.md';
  const filePath = `${s.root}/${rel}`;
  const KEYS = ['status: open', 'severity: low', 'category: correctness', 'size: small', 'file: tools/a.mjs:1'];
  const cOne = (over = {}) => entryText('c-one', { keys: KEYS, more: ['**Triage:** A.', '**Triage:** B.'], ...over });
  const write = (entries, extra = []) => writeAt(s.root, rel, `${fixText('cb', entries)}${fixText('cc', ['c-three', ...extra].map((id) => entryText(id)))}`);
  const step = (name, entries, extra, wantEvents, wantLines = []) => {
    write(entries, extra);
    const since = lastEvent(s);
    const out = pass(s);
    eq(json(out.lines), json(wantLines), `${name}: its lines`);
    eq(json(eventsSince(s, since, out.now)), json(wantEvents(out.now)), `${name}: its events`);
    eq(checkText(s.root), '', `${name}: the store passes check`);
    settles(s, name);
    return out;
  };
  write([cOne(), entryText('c-two')]);
  pass(s);
  step('an added entry', [cOne(), entryText('c-two'), entryText('c-four')], [], () => insertEvents('c-four', 'cb', 'backlog/app/c'));
  eq(json(entriesOf(s)), json(['backlog/app/c:cb:c-one', 'backlog/app/c:cb:c-two', 'backlog/app/c:cc:c-three', 'backlog/app/c:cb:c-four']), '...the added entry gets a row of its block');
  const COLUMNS = ['status: fixed', 'decision: NEEDS_USER', 'severity: medium', 'category: comment', 'size: large', 'lens: errors', 'theme: paths', 'loc: 7', 'branch: b'];
  step('each compared column', [entryText('c-one', { keys: [...COLUMNS, 'ledger: x.md', 'file: tools/a.mjs:1'], decision: null, more: ['**Triage:** A.', '**Triage:** B.'] }), entryText('c-four')],
    ['c-two'], () => ['c-one.status:open>fixed', 'c-one.decision:ACTIONABLE>NEEDS_USER', 'c-one.kind:defect>cleanup', 'c-one.severity:low>medium', 'c-two.block_id:cb>cc']);
  const changed = entryRow(s, 'c-one');
  eq(json([changed.status, changed.decision, changed.kind, changed.severity, changed.size, changed.lens, changed.theme, changed.loc, changed.branch, changed.keys_json]),
    json(['fixed', 'NEEDS_USER', 'cleanup', 'medium', 'large', 'errors', 'paths', 7, 'b', '{"category":"comment","ledger":"x.md"}']),
    '...each compared column that differs is set, an event for each covered one and none for size, lens, theme, loc, branch and keys_json, and a moved entry takes its new block');
  const placeholder = entryText('c-four', { what: planEdit.PLACEHOLDER });
  step('a placeholder', [cOne(), placeholder], ['c-two'], () => ['c-one.status:fixed>open', 'c-one.decision:NEEDS_USER>ACTIONABLE', 'c-one.kind:cleanup>defect', 'c-one.severity:medium>low']);
  eq(`${entryRow(s, 'c-four').is_placeholder}|${json(revisionsOf(s, 'c-four'))}`, `1|${json(['1:Title of c-four:tool', '2:Title of c-four:tool'])}`, '...is_placeholder is set, with no event, and the changed What text gives one new revision');
  step('a changed title and Fix text', [cOne({ title: 'New title', more: ['**Fix:** A fix.', '**Triage:** A.', '**Triage:** B.'] }), placeholder], ['c-two'], () => []);
  const newest = rows(s.root, 'SELECT r.* FROM entry_revision r JOIN entry e USING (entry_id) WHERE e.key = ? ORDER BY r.n DESC LIMIT 1', 'c-one')[0] ?? {};
  eq(json([newest.n, newest.title, newest.actor, bodyOf(s, newest.fix_body_id), bodyOf(s, newest.what_body_id)]), json([2, 'New title', 'tool', 'A fix.', 'What of c-one.']),
    '...a changed title or text writes one next entry_revision by the actor tool');
  step('a changed file path', [cOne({ keys: KEYS.map((key) => key.replace('tools/a.mjs:1', 'tools/b.mjs:3-9')) }), placeholder], ['c-two'], () => []);
  eq(fileOf(s, 'c-one'), 'tools/b.mjs:3:9', '...a changed - file: value replaces entry_file position 1');
  step('a removed file path', [cOne({ keys: KEYS.slice(0, -1) }), placeholder], ['c-two'], () => []);
  eq(fileOf(s, 'c-one'), '', '...and a removed - file: line removes it');
  for (const [name, triage] of [['added triage', ['A.', 'B.', 'C.']], ['edited triage', ['A.', 'B2.', 'C.']], ['reordered triage', ['C.', 'A.', 'B2.']], ['removed triage', []]]) {
    step(name, [cOne({ keys: KEYS.slice(0, -1), more: triage.map((text) => `**Triage:** ${text}`) }), placeholder], ['c-two'], () => []);
    eq(json(triageOf(s, 'c-one')), json(triage), `...${name}: the triage notes hold the file's texts in file order`);
  }
  const kept = [cOne({ keys: KEYS.slice(0, -1), more: [] }), placeholder];
  step('a removed entry', kept, [], (now) => [`c-two.gone_at:->${now}`], [`entry ${filePath}: entry c-two: the entry left the file, so its row of key c-two is marked gone`]);
  eq(entryRow(s, 'c-two').gone_at === null, false, '...its row is marked gone and keeps its key');
  const goneAt = entryRow(s, 'c-two').gone_at;
  step('a returned entry', kept, ['c-two'], () => [`c-two.gone_at:${goneAt}>-`], [`entry ${filePath}: entry c-two: the entry stands in the file again, so its row of key c-two is no longer gone`]);
  eq(json(entriesOf(s).filter((label) => label.includes('c-two'))), json(['backlog/app/c:cc:c-two']), '...the returned entry takes its row again and no new row');
  const goneAgain = step('a removed entry again', kept, [], (now) => [`c-two.gone_at:->${now}`], [`entry ${filePath}: entry c-two: the entry left the file, so its row of key c-two is marked gone`]);
  write(kept, ['c-two']);
  writeAt(s.root, rel, readFileSync(filePath, 'utf8').replace('### [c-two] Title of c-two\n', '### [c-two] Title of c-two\n- status: fixed\n'));
  const since = lastEvent(s);
  const back = pass(s);
  eq(json(back.lines), json([`entry ${filePath}: entry c-two: the entry stands in the file again, so its row of key c-two is no longer gone`]), 'an entry that returns with a changed status gives its return line');
  eq(json(eventsSince(s, since, back.now)), json([`c-two.gone_at:${goneAgain.now}>-`, 'c-two.status:open>fixed']), '...then compares as the other rows, with the status event');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'a return with a changed status');
}

section('the key of a new row: a heading id another file of the project holds, a mint against a gone key and its return, and a retired key a new row takes');
{
  const s = storeRoot();
  const a = 'backlog/app/a.md';
  const b = 'backlog/app/b.md';
  writeAt(s.root, a, fixText('fa', [entryText('y'), entryText('x')]));
  pass(s);
  writeAt(s.root, b, fixText('fb', [entryText('y')]));
  const minted = pass(s);
  eq(json(minted.lines), json([`entry ${s.root}/${b}: entry y: another entry of the project holds the key y, so the row takes the key y-dup-2`]),
    'a heading id that a row of another file of the project holds mints -dup-2 with its entry line');
  eq(json(entriesOf(s)), json(['backlog/app/a:fa:y', 'backlog/app/a:fa:x', 'backlog/app/b:fb:y-dup-2<y']), '...and the row keeps the heading id as original_key');
  settles(s, 'a minted key');
  writeAt(s.root, a, fixText('fa', [entryText('y')]));
  pass(s);
  writeAt(s.root, b, fixText('fb', [entryText('y'), entryText('x')]));
  const againstGone = pass(s);
  eq(json(againstGone.lines), json([`entry ${s.root}/${b}: entry x: another entry of the project holds the key x, so the row takes the key x-dup-2`]),
    'a gone row keeps its key, so a heading id it holds mints -dup-2');
  writeAt(s.root, a, fixText('fa', [entryText('y'), entryText('x')]));
  const returned = pass(s);
  eq(json(returned.lines), json([`entry ${s.root}/${a}: entry x: the entry stands in the file again, so its row of key x is no longer gone`]), '...and the gone row returns to its own key with no collision');
  eq(json(entriesOf(s)), json(['backlog/app/a:fa:y', 'backlog/app/a:fa:x', 'backlog/app/b:fb:y-dup-2<y', 'backlog/app/b:fb:x-dup-2<x']), '...so each heading id matches the row of its own plan');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'a return against a minted key');
  raw(s.root, (db) => {
    const runId = db.prepare("INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, 'run-r', 'run-r', ?) RETURNING run_id").get(T).run_id;
    const launchId = db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, 1, 'develop-cycle', 'unreserved', ?) RETURNING launch_id").get(runId, T).launch_id;
    const entryId = db.prepare("SELECT entry_id FROM entry WHERE key = 'x'").get().entry_id;
    db.prepare('UPDATE entry SET retired_at_launch_id = ? WHERE entry_id = ?').run(launchId, entryId);
    db.prepare("INSERT INTO status_event(at, effective_at, subject_table, subject_id, field, old_value, new_value, actor) VALUES (?, ?, 'entry', ?, 'retired_at_launch_id', NULL, ?, 'operator')")
      .run(T, T, entryId, String(launchId));
  });
  const retiredRow = json(rows(s.root, "SELECT * FROM entry WHERE key = 'x'"));
  writeAt(s.root, a, fixText('fa', [entryText('y'), entryText('x', { title: 'Back' })]));
  const since = lastEvent(s);
  const taken = pass(s);
  eq(json(taken.lines), '[]', 'an entry whose row a launch retired takes the freed key with no line');
  eq(json(entriesOf(s)), json(['backlog/app/a:fa:y', 'backlog/app/a:fa:x retired', 'backlog/app/b:fb:y-dup-2<y', 'backlog/app/b:fb:x-dup-2<x', 'backlog/app/a:fa:x']),
    '...in a new row, and the retired row takes no part');
  eq(json(rows(s.root, "SELECT * FROM entry WHERE key = 'x' AND retired_at_launch_id IS NOT NULL")), retiredRow, '...and keeps its values');
  eq(json(eventsSince(s, since, taken.now)), json(insertEvents('x', 'fa', 'backlog/app/a')), '...with the new row\'s events');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'a retired key taken');
  raw(s.root, (db) => {
    const launchId = db.prepare('SELECT launch_id FROM launch').get().launch_id;
    const entryId = db.prepare("SELECT e.entry_id FROM entry e JOIN plan p USING (plan_id) WHERE p.name = 'backlog/app/a' AND e.key = 'y'").get().entry_id;
    db.prepare('UPDATE entry SET retired_at_launch_id = ? WHERE entry_id = ?').run(launchId, entryId);
    db.prepare("INSERT INTO status_event(at, effective_at, subject_table, subject_id, field, old_value, new_value, actor) VALUES (?, ?, 'entry', ?, 'retired_at_launch_id', NULL, ?, 'operator')")
      .run(T, T, entryId, String(launchId));
  });
  const revisionCount = () => rows(s.root, "SELECT count(*) AS n FROM plan_revision v JOIN plan p USING (plan_id) WHERE p.name = 'backlog/app/a'")[0].n;
  const revisionsBefore = revisionCount();
  const sameSince = lastEvent(s);
  const same = pass(s);
  eq(json(same.lines), '[]', 'a file whose text equals its newest revision compares its entries: an entry whose row a launch retired gives no line');
  eq(json(entriesOf(s)), json(['backlog/app/a:fa:y retired', 'backlog/app/a:fa:x retired', 'backlog/app/b:fb:y-dup-2<y', 'backlog/app/b:fb:x-dup-2<x', 'backlog/app/a:fa:x',
    'backlog/app/a:fa:y']), '...and gets a new row');
  eq(json(eventsSince(s, sameSince, same.now)), json(insertEvents('y', 'fa', 'backlog/app/a')), '...with the new row\'s events');
  eq(revisionCount(), revisionsBefore, '...and the plan gets no revision');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'a retired row of an unchanged file');
}

section('the transaction: two passes that interleave between two files, a file whose transaction fails, a file gone or changed before its transaction, and a busy store');
{
  const s = storeRoot();
  writeAt(s.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one')]));
  writeAt(s.root, 'backlog/app/b.md', fixText('fb', [entryText('b-one')]));
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  let inner = null;
  let outer = null;
  try {
    outer = pass(s, { conn: seamed(conn, () => { inner = pass(s); }) });
  } finally {
    conn.close();
  }
  eq(json(rows(s.root, 'SELECT name FROM plan ORDER BY plan_id').map((row) => row.name)), json(['backlog/app/a', 'backlog/app/b']),
    'a pass that another pass interleaves between its two files finds the plan row the other committed and writes no second plan row');
  eq(`${json(inner?.lines)}|${json(outer?.lines)}`, '[]|[]', '...and neither pass gives a line');
  eq(rows(s.root, 'SELECT count(*) AS n FROM entry')[0].n, 2, '...and no second entry row');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'interleaved passes');

  const f = storeRoot();
  const failing = fixText('fb', [entryText('b-one', { lead: 'A stray line.' })]);
  writeAt(f.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one')]));
  writeAt(f.root, 'backlog/app/b.md', failing);
  writeAt(f.root, 'backlog/app/c.md', fixText('fc', [entryText('c-one')]));
  raw(f.root, (db) => db.exec("CREATE TRIGGER test_refusal BEFORE INSERT ON plan WHEN NEW.name = 'backlog/app/b' BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"));
  const failed = pass(f);
  const bPath = `${f.root}/backlog/app/b.md`;
  ok(failed.lines.length === 1 && failed.lines[0].startsWith(`entry ${bPath}: the load wrote nothing for the file, and the next pass tries again: `) && failed.lines[0].includes('refused by the test'),
    `a file whose transaction fails gives its file line with the cause and no other line of that file (${failed.lines.join(' | ')})`);
  eq(json(rows(f.root, 'SELECT name FROM plan ORDER BY name').map((row) => row.name)), json(['backlog/app/a', 'backlog/app/c']), '...and the files around it load');
  eq(sourcesOf(f, bPath).length, 0, '...and its source row rolls back with it');
  const failedAgain = pass(f);
  eq(json(failedAgain.lines), json(failed.lines), '...and gives its file line on each pass');
  raw(f.root, (db) => db.exec('DROP TRIGGER test_refusal'));
  const loaded = pass(f);
  eq(json(loaded.lines), json([`entry ${bPath}: line ${lineIn(failing, 'A stray line.')}: entry b-one holds a line under no marker`]), 'the next pass after the cause is gone loads the failed file, with its lines');
  eq(rows(f.root, "SELECT count(*) AS n FROM plan WHERE name = 'backlog/app/b'")[0].n, 1, '...and writes its plan');
  settles(f, 'a failed file loaded');

  for (const [name, change, want] of [
    ['a file gone before its transaction', (file) => rmSync(file), () => []],
    ['a file that holds no fix block when its transaction reads it', (file) => writeFileSync(file, '# No blocks\n'), () => []],
    ['a file of no UTF-8 text when its transaction reads it', (file) => writeFileSync(file, Buffer.from([0xc3, 0x28])),
      (file) => [`entry ${file}: the load wrote nothing for the file, and the next pass tries again: the file is no UTF-8 text`]],
  ]) {
    const g = storeRoot();
    const file = writeAt(g.root, 'backlog/app/b.md', fixText('fb', [entryText('b-one')]));
    writeAt(g.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one')]));
    const gConn = admin.openCheckedStore(g.root, storeDb.STORE_SCHEMA);
    let out = null;
    try { out = pass(g, { conn: seamed(gConn, () => change(file)) }); } finally { gConn.close(); }
    eq(json(out.lines), json(want(file)), `${name}: ${want(file).length === 0 ? 'writes nothing and gives no line' : 'rolls back with its file line'}`);
    eq(json(rows(g.root, 'SELECT name FROM plan ORDER BY name').map((row) => row.name)), json(['backlog/app/a']), `${name}: ...and the file gets no row`);
    eq(sourcesOf(g, file).length, 0, `${name}: ...and no source row`);
  }

  const u = storeRoot();
  const uFile = writeAt(u.root, 'backlog/app/b.md', fixText('fb', [entryText('b-one')]));
  writeAt(u.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one')]));
  const uConn = admin.openCheckedStore(u.root, storeDb.STORE_SCHEMA);
  let denied = false;
  let uOut = null;
  try {
    uOut = pass(u, { conn: seamed(uConn, () => { denied = denyRead(uFile); }) });
  } finally {
    uConn.close();
    if (denied) allowRead(uFile);
  }
  let readableAfter = true;
  if (denied) denyRead(uFile);
  try { readFileSync(uFile); } catch { readableAfter = false; }
  if (denied) allowRead(uFile);
  if (!denied || readableAfter) {
    ok(true, 'skipped: this platform or user makes no unreadable file');
  } else {
    ok(uOut.lines.length === 1 && uOut.lines[0].startsWith(`entry ${uFile}: the load wrote nothing for the file, and the next pass tries again: `),
      `a file its transaction cannot read rolls back with its file line (${uOut.lines.join(' | ')})`);
    eq(rows(u.root, "SELECT count(*) AS n FROM plan WHERE name = 'backlog/app/b'")[0].n, 0, '...and gets no row');
  }

  const busy = storeRoot();
  mkdirSync(`${busy.root}/backlog/app`, { recursive: true });
  writeFileSync(`${busy.root}/backlog/app/a.md`, Buffer.from([0xff, 0xfe, 0x00]));
  writeAt(busy.root, 'backlog/app/b.md', fixText('fb', [entryText('b-one')]));
  const before = allRows(busy.root);
  const busyConn = admin.openCheckedStore(busy.root, storeDb.STORE_SCHEMA);
  const lock = new DatabaseSync(join(busy.root, 'aipg-store.db'));
  busyConn.exec('PRAGMA busy_timeout = 0');
  lock.exec('BEGIN IMMEDIATE');
  let err = null;
  try { importer.loadEntryFiles(busyConn, { root: busy.root, now: clock += 1_000, projectsOf: firstProject }); } catch (caught) { err = caught; } finally { lock.exec('ROLLBACK'); lock.close(); busyConn.close(); }
  eq(err?.code, 'STORE_BUSY', 'a busy store throws the busy StoreError');
  eq(json(err?.lines), json([`entry ${busy.root}/backlog/app/a.md: the file is no UTF-8 text, so the load left it out`]), '...whose lines hold the lines given before it');
  ok(allRows(busy.root) === before, '...and writes nothing');
}

section('the candidates: a file of no UTF-8 text and one that cannot be read give their file line on each pass, and a file under plans/ that does not parse or holds no fix block gives none');
{
  const s = storeRoot();
  writeAt(s.root, 'backlog/app/n.md', fixText('fn', [entryText('n-one')]));
  pass(s);
  const held = planRowsOf(s, ['backlog/app/n']);
  writeFileSync(`${s.root}/backlog/app/n.md`, Buffer.from([0xc3, 0x28]));
  writeAt(s.root, 'plans/broken.md', `${fixText('pb', [entryText('pb-one')])}## Plan bad-header\n\nText.\n`);
  writeAt(s.root, 'plans/feature.md', block('feat'));
  writeAt(s.root, 'runs/run-a/issues/clean.md', '---\nunit: clean unit\n---\n\nNo findings.\n');
  writeAt(s.root, 'backlog/app/empty.md', '# No blocks\n');
  const notText = [`entry ${s.root}/backlog/app/n.md: the file is no UTF-8 text, so the load left it out`];
  const out = pass(s);
  eq(json(out.lines), json(notText), 'a candidate of no UTF-8 text gives its file line, and a file under plans/ that does not parse, one with no fix block, a clean marker and a backlog file with no block give none');
  ok(planRowsOf(s, ['backlog/app/n']) === held, '...and the file of no UTF-8 text keeps its rows');
  eq(rows(s.root, 'SELECT count(*) AS n FROM plan')[0].n, 1, '...and no other file gets a plan row');
  settles(s, 'a file of no UTF-8 text', notText);
  writeAt(s.root, 'backlog/app/n.md', fixText('fn', [entryText('n-one')]));
  const unreadable = `${s.root}/backlog/app/n.md`;
  const denied = denyRead(unreadable);
  let readable = true;
  try { readFileSync(unreadable); } catch { readable = false; }
  if (!denied || readable) {
    ok(true, 'skipped: this platform or user makes no unreadable file');
    if (denied) allowRead(unreadable);
  } else {
    let lines = [];
    let again = [];
    try { lines = pass(s).lines; again = pass(s).lines; } finally { allowRead(unreadable); }
    ok(lines.length === 1 && lines[0].startsWith(`entry ${unreadable}: the file cannot be read, so the load left it out: `), `a file that cannot be read gives one file line (${lines.join(' | ')})`);
    eq(json(again), json(lines), '...on each pass');
    ok(planRowsOf(s, ['backlog/app/n']) === held, '...and keeps its rows');
  }
}

section('the root: a root named through a link gives the rows of its real path, a pass by the other spelling writes nothing, and a root that cannot be listed gives one line');
{
  const files = (s) => {
    writeAt(s.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one', { keys: ['file: tools/a.mjs:2'] })]));
    writeAt(s.root, 'runs/run-a/issues/u.md', fixText('fu', [entryText('u-one')]));
  };
  const real = storeRoot();
  const linked = storeRoot();
  files(real);
  files(linked);
  const link = `${tempFolder()}/linked`;
  symlinkSync(linked.root, link, 'junction');
  const now = (clock += 1_000);
  pass(real, { now });
  pass(linked, { now, root: link });
  // storeBody dates a body by the clock, so a body is compared without its created_at.
  const columnsOf = (table) => (table === 'document_body' ? 'body_id, sha256, bytes, text' : '*');
  const loadRows = (root) => raw(root, (db) => LOAD_TABLES.map((table) => `${table}: ${db.prepare(`SELECT ${columnsOf(table)} FROM ${table}`).all()
    .map((r) => json(r)).sort().join(' | ')}`).join('\n')).replaceAll(root, '<root>');
  eq(loadRows(linked.root), loadRows(real.root), 'a root named through a link gives the rows of its real path');
  eq(rows(linked.root, 'SELECT working_path FROM plan ORDER BY name')[0]?.working_path, `${linked.root}/backlog/app/a.md`, '...each working_path in canonical form');
  settles(linked, 'the real path after a pass through a link');
  const before = allRows(real.root);
  const relinked = `${tempFolder()}/relinked`;
  symlinkSync(real.root, relinked, 'junction');
  eq(json(pass(real, { root: relinked }).lines), '[]', 'a pass through a link after a pass by the real path gives no line');
  if (FOLDS) eq(json(pass(real, { root: real.root.toUpperCase() }).lines), '[]', '...and so does a pass by the root in another letter case');
  ok(allRows(real.root) === before, '...and writes nothing');

  const broken = storeRoot();
  writeFileSync(`${broken.root}/plans`, 'not a folder');
  writeAt(broken.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one')]));
  const out = pass(broken);
  ok(out.lines.length === 1 && out.lines[0].startsWith(`entry ${broken.root}: the load listed no entry file, and the next pass tries again: `),
    `a root whose plans folder cannot be listed gives one line and loads no file (${out.lines.join(' | ')})`);
  eq(rows(broken.root, 'SELECT count(*) AS n FROM plan')[0].n, 0, '...and writes nothing');
  const unnamed = pass(broken, { root: null });
  eq(json(unnamed.lines), json(['entry null: the load listed no entry file, and the next pass tries again: canonicalPath takes a path as text, and got null']),
    'a root that is no path text gives the line with the root as given');
}

section('the times: a pass at a now earlier than, equal to and later than the last load leaves the text committed last as the last load, and an event takes a later newest effective time');
{
  const s = storeRoot();
  const rel = 'backlog/app/t.md';
  const filePath = `${s.root}/${rel}`;
  const textA = fixText('ft', [entryText('t-one')]);
  const textB = fixText('ft', [entryText('t-one', { title: 'B' })]);
  writeAt(s.root, rel, textA);
  const base = (clock += 100_000);
  pass(s, { now: base });
  for (const [order, offset, text] of [['earlier than', -500, textB], ['equal to', 0, textA], ['later than', 50_000, textB]]) {
    const last = Math.max(...sourcesOf(s, filePath).map((row) => row.imported_at));
    writeAt(s.root, rel, text);
    const out = pass(s, { now: last + offset });
    eq(lastLoadOf(s, filePath), sha(text), `a pass at a now ${order} the path's last load leaves its text as the last load`);
    eq(Math.max(...sourcesOf(s, filePath).map((row) => row.imported_at)), offset > 0 ? out.now : last + 1, `...at the pass's now, raised to one past the last load when that is not earlier`);
    ok(sourcesOf(s, filePath).every((row) => row.importer_version === 'entry-load-1'), '...and each source row of the file holds entry-load-1');
    eq(checkText(s.root), '', `...and the store passes check`);
    settles(s, `a pass at a now ${order} the last load`);
  }
  const imported = storeRoot();
  const later = NOW + 1_000_000;
  writeAt(imported.root, rel, fixText('ft', [entryText('t-one', { keys: ['status: open'] })]), later);
  importRoot(imported, ['backlog/app/t']);
  const importLines = pass(imported).lines;
  eq(json(importLines), '[]', 'a first pass over an imported root whose files are unchanged gives no line');
  writeAt(imported.root, rel, fixText('ft', [entryText('t-one', { keys: ['status: fixed'] })]), later);
  const since = lastEvent(imported);
  const out = pass(imported, { now: NOW + 10_000 });
  eq(json(eventsSince(imported, since, out.now, later)), json(['t-one.status:open>fixed']), 'an event of a field whose newest event, the import\'s, is dated after the pass\'s now takes that later time');
  eq(checkText(imported.root), '', '...and the store passes check');
  settles(imported, 'an event at a later time');
}

section('the sweep: a removed backlog file, a run folder moved away as the trash moves it, a clean marker, and a plans/ file and a store plan that lose their fix block mark their rows gone, and a restored file\'s rows return');
{
  const s = storeRoot();
  const at = (rel) => `${s.root}/${rel}`;
  const rmText = fixText('rm', [entryText('rm-one'), entryText('rm-two')]);
  const texts = {
    'backlog/app/keep.md': fixText('kp', [entryText('kp-one')]), 'backlog/app/rm.md': rmText, 'plans/lose.md': fixText('pl', [entryText('pl-one')]),
    'plans/sp.md': fixText('sp', [entryText('sp-one')]), 'runs/run-c/issues/c.md': fixText('ic', [entryText('ic-one')]),
    'runs/run-t/issues/u.md': fixText('iu', [entryText('iu-one')]),
  };
  for (const [rel, text] of Object.entries(texts)) writeAt(s.root, rel, text);
  pass(s);
  rmSync(at('backlog/app/rm.md'));
  renameSync(at('runs/run-t'), `${tempFolder()}/run-t`);
  writeAt(s.root, 'runs/run-c/issues/c.md', '---\nunit: clean unit\n---\n\nNo findings.\n');
  writeAt(s.root, 'plans/lose.md', block('feat'));
  writeAt(s.root, 'plans/sp.md', block('spf'));
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try {
    storeDb.withWrite(conn, (d) => storePlan.firstLoadIn(d, s.root, at('plans/sp.md'), REPO, { now: clock += 1_000 }));
  } finally {
    conn.close();
  }
  eq(rows(s.root, "SELECT source FROM plan WHERE name = 'plans/sp'")[0]?.source, 'store', 'a first load of plans/sp.md makes its plan a store plan, which keeps its entry rows');
  const since = lastEvent(s);
  const out = pass(s);
  eq(json(out.lines), json([
    goneLine(at('backlog/app/rm.md'), 'rm-one', NO_FILE), goneLine(at('backlog/app/rm.md'), 'rm-two', NO_FILE), goneLine(at('plans/lose.md'), 'pl-one', NO_FIX),
    goneLine(at('plans/sp.md'), 'sp-one', NO_FIX), goneLine(at('runs/run-c/issues/c.md'), 'ic-one', NO_FIX), goneLine(at('runs/run-t/issues/u.md'), 'iu-one', NO_FILE),
  ]), 'the sweep gives one entry line per row it marks gone, in the order of plan_id, then of entry_id, each naming its cause');
  eq(json(eventsSince(s, since, out.now)), json(['rm-one', 'rm-two', 'pl-one', 'sp-one', 'ic-one', 'iu-one'].map((key) => `${key}.gone_at:->${out.now}`)),
    '...one gone_at event per row it marks');
  eq(json(entriesOf(s)), json([
    'backlog/app/keep:kp:kp-one', 'backlog/app/rm:rm:rm-one gone', 'backlog/app/rm:rm:rm-two gone', 'plans/lose:pl:pl-one gone', 'plans/sp:sp:sp-one gone',
    'runs/run-c/issues/c:ic:ic-one gone', 'runs/run-t/issues/u:iu:iu-one gone',
  ]), '...each row of a plan whose file left or holds no fix block is gone, and the row of a loaded file stays in force');
  eq(json(rows(s.root, 'SELECT DISTINCT gone_at FROM entry WHERE gone_at IS NOT NULL').map((row) => row.gone_at)), json([out.now]), '...at the pass\'s now');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'the sweep');
  writeAt(s.root, 'backlog/app/rm.md', rmText);
  const back = pass(s);
  eq(json(back.lines), json([returnLine(at('backlog/app/rm.md'), 'rm-one'), returnLine(at('backlog/app/rm.md'), 'rm-two')]), 'a file restored with its earlier text returns its rows');
  ok(!entriesOf(s).some((label) => label.startsWith('backlog/app/rm:') && label.endsWith(' gone')), '...which are in force again');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'a restored file');
}

section('the sweep: a folder at the path and a file renamed in letter case mark their rows gone, and a plans/ file the parser refuses and a file that holds a fix block again when its visit reads it keep theirs');
{
  const s = storeRoot();
  const at = (rel) => `${s.root}/${rel}`;
  const refused = (id) => `${fixText(id, [entryText(`${id}-one`)])}## Plan bad-header\n\nText.\n`;
  const nText = fixText('fn', [entryText('n-one')]);
  writeAt(s.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one')]));
  writeAt(s.root, 'backlog/app/dir.md', fixText('fd', [entryText('d-one')]));
  writeAt(s.root, 'backlog/app/n.md', nText);
  writeAt(s.root, 'plans/case.md', fixText('pc', [entryText('pc-one')]));
  writeAt(s.root, 'plans/ref.md', fixText('pr', [entryText('pr-one')]));
  pass(s);
  rmSync(at('backlog/app/dir.md'));
  mkdirSync(at('backlog/app/dir.md'));
  writeAt(s.root, 'plans/case.md', refused('pc'));
  renameSync(at('plans/case.md'), at('plans/CASE.md'));
  writeAt(s.root, 'plans/ref.md', refused('pr'));
  writeFileSync(at('backlog/app/n.md'), Buffer.from([0xc3, 0x28]));
  const { out } = passWrapped(s, (conn) => seamed(conn, () => writeAt(s.root, 'backlog/app/n.md', nText)));
  const caseCause = FOLDS ? `the file's real path is ${at('plans/CASE.md')}` : NO_FILE;
  eq(json(out?.lines), json([notTextLine(at('backlog/app/n.md')), goneLine(at('backlog/app/dir.md'), 'd-one', NO_FILE), goneLine(at('plans/case.md'), 'pc-one', caseCause)]),
    'a folder at the path and a file renamed in letter case give their gone lines, and the kept files give none from the sweep');
  eq(json(entriesOf(s)), json([
    'backlog/app/a:fa:a-one', 'backlog/app/dir:fd:d-one gone', 'backlog/app/n:fn:n-one', 'plans/case:pc:pc-one gone', 'plans/ref:pr:pr-one',
  ]), '...a refused plans/ file and a file that the walk could not read but that holds a fix block when its visit reads it keep their rows');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'the kept and renamed files');
  const raced = passWrapped(s, (conn) => seamed(conn, () => rmSync(at('backlog/app/a.md'))));
  eq(json(raced.out?.lines), '[]', 'a file that leaves after the walk loaded it keeps its rows on that pass, since the sweep skips each path the walk loaded');
  eq(json(pass(s).lines), json([goneLine(at('backlog/app/a.md'), 'a-one', NO_FILE)]), '...and the next pass marks them gone');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('the sweep: a visit that fails rolls back with its file line on each pass, and the next visit marks its rows');
{
  const s = storeRoot();
  const at = (rel) => `${s.root}/${rel}`;
  writeAt(s.root, 'backlog/app/fa.md', fixText('fa', [entryText('fa-one')]));
  writeAt(s.root, 'backlog/app/fb.md', fixText('fb', [entryText('fb-one')]));
  pass(s);
  rmSync(at('backlog/app/fa.md'));
  rmSync(at('backlog/app/fb.md'));
  raw(s.root, (db) => db.exec("CREATE TRIGGER test_refusal BEFORE UPDATE OF gone_at ON entry WHEN NEW.key = 'fa-one' BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"));
  const since = lastEvent(s);
  const failed = pass(s);
  const failLead = `entry ${at('backlog/app/fa.md')}: the sweep wrote nothing for the file, and the next pass tries again: `;
  ok(failed.lines.length === 2 && failed.lines[0].startsWith(failLead) && failed.lines[0].includes('refused by the test') && failed.lines[1] === goneLine(at('backlog/app/fb.md'), 'fb-one', NO_FILE),
    `a visit that fails gives its file line with the cause, and the next visit marks its rows (${failed.lines.join(' | ')})`);
  eq(json(eventsSince(s, since, failed.now)), json([`fb-one.gone_at:->${failed.now}`]), '...the failed visit writes no event');
  eq(json(entriesOf(s)), json(['backlog/app/fa:fa:fa-one', 'backlog/app/fb:fb:fb-one gone']), '...and its rows stay in force');
  eq(json(pass(s).lines), json([failed.lines[0]]), '...and its file line comes again on the next pass, with no gone line');
  raw(s.root, (db) => db.exec('DROP TRIGGER test_refusal'));
  eq(json(pass(s).lines), json([goneLine(at('backlog/app/fa.md'), 'fa-one', NO_FILE)]), 'the pass after the cause is gone marks the rows of the failed visit');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'a failed visit');
}

section('the sweep: a path whose stat fails other than as absent, at a loop of links, keeps its rows and gives its file line on each pass');
{
  const s = storeRoot();
  const at = (rel) => `${s.root}/${rel}`;
  let statCode = '';
  writeAt(s.root, 'backlog/app/lp.md', fixText('fl', [entryText('l-one')]));
  pass(s);
  rmSync(at('backlog/app/lp.md'));
  // Two junctions at each other need no symlink privilege on Windows and give ELOOP to a stat on every platform.
  symlinkSync(at('backlog/app/loop-y'), at('backlog/app/lp.md'), 'junction');
  symlinkSync(at('backlog/app/lp.md'), at('backlog/app/loop-y'), 'junction');
  try { statSync(at('backlog/app/lp.md')); } catch (err) { statCode = err.code ?? ''; }
  ok(statCode !== '' && statCode !== 'ENOENT' && statCode !== 'ENOTDIR', `a stat of the looped path fails other than as absent (${statCode})`);
  const since = lastEvent(s);
  const looped = pass(s);
  const loopLead = `entry ${at('backlog/app/lp.md')}: the sweep wrote nothing for the file, and the next pass tries again: ${statCode}`;
  ok(looped.lines.length === 1 && looped.lines[0].startsWith(loopLead), `the visit gives its file line with the stat's error (${looped.lines.join(' | ')})`);
  eq(json(eventsSince(s, since, looped.now)), '[]', '...writes no event');
  eq(json(entriesOf(s)), json(['backlog/app/lp:fl:l-one']), '...and its row stays in force');
  eq(json(pass(s).lines), json(looped.lines), '...and its file line comes again on the next pass');
  rmSync(at('backlog/app/lp.md'), { recursive: true, force: true });
  rmSync(at('backlog/app/loop-y'), { recursive: true, force: true });
  eq(json(pass(s).lines), json([goneLine(at('backlog/app/lp.md'), 'l-one', NO_FILE)]), 'once the loop is removed, the pass marks the row gone');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('the first check: a plan row whose working_path lies outside the root, a sibling root that shares its prefix included, writes nothing and gives the root line on each pass');
{
  const s = storeRoot();
  const at = (rel) => `${s.root}/${rel}`;
  writeAt(s.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one')]));
  writeAt(s.root, 'backlog/app/b.md', fixText('fb', [entryText('b-one')]));
  pass(s);
  const outside = `${s.root}-sibling/plans/out.md`;
  raw(s.root, (db) => db.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, source, writer_case, created_at) VALUES (1, 'plans/out', 'authored', 'draft', ?, 'store', 'none', ?)")
    .run(outside, T));
  const outsideId = rows(s.root, "SELECT plan_id FROM plan WHERE name = 'plans/out'")[0].plan_id;
  writeAt(s.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one', { title: 'Changed' })]));
  rmSync(at('backlog/app/b.md'));
  const before = allRows(s.root);
  const rootLine = (rootPath, id, workingPath) => `entry ${rootPath}: the plan ${id} names its file at ${workingPath}, outside the root, so the pass wrote nothing, since a moved root would read as every file gone. Move the root, or point its plans/, backlog/ or runs/ link, back to where that path lies, and the next pass runs`;
  const out = pass(s);
  eq(json(out.lines), json([rootLine(s.root, outsideId, outside)]), 'a plan row outside the root gives the root line alone');
  ok(allRows(s.root) === before, '...and the pass writes nothing, neither the changed file nor the gone mark');
  eq(json(pass(s).lines), json(out.lines), '...and gives the root line again on the next pass');
  ok(allRows(s.root) === before, '...and writes nothing again');
  raw(s.root, (db) => db.prepare('DELETE FROM plan WHERE plan_id = ?').run(outsideId));
  const cleared = pass(s);
  eq(json(cleared.lines), json([goneLine(at('backlog/app/b.md'), 'b-one', NO_FILE)]), 'once the row outside the root is gone, the walk and the sweep run again');
  eq(json(revisionsOf(s, 'a-one')), json(['1:Title of a-one:tool', '2:Changed:tool']), '...and the walk loads the changed file');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'a cleared root');
  if (FOLDS) {
    const upper = `${path.posix.dirname(s.root)}/${path.posix.basename(s.root).toUpperCase()}`;
    const held = allRows(s.root);
    renameSync(s.root, upper);
    let moved = null;
    try { moved = pass(s, { root: upper }); } finally { renameSync(upper, s.root); }
    const first = rows(s.root, 'SELECT plan_id, working_path FROM plan ORDER BY plan_id')[0];
    eq(json(moved?.lines), json([rootLine(upper, first.plan_id, first.working_path)]), 'a root renamed on disk only in letter case counts as moved, and the line names the first row by plan_id');
    ok(allRows(s.root) === held, '...and the pass writes nothing');
  } else {
    ok(true, 'skipped: this platform does not fold case');
  }
}

section('the first check: a plan row whose working_path lies under the target of a runs/ folder that is a link passes, so the walk and the sweep run on each pass');
{
  const s = storeRoot();
  const target = tempFolder();
  writeAt(s.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one')]));
  writeAt(target, 'run-a/issues/u.md', fixText('fu', [entryText('u-one')]));
  symlinkSync(target, `${s.root}/runs`, 'junction');
  pass(s);
  const linked = rows(s.root, "SELECT working_path FROM plan WHERE name = 'runs/run-a/issues/u'")[0]?.working_path ?? '';
  ok(linked.endsWith('/run-a/issues/u.md') && !linked.startsWith(`${s.root}/`), `the walk names the issue file at its real path, outside the root (${linked})`);
  writeAt(s.root, 'backlog/app/a.md', fixText('fa', [entryText('a-one', { title: 'Changed' })]));
  eq(json(pass(s).lines), '[]', 'the next pass gives no root line');
  eq(json(revisionsOf(s, 'a-one')), json(['1:Title of a-one:tool', '2:Changed:tool']), '...and the walk loads the changed file');
  rmSync(`${target}/run-a/issues/u.md`);
  eq(json(pass(s).lines), json([goneLine(linked, 'u-one', NO_FILE)]), 'an issue file removed under the link target is marked gone by the sweep');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'a root whose runs/ folder is a link');
}

section('the first check: a plan row whose working_path lies under the target of a plans/ or backlog/ folder that is a link passes, so the walk loads a changed file on the next pass');
{
  const s = storeRoot();
  const plansTarget = tempFolder();
  const backlogTarget = tempFolder();
  writeAt(plansTarget, 'p.md', fixText('fp', [entryText('p-one')]));
  writeAt(backlogTarget, 'app/b.md', fixText('fb', [entryText('b-one')]));
  symlinkSync(plansTarget, `${s.root}/plans`, 'junction');
  symlinkSync(backlogTarget, `${s.root}/backlog`, 'junction');
  pass(s);
  const linked = rows(s.root, 'SELECT working_path FROM plan ORDER BY plan_id').map((plan) => plan.working_path);
  ok(linked.length === 2 && linked.every((workingPath) => !workingPath.startsWith(`${s.root}/`)),
    `the walk names each file at its real path, outside the root (${linked.join(', ')})`);
  writeAt(plansTarget, 'p.md', fixText('fp', [entryText('p-one', { title: 'Changed' })]));
  writeAt(backlogTarget, 'app/b.md', fixText('fb', [entryText('b-one', { title: 'Changed' })]));
  eq(json(pass(s).lines), '[]', 'the next pass gives no root line');
  eq(json([...revisionsOf(s, 'p-one'), ...revisionsOf(s, 'b-one')]),
    json(['1:Title of p-one:tool', '2:Changed:tool', '1:Title of b-one:tool', '2:Changed:tool']), '...and the walk loads both changed files');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'a root whose plans/ and backlog/ folders are links');
}

section('the reads outside a transaction: a failed read of the first check or of the sweep gives its root line and writes nothing, a busy read throws, and a busy visit throws with the lines before it');
{
  const s = storeRoot();
  const at = (rel) => `${s.root}/${rel}`;
  writeAt(s.root, 'backlog/app/g.md', fixText('fg', [entryText('g-one')]));
  pass(s);
  rmSync(at('backlog/app/g.md'));
  writeFileSync(at('backlog/app/n.md'), Buffer.from([0xc3, 0x28]));
  const before = allRows(s.root);
  const refused = () => new Error('read refused by the test');
  const firstFailed = passWrapped(s, (conn) => refusing(conn, FIRST_CHECK_READ, refused));
  eq(json(firstFailed.out?.lines), json([`entry ${s.root}: the pass read no plan row, so it wrote nothing, and the next pass tries again: read refused by the test`]),
    'a failed read of the first check gives its root line alone');
  const sweepFailed = passWrapped(s, (conn) => refusing(conn, SWEEP_READ, refused));
  eq(json(sweepFailed.out?.lines), json([notTextLine(at('backlog/app/n.md')), `entry ${s.root}: the sweep read no plan row, and the next pass tries again: read refused by the test`]),
    'a failed read of the sweep gives the walk\'s lines, then its root line');
  ok(allRows(s.root) === before, '...and neither writes anything');
  const firstBusy = passWrapped(s, (conn) => refusing(conn, FIRST_CHECK_READ, busyRead));
  eq(`${firstBusy.err?.code}|${json(firstBusy.err?.lines)}`, 'STORE_BUSY|[]', 'a busy read of the first check throws the busy StoreError with no line');
  const sweepBusy = passWrapped(s, (conn) => refusing(conn, SWEEP_READ, busyRead));
  eq(`${sweepBusy.err?.code}|${json(sweepBusy.err?.lines)}`, `STORE_BUSY|${json([notTextLine(at('backlog/app/n.md'))])}`, 'a busy read of the sweep throws the busy StoreError with the walk\'s lines');
  const visitBusy = passUnderLock(s);
  eq(`${visitBusy.err?.code}|${json(visitBusy.err?.lines)}`, `STORE_BUSY|${json([notTextLine(at('backlog/app/n.md'))])}`, 'a busy store at a visit of the sweep throws the busy StoreError with the lines before it');
  ok(allRows(s.root) === before, '...and nothing is written');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('what a pass leaves alone: a root with no entry file and no plan row to sweep, and a plan whose rows are all gone, open no write transaction');
{
  const empty = storeRoot();
  const gone = storeRoot();
  writeAt(gone.root, 'backlog/app/g.md', fixText('fg', [entryText('g-one')]));
  pass(gone);
  rmSync(`${gone.root}/backlog/app/g.md`);
  eq(json(pass(gone).lines), json([goneLine(`${gone.root}/backlog/app/g.md`, 'g-one', NO_FILE)]), 'a removed file marks its one row gone');
  for (const [name, s] of [['a root with no entry file and no plan row', empty], ['a root whose one plan holds only gone rows', gone]]) {
    const before = allRows(s.root);
    const { out, err } = passUnderLock(s);
    eq(`${err?.code ?? 'no error'}|${json(out?.lines)}`, 'no error|[]', `${name}: a pass while another connection holds the write lock returns no line and throws nothing`);
    ok(allRows(s.root) === before, `${name}: ...and writes nothing`);
    eq(checkText(s.root), '', `${name}: ...and the store passes check`);
  }
}

section('the writer of a backlog plan and its entries: linked once the store gains the run of its title, kept while its unit fits the title, taken by an appended entry, by a member block, and unresolved or none when the title changes');
{
  const s = storeRoot();
  const w = 'backlog/app/w.md';
  const wText = (run, ids, key = 'w1') => fixText('wb', ids.map((id) => entryText(id)), { title: run === null ? 'Free fix' : `backlog from block ${key} of run ${run}` });
  const writers = () => `${planWriterOf(s, 'backlog/app/w')}|${writerOf(s, 'wb-one')}|${writerOf(s, 'wb-two')}`;
  writeAt(s.root, 'plans/feat.md', `${fixText('w1', [entryText('f-one')])}${fixText('w2', [entryText('f-two')])}`);
  writeAt(s.root, w, wText('run-w', ['wb-one']));
  pass(s);
  eq(`${planWriterOf(s, 'backlog/app/w')}|${writerOf(s, 'wb-one')}|${writerOf(s, 'f-one')}`, 'unresolved:-@-:-|unresolved:-@-|none:-@-',
    'a writer title whose run the store lacks leaves the plan and its entry unresolved, and an entry of a plans/ file takes none');
  addLaunch(s, 'run-w', 1, [{ key: 'w1', members: ['w1'] }]);
  const since = lastEvent(s);
  const linked = pass(s);
  eq(json(linked.lines), '[]', 'a writer the store gains gives no line');
  eq(`${planWriterOf(s, 'backlog/app/w')}|${writerOf(s, 'wb-one')}`, 'linked:w1@1:w1|linked:w1@1',
    '...and on the next pass links the plan to the unit of the title\'s key with its member block, and the entry to that unit');
  eq(json(eventsSince(s, since, linked.now)), '[]', '...with no event, since no writer column is covered');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'a linked writer');
  addLaunch(s, 'run-w', 2, [{ key: 'w1', members: ['w1'] }]);
  settles(s, 'a linked writer whose run gains a newer launch with a unit of its key');
  eq(planWriterOf(s, 'backlog/app/w'), 'linked:w1@1:w1', '...so the plan keeps the unit it links while that unit fits its title');
  writeAt(s.root, w, wText('run-w', ['wb-one', 'wb-two']));
  pass(s);
  eq(writerOf(s, 'wb-two'), 'linked:w1@1', 'an entry appended to a linked backlog plan takes the plan\'s writer');
  settles(s, 'an appended entry');
  writeAt(s.root, 'backlog/app/v.md', fixText('vb', [entryText('vb-one')], { title: 'backlog from block w1 of run run-w' }));
  pass(s);
  eq(`${planWriterOf(s, 'backlog/app/v')}|${writerOf(s, 'vb-one')}`, 'linked:w1@2:w1|linked:w1@2', 'a new backlog plan links its writer and its entries on the pass that writes them, to the unit of the newest launch');
  settles(s, 'a new linked plan');
  addLaunch(s, 'run-m', 1, [{ key: 'pass-1', members: ['w1', 'w2'] }]);
  writeAt(s.root, w, wText('run-m', ['wb-one', 'wb-two']));
  pass(s);
  eq(writers(), 'linked:pass-1@1:w1|linked:pass-1@1|linked:pass-1@1',
    'a title changed to another run links the unit that holds a member block of its key, with that block, and each entry follows');
  settles(s, 'a writer by a member block');
  writeAt(s.root, w, wText('run-m', ['wb-one', 'wb-two'], 'w2'));
  pass(s);
  eq(writers(), 'linked:pass-1@1:w2|linked:pass-1@1|linked:pass-1@1',
    'a title changed to another member key of the linked unit keeps the unit and takes the member block of the new key');
  settles(s, 'a writer block of a new member key');
  writeAt(s.root, 'plans/feat2.md', fixText('w2', [entryText('f2-two')]));
  pass(s);
  const pass1 = rows(s.root, "SELECT u.unit_id FROM unit u JOIN launch l USING (launch_id) JOIN run r USING (run_id) WHERE r.key = 'run-m' AND u.key = 'pass-1'")[0].unit_id;
  raw(s.root, (db) => db.prepare('INSERT INTO unit_block(unit_id, block_id) VALUES (?, ?)').run(pass1, blockIdOf(s, 'plans/feat2', 'w2')));
  settles(s, 'a writer block whose unit gains a second member block of its key');
  eq(planWriterOf(s, 'backlog/app/w'), 'linked:pass-1@1:w2', '...so the plan keeps its writer block while that block\'s key is its title\'s');
  writeAt(s.root, w, wText('run-x', ['wb-one', 'wb-two']));
  pass(s);
  eq(writers(), 'unresolved:-@-:-|unresolved:-@-|unresolved:-@-', 'a title changed to a run the store lacks leaves the plan and its entries unresolved');
  settles(s, 'an unresolved writer');
  writeAt(s.root, w, wText('run-w', ['wb-one', 'wb-two']));
  pass(s);
  writeAt(s.root, w, wText(null, ['wb-one', 'wb-two']));
  const noneSince = lastEvent(s);
  const none = pass(s);
  eq(writers(), 'none:-@-:-|none:-@-|none:-@-', 'a linked writer whose title no longer fits WRITER_TITLE gives none to the plan and its entries');
  eq(json(eventsSince(s, noneSince, none.now)), '[]', '...with no event');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'a writer of none');
}

section('the writer of an audit issue entry: the unit of its folder\'s run whose key is the frontmatter unit, kept while it fits, else unresolved');
{
  const s = storeRoot();
  const issue = (unit, ids) => `${unit === null ? '' : `---\nunit: ${unit}\n---\n\n`}${fixText('iu', ids.map((id) => entryText(id)))}`;
  const u = 'runs/run-a/issues/u.md';
  writeAt(s.root, u, issue('lens-a', ['a-one', 'a-two']));
  writeAt(s.root, 'runs/run-a/issues/z.md', issue('lens-z', ['z-one']));
  writeAt(s.root, 'plans/lens.md', fixText('lens-b', [entryText('l-one')]));
  pass(s);
  eq(['a-one', 'z-one'].map((key) => writerOf(s, key)).join(), 'unresolved:-@-,unresolved:-@-', 'an audit issue entry whose run the store lacks is unresolved');
  addLaunch(s, 'run-a', 1, [{ key: 'lens-a', members: ['lens-b'] }, { key: 'lens-b' }]);
  const since = lastEvent(s);
  const out = pass(s);
  eq(['a-one', 'a-two', 'z-one'].map((key) => writerOf(s, key)).join(), 'linked:lens-a@1,linked:lens-a@1,unresolved:-@-',
    'each entry of an audit issue file links on the next pass to the unit of its run whose key is the frontmatter unit, and a key no unit holds stays unresolved');
  eq(json(eventsSince(s, since, out.now)), '[]', '...with no event');
  settles(s, 'a linked audit writer');
  addLaunch(s, 'run-a', 2, [{ key: 'lens-a' }]);
  settles(s, 'a linked audit writer whose run gains a newer launch with a unit of its key');
  eq(writerOf(s, 'a-one'), 'linked:lens-a@1', '...so the entry keeps the unit it links while that unit fits');
  writeAt(s.root, 'runs/run-a/issues/n.md', issue('lens-a', ['n-one']));
  pass(s);
  eq(writerOf(s, 'n-one'), 'linked:lens-a@2', 'a new audit entry links on the pass that writes it, to the unit of the newest launch');
  writeAt(s.root, u, issue('lens-b', ['a-one', 'a-two']));
  pass(s);
  eq(['a-one', 'a-two'].map((key) => writerOf(s, key)).join(), 'linked:lens-b@1,linked:lens-b@1', 'a frontmatter unit changed to another unit of the run relinks each entry, also from a unit that holds a member block of the new key');
  settles(s, 'a relinked audit writer');
  writeAt(s.root, u, issue(null, ['a-one', 'a-two']));
  pass(s);
  eq(['a-one', 'a-two'].map((key) => writerOf(s, key)).join(), 'unresolved:-@-,unresolved:-@-', 'an audit issue file with no frontmatter unit leaves its entries unresolved');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'an audit writer with no unit');
}

section('the hold and the closing round of an entry: linked once the store holds the target, kept while it fits its line, relinked or unresolved when the line changes, none when the line leaves, and a **Closed:** section that stays unresolved');
{
  const s = storeRoot();
  const h = 'backlog/app/h.md';
  const hText = (entries) => fixText('hb', entries.map(([id, more]) => entryText(id, { more })));
  const parked = (key) => `**Parked with:** block ${key}`;
  const closedBy = (n) => `**Closed by:** block w1 r${n} of run run-w.`;
  const free = ['c-free', ['**Closed:** by hand.']];
  writeAt(s.root, 'plans/feat.md', `${fixText('w1', [entryText('f-one')])}${fixText('w2', [entryText('f-two')])}`);
  writeAt(s.root, h, hText([['h-one', [parked('w1')]], ['c-one', [closedBy(2)]], free]));
  pass(s);
  eq(`${holdOf(s, 'h-one')}|${closingOf(s, 'c-one')}`, `unresolved:-#-:${parked('w1')}|unresolved:-@-r-:${closedBy(2)}`,
    'a hold whose block the store lacks and a closing round whose run it lacks are unresolved with their section\'s text');
  const first = addLaunch(s, 'run-w', 1, [{ key: 'w1', members: ['w1'], rounds: [1, 2] }]);
  const w1 = blockIdOf(s, 'plans/feat', 'w1');
  const w2 = blockIdOf(s, 'plans/feat', 'w2');
  const since = lastEvent(s);
  const linked = pass(s);
  eq(json(linked.lines), '[]', 'a hold and a closing round the store gains give no line');
  eq(`${holdOf(s, 'h-one')}|${closingOf(s, 'c-one')}|${closingOf(s, 'c-free')}`, 'linked:plans/feat#w1:-|linked:w1@1r2:-|unresolved:-@-r-:**Closed:** by hand.',
    '...and link on the next pass with no note, and a **Closed:** section stays unresolved with its text');
  eq(json(eventsSince(s, since, linked.now)), json(['h-one.held_case:unresolved>linked', `h-one.held_for_block_id:->${w1}`,
    'c-one.closed_by_case:unresolved>linked', `c-one.closed_by_round_id:->${first['w1 r2']}`]), '...with one event per covered field that changes');
  settles(s, 'a linked hold and closing round');
  writeAt(s.root, 'plans/feat2.md', fixText('w1', [entryText('g-one')]));
  const second = addLaunch(s, 'run-w', 2, [{ key: 'w1', rounds: [2] }]);
  pass(s);
  settles(s, 'a linked hold whose key a second plan gains and a linked closing round whose number a later launch holds');
  eq(`${holdOf(s, 'h-one')}|${closingOf(s, 'c-one')}`, 'linked:plans/feat#w1:-|linked:w1@1r2:-', '...so each keeps the target it links while that target fits its line');
  const kept = [['h-one', [parked('w1')]], ['c-one', [closedBy(2)]], free];
  writeAt(s.root, h, hText([...kept, ['h-two', [parked('w1')]], ['c-two', [closedBy(2)]], ['h-new', [parked('w2')]]]));
  const addedSince = lastEvent(s);
  const added = pass(s);
  eq(`${holdOf(s, 'h-two')}|${closingOf(s, 'c-two')}|${holdOf(s, 'h-new')}`, `unresolved:-#-:${parked('w1')}|linked:w1@2r2:-|linked:plans/feat#w2:-`,
    'a new entry links its closing round to the newest launch that holds it and its hold to the one block of its key, and a hold whose key two plans hold stays unresolved');
  const addedEvents = eventsSince(s, addedSince, added.now);
  ok(['c-two.closed_by_case:->linked', `c-two.closed_by_round_id:->${second['w1 r2']}`, 'h-new.held_case:->linked', `h-new.held_for_block_id:->${w2}`, 'h-two.held_case:->unresolved']
    .every((event) => addedEvents.includes(event)) && !addedEvents.some((event) => event.startsWith('h-two.held_for_block_id')), `...with the events of each covered field it sets (${addedEvents.join(' | ')})`);
  settles(s, 'new linked rows');
  const added3 = [['h-two', [parked('w1')]], ['c-two', [closedBy(2)]], ['h-new', [parked('w2')]]];
  writeAt(s.root, h, hText([['h-one', [parked('w2')]], ['c-one', [closedBy(1)]], free, ...added3]));
  const changedSince = lastEvent(s);
  const changed = pass(s);
  eq(`${holdOf(s, 'h-one')}|${closingOf(s, 'c-one')}`, 'linked:plans/feat#w2:-|linked:w1@1r1:-', 'a line changed to another target relinks');
  eq(json(eventsSince(s, changedSince, changed.now)), json([`h-one.held_for_block_id:${w1}>${w2}`, `c-one.closed_by_round_id:${first['w1 r2']}>${first['w1 r1']}`]), '...with an event per target that changes');
  writeAt(s.root, h, hText([['h-one', [parked('w9')]], ['c-one', [closedBy(9)]], free, ...added3]));
  const lostSince = lastEvent(s);
  const lost = pass(s);
  eq(`${holdOf(s, 'h-one')}|${closingOf(s, 'c-one')}`, `unresolved:-#-:${parked('w9')}|unresolved:-@-r-:${closedBy(9)}`, 'a line changed to a target the store lacks is unresolved with its text');
  eq(json(eventsSince(s, lostSince, lost.now)), json(['h-one.held_case:linked>unresolved', `h-one.held_for_block_id:${w2}>-`,
    'c-one.closed_by_case:linked>unresolved', `c-one.closed_by_round_id:${first['w1 r1']}>-`]), '...with an event per covered field that changes');
  settles(s, 'unresolved links');
  writeAt(s.root, h, hText([['h-one', [parked('w2')]], ['c-one', []], free, ...added3]));
  const leftSince = lastEvent(s);
  const left = pass(s);
  eq(`${holdOf(s, 'h-one')}|${closingOf(s, 'c-one')}`, 'linked:plans/feat#w2:-|none:-@-r-:-', 'an unresolved line changed to a target the store holds links, and an unresolved section that leaves gives none');
  eq(json(eventsSince(s, leftSince, left.now)), json(['h-one.held_case:unresolved>linked', `h-one.held_for_block_id:->${w2}`, 'c-one.closed_by_case:unresolved>none']),
    '...with an event per covered field that changes');
  writeAt(s.root, h, hText([['h-one', []], ['c-one', []], free, ...added3]));
  const goneSince = lastEvent(s);
  const removed = pass(s);
  eq(`${holdOf(s, 'h-one')}|${closingOf(s, 'c-one')}`, 'none:-#-:-|none:-@-r-:-', 'a hold or closing section that leaves the entry gives none with no note');
  eq(json(eventsSince(s, goneSince, removed.now)), json(['h-one.held_case:linked>none', `h-one.held_for_block_id:${w2}>-`]), '...with an event per covered field that changes');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'links of none');
  const m = 'backlog/app/m.md';
  const closedIn = (run) => `**Closed by:** block w1 r2 of run ${run}.`;
  const member = addLaunch(s, 'run-m', 1, [{ key: 'pass-1', members: ['w1'], rounds: [2] }]);
  writeAt(s.root, m, fixText('mb', [entryText('c-member', { more: [closedIn('run-m')] })]));
  pass(s);
  eq(closingOf(s, 'c-member'), 'linked:pass-1@1r2:-', 'a closing line links the round of a unit of its run that holds a member block of its key');
  const byKey = addLaunch(s, 'run-m', 2, [{ key: 'w1', rounds: [2] }]);
  settles(s, 'a closing round of a member unit whose run gains a newer unit of its key with that round');
  eq(closingOf(s, 'c-member'), 'linked:pass-1@1r2:-', '...so the entry keeps the round of the member unit while it fits its line');
  writeAt(s.root, m, fixText('mb', [entryText('c-member', { more: [closedIn('run-w')] })]));
  const toWSince = lastEvent(s);
  const toW = pass(s);
  eq(json(eventsSince(s, toWSince, toW.now)), json([`c-member.closed_by_round_id:${member['pass-1 r2']}>${second['w1 r2']}`]),
    'a closing line changed to another run relinks from the round of the member unit to the round of the new run');
  writeAt(s.root, m, fixText('mb', [entryText('c-member', { more: [closedIn('run-m')] })]));
  const toMSince = lastEvent(s);
  const toM = pass(s);
  eq(json(eventsSince(s, toMSince, toM.now)), json([`c-member.closed_by_round_id:${second['w1 r2']}>${byKey['w1 r2']}`]),
    'a closing line changed back to its first run relinks to the round of the unit of its key there, though the round it leaves has the same key and number');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'a closing round relinked across runs');
}

section('the origins of an entry: a <path>#<id> value links to the block of another plan of the project, a value whose plan the store lacks stays none with its text and links once the plan is loaded, and a changed list is written again');
{
  const s = storeRoot();
  const o = 'backlog/app/o.md';
  const oText = (values) => fixText('ob', [entryText('o-one', { keys: values.length === 0 ? [] : [`origin: ${values.join(', ')}`] })]);
  const feat = `${s.root}/plans/feat.md#w1`;
  const later = `${s.root}/plans/later.md#l1`;
  writeAt(s.root, 'plans/feat.md', `${fixText('w1', [entryText('f-one')])}${fixText('w2', [entryText('f-two')])}`);
  writeAt(s.root, o, oText([feat, later, 'a free origin']));
  pass(s);
  eq(json(originsOf(s, 'o-one')), json([`none:-#-:${feat}`, `none:-#-:${later}`, 'none:-#-:a free origin']), 'a <path>#<id> value whose plan the store lacks is none with its text, as is a free value');
  const since = lastEvent(s);
  pass(s);
  eq(json(originsOf(s, 'o-one')), json(['linked:plans/feat#w1:-', `none:-#-:${later}`, 'none:-#-:a free origin']),
    '...and on the next pass a value links to the block of another plan of the project once the store holds it, with no text');
  eq(lastEvent(s), since, '...with no event');
  settles(s, 'a linked origin');
  writeAt(s.root, 'plans/later.md', fixText('l1', [entryText('l-one')]));
  pass(s);
  pass(s);
  eq(json(originsOf(s, 'o-one')), json(['linked:plans/feat#w1:-', 'linked:plans/later#l1:-', 'none:-#-:a free origin']), 'a value whose plan the store lacked links once that plan is loaded');
  settles(s, 'a late origin');
  writeAt(s.root, o, oText(['a free origin', `${s.root}/plans/feat.md#w2`]));
  pass(s);
  eq(json(originsOf(s, 'o-one')), json(['none:-#-:a free origin', 'linked:plans/feat#w2:-']), 'a reordered and changed list is written again in file order, a value changed to another block linking to it');
  writeAt(s.root, o, oText([`${s.root}/plans/feat.md#w9`]));
  pass(s);
  eq(json(originsOf(s, 'o-one')), json([`none:-#-:${s.root}/plans/feat.md#w9`]), 'a value whose block the plan lacks is none with its text');
  writeAt(s.root, o, oText([]));
  pass(s);
  eq(json(originsOf(s, 'o-one')), '[]', 'an origin line that leaves the entry leaves no origin row');
  writeAt(s.root, 'backlog/app/p.md', fixText('pb', [entryText('p-one', { keys: [`origin: ${feat}`] })]));
  pass(s);
  eq(json(originsOf(s, 'p-one')), json(['linked:plans/feat#w1:-']), 'a new entry links its origin on the pass that writes it');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'origins');
}

section('the entry links: a Supersedes: or Pulled: id with one row in force links, an id with no row or with two gives an entry line on its text, a gone row does not count, and a link whose target goes gone stays');
{
  const s = storeRoot();
  const a = 'backlog/app/a.md';
  const l = 'backlog/app/l.md';
  const lText = (lists) => fixText('fl', [entryText('l-one', { more: lists })]);
  const linkLine = (label, id, named) => `entry ${s.root}/${l}: entry l-one: the ${label}: id ${id} names ${named} in force of the project, so the load links it to none`;
  writeAt(s.root, a, fixText('fa', [entryText('t-one'), entryText('t-gone')]));
  writeAt(s.root, 'backlog/app/b.md', fixText('fb', [entryText('t-dup')]));
  writeAt(s.root, 'backlog/app/c.md', fixText('fc', [entryText('t-dup')]));
  pass(s);
  writeAt(s.root, a, fixText('fa', [entryText('t-one')]));
  pass(s);
  writeAt(s.root, l, lText(['Supersedes: t-one, t-none, t-dup, t-gone', 'Pulled: t-one, t-none']));
  const since = lastEvent(s);
  const out = pass(s);
  eq(json(out.lines), json([linkLine('Supersedes', 't-none', 'no entry'), linkLine('Supersedes', 't-dup', '2 entries'), linkLine('Supersedes', 't-gone', 'no entry'),
    linkLine('Pulled', 't-none', 'no entry')]), 'an id that no row in force holds, a gone row not counted, and an id two rows in force hold each give one entry line on a new text');
  eq(json(entryLinksOf(s)), json(['l-one>t-one:carries-pulled', 'l-one>t-one:supersedes']), '...and an id one row in force holds links, a Supersedes: id as supersedes and a Pulled: id as carries-pulled');
  eq(json(eventsSince(s, since, out.now)), json(['backlog/app/l.state:->draft', 'fl.status:->todo', ...insertEvents('l-one', 'fl', 'backlog/app/l')]), '...with no event for a link');
  settles(s, 'entry links');
  writeAt(s.root, a, fixText('fa', []));
  pass(s);
  eq(json(entriesOf(s).filter((row) => row.includes('t-one'))), json(['backlog/app/a:fa:t-one gone']), 'the target of a link goes gone');
  eq(json(entryLinksOf(s)), json(['l-one>t-one:carries-pulled', 'l-one>t-one:supersedes']), '...and the links to it stay');
  settles(s, 'a link to a gone row');
  writeAt(s.root, a, fixText('fa', [entryText('t-none')]));
  eq(json(pass(s).lines), '[]', 'an id whose row the store gains on an earlier file of the pass gives no line');
  eq(json(entryLinksOf(s)), json(['l-one>t-none:carries-pulled', 'l-one>t-none:supersedes', 'l-one>t-one:carries-pulled', 'l-one>t-one:supersedes']), '...and links on that pass');
  settles(s, 'a link the store gains');
  writeAt(s.root, l, lText(['Supersedes: t-none']));
  pass(s);
  eq(json(entryLinksOf(s)), json(['l-one>t-none:supersedes']), 'a changed list writes the entry\'s links again');
  writeAt(s.root, l, lText([]));
  pass(s);
  eq(json(entryLinksOf(s)), '[]', 'a list that leaves the entry leaves no link');
  eq(checkText(s.root), '', 'the store passes check');
  settles(s, 'no entry link');
}

section('a store whose import linked each link of its entry files gives no write on a pass over the same files');
{
  const s = storeRoot();
  writeAt(s.root, 'plans/feat.md', fixText('w1', [entryText('f-one')]));
  writeAt(s.root, 'backlog/app/w.md', fixText('wb', [
    entryText('wb-one', { keys: [`origin: ${s.root}/plans/feat.md#w1`], more: ['**Parked with:** block w1', '**Closed by:** block w1 r2 of run run-w.'] }),
    entryText('wb-two', { more: ['Supersedes: wb-one'] }),
  ], { title: 'backlog from block w1 of run run-w' }));
  writeAt(s.root, 'runs/run-aud/issues/u.md', `---\nunit: Unit One\n---\n\n${fixText('iu', [entryText('a-one')])}`);
  const develop = record(s, { runId: 'run-w' });
  writeRun(s.config, 'wf_w', {
    record: { ...develop, args: { ...develop.args, plans: [{ id: 'w1', planPath: `${s.root}/plans/feat.md` }] } },
    agents: [{ index: 1, id: 'w-a1', label: 'develop w1 r1' }, { index: 2, id: 'w-a2', label: 'develop w1 r2' }],
  });
  const audit = record(s, { runId: 'run-aud', workflowName: 'audit' });
  writeRun(s.config, 'wf_aud', { record: { ...audit, args: { ...audit.args, units: [{ id: 'Unit One' }] } }, agents: [{ index: 1, id: 'aud-a1', label: 'review:Unit One/sec' }] });
  importRoot(s, ['plans/feat', 'backlog/app/w']);
  eq([planWriterOf(s, 'backlog/app/w'), writerOf(s, 'wb-one'), holdOf(s, 'wb-one'), closingOf(s, 'wb-one'), ...originsOf(s, 'wb-one'), ...entryLinksOf(s), writerOf(s, 'a-one')].join(' | '),
    'linked:w1@1:w1 | linked:w1@1 | linked:plans/feat#w1:- | linked:w1@1r2:- | linked:plans/feat#w1:- | wb-two>wb-one:supersedes | linked:Unit One@1',
    'the import links the writer, hold, closing round, origin and entry link of each entry');
  settles(s, 'an imported root whose entry files hold each link');
}

}

removeTempFolders();
