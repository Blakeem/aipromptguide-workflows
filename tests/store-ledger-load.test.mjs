// tools/store-import.mjs loadLedgerFolder: the load of the ledger files of one state folder into a store that holds
// rows, its cases against the rows an earlier load or import wrote, its load of an unchanged text, its events, its
// lines and its one transaction, and the rows the import's ledger phase and the load write for one root. Every root,
// store and host config folder lies under os.tmpdir().
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { T, block, fixBlock, planText, raw, record, removeTempFolders, rows, storeRoot, tempFolder, writeAt, writeRun } from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails the assertions of this file and not its load.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const importer = await load('tools/store-import.mjs');
const admin = await load('tools/store-admin.mjs');
const planEdit = await load('tools/plan-edit.mjs');
const mode = await load('tools/store-mode.mjs');
const storeDb = await load('tools/store-db.mjs');

const EM = String.fromCharCode(0x2014);
const NOW = T + 50_000;
const RUN = 'run-r';
const FOLDS = foldsCase(process.platform);
const LEDGER_TABLES = ['dismissal', 'decision', 'amendment', 'question'];
const slashed = (text) => text.replace(/\\/g, '/');
// plan-edit.mjs load resolves --repo from the working folder, so the repo key is a path that is absolute on this platform.
const REPO = slashed(resolve('E:/repos/app'));
const STORE = mode.loadError ? null : { ...(await mode.storeModules()), now: NOW };
const json = (value) => JSON.stringify(value);
const NO_ROW_FORM = 'retired mark that names a launch its run lacks';
let clock = NOW + 1_000;

const checkText = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};

/** What planEdit.run returns for `argv` under the host config folder `config`, or `error: <message>`. */
function edit(config, ...argv) {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    return planEdit.run(argv, () => {}, undefined, process.env, STORE);
  } catch (err) {
    return `error: ${err.message}`;
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}

const printedOf = (out) => { try { return JSON.parse(out); } catch { return {}; } };

/**
 * A root in store mode whose run run-r holds launches 1 and 2, which two `plan-edit.mjs args --reserve` wrote with the
 * unit blk-a, and whose launch 1 an ingested record ran with the agents of `labels`, as
 * { root, config, file, stateDir, runId, ingest }. `ingest(now)` writes that record and ingests it, and runs here
 * unless `ingested` is false.
 */
function reservedRoot({ labels = ['develop blk-a r1'], ingested = true } = {}) {
  const s = storeRoot({ project: [REPO] });
  const file = writeAt(s.root, 'plans/alpha.md', planText(['blk-a']));
  const stateDir = `${s.root}/runs/${RUN}`;
  edit(s.config, 'load', file, '--repo', REPO);
  const printed = printedOf(edit(s.config, 'args', file, '--reserve', stateDir));
  edit(s.config, 'args', file, '--reserve', stateDir);
  const rec = record(s, { runId: RUN });
  const agents = labels.map((label, index) => ({ id: `ag${index + 1}`, index, label }));
  const ingest = (now) => {
    writeRun(s.config, 'wf_r1', { record: { ...rec, args: { ...printed, root: s.root, runId: RUN, target: { repo: REPO } } }, agents });
    admin.ingestStore(s.root, { configDir: s.config, now });
  };
  if (ingested) ingest(NOW);
  mkdirSync(stateDir, { recursive: true });
  return { ...s, file, stateDir, ingest, runId: rows(s.root, 'SELECT run_id FROM run WHERE key = ?', RUN)[0]?.run_id };
}

/** A root in store mode with a run of key `key` that holds no launch, which only the import writes, so the test inserts it. */
function launchlessRoot(key = 'run-n') {
  const s = storeRoot({ project: [REPO] });
  const runId = raw(s.root, (db) => db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, ?, ?, ?) RETURNING run_id').get(key, key, T).run_id);
  const stateDir = `${s.root}/runs/${key}`;
  mkdirSync(stateDir, { recursive: true });
  return { ...s, stateDir, runId };
}

/** What loadLedgerFolder returns for the state folder of `s` at the next time of the clock, with that time as `now`. */
function loadFolder(s, { folder = s.stateDir, runId = s.runId, now = (clock += 1_000) } = {}) {
  if (typeof importer.loadLedgerFolder !== 'function') return { lines: ['store-import.mjs exports no loadLedgerFolder'], now };
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try {
    return { ...importer.loadLedgerFolder(conn, { folder, runId, now }), now };
  } finally {
    conn.close();
  }
}

/** Inserts launch `n` of the run of `s` with the created_at `at`, as a reserve of another command commits it. */
const gainLaunch = (s, n, at) => raw(s.root, (db) => db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, ?, 'develop-cycle', 'unreserved', ?)").run(s.runId, n, at));
const launchIdOf = (s, n) => rows(s.root, 'SELECT launch_id FROM launch WHERE run_id = ? AND n = ?', s.runId, n)[0]?.launch_id;
const lastEvent = (s) => rows(s.root, 'SELECT coalesce(max(status_event_id), 0) AS n FROM status_event')[0].n;
const countOf = (s, table) => rows(s.root, `SELECT count(*) AS n FROM ${table}`)[0].n;

/** Every table's rows as sorted JSON, so two states of a store compare as strings. */
const allRows = (root) => raw(root, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name").all()
  .map(({ name }) => `${name}: ${db.prepare(`SELECT * FROM ${name}`).all().map((r) => json(r)).sort().join(' | ')}`).join('\n'));

