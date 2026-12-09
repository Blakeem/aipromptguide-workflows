// tools/store-import.mjs loadNotesFolder: the load of one notes folder into documents of one run through the shared
// writer, its folder checks, its one transaction, the run of the folder, its listing, the notes kinds, the replace of a
// changed file, and a folder the import wrote. Every root, store and host config folder lies under os.tmpdir().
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
const NAME = 'run-d-notes';
const json = (value) => JSON.stringify(value);
const slashed = (text) => text.replace(/\\/g, '/');
const realFolder = () => slashed(realpathSync.native(tempFolder()));
const NOT_TEXT = 'the file is no UTF-8 text, so the load left it out';
let clock = T + 100_000;

const checkText = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
const allRows = (root) => raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
  .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => json(r)).sort().join(' | ')}`).join('\n'));

/** Inserts the runs `keys` of project 1 into the store of `root`, and returns their ids by key. */
const addRuns = (root, keys) => raw(root, (db) => Object.fromEntries(keys.map((key) => [key,
  db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, ?, ?, ?) RETURNING run_id').get(key, key, T).run_id])));

/**
 * A root in store mode with the runs `runs` written by SQL and the folder runs/<name>, as { root, config, name, folder,
 * runIds, ids }: runIds the id of each run by key, and ids the ids of `runs` in their order.
 */
function notesRoot({ runs = ['run-d'], name = NAME } = {}) {
  const s = storeRoot();
  const folder = `${s.root}/runs/${name}`;
  mkdirSync(folder, { recursive: true });
  const runIds = addRuns(s.root, runs);
  return { ...s, name, folder, runIds, ids: runs.map((key) => runIds[key]) };
}

/** Writes `text` at `rel` below the notes folder of `s`. */
const put = (s, rel, text = `Text of ${rel}.\n`) => writeAt(s.folder, rel, text);

/** What loadNotesFolder returns for `s` at the next time of the clock, or `error: <code or message>` as its one line. */
function loadNotes(s, { folder = s.folder, root = s.root, runIds = s.ids, now = (clock += 1_000), conn = null } = {}) {
  if (typeof importer.loadNotesFolder !== 'function') return { lines: ['store-import.mjs exports no loadNotesFolder'] };
  const db = conn ?? admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try {
    return importer.loadNotesFolder(db, { root, folder, runIds, now });
  } catch (err) {
    return { lines: [`error: ${err.code ?? err.message}`] };
  } finally {
    if (conn === null) db.close();
  }
}

/** A load of `s` with `options` that writes no row and gives `lines`, the lines of each pass, named `name`. */
function settled(s, name, lines = [], options = {}) {
  const before = allRows(s.root);
  eq(json(loadNotes(s, options).lines), json(lines), `${name}: the next load gives only the lines of each pass`);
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

/** Each notes document as `<part>|<kind>|<run key>|<scope>|seq <n>|<current>|<replaced part>`, in id order. */
const docsOf = (s) => rows(s.root, `SELECT d.part, d.kind, r.key, d.scope_case, d.seq, d.is_current, p.part AS replaced FROM document d
  LEFT JOIN run r ON r.run_id = d.run_id LEFT JOIN document p ON p.document_id = d.replaces_document_id WHERE d.title LIKE 'runs/%' ORDER BY d.document_id`)
  .map((d) => [d.part, d.kind, d.key ?? '-', d.scope_case, `seq ${d.seq}`, d.is_current === 1 ? 'current' : 'old', d.replaced ?? '-'].join('|'));
/** The notes documents whose title is not `runs/` and their part, or whose format is not that of their extension. */
const offTitles = (s) => rows(s.root, "SELECT part, title, format FROM document WHERE title LIKE 'runs/%'")
  .filter((d) => d.title !== `runs/${d.part}` || d.format !== (d.part.endsWith('.md') ? 'md' : 'txt')).map((d) => `${d.part}@${d.title}@${d.format}`).join(',');
/** The text of the current document of the part `<name>/<rel>`. */
const textOf = (s, rel) => rows(s.root, 'SELECT b.text FROM document d JOIN document_body b ON b.body_id = d.body_id WHERE d.part = ? AND d.is_current = 1',
  `${s.name}/${rel}`)[0]?.text;
/** The notes load's import_source rows as `<path below the runs folder>`, in id order. */
const sourcesOf = (s) => rows(s.root, "SELECT path FROM import_source WHERE importer_version = 'round-load-1' ORDER BY import_source_id")
  .map((row) => row.path.slice(`${s.root}/runs/`.length));

/**
 * Inserts a document of run `runId`, or of project 1 when it is null, with `part`, `isCurrent` and `title`, as the import
 * or a load of another folder would leave one.
 */
const seedDocument = (s, runId, part, isCurrent = 1, title = `runs/${part}`) => raw(s.root, (db) => {
  const text = `seed ${part}`;
  const bodyId = db.prepare('INSERT INTO document_body(sha256, bytes, text, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(sha256) DO UPDATE SET bytes = bytes RETURNING body_id')
    .get(createHash('sha256').update(text, 'utf8').digest('hex'), Buffer.byteLength(text), text, T).body_id;
  db.prepare(`INSERT INTO document(project_id, run_id, part, kind, seq, title, format, body_id, is_current, scope_case, created_at)
    VALUES (1, ?, ?, 'notes', 0, ?, 'md', ?, ?, ?, ?)`).run(runId, part, title, bodyId, isCurrent, runId === null ? 'project' : 'run', T);
});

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

if (typeof importer.loadNotesFolder !== 'function' || admin.loadError || storeDb.loadError) {
  ok(false, `store-import.mjs exports loadNotesFolder and the store tools load (${(importer.loadError ?? admin.loadError ?? storeDb.loadError)?.message ?? 'no export'})`);
} else {

section('the folder: a missing folder, a file, a folder in a state folder, outside the root or through a link, and a name of no notes form open no transaction and give no line, and a name that is the key of a run writes nothing');
{
  const s = notesRoot();
  put(s, 'SURVEY.md');
  writeAt(s.root, 'runs/a-notes-file', 'x');
  writeAt(s.root, 'runs/run-d/x-notes/a.md', 'a');
  writeAt(s.root, 'runs/run-d-extra/a.md', 'a');
  const outside = `${realFolder()}/runs/${NAME}`;
  writeAt(outside, 'a.md', 'a');
  const elsewhere = `${realFolder()}/y-notes`;
  writeAt(elsewhere, 'a.md', 'a');
  symlinkSync(elsewhere, `${s.root}/runs/z-notes`, 'junction');
  const before = allRows(s.root);
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  const lock = new DatabaseSync(join(s.root, 'aipg-store.db'));
  conn.exec('PRAGMA busy_timeout = 0');
  lock.exec('BEGIN IMMEDIATE');
  try {
    for (const [name, folder] of [
      ['a missing folder', `${s.root}/runs/gone-notes`], ['a path that names a file', `${s.root}/runs/a-notes-file`],
      ['a path through a file', `${s.root}/runs/a-notes-file/b-notes`], ['a folder in a state folder', `${s.root}/runs/run-d/x-notes`],
      ['a name of no notes form', `${s.root}/runs/run-d-extra`], ['a folder outside the root', outside], ['a notes folder that is a link', `${s.root}/runs/z-notes`],
    ]) {
      eq(json(loadNotes(s, { conn, folder }).lines), '[]', `${name} gives no line and opens no transaction`);
    }
  } finally {
    lock.exec('ROLLBACK');
    lock.close();
    conn.close();
  }
  ok(allRows(s.root) === before, '...and none of them writes a row');
  eq(checkText(s.root), '', '...and the store passes check');

  // The notes form is matched in its letter case, so only the part before it changes case.
  const keyed = notesRoot({ runs: ['run-d', 'run-k-notes'], name: FOLDS ? 'RUN-K-notes' : 'run-k-notes' });
  put(keyed, 'SURVEY.md');
  const keyedBefore = allRows(keyed.root);
  eq(json(loadNotes(keyed, { runIds: [keyed.runIds['run-d']] }).lines), '[]', `a folder whose name is the key of a run${FOLDS ? ' in another letter case' : ''} gives no line`);
  ok(allRows(keyed.root) === keyedBefore, '...and writes nothing');
}

section('the transaction: an empty folder, a runIds of no held run, a failure in it, a busy store, a later text and a folder gone at the listing');
{
  const s = notesRoot();
  const before = allRows(s.root);
  eq(json(loadNotes(s).lines), '[]', 'an empty notes folder gives no line');
  ok(allRows(s.root) === before, '...and writes no row');

  put(s, 'SURVEY.md');
  const failure = (cause) => `${s.folder}: the load wrote nothing for the folder, and the next load tries again: ${cause}`;
  const noRun = 'The load names no run of the notes folder, since runIds holds no run id.';
  for (const [name, runIds, cause] of [
    ['a runIds of a run the store lacks', [999_999], 'The store holds no run of run_id 999999.'],
    ['a runIds that adds a run the store lacks to a held one', [s.ids[0], 999_999], 'The store holds no run of run_id 999999.'],
    ['an empty runIds', [], noRun], ['a runIds that is no list', 'run-d', noRun],
  ]) {
    eq(json(loadNotes(s, { runIds }).lines), json([failure(cause)]), `${name} gives the folder line`);
    ok(allRows(s.root) === before, `${name}: ...and writes nothing`);
  }

  put(s, 'plain.md');
  raw(s.root, (db) => db.exec("CREATE TRIGGER test_refusal BEFORE INSERT ON document WHEN NEW.part LIKE '%plain.md' BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"));
  eq(json(loadNotes(s).lines), json([failure('refused by the test')]), 'a failure inside the transaction gives the folder line');
  ok(allRows(s.root) === before, '...and rolls back every row, those of the file before it and the source rows included');
  raw(s.root, (db) => db.exec('DROP TRIGGER test_refusal'));
  eq(json(loadNotes(s).lines), '[]', 'the load after the cause is gone gives no line');
  eq(docsOf(s).join(','), `${NAME}/SURVEY.md|survey-digest|run-d|run|seq 0|current|-,${NAME}/plain.md|notes|run-d|run|seq 0|current|-`, '...and writes the documents');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'after the failure');

  put(s, 'plain.md', 'busy text');
  const busyBefore = allRows(s.root);
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  const lock = new DatabaseSync(join(s.root, 'aipg-store.db'));
  conn.exec('PRAGMA busy_timeout = 0');
  lock.exec('BEGIN IMMEDIATE');
  const busy = (() => { try { return loadNotes(s, { conn }); } finally { lock.exec('ROLLBACK'); lock.close(); conn.close(); } })();
  eq(json(busy.lines), json(['error: STORE_BUSY']), 'a busy store throws the busy StoreError');
  ok(allRows(s.root) === busyBefore, '...and writes nothing');

  const later = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try {
    eq(json(loadNotes(s, { conn: seamed(later, () => put(s, 'plain.md', 'later text')) }).lines), '[]', 'a file written after the call and before its transaction gives no line');
  } finally {
    later.close();
  }
  eq(textOf(s, 'plain.md'), 'later text', '...and loads with the text it holds when the transaction runs');
  settled(s, 'after the later text');

  const gone = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  const goneBefore = allRows(s.root);
  put(s, 'plain.md', 'text of a gone folder');
  try {
    eq(json(loadNotes(s, { conn: seamed(gone, () => renameSync(s.folder, `${realFolder()}/away`)) }).lines), '[]', 'a folder gone when the transaction lists it gives no line');
  } finally {
    gone.close();
  }
  ok(allRows(s.root) === goneBefore, '...and writes nothing');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('the run of the folder: the run that holds a current document of the folder, the first in key order, else the first run in key order of runIds, and a run that names the folder later moves nothing');
{
  const s = notesRoot({ runs: ['run-b', 'run-a'], name: 'run-b-notes' });
  put(s, 'a.md');
  eq(json(loadNotes(s).lines), '[]', 'a folder with no held document gives no line');
  eq(docsOf(s).join(','), 'run-b-notes/a.md|notes|run-a|run|seq 0|current|-', '...and writes on the first run in key order of runIds');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the first run of runIds');

  const plan = notesRoot({ runs: ['plan-x', 'plan-x-refine'], name: 'plan-x-notes' });
  put(plan, 'critic-r1.md');
  const refineOnly = [plan.runIds['plan-x-refine']];
  eq(json(loadNotes(plan, { runIds: refineOnly }).lines), '[]', 'a first load whose runIds holds the refine run alone gives no line');
  eq(docsOf(plan).join(','), 'plan-x-notes/critic-r1.md|notes|plan-x-refine|run|seq 0|current|-', '...and writes on the refine run');
  put(plan, 'develop-blk-a-r1.md');
  eq(json(loadNotes(plan, { runIds: [plan.runIds['plan-x'], plan.runIds['plan-x-refine']] }).lines), '[]', 'a later load whose runIds adds the develop run, whose key sorts first, gives no line');
  eq(docsOf(plan).join(','), ['plan-x-notes/critic-r1.md|notes|plan-x-refine|run|seq 0|current|-', 'plan-x-notes/develop-blk-a-r1.md|notes|plan-x-refine|run|seq 0|current|-'].join(','),
    '...and keeps the refine run, so each file has one current document');
  eq(checkText(plan.root), '', '...and the store passes check');
  settled(plan, 'the kept run', [], { runIds: plan.ids });

  const held = notesRoot({ runs: ['run-a', 'run-b', 'run-c'] });
  put(held, 'first.md');
  seedDocument(held, held.runIds['run-a'], `${NAME}/state.md`, 1, `runs/run-a/${NAME}/state.md`);
  seedDocument(held, null, `${NAME}/first.md`);
  eq(json(loadNotes(held, { runIds: [held.runIds['run-c']] }).lines), '[]', 'a first load on run-c gives no line');
  eq(docsOf(held).join(','), [`${NAME}/state.md|notes|run-a|run|seq 0|current|-`, `${NAME}/first.md|notes|-|project|seq 0|current|-`,
    `${NAME}/first.md|notes|run-c|run|seq 0|current|-`].join(','),
  '...and writes on run-c, since a document of a state folder whose part starts with the name holds no document of the folder, and a document the import wrote on the project stays current');
  seedDocument(held, held.runIds['run-a'], `${NAME.toUpperCase()}/case.md`);
  seedDocument(held, held.runIds['run-a'], `${NAME}x/prefix.md`);
  seedDocument(held, held.runIds['run-a'], `${NAME}/old.md`, 0);
  put(held, 'second.md');
  eq(json(loadNotes(held, { runIds: [held.runIds['run-a']] }).lines), '[]', 'a load whose runIds names run-a alone gives no line');
  eq(docsOf(held).filter((doc) => doc.startsWith(`${NAME}/`)).slice(2).join(','), [`${NAME}/first.md|notes|run-c|run|seq 0|current|-`, `${NAME}/old.md|notes|run-a|run|seq 0|old|-`,
    `${NAME}/second.md|notes|run-c|run|seq 0|current|-`].join(','), '...and writes on run-c, since a part in another letter case, a part with no slash after the name and a document that is not current hold no document of the folder');
  seedDocument(held, held.runIds['run-b'], `${NAME}/seeded.md`);
  put(held, 'third.md');
  eq(json(loadNotes(held, { runIds: [held.runIds['run-c']] }).lines), '[]', 'a load after run-b holds a document of the folder too gives no line');
  eq(docsOf(held).at(-1), `${NAME}/third.md|notes|run-b|run|seq 0|current|-`, '...and writes on run-b, the first in key order of the two runs that hold one');
  eq(checkText(held.root), '', '...and the store passes check');
  settled(held, 'the held run');
}

section('the listing: scratch folders at two depths and links give nothing, a scripts folder is listed, and a file in a subfolder with a Q1: line is notes');
{
  const s = notesRoot();
  put(s, 'a.md');
  put(s, 'scripts/e.md');
  put(s, 'sub/answers.md', 'Q1: yes\n');
  for (const rel of ['scratch/b.md', 'sub/scratch/c.md']) put(s, rel);
  if (FOLDS) put(s, 'Scratch/d.md');
  const elsewhere = realFolder();
  writeAt(elsewhere, 'f.md', 'f');
  symlinkSync(elsewhere, `${s.folder}/linked`, 'junction');
  let fileLink = true;
  try { symlinkSync(`${elsewhere}/f.md`, `${s.folder}/link.md`, 'file'); } catch { fileLink = false; }
  eq(json(loadNotes(s).lines), '[]', 'the listing gives no line');
  eq(docsOf(s).join(','), [`${NAME}/a.md|notes|run-d|run|seq 0|current|-`, `${NAME}/scripts/e.md|notes|run-d|run|seq 0|current|-`, `${NAME}/sub/answers.md|notes|run-d|run|seq 0|current|-`].join(','),
    '...and only the files outside the scratch folders and the links give documents, the file in a subfolder as notes');
  eq(sourcesOf(s).join(','), `${NAME}/a.md,${NAME}/scripts/e.md,${NAME}/sub/answers.md`, '...and a source row is written for each file the load read and no other');
  ok(!fileLink || !docsOf(s).some((doc) => doc.startsWith(`${NAME}/link.md|`)), fileLink ? '...and a link to a file gives no document' : 'skipped: this platform or user makes no link to a file');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the listing');
}

section('the files: each notes kind takes its part, title, run and scope, a file with no text an empty body, and a file of no UTF-8 text or that cannot be read gives its line on each load');
{
  const s = notesRoot();
  put(s, 'SURVEY.md', 'digest');
  put(s, 'develop-blk-a-r1.md', 'Intro\r\nQ1: yes\r\n');
  put(s, 'plain.md', 'plain text with Q1: inside');
  put(s, 'empty.txt', '');
  writeFileSync(`${s.folder}/bad.md`, Buffer.from([0xc3, 0x28]));
  const notText = `${s.folder}/bad.md: ${NOT_TEXT}`;
  eq(json(loadNotes(s).lines), json([notText]), 'only the file of no UTF-8 text gives a line');
  eq(docsOf(s).join(','), [`${NAME}/SURVEY.md|survey-digest|run-d|run|seq 0|current|-`, `${NAME}/develop-blk-a-r1.md|survey-answers|run-d|run|seq 0|current|-`,
    `${NAME}/empty.txt|notes|run-d|run|seq 0|current|-`, `${NAME}/plain.md|notes|run-d|run|seq 0|current|-`].join(','), '...and each other file gives a document of its notes kind on the run');
  eq(offTitles(s), '', '...whose title is runs/ and its part, and whose format is that of its extension');
  eq(textOf(s, 'empty.txt'), '', '...and the file with no text an empty body');
  eq(sourcesOf(s).join(','), [`${NAME}/SURVEY.md`, `${NAME}/develop-blk-a-r1.md`, `${NAME}/empty.txt`, `${NAME}/plain.md`].join(','), '...and the file of no UTF-8 text writes no source row');

  const unreadable = put(s, 'locked.md');
  const denied = denyRead(unreadable);
  let readable = true;
  try { readFileSync(unreadable); } catch { readable = false; }
  if (!denied || readable) {
    ok(true, 'skipped: this platform or user makes no unreadable file');
    if (denied) allowRead(unreadable);
  } else {
    const loads = [];
    try { loads.push(loadNotes(s).lines, loadNotes(s).lines); } finally { allowRead(unreadable); }
    for (const [i, lines] of loads.entries()) {
      ok(lines.length === 2 && lines[0] === notText && lines[1].startsWith(`${unreadable}: the file cannot be read, so the load left it out: `), `load ${i + 1}: a file that cannot be read gives its line (${lines.join(' | ')})`);
    }
    ok(!sourcesOf(s).includes(`${NAME}/locked.md`), '...and writes no source row');
  }
  rmSync(unreadable);
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the files', [notText]);
}

section('a changed file: an answer file that gains a section, a digest written again and a plain file that gains its first Q1: line each replace their document, and a removed file keeps its document');
{
  const s = notesRoot();
  put(s, 'develop-blk-a-r1.md', 'Q1: yes\n');
  put(s, 'SURVEY.md', 'digest one');
  put(s, 'plain.md', 'no answer yet');
  put(s, 'gone.md', 'gone soon');
  eq(json(loadNotes(s).lines), '[]', 'the first load gives no line');
  put(s, 'develop-blk-a-r1.md', 'Q1: yes\n\nQ2: no\n');
  put(s, 'SURVEY.md', 'digest two');
  put(s, 'plain.md', 'no answer yet\nQ1: now one');
  rmSync(`${s.folder}/gone.md`);
  eq(json(loadNotes(s).lines), '[]', 'the load of the changed files gives no line');
  eq(docsOf(s).join(','), [
    `${NAME}/SURVEY.md|survey-digest|run-d|run|seq 0|old|-`, `${NAME}/develop-blk-a-r1.md|survey-answers|run-d|run|seq 0|old|-`,
    `${NAME}/gone.md|notes|run-d|run|seq 0|current|-`, `${NAME}/plain.md|notes|run-d|run|seq 0|old|-`,
    `${NAME}/SURVEY.md|survey-digest|run-d|run|seq 0|current|${NAME}/SURVEY.md`, `${NAME}/develop-blk-a-r1.md|survey-answers|run-d|run|seq 0|current|${NAME}/develop-blk-a-r1.md`,
    `${NAME}/plain.md|survey-answers|run-d|run|seq 0|current|${NAME}/plain.md`,
  ].join(','), '...and each changed file replaces its document with the old seq, the plain file with the kind survey-answers, and the removed file keeps its document current');
  eq(textOf(s, 'develop-blk-a-r1.md'), 'Q1: yes\n\nQ2: no\n', '...and the current answer document holds the new section');
  eq(checkText(s.root), '', '...and the store passes check');
  settled(s, 'the changed files');
}

section('the paths: a root named through a link gives the titles and source paths of its real path, a folder the import wrote takes no row under any spelling, and one it read through a link takes a source row per file');
{
  const s = notesRoot();
  put(s, 'SURVEY.md');
  const link = `${tempFolder()}/root-link`;
  symlinkSync(s.root, link, 'junction');
  eq(json(loadNotes(s, { root: link, folder: `${link}/runs/${NAME}` }).lines), '[]', 'a load through a root link gives no line');
  eq(rows(s.root, 'SELECT d.title, i.path FROM document d JOIN import_source i ON i.import_source_id = d.import_source_id').map((row) => `${row.title}@${row.path}`).join(','),
    `runs/${NAME}/SURVEY.md@${s.folder}/SURVEY.md`, '...and writes the title and the source path of the real path');
  settled(s, 'the next load by the real path');
  if (FOLDS) settled(s, 'a load by the root in another letter case', [], { root: s.root.toUpperCase(), folder: s.folder.toUpperCase() });
  eq(checkText(s.root), '', '...and the store passes check');

  /** A root whose import, through `importRoot` when given, wrote the notes folder of run-d, which a record names with a space on each side. */
  const imported = (importRoot = null) => {
    const r = storeRoot({ marker: false });
    const folder = `${r.root}/runs/${NAME}`;
    const base = record(r, { runId: 'run-d' });
    writeAt(folder, 'SURVEY.md', 'digest');
    writeAt(folder, 'develop-blk-a-r1.md', 'Q1: yes\n');
    writeAt(folder, 'sub/plain.md', 'Q1: in a subfolder');
    writeRun(r.config, 'wf_d', { record: { ...base, args: { ...base.args, notes: { dir: ` ${folder} ` } } } });
    importer.importStore(importRoot?.(r) ?? r.root, { configDir: r.config, now: T + 1_000 });
    const runIds = addRuns(r.root, ['run-a']);
    const runD = rows(r.root, "SELECT run_id FROM run WHERE key = 'run-d'")[0]?.run_id;
    return { ...r, name: NAME, folder, runIds: { ...runIds, 'run-d': runD }, ids: [runIds['run-a'], runD] };
  };
  const expected = [`${NAME}/SURVEY.md|survey-digest|run-d|run|seq 0|current|-`, `${NAME}/develop-blk-a-r1.md|survey-answers|run-d|run|seq 0|current|-`,
    `${NAME}/sub/plain.md|notes|run-d|run|seq 0|current|-`].join(',');

  const direct = imported();
  eq(docsOf(direct).join(','), expected, 'the import writes each notes file on run-d');
  settled(direct, 'a load of a folder the import wrote, whose runIds lists run-a first');
  const directLink = `${tempFolder()}/root-link`;
  symlinkSync(direct.root, directLink, 'junction');
  settled(direct, '...and a load of it through a root link', [], { root: directLink, folder: `${directLink}/runs/${NAME}` });
  if (FOLDS) settled(direct, '...and a load of it by the root in another letter case', [], { root: direct.root.toUpperCase(), folder: direct.folder.toUpperCase() });
  eq(checkText(direct.root), '', '...and the store passes check');

  let throughLink = null;
  const viaLink = imported((r) => {
    throughLink = `${realFolder()}/root-link`;
    symlinkSync(r.root, throughLink, 'junction');
    return throughLink;
  });
  const documentsBefore = rows(viaLink.root, 'SELECT * FROM document').map((row) => json(row)).join('\n');
  eq(json(loadNotes(viaLink).lines), '[]', 'a load of a folder the import read through a root link gives no line');
  ok(rows(viaLink.root, 'SELECT * FROM document').map((row) => json(row)).join('\n') === documentsBefore, '...and writes no document');
  eq(docsOf(viaLink).join(','), expected, '...so the import\'s documents stay the current ones on run-d');
  eq(sourcesOf(viaLink).join(','), [`${NAME}/SURVEY.md`, `${NAME}/develop-blk-a-r1.md`, `${NAME}/sub/plain.md`].join(','), '...and writes one source row per file under its canonical path');
  eq(rows(viaLink.root, "SELECT path FROM import_source WHERE importer_version = 'import-1' AND path LIKE ? ORDER BY path", `%/runs/${NAME}/%`).map((row) => row.path).join(','),
    [`${throughLink}/runs/${NAME}/SURVEY.md`, `${throughLink}/runs/${NAME}/develop-blk-a-r1.md`, `${throughLink}/runs/${NAME}/sub/plain.md`].join(','), '...beside the import\'s source rows under the link');
  eq(checkText(viaLink.root), '', '...and the store passes check');
  settled(viaLink, 'the folder the import read through a link');
}

}

removeTempFolders();
