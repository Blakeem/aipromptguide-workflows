// tools/store-import.mjs loadRoundFiles: the load of the round files of one launch folder into documents through the
// shared writer, its folder checks, its one transaction, its listing, its lines, its find and replace, its late call,
// the orders of arrival with ingest's closing mark, and the import's counts through the same writer. Every root, store
// and host config folder lies under os.tmpdir().
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { T, raw, record, removeTempFolders, rows, storeRoot, tempFolder, writeAt, writeRun } from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails the assertions of this file and not its load.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const importer = await load('tools/store-import.mjs');
const admin = await load('tools/store-admin.mjs');
const storeDb = await load('tools/store-db.mjs');

const FOLDS = foldsCase(process.platform);
const RUN = 'run-r';
const LAUNCH_REL = `runs/${RUN}/launch-1`;
const json = (value) => JSON.stringify(value);
const slashed = (text) => text.replace(/\\/g, '/');
const realFolder = () => slashed(realpathSync.native(tempFolder()));
const NO_FORM = (engine) => `the file fits no form of the engine ${engine}, so the load wrote no document for it`;
const NO_UNIT = (name) => `the launch holds no unit ${name}, so the load wrote no document, and the next load tries again`;
const NOT_TEXT = 'the file is no UTF-8 text, so the load left it out';
let clock = T + 100_000;

const checkText = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
const allRows = (root) => raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
  .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => json(r)).sort().join(' | ')}`).join('\n'));

/**
 * A root in store mode with run run-r and its launch 1 of `engine` written by SQL, reserved unless `reserve` names
 * another case, with the units `units` and the folder runs/run-r/launch-1, as { root, config, runId, launchId, folder }.
 * With `linkedRuns`, runs/ is a link to a folder elsewhere, whose canonical path is `runsReal`.
 */
function launchRoot({ engine = 'develop-cycle', units = ['blk-a'], reserve = 'reserved', linkedRuns = false } = {}) {
  const s = storeRoot();
  const runsReal = linkedRuns ? `${realFolder()}/real-runs` : `${s.root}/runs`;
  const folder = `${s.root}/${LAUNCH_REL}`;
  const reserved = reserve === 'reserved';
  if (linkedRuns) {
    mkdirSync(runsReal, { recursive: true });
    symlinkSync(runsReal, `${s.root}/runs`, 'junction');
  }
  mkdirSync(folder, { recursive: true });
  const ids = raw(s.root, (db) => {
    const runId = db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, ?, ?, ?) RETURNING run_id').get(RUN, RUN, T).run_id;
    const launchId = db.prepare(`INSERT INTO launch(run_id, n, engine, reserve_case, key_secret, reserved_at, launch_dir, created_at)
      VALUES (?, 1, ?, ?, ?, ?, ?, ?) RETURNING launch_id`).get(runId, engine, reserve, reserved ? 'secret' : null, reserved ? T : null, reserved ? folder : null, T).launch_id;
    for (const key of units) db.prepare('INSERT INTO unit(launch_id, key, kind, created_at) VALUES (?, ?, ?, ?)').run(launchId, key, key === 'main' ? 'main' : 'block', T);
    return { runId, launchId };
  });
  return { ...s, ...ids, folder, runsReal };
}

/** Writes `text` at `rel` below the launch folder of `s`. */
const put = (s, rel, text = `Text of ${rel}.\n`) => writeAt(s.root, `${LAUNCH_REL}/${rel}`, text);

/** What loadRoundFiles returns for `s` at the next time of the clock, or `error: <code or message>` as its one line. */
function loadLaunch(s, { folder = s.folder, launchId = s.launchId, root = s.root, now = (clock += 1_000), conn = null } = {}) {
  if (typeof importer.loadRoundFiles !== 'function') return { lines: ['store-import.mjs exports no loadRoundFiles'], now };
  const db = conn ?? admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try {
    return { ...importer.loadRoundFiles(db, { root, launchId, folder, now }), now };
  } catch (err) {
    return { lines: [`error: ${err.code ?? err.message}`], now };
  } finally {
    if (conn === null) db.close();
  }
}

/** A load of `s` that writes no row and gives `lines`, the lines of each pass, named `name`. */
function settled(s, name, lines = []) {
  const before = allRows(s.root);
  eq(json(loadLaunch(s).lines), json(lines), `${name}: the next load gives only the lines of each pass`);
  ok(allRows(s.root) === before, `${name}: ...and writes no row`);
}

/** A connection whose BEGIN IMMEDIATE runs `hook` first, so a test acts after the load's call and before its transaction. */
function seamed(conn, hook) {
  return new Proxy(conn, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop === 'exec') return (sql) => { if (sql === 'BEGIN IMMEDIATE') hook(); return target.exec(sql); };
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** Each round load document as `<path below the launch folder>|<kind>|<scope>|<unit>|<round>|seq <n>|<current>|<replaced path>`. */
const docsOf = (s) => rows(s.root, `SELECT d.document_id, d.title, d.kind, d.scope_case, u.key, o.n, d.seq, d.is_current, p.title AS replaced
  FROM document d LEFT JOIN unit u ON u.unit_id = d.unit_id LEFT JOIN round o ON o.round_id = d.round_id
  LEFT JOIN document p ON p.document_id = d.replaces_document_id WHERE d.title LIKE 'runs/%' ORDER BY d.document_id`)
  .map((d) => [d.title.slice(`${LAUNCH_REL}/`.length), d.kind, d.scope_case, d.key ?? '-', d.n ?? '-', `seq ${d.seq}`, d.is_current === 1 ? 'current' : 'old',
    d.replaced === null ? '-' : d.replaced.slice(`${LAUNCH_REL}/`.length)].join('|'));
/** The text of the current document of the title `runs/run-r/launch-1/<rel>`. */
const textOf = (s, rel) => rows(s.root, `SELECT b.text FROM document d JOIN document_body b ON b.body_id = d.body_id WHERE d.title = ? AND d.is_current = 1`,
  `${LAUNCH_REL}/${rel}`)[0]?.text;
/** The round load's import_source rows as `<path below the launch folder>`, in id order. */
const sourcesOf = (s) => rows(s.root, "SELECT path FROM import_source WHERE importer_version = 'round-load-1' ORDER BY import_source_id")
  .map((row) => row.path.slice(`${s.root}/${LAUNCH_REL}/`.length));
/** Each round as `<unit key> r<n> <is_closing>`, in unit key and number order. */
const roundsOf = (s) => rows(s.root, 'SELECT u.key, o.n, o.is_closing FROM round o JOIN unit u ON u.unit_id = o.unit_id ORDER BY u.key, o.n')
  .map((row) => `${row.key} r${row.n} ${row.is_closing}`).join(',');
/** Each document's call as `<path below the launch folder>=<role>@<round n>`, `=-` for none, in id order. */
const callsOf = (s) => rows(s.root, `SELECT d.title, c.role, o.n FROM document d LEFT JOIN agent_call c ON c.agent_call_id = d.created_by_call_id
  LEFT JOIN round o ON o.round_id = c.round_id WHERE d.title LIKE 'runs/%' ORDER BY d.document_id`)
  .map((row) => `${row.title.slice(`${LAUNCH_REL}/`.length)}=${row.role === null ? '-' : `${row.role}@${row.n ?? '-'}`}`).join(',');
const countOf = (s, table) => rows(s.root, `SELECT count(*) AS n FROM ${table}`)[0].n;

const NO_ENTRY = 'link id that names no entry';
const MANY_ENTRIES = 'link id that two or more entries hold';
// Built from its code point, since the character itself is invisible in an editor.
const BOM = String.fromCharCode(0xfeff);
/** A backlog file text with one entry per id, each with the what text `what`. */
const backlogText = (ids, what = 'w') => `## Plan: fx - Fix\nmode: fix\ngate: green\n\n${ids.map((id) => `### [${id}] Title of ${id}\n- decision: ACTIONABLE\n\n**What:** ${what}\n\n`).join('')}`;
/** Runs the entry load over the root of `s`, each file of project 1, the project of run run-r. */
function loadEntries(s) {
  const db = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try { return importer.loadEntryFiles(db, { root: s.root, now: clock += 1_000, projectsOf: () => [1] }).lines; } finally { db.close(); }
}
/** Each pull row as `<unit key>|<entry key>|r<revision n>`, in unit key and entry key order. */
const pullsOf = (s) => rows(s.root, `SELECT u.key AS unit, e.key, r.n FROM unit_entry ue JOIN unit u ON u.unit_id = ue.unit_id JOIN entry e ON e.entry_id = ue.entry_id
  JOIN entry_revision r ON r.entry_revision_id = ue.entry_revision_id WHERE ue.via = 'pulled' ORDER BY u.key, e.key`).map((row) => `${row.unit}|${row.key}|r${row.n}`).join(',');