// The record forms of each retirable ledger file, each record holding `gist <id>` so a row names the record it came from.
const SPECS = [
  {
    table: 'dismissal', rel: 'gate/DISMISSED-blk-a.md', sep: '\n', record: (id) => `tools/${id}.mjs:1 ${EM} gist ${id} ${EM} SKIPPED: why.`,
    mark: (n, text) => `RETIRED launch ${n}: ${text}`, unfit: '# a heading', unfitReason: 'a line that fits no form of a develop ledger line',
  },
  {
    table: 'dismissal', rel: 'DISMISSED-PLAN.md', sep: '\n', record: (id) => `blk-a - gist ${id} - DECLINED: why`,
    mark: (n, text) => `RETIRED launch ${n}: ${text}`, unfit: 'a bad line', unfitReason: 'a line that fits no form of a refine ledger line',
  },
  {
    table: 'decision', rel: 'DECISIONS.md', sep: '\n', record: (id) => `- FOCUSED blk-a: gist ${id} ${EM} changed`,
    mark: (n, text) => text.replace(/^- /, `- RETIRED launch ${n}: `), unfit: 'Stray line.', unfitReason: 'a line before the first decision record',
  },
  {
    table: 'amendment', rel: 'AMENDED-blk-a.md', sep: '\n\n', record: (id) => `## Plan amendment: blk-a r1, launch 1\n\n**Defect:** tools/x.mjs:1 gist ${id}`,
    mark: (n, text) => text.replace(/^## /, `## RETIRED launch ${n}: `), unfit: 'Stray text.', unfitReason: 'text before the first amendment heading',
  },
];
const TEXT_OF = {
  dismissal: 't.gist', decision: '(SELECT text FROM document_body WHERE body_id = t.what_body_id)',
  amendment: '(SELECT text FROM document_body WHERE body_id = t.body_id)', question: '(SELECT text FROM document_body WHERE body_id = t.body_id)',
};

/** The text of the items of a file: `!` its unfit text, `<n>:<id>` the record of `<id>` with the retired mark of launch n, and `<id>` its record. */
const textOf = (spec, items) => `${items.map((item) => {
  if (item === '!') return spec.unfit;
  const [n, id] = item.includes(':') ? item.split(':') : [null, item];
  return n === null ? spec.record(id) : spec.mark(n, spec.record(id));
}).join(spec.sep)}\n`;

/** The line number of the record of `item` in `text`. */
const lineOf = (spec, text, item) => {
  const [n, id] = item.includes(':') ? item.split(':') : [null, item];
  const recordText = n === null ? spec.record(id) : spec.mark(n, spec.record(id));
  return text.slice(0, `\n${text}`.indexOf(`\n${recordText}`)).split('\n').length;
};

/** The rows of the file of `spec` in the run of `s` as [{ id, label }], label `<gist id>:<retired launch n or ->`. */
function stateOf(s, spec) {
  return rows(s.root, `SELECT t.${spec.table}_id AS id, ${TEXT_OF[spec.table]} AS text, ${spec.table === 'question' ? 't.state' : 'l.n'} AS retired
    FROM ${spec.table} t ${spec.table === 'question' ? '' : 'LEFT JOIN launch l ON l.launch_id = t.retired_at_launch_id'}
    JOIN import_source src ON src.import_source_id = t.import_source_id WHERE t.run_id = ? AND src.path LIKE ? ORDER BY t.${spec.table}_id`, s.runId, `%/${spec.rel}`)
    .map((row) => ({ id: row.id, label: `${/gist (\w+)/.exec(row.text)?.[1] ?? row.text.split('\n')[0]}:${row.retired ?? '-'}` }));
}
const labels = (state) => state.map((row) => row.label).sort().join(',');
const idOf = (state, label) => state.find((row) => row.label === label)?.id;

/** The events after event `since`, as `<gist id>.<field>:<old>><new>`, a launch shown as L<n>, with each event's own checks. */
function eventsSince(s, spec, since, now) {
  const launches = new Map(rows(s.root, 'SELECT launch_id, n FROM launch').map((row) => [String(row.launch_id), `L${row.n}`]));
  const ids = new Map(stateOf(s, spec).map((row) => [row.id, row.label.split(':')[0]]));
  const events = rows(s.root, 'SELECT * FROM status_event WHERE status_event_id > ? ORDER BY status_event_id', since);
  const shown = (value) => (value === null ? '-' : launches.get(value) ?? value);
  ok(events.every((e) => e.actor === 'tool' && e.at === now && e.effective_at === now && e.cause_workflow_run_id === null && e.cause_call_id === null && e.note === null),
    `...each event holds the actor tool, at and effective_at the load's now, and no cause (${json(events.filter((e) => e.actor !== 'tool' || e.at !== now || e.effective_at !== now))})`);
  return events.map((e) => `${e.subject_table === spec.table ? ids.get(e.subject_id) ?? e.subject_id : e.subject_table}.${e.field === 'retired_at_launch_id' ? 'retired' : e.field}:${shown(e.old_value)}>${shown(e.new_value)}`).join(',');
}

/** Checks that a load of the unchanged folder of `s` at a now earlier than, equal to and later than `at` writes no row and gives no line. */
function settles(s, name, at) {
  const before = allRows(s.root);
  for (const [order, now] of [['earlier than', at - 500], ['equal to', at], ['later than', at + 500]]) {
    const again = loadFolder(s, { now });
    ok(json(again.lines) === '[]' && allRows(s.root) === before,
      `${name}: a load of the unchanged folder at a now ${order} the last load's writes no row, source row, key or event and gives no line (${again.lines.join(' | ')})`);
  }
}

/**
 * Writes the items of a file of `spec`, loads the folder, and checks that the rows in force of the file are those its
 * unmarked records name, that the store passes check and that the folder settles. Returns { lines, events, state, text, path }.
 */
function step(s, spec, items, name) {
  const text = textOf(spec, items);
  const since = lastEvent(s);
  writeAt(s.root, `runs/${RUN}/${spec.rel}`, text);
  const out = loadFolder(s);
  const state = stateOf(s, spec);
  const unmarked = [...new Set(items.filter((item) => item !== '!' && !item.includes(':')))].sort().map((id) => `${id}:-`).join(',');
  eq(state.filter((row) => row.label.endsWith(':-')).map((row) => row.label).sort().join(','), unmarked, `${name}: the rows in force of the file are those its unmarked records name`);
  eq(checkText(s.root), '', `${name}: the store passes check`);
  const events = eventsSince(s, spec, since, out.now);
  settles(s, name, out.now);
  return { lines: out.lines, events, state, text, path: `${s.stateDir}/${spec.rel}` };
}

if ([importer, admin, planEdit, mode, storeDb].some((module) => module.loadError)) {
  ok(false, `the store tools load (${[importer, admin, planEdit, mode, storeDb].find((module) => module.loadError).loadError.message})`);
} else {

eq(typeof importer.loadLedgerFolder, 'function', 'tools/store-import.mjs exports loadLedgerFolder');

for (const spec of SPECS) {
  section(`each case of the load's table for the ${spec.table} file ${spec.rel}: the row, the key, the event and the line it gives`);
  const s = reservedRoot();
  const lacks = (outcome) => `${NO_ROW_FORM}, so ${outcome}`;
  const unfitLine = (path) => `${path}: line 1: ${spec.unfitReason}`;

  let r = step(s, spec, ['!', 'A', 'B', '1:C'], 'a first load');
  eq(labels(r.state), 'A:-,B:-,C:1', 'a first load inserts each unmarked record in force (new) and a marked record retired with its mark\'s launch (marked new)');
  eq(r.events, 'C.retired:->L1', '...with one retirement event for the marked row');
  eq(json(r.lines), json([unfitLine(r.path)]), '...and one record line for the unfit line, with the parser\'s reason');
  const sources = countOf(s, 'import_source');
  eq(rows(s.root, 'SELECT importer_version FROM import_source WHERE path = ?', r.path).map((row) => row.importer_version).join(), 'ledger-load-1', '...and the source row the load adds holds ledger-load-1');

  const before = allRows(s.root);
  const again = loadFolder(s);
  eq(json(again.lines), '[]', 'a second load of the unchanged folder gives no line');
  ok(allRows(s.root) === before, '...and writes no row, event or source row, since no file\'s text or rows changed');

  r = step(s, spec, ['!', 'A', 'B', '1:C', 'D'], 'a line added');
  eq(labels(r.state), 'A:-,B:-,C:1,D:-', 'a line added inserts its row in force, and the held rows write nothing (held, marked held)');
  eq(`${r.events}|${countOf(s, 'import_source') - sources}`, '|1', '...with no event, and one source row for the new text');
  eq(json(r.lines), json([unfitLine(r.path)]), '...and the unfit line again, since the file was parsed');
  const aId = idOf(r.state, 'A:-');

  r = step(s, spec, ['!', '1:A', 'B', '1:C', 'D'], 'a record that gains a mark');
  eq(`${labels(r.state)}|${idOf(r.state, 'A:1') === aId}`, 'A:1,B:-,C:1,D:-|true', 'a record that gains a mark retires its row in force with the mark\'s launch and keeps the row (gains mark)');
  eq(r.events, 'A.retired:->L1', '...with one retirement event');

  r = step(s, spec, ['!', '1:A', 'B', '1:C', 'D', 'A'], 'a decline again after the marked line');
  eq(labels(r.state), 'A:-,A:1,B:-,C:1,D:-', 'a decline again after a retirement gives one retired and one new row, the unmarked key freed by the rekey');
  eq(r.events, '', '...with no event for the new row in force');

  r = step(s, spec, ['!', '1:C', 'A', 'B', '1:A', 'D'], 'the same records in another order');
  eq(`${labels(r.state)}|${r.events}`, 'A:-,A:1,B:-,C:1,D:-|', 'the order of the lines decides nothing');

  r = step(s, spec, ['!', '1:C', 'A', 'B', '1:A', 'E'], 'a line edited in place');
  const dId = idOf(r.state, 'D:2');
  eq(labels(r.state), 'A:-,A:1,B:-,C:1,D:2,E:-', 'a line edited in place withdraws the old row with the newest launch and inserts the edited text (withdraw, new)');
  eq(r.events, 'D.retired:->L2', '...with one retirement event');
  eq(json(r.lines), json([unfitLine(r.path), `${r.path}: ${spec.table} ${dId}: its record left the file, so the row is retired with launch 2`]), '...and one row line');

  r = step(s, spec, ['!', '1:C', 'A', '1:A', 'E'], 'a line removed');
  const bId = idOf(r.state, 'B:2');
  eq(`${labels(r.state)}|${r.events}`, 'A:-,A:1,B:2,C:1,D:2,E:-|B.retired:->L2', 'a line removed withdraws its row with the newest launch and one event');
  eq(json(r.lines), json([unfitLine(r.path), `${r.path}: ${spec.table} ${bId}: its record left the file, so the row is retired with launch 2`]), '...and one row line');

  r = step(s, spec, ['!', '1:C', 'A', '1:A', 'E', 'B'], 'a removed line that returns');
  eq(`${labels(r.state)}|${r.events}`, 'A:-,A:1,B:-,C:1,D:2,E:-|B.retired:L2>-', 'a removed line that returns returns its row to force (return), with an event whose old_value is the launch');
  eq(json(r.lines), json([unfitLine(r.path), `${r.path}: line ${lineOf(spec, r.text, 'B')}: the row ${spec.table} ${bId} returns to force, since its record stands in the file again`]), '...and one record line');

  r = step(s, spec, ['!', '1:C', '1:A', 'E', 'B'], 'the unmarked line removed while its marked copy stands');
  eq(`${labels(r.state)}|${r.events}`, 'A:1,A:2,B:-,C:1,D:2,E:-|A.retired:->L2', 'the unmarked line removed while a marked copy of its text stands withdraws the row in force');

  r = step(s, spec, ['!', '1:C', '1:A', 'B'], 'a line removed before its mark appears');
  const eId = idOf(r.state, 'E:2');
  r = step(s, spec, ['!', '1:C', '1:A', 'B', '1:E'], 'a withdrawn row whose marked record appears');
  eq(`${labels(r.state)}|${idOf(r.state, 'E:1') === eId}|${r.events}`, 'A:1,A:2,B:-,C:1,D:2,E:1|true|E.retired:L2>L1',
    'a withdrawn row whose marked record then appears is rekeyed and takes the mark\'s launch with one event whose old_value is its launch (rekey)');
  eq(json(r.lines), json([unfitLine(r.path)]), '...and gives no line');
  r = step(s, spec, ['!', '1:C', '1:A', 'B', '1:E', 'E'], 'a decline again after the rekey');
  eq(`${labels(r.state)}|${idOf(r.state, 'E:1') === eId}|${r.events}`, 'A:1,A:2,B:-,C:1,D:2,E:-,E:1|true|', '...which frees the unmarked key, so a decline again of its text is a new row in force');

  const cId = idOf(r.state, 'C:1');
  raw(s.root, (db) => db.prepare(`UPDATE ${spec.table} SET retired_at_launch_id = ? WHERE ${spec.table}_id = ?`).run(launchIdOf(s, 2), cId));
  r = step(s, spec, ['!', '1:C', '1:A', 'B', '1:E', 'E', 'F'], 'a marked line whose row holds another launch');
  eq(`${labels(r.state)}|${r.events}`, 'A:1,A:2,B:-,C:1,D:2,E:-,E:1,F:-|C.retired:L2>L1',
    'a marked line whose retired row holds another launch than its mark sets the mark\'s launch with one event whose old_value is that launch (marked held)');

  r = step(s, spec, ['!', '1:C', '1:A', 'B', '1:E', 'E', 'F', '7:G'], 'a marked new line of a launch the run lacks');
  eq(`${labels(r.state)}|${r.events}`, 'A:1,A:2,B:-,C:1,D:2,E:-,E:1,F:-,G:2|G.retired:->L2', 'a marked new line of a launch the run lacks is retired with the newest launch');
  eq(json(r.lines), json([unfitLine(r.path), `${r.path}: line ${lineOf(spec, r.text, '7:G')}: RETIRED launch 7: ${lacks('the row is retired with launch 2')}`]), '...with one record line that names the mark');

  r = step(s, spec, ['!', '1:C', '1:A', 'B', '1:E', 'E', 'F', '7:G', 'H'], 'a line before its mark of a lacking launch');
  const hId = idOf(r.state, 'H:-');
  ok(r.lines.includes(`${r.path}: line ${lineOf(spec, r.text, '7:G')}: RETIRED launch 7: ${lacks('the row keeps its retirement')}`), 'a held marked line of a launch the run lacks keeps its retirement with its line');
  r = step(s, spec, ['!', '1:C', '1:A', 'B', '1:E', 'E', 'F', '7:G', '7:H'], 'a mark of a lacking launch gained');
  eq(`${labels(r.state)}|${idOf(r.state, 'H:2') === hId}|${r.events}`, 'A:1,A:2,B:-,C:1,D:2,E:-,E:1,F:-,G:2,H:2|true|H.retired:->L2', 'a gained mark of a launch the run lacks retires the row with the newest launch and rekeys it');
  ok(r.lines.includes(`${r.path}: line ${lineOf(spec, r.text, '7:H')}: RETIRED launch 7: ${lacks('the row is retired with launch 2')}`), '...with one record line');

  const gId = idOf(r.state, 'G:2');
  // The import writes a marked row in force when the run lacks the mark's launch, so the test sets two rows in force.
  raw(s.root, (db) => db.prepare(`UPDATE ${spec.table} SET retired_at_launch_id = NULL WHERE ${spec.table}_id IN (?, ?)`).run(cId, gId));
  r = step(s, spec, ['!', '1:C', '1:A', 'B', '1:E', 'E', 'F', '7:G', '7:H', 'I'], 'marked lines whose rows stand in force');
  eq(`${labels(r.state)}|${r.events}`, 'A:1,A:2,B:-,C:1,D:2,E:-,E:1,F:-,G:2,H:2,I:-|C.retired:->L1,G.retired:->L2',
    'a marked line whose row stands in force retires it with the mark\'s launch, else with the newest launch (marked late)');
  ok(r.lines.includes(`${r.path}: line ${lineOf(spec, r.text, '7:G')}: RETIRED launch 7: ${lacks('the row is retired with launch 2')}`), '...and a mark of a lacking launch gives its line');

  r = step(s, spec, ['!', '1:C', '1:A', 'B', '1:E', 'E', 'F', '7:G', '7:H', 'I', 'J', 'J', '7:K', '7:K'], 'two equal records');
  eq(`${labels(r.state).split(',').filter((label) => /^[JK]/.test(label)).join()}|${r.events}`, 'J:-,K:2|K.retired:->L2', 'two equal records in one file give one row');
  eq(r.lines.filter((line) => !line.includes('RETIRED launch 7')).join(' | '), unfitLine(r.path), '...and no line of their own');
  eq(r.lines.filter((line) => line.includes('RETIRED launch 7')).length, 3, '...so a repeated mark of a lacking launch prints its line once, beside the lines of G and H');
}

section('a decline again in either order of the file, from a row in force, gives one retired and one new row');
{
  for (const order of [['1:A', 'A'], ['A', '1:A']]) {
    const s = reservedRoot();
    const spec = SPECS[0];
    step(s, spec, ['A'], 'the first text');
    const aId = idOf(stateOf(s, spec), 'A:-');
    const r = step(s, spec, order, `the order ${order.join(' then ')}`);
    eq(`${labels(r.state)}|${idOf(r.state, 'A:1') === aId}|${r.events}`, 'A:-,A:1|true|A.retired:->L1', `the order ${order.join(' then ')} retires the held row and inserts a new one`);
  }
}

section('the cases of a run with no launch: a marked new row stands in force, and a retirement writes nothing and gives its line');
{
  const s = launchlessRoot();
  const spec = { ...SPECS[0], rel: 'gate/DISMISSED-blk-a.md' };
  const path = `${s.stateDir}/${spec.rel}`;
  const write = (items) => writeAt(s.root, `runs/run-n/${spec.rel}`, textOf(spec, items));
  write(['A', '1:B']);
  let out = loadFolder(s);
  eq(labels(stateOf(s, spec)), 'A:-,B:-', 'a marked new row of a run with no launch is inserted in force, as the import inserts it');
  eq(json(out.lines), json([`${path}: line 2: RETIRED launch 1: ${NO_ROW_FORM}, so the row stays in force, since the run has no launch`]), '...with one record line');
  const aId = idOf(stateOf(s, spec), 'A:-');
  write(['1:B']);
  out = loadFolder(s);
  eq(labels(stateOf(s, spec)), 'A:-,B:-', 'a withdrawal of a run with no launch writes nothing');
  ok(out.lines.includes(`${path}: dismissal ${aId}: its record left the file, and the run has no launch, so the row stays in force`), `...and gives its row line (${out.lines.join(' | ')})`);
  write(['1:A', '1:B']);
  out = loadFolder(s);
  eq(`${labels(stateOf(s, spec))}|${countOf(s, 'status_event')}`, 'A:-,B:-|0', 'a gained mark of a run with no launch writes nothing and no event');
  ok(out.lines.includes(`${path}: line 1: RETIRED launch 1: ${NO_ROW_FORM}, so the row stays in force, since the run has no launch`), `...and gives its record line (${out.lines.join(' | ')})`);
  eq(checkText(s.root), '', '...and the store passes check');
  write(['1:A', '1:B', 'C']);
  out = loadFolder(s);
  ok(!out.lines.some((line) => line.includes(`: dismissal ${aId}:`)), `a later text gives no row line again for the row whose record left at an earlier load (${out.lines.join(' | ')})`);
  const state = stateOf(s, spec);
  renameSync(path, `${tempFolder()}/moved.md`);
  const gone = loadFolder(s);
  const stays = (label) => `${path}: dismissal ${idOf(state, label)}: its record left the file, and the run has no launch, so the row stays in force`;
  eq(json(gone.lines), json([`${path}: the file is gone, so the load reads its text as empty`, stays('B:-'), stays('C:-')]),
    'a gone file of a run with no launch gives its file line and the row lines of the records its last load held');
  const beforeAgain = allRows(s.root);
  const goneAgain = loadFolder(s);
  ok(json(goneAgain.lines) === '[]' && allRows(s.root) === beforeAgain, `...and the next load gives no line and writes nothing (${goneAgain.lines.join(' | ')})`);
  eq(labels(stateOf(s, spec)), 'A:-,B:-,C:-', '...and its rows stay in force');
  eq(checkText(s.root), '', '...and the store passes check');
  raw(s.root, (db) => db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, 1, 'develop-cycle', 'unreserved', ?)").run(s.runId, T));
  const gained = loadFolder(s);
  eq(labels(stateOf(s, spec)), 'A:1,B:1,C:1', `a run that gains a launch withdraws the rows of its gone file on the next load (${gained.lines.join(' | ')})`);
  eq(checkText(s.root), '', '...and the store passes check');
  const t = launchlessRoot('run-s');
  const tPath = `${t.stateDir}/${spec.rel}`;
  writeAt(t.root, `runs/run-s/${spec.rel}`, textOf(spec, ['A']));
  loadFolder(t);
  raw(t.root, (db) => db.prepare('UPDATE import_source SET path = ? WHERE path = ?').run(`${REPO}/elsewhere/runs/run-s/${spec.rel}`, tPath));
  writeAt(t.root, `runs/run-s/${spec.rel}`, textOf(spec, ['B']));
  out = loadFolder(t);
  ok(out.lines.includes(`${tPath}: dismissal ${idOf(stateOf(t, spec), 'A:-')}: its record left the file, and the run has no launch, so the row stays in force`),
    `a file whose path holds no last load gives the row line of each row that stays (${out.lines.join(' | ')})`);
}

section('a launch gained after an unchanged file\'s last load: the next load retires its rows, and the load after writes nothing');
{
  const s = launchlessRoot('run-g');
  const spec = SPECS[0];
  const emptied = { ...spec, rel: 'gate/DISMISSED-blk-b.md' };
  const write = (sp, text) => writeAt(s.root, `runs/run-g/${sp.rel}`, text);
  const gain = (n, at) => gainLaunch(s, n, at);
  const skips = (name) => {
    const before = allRows(s.root);
    const again = loadFolder(s);
    ok(json(again.lines) === '[]' && allRows(s.root) === before, `${name}: the load after gives no line and writes nothing (${again.lines.join(' | ')})`);
  };
  write(spec, textOf(spec, ['A', '1:B']));
  write(emptied, textOf(emptied, ['C']));
  loadFolder(s);
  write(emptied, '');
  let last = loadFolder(s);
  eq(`${labels(stateOf(s, spec))}|${labels(stateOf(s, emptied))}`, 'A:-,B:-|C:-', 'a run with no launch keeps in force a marked row and the row of an emptied file');
  gain(1, last.now + 1);
  let since = lastEvent(s);
  last = loadFolder(s);
  const cId = idOf(stateOf(s, emptied), 'C:1');
  eq(`${labels(stateOf(s, spec))}|${labels(stateOf(s, emptied))}`, 'A:-,B:1|C:1',
    'a launch gained after the last load of two unchanged files retires the marked row with its mark\'s launch and withdraws the row of the emptied file');
  eq(eventsSince(s, spec, since, last.now), `B.retired:->L1,${cId}.retired:->L1`, '...with one retirement event each');
  eq(json(last.lines), json([`${s.stateDir}/${emptied.rel}: dismissal ${cId}: its record left the file, so the row is retired with launch 1`]), '...and the row line of the withdrawal');
  eq(checkText(s.root), '', '...and the store passes check');
  skips('a launch gained after the last load');

  write(spec, textOf(spec, ['A', '1:B', '3:D']));
  last = loadFolder(s);
  eq(labels(stateOf(s, spec)), 'A:-,B:1,D:1', 'a mark of a launch the run lacks is retired with the newest launch');
  const textAt = last.now;
  // A launch dated after the next load's now, as from a caller's clock.
  gain(2, last.now + 1);
  const ahead = last.now + 10_000;
  gain(3, ahead);
  since = lastEvent(s);
  last = loadFolder(s);
  eq(`${labels(stateOf(s, spec))}|${eventsSince(s, spec, since, last.now)}|${json(last.lines)}`, 'A:-,B:1,D:3|D.retired:L1>L3|[]',
    'a gained launch that a mark names moves the row to the mark\'s launch with one event and no line');
  const lastLoadAt = () => rows(s.root, 'SELECT max(imported_at) AS at FROM import_source WHERE path = ?', `${s.stateDir}/${spec.rel}`)[0].at;
  eq(lastLoadAt(), textAt, '...and the source row keeps the time of the load that read the text, since a load of an unchanged text re-dates no source row');
  skips('a launch dated after the load\'s now');
  eq(checkText(s.root), '', '...and the store passes check');

  write(spec, textOf(spec, ['A', '1:B', '3:D', '4:E']));
  loadFolder(s);
  // A launch reserved after a load's commit in the same millisecond holds that load's imported_at as its created_at.
  gain(4, lastLoadAt());
  since = lastEvent(s);
  last = loadFolder(s);
  eq(`${labels(stateOf(s, spec))}|${eventsSince(s, spec, since, last.now)}|${json(last.lines)}`, 'A:-,B:1,D:3,E:4|E.retired:L3>L4|[]',
    'a launch dated at the last load\'s time gives the mark its launch');
  skips('a launch dated at the last load\'s time');
}

section('a launch dated between a load\'s now and the time its source row took: the next load of the unchanged file retires the row whose record left');
{
  const s = launchlessRoot('run-p');
  const spec = SPECS[0];
  const path = `${s.stateDir}/${spec.rel}`;
  const base = (clock += 100_000);
  writeAt(s.root, `runs/run-p/${spec.rel}`, textOf(spec, ['A', 'B']));
  loadFolder(s, { now: base + 20_000 });
  writeAt(s.root, `runs/run-p/${spec.rel}`, textOf(spec, ['A']));
  const second = loadFolder(s, { now: base + 5_000 });
  const bId = idOf(stateOf(s, spec), 'B:-');
  eq(`${rows(s.root, 'SELECT max(imported_at) AS at FROM import_source WHERE path = ?', path)[0].at}|${json(second.lines)}`,
    `${base + 20_001}|${json([`${path}: dismissal ${bId}: its record left the file, and the run has no launch, so the row stays in force`])}`,
    'a load whose now is earlier than the last load takes one past it, and a run with no launch keeps the row whose record left in force with its line');
  gainLaunch(s, 1, base + 10_000);
  const since = lastEvent(s);
  const third = loadFolder(s, { now: base + 11_000 });
  eq(`${labels(stateOf(s, spec))}|${eventsSince(s, spec, since, third.now)}`, 'A:-,B:1|B.retired:->L1',
    'the next load of the unchanged text retires that row with the launch dated before the source row\'s time');
  eq(json(third.lines), json([`${path}: dismissal ${bId}: its record left the file, so the row is retired with launch 1`]), '...and gives its row line');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'the retirement of a launch dated before the source row\'s time', third.now);
}

section('a mark of a launch the run lacks, then that launch dated before the load: the retirement takes the mark\'s launch in either order of the two commits');
{
  for (const order of ['the load', 'the launch']) {
    const s = launchlessRoot('run-m');
    const spec = SPECS[0];
    gainLaunch(s, 1, T);
    writeAt(s.root, `runs/run-m/${spec.rel}`, textOf(spec, ['A', '2:B']));
    const at = (clock += 1_000);
    if (order === 'the launch') gainLaunch(s, 2, at - 500);
    const first = loadFolder(s, { now: at });
    if (order === 'the load') {
      eq(labels(stateOf(s, spec)), 'A:-,B:1', `${order} first: the load retires the marked row with the newest launch, since the run lacks launch 2`);
      gainLaunch(s, 2, at - 500);
    }
    const since = lastEvent(s);
    const next = loadFolder(s);
    eq(`${labels(stateOf(s, spec))}|${eventsSince(s, spec, since, next.now)}|${json(next.lines)}`, `A:-,B:2|${order === 'the load' ? 'B.retired:L1>L2' : ''}|[]`,
      `${order} first: the row is retired with launch 2 after the next load, ${order === 'the load' ? 'which moves it with one event' : 'which writes nothing'}, and no line (${json(first.lines)})`);
    eq(checkText(s.root), '', `${order} first: the store passes check`);
    settles(s, `${order} first`, next.now);
  }
}

section('a question: inserted open or answered, answered between two loads, kept when its answer section or its record leaves the file');
{
  const s = reservedRoot();
  const spec = { table: 'question', rel: 'NEEDS-USER.md' };
  const path = `${s.stateDir}/NEEDS-USER.md`;
  const question = (id) => `## Question: blk-a r${id}, launch 1\n\nShould we gist Q${id}?`;
  const answer = (id) => `## launch 1 r${id} answer, by the operator\n\nYes.`;
  const write = (parts) => writeAt(s.root, `runs/${RUN}/NEEDS-USER.md`, `${parts.join('\n\n')}\n`);
  let since = lastEvent(s);
  write(['Intro text.', question(1), question(2), answer(2), answer(9)]);
  let out = loadFolder(s);
  eq(labels(stateOf(s, spec)), 'Q1:open,Q2:answered', 'a question inserts open, and one a later answer section of its launch and round follows inserts answered');
  eq(json(out.lines), json([`${path}: line 1: text before the first section`, `${path}: line 15: an answer section that answers no question above it of its launch and round`]),
    '...and each unfit line gives one record line with the parser\'s reason');
  eq(eventsSince(s, spec, since, out.now), 'Q1.state:->open,Q2.state:->answered', '...each with its state event');
  eq(json(rows(s.root, 'SELECT answered_by, answered_at FROM question ORDER BY question_id').map((row) => [row.answered_by, row.answered_at])), json([[null, null], ['operator', null]]),
    '...and a question inserted answered takes answered_by operator and no answered_at, as the import inserts it');
  settles(s, 'a question inserted', out.now);
  since = lastEvent(s);
  write([question(1), answer(1), question(2), answer(2)]);
  out = loadFolder(s);
  eq(labels(stateOf(s, spec)), 'Q1:answered,Q2:answered', 'a question that gains its answer between two loads is answered');
  eq(eventsSince(s, spec, since, out.now), 'Q1.state:open>answered', '...with one event whose old_value is open');
  eq(json(rows(s.root, "SELECT q.answered_by, q.answered_at, b.text FROM question q JOIN document_body b ON b.body_id = q.answer_body_id WHERE q.body_id = (SELECT body_id FROM document_body WHERE text = ?)", question(1))
    .map((row) => [row.answered_by, row.answered_at, row.text])), json([['operator', out.now, answer(1)]]), '...by operator at the load\'s now, with the answer section as its answer body');
  settles(s, 'a question answered between two loads', out.now);
  since = lastEvent(s);
  write([question(1), question(2), answer(2)]);
  out = loadFolder(s);
  eq(`${labels(stateOf(s, spec))}|${eventsSince(s, spec, since, out.now)}|${json(out.lines)}`, 'Q1:answered,Q2:answered||[]', 'an answered question whose answer section is removed stays answered, with no event and no line');
  const q1 = idOf(stateOf(s, spec), 'Q1:answered');
  write([question(2), answer(2)]);
  out = loadFolder(s);
  eq(json(out.lines), json([`${path}: question ${q1}: its record left the file, and a question stays in the store`]), 'a question removed from its file gives its row line');
  eq(labels(stateOf(s, spec)), 'Q1:answered,Q2:answered', '...and stays');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'a question removed from its file', out.now);
  write([question(2), answer(2), question(3)]);
  out = loadFolder(s);
  eq(`${labels(stateOf(s, spec))}|${json(out.lines)}`, 'Q1:answered,Q2:answered,Q3:open|[]', 'a later text that adds a question gives no row line again for the question that left at an earlier load');
  writeAt(s.root, `runs/${RUN}/question-blk-a.md`, `${question(3)}\n`);
  loadFolder(s);
  renameSync(`${s.stateDir}/question-blk-a.md`, `${tempFolder()}/moved.md`);
  renameSync(path, `${tempFolder()}/moved.md`);
  const beforeGone = allRows(s.root);
  const gone = loadFolder(s);
  const goneAgain = loadFolder(s);
  ok(json(gone.lines) === '[]' && json(goneAgain.lines) === '[]' && allRows(s.root) === beforeGone, `a removed question file writes nothing and prints nothing on this load and the next (${gone.lines.join(' | ')})`);
}

