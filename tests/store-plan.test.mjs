// tools/store-plan.mjs: the first load of a plan file into the store, the load of an owner's edit with its status rule,
// the status change by hand, the render of a revision and the write-back of the store statuses into the file. Each case
// runs on a root under os.tmpdir() with a store and a marker, and ends with a store that passes check.
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import {
  MTIME, OTHER, REPO as PROJECT, T, fixBlock, markRoot, raw, removeTempFolders, rows, storeRoot, tempFolder, writeAt,
} from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const plan = await load('tools/store-plan.mjs');
const admin = await load('tools/store-admin.mjs');
const importer = await load('tools/store-import.mjs');
const storeDb = await load('tools/store-db.mjs');

const FOLDS = foldsCase(process.platform);
const SYNCED = '2026-09-01T00:00:00.000Z';
const BOM = String.fromCharCode(0xfeff);
const COMMAND = 'node tools/store-admin.mjs status <plan> <block> <status>';

const json = (value) => JSON.stringify(value);
const slashed = (text) => text.replace(/\\/g, '/');
const iso = (ms) => new Date(ms).toISOString();
const crlf = (text) => text.replaceAll('\n', '\r\n');
const E_ACUTE = String.fromCharCode(0xe9);
// The bytes an editor saves in Windows-1252, where the letter E_ACUTE is the one byte 0xE9 and no UTF-8 text.
const windows1252 = (text) => Buffer.from(text, 'latin1');

eq(plan.loadError?.message ?? null, null, 'tools/store-plan.mjs loads');

/** The error a call throws, or null, so a refusal is an assertable value. */
function thrown(fn) {
  try { fn(); return null; } catch (err) { return err; }
}

const checkLines = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};

/** A plan block, with a status line when `status` is not null. */
const block = (id, status = 'todo', body = `Body of ${id}.`) => `## Plan: ${id} - Title of ${id}\nmode: feature\ngate: green\n${status === null ? '' : `status: ${status}\n`}\n${body}\n\n`;
const head = (synced = null) => `goal: The goal\n${synced === null ? '' : `synced: ${synced}\n`}\n# The plan\n\n`;

const planRow = (root) => rows(root, `SELECT p.*, b.text AS recorded FROM plan p LEFT JOIN document_body b ON b.body_id = p.working_body_id`)[0];
const revisions = (root) => rows(root, `SELECT r.*, b.text AS source_text, pb.text AS preamble FROM plan_revision r
  LEFT JOIN document_body b ON b.body_id = r.source_body_id LEFT JOIN document_body pb ON pb.body_id = r.preamble_body_id ORDER BY r.rev`);
const statusesOf = (root) => Object.fromEntries(rows(root, 'SELECT key, status FROM block ORDER BY key').map((row) => [row.key, row.status]));
const events = (root, field = 'status') => rows(root, `SELECT e.*, b.key FROM status_event e LEFT JOIN block b ON e.subject_table = 'block' AND b.block_id = e.subject_id
  WHERE e.field = ? ORDER BY e.status_event_id`, field);
const eventLine = (e) => `${e.key ?? e.subject_table}:${e.old_value}>${e.new_value}:${e.actor}@${e.effective_at}${e.note === null ? '' : ':note'}`;

/** A store root with one plan file that a first load put into the store, as { root, file, text }. */
function loaded(text = `${head()}${block('a1', 'done')}${block('a2', null)}${block('a3', 'todo')}`) {
  const { root } = storeRoot();
  const file = writeAt(root, 'plans/alpha.md', text);
  plan.firstLoad(root, file, PROJECT, { now: T });
  return { root, file, text };
}

/** The render of the newest revision, read through a read-only connection. */
function render(root, blockId = null) {
  const db = storeDb.openStore(join(root, 'aipg-store.db'), { readOnly: true });
  try {
    const id = db.prepare('SELECT plan_revision_id FROM plan_revision ORDER BY rev DESC LIMIT 1').get().plan_revision_id;
    return blockId === null ? plan.renderOf(db, id) : plan.renderBlockOf(db, id, blockId);
  } finally {
    db.close();
  }
}