/** The pull line of the pulled list `PULLED-<slug>.md` of `s`. */
const pullLine = (s, slug, n, id, cause) => `${s.folder}/PULLED-${slug}.md: line ${n}: pulled ${id}: ${cause}`;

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

if (typeof importer.loadRoundFiles !== 'function' || admin.loadError || storeDb.loadError) {
  ok(false, `store-import.mjs exports loadRoundFiles and the store tools load (${(importer.loadError ?? admin.loadError ?? storeDb.loadError)?.message ?? 'no export'})`);
} else {

section('the folder: a missing folder, a path through a file, a path that names a file and a folder outside the runs folder open no transaction, and only the last gives its line, on each load');
{
  const s = launchRoot();
  put(s, 'risk-blk-a-r1.md');
  writeAt(s.root, 'runs/a-file', 'x');
  const outside = `${realFolder()}/${RUN}/launch-1`;
  writeAt(outside, 'risk-blk-a-r1.md', 'r');
  const sibling = `${s.root}/runsx/${RUN}/launch-1`;
  writeAt(sibling, 'risk-blk-a-r1.md', 'r');
  const before = allRows(s.root);
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  const lock = new DatabaseSync(join(s.root, 'aipg-store.db'));
  conn.exec('PRAGMA busy_timeout = 0');
  lock.exec('BEGIN IMMEDIATE');
  try {
    for (const [name, folder] of [['a missing folder', `${s.root}/runs/${RUN}/launch-9`], ['a path through a file', `${s.root}/runs/a-file/launch-1`], ['a path that names a file', `${s.root}/runs/a-file`]]) {
      eq(json(loadLaunch(s, { conn, folder }).lines), '[]', `${name} gives no line and opens no transaction`);
    }
    for (const [name, folder] of [['a folder outside the root', outside], ['a folder whose path starts with the runs folder\'s path and no slash', sibling]]) {
      const line = `${folder}: the folder lies outside the runs folder ${s.root}/runs, so the load read no file of it`;
      eq(json(loadLaunch(s, { conn, folder }).lines), json([line]), `${name} gives the folder line that names the runs folder, and opens no transaction`);
      eq(json(loadLaunch(s, { conn, folder }).lines), json([line]), `${name}: ...and the next load gives it again`);
    }
  } finally {
    lock.exec('ROLLBACK');
    lock.close();
    conn.close();
  }
  ok(allRows(s.root) === before, '...and none of them writes a row');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('the transaction: an empty folder, a launch the store lacks, an imported launch, a launch of another engine, a failure in it, a busy store, a later text and a folder gone at the listing');
{
  const s = launchRoot();
  const before = allRows(s.root);
  eq(json(loadLaunch(s).lines), '[]', 'an empty launch folder gives no line');
  ok(allRows(s.root) === before, '...and writes no row');

  put(s, 'risk-blk-a-r1.md');
  const failure = (cause) => `${s.folder}: the load wrote nothing for the folder, and the next load tries again: ${cause}`;
  eq(json(loadLaunch(s, { launchId: 999_999 }).lines), json([failure('The store holds no launch of launch_id 999999.')]), 'a launch the store lacks gives the folder line');
  ok(allRows(s.root) === before, '...and writes nothing');
  const unnamed = loadLaunch(s, { folder: null }).lines;
  ok(unnamed.length === 1 && unnamed[0].startsWith('null: the load wrote nothing for the folder, and the next load tries again: '),
    `a folder that is no path text, such as a misspelled option, gives the folder line with the folder as given (${unnamed.join(' | ')})`);
  ok(allRows(s.root) === before, '...and writes nothing');
  for (const [name, options, cause] of [
    ['an imported launch', { reserve: 'imported' }, (id) => `The launch ${id} is no pass launch, since the import wrote it.`],
    ['a launch of another engine', { engine: 'audit' }, (id) => `The launch ${id} is no pass launch, since its engine audit is neither develop-cycle nor refine-cycle.`],
  ]) {
    const other = launchRoot(options);
    put(other, 'risk-blk-a-r1.md');
    const otherBefore = allRows(other.root);
    eq(json(loadLaunch(other).lines), json([`${other.folder}: the load wrote nothing for the folder, and the next load tries again: ${cause(other.launchId)}`]), `${name} gives the folder line`);
    ok(allRows(other.root) === otherBefore, `${name}: ...and writes nothing`);
    eq(checkText(other.root), '', `${name}: ...and the store passes check`);
  }

  put(s, 'decision.md');
  raw(s.root, (db) => db.exec("CREATE TRIGGER test_refusal BEFORE INSERT ON document BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"));
  const failed = loadLaunch(s);
  eq(json(failed.lines), json([failure('refused by the test')]), 'a failure inside the transaction gives the folder line and no line of a file before it');
  ok(allRows(s.root) === before, '...and rolls back every row, the source rows included');
  raw(s.root, (db) => db.exec('DROP TRIGGER test_refusal'));
  eq(json(loadLaunch(s).lines), json([`${s.folder}/decision.md: ${NO_FORM('develop-cycle')}`]), 'the load after the cause is gone gives the line of its file of no form');
  eq(docsOf(s).join(','), 'risk-blk-a-r1.md|risk|round|blk-a|1|seq 0|current|-', '...and writes the document');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'after the failure');

  put(s, 'risk-blk-a-r1.md', 'busy text');
  const busyBefore = allRows(s.root);
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  const lock = new DatabaseSync(join(s.root, 'aipg-store.db'));
  conn.exec('PRAGMA busy_timeout = 0');
  lock.exec('BEGIN IMMEDIATE');
  const busy = (() => { try { return loadLaunch(s, { conn }); } finally { lock.exec('ROLLBACK'); lock.close(); conn.close(); } })();
  eq(json(busy.lines), json(['error: STORE_BUSY']), 'a busy store throws the busy StoreError');
  ok(allRows(s.root) === busyBefore, '...and writes nothing');

  const later = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try {
    eq(json(loadLaunch(s, { conn: seamed(later, () => put(s, 'risk-blk-a-r1.md', 'later text')) }).lines), '[]', 'a file written after the call and before its transaction gives no line');
  } finally {
    later.close();
  }
  eq(textOf(s, 'risk-blk-a-r1.md'), 'later text', '...and loads with the text it holds when the transaction runs');
  settled(s, 'after the later text');

  const away = `${realFolder()}/away`;
  const gone = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  const goneBefore = allRows(s.root);
  put(s, 'risk-blk-a-r1.md', 'text of a gone folder');
  try {
    eq(json(loadLaunch(s, { conn: seamed(gone, () => renameSync(s.folder, away)) }).lines), '[]', 'a folder gone when the transaction lists it gives no line');
  } finally {
    gone.close();
  }
  ok(allRows(s.root) === goneBefore, '...and writes nothing');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('the listing: scratch folders at two depths, scripts and kept directly in the launch folder and links give nothing, and a file under gate/scripts/ gives its line of no form');
{
  const s = launchRoot();
  put(s, 'risk-blk-a-r1.md');
  for (const rel of ['scratch/risk-blk-a-r2.md', 'gate/scratch/quality-review-blk-a-r1.md', 'scripts/risk-blk-a-r3.md', 'kept/risk-blk-a-r4.md', 'gate/scripts/x.md']) put(s, rel);
  if (FOLDS) for (const rel of ['Scratch/risk-blk-a-r5.md', 'SCRIPTS/risk-blk-a-r6.md', 'Kept/risk-blk-a-r7.md']) put(s, rel);
  const elsewhere = realFolder();
  writeAt(elsewhere, 'quality-review-blk-a-r8.md', 'q');
  writeAt(elsewhere, 'risk-blk-a-r9.md', 'r');
  symlinkSync(elsewhere, `${s.folder}/linked-gate`, 'junction');
  let fileLink = true;
  try { symlinkSync(`${elsewhere}/risk-blk-a-r9.md`, `${s.folder}/risk-blk-a-r9.md`, 'file'); } catch { fileLink = false; }
  const lines = [`${s.folder}/gate/scripts/x.md: ${NO_FORM('develop-cycle')}`];
  eq(json(loadLaunch(s).lines), json(lines), 'only the file under gate/scripts/ gives a line, its line of no form');
  eq(docsOf(s).join(','), 'risk-blk-a-r1.md|risk|round|blk-a|1|seq 0|current|-', '...and only the round file outside the left-out folders and the links gives a document');
  eq(sourcesOf(s).join(','), 'gate/scripts/x.md,risk-blk-a-r1.md', '...and a source row is written for each file the load read and no other');
  if (fileLink) {
    ok(!docsOf(s).some((doc) => doc.startsWith('risk-blk-a-r9.md|')) && !sourcesOf(s).includes('risk-blk-a-r9.md'), '...and a link to a file gives no document and no source row');
  } else {
    ok(true, 'skipped: this platform or user makes no link to a file');
  }
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the listing');
}

section('the files: a file that cannot be read and one of no UTF-8 text give their line on each load, a file of no form its line once per text, a missing unit its line once, and a file with no text an empty body');
{
  const s = launchRoot();
  put(s, 'decision.md', 'first');
  put(s, 'risk-blk-z-r1.md');
  put(s, 'risk-blk-a-r2.md', '');
  writeFileSync(`${s.folder}/risk-blk-a-r3.md`, Buffer.from([0xc3, 0x28]));
  const notText = `${s.folder}/risk-blk-a-r3.md: ${NOT_TEXT}`;
  eq(json(loadLaunch(s).lines), json([`${s.folder}/decision.md: ${NO_FORM('develop-cycle')}`, notText, `${s.folder}/risk-blk-z-r1.md: ${NO_UNIT('whose key gives the slug blk-z')}`]),
    'a file of no form, a file of no UTF-8 text and a slug no unit gives each give one line, in the order of their paths');
  eq(docsOf(s).join(','), 'risk-blk-a-r2.md|risk|round|blk-a|2|seq 0|current|-', '...and only the file with no text gives a document');
  eq(textOf(s, 'risk-blk-a-r2.md'), '', '...whose body is empty');
  eq(sourcesOf(s).join(','), 'decision.md,risk-blk-a-r2.md,risk-blk-z-r1.md', '...and the file of no UTF-8 text writes no source row');
  eq(json(loadLaunch(s).lines), json([notText]), 'the next load gives only the line of the file of no UTF-8 text');
  put(s, 'decision.md', 'second');
  eq(json(loadLaunch(s).lines), json([`${s.folder}/decision.md: ${NO_FORM('develop-cycle')}`, notText]), 'a changed text of the file of no form gives its line again');
  raw(s.root, (db) => db.prepare("INSERT INTO unit(launch_id, key, kind, created_at) VALUES (?, 'blk-z', 'block', ?)").run(s.launchId, T));
  eq(json(loadLaunch(s).lines), json([notText]), 'the load after the unit is added gives no line of its file');
  eq(docsOf(s).at(-1), 'risk-blk-z-r1.md|risk|round|blk-z|1|seq 0|current|-', '...and writes its document');

  const unreadable = put(s, 'risk-blk-a-r4.md');
  const denied = denyRead(unreadable);
  let readable = true;
  try { readFileSync(unreadable); } catch { readable = false; }
  if (!denied || readable) {
    ok(true, 'skipped: this platform or user makes no unreadable file');
    if (denied) allowRead(unreadable);
  } else {
    const loads = [];
    try { loads.push(loadLaunch(s).lines, loadLaunch(s).lines); } finally { allowRead(unreadable); }
    for (const [i, lines] of loads.entries()) {
      ok(lines.length === 2 && lines[0] === notText && lines[1].startsWith(`${unreadable}: the file cannot be read, so the load left it out: `), `load ${i + 1}: a file that cannot be read gives its line (${lines.join(' | ')})`);
    }
    ok(!sourcesOf(s).includes('risk-blk-a-r4.md'), '...and writes no source row');
  }
  rmSync(unreadable);
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the files', [notText]);

  const refine = launchRoot({ engine: 'refine-cycle', units: [] });
  writeAt(refine.root, `${LAUNCH_REL}/SWEEP.md`, 's');
  writeAt(refine.root, `${LAUNCH_REL}/plan-critique-1.md`, 'c');
  eq(json(loadLaunch(refine).lines), json([`${refine.folder}/SWEEP.md: ${NO_FORM('refine-cycle')}`, `${refine.folder}/plan-critique-1.md: ${NO_UNIT('main')}`]),
    'in a refine launch, SWEEP.md fits no form and a refine form with no unit main gives its line');
  raw(refine.root, (db) => db.prepare("INSERT INTO unit(launch_id, key, kind, created_at) VALUES (?, 'main', 'main', ?)").run(refine.launchId, T));
  eq(json(loadLaunch(refine).lines), '[]', 'the load after the unit main is added gives no line');
  eq(docsOf(refine).join(','), 'plan-critique-1.md|critique|round|main|1|seq 0|current|-', '...and writes the document');
  eq(checkText(refine.root), '', '...and the store passes check');
  settled(refine, 'the refine files');
}

section('the unit and the round: each develop and refine kind takes its unit, round and scope, a slug two unit keys give takes the first in key order, a round is added with is_closing 0, and a round past the safe range fits no form');
{
  const s = launchRoot({ units: ['blk-b', 'blk_a', 'blk.a'] });
  // An empty pulled list names no id, so it gives no pull line among the lines this section pins.
  for (const rel of ['gate/quality-review-blk-a-r1.md', 'acceptance-review-blk-a-r1.md', 'risk-blk-a-r2.md', 'commit-blk-a.txt', 'PULLED-blk-a.md', 'SWEEP.md',
    'risk-blk-b-r99999999999999999999.md']) put(s, rel, rel.startsWith('PULLED-') ? '' : undefined);
  eq(json(loadLaunch(s).lines), json([`${s.folder}/risk-blk-b-r99999999999999999999.md: ${NO_FORM('develop-cycle')}`]), 'a round past the safe range fits no form');
  eq(docsOf(s).sort().join(','), [
    'PULLED-blk-a.md|pulled-list|unit|blk.a|-|seq 0|current|-', 'SWEEP.md|sweep-report|launch|-|-|seq 0|current|-',
    'acceptance-review-blk-a-r1.md|acceptance-review|round|blk.a|1|seq 0|current|-', 'commit-blk-a.txt|commit-message|unit|blk.a|-|seq 0|current|-',
    'gate/quality-review-blk-a-r1.md|quality-review|round|blk.a|1|seq 0|current|-', 'risk-blk-a-r2.md|risk|round|blk.a|2|seq 0|current|-',
  ].join(','), 'each develop kind takes the unit blk.a, first in key order of the two keys whose hashedSlug is blk-a, and its round and scope');
  eq(roundsOf(s), 'blk.a r1 0,blk.a r2 0', '...and each round is added with is_closing 0, and no unit is added');
  eq(rows(s.root, "SELECT format FROM document WHERE title LIKE '%commit-blk-a.txt'")[0]?.format, 'txt', '...and the commit message takes format txt');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the develop kinds');

  const refine = launchRoot({ engine: 'refine-cycle', units: ['main'] });
  for (const rel of ['plan-critique-1.md', 'plan-read-1.md', 'plan-save-2.txt']) put(refine, rel);
  eq(json(loadLaunch(refine).lines), '[]', 'the refine kinds give no line');
  eq(docsOf(refine).join(','), ['plan-critique-1.md|critique|round|main|1|seq 0|current|-', 'plan-read-1.md|plan-read|round|main|1|seq 0|current|-',
    'plan-save-2.txt|save-output|round|main|2|seq 0|current|-'].join(','), 'each refine kind takes the unit main and its round');
  eq(checkText(refine.root), '', '...and the store passes check');
  settled(refine, 'the refine kinds');
}

section('the find and the replace: a new title takes the next free seq, the same text writes nothing, a changed text replaces with the old seq and a kind change with the next free seq of the new kind, and a removed or renamed file keeps its document');
{
  const s = launchRoot();
  const place = raw(s.root, (db) => {
    const unitId = db.prepare("SELECT unit_id FROM unit WHERE key = 'blk-a'").get().unit_id;
    const roundId = db.prepare('INSERT INTO round(unit_id, n, is_closing, created_at) VALUES (?, 1, 0, ?) RETURNING round_id').get(unitId, T).round_id;
    return { unitId, roundId };
  });
  const seed = (kind, seq, title, text, { round = true } = {}) => raw(s.root, (db) => {
    const bodyId = db.prepare('INSERT INTO document_body(sha256, bytes, text, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(sha256) DO UPDATE SET bytes = bytes RETURNING body_id')
      .get(createHash('sha256').update(text, 'utf8').digest('hex'), Buffer.byteLength(text), text, T).body_id;
    db.prepare(`INSERT INTO document(project_id, launch_id, unit_id, round_id, part, kind, seq, title, format, body_id, is_current, scope_case, created_at)
      VALUES (1, ?, ?, ?, '', ?, ?, ?, 'md', ?, 1, ?, ?)`).run(s.launchId, place.unitId, round ? place.roundId : null, kind, seq, `${LAUNCH_REL}/${title}`, bodyId, round ? 'round' : 'unit', T);
  });
  seed('risk', 0, 'risk-old.md', 'old');
  // Seq 0 is the seq risk-old.md holds among the current risk documents of the round.
  seed('other', 0, 'risk-blk-a-r1.md', 'same');
  seed('commit-message', 0, 'commit-old.txt', 'old', { round: false });
  put(s, 'risk-blk-a-r1.md', 'same');
  put(s, 'gate/quality-review-blk-a-r1.md', 'q1');
  put(s, 'commit-blk-a.txt', 'c');
  eq(json(loadLaunch(s).lines), '[]', 'the first load gives no line');
  eq(docsOf(s).join(','), [
    'risk-old.md|risk|round|blk-a|1|seq 0|current|-', 'risk-blk-a-r1.md|other|round|blk-a|1|seq 0|old|-', 'commit-old.txt|commit-message|unit|blk-a|-|seq 0|current|-',
    'commit-blk-a.txt|commit-message|unit|blk-a|-|seq 1|current|-', 'gate/quality-review-blk-a-r1.md|quality-review|round|blk-a|1|seq 0|current|-',
    'risk-blk-a-r1.md|risk|round|blk-a|1|seq 1|current|risk-blk-a-r1.md',
  ].join(','), 'a new title takes the next free seq of its place, kind and part, and a document of another kind and the same body at the title is replaced with the next free seq of the new kind, so the current row holds the kind of the file and no seq of that kind twice');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the same text');

  // Seq 1 above the held seq 0 of the quality review, so a replace that took the next free seq would give seq 2.
  seed('quality-review', 1, 'gate/quality-extra.md', 'x');
  rmSync(`${s.folder}/risk-blk-a-r1.md`);
  put(s, 'risk-blk-a-r5.md', 'renamed');
  put(s, 'gate/quality-review-blk-a-r1.md', 'q2');
  eq(json(loadLaunch(s).lines), '[]', 'a changed text, a removed file and a renamed file give no line');
  eq(docsOf(s).slice(4).join(','), [
    'gate/quality-review-blk-a-r1.md|quality-review|round|blk-a|1|seq 0|old|-', 'risk-blk-a-r1.md|risk|round|blk-a|1|seq 1|current|risk-blk-a-r1.md',
    'gate/quality-extra.md|quality-review|round|blk-a|1|seq 1|current|-',
    'gate/quality-review-blk-a-r1.md|quality-review|round|blk-a|1|seq 0|current|gate/quality-review-blk-a-r1.md', 'risk-blk-a-r5.md|risk|round|blk-a|5|seq 0|current|-',
  ].join(','), 'a changed text replaces the document with its seq, the document of a removed file stays current, and a renamed file gives a second document');
  eq(textOf(s, 'gate/quality-review-blk-a-r1.md'), 'q2', '...and the current row holds the changed text');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the replace');

  seed('risk', 2, 'risk-blk-a-r6.md', 'held');
  put(s, 'risk-blk-a-r6.md', 'held');
  eq(json(loadLaunch(s).lines), '[]', 'a file whose title a document of another round holds gives no line');
  eq(docsOf(s).slice(-2).join(','), ['risk-blk-a-r6.md|risk|round|blk-a|1|seq 2|current|-', 'risk-blk-a-r6.md|risk|round|blk-a|6|seq 0|current|-'].join(','),
    '...and the find holds the round, so the load adds a document at round 6 and the other stays current');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('the late call: a document written before its call exists takes the call on the next load with no new row, and the load after writes nothing');
{
  const s = launchRoot();
  put(s, 'risk-blk-a-r1.md');
  put(s, 'commit-blk-a.txt');
  loadLaunch(s);
  eq(callsOf(s), 'commit-blk-a.txt=-,risk-blk-a-r1.md=-', 'a document whose call the store lacks holds no call');
  raw(s.root, (db) => db.prepare(`INSERT INTO agent_call(launch_id, unit_id, round_id, role, part, scope_case, created_at)
    SELECT ?, u.unit_id, o.round_id, 'develop', '', 'round', ? FROM unit u JOIN round o ON o.unit_id = u.unit_id WHERE u.key = 'blk-a' AND o.n = 1`).run(s.launchId, T));
  const documents = countOf(s, 'document');
  eq(json(loadLaunch(s).lines), '[]', 'the load after the call exists gives no line');
  eq(callsOf(s), 'commit-blk-a.txt=-,risk-blk-a-r1.md=develop@1', '...and the risk document takes the develop call of its round on the same row');
  eq(countOf(s, 'document'), documents, '...and no row is added');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the late call');
}

section('the paths: a root named through a link, or in another letter case, gives the titles and source paths of its real path, and a runs folder that is a link gives the titles of the folder below it');
{
  const s = launchRoot();
  put(s, 'risk-blk-a-r1.md');
  const link = `${tempFolder()}/root-link`;
  symlinkSync(s.root, link, 'junction');
  eq(json(loadLaunch(s, { root: link, folder: `${link}/${LAUNCH_REL}` }).lines), '[]', 'a load through a root link gives no line');
  eq(rows(s.root, 'SELECT d.title, i.path FROM document d JOIN import_source i ON i.import_source_id = d.import_source_id').map((row) => `${row.title}@${row.path}`).join(','),
    `${LAUNCH_REL}/risk-blk-a-r1.md@${s.root}/${LAUNCH_REL}/risk-blk-a-r1.md`, '...and writes the title and the source path of the real path');
  const before = allRows(s.root);
  eq(json(loadLaunch(s).lines), '[]', 'the next load by the real path gives no line');
  if (FOLDS) eq(json(loadLaunch(s, { root: s.root.toUpperCase(), folder: s.folder.toUpperCase() }).lines), '[]', '...and so does a load by the root in another letter case');
  ok(allRows(s.root) === before, '...and neither writes a row');
  eq(checkText(s.root), '', '...and the store passes check');

  const linked = launchRoot({ linkedRuns: true });
  put(linked, 'risk-blk-a-r1.md');
  eq(json(loadLaunch(linked).lines), '[]', 'a launch folder under a runs folder that is a link gives no line');
  eq(rows(linked.root, 'SELECT d.title, i.path FROM document d JOIN import_source i ON i.import_source_id = d.import_source_id').map((row) => `${row.title}@${row.path}`).join(','),
    `${LAUNCH_REL}/risk-blk-a-r1.md@${linked.runsReal}/${RUN}/launch-1/risk-blk-a-r1.md`, '...and takes the title of the path below the runs folder, with the canonical source path');
  eq(checkText(linked.root), '', '...and the store passes check');
  settled(linked, 'the linked runs folder');
}

section('the orders of arrival: a file before its record, a record before its file, and a replay of the record after a changed file');
{
  const agents = [{ id: 'a1', index: 1, label: 'develop blk-a r1' }, { id: 'a2', index: 2, label: 'develop-closing blk-a' }, { id: 'a3', index: 3, label: 'quality blk-a r2' }];
  const ingest = (s, at) => {
    writeRun(s.config, 'wf_order', { record: record(s, { runId: RUN }), agents });
    admin.ingestStore(s.root, { configDir: s.config, now: at });
  };

  const fileFirst = launchRoot();
  put(fileFirst, 'risk-blk-a-r1.md');
  put(fileFirst, 'risk-blk-a-r2.md');
  eq(json(loadLaunch(fileFirst).lines), '[]', 'file first: the load gives no line');
  eq(roundsOf(fileFirst), 'blk-a r1 0,blk-a r2 0', 'file first: the load adds rounds 1 and 2 with is_closing 0');
  ingest(fileFirst, clock += 1_000);
  eq(roundsOf(fileFirst), 'blk-a r1 0,blk-a r2 1', 'file first: the later ingest gives the closing round 2 is_closing 1');
  eq(json(loadLaunch(fileFirst).lines), '[]', 'file first: the next load gives no line');
  eq(callsOf(fileFirst), 'risk-blk-a-r1.md=develop@1,risk-blk-a-r2.md=develop@2', '...and each document takes its develop call');
  eq(checkText(fileFirst.root), '', '...and the store passes check');
  settled(fileFirst, 'file first');

  const recordFirst = storeRoot();
  const s = { ...recordFirst, folder: `${recordFirst.root}/${LAUNCH_REL}` };
  ingest(s, clock += 1_000);
  s.launchId = rows(s.root, 'SELECT launch_id FROM launch')[0]?.launch_id;
  put(s, 'risk-blk-a-r1.md');
  put(s, 'risk-blk-a-r2.md');
  eq(json(loadLaunch(s).lines), '[]', 'record first: the load gives no line');
  eq(callsOf(s), 'risk-blk-a-r1.md=develop@1,risk-blk-a-r2.md=develop@2', 'record first: each document takes its develop call');
  eq(roundsOf(s), 'blk-a r1 0,blk-a r2 1', 'record first: the closing round keeps is_closing 1');
  put(s, 'risk-blk-a-r2.md', 'changed');
  eq(json(loadLaunch(s).lines), '[]', 'a changed file gives no line');
  ingest(s, clock += 1_000);
  eq(callsOf(s), 'risk-blk-a-r1.md=develop@1,risk-blk-a-r2.md=develop@2,risk-blk-a-r2.md=develop@2', 'a replay of the record after the changed file leaves the replace and its call');
  eq(roundsOf(s), 'blk-a r1 0,blk-a r2 1', '...and the rounds as they are');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the replay');
}

section('the pulls: an id takes a row per entry it names, a held row keeps its revision, a retired, gone or moved entry keeps its row, an id removed from the text drops its row, and each unfit id gives one line at its first line on a new text');
{
  const s = launchRoot();
  writeAt(s.root, 'backlog/app/bl-one.md', backlogText(['bl-one-1', 'bl-one-2', 'bl-one-3']));
  writeAt(s.root, 'backlog/app/bl-two.md', backlogText(['bl-two-1']));
  writeAt(s.root, 'backlog/old/bl-two.md', backlogText(['bl-two-1']));
  loadEntries(s);
  put(s, 'PULLED-blk-a.md', `${BOM}bl-one-1\nbl-two-1\n\nbl-none-1\nbl-one\n  \nbl-one-1\nbl-none-1\nbl-one-2\nbl-one-3\n`);
  eq(json(loadLaunch(s).lines), json([
    pullLine(s, 'blk-a', 2, 'bl-two-1', MANY_ENTRIES), pullLine(s, 'blk-a', 4, 'bl-none-1', NO_ENTRY), pullLine(s, 'blk-a', 5, 'bl-one', NO_ENTRY),
  ]), 'an id two entries hold, an id that names no entry and an id with no -<n> ending each give one line at the first line that names it, and a blank line, the byte order mark and an id named twice give none');
  eq(pullsOf(s), 'blk-a|bl-one-1|r1,blk-a|bl-one-2|r1,blk-a|bl-one-3|r1,blk-a|bl-two-1|r1,blk-a|bl-two-1-dup-2|r1',
    '...and each entry an id names takes one row at its newest revision, two for the id two entries hold');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the pulls');

  writeAt(s.root, 'backlog/app/bl-one.md', backlogText(['bl-one-1', 'bl-one-2'], 'a newer what'));
  loadEntries(s);
  raw(s.root, (db) => db.prepare("UPDATE entry SET retired_at_launch_id = ? WHERE key = 'bl-two-1'").run(s.launchId));
  eq(rows(s.root, `SELECT e.key, max(r.n) AS n, e.gone_at IS NOT NULL AS gone FROM entry e JOIN entry_revision r ON r.entry_id = e.entry_id
    WHERE e.key LIKE 'bl-one-%' GROUP BY e.entry_id ORDER BY e.key`).map((row) => `${row.key} r${row.n}${row.gone ? ' gone' : ''}`).join(','),
  'bl-one-1 r2,bl-one-2 r2,bl-one-3 r1 gone', 'the entry load gives two entries a newer revision and marks the third gone');
  settled(s, 'a newer revision, a retired and a gone entry');
  eq(pullsOf(s), 'blk-a|bl-one-1|r1,blk-a|bl-one-2|r1,blk-a|bl-one-3|r1,blk-a|bl-two-1|r1,blk-a|bl-two-1-dup-2|r1',
    '...so each held row keeps the revision of its pull, and the rows of the retired and the gone entry stay');

  raw(s.root, (db) => db.prepare("UPDATE plan SET name = 'backlog/app/moved' WHERE name = 'backlog/app/bl-one'").run());
  put(s, 'PULLED-blk-a.md', 'bl-one-1\nbl-none-1\nbl-two-1\n');
  eq(json(loadLaunch(s).lines), json([pullLine(s, 'blk-a', 1, 'bl-one-1', NO_ENTRY), pullLine(s, 'blk-a', 2, 'bl-none-1', NO_ENTRY), pullLine(s, 'blk-a', 3, 'bl-two-1', MANY_ENTRIES)]),
    'a changed text gives the line of each unfit id, an id whose entry no longer fits the rule included');
  eq(pullsOf(s), 'blk-a|bl-one-1|r1,blk-a|bl-two-1|r1,blk-a|bl-two-1-dup-2|r1',
    '...and the ids removed from the text drop their rows, the gone entry\'s included, while the row of an entry that no longer fits the rule stays');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the removed ids');
}

section('the orders of arrival of a pull: the entry first, the pulled list first, whose row a later load adds with no line, and a replay of the same text');
{
  const entryFirst = launchRoot();
  writeAt(entryFirst.root, 'backlog/app/bl-one.md', backlogText(['bl-one-1']));
  loadEntries(entryFirst);
  put(entryFirst, 'PULLED-blk-a.md', 'bl-one-1\n');
  eq(json(loadLaunch(entryFirst).lines), '[]', 'entry first: the load gives no line');
  eq(pullsOf(entryFirst), 'blk-a|bl-one-1|r1', 'entry first: ...and writes the row');
  eq(checkText(entryFirst.root), '', 'entry first: ...and the store passes check');
  settled(entryFirst, 'entry first');

  const listFirst = launchRoot();
  put(listFirst, 'PULLED-blk-a.md', 'bl-one-1\n');
  eq(json(loadLaunch(listFirst).lines), json([pullLine(listFirst, 'blk-a', 1, 'bl-one-1', NO_ENTRY)]), 'list first: the id gives its line');
  eq(pullsOf(listFirst), '', 'list first: ...and no row');
  writeAt(listFirst.root, 'backlog/app/bl-one.md', backlogText(['bl-one-1']));
  loadEntries(listFirst);
  eq(json(loadLaunch(listFirst).lines), '[]', 'list first: the load after the entry arrives gives no line');
  eq(pullsOf(listFirst), 'blk-a|bl-one-1|r1', 'list first: ...and adds the row');
  eq(checkText(listFirst.root), '', 'list first: ...and the store passes check');
  settled(listFirst, 'list first');

  put(listFirst, 'PULLED-blk-a.md', 'bl-one-1\n');
  settled(listFirst, 'a replay of the same text');
}

section('the units of the pulls: a unit with pull rows and no pulled list keeps them, and two units of one launch each follow their own list');
{
  const s = launchRoot({ units: ['blk-a', 'blk-b', 'blk-c'] });
  writeAt(s.root, 'backlog/app/bl-one.md', backlogText(['bl-one-1', 'bl-one-2']));
  loadEntries(s);
  raw(s.root, (db) => db.prepare(`INSERT INTO unit_entry(unit_id, entry_id, via, entry_revision_id) SELECT u.unit_id, e.entry_id, 'pulled', r.entry_revision_id
    FROM unit u, entry e JOIN entry_revision r ON r.entry_id = e.entry_id WHERE u.key = 'blk-c' AND e.key = 'bl-one-1'`).run());
  put(s, 'PULLED-blk-a.md', 'bl-one-1\n');
  put(s, 'PULLED-blk-b.md', 'bl-one-2\n');
  eq(json(loadLaunch(s).lines), '[]', 'two pulled lists of fitting ids give no line');
  eq(pullsOf(s), 'blk-a|bl-one-1|r1,blk-b|bl-one-2|r1,blk-c|bl-one-1|r1', '...and each unit takes the rows of its own list, and blk-c, with no pulled list, keeps its row');
  put(s, 'PULLED-blk-a.md', 'bl-one-2\n');
  eq(json(loadLaunch(s).lines), '[]', 'a changed list of fitting ids gives no line');
  eq(pullsOf(s), 'blk-a|bl-one-2|r1,blk-b|bl-one-2|r1,blk-c|bl-one-1|r1', '...and moves the rows of its unit alone');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the units');
}

section('the pull lines: a removed pulled list keeps its rows and gives no line, and a unit follows its newest pulled-list document');
{
  const s = launchRoot();
  writeAt(s.root, 'backlog/app/bl-one.md', backlogText(['bl-one-1', 'bl-one-2']));
  loadEntries(s);
  put(s, 'PULLED-blk-a.md', 'bl-one-1\nbl-none-1\n');
  eq(json(loadLaunch(s).lines), json([pullLine(s, 'blk-a', 2, 'bl-none-1', NO_ENTRY)]), 'a pulled list of a new text gives its line');
  rmSync(`${s.folder}/PULLED-blk-a.md`);
  writeAt(s.root, 'backlog/app/bl-none.md', backlogText(['bl-none-1']));
  loadEntries(s);
  eq(json(loadLaunch(s).lines), '[]', 'a removed pulled list gives no line');
  eq(pullsOf(s), 'blk-a|bl-none-1|r1,blk-a|bl-one-1|r1', '...and its document keeps its rows and adds the row of an entry the store now holds');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the removed pulled list');

  const copy = `${s.root}/runs/${RUN}/launch-1-copy`;
  writeAt(copy, 'PULLED-blk-a.md', 'bl-one-2\nbl-none-2\n');
  eq(json(loadLaunch(s, { folder: copy }).lines), json([`${copy}/PULLED-blk-a.md: line 2: pulled bl-none-2: ${NO_ENTRY}`]),
    'a second pulled-list document of the unit, read from another folder of the launch, gives its line');
  eq(pullsOf(s), 'blk-a|bl-one-2|r1', '...and the unit follows that newest document');
  eq(json(loadLaunch(s).lines), '[]', 'a load of the first folder gives no line');
  eq(pullsOf(s), 'blk-a|bl-one-2|r1', '...and keeps the rows of the newest document');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('the import writes its documents and report counts through the shared writer as before');
{
  const s = storeRoot({ marker: false });
  for (const rel of ['risk-blk-a-r1.md', 'risk-blk-a-r2.md', 'gate/quality-review-blk-a-r1.md', 'SWEEP.md', 'commit-blk-a.txt']) put(s, rel);
  writeRun(s.config, 'wf_import', { record: record(s, { runId: RUN }), agents: [{ id: 'a1', index: 1, label: 'develop blk-a r1' }] });
  const report = importer.importStore(s.root, { configDir: s.config, now: T + 1_000 });
  const lines = importer.importReport(report);
  for (const line of ['written: document of kind risk: 2', 'written: document of kind quality-review: 1', 'written: document of kind sweep-report: 1',
    'written: document of kind commit-message: 1', 'written: round from a round file: 1', 'written: unit from a round file: 0',
    'written: import_source from the run folder phase: 5', 'written: document with seq above 0: 0']) {
    ok(lines.includes(line), `the import report holds "${line}"`);
  }
  eq(countOf(s, 'document') - rows(s.root, "SELECT count(*) AS n FROM document WHERE is_current = 1 AND replaces_document_id IS NULL")[0].n, 0, '...and every document it writes is current and replaces none');
  eq(checkText(s.root), '', '...and the store passes check');
}

}

removeTempFolders();