section('a file gone: a dismissal, amendment and decision file each withdraw their rows in force, a restored file returns them, and a file left out withdraws nothing');
{
  const s = reservedRoot();
  const files = SPECS.filter((spec) => spec.rel !== 'DISMISSED-PLAN.md');
  for (const spec of files) writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['A', '1:B']));
  loadFolder(s);
  const ids = Object.fromEntries(files.map((spec) => [spec.table, idOf(stateOf(s, spec), 'A:-')]));
  const held = tempFolder();
  for (const spec of files) renameSync(`${s.stateDir}/${spec.rel}`, `${held}/${spec.table}.md`);
  const since = lastEvent(s);
  const out = loadFolder(s);
  for (const spec of files) {
    const path = `${s.stateDir}/${spec.rel}`;
    eq(labels(stateOf(s, spec)), 'A:2,B:1', `a gone ${spec.table} file withdraws its row in force with the newest launch, and its retired row stays`);
    ok(out.lines.includes(`${path}: the file is gone, so the load reads its text as empty`) && out.lines.includes(`${path}: ${spec.table} ${ids[spec.table]}: its record left the file, so the row is retired with launch 2`),
      `...with one file line and the row line of the withdrawal (${out.lines.join(' | ')})`);
    eq(rows(s.root, 'SELECT b.text FROM import_source i JOIN document_body b ON b.body_id = i.body_id WHERE i.path = ? ORDER BY i.imported_at DESC, i.import_source_id DESC LIMIT 1', path)[0]?.text, '',
      '...and its last load is the empty text');
  }
  eq(rows(s.root, 'SELECT count(*) AS n FROM status_event WHERE status_event_id > ?', since)[0].n, 3, '...with one event per withdrawn row');
  settles(s, 'a gone file', out.now);
  for (const spec of files) renameSync(`${held}/${spec.table}.md`, `${s.stateDir}/${spec.rel}`);
  const back = loadFolder(s);
  for (const spec of files) {
    eq(labels(stateOf(s, spec)), 'A:-,B:1', `a restored ${spec.table} file is parsed and its record returns its row to force`);
    ok(back.lines.some((line) => line.startsWith(`${s.stateDir}/${spec.rel}: line 1: the row ${spec.table} ${ids[spec.table]} returns to force`)), '...with its record line');
  }
  settles(s, 'a restored file', back.now);
  writeFileSync(`${s.stateDir}/DECISIONS.md`, Buffer.from([0xff, 0xfe, 0x00]));
  const notText = loadFolder(s);
  eq(labels(stateOf(s, SPECS[2])), 'A:-,B:1', 'a file of no UTF-8 text withdraws nothing');
  eq(json(notText.lines), json([`${s.stateDir}/DECISIONS.md: the file is no UTF-8 text, so the load left it out`]), '...and gives its file line on each load');
  eq(checkText(s.root), '', '...and the store passes check');
}