if (!plan.loadError) {

section('planTextOf drops the byte order mark and the status preamble lines, reads each CRLF line end as a line feed, and keeps a status line of a body or a fence');
{
  const body = 'Text.\nstatus: done\n\n```\nstatus: skip\n```';
  const text = `${head()}${block('a1', 'done', body)}${block('a2', null)}`;
  const bare = `${head()}${block('a1', null, body)}${block('a2', null)}`;
  eq(plan.planTextOf(text), bare, 'the plan text of a text is that text with its status preamble lines removed');
  eq(plan.planTextOf(`${BOM}${crlf(text)}`), bare, '...also with a byte order mark and CRLF line ends');
  eq(plan.planTextOf(`${head()}${block('a1', 'skip', body)}${block('a2', 'todo')}`), bare, '...so two texts that differ only in their status lines hold the same plan');
  eq(plan.planTextOf(`${head()}${block('a1', null, 'One\rtwo.')}`), `${head()}${block('a1', null, 'One\rtwo.')}`, '...and a carriage return that no line feed follows stays');
}

section('a first load adds the plan row, one draft revision, the store statuses and the import events, and records the text');
{
  const { root } = storeRoot();
  const text = `${head(SYNCED)}${block('a1', 'done')}${block('a2', null)}${block('a3', 'skip')}`;
  const file = writeAt(root, 'plans/sub/alpha.md', text);
  const result = plan.firstLoad(root, file, PROJECT, { now: T });
  const row = planRow(root);
  const revs = revisions(root);
  const synced = Date.parse(SYNCED);
  eq(json(result.statuses), json([{ blockId: 'a1', from: null, to: 'done' }, { blockId: 'a2', from: null, to: 'todo' }, { blockId: 'a3', from: null, to: 'skip' }]),
    'the first load reports each block it added with its status');
  eq(`${row.name}|${row.kind}|${row.state}|${row.writer_case}|${row.working_path}|${row.source}|${row.import_source_id}`,
    `plans/sub/alpha|authored|draft|none|${file}|store|null`, 'the plan row holds its name below the root without .md, kind authored, state draft and source store');
  eq(`${row.file_synced_at}|${row.recorded === text}`, `${synced}|true`, '...file_synced_at from the synced: key, and the file\'s text as the recorded text');
  eq(json(revs.map((r) => [r.rev, r.kind, r.title, r.goal, r.is_ordered, r.suite, r.sweep, r.loaded_by, r.import_source_id, r.source_ordinal])),
    json([[1, 'draft', null, 'The goal', 0, 'green', 'none', 'import', null, null]]), 'one draft revision, loaded by import, with the file head\'s values');
  eq(`${revs[0].source_path}|${revs[0].source_sha256}|${revs[0].source_text === text}|${revs[0].preamble === head(SYNCED)}|${revs[0].file_keys_json}`,
    `${file}|${createHash('sha256').update(text).digest('hex')}|true|true|${json({ synced: SYNCED })}`, '...whose source columns name the file, its bytes and its text');
  eq(json(rows(root, 'SELECT b.key, r.position, r.gate FROM block_revision r JOIN block b USING (block_id) ORDER BY r.position').map((r) => `${r.key}:${r.position}:${r.gate}`)),
    json(['a1:1:green', 'a2:2:green', 'a3:3:green']), '...with a block_revision row per block');
  eq(json(statusesOf(root)), json({ a1: 'done', a2: 'todo', a3: 'skip' }), 'each store status is the file status, todo for a block with no status key');
  eq(json([...events(root, 'state'), ...events(root)].map(eventLine)),
    json([`plan:null>draft:import@${synced}`, `a1:null>done:import@${synced}`, `a2:null>todo:import@${synced}`, `a3:null>skip:import@${synced}`]),
    '...each with an import event effective at the synced: value');
  eq(checkLines(root), '', 'the store passes check');

  const { root: plain } = storeRoot();
  const plainFile = writeAt(plain, 'plans/beta.md', `${head()}${block('b1', 'done')}`);
  plan.firstLoad(plain, plainFile, PROJECT, { now: T });
  eq(`${planRow(plain).file_synced_at}|${json(events(plain).map(eventLine))}`, `null|${json([`b1:null>done:import@${MTIME}:note`])}`,
    'a file with no synced: key gives file_synced_at null and events effective at its modification time with a note');
  eq(rows(plain, 'SELECT note FROM status_event').every((e) => e.note === importer.MTIME_NOTE), true, '...the note MTIME_NOTE of store-import.mjs');
  eq(checkLines(plain), '', '...and the store passes check');

  const { root: upper } = storeRoot();
  const upperFile = writeAt(upper, 'Plans/sub/gamma.md', `${head()}${block('c1', 'done')}`);
  const upperLoad = thrown(() => plan.firstLoad(upper, `${upper}/plans/sub/gamma.md`, PROJECT, { now: T }));
  eq(FOLDS ? `${upperLoad?.message ?? null}|${planRow(upper)?.name}|${planRow(upper)?.working_path}` : upperLoad?.code,
    FOLDS ? `null|plans/sub/gamma|${upperFile}` : 'outside',
    FOLDS ? 'a plans folder named Plans on disk gives the name plans/..., as the import names it, and the working path in its case on disk'
      : `a plans folder named Plans is outside on ${process.platform}, where it is another folder`);
}

section('a first load of a plan the import wrote makes it a store plan, with no second revision when its plan text is equal');
{
  const root = slashed(realpathSync.native(tempFolder()));
  const config = join(tempFolder(), 'config');
  const text = `${head(SYNCED)}${block('a1', 'done')}${block('a2', null)}`;
  admin.initStore(root);
  mkdirSync(config);
  writeFileSync(join(root, 'projects.json'), json({ [PROJECT]: {} }));
  writeFileSync(join(root, 'import-map.json'), json({ plans: { 'plans/*': PROJECT } }));
  const file = writeAt(root, 'plans/alpha.md', text);
  eq(thrown(() => importer.importStore(root, { configDir: config, now: T }))?.message ?? null, null, 'the import of the fixture root succeeds');
  markRoot(root);
  const before = events(root).length;
  const result = plan.firstLoad(root, file, PROJECT, { now: T + 1000 });
  eq(`${planRow(root).source}|${revisions(root).length}|${result.revision}|${result.statuses.length}|${events(root).length - before}`, 'store|1|null|0|0',
    'source changes to store, and no revision, no status and no event is written');
  eq(checkLines(root), '', 'the store passes check');

  writeAt(root, 'plans/alpha.md', `${head()}${block('a1', 'skip')}${block('a2', null)}`);
  utimesSync(file, new Date('2026-08-01T00:00:00.000Z'), new Date('2026-08-01T00:00:00.000Z'));
  raw(root, (db) => db.prepare("UPDATE plan SET source = 'file', state = 'approved'").run());
  const later = plan.firstLoad(root, file, PROJECT, { now: T + 2000 });
  const a1 = events(root).filter((e) => e.key === 'a1').map(eventLine);
  eq(json(later.statuses), json([{ blockId: 'a1', from: 'done', to: 'skip' }]), 'a first load of an edited file sets the changed status');
  eq(json(a1), json([`a1:null>done:import@${Date.parse(SYNCED)}`, `a1:done>skip:import@${Date.parse(SYNCED)}`]),
    '...and its event, whose modification time is earlier than the import\'s event, takes the time of that event with no note');
  eq(`${later.revision}|${revisions(root).at(-1).kind}`, '2|draft', '...and a changed plan text writes a draft revision');
  const stateEvent = events(root, 'state').at(-1);
  eq(`${stateEvent?.old_value}>${stateEvent?.new_value}:${stateEvent?.actor}`, 'approved>draft:import',
    '...whose plan state event names import as its actor, as its status events do');
  eq(checkLines(root), '', 'the store passes check');
}

section('a first load refuses, before it writes, each case of its error codes');
{
  const { root } = storeRoot();
  const good = writeAt(root, 'plans/good.md', `${head()}${block('g1')}`);
  const code = (fn) => { const err = thrown(fn); return `${err?.name}:${err?.code}`; };
  eq(code(() => plan.firstLoad(root, `${root}/plans/gone.md`, PROJECT)), 'StorePlanError:missing', 'a missing file is missing');
  eq(code(() => plan.firstLoad(root, writeAt(root, 'plans/bad.md', `${head()}${block('x1')}${block('x1')}`), PROJECT)), 'StorePlanError:unparsed', 'a file that does not parse is unparsed');
  ok(/does not parse: plan id "x1" appears twice/.test(thrown(() => plan.firstLoad(root, `${root}/plans/bad.md`, PROJECT))?.message), '...with the parser\'s message');
  eq(code(() => plan.firstLoad(root, writeAt(root, 'plans/fix.md', `${head()}${block('f0')}${fixBlock('f1')}`), PROJECT)), 'StorePlanError:fix-block', 'a file with a fix block is fix-block');
  eq(code(() => plan.firstLoad(root, writeAt(root, 'other/out.md', `${head()}${block('o1')}`), PROJECT)), 'StorePlanError:outside', 'a file outside <root>/plans/ is outside');
  eq(code(() => plan.firstLoad(root, `${root}/plans`, PROJECT)), 'StorePlanError:outside', '...and so is the plans folder itself');
  const notPlan = thrown(() => plan.firstLoad(root, writeAt(root, 'plans/x.txt', `${head()}${block('t1')}`), PROJECT));
  ok(notPlan?.code === 'not-plan-file' && /ends in \.md and that lies in no scratch folder/.test(notPlan.message),
    `a file under <root>/plans/ whose name does not end in .md is not-plan-file, naming the import's rule (${notPlan?.message})`);
  eq(code(() => plan.firstLoad(root, writeAt(root, 'plans/run/scratch/copy.md', `${head()}${block('s1')}`), PROJECT)), 'StorePlanError:not-plan-file',
    '...and so is a .md file in a scratch folder below it');
  eq(code(() => plan.firstLoad(root, '', PROJECT)), 'StorePlanError:bad-input', 'an empty plan path is bad-input');
  eq(code(() => plan.firstLoad(root, good, 'E:/repos/none')), 'StorePlanError:project', 'a project key the store lacks is project');
  eq(code(() => plan.firstLoad(root, good, '')), 'StorePlanError:bad-input', 'an empty project key is bad-input');
  eq(code(() => plan.firstLoad(tempFolder(), good, PROJECT)), `StoreError:${storeDb.STORE_ERRORS?.missing}`, 'a root with no store is a store fault, the StoreError of store-db.mjs');
  const latin = writeAt(root, 'plans/latin.md', windows1252(`${head()}${block('l1', 'todo', `Caf${E_ACUTE}.`)}`));
  const notUtf8 = thrown(() => plan.firstLoad(root, latin, PROJECT));
  ok(notUtf8?.code === 'not-utf8' && /is no UTF-8 text\. Save it as UTF-8/.test(notUtf8.message), `a file that is no UTF-8 text is not-utf8, with the way on (${notUtf8?.message})`);
  mkdirSync(`${root}/plans/folder.md`);
  const unreadable = thrown(() => plan.firstLoad(root, `${root}/plans/folder.md`, PROJECT));
  ok(unreadable?.name === 'StorePlanError' && unreadable.code === 'unreadable' && /cannot read the plan file .*folder\.md/.test(unreadable.message),
    `a plan path that cannot be read is unreadable (${unreadable?.code}: ${unreadable?.message})`);
  const unmarked = slashed(realpathSync.native(tempFolder()));
  admin.initStore(unmarked);
  raw(unmarked, (db) => db.prepare("INSERT INTO project(key, name, settings_json, created_at) VALUES (?, 'app', '{}', ?)").run(PROJECT, T));
  const fileMode = thrown(() => plan.firstLoad(unmarked, writeAt(unmarked, 'plans/alpha.md', `${head()}${block('a1')}`), PROJECT));
  ok(fileMode?.code === 'file-mode' && fileMode.message.includes('holds no aipg-store.mode'), `a root with no marker is file-mode (${fileMode?.message})`);
  eq(rows(unmarked, 'SELECT count(*) AS n FROM plan')[0].n, 0, '...and the store of that root holds no plan');
  eq(thrown(() => plan.firstLoad(unmarked, `${unmarked}/plans/alpha.md`, PROJECT, { adopting: false }))?.code, 'file-mode', '...and so is one with the option adopting false');
  thrown(() => plan.firstLoad(unmarked, `${unmarked}/plans/alpha.md`, PROJECT, { now: T, adopting: true }));
  eq(rows(unmarked, 'SELECT source FROM plan').map((row) => row.source).join(), 'store', '...and the option adopting, which store-admin.mjs adopt passes, loads it as a store plan');
  raw(root, (db) => db.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, writer_case, created_at) VALUES (1, 'plans/good', 'authored', 'draft', ?, 'none', ?)").run(`${root}/elsewhere/good.md`, T));
  const taken = thrown(() => plan.firstLoad(root, good, PROJECT));
  ok(taken?.code === 'name-taken' && /holds a plan named plans\/good at .*elsewhere\/good\.md/.test(taken.message), `a plan name the project holds for another file is name-taken, with both paths (${taken?.message})`);
  raw(root, (db) => db.prepare("DELETE FROM plan WHERE working_path LIKE '%/elsewhere/%'").run());
  eq(`${rows(root, 'SELECT count(*) AS n FROM plan')[0].n}|${rows(root, 'SELECT count(*) AS n FROM block')[0].n}|${rows(root, 'SELECT count(*) AS n FROM status_event')[0].n}`, '0|0|0',
    'no refusal wrote a row');
  plan.firstLoad(root, good, PROJECT, { now: T });
  eq(code(() => plan.firstLoad(root, good, PROJECT)), 'StorePlanError:held', 'a plan the store holds as a store plan is held');
  raw(root, (db) => db.prepare("UPDATE plan SET source = 'file'").run());
  const other = thrown(() => plan.firstLoad(root, good, OTHER));
  ok(other?.code === 'project' && other.message.includes(PROJECT) && other.message.includes(OTHER), `a project that differs from the held plan's is project, naming both (${other?.message})`);
  eq(thrown(() => plan.load(root, good, 'draft'))?.code, 'no-plan', 'a load of a plan the store holds as a file plan is no-plan');
  const typed = thrown(() => plan.firstLoad(root, good, PROJECT.toLowerCase(), { now: T }));
  eq(typed?.code ?? 'loaded', FOLDS ? 'loaded' : 'project', `a project key typed in another case ${FOLDS ? 'finds its project' : 'is project'} on ${process.platform}`);
  raw(root, (db) => db.prepare("UPDATE plan SET source = 'store'").run());
  const db = storeDb.openStore(join(root, 'aipg-store.db'));
  try {
    eq(code(() => plan.firstLoadIn(db, root, good, PROJECT)), 'StorePlanError:bad-input', 'an In form called outside a write transaction is bad-input');
    eq(code(() => storeDb.withWrite(db, () => plan.loadIn(db, undefined, good, 'draft'))), 'StorePlanError:bad-input', 'an In form given no root is bad-input');
    db.exec('BEGIN IMMEDIATE');
    eq(code(() => plan.setStatusIn(db, root, good, 'g1', 'done')), 'StorePlanError:bad-input', '...and so is one inside a transaction that withWrite did not open');
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    db.close();
  }
  eq(checkLines(root), '', 'the store passes check');
}

section('a load after each kind of edit: a revision for a changed plan text, the recorded text for any other change');
{
  const { root, file, text } = loaded();
  const step = (edited, kind = 'draft', now = T + 1000) => {
    writeAt(root, 'plans/alpha.md', edited);
    return plan.load(root, file, kind, { now });
  };
  eq(json(plan.load(root, file, 'draft', { now: T })), json({ loaded: 'none', revision: null, statuses: [] }), 'a file equal to the recorded text loads nothing');
  const edited = text.replace('Body of a2.', 'Body of a2, edited.');
  eq(json(step(edited, 'refined')), json({ loaded: 'revision', revision: 2, statuses: [] }), 'a changed plan text writes a revision of the given kind');
  eq(`${revisions(root).at(-1).kind}|${revisions(root).at(-1).loaded_by}|${planRow(root).state}|${planRow(root).recorded === edited}`, 'refined|operator|draft|true',
    '...loaded by operator, the plan state draft, and the file\'s text recorded');
  eq(json(step(crlf(edited))), json({ loaded: 'recorded', revision: null, statuses: [] }), 'line ends alone record the text and write no revision');
  eq(json(step(`${BOM}${crlf(edited)}`)), json({ loaded: 'recorded', revision: null, statuses: [] }), 'a byte order mark alone records the text');
  eq(planRow(root).recorded, `${BOM}${crlf(edited)}`, '...which is the file\'s text as read');
  const fenced = edited.replace('Body of a3.', 'Body of a3.\n\n```\nstatus: done\n```');
  eq(json(step(fenced)), json({ loaded: 'revision', revision: 3, statuses: [] }), 'a status: line inside a code fence is plan text, and keeps the store status');
  eq(statusesOf(root).a3, 'todo', '...of its block');
  plan.setStatus(root, file, 'a2', 'done', { now: T + 2000 });
  eq(json(step(fenced.replace('gate: green\n\nBody of a2', 'gate: green\nstatus: done\n\nBody of a2'))), json({ loaded: 'recorded', revision: null, statuses: [] }),
    'a status line set to the store status is no plan text and sets nothing');
  plan.setStatus(root, file, 'a1', 'skip', { now: T + 3000 });
  const stale = planRow(root).recorded.replace('Body of a1.', 'Body of a1, stale.');
  eq(json(step(stale)), json({ loaded: 'revision', revision: 4, statuses: [] }), 'a status line left stale after the store status changed loads the rest');
  eq(statusesOf(root).a1, 'skip', '...and keeps the store status');
  const third = thrown(() => step(stale.replace('status: done\n\nBody of a1', 'status: blocked\n\nBody of a1')));
  eq(third?.code, 'status-line', 'a status line changed to a third value refuses the load');
  const deleted = thrown(() => step(stale.replace('gate: green\nstatus: done\n\nBody of a2', 'gate: green\n\nBody of a2')));
  eq(deleted?.code, 'status-line', 'a status key deleted while the store status is done refuses the load');
  writeAt(root, 'plans/alpha.md', stale);
  const grown = `${stale}${block('a4', 'done')}${block('a5', null)}`;
  eq(json(step(grown, 'draft', T + 4000)), json({ loaded: 'revision', revision: 5, statuses: [{ blockId: 'a4', from: null, to: 'done' }, { blockId: 'a5', from: null, to: 'todo' }] }),
    'a new block with a status line and one without set their store status and are reported');
  eq(json(events(root).filter((e) => ['a4', 'a5'].includes(e.key)).map(eventLine)), json([`a4:null>done:operator@${T + 4000}`, `a5:null>todo:operator@${T + 4000}`]),
    '...with operator events at the load\'s time');
  const a2Block = grown.slice(grown.indexOf('## Plan: a2'), grown.indexOf('## Plan: a3'));
  eq(step(grown.replace(a2Block, ''), 'draft', T + 5000).revision, 6, 'a block removed from the file writes a revision');
  eq(statusesOf(root).a2, 'done', '...and its row keeps its status');
  const back = `${grown.replace(a2Block, '')}${block('a2', null)}`;
  eq(json(step(back, 'draft', T + 6000).statuses), json([{ blockId: 'a2', from: 'done', to: 'todo' }]), 'the block added back with no status line takes todo from its file');
  const fix = thrown(() => step(`${back}${fixBlock('f1')}`));
  ok(fix?.code === 'fix-block' && /Move that block to a backlog file/.test(fix.message), `a fix block refuses the load with the way on (${fix?.message})`);
  eq(thrown(() => step(`${back}${block('a2')}`))?.code, 'unparsed', 'a file that does not parse refuses the load');
  writeAt(root, 'plans/alpha.md', back);
  eq(json(plan.load(root, file, 'amended', { now: T + 7000 })), json({ loaded: 'none', revision: null, statuses: [] }), 'a refused load recorded nothing, so the file loads as unchanged');
  eq(step(`${back}Tail.\n`, 'amended', T + 8000).revision, 8, 'an amended revision is written');
  eq(`${planRow(root).state}|${eventLine(events(root, 'state').at(-1))}`, `approved|plan:draft>approved:operator@${T + 8000}`, '...and leaves the plan approved, with an operator event');
  step(`${back}Tail 2.\n`, 'draft', T + 9000);
  eq(planRow(root).state, 'draft', 'a draft revision leaves it draft again');
  eq(planRow(root).file_synced_at, null, 'a file with no synced: key leaves file_synced_at null');
  const syncedText = `${back}Tail 2.\n`.replace(head(), head(SYNCED));
  step(syncedText, 'draft', T + 9100);
  eq(planRow(root).file_synced_at, null, '...and a load of a file whose synced: key the owner added leaves it as the first load left it');
  const latinSave = thrown(() => step(windows1252(syncedText.replace('Tail 2.', `Caf${E_ACUTE}.`)), 'draft', T + 9200));
  eq(`${latinSave?.code}|${planRow(root).recorded === syncedText}|${revisions(root).length}`, 'not-utf8|true|10', 'a save that is no UTF-8 text refuses the load and records nothing');
  writeAt(root, 'plans/alpha.md', syncedText);
  eq(thrown(() => plan.load(root, file, 'approved'))?.code, 'bad-input', 'a load refuses a kind other than draft, refined and amended');
  renameSync(file, `${file}.away`);
  eq(json(plan.load(root, file, 'draft', { now: T + 10000 })), json({ loaded: 'none', revision: null, statuses: [] }), 'a missing working file loads nothing and is no error');
  renameSync(`${file}.away`, file);
  eq(thrown(() => plan.load(root, `${root}/plans/none.md`, 'draft'))?.code, 'no-plan', 'a load of a file the store holds no store plan for is no-plan');
  eq(checkLines(root), '', 'the store passes check');
}

section('a load of a file whose synced: value differs from the one the first load read leaves file_synced_at');
{
  const later = '2026-10-01T00:00:00.000Z';
  const { root, file, text } = loaded(`${head(SYNCED)}${block('a1', 'done')}`);
  eq(planRow(root).file_synced_at, Date.parse(SYNCED), 'the first load sets file_synced_at from the synced: key');
  writeAt(root, 'plans/alpha.md', text.replace(SYNCED, later).replace('Body of a1.', 'Body of a1, edited.'));
  eq(plan.load(root, file, 'draft', { now: T + 1000 }).revision, 2, 'a load of a changed plan text with another synced: value writes a revision');
  eq(planRow(root).file_synced_at, Date.parse(SYNCED), '...and leaves file_synced_at as the first load set it');
  writeAt(root, 'plans/alpha.md', text.replace(`synced: ${SYNCED}\n`, ''));
  plan.load(root, file, 'draft', { now: T + 2000 });
  eq(planRow(root).file_synced_at, Date.parse(SYNCED), '...and so does a load of a file whose synced: key the owner removed');
}

/** One check per [label, path, place, reason] case that placeOf gives the place, with a reason that holds `reason`, or none for null. */
function checkPlaces(db, root, cases) {
  for (const [label, path, place, reason] of cases) {
    const got = (() => { try { return plan.placeOf(db, root, path); } catch (err) { return err; } })();
    const shown = got instanceof Error ? `error: ${got.message}` : `${got?.place}|${got?.reason ?? ''}`;
    ok(got?.place === place && (reason === null ? got.reason === null : got.reason?.includes(reason)), `${label}: ${place}${reason === null ? '' : ` with "${reason}"`} (${shown})`);
  }
}

/** checkPlaces on the store of `root`, opened read-only. */
function checkPlacesInStore(root, cases) {
  const db = storeDb.openStore(join(root, 'aipg-store.db'), { readOnly: true });
  try {
    checkPlaces(db, root, cases);
  } finally {
    db.close();
  }
}

section('placeOf gives store for a store plan, unloaded for a plan file a first load would read, and file with its reason for every other path');
{
  const { root, file } = loaded();
  const fresh = writeAt(root, 'plans/team/beta.md', `${head()}${block('b1')}`);
  const imported = writeAt(root, 'plans/imported.md', `${head()}${block('i1')}`);
  raw(root, (d) => d.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, source, writer_case, created_at) VALUES (1, 'plans/imported', 'authored', 'draft', ?, 'file', 'none', ?)").run(imported, T));
  const cases = [
    ['a plan file the store holds as a file plan', imported, 'unloaded', null],
    ['a store plan', file, 'store', null],
    ...(process.platform === 'win32' ? [['a store plan typed with backslashes', file.replace(/\//g, '\\'), 'store', null]] : []),
    ...(FOLDS ? [['a store plan typed in upper case', file.toUpperCase(), 'store', null]] : []),
    ['a plan file the store holds no row for', fresh, 'unloaded', null],
    ['a plan file with a fix block', writeAt(root, 'plans/fix.md', `${head()}${fixBlock('f1')}`), 'file', 'holds the fix block f1'],
    ['a file outside the plans folder', writeAt(root, 'backlog/app/b.md', `${head()}${block('c1')}`), 'file', 'does not lie under'],
    ['a file in a scratch folder', writeAt(root, 'plans/scratch/s.md', `${head()}${block('s1')}`), 'file', 'is no plan file'],
    ['a file the import does not read by its name', writeAt(root, 'plans/notes.txt', `${head()}${block('n1')}`), 'file', 'is no plan file'],
    ['a missing file', `${root}/plans/gone.md`, 'file', 'does not exist'],
    ['a file that does not parse', writeAt(root, 'plans/bad.md', `${head()}${block('d1')}${block('d1')}`), 'file', 'does not parse'],
    ['a file of no UTF-8 text', writeAt(root, 'plans/latin.md', windows1252(`${head()}${block('l1', null, `Caf${E_ACUTE}.`)}`)), 'file', 'is no UTF-8 text'],
  ];
  const db = storeDb.openStore(join(root, 'aipg-store.db'), { readOnly: true });
  try {
    checkPlaces(db, root, cases);
    eq(json(plan.placeOf(db, root, file).project), json({ project_id: 1, key: PROJECT }), 'a store plan gives its project row');
    eq(plan.placeOf(db, root, fresh).project, null, 'any other place gives no project');
    const stateOf = (path) => { try { return json(plan.planStateOf(db, path)); } catch (err) { return `error: ${err.message}`; } };
    eq(stateOf(file), json({ state: 'draft', rev: 1 }), 'planStateOf gives a store plan\'s state and newest revision number');
    eq(stateOf(imported), json({ state: 'draft', rev: null }), '...a file plan\'s state, with no revision number when it has no revision');
    eq(stateOf(fresh), 'null', '...and null for a path the store holds no plan for');
    const cwd = process.cwd();
    let relativePlace = null;
    let relativeState = null;
    try {
      process.chdir(root);
      relativePlace = (() => { try { return plan.placeOf(db, root, 'plans/alpha.md').place; } catch (err) { return `error: ${err.message}`; } })();
      relativeState = stateOf('plans/alpha.md');
    } finally {
      process.chdir(cwd);
    }
    eq(relativePlace, 'store', 'a store plan typed as a path relative to the working folder is a store plan to placeOf');
    eq(relativeState, json({ state: 'draft', rev: 1 }), '...and planStateOf gives its state');
  } finally {
    db.close();
  }
}

section('a plans/ folder that is a link: a first load, a load, a status change and placeOf take a plan file under it, and placeOf still refuses a file outside it');
{
  const { root } = storeRoot();
  const outer = slashed(realpathSync.native(tempFolder()));
  const target = `${outer}/t`;
  mkdirSync(target);
  symlinkSync(target, `${root}/plans`, process.platform === 'win32' ? 'junction' : 'dir');
  const file = `${root}/plans/sub/alpha.md`;
  writeAt(root, 'plans/sub/alpha.md', `${head()}${block('a1', 'todo')}`);
  const first = thrown(() => plan.firstLoad(root, file, PROJECT, { now: T }));
  eq(`${first?.message ?? null}|${planRow(root)?.name}|${planRow(root)?.working_path}`, `null|plans/sub/alpha|${target}/sub/alpha.md`,
    'a first load of a plan file under the link passes, names the plan below plans/ and keeps the working path in the link target\'s form');
  writeAt(root, 'plans/sub/alpha.md', `${head()}${block('a1', 'todo')}${block('a2', null)}`);
  eq(thrown(() => plan.load(root, file, 'draft', { now: T + 1 }))?.message ?? null, null, '...a load of its edit passes');
  eq(thrown(() => plan.setStatus(root, file, 'a1', 'done', { now: T + 2 }))?.message ?? null, null, '...and so does a status change');
  eq(json(statusesOf(root)), json({ a1: 'done', a2: 'todo' }), '...which sets the block\'s store status');
  const cases = [
    ['the store plan under the link', file, 'store', null],
    ['the store plan typed by its target path', `${target}/sub/alpha.md`, 'store', null],
    ['a plan file under the link the store holds no row for', writeAt(root, 'plans/beta.md', `${head()}${block('b1')}`), 'unloaded', null],
    ['a file in a scratch folder under the link', writeAt(root, 'plans/scratch/s.md', `${head()}${block('s1')}`), 'file', 'is no plan file'],
    ['a file under the root outside plans/', writeAt(root, 'backlog/app/b.md', `${head()}${block('c1')}`), 'file', 'does not lie under'],
    ['a file in a folder whose name starts with the link target\'s name', writeAt(outer, 't-x/a.md', `${head()}${block('d1')}`), 'file', 'does not lie under'],
    ['a file in the folder that holds the link target', writeAt(outer, 'a.md', `${head()}${block('e1')}`), 'file', 'does not lie under'],
  ];
  checkPlacesInStore(root, cases);
  eq(checkLines(root), '', 'the store passes check');
}

section('a plans/ link that loops: placeOf refuses a file outside plans/ as outside it and throws no error of the loop');
{
  const { root } = storeRoot();
  // Two junctions at each other need no symlink privilege on Windows and give ELOOP to a realpath on every platform.
  symlinkSync(`${root}/loop-y`, `${root}/plans`, 'junction');
  symlinkSync(`${root}/plans`, `${root}/loop-y`, 'junction');
  checkPlacesInStore(root, [['a file under the root outside plans/', writeAt(root, 'other.md', `${head()}${block('o1')}`), 'file', 'does not lie under']]);
}

section('writeMissingIn writes the render of the newest revision to a missing working file and records it, and refuses every other path');
{
  const { root, file, text } = loaded();
  const edited = text.replace('Body of a2.', 'Body of a2, edited.');
  writeAt(root, 'plans/alpha.md', edited);
  plan.load(root, file, 'draft', { now: T + 1000 });
  plan.setStatus(root, file, 'a3', 'skip', { now: T + 2000 });
  const expected = render(root);
  const db = admin.openCheckedStore(root, storeDb.STORE_SCHEMA);
  const write = (path) => { try { return storeDb.withWrite(db, (conn) => plan.writeMissingIn(conn, root, path)); } catch (err) { return err; } };
  try {
    renameSync(file, `${file}.away`);
    eq(write(file), 2, 'a missing working file gets the newest revision\'s number back');
    eq(readFileSync(file, 'utf8'), expected, '...holds the render, with the store status of a3');
    eq(planRow(root).recorded, expected, '...which is the recorded text');
    eq(json(plan.load(root, file, 'draft', { now: T + 3000 })), json({ loaded: 'none', revision: null, statuses: [] }), '...so a load after it finds nothing to load');
    const exists = write(file);
    ok(exists?.code === 'exists' && exists.message.includes(file), `a working file that exists is refused (${exists?.message})`);
    const fresh = writeAt(root, 'plans/beta.md', `${head()}${block('b1')}`);
    renameSync(fresh, `${fresh}.away`);
    eq(write(fresh)?.code, 'no-plan', 'a path that names no store plan is refused');
    eq(write(`${root}/backlog/app/b.md`)?.code, 'outside', 'a path outside the plans folder is refused');
    const gamma = writeAt(root, 'plans/sub/gamma.md', `${head()}${block('g1')}`);
    plan.firstLoad(root, gamma, PROJECT, { now: T });
    renameSync(join(root, 'plans', 'sub'), join(root, 'plans', 'sub-away'));
    const unwritable = write(gamma);
    ok(unwritable?.code === 'unwritable' && unwritable.message.startsWith(`cannot write the plan file ${gamma}: `), `a write that fails names the file and the cause (${unwritable?.message})`);
    eq(rows(root, 'SELECT b.text FROM plan p JOIN document_body b ON b.body_id = p.working_body_id WHERE p.working_path = ?', gamma)[0]?.text, `${head()}${block('g1')}`,
      '...and leaves the recorded text as it was');
    eq(thrown(() => plan.writeMissingIn(db, root, file))?.code, 'bad-input', 'writeMissingIn outside a withWrite transaction is refused');
  } finally {
    db.close();
  }
  eq(checkLines(root), '', 'the store passes check');
}

section('the refusal of a status line names the newest event, then each way on lets the same load pass');
{
  const { root, file, text } = loaded();
  const skipped = text.replace('status: done', 'status: skip');
  writeAt(root, 'plans/alpha.md', skipped);
  const refusal = thrown(() => plan.load(root, file, 'draft', { now: T + 1000, statusCommand: COMMAND }));
  ok(refusal?.code === 'status-line' && refusal.message.includes(`Block a1 holds the status line skip, and the store holds done, set by import at ${iso(MTIME)}`),
    `the refusal names the block, both statuses, the actor and effective time of the newest event (${refusal?.message})`);
  ok(refusal?.message.includes('Set each such line to the store status, or change the store status to the file status with ') && refusal.message.includes(COMMAND),
    '...and the two ways on with the status command the caller passed');
  eq(`${planRow(root).recorded === text}|${revisions(root).length}|${statusesOf(root).a1}`, 'true|1|done', '...and nothing of the plan was written');
  writeAt(root, 'plans/alpha.md', text.replace('Body of a2.', 'Body two.'));
  eq(plan.load(root, file, 'draft', { now: T + 2000 }).loaded, 'revision', 'with the line set to the store status the same load passes');
  writeAt(root, 'plans/alpha.md', skipped.replace('Body of a2.', 'Body two.'));
  eq(thrown(() => plan.load(root, file, 'draft', { now: T + 3000 }))?.code, 'status-line', 'the line set to skip again is refused');
  eq(json(plan.setStatus(root, file, 'a1', 'skip', { now: T + 4000 })), json({ blockId: 'a1', from: 'done', to: 'skip' }), 'the status change by hand sets the store status');
  eq(plan.load(root, file, 'draft', { now: T + 5000 }).loaded, 'recorded', '...and then the same load passes');

  raw(root, (db) => {
    db.prepare("INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, 'run-x', 'run-x', ?)").run(T);
    db.prepare("INSERT INTO launch(run_id, n, reserve_case, created_at) VALUES (1, 1, 'imported', ?)").run(T);
    db.prepare("INSERT INTO workflow_run(launch_id, wf_id, was_resumed, created_at) VALUES (1, 'wf_cause', 0, ?)").run(T);
    db.prepare("UPDATE block SET status = 'done' WHERE key = 'a1'").run();
    db.prepare(`INSERT INTO status_event(at, effective_at, subject_table, subject_id, field, old_value, new_value, actor, cause_workflow_run_id)
      SELECT ?, ?, 'block', block_id, 'status', 'skip', 'done', 'engine', 1 FROM block WHERE key = 'a1'`).run(T + 6000, T + 6000);
  });
  writeAt(root, 'plans/alpha.md', skipped.replace('status: skip', 'status: blocked'));
  const caused = thrown(() => plan.load(root, file, 'draft', { now: T + 7000 }));
  ok(caused?.message.includes(`set by engine at ${iso(T + 6000)} in the workflow run wf_cause`), `the refusal names the wf_id of the newest event's cause (${caused?.message})`);
  ok(caused?.message.includes(`with setStatus of tools/store-plan.mjs`), '...and a default status command when the caller passes none');

  // Another writer, such as a hand edit, can leave a block row that no status_event sets.
  const withA9 = `${planRow(root).recorded}${block('a9', 'done')}`;
  const db = storeDb.openStore(join(root, 'aipg-store.db'));
  try {
    storeDb.withWrite(db, (d) => {
      d.prepare("INSERT INTO block(plan_id, key, status, created_at) VALUES (1, 'a9', 'done', ?)").run(T);
      d.prepare('UPDATE plan SET working_body_id = ? WHERE plan_id = 1').run(storeDb.storeBody(d, withA9).body_id);
    });
  } finally {
    db.close();
  }
  writeAt(root, 'plans/alpha.md', withA9.replace(block('a9', 'done'), block('a9', 'skip')));
  const unset = thrown(() => plan.load(root, file, 'draft', { now: T + 8000 }));
  ok(unset?.code === 'status-line' && unset.message.includes('Block a9 holds the status line skip, and the store holds done, which no status_event sets'),
    `the refusal of a store status that no status_event sets says so (${unset?.message})`);
  raw(root, (db) => db.prepare(`INSERT INTO status_event(at, effective_at, subject_table, subject_id, field, old_value, new_value, actor)
    SELECT ?, ?, 'block', block_id, 'status', NULL, 'done', 'operator' FROM block WHERE key = 'a9'`).run(T + 8000, T + 8000));
  writeAt(root, 'plans/alpha.md', planRow(root).recorded);
  eq(checkLines(root), '', 'the store passes check');
}

section('a status change by hand sets one block of the newest revision, and writes nothing for an equal status');
{
  const { root, file } = loaded();
  eq(plan.setStatus(root, file, 'a1', 'done', { now: T + 1000 }), null, 'a status equal to the store status writes nothing');
  eq(events(root).length, 3, '...and no event');
  eq(eventLine(events(root).at(-1)), `a3:null>todo:import@${MTIME}:note`, '...so the newest event is the first load\'s');
  plan.setStatus(root, file, 'a3', 'blocked', { now: T + 2000 });
  eq(eventLine(events(root).at(-1)), `a3:todo>blocked:operator@${T + 2000}`, 'a changed status writes an operator event at the command\'s time');
  eq(thrown(() => plan.setStatus(root, file, 'a9', 'done'))?.code, 'no-block', 'a block the newest revision lacks is no-block');
  eq(thrown(() => plan.setStatus(root, file, 'a1', 'finished'))?.code, 'bad-input', 'a status the store does not know is bad-input');
  const filePlan = writeAt(root, 'plans/beta.md', `${head()}${block('b1')}`);
  eq(thrown(() => plan.setStatus(root, filePlan, 'b1', 'done'))?.code, 'no-plan', 'a plan the store holds no store plan for is no-plan');
  writeAt(root, 'plans/alpha.md', `${head()}${block('a1', 'done')}${block('a3', 'blocked')}`);
  plan.load(root, file, 'draft', { now: T + 3000 });
  eq(thrown(() => plan.setStatus(root, file, 'a2', 'done'))?.code, 'no-block', 'a block only an older revision holds is no-block');
  eq(checkLines(root), '', 'the store passes check');
}

section('an event earlier than the newest event of its field takes that event\'s time, so the store status stays the newest');
{
  const { root } = storeRoot();
  const file = writeAt(root, 'plans/alpha.md', `${head()}${block('a1', 'done')}`);
  const future = T + 86_400_000;
  utimesSync(file, new Date(future), new Date(future));
  plan.firstLoad(root, file, PROJECT, { now: T });
  plan.setStatus(root, file, 'a1', 'skip', { now: T + 1000 });
  eq(json(events(root).map(eventLine)), json([`a1:null>done:import@${future}:note`, `a1:done>skip:operator@${future}`]),
    'a status change at a time before the first load\'s event takes that event\'s time and drops no note of its own');
  eq(checkLines(root), '', '...so the store passes check');
}

section('a load followed by a render gives the file\'s bytes back, and a render sets each changed store status');
{
  const text = `${head()}${block('a1', 'done')}${block('a2', null)}${block('a3', 'todo')}`;
  for (const [label, form] of [['LF', text], ['CRLF', crlf(text)], ['a byte order mark', `${BOM}${crlf(text)}`]]) {
    const { root } = loaded(form);
    eq(render(root), form, `the render of a first load of a file with ${label} is the file's text`);
  }
  const { root, file } = loaded();
  plan.setStatus(root, file, 'a1', 'skip', { now: T + 1000 });
  plan.setStatus(root, file, 'a2', 'blocked', { now: T + 2000 });
  plan.setStatus(root, file, 'a3', 'done', { now: T + 3000 });
  const expected = `${head()}${block('a1', 'skip')}## Plan: a2 - Title of a2\nmode: feature\ngate: green\nstatus: blocked\n\nBody of a2.\n\n${block('a3', 'done')}`;
  eq(render(root), expected, 'a render that sets the status of three blocks sets each key, and appends one a block lacks');
  eq(render(root, 'a2'), `## Plan: a2 - Title of a2\nmode: feature\ngate: green\nstatus: blocked\n\nBody of a2.\n\n`, 'the render of one block is that block of the rendered text');
  const db = storeDb.openStore(join(root, 'aipg-store.db'), { readOnly: true });
  try {
    eq(thrown(() => plan.renderBlockOf(db, 1, 'a9'))?.code, 'no-block', 'a block the revision lacks is no-block');
    eq(thrown(() => plan.renderOf(db, 999))?.code, 'no-revision', 'a revision the store lacks is no-revision');
  } finally {
    db.close();
  }
  raw(root, (d) => d.prepare(`INSERT INTO plan_revision(plan_id, rev, kind, goal, is_ordered, suite, sweep, loaded_by, created_at)
    VALUES (1, 9, 'draft', '', 0, 'green', 'none', 'operator', ?)`).run(T));
  const noSource = storeDb.openStore(join(root, 'aipg-store.db'), { readOnly: true });
  try {
    const id = noSource.prepare('SELECT plan_revision_id FROM plan_revision WHERE rev = 9').get().plan_revision_id;
    eq(thrown(() => plan.renderOf(noSource, id))?.code, 'no-source', 'a revision with no source_body_id has no render');
  } finally {
    noSource.close();
  }
  eq(checkLines(root), '', 'the store passes check');
}

section('a write-back gives each of its five results');
{
  const { root, file, text } = loaded();
  eq(plan.writeBack(root, file), 'same', 'a file that equals the text to write is same');
  plan.setStatus(root, file, 'a1', 'skip', { now: T + 1000 });
  plan.setStatus(root, file, 'a2', 'done', { now: T + 2000 });
  // Root writes a read-only file on Linux and macOS, so the forced failure needs a user that a file mode stops.
  if (process.getuid?.() === 0) {
    ok(true, 'the failed write-back is not forced, since this process runs as root');
  } else {
    chmodSync(file, 0o444);
    const failed = plan.writeBack(root, file);
    chmodSync(file, 0o644);
    ok(/^cannot write the plan file /.test(failed?.failed), `a write that fails returns failed with its message (${json(failed)})`);
    eq(`${readFileSync(file, 'utf8') === text}|${planRow(root).recorded === text}`, 'true|true', '...and leaves the file and the recorded text as they were');
  }
  {
    // The recorded text holds U+FFFD, which is what a lenient decode reads for the byte 0xE9 of the owner's save.
    const replacement = String.fromCharCode(0xfffd);
    const marked = `${head()}${block('m1', 'done', `Caf${replacement}.`)}`;
    const held = loaded(marked);
    const [before, after] = marked.split(replacement);
    const latin = Buffer.concat([Buffer.from(before), Buffer.from([0xe9]), Buffer.from(after)]);
    plan.setStatus(held.root, held.file, 'm1', 'skip', { now: T + 1000 });
    writeAt(held.root, 'plans/alpha.md', latin);
    eq(`${plan.writeBack(held.root, held.file)}|${readFileSync(held.file).equals(latin)}`, 'changed|true', 'a file that is no UTF-8 text is changed, and keeps its bytes');
    eq(checkLines(held.root), '', '...and the store passes check');
  }
  eq(plan.writeBack(root, file), 'written', 'a file equal to the recorded text with other store statuses is written');
  const written = text.replace('status: done', 'status: skip').replace('gate: green\n\nBody of a2', 'gate: green\nstatus: done\n\nBody of a2');
  eq(`${readFileSync(file, 'utf8') === written}|${planRow(root).recorded === written}`, 'true|true', '...with the store statuses, and recorded as the recorded text');
  eq(plan.load(root, file, 'draft', { now: T + 3000 }).loaded, 'none', '...so a load finds nothing to load');
  writeAt(root, 'plans/alpha.md', written.replace('Body of a3.', 'Body three.'));
  plan.setStatus(root, file, 'a3', 'skip', { now: T + 4000 });
  eq(plan.writeBack(root, file), 'changed', 'a file whose text differs from the recorded text is changed');
  eq(readFileSync(file, 'utf8').includes('Body three.'), true, '...and is left as the owner wrote it');
  renameSync(file, `${file}.away`);
  eq(plan.writeBack(root, file), 'missing', 'a missing file is missing');
  renameSync(`${file}.away`, file);
  eq(checkLines(root), '', 'the store passes check');
}

section('a plan file whose folder became a file is missing, also where realpath reports its path as ENOTDIR');
{
  const { root } = storeRoot();
  const file = writeAt(root, 'plans/sub/beta.md', `${head()}${block('b1', 'done')}`);
  const below = `${root}/plans/sub/`;
  const native = realpathSync.native;
  const results = [];
  const outcome = (fn) => {
    try { return fn(); } catch (err) { return `threw ${err.code}: ${err.message}`; }
  };
  plan.firstLoad(root, file, PROJECT, { now: T });
  renameSync(`${root}/plans/sub`, `${root}/plans/sub.away`);
  writeAt(root, 'plans/sub', 'a file where the folder was');
  // Linux and macOS report a path below a file as ENOTDIR, where Windows reports it as ENOENT.
  realpathSync.native = (p, ...rest) => {
    if (slashed(p).toLowerCase().startsWith(below.toLowerCase())) throw Object.assign(new Error(`ENOTDIR: not a directory, realpath '${p}'`), { code: 'ENOTDIR' });
    return native(p, ...rest);
  };
  try {
    results.push(outcome(() => plan.load(root, file, 'draft', { now: T + 1000 }).loaded), outcome(() => plan.writeBack(root, file)),
      outcome(() => plan.setStatus(root, file, 'b1', 'skip', { now: T + 2000 })?.to));
  } finally {
    realpathSync.native = native;
  }
  eq(results.join('|'), 'none|missing|skip', 'a load loads nothing, a write-back is missing, and a status change by hand sets the store status');
  eq(checkLines(root), '', 'the store passes check');
}

section('a status change, a write-back and an owner\'s save of an older buffer: the load is refused and names the status change');
{
  const { root, file, text } = loaded();
  plan.setStatus(root, file, 'a1', 'skip', { now: T + 1000 });
  eq(plan.writeBack(root, file), 'written', 'the write-back writes the status change');
  writeAt(root, 'plans/alpha.md', text.replace('Body of a2.', 'Body two.'));
  const refusal = thrown(() => plan.load(root, file, 'draft', { now: T + 2000 }));
  ok(refusal?.code === 'status-line' && refusal.message.includes(`holds the status line done, and the store holds skip, set by operator at ${iso(T + 1000)}`),
    `the load is refused, and its message names the status change as the newest event (${refusal?.message})`);
  writeAt(root, 'plans/alpha.md', planRow(root).recorded);
  eq(checkLines(root), '', 'the store passes check');
}

section('a write-back whose record a trigger refuses leaves the file written, and the next load passes with no revision');
{
  const { root, file } = loaded();
  plan.setStatus(root, file, 'a1', 'skip', { now: T + 1000 });
  raw(root, (db) => db.exec("CREATE TRIGGER refuse_record BEFORE UPDATE OF working_body_id ON plan BEGIN SELECT RAISE(ABORT, 'record refused'); END"));
  const refused = thrown(() => plan.writeBack(root, file));
  raw(root, (db) => db.exec('DROP TRIGGER refuse_record'));
  ok(/record refused/.test(refused?.message), `the write-back throws the trigger's refusal (${refused?.message})`);
  eq(readFileSync(file, 'utf8').includes('status: skip'), true, '...after it wrote the file');
  eq(json(plan.load(root, file, 'draft', { now: T + 2000 })), json({ loaded: 'recorded', revision: null, statuses: [] }), 'the next load records the file and writes no revision');
  eq(revisions(root).length, 1, '...so the plan holds one revision');
  eq(checkLines(root), '', 'the store passes check');
}

section('firstLoadIn and loadIn run inside the caller\'s withWrite beside another write of the caller');
{
  const { root } = storeRoot();
  const file = writeAt(root, 'plans/alpha.md', `${head()}${block('a1', 'done')}`);
  const db = storeDb.openStore(join(root, 'aipg-store.db'));
  try {
    const rolledBack = thrown(() => storeDb.withWrite(db, (d) => {
      d.prepare("INSERT INTO store_meta(key, value) VALUES ('caller', 'one')").run();
      plan.firstLoadIn(d, root, file, PROJECT, { now: T });
      throw new Error('the caller fails');
    }));
    eq(`${rolledBack?.message}|${rows(root, 'SELECT count(*) AS n FROM plan')[0].n}`, 'the caller fails|0', 'a caller that fails rolls back the first load with its own write');
    const result = storeDb.withWrite(db, (d) => {
      d.prepare("INSERT INTO store_meta(key, value) VALUES ('caller', 'two')").run();
      const first = plan.firstLoadIn(d, root, file, PROJECT, { now: T });
      writeFileSync(file, `${head()}${block('a1', 'done')}${block('a2', 'skip')}`);
      return { first, next: plan.loadIn(d, root, file, 'refined', { now: T + 1000 }) };
    });
    eq(`${result.first.revision}|${result.next.revision}|${json(result.next.statuses)}`, `1|2|${json([{ blockId: 'a2', from: null, to: 'skip' }])}`,
      'one transaction holds the first load and the load');
  } finally {
    db.close();
  }
  eq(`${rows(root, "SELECT value FROM store_meta WHERE key = 'caller'")[0]?.value}|${revisions(root).length}`, 'two|2', '...and commits them with the caller\'s write');
  eq(checkLines(root), '', 'the store passes check');
}

section('renderAt gives the newest revision or a named one of a store plan, null for a file plan or a path the store lacks, and no-revision for a missing number or a plan with none');
{
  const { root, file, text } = loaded();
  const edited = text.replace('Body of a2.', 'Body of a2, edited.');
  writeAt(root, 'plans/alpha.md', edited);
  plan.load(root, file, 'refined', { now: T + 1000 });
  plan.setStatus(root, file, 'a3', 'skip', { now: T + 2000 });
  const filePlan = writeAt(root, 'plans/file-plan.md', `${head()}${block('p1')}`);
  raw(root, (d) => d.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, source, writer_case, created_at) VALUES (1, 'plans/file-plan', 'authored', 'draft', ?, 'file', 'none', ?)").run(filePlan, T));
  const emptyPlan = writeAt(root, 'plans/empty-plan.md', `${head()}${block('e1')}`);
  raw(root, (d) => d.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, source, writer_case, created_at) VALUES (1, 'plans/empty-plan', 'authored', 'draft', ?, 'store', 'none', ?)").run(emptyPlan, T));
  const db = storeDb.openStore(join(root, 'aipg-store.db'), { readOnly: true });
  try {
    const at = (rev, path = file) => { try { return plan.renderAt?.(db, path, rev); } catch (err) { return err; } };
    const newest = at(null);
    const first = at(1);
    const [newestId, firstId] = [2, 1].map((rev) => rows(root, 'SELECT plan_revision_id FROM plan_revision WHERE rev = ?', rev)[0].plan_revision_id);
    eq(json(newest && { ...newest, text: undefined }), json({ planId: 1, planRevisionId: newestId, rev: 2, kind: 'refined' }), 'with no number it gives the newest revision\'s ids, number and kind');
    eq(newest?.text, plan.renderOf(db, newestId), '...and its render as the text, with the store status of a3');
    ok(newest?.text?.includes('Body of a2, edited.') && newest.text.includes('status: skip'), `...which holds the edit and the store status (${newest?.text?.length})`);
    eq(json(first && { ...first, text: undefined }), json({ planId: 1, planRevisionId: firstId, rev: 1, kind: 'draft' }), 'with 1 it gives the first revision');
    eq(first?.text, plan.renderOf(db, firstId), '...and its render as the text');
    ok(first?.text?.includes('Body of a2.\n') && first.text.includes('status: skip'), '...which lacks the edit and holds the store status as it is now');
    const missing = at(9);
    ok(missing?.code === 'no-revision' && missing.message.includes(file) && missing.message.includes('revision 9') && missing.message.includes('newest revision is 2'),
      `a number the plan lacks is no-revision, naming the path, the number and the newest number (${missing?.message})`);
    const empty = at(null, emptyPlan);
    ok(empty?.code === 'no-revision' && empty.message === `the store holds no revision of the plan ${emptyPlan}, so the plan has no text to render`,
      `a store plan with no revision is no-revision, naming the path and no newest number (${empty?.message})`);
    eq(plan.renderAt?.(db, filePlan, null), null, 'a file plan gives null');
    eq(plan.renderAt?.(db, `${root}/plans/absent.md`, null), null, 'a path the store holds no plan for gives null');
    eq(plan.renderAt?.(db, 'plans/alpha.md', null), null, '...and so does a relative path');
  } finally {
    db.close();
  }
}

section('approveIn approves a draft or refined newest revision as an approved copy, reads an amended or approved one as it is, and refuses outside a transaction');
{
  /** approveIn of `path` at `now` in one withWrite transaction on the store of `root`, or the error it throws. */
  const approve = (root, path, now) => {
    const db = admin.openCheckedStore(root, storeDb.STORE_SCHEMA);
    try { return storeDb.withWrite(db, (conn) => plan.approveIn?.(conn, root, path, { now })); } catch (err) { return err; } finally { db.close(); }
  };
  const kinds = (root) => revisions(root).map((r) => `${r.rev}:${r.kind}`).join(',');
  const copied = (r) => json({ ...r, plan_revision_id: 0, rev: 0, kind: '', loaded_by: '', created_at: 0 });

  const draft = loaded();
  const approved = approve(draft.root, draft.file, T + 1000);
  eq(json(approved), json({ planRevisionId: 2, rev: 2 }), 'a draft newest revision gives an approved revision with the next number');
  const [one, two] = revisions(draft.root);
  eq(`${two?.kind}|${two?.loaded_by}|${two?.created_at}|${two?.import_source_id}`,`approved|operator|${T + 1000}|null`, '...of kind approved, loaded by operator now, with no import source');
  eq(copied(two), copied(one), '...with every other column of the draft');
  const blockRevs = rows(draft.root, 'SELECT * FROM block_revision ORDER BY plan_revision_id, position');
  eq(json(blockRevs.slice(3).map((r) => ({ ...r, plan_revision_id: 0 }))), json(blockRevs.slice(0, 3).map((r) => ({ ...r, plan_revision_id: 0 }))), '...and a copy of each block_revision row');
  eq(planRow(draft.root).state, 'approved', 'the plan state is approved');
  eq(events(draft.root, 'state').map(eventLine).at(-1), `plan:draft>approved:operator@${T + 1000}`, '...with one operator event now');
  eq(json(approve(draft.root, draft.file, T + 2000)), json({ planRevisionId: 2, rev: 2 }), 'an approved newest revision is read as it is');
  eq(`${kinds(draft.root)}|${events(draft.root, 'state').length}`, '1:draft,2:approved|2', '...with no new revision and no event');
  eq(checkLines(draft.root), '', 'the store passes check');

  const refined = loaded();
  writeAt(refined.root, 'plans/alpha.md', refined.text.replace('Body of a2.', 'Body of a2, edited.'));
  plan.load(refined.root, refined.file, 'refined', { now: T + 1000 });
  eq(approve(refined.root, refined.file, T + 2000)?.rev, 3, 'a refined newest revision gives an approved one too');
  eq(kinds(refined.root), '1:draft,2:refined,3:approved', '...after it');

  const amended = loaded();
  writeAt(amended.root, 'plans/alpha.md', amended.text.replace('Body of a2.', 'Body of a2, amended.'));
  plan.load(amended.root, amended.file, 'amended', { now: T + 1000 });
  const stateEvents = events(amended.root, 'state').length;
  eq(json(approve(amended.root, amended.file, T + 2000)), json({ planRevisionId: 2, rev: 2 }), 'an amended newest revision is read as it is');
  eq(`${kinds(amended.root)}|${events(amended.root, 'state').length}`, `1:draft,2:amended|${stateEvents}`, '...with no new revision and no event');

  const { root } = storeRoot();
  const late = writeAt(root, 'plans/alpha.md', `${head()}${block('a1')}`);
  const future = T + 86_400_000;
  utimesSync(late, new Date(future), new Date(future));
  plan.firstLoad(root, late, PROJECT, { now: T });
  approve(root, late, T + 1000);
  eq(events(root, 'state').map(eventLine).at(-1), `plan:draft>approved:operator@${future}`, 'a newest state event later than now gives the approval\'s event its time');
  eq(checkLines(root), '', '...so the store passes check');

  const db = admin.openCheckedStore(root, storeDb.STORE_SCHEMA);
  try {
    eq(thrown(() => plan.approveIn?.(db, root, late))?.code, 'bad-input', 'approveIn outside a withWrite transaction is refused');
  } finally {
    db.close();
  }
  eq(approve(root, writeAt(root, 'plans/beta.md', `${head()}${block('b1')}`), T)?.code, 'no-plan', 'a path that names no store plan is refused');
  const emptyPlan = writeAt(root, 'plans/empty-plan.md', `${head()}${block('e1')}`);
  raw(root, (d) => d.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, source, writer_case, created_at) VALUES (1, 'plans/empty-plan', 'authored', 'draft', ?, 'store', 'none', ?)").run(emptyPlan, T));
  const empty = approve(root, emptyPlan, T);
  ok(empty?.code === 'no-revision' && empty.message.includes(emptyPlan), `a store plan with no revision is no-revision, naming the path (${empty?.message})`);
}

section('store-import.mjs and plan-edit.mjs export what store-plan.mjs reads, and tools/CLAUDE.md names the module');
{
  const edit = await load('tools/plan-edit.mjs');
  eq([typeof importer.revisionOf, typeof importer.insertPlanRevision, typeof importer.insertBlockRevisions, typeof importer.isPlanFileBelowPlans, typeof importer.MTIME_NOTE].join(),
    'function,function,function,function,string', 'store-import.mjs exports revisionOf, the two revision writers, isPlanFileBelowPlans and MTIME_NOTE');
  eq(importer.planNameBelowPlans?.('team/beta.md') ?? null, 'plans/team/beta', '...and planNameBelowPlans, the plan name the import gives a file below the plans folder');
  eq([typeof edit.withKeySet, typeof edit.withKeyRemoved, typeof edit.blockStatus].join(), 'function,function,function', 'plan-edit.mjs exports withKeySet, withKeyRemoved and blockStatus');
  const guide = readFileSync(join(REPO_ROOT, 'tools/CLAUDE.md'), 'utf8');
  ok(/^\| `store-plan\.mjs` \|/m.test(guide), 'tools/CLAUDE.md has a row for store-plan.mjs');
}

}

removeTempFolders();