/** Denies reading the file or listing the folder at `target` where the platform and user allow it, and returns whether it did. */
function denyRead(target) {
  if (process.platform === 'win32') return spawnSync('icacls', [target.replace(/\//g, '\\'), '/deny', '*S-1-1-0:(RD)'], { encoding: 'utf8' }).status === 0;
  if (process.getuid?.() === 0) return false;
  chmodSync(target, 0o000);
  return true;
}

/** Undoes denyRead, giving a file on a platform other than Windows the permission bits `fileMode`. */
function allowRead(target, fileMode) {
  if (process.platform === 'win32') spawnSync('icacls', [target.replace(/\//g, '\\'), '/remove:d', '*S-1-1-0'], { encoding: 'utf8' });
  else chmodSync(target, fileMode);
}

section('the files: a file of no UTF-8 text, a folder at a ledger file\'s name, a file that cannot be read and a missing folder');
{
  const s = reservedRoot();
  writeFileSync(`${s.stateDir}/AMENDED-x.md`, Buffer.from([0xc3, 0x28]));
  mkdirSync(`${s.stateDir}/DECISIONS.md`);
  writeAt(s.root, `runs/${RUN}/gate/DISMISSED-blk-a.md`, `${SPECS[0].record('A')}\n`);
  const out = loadFolder(s);
  eq(json(out.lines), json([`${s.stateDir}/AMENDED-x.md: the file is no UTF-8 text, so the load left it out`, `${s.stateDir}/DECISIONS.md: the entry is no file, so the load left it out`]),
    'a file of no UTF-8 text and a folder at a ledger file\'s name give one file line each, in the order of their paths');
  eq(labels(stateOf(s, SPECS[0])), 'A:-', '...and the other files load');
  const unreadable = `${s.stateDir}/gate/DISMISSED-blk-a.md`;
  writeAt(s.root, `runs/${RUN}/gate/DISMISSED-blk-a.md`, `${SPECS[0].record('B')}\n`);
  const denied = denyRead(unreadable);
  let readable = true;
  try { readFileSync(unreadable); } catch { readable = false; }
  if (!denied || readable) {
    ok(true, 'skipped: this platform or user makes no unreadable file');
  } else {
    let lines = [];
    try { lines = loadFolder(s).lines; } finally { allowRead(unreadable, 0o644); }
    ok(lines.some((line) => line.startsWith(`${unreadable}: the file cannot be read, so the load left it out: `)), `a file that cannot be read gives one file line (${lines.join(' | ')})`);
    eq(labels(stateOf(s, SPECS[0])), 'A:-', '...and withdraws nothing');
  }
  const beforeMissing = allRows(s.root);
  const missing = loadFolder(s, { folder: `${s.root}/runs/no-such-run` });
  eq(json(missing.lines), '[]', 'a missing folder gives no line');
  ok(allRows(s.root) === beforeMissing, '...and writes nothing');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('an unchanged text: a text that returns writes once then nothing, and a folder named through a link or in another case writes nothing for an unchanged file');
{
  const s = reservedRoot();
  const spec = SPECS[0];
  const path = `${s.stateDir}/${spec.rel}`;
  writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['!', 'A']));
  loadFolder(s);
  writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['!', 'B']));
  loadFolder(s);
  writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['!', 'A']));
  const returned = loadFolder(s);
  const state = stateOf(s, spec);
  eq(json(returned.lines), json([
    `${path}: line 1: ${spec.unfitReason}`, `${path}: line 2: the row dismissal ${idOf(state, 'A:-')} returns to force, since its record stands in the file again`,
    `${path}: dismissal ${idOf(state, 'B:2')}: its record left the file, so the row is retired with launch 2`,
  ]), 'a file whose text returns to an earlier text is parsed');
  const sources = rows(s.root, 'SELECT importer_version, imported_at FROM import_source WHERE path = ? ORDER BY import_source_id', path);
  eq(json(sources.map((row) => [row.importer_version, row.imported_at])), json([['ledger-load-1', returned.now], ['ledger-load-1', returned.now - 1_000]]),
    '...its held source row takes the load\'s now, and the file keeps one source row per text');
  eq(json(loadFolder(s).lines), '[]', '...and the next load gives no line');
  const link = `${tempFolder()}/linked`;
  symlinkSync(s.stateDir, link, 'junction');
  const before = allRows(s.root);
  eq(json(loadFolder(s, { folder: link }).lines), '[]', 'a folder named through a link gives no line for an unchanged file');
  if (FOLDS) eq(json(loadFolder(s, { folder: s.stateDir.toUpperCase() }).lines), '[]', '...and so does a folder named in another letter case');
  ok(allRows(s.root) === before, '...and writes nothing');
}

section('the order of loads: at equal times and at times earlier than the last load, the last load committed is the last load, and a replay writes nothing');
{
  for (const [name, offsets] of [['equal times', [0, 0, 0, 0]], ['times earlier than the last load', [20, 10, 15, 5]]]) {
    const s = reservedRoot();
    const spec = SPECS[0];
    const base = (clock += 100_000);
    let last = null;
    ['A', 'B', 'A', 'B'].forEach((id, i) => {
      writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, [id]));
      last = loadFolder(s, { now: base + offsets[i] * 1_000 });
      eq(labels(stateOf(s, spec)).split(',').filter((label) => label.endsWith(':-')).join(), `${id}:-`, `${name}: load ${i + 1} leaves in force only the row of ${id}, the text the file holds`);
      eq(checkText(s.root), '', `${name}: the store passes check after load ${i + 1}`);
    });
    const before = allRows(s.root);
    eq(json(loadFolder(s, { now: last.now }).lines), '[]', `${name}: a replay of the last load at its time gives no line`);
    ok(allRows(s.root) === before, `${name}: ...and writes nothing`);
  }
}

section('a folder whose real name is not the run key gives the folder line and writes nothing');
{
  const s = reservedRoot();
  const spec = SPECS[0];
  writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['A', 'B']));
  loadFolder(s);
  const other = `${s.root}/runs/run-x`;
  writeAt(s.root, `runs/run-x/${spec.rel}`, textOf(spec, ['Z']));
  const elsewhere = `${slashed(realpathSync.native(tempFolder()))}/elsewhere`;
  writeAt(elsewhere, spec.rel, textOf(spec, ['Z']));
  const linked = `${tempFolder()}/${RUN}`;
  symlinkSync(elsewhere, linked, 'junction');
  const before = allRows(s.root);
  for (const [name, folder, real] of [['a folder of another run', other, other], ['a link named as the run key to a folder of another name', linked, elsewhere]]) {
    eq(json(loadFolder(s, { folder }).lines), json([`${real}: the load wrote nothing for the folder, and the next load tries again: The folder ${real} is no state folder of the run ${RUN}, since its real name is not the run key.`]),
      `${name} gives the folder line`);
  }
  ok(allRows(s.root) === before, '...and writes nothing, so the rows of the run stay as they are');
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  let unnamed = null;
  try { unnamed = importer.loadLedgerFolder(conn, { folderPath: s.stateDir, runId: s.runId, now: clock += 1_000 }); } finally { conn.close(); }
  eq(json(unnamed?.lines), json(['undefined: the load wrote nothing for the folder, and the next load tries again: canonicalPath takes a path as text, and got undefined']),
    'a folder that is no path text, such as a misspelled option, gives the folder line with the folder as given');
  ok(allRows(s.root) === before, '...and writes nothing');
}

section('the transaction: an error in it or before it rolls the folder back with its source rows and gives the folder line, and a busy store throws');
{
  const s = reservedRoot();
  const spec = SPECS[0];
  writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['A', '1:B']));
  raw(s.root, (db) => db.exec("CREATE TRIGGER test_refusal BEFORE INSERT ON dismissal BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"));
  const sources = countOf(s, 'import_source');
  const failed = loadFolder(s);
  ok(failed.lines.length === 1 && failed.lines[0].startsWith(`${s.stateDir}: the load wrote nothing for the folder, and the next load tries again: `) && failed.lines[0].includes('refused by the test'),
    `an error in the transaction gives the folder line with its cause (${failed.lines.join(' | ')})`);
  eq(`${countOf(s, 'dismissal')}|${countOf(s, 'import_source') - sources}`, '0|0', '...and rolls back the rows and the source rows');
  raw(s.root, (db) => db.exec('DROP TRIGGER test_refusal'));
  loadFolder(s);
  eq(labels(stateOf(s, spec)), 'A:-,B:1', 'a load after the cause is gone parses the file and writes the rows');

  writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['A', '1:B', 'Z']));
  const noRun = loadFolder(s, { runId: 999_999 });
  eq(json(noRun.lines), json([`${s.stateDir}: the load wrote nothing for the folder, and the next load tries again: The store holds no run of run_id 999999.`]),
    'a run id the store lacks gives the folder line');
  writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['A', '1:B']));

  const asFile = `${s.root}/runs/run-file`;
  writeFileSync(asFile, 'not a folder');
  const listing = loadFolder(s, { folder: asFile });
  ok(listing.lines.length === 1 && listing.lines[0].startsWith(`${asFile}: the load wrote nothing for the folder, and the next load tries again: `), `a folder that cannot be listed gives the folder line (${listing.lines.join(' | ')})`);

  writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['A', '1:B', 'C']));
  const denied = denyRead(s.stateDir);
  let listable = true;
  try { readdirSync(s.stateDir); } catch { listable = false; }
  if (!denied || listable) {
    ok(true, 'skipped: this platform or user makes no folder that cannot be listed');
    if (denied) allowRead(s.stateDir, 0o755);
  } else {
    let lines = [];
    try { lines = loadFolder(s).lines; } finally { allowRead(s.stateDir, 0o755); }
    ok(lines.length === 1 && lines[0].startsWith(`${s.stateDir}: the load wrote nothing for the folder, and the next load tries again: `), `a state folder that cannot be listed gives the folder line (${lines.join(' | ')})`);
    eq(labels(stateOf(s, spec)), 'A:-,B:1', '...and writes nothing');
  }
  loadFolder(s);
  eq(labels(stateOf(s, spec)), 'A:-,B:1,C:-', 'a load after the folder can be listed again parses the changed file');

  writeAt(s.root, `runs/${RUN}/${spec.rel}`, textOf(spec, ['A', '1:B', 'C', 'D']));
  const before = allRows(s.root);
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  const lock = new DatabaseSync(join(s.root, 'aipg-store.db'));
  conn.exec('PRAGMA busy_timeout = 0');
  lock.exec('BEGIN IMMEDIATE');
  let err = null;
  try { importer.loadLedgerFolder(conn, { folder: s.stateDir, runId: s.runId, now: clock += 1_000 }); } catch (caught) { err = caught; } finally { lock.exec('ROLLBACK'); lock.close(); conn.close(); }
  eq(err?.code, 'STORE_BUSY', 'a busy store throws the busy StoreError');
  ok(allRows(s.root) === before, '...and writes nothing');
}

/** Each dismissal's unit as `<unit key>@<launch n>`, `-` for none, in the order of dismissal_id. */
const unitsOfDeclines = (s) => rows(s.root, `SELECT u.key, l.n FROM dismissal d LEFT JOIN unit u ON u.unit_id = d.unit_id
  LEFT JOIN launch l ON l.launch_id = u.launch_id ORDER BY d.dismissal_id`).map((row) => (row.key === null ? '-' : `${row.key}@${row.n}`)).join(',');

/** Each row of `table` as `<first line of its text>=<role> <unit key>@<launch n> r<round n>` of its call, or `=-`, in the order of its id. */
const callsOf = (s, table) => rows(s.root, `SELECT b.text, c.role, u.key, l.n, o.n AS round FROM ${table} t JOIN document_body b ON b.body_id = t.body_id
  LEFT JOIN agent_call c ON c.agent_call_id = t.created_by_call_id LEFT JOIN unit u ON u.unit_id = c.unit_id LEFT JOIN launch l ON l.launch_id = c.launch_id
  LEFT JOIN round o ON o.round_id = c.round_id ORDER BY t.${table}_id`).map((row) => `${row.text.split('\n')[0]}=${row.role === null ? '-' : `${row.role} ${row.key}@${row.n} r${row.round}`}`);

/** Each row of `table` as `<unit key> r<round n>`, with an amendment's round_case and block key, `-` for an empty column, in the order of its id. */
const placesOf = (s, table) => rows(s.root, `SELECT u.key, o.n, ${table === 'amendment' ? 't.round_case, b.key AS block' : 'NULL AS round_case, NULL AS block'} FROM ${table} t
  LEFT JOIN unit u ON u.unit_id = t.unit_id LEFT JOIN round o ON o.round_id = t.round_id LEFT JOIN block b ON b.block_id = t.block_id ORDER BY t.${table}_id`)
  .map((row) => [`${row.key ?? '-'} r${row.n ?? '-'}`, ...(table === 'amendment' ? [row.round_case, row.block ?? '-'] : [])].join(' '));

/** The counts of the rows of the ledger tables, of import_source and of their events, joined. */
const ledgerCounts = (s) => [...LEDGER_TABLES, 'import_source'].map((table) => countOf(s, table)).join('|')
  + `|${rows(s.root, `SELECT count(*) AS n FROM status_event WHERE subject_table IN (${LEDGER_TABLES.map(() => '?').join(', ')})`, ...LEDGER_TABLES)[0].n}`;

section('the links: a develop declined finding takes the unit of the newest launch that gives its file\'s slug, a block that is no member of that unit and a second unit of that launch that gives the slug leave it empty, and a link already set stays');
{
  const spec = SPECS[0];
  const s = reservedRoot();
  step(s, spec, ['A', '1:B'], 'a develop ledger of a run of two launches');
  eq(unitsOfDeclines(s), 'blk-a@2,blk-a@2', 'a declined finding in force and a retired one take the unit blk-a of the newest launch of two');
  edit(s.config, 'args', s.file, '--reserve', s.stateDir);
  step(s, spec, ['A', '1:B', 'C'], 'a record added after a third launch');
  eq(unitsOfDeclines(s), 'blk-a@2,blk-a@2,blk-a@3', '...the rows that held a unit keep it, and the new row takes the unit of the third launch');

  const refined = reservedRoot();
  step(refined, SPECS[1], ['A'], 'a refine ledger');
  eq(unitsOfDeclines(refined), '-', '...a refine declined finding takes no unit');

  const blockless = reservedRoot();
  raw(blockless.root, (db) => db.prepare('DELETE FROM unit_block').run());
  step(blockless, spec, ['A'], 'a run whose units hold no block');
  eq(`${rows(blockless.root, 'SELECT block_id FROM dismissal')[0]?.block_id}|${unitsOfDeclines(blockless)}`, 'null|blk-a@2', '...a declined finding with no block takes the unit of the newest launch');

  const outside = reservedRoot();
  raw(outside.root, (db) => db.prepare('DELETE FROM unit_block WHERE unit_id IN (SELECT u.unit_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id WHERE l.n = 2)').run());
  step(outside, spec, ['A'], 'a block that is no member of the unit of the newest launch');
  eq(`${rows(outside.root, 'SELECT b.key FROM dismissal d JOIN block b ON b.block_id = d.block_id')[0]?.key}|${unitsOfDeclines(outside)}`, 'blk-a|-',
    '...a declined finding whose block the unit of the newest launch lacks takes no unit');

  const twice = reservedRoot();
  raw(twice.root, (db) => {
    const unitId = db.prepare("INSERT INTO unit(launch_id, key, kind, created_at) SELECT launch_id, 'Blk-A', 'block', ? FROM launch WHERE n = 2 RETURNING unit_id").get(T).unit_id;
    db.prepare("INSERT INTO unit_block(unit_id, block_id) SELECT ?, block_id FROM block WHERE key = 'blk-a'").run(unitId);
  });
  step(twice, spec, ['A'], 'a slug that two units of the newest launch give');
  eq(unitsOfDeclines(twice), '-', '...a declined finding whose slug two units of the newest launch give takes no unit');
}

section('the links: an amendment and a develop, a refine and an investigate question take the call of their heading, a closing-pass heading takes the call of the closing round, and a heading of no round of its unit takes none');
{
  const s = reservedRoot({ labels: ['develop blk-a r1', 'develop blk-a r2', 'develop-closing blk-a'] });
  const headings = ['## Plan amendment: blk-a r1, launch 1', '## RETIRED launch 1: Plan amendment: blk-a r2, launch 1', '## Plan amendment: blk-a r3, launch 1',
    '## Plan amendment: blk-a r9, launch 1', '## Plan amendment: blk-a r1'];
  writeAt(s.root, `runs/${RUN}/AMENDED-blk-a.md`, headings.map((heading, i) => `${heading}\n\n**Defect:** tools/x.mjs:${i + 1} gist\n`).join('\n'));
  writeAt(s.root, `runs/${RUN}/NEEDS-USER.md`, '## Question: blk-a r1, launch 1\n\nShould we?\n\n## Question: blk-a r1, launch 2\n\nAnd here?\n');
  eq(json(loadFolder(s).lines), '[]', 'a load of an amendment file and a develop question file gives no line');
  eq(rows(s.root, 'SELECT o.n FROM round o WHERE o.is_closing = 1').map((row) => row.n).join(), '3', '...over a unit whose closing round is round 3');
  eq(json(callsOf(s, 'amendment')), json([
    '## RETIRED launch 1: Plan amendment: blk-a r2, launch 1=develop blk-a@1 r2', '## Plan amendment: blk-a r1, launch 1=develop blk-a@1 r1',
    '## Plan amendment: blk-a r3, launch 1=develop blk-a@1 r3', '## Plan amendment: blk-a r9, launch 1=-', '## Plan amendment: blk-a r1=-',
  ]), '...an amendment in force and a retired one take the develop call of their heading, a closing-pass heading the call of the closing round, and a heading of a round or launch 0 the unit lacks none');
  eq(json(callsOf(s, 'question')), json(['## Question: blk-a r1, launch 1=develop blk-a@1 r1', '## Question: blk-a r1, launch 2=-']),
    '...a develop question takes the develop call of its heading, and one of a launch whose unit holds no such round takes none');
  eq(checkText(s.root), '', '...and the store passes check');
  raw(s.root, (db) => {
    const callOfRound = (n) => db.prepare("SELECT c.agent_call_id FROM agent_call c JOIN round o ON o.round_id = c.round_id WHERE c.role = 'develop' AND o.n = ?").get(n).agent_call_id;
    const roundOf = (n) => db.prepare('SELECT round_id FROM round WHERE n = ?').get(n).round_id;
    for (const table of ['amendment', 'question']) {
      db.prepare(`UPDATE ${table} SET created_by_call_id = ? WHERE created_by_call_id = ?`).run(callOfRound(2), callOfRound(1));
      db.prepare(`UPDATE ${table} SET round_id = ? WHERE round_id = ?`).run(roundOf(2), roundOf(1));
    }
  });
  appendFileSync(`${s.stateDir}/AMENDED-blk-a.md`, '\n## Plan amendment: blk-a r2, launch 1\n\n**Defect:** tools/x.mjs:9 gist\n');
  appendFileSync(`${s.stateDir}/NEEDS-USER.md`, '\n## Question: blk-a r2, launch 1\n\nAnd this?\n');
  loadFolder(s);
  eq(json([callsOf(s, 'amendment')[1], callsOf(s, 'amendment').at(-1), callsOf(s, 'question')[0], callsOf(s, 'question').at(-1)]), json([
    '## Plan amendment: blk-a r1, launch 1=develop blk-a@1 r2', '## Plan amendment: blk-a r2, launch 1=develop blk-a@1 r2',
    '## Question: blk-a r1, launch 1=develop blk-a@1 r2', '## Question: blk-a r2, launch 1=develop blk-a@1 r2',
  ]), 'a call already set stays when its file is loaded again, and a record added takes the call of its heading');
  eq(json([placesOf(s, 'amendment')[1], placesOf(s, 'question')[0]]), json(['blk-a r2 linked blk-a', 'blk-a r2']), '...and a round already set stays');

  const r = storeRoot({ project: [REPO] });
  const rec = record(r, { runId: 'run-q', workflowName: 'refine-cycle' });
  writeRun(r.config, 'wf_q', { record: rec, agents: [{ id: 'q1', index: 0, label: 'plan-critic r1' }, { id: 'q2', index: 1, label: 'plan-editor r1' }] });
  admin.ingestStore(r.root, { configDir: r.config, now: NOW });
  const run = rows(r.root, 'SELECT run_id, key FROM run')[0];
  const refine = { ...r, runId: run?.run_id, stateDir: `${r.root}/runs/${run?.key}` };
  writeAt(r.root, `runs/${run?.key}/NEEDS-USER.md`, ['## launch 1 r1 critic', '## launch 1 r1 editor', '## launch 1 r2 critic', '## r1 critic'].map((heading) => `${heading}\n\nWhy?\n`).join('\n'));
  eq(json(loadFolder(refine).lines), '[]', 'a load of a refine question file gives no line');
  eq(json(callsOf(refine, 'question')), json(['## launch 1 r1 critic=critic main@1 r1', '## launch 1 r1 editor=editor main@1 r1', '## launch 1 r2 critic=-', '## r1 critic=-']),
    '...a critic and an editor question take the call of their role and round, and a round or launch the run lacks takes none');
  eq(checkText(r.root), '', '...and the store passes check');

  const v = storeRoot({ project: [REPO] });
  writeRun(v.config, 'wf_v', { record: record(v, { runId: 'run-v', workflowName: 'investigate-cycle' }),
    agents: [{ id: 'v1', index: 0, label: 'investigate r1' }, { id: 'v2', index: 1, label: 'critique r1' }] });
  admin.ingestStore(v.root, { configDir: v.config, now: NOW });
  const vRun = rows(v.root, 'SELECT run_id, key FROM run')[0];
  const investigate = { ...v, runId: vRun?.run_id, stateDir: `${v.root}/runs/${vRun?.key}` };
  writeAt(v.root, `runs/${vRun?.key}/NEEDS-USER.md`, ['## launch 1 r1 investigator', '## launch 1 r1 critic', '## launch 1 r2 investigator'].map((heading) => `${heading}\n\nWhy?\n`).join('\n'));
  eq(json(loadFolder(investigate).lines), '[]', 'a load of an investigate question file gives no line');
  eq(json(callsOf(investigate, 'question')), json(['## launch 1 r1 investigator=investigate main@1 r1', '## launch 1 r1 critic=critique main@1 r1', '## launch 1 r2 investigator=-']),
    '...an investigator question takes the investigate call and a critic question the critique call of its round, and a round the run lacks takes none');
  eq(checkText(v.root), '', '...and the store passes check');
}

section('the links of a file loaded before ingest wrote its run\'s calls: the next load after that ingest fills them with no row or event, a load after an ingest that wrote nothing writes nothing, an ingest at the time of the load leaves nothing to fill, and a load then an ingest at one now leave no link empty after the next load');
{
  const s = reservedRoot({ ingested: false });
  const amended = writeAt(s.root, `runs/${RUN}/AMENDED-blk-a.md`, 'Stray text.\n\n## Plan amendment: blk-a r1, launch 1\n\n**Defect:** tools/x.mjs:1 gist\n');
  writeAt(s.root, `runs/${RUN}/NEEDS-USER.md`, '## Question: blk-a r1, launch 1\n\nShould we?\n');
  const unfitLine = `${amended}: line 1: text before the first amendment heading`;
  const first = loadFolder(s);
  eq(json(first.lines), json([unfitLine]), 'a load before ingest wrote the run gives the line of the unfit text');
  eq(json([...callsOf(s, 'amendment'), ...callsOf(s, 'question')]), json(['## Plan amendment: blk-a r1, launch 1=-', '## Question: blk-a r1, launch 1=-']),
    '...and the amendment and the question take no call, since the store holds none');
  eq(json([...placesOf(s, 'amendment'), ...placesOf(s, 'question')]), json(['blk-a r- unresolved blk-a', 'blk-a r-']), '...and no round, since the store holds none');
  // A row whose heading named a launch the run did not yet hold has no unit and no block either.
  raw(s.root, (db) => { for (const table of ['amendment', 'question']) db.prepare(`UPDATE ${table} SET unit_id = NULL, block_id = NULL`).run(); });
  const ingestedNow = (clock += 1_000);
  s.ingest(ingestedNow);
  eq(rows(s.root, 'SELECT ingested_at FROM workflow_run')[0]?.ingested_at, ingestedNow, 'an ingest stamps its run at its now');
  const counts = ledgerCounts(s);
  const linked = loadFolder(s);
  eq(json(linked.lines), json([unfitLine]), 'the load after ingest wrote the run\'s calls gives the lines of each file whose links it fills');
  eq(json([...callsOf(s, 'amendment'), ...callsOf(s, 'question')]), json(['## Plan amendment: blk-a r1, launch 1=develop blk-a@1 r1', '## Question: blk-a r1, launch 1=develop blk-a@1 r1']),
    '...and fills the call of each heading');
  eq(json([...placesOf(s, 'amendment'), ...placesOf(s, 'question')]), json(['blk-a r1 linked blk-a', 'blk-a r1']), '...and the round of each heading, so a row\'s round agrees with its call\'s');
  eq(ledgerCounts(s), counts, '...with no row, source row or event');
  eq(rows(s.root, 'SELECT imported_at FROM import_source WHERE path = ?', amended).map((row) => row.imported_at).join(), String(first.now), '...and its last load keeps its time, since its text is unchanged');
  eq(checkText(s.root), '', '...and the store passes check');
  const settled = allRows(s.root);
  eq(json(loadFolder(s).lines), '[]', 'the load after it gives no line');
  ok(allRows(s.root) === settled, '...and writes nothing, since no file\'s text or rows changed');
  s.ingest(clock += 1_000);
  const replayed = allRows(s.root);
  ok(replayed === settled, 'an ingest of the unchanged record writes nothing');
  loadFolder(s);
  ok(allRows(s.root) === replayed, '...and the load after it writes nothing');

  const same = reservedRoot({ ingested: false });
  writeAt(same.root, `runs/${RUN}/AMENDED-blk-a.md`, '## Plan amendment: blk-a r1, launch 1\n\n**Defect:** tools/x.mjs:1 gist\n');
  const at = (clock += 1_000);
  same.ingest(at);
  loadFolder(same, { now: at });
  eq(json(callsOf(same, 'amendment')), json(['## Plan amendment: blk-a r1, launch 1=develop blk-a@1 r1']), 'a load at the time of the ingest before it fills the call');
  const sameRows = allRows(same.root);
  loadFolder(same);
  ok(allRows(same.root) === sameRows, '...and the load after it writes nothing');

  const marked = reservedRoot({ ingested: false });
  const heading = '## Plan amendment: blk-a r1, launch 1\n\n**Defect:** tools/x.mjs:1 gist\n';
  writeAt(marked.root, `runs/${RUN}/AMENDED-blk-a.md`, `${heading}\n## RETIRED launch 1: ${heading.slice(3)}`);
  loadFolder(marked);
  writeAt(marked.root, `runs/${RUN}/AMENDED-blk-a.md`, `## RETIRED launch 1: ${heading.slice(3)}`);
  loadFolder(marked);
  marked.ingest(clock += 1_000);
  loadFolder(marked);
  eq(json(callsOf(marked, 'amendment')), json(['## RETIRED launch 1: Plan amendment: blk-a r1, launch 1=develop blk-a@1 r1', '## Plan amendment: blk-a r1, launch 1=develop blk-a@1 r1']),
    'a marked record fills the link of the row of its key and of the withdrawn row of its unmarked key');
  eq(checkText(marked.root), '', '...and the store passes check');

  // An ingest takes its now when it starts and may commit a run after a load of another command that started later.
  for (const [order, lag] of [['earlier than', 500], ['equal to', 0], ['later than', -500]]) {
    const late = reservedRoot({ ingested: false });
    const lateFile = writeAt(late.root, `runs/${RUN}/AMENDED-blk-a.md`, '## Plan amendment: blk-a r1, launch 1\n\n**Defect:** tools/x.mjs:1 gist\n');
    const loadedAt = loadFolder(late).now;
    late.ingest(loadedAt - lag);
    eq(rows(late.root, 'SELECT ingested_at FROM workflow_run')[0]?.ingested_at, loadedAt - lag, `an ingest whose now is ${order} the last load stamps its run at its now`);
    const asked = writeAt(late.root, `runs/${RUN}/NEEDS-USER.md`, '## Question: blk-a r1, launch 1\n\nShould we?\n');
    loadFolder(late, { now: loadedAt - lag });
    eq(json(callsOf(late, 'amendment')), json(['## Plan amendment: blk-a r1, launch 1=develop blk-a@1 r1']), '...so the next load, at the ingest\'s now, fills the call of the unchanged file');
    eq(json([rows(late.root, 'SELECT imported_at FROM import_source WHERE path = ?', lateFile)[0]?.imported_at, rows(late.root, 'SELECT imported_at FROM import_source WHERE path = ?', asked)[0]?.imported_at]),
      json([loadedAt, loadedAt - lag]), '...and the unchanged file keeps its last load\'s time, and a new file takes the load\'s now');
    settles(late, `an ingest whose now is ${order} the last load`, loadedAt - lag);
  }
}

/** Each decision row as `<unit key>@<launch n> r<round n> <block key> <call role> <entry key>`, `-` for an empty column, in the order of its id. */
const decisionLinksOf = (s) => rows(s.root, `SELECT u.key AS unit, l.n AS launch, o.n AS round, k.key AS block, c.role, e.key AS entry FROM decision t
  LEFT JOIN unit u ON u.unit_id = t.unit_id LEFT JOIN launch l ON l.launch_id = u.launch_id LEFT JOIN round o ON o.round_id = t.round_id
  LEFT JOIN block k ON k.block_id = t.block_id LEFT JOIN agent_call c ON c.agent_call_id = t.created_by_call_id LEFT JOIN entry e ON e.entry_id = t.entry_id
  ORDER BY t.decision_id`).map((row) => `${row.unit ?? '-'}@${row.launch ?? '-'} r${row.round ?? '-'} ${row.block ?? '-'} ${row.role ?? '-'} ${row.entry ?? '-'}`);

section('the links of a decision: a line "[<tag>] <block id> r<n>, launch <n>" takes the unit, block, round and develop call of its key and a line that ends "Backlog entry <id>." the one entry in force of that heading id, each once the store holds it, a launch the run lacks leaves the place empty and not the entry, an id two entries hold leaves the entry empty, a line of an older form leaves both empty, and a second load writes nothing');
{
  const s = reservedRoot({ ingested: false });
  writeAt(s.root, `runs/${RUN}/DECISIONS.md`, [
    `blk-a r1, launch 1 ${EM} amendment for defect tools/x.mjs:3 ${EM} AMENDED-blk-a.md`,
    `ESCALATED blk-a r1, launch 1: tools/x.mjs:4 ${EM} the default. Backlog entry bl-x-one.`,
    `- ESCALATED blk-a r1, launch 3: tools/x.mjs:5 ${EM} a launch the run lacks. Backlog entry bl-x-one.`,
    `ESCALATED blk-a r1, launch 1: tools/x.mjs:7 ${EM} an id two entries hold. Backlog entry bl-y-one.`,
    `ESCALATED blk-a r1: tools/x.mjs:6 ${EM} an older form. Backlog entry bl-x-one.`,
    `FOCUSED blk-a r1, launch 1: tools/x.mjs:8 ${EM} changed ${EM} why`,
    'AMEND pointer: blk-a r1, launch 1: tools/x.mjs:9, AMENDED-blk-a.md',
  ].join('\n'));
  const first = loadFolder(s);
  eq(json(first.lines), '[]', 'a load of a decision log whose lines name a key gives no line');
  eq(json(decisionLinksOf(s)), json(['blk-a@1 r- blk-a - -', 'blk-a@1 r- blk-a - -', '-@- r- - - -', 'blk-a@1 r- blk-a - -', '-@- r- - - -', 'blk-a@1 r- blk-a - -',
    'blk-a@1 r- blk-a - -']),
    '...a line of a launch the store holds takes the unit and block of its key before ingest wrote its rounds, and a line of a launch the run lacks or of an older form takes none');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'a decision log loaded before ingest and before its entries', first.now);

  writeAt(s.root, 'plans/fix-x.md', fixBlock('bl-x'));
  writeAt(s.root, 'plans/fix-y1.md', fixBlock('bl-y'));
  writeAt(s.root, 'plans/fix-y2.md', fixBlock('bl-y'));
  const conn = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try { importer.loadEntryFiles(conn, { root: s.root, now: clock += 1_000, projectsOf: () => [1] }); } finally { conn.close(); }
  eq(rows(s.root, 'SELECT key, original_key FROM entry ORDER BY entry_id').map((row) => `${row.key}<${row.original_key ?? '-'}`).join(), 'bl-x-one<-,bl-y-one<-,bl-y-one-dup-2<bl-y-one',
    'the entry load writes the entry bl-x-one and two entries whose heading id is bl-y-one');
  s.ingest(clock += 1_000);
  const counts = ledgerCounts(s);
  const linked = loadFolder(s);
  eq(json(linked.lines), '[]', 'the load after the entries and the ingest gives no line');
  eq(json(decisionLinksOf(s)), json(['blk-a@1 r1 blk-a develop -', 'blk-a@1 r1 blk-a develop bl-x-one', '-@- r- - - bl-x-one', 'blk-a@1 r1 blk-a develop -', '-@- r- - - -',
    'blk-a@1 r1 blk-a develop -', 'blk-a@1 r1 blk-a develop -']),
    '...fills the round and develop call of each line whose key names a round the store now holds, the logged fix and amendment pointer heads of the develop prompt included, and the entry of a line whose id one entry in force holds, also when its launch is one the run lacks, and leaves empty an id two entries hold and a line of an older form');
  eq(ledgerCounts(s), counts, '...with no row, source row or event');
  eq(checkText(s.root), '', '...and the store passes check');
  settles(s, 'a decision log whose links the load filled', linked.now);
}

// The ledger forms the import tests read, for the code path case.
const PARITY_LEDGERS = {
  'runs/run-dev/gate/DISMISSED-blk-a.md': [
    `tools/a.mjs:12 ${EM} gist one ${EM} SKIPPED: not real.`, `tools/a.mjs:3-9 ${EM} range gist ${EM} SKIPPED: LATER: tools/b.mjs:4`,
    `tools/c.mjs:5 ${EM} spec gist ${EM} SKIPPED: SPEC: tools/plan.md:40 says ${EM} so`, `every caller of run() ${EM} class gist ${EM} ESCALATED: default taken.`,
    `RETIRED launch 1: tools/f.mjs:2 ${EM} retired gist ${EM} SKIPPED: old.`, `tools/f.mjs:2 ${EM} retired gist ${EM} SKIPPED: old.`,
    `RETIRED launch 7: tools/g.mjs:1 ${EM} g gist ${EM} SKIPPED: x.`, `- RETIRED launch 2: tools/i.mjs:5 ${EM} marker first ${EM} SKIPPED: i.`,
    '# A heading', `tools/a.mjs:12 ${EM} gist one ${EM} SKIPPED: not real.`, `- tools/h.mjs:4 ${EM} list gist ${EM} SKIPPED: listed.`,
  ].join('\n'),
  'runs/run-dev/gate/DISMISSED-pass-plus-2.md': `y.mjs:1 ${EM} g ${EM} SKIPPED: y\n`,
  'runs/run-dev/AMENDED-blk-a.md': [
    `# AMENDED ${EM} blk-a`, '', '## Plan amendment: blk-a r1, launch 1', '', '**Clause overridden:** "the clause"', '', '**Defect:** tools/x.mjs:12 why', '',
    '**Built instead:** the built text', '', '## RETIRED launch 1: Plan amendment: blk-a r2, launch 1', '', '- Defect: tools/y.mjs:3 why', '',
    '## Plan amendment: blk-a r1, launch 5', '', '**Defect:** tools/z.mjs:1 why', '', '## Plan amendment: blk-p r1, launch 1', '', '**Plan clause:** the clause', '',
    '## AMENDED notes', '', 'Defect: see the review', '',
  ].join('\n'),
  'runs/run-dev/DECISIONS.md': [
    'Stray line before any record.', `FOCUSED blk-a: tools/a.mjs:1 ${EM} changed ${EM} why`, 'RETIRED launch 1: AMENDMENT POINTER blk-a r2, launch 1, AMENDED-blk-a.md',
    '- RETIRED launch 2: AMENDMENT POINTER blk-a r3, launch 1, AMENDED-blk-a.md', 'ESCALATED blk-a r1: the default', '- Options: one, two', '## A heading record', 'Its text.',
  ].join('\n'),
  'runs/run-dev/NEEDS-USER.md': 'Intro text.\n\n## Question: blk-a r1, launch 1\n\nShould we?\n\n## launch 1 r1 answer\n\nYes.\n',
  'runs/run-dev/question-blk-a.md': '## Question: blk-a r2, launch 1\n\nAnd this?\n',
  'runs/run-ref-refine/DISMISSED-PLAN.md': ['r1 - a gap - DECLINED: out of scope', 'RETIRED launch 1: r1 - a part - PART-DROPPED: later', 'nope - g - DECLINED: x', 'a bad line'].join('\n'),
  'runs/run-ref-refine/NEEDS-USER.md': '## launch 1 r1 critic\n\nA question?\n\n## launch 1 r1 answer\n\nThe answer.\n\n## launch 1 r2 critic\n\nA later question?\n',
  'runs/run-nl/DECISIONS.md': 'FOCUSED x: y\nRETIRED launch 1: FOCUSED z: w\n',
  'runs/run-nl/gate/DISMISSED-n.md': `RETIRED launch 1: n.mjs:1 ${EM} n gist ${EM} SKIPPED: n.\n`,
};

/** A root with a develop run of two launches, a refine run, a run with no record and no launch, and the records of the first two. */
function parityRoot() {
  const root = slashed(realpathSync.native(tempFolder()));
  const config = join(tempFolder(), 'config');
  const s = { root, config };
  admin.initStore(root);
  writeFileSync(join(root, 'projects.json'), json({ [REPO]: {} }));
  writeFileSync(join(root, 'import-map.json'), json({ runs: { 'run-nl': REPO } }));
  mkdirSync(config);
  writeAt(root, 'plans/run-dev/plan.md', `${block('blk-a')}${block('blk-p')}`);
  writeAt(root, 'plans/ref/plan.md', block('r1'));
  writeAt(root, 'runs/run-dev/launch-1/risk-blk-a-r1.md', 'Risk.\n');
  writeAt(root, 'runs/run-dev/launch-2/risk-blk-a-r1.md', 'Risk.\n');
  writeAt(root, 'runs/run-ref-refine/launch-1/plan-critique-1.md', 'Critique.\n');
  mkdirSync(`${root}/runs/run-nl/gate`, { recursive: true });
  const dev = record(s, { runId: 'run-dev' });
  writeRun(config, 'wf_dev', {
    record: { ...dev, args: { ...dev.args, target: { repo: REPO }, plans: [{ id: 'blk-a', planPath: 'plans/run-dev/plan.md' }, { id: 'pass-plus-2', blocks: [{ id: 'blk-p', planPath: 'plans/run-dev/plan.md' }] }] } },
    agents: [{ id: 'd1', index: 0, label: 'develop blk-a r1' }, { id: 'd2', index: 1, label: 'develop blk-a r2' }, { id: 'd3', index: 2, label: 'develop pass-plus-2 r1' }],
  });
  const ref = record(s, { runId: 'run-ref', workflowName: 'refine-cycle' });
  writeRun(config, 'wf_ref', {
    record: { ...ref, args: { root, runId: 'run-ref', target: { repo: REPO }, planPath: 'plans/ref/plan.md', launchDir: `${root}/runs/run-ref-refine/launch-1` } },
    agents: [{ id: 'r1', index: 0, label: 'plan-critic r1' }],
  });
  return s;
}

const writeLedgers = (root) => { for (const [rel, text] of Object.entries(PARITY_LEDGERS)) writeAt(root, rel, text); };

/** The rows of the four ledger tables as JSON by `<table>|<run key>|<content key>`, each id shown as its key and each body as its text. */
function ledgerRows(root) {
  return raw(root, (db) => {
    const named = (sql) => new Map(db.prepare(sql).all().map((row) => [row.id, row.name]));
    const names = {
      run_id: named('SELECT run_id AS id, key AS name FROM run'),
      retired_at_launch_id: named("SELECT l.launch_id AS id, r.key || ':' || l.n AS name FROM launch l JOIN run r ON r.run_id = l.run_id"),
      unit_id: named("SELECT u.unit_id AS id, u.key || '@' || l.n AS name FROM unit u JOIN launch l ON l.launch_id = u.launch_id"),
      round_id: named("SELECT o.round_id AS id, u.key || ':' || o.n AS name FROM round o JOIN unit u ON u.unit_id = o.unit_id"),
      block_id: named('SELECT block_id AS id, key AS name FROM block'),
      created_by_call_id: named(`SELECT c.agent_call_id AS id, c.role || ' ' || u.key || '@' || l.n || ' r' || o.n AS name FROM agent_call c
        JOIN unit u ON u.unit_id = c.unit_id JOIN launch l ON l.launch_id = c.launch_id JOIN round o ON o.round_id = c.round_id`),
    };
    const bodies = named('SELECT body_id AS id, text AS name FROM document_body');
    const out = new Map();
    for (const table of LEDGER_TABLES) {
      for (const row of db.prepare(`SELECT * FROM ${table}`).all()) {
        const shown = Object.fromEntries(Object.entries(row).filter(([column]) => ![`${table}_id`, 'created_at', 'import_source_id'].includes(column))
          .map(([column, value]) => [column, value === null ? null : /body_id$/.test(column) ? bodies.get(value) : names[column]?.get(value) ?? value]));
        out.set(`${table}|${shown.run_id}|${row.content_key}`, shown);
      }
    }
    return out;
  });
}

// The link column of each ledger table that the load and the import fill by linkRecords.
const LINK_COLUMNS = { dismissal: 'unit_id', amendment: 'created_by_call_id', decision: 'created_by_call_id', question: 'created_by_call_id' };
const linkColumnOf = (key) => LINK_COLUMNS[key.split('|')[0]] ?? null;
/** The links of the rows of ledgerRows, as sorted `<table>|<run key>|<link>` lines. */
const linksOf = (ledger) => [...ledger].filter(([key, row]) => linkColumnOf(key) !== null && row[linkColumnOf(key)] !== null)
  .map(([key, row]) => `${key.split('|').slice(0, 2).join('|')}|${row[linkColumnOf(key)]}`).sort();

/** The status events of the four ledger tables as `<table>|<content key of its row>|<field>|<value>`, a launch shown as `<run key>:<n>`, sorted. */
function ledgerEvents(root) {
  return raw(root, (db) => {
    const launches = new Map(db.prepare("SELECT l.launch_id AS id, r.key || ':' || l.n AS name FROM launch l JOIN run r ON r.run_id = l.run_id").all().map((row) => [String(row.id), row.name]));
    return LEDGER_TABLES.flatMap((table) => db.prepare(`SELECT t.content_key, e.field, e.new_value FROM status_event e JOIN ${table} t ON t.${table}_id = e.subject_id
      WHERE e.subject_table = ?`).all(table).map((row) => `${table}|${row.content_key}|${row.field}|${launches.get(row.new_value) ?? row.new_value}`)).sort();
  });
}

section('one code path: the import of a root and the load of its state folders into the import of the same root without its ledgers write the same rows');
{
  const imported = parityRoot();
  writeLedgers(imported.root);
  importer.importStore(imported.root, { configDir: imported.config, now: T + 9_000_000 });
  const loaded = parityRoot();
  importer.importStore(loaded.root, { configDir: loaded.config, now: T + 9_000_000 });
  writeLedgers(loaded.root);
  const lines = [];
  for (const key of ['run-dev', 'run-ref-refine', 'run-nl']) {
    const runId = rows(loaded.root, 'SELECT run_id FROM run WHERE key = ?', key)[0]?.run_id;
    lines.push(...loadFolder({ root: loaded.root }, { folder: `${loaded.root}/runs/${key}`, runId, now: T + 9_500_000 }).lines);
  }
  const want = ledgerRows(imported.root);
  const got = ledgerRows(loaded.root);
  const lacking = [...want.entries()].find(([, row]) => row.gist === 'g gist')?.[0];
  eq([...got.keys()].sort().join('\n'), [...want.keys()].sort().join('\n'), 'the load writes a row for each content key the import writes, and no other');
  ok(want.size > 25, `...over a fixture that holds each ledger form (${want.size} rows)`);
  const differ = [...want.keys()].filter((key) => json(want.get(key)) !== json(got.get(key)));
  eq(json(differ), json([lacking]), 'each row holds the same columns, its link included, ids shown as keys and bodies as text, apart from the one difference by design');
  eq(json(linksOf(want)), json(linksOf(got)), '...the import fills the unit of a dismissal and the call of an amendment, a decision and a question as the load does');
  eq(json(linksOf(got)), json([
    'amendment|run-dev|develop blk-a@1 r1', 'amendment|run-dev|develop blk-a@1 r2', 'amendment|run-dev|develop pass-plus-2@1 r1',
    'decision|run-dev|develop blk-a@1 r2', ...Array(9).fill('dismissal|run-dev|blk-a@2'), 'dismissal|run-dev|pass-plus-2@1',
    'question|run-dev|develop blk-a@1 r1', 'question|run-dev|develop blk-a@1 r2', 'question|run-ref-refine|critic main@1 r1',
  ]), '...and the load fills the unit of each develop declined finding and the call of each heading and decision key whose round the store holds');
  eq(`${want.get(lacking)?.retired_at_launch_id}|${got.get(lacking)?.retired_at_launch_id}`, 'null|run-dev:2',
    '...a mark that names a launch a run with launches lacks stands in force in the import and is retired with the newest launch in the load');
  const lackingKey = lacking?.split('|')[2];
  eq(json(ledgerEvents(loaded.root)), json([...ledgerEvents(imported.root), `dismissal|${lackingKey}|retired_at_launch_id|run-dev:2`].sort()),
    '...and the events, by the content key of their row, their field and their value, are the import\'s and that row\'s retirement');
  ok(lines.includes(`${loaded.root}/runs/run-dev/gate/DISMISSED-blk-a.md: line 7: RETIRED launch 7: ${NO_ROW_FORM}, so the row is retired with launch 2`)
    && lines.includes(`${loaded.root}/runs/run-nl/DECISIONS.md: line 2: RETIRED launch 1: ${NO_ROW_FORM}, so the row stays in force, since the run has no launch`), `...and the load names each lacking mark (${lines.join(' | ')})`);
  eq(`${checkText(imported.root)}|${checkText(loaded.root)}`, '|', 'both stores pass check');
  const ledgerSources = rows(imported.root, 'SELECT path, imported_at, importer_version FROM import_source')
    .filter((row) => Object.keys(PARITY_LEDGERS).some((rel) => row.path.replace(/\\/g, '/').endsWith(`/${rel}`)))
    .map((row) => `${row.importer_version}|${row.imported_at - T}`);
  eq(json(ledgerSources), json(Object.keys(PARITY_LEDGERS).map(() => 'import-1|9000000')),
    'the source row of each ledger file of the import holds the import\'s version and time, though the import links its rows by the load\'s statements');
  const reload = (now) => ['run-dev', 'run-ref-refine', 'run-nl'].flatMap((key) => {
    const runId = rows(imported.root, 'SELECT run_id FROM run WHERE key = ?', key)[0]?.run_id;
    return loadFolder({ root: imported.root }, { folder: `${imported.root}/runs/${key}`, runId, now }).lines;
  });
  // Every file but the one of the lacking mark, since the import gives its rows the links the load gives.
  const agreeing = Object.keys(PARITY_LEDGERS).filter((rel) => rel !== 'runs/run-dev/gate/DISMISSED-blk-a.md');
  const ofAgreeing = (root, line) => agreeing.some((rel) => line.startsWith(`${root}/${rel}:`));
  const sourcesOf = (root) => json(rows(root, 'SELECT * FROM import_source ORDER BY import_source_id'));
  const importSources = sourcesOf(imported.root);
  ok(lines.some((line) => ofAgreeing(loaded.root, line)), `...the load gives lines for the unfit lines and lacking marks of the files whose rows agree with the import (${lines.join(' | ')})`);
  const reloaded = reload(T + 9_500_000);
  eq(json(reloaded.map((line) => line.replace(imported.root, loaded.root))), json(lines.filter((line) => !ofAgreeing(loaded.root, line))),
    'a first load of the imported root gives the lines of the load of the same files, apart from a file whose rows already agree with the import, which repeats no line');
  ok(sourcesOf(imported.root) === importSources, '...and writes no source row, since each text equals the text the import read');
  ok(json([...ledgerRows(imported.root)].sort()) === json([...got].sort()), '...retires the row of the lacking mark with the newest launch, so its rows are those of the load');
  eq(json(ledgerEvents(imported.root)), json(ledgerEvents(loaded.root)), '...with that retirement\'s event');
  eq(checkText(imported.root), '', '...and the store passes check');
  const importedRows = allRows(imported.root);
  const again = reload(T + 9_600_000);
  ok(json(again) === '[]' && allRows(imported.root) === importedRows, `the load after gives no line and writes nothing (${again.join(' | ')})`);
}

}

removeTempFolders();
