// The entry pass of a store root: which commands run it and where, the project rule its loads use, its lines on
// stdout for store-admin.mjs fold and on stderr for plan-edit.mjs args and refine, a busy store at it, and a backlog
// session across commands. Each root lies under os.tmpdir(), and each case ends with a store that passes check.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import {
  OTHER as FIXTURE_OTHER, REPO as FIXTURE_REPO, T, fixBlock, head, planText, raw, record, removeTempFolders, rows, statusEdit, storeRoot,
  tempFolder, writeAt, writeRun,
} from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const planEdit = await load('tools/plan-edit.mjs');
const admin = await load('tools/store-admin.mjs');
const mode = await load('tools/store-mode.mjs');
const settings = await load('tools/project-settings.mjs');
const storeDb = await load('tools/store-db.mjs');

const ADMIN_CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
const FOLDS = foldsCase(process.platform);
const NOW = T + 50_000;
// The end of each run a case folds, after every load of this file dates its first events and before NOW.
const END_AT = T + 10_000;
// plan-edit.mjs resolves --repo from the working folder, so each repo key here is a path that is absolute on this platform.
const hostKey = (text) => resolve(text).replace(/\\/g, '/');
const REPO = hostKey(FIXTURE_REPO);
const OTHER = hostKey(FIXTURE_OTHER);
const STORE = mode.loadError ? null : { ...(await mode.storeModules()), now: NOW };
const LEDGER_UNFIT = 'a line that fits no form of a develop ledger line';
const NO_PROJECT = 'the file belongs to no project, so the load leaves it out';
let probes = 0;

eq(typeof STORE?.fold?.entryPass, 'function', 'tools/store-fold.mjs exports entryPass');

const hostRoot = () => storeRoot({ project: [REPO, OTHER] });
const checkLines = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};

/** What run returns for `argv` with the store modules `store` under the host config folder `config`, or `error: <message>`, with its notes, as { out, notes }. */
function commandWith(store, config, argv) {
  const notes = [];
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try {
    return { out: planEdit.run(argv, (line) => notes.push(line), undefined, process.env, store), notes: notes.join('') };
  } catch (err) {
    return { out: `error: ${err.message}`, notes: notes.join('') };
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}
const command = (config, ...argv) => commandWith(STORE, config, argv);

/** The exit code, stdout and stderr of store-admin.mjs for `argv`. */
function adminCli(...argv) {
  const r = spawnSync(process.execPath, [ADMIN_CLI, ...argv], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** A root in store mode whose plans/alpha.md a first load made a store plan of REPO, as { root, config, file }. */
function loadedRoot() {
  const s = hostRoot();
  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1', 'a2']));
  command(s.config, 'load', file, '--repo', REPO);
  return { ...s, file };
}

/**
 * Writes the probe file backlog/nowhere/p.md, whose folder names no project, with a new text, and returns the line a
 * pass that reads that text gives and its import_source count, so a command that runs the pass shows both.
 */
function probe(root) {
  const file = writeAt(root, 'backlog/nowhere/p.md', `${head()}${fixBlock(`p${probes += 1}`)}`);
  return { file, line: `entry ${file}: ${NO_PROJECT}\n` };
}
const sourcesOf = (root, file) => rows(root, 'SELECT count(*) AS n FROM import_source WHERE path = ?', file)[0].n;
const timesIn = (text, part) => text.split(part).length - 1;

/** Whether the command's notes give the probe's line once, and the store holds one more import_source row of its path. */
function passRan(s, run) {
  const p = probe(s.root);
  const before = sourcesOf(s.root, p.file);
  const result = run();
  return { ...result, ran: timesIn(result.notes ?? result.stdout ?? '', p.line.trimEnd()) === 1 && sourcesOf(s.root, p.file) === before + 1, none: sourcesOf(s.root, p.file) === before };
}

/** The project key of the plan row of the file `rel` below the root, or `none` when the store holds no plan row of it. */
const projectOf = (root, rel) => rows(root, 'SELECT j.key FROM plan p JOIN project j USING (project_id) WHERE p.working_path = ?', `${root}/${rel}`)[0]?.key ?? 'none';

/** The lines entryPass gives on the root's store, with `options`, or `error: <message>`. */
function passLines(s, options = {}) {
  const db = admin.openCheckedStore(s.root, storeDb.STORE_SCHEMA);
  try {
    return STORE.fold.entryPass(db, s.root, { now: NOW, ...options });
  } catch (err) {
    return [`error: ${err.message}`];
  } finally {
    db.close();
  }
}

/** A backlog file of the fix block `name` with one open ACTIONABLE entry per `[id, what]`, and its status line `status`. */
const backlogText = (name, entries, status = 'open') => [`## Plan: ${name} - Fix ${name}`, 'mode: fix', 'gate: green', 'status: todo', '',
  ...entries.flatMap(([id, what]) => [`### [${id}] ${id}`, `- file: src/${id}.js:1`, '- decision: ACTIONABLE', `- status: ${status}`, '', `**What:** ${what}`, '**Fix:** f.', '']),
].join('\n');

section('store-admin.mjs fold runs the entry pass once, after the ledger pass, and prints its lines after the ledger lines and before the write-back lines');
{
  const { root, config, file } = loadedRoot();
  writeRun(config, 'wf_a', { record: { ...record({ root }, { runId: 'run-a', end: END_AT, edits: [statusEdit(file, 'a1')] }), args: { root, runId: 'run-a', target: { repo: REPO }, launchDir: `${root}/runs/run-a/launch-1` } } });
  const ledger = writeAt(root, 'runs/run-a/gate/DISMISSED-x.md', '# a heading\n');
  writeFileSync(file, `${readFileSync(file, 'utf8')}An owner's line.\n`);
  writeAt(root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  const p = probe(root);
  const r = adminCli('fold', '--root', root, '--config-dir', config);
  const lines = r.stdout.split('\n');
  const at = (line) => lines.indexOf(line);
  const writeBack = `the plan file ${file} keeps its old status lines, since its text is not the text the store last read or wrote`;
  ok(r.code === 0 && at(`ledger ${ledger}: line 1: ${LEDGER_UNFIT}`) >= 0 && at(p.line.trimEnd()) > at(`ledger ${ledger}: line 1: ${LEDGER_UNFIT}`) && at(writeBack) > at(p.line.trimEnd()),
    `fold exits 0 and prints the entry line after the ledger line and before the write-back line (${r.code}: ${r.stdout}${r.stderr})`);
  eq(timesIn(r.stdout, p.line), 1, '...once');
  eq(projectOf(root, 'backlog/app/b.md'), REPO, '...and loads the backlog file of a project');
  eq(checkLines(root), '', 'the store passes check');
}

section('plan-edit.mjs refine runs the entry pass in its fold step and notes its lines, with or without --reserve, and also when refused after its fold step');
{
  const s = loadedRoot();
  const plain = passRan(s, () => command(s.config, 'refine', s.file));
  ok(plain.ran && !plain.out.startsWith('error: '), `refine notes the line of the pass once (${plain.notes})`);
  const reserved = passRan(s, () => command(s.config, 'refine', s.file, '--reserve', `${s.root}/runs/run-r-refine`));
  ok(reserved.ran && JSON.parse(reserved.out).launchDir === `${s.root}/runs/run-r-refine/launch-1`, `refine --reserve notes it once before it reserves (${reserved.notes})`);
  const unloaded = writeAt(s.root, 'plans/unloaded.md', planText(['u1']));
  const refused = passRan(s, () => command(s.config, 'refine', unloaded));
  ok(refused.ran && refused.out.startsWith('error: '), `refine refused after its fold step has run the pass (${refused.out})`);
  eq(checkLines(s.root), '', 'the store passes check');
}

section('plan-edit.mjs args runs the entry pass once after its file writes, with or without --fold-only or --reserve, and when it finds nothing to build');
{
  const s = loadedRoot();
  const plain = passRan(s, () => command(s.config, 'args', s.file));
  ok(plain.ran && !plain.out.startsWith('error: '), `args notes the line of the pass once (${plain.notes})`);
  const foldOnly = passRan(s, () => command(s.config, 'args', s.file, '--fold-only'));
  ok(foldOnly.ran && foldOnly.out === '', `args --fold-only prints nothing and notes the line of the pass (${foldOnly.out}|${foldOnly.notes})`);
  const reserved = passRan(s, () => command(s.config, 'args', s.file, '--reserve', `${s.root}/runs/run-r`));
  ok(reserved.ran && JSON.parse(reserved.out).launchDir === `${s.root}/runs/run-r/launch-1`, `args --reserve notes it once before it reserves (${reserved.notes})`);
  mkdirSync(`${s.root}/backlog/empty`, { recursive: true });
  const nothing = passRan(s, () => command(s.config, 'args', '--backlog', `${s.root}/backlog/empty`, '--pack', REPO));
  ok(nothing.ran && nothing.out.endsWith('so there is nothing to build'), `args that finds nothing to build runs the pass before it throws (${nothing.out.slice(-40)}|${nothing.notes})`);
  eq(checkLines(s.root), '', 'the store passes check');
}

section('args refused before its file writes and a command whose fold throws run no entry pass, and set, load, write, move and the store-admin.mjs verbs ingest, check, backup, dump, fold --clear and adopt run none');
{
  const s = loadedRoot();
  const beta = writeAt(s.root, 'plans/beta.md', planText(['a1']));
  const shared = passRan(s, () => command(s.config, 'args', s.file, beta, '--repo', REPO, '--reserve', `${s.root}/runs/run-r`));
  ok(shared.out.startsWith('error: the block id a1 is in') && shared.none && !shared.notes.includes('entry '), `args refused for a block id two named plans hold runs no pass (${shared.out})`);
  const gone = writeAt(s.root, 'plans/gone.md', planText(['g1']));
  command(s.config, 'load', gone, '--repo', REPO);
  const wrote = passRan(s, () => { rmSync(gone); return command(s.config, 'write', gone); });
  ok(wrote.none && wrote.out.startsWith('wrote revision 1 of the store plan to '), `write of a missing working file loads no entry file (${wrote.out})`);
  const others = [
    () => command(s.config, 'set', s.file, 'a1', 'status=done'), () => command(s.config, 'load', s.file),
    () => command(s.config, 'move', `${s.root}/backlog/nowhere/p.md`, `p${probes}-one`, writeAt(s.root, 'backlog/nowhere/q.md', `${head()}${fixBlock('q1')}`), 'q1'),
    () => adminCli('ingest', '--root', s.root, '--config-dir', s.config), () => adminCli('check', '--root', s.root),
    () => adminCli('backup', '--root', s.root), () => adminCli('dump', '--root', s.root, join(tempFolder(), 'dump')),
    () => adminCli('fold', '--root', s.root, '--clear', 'wf_none', s.file), () => adminCli('adopt', '--root', s.root),
  ];
  const ranAny = others.map((run, i) => ({ i, result: passRan(s, run) })).filter(({ result }) => !result.none);
  eq(ranAny.map(({ i }) => i).join(), '', 'set, load, move and the store-admin.mjs verbs ingest, check, backup, dump, fold --clear and adopt load no entry file');
  const planEditText = readFileSync(join(REPO_ROOT, 'tools/plan-edit.mjs'), 'utf8');
  ok(['plan-block.mjs', 'plan-pull.mjs', 'plan-entry.mjs', 'plan-save.mjs'].every((name) => !/\b(entryPass|loadEntryFiles|foldRoot)\b/.test(readFileSync(join(REPO_ROOT, 'tools', name), 'utf8')))
    && timesIn(planEditText, 'fold.entryPass(') === 1, 'no agent tool names the pass, and args alone calls entryPass in plan-edit.mjs');

  const dup = writeAt(s.root, 'plans/dup.md', planText(['d1']));
  raw(s.root, (db) => db.prepare("INSERT INTO plan(project_id, name, kind, state, working_path, writer_case, created_at) VALUES (1, 'plans/dup', 'authored', 'draft', ?, 'none', ?)").run(`${s.root}/elsewhere/dup.md`, T));
  writeRun(s.config, 'wf_dup', { record: { ...record({ root: s.root }, { runId: 'run-d', end: END_AT, edits: [statusEdit(dup, 'd1')] }), args: { root: s.root, runId: 'run-d', target: { repo: REPO }, launchDir: `${s.root}/runs/run-d/launch-1` } } });
  const failedFold = passRan(s, () => adminCli('fold', '--root', s.root, '--config-dir', s.config));
  ok(failedFold.code === 1 && failedFold.none, `fold whose fold of a run throws runs no pass (${failedFold.stderr})`);
  const failedRefine = passRan(s, () => command(s.config, 'refine', s.file));
  ok(failedRefine.out.includes('was not folded') && failedRefine.none, `refine whose fold throws runs no pass (${failedRefine.out})`);
  const failedArgs = passRan(s, () => command(s.config, 'args', s.file));
  ok(failedArgs.out.includes('was not folded') && failedArgs.none, `args whose fold throws runs no pass (${failedArgs.out})`);
  raw(s.root, (db) => db.prepare("DELETE FROM plan WHERE name = 'plans/dup'").run());
  eq(checkLines(s.root), '', 'the store passes check');
}

section('the project rule: a backlog folder of each project, a key of projects.json the store lacks, two projects of one folded name, and a folder in another letter case');
{
  const s = hostRoot();
  const third = hostKey('E:/repos/third');
  const thirdName = settings.projectName(third, FOLDS);
  writeFileSync(join(s.root, 'projects.json'), JSON.stringify({ [REPO]: {}, [OTHER]: {}, [third]: {} }));
  raw(s.root, (db) => {
    for (const key of [hostKey('E:/one/twin'), hostKey('E:/two/twin')]) db.prepare("INSERT INTO project(key, name, settings_json, created_at) VALUES (?, 'twin', '{}', ?)").run(key, T);
  });
  for (const rel of ['backlog/app/a.md', 'backlog/other/o.md', `backlog/${thirdName}/t.md`, 'backlog/twin/w.md']) writeAt(s.root, rel, `${head()}${fixBlock('x1')}`);
  const lines = passLines(s);
  eq(`${projectOf(s.root, 'backlog/app/a.md')}|${projectOf(s.root, 'backlog/other/o.md')}`, `${REPO}|${OTHER}`, 'a backlog folder takes the project whose name is the folder name');
  eq(`${projectOf(s.root, `backlog/${thirdName}/t.md`)}|${rows(s.root, 'SELECT name FROM project WHERE key = ?', third)[0]?.name}`, `${third}|${thirdName}`,
    'a key of projects.json the store lacks gets its project row, named as writeProjects names it, and its folder resolves to it');
  eq(JSON.stringify(lines), JSON.stringify([`entry ${s.root}/backlog/twin/w.md: the file belongs to the projects ${[hostKey('E:/one/twin'), hostKey('E:/two/twin')].sort().join(' and ')}, so the load leaves it out`]),
    'a folder two projects are named for gives the line of two projects and no plan row');
  eq(projectOf(s.root, 'backlog/twin/w.md'), 'none', '...so the file gets no plan row');
  eq(checkLines(s.root), '', 'the store passes check');

  const cased = hostRoot();
  writeAt(cased.root, 'backlog/APP/c.md', `${head()}${fixBlock('c1')}`);
  const casedLines = passLines(cased);
  if (FOLDS) eq(`${projectOf(cased.root, 'backlog/APP/c.md')}|${casedLines.length}`, `${REPO}|0`, 'a folder named in another letter case resolves where the platform folds case');
  else eq(JSON.stringify(casedLines), JSON.stringify([`entry ${cased.root}/backlog/APP/c.md: ${NO_PROJECT}`]), 'a folder named in another letter case names no project where the platform keeps case');
  eq(checkLines(cased.root), '', 'the store passes check');

  const empty = hostRoot();
  const before = rows(empty.root, 'SELECT count(*) AS n FROM project')[0].n;
  writeFileSync(join(empty.root, 'projects.json'), JSON.stringify({ [REPO]: {}, [OTHER]: {}, [third]: {} }));
  eq(`${JSON.stringify(passLines(empty))}|${rows(empty.root, 'SELECT count(*) AS n FROM project')[0].n}`, `[]|${before}`, 'a root with no entry file adds no project row');
}

section('the project rule: an audit issue file takes its run\'s project, a file the rules leave with none takes the hint project only when the command names it, and a held plan keeps its project');
{
  const s = hostRoot();
  raw(s.root, (db) => db.prepare("INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (2, 'run-x', 'run-x', ?)").run(T));
  writeAt(s.root, 'runs/RUN-X/issues/i.md', `${head()}${fixBlock('i1')}`);
  writeAt(s.root, 'runs/run-y/issues/j.md', `${head()}${fixBlock('j1')}`);
  const issueLines = passLines(s);
  if (FOLDS) eq(projectOf(s.root, 'runs/RUN-X/issues/i.md'), OTHER, 'an audit issue file takes the project of the run row whose key is its folder name, compared folded');
  else eq(projectOf(s.root, 'runs/RUN-X/issues/i.md'), 'none', 'an audit issue file of a folder in another case names no run where the platform keeps case');
  ok(issueLines.includes(`entry ${s.root}/runs/run-y/issues/j.md: ${NO_PROJECT}`), `an audit issue file whose run the store lacks gets no project (${issueLines.join(' | ')})`);
  const named = command(s.config, 'args', `${s.root}/runs/run-y/issues/j.md`, '--pack', REPO);
  eq(projectOf(s.root, 'runs/run-y/issues/j.md'), REPO, `...and the project of --pack when args names it (${named.out.slice(0, 80)}|${named.notes})`);

  const fixFiles = ['plans/fix-r.md', 'plans/fix-n.md'].map((rel, i) => writeAt(s.root, rel, `${head()}${fixBlock(`f${i}`)}`));
  const refined = command(s.config, 'refine', fixFiles[0], '--repo', OTHER);
  writeAt(s.root, 'plans/fix-a.md', `${head()}${fixBlock('fa')}`);
  const namedArgs = command(s.config, 'args', `${s.root}/plans/./fix-a.md`, '--repo', REPO, '--fold-only');
  const unnamed = passLines(s);
  eq(`${projectOf(s.root, 'plans/fix-r.md')}|${projectOf(s.root, 'plans/fix-a.md')}`, `${OTHER}|${REPO}`,
    'a plan file with a fix block takes the project of --repo of the refine and the args that name it, the args in another spelling');
  ok(!namedArgs.notes.includes('fix-a.md'), `...and the args that names it gives no line of it, so no pass of it ran before the one with its hint (${namedArgs.notes})`);
  ok(projectOf(s.root, 'plans/fix-n.md') === 'none' && refined.notes.includes(`entry ${fixFiles[1]}: ${NO_PROJECT}\n`) && !unnamed.some((line) => line.includes('fix-n.md')),
    `...and one no command names gets no project, its line given once (${refined.notes}| ${unnamed.join(' | ')})`);
  const elsewhere = writeAt(s.root, 'plans/fix-x.md', `${head()}${fixBlock('fx')}`);
  const unresolved = command(s.config, 'args', elsewhere, '--repo', hostKey('E:/elsewhere/repo'), '--fold-only');
  ok(projectOf(s.root, 'plans/fix-x.md') === 'none' && unresolved.notes.includes(`entry ${elsewhere}: ${NO_PROJECT}\n`) && unresolved.out === '',
    `a --repo no rule resolves gives no hint project, so the named file gets its line of no project and args passes (${unresolved.out}|${unresolved.notes})`);
  const blank = writeAt(s.root, 'plans/fix-b.md', `${head()}${fixBlock('fb')}`);
  eq(JSON.stringify(passLines(s, { named: [''], hint: { key: REPO, projects: {} } })), JSON.stringify([`entry ${blank}: ${NO_PROJECT}`]),
    'a blank named path, which canonicalPath refuses, names no file and stops no pass');
  writeAt(s.root, 'plans/fix-r.md', `${head()}${fixBlock('f0')}${fixBlock('f9')}`);
  command(s.config, 'args', fixFiles[0], '--repo', REPO, '--fold-only');
  eq(`${projectOf(s.root, 'plans/fix-r.md')}|${rows(s.root, "SELECT count(*) AS n FROM entry WHERE key = 'f9-one'")[0].n}`, `${OTHER}|1`, 'a file whose plan row the store holds keeps its plan\'s project, whatever --repo says');
  eq(JSON.stringify(passLines(s, { named: [`${s.root}/plans/fix-n.md`], hint: null })), '[]', 'a named file with no hint project stays with none, its line given once');
  eq(checkLines(s.root), '', 'the store passes check');
}

section('a busy store at the entry pass: fold prints the lines before it and exits 3, and args notes them and fails with the busy error');
{
  const s = hostRoot();
  const config = tempFolder();
  mkdirSync(`${s.root}/backlog/app`, { recursive: true });
  writeFileSync(`${s.root}/backlog/app/a.md`, Buffer.from([0xff, 0xfe, 0x00]));
  writeAt(s.root, 'backlog/app/b.md', `${head()}${fixBlock('b1')}`);
  const notText = `entry ${s.root}/backlog/app/a.md: the file is no UTF-8 text, so the load left it out`;
  // A host config folder with no run keeps ingest from writing and leaves no run to fold, so the held write lock first stops the pass.
  const lock = new DatabaseSync(join(s.root, 'aipg-store.db'));
  let r = null;
  lock.exec('BEGIN IMMEDIATE');
  try {
    r = adminCli('fold', '--root', s.root, '--config-dir', config);
  } finally { lock.exec('ROLLBACK'); lock.close(); }
  ok(r.code === 3 && r.stdout === `${notText}\n` && r.stderr.includes('busy'), `fold exits 3 with the line before the busy load (${r.code}: ${r.stdout}${r.stderr})`);
  eq(projectOf(s.root, 'backlog/app/b.md'), 'none', '...and loads nothing');

  raw(s.root, (db) => {
    const runId = db.prepare("INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (1, 'run-l', 'run-l', ?) RETURNING run_id").get(T).run_id;
    db.prepare("INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, 1, 'develop-cycle', 'unreserved', ?)").run(runId, T);
  });
  const ledgerLine = () => ({ lines: ['a line of a ledger load'] });
  let thrown = null;
  const held = new DatabaseSync(join(s.root, 'aipg-store.db'));
  held.exec('BEGIN IMMEDIATE');
  try {
    STORE.fold.foldRoot(s.root, { configDir: config, now: NOW, loadFolder: ledgerLine, entries: { named: [], hint: null } });
  } catch (err) { thrown = err; } finally { held.exec('ROLLBACK'); held.close(); }
  eq(`${thrown?.code}|${JSON.stringify(thrown?.lines)}`, `STORE_BUSY|${JSON.stringify(['ledger a line of a ledger load', notText])}`,
    'a busy entry pass throws with the ledger pass\'s lines, then its own lines before the busy load');

  const file = writeAt(s.root, 'plans/alpha.md', planText(['a1']));
  const busyPass = (db, root, options) => {
    const holder = new DatabaseSync(join(root, 'aipg-store.db'));
    db.exec('PRAGMA busy_timeout = 0');
    holder.exec('BEGIN IMMEDIATE');
    try { return STORE.fold.entryPass(db, root, options); } finally { holder.exec('ROLLBACK'); holder.close(); }
  };
  const busyStore = { ...STORE, fold: { ...STORE.fold, entryPass: busyPass } };
  const { out, notes } = commandWith(busyStore, config, ['args', file, '--repo', REPO]);
  ok(out.startsWith('error: ') && out.includes('busy') && notes === `${notText}\n`, `args fails with the busy error after it notes the line before it (${out}|${notes})`);
  eq(checkLines(s.root), '', 'the store passes check');
}

section('a backlog session across commands: a run\'s status edit loads in the same args, a hand edit and an entry a run wrote load on the next args');
{
  const s = hostRoot();
  const dir = `${s.root}/backlog/app`;
  const file = writeAt(s.root, 'backlog/app/b.md', backlogText('b', [['b-1', 'w1.'], ['b-2', 'w2.']]));
  const statusOf = (key) => rows(s.root, 'SELECT status FROM entry WHERE key = ?', key)[0]?.status ?? 'none';
  const revisionsOf = (key) => rows(s.root, 'SELECT count(*) AS n FROM entry_revision r JOIN entry e USING (entry_id) WHERE e.key = ?', key)[0].n;
  command(s.config, 'args', '--backlog', dir, '--fold-only');
  eq(`${statusOf('b-1')}|${statusOf('b-2')}`, 'open|open', 'args loads the backlog file');

  writeRun(s.config, 'wf_s', { record: { ...record({ root: s.root }, { runId: 'run-s', end: END_AT, edits: [statusEdit(file, 'b-1', 'fixed')] }), args: { root: s.root, runId: 'run-s', target: { repo: REPO }, launchDir: `${s.root}/runs/run-s/launch-1` } } });
  const folded = command(s.config, 'args', '--backlog', dir, '--fold-only');
  const events = rows(s.root, "SELECT e.old_value, e.new_value FROM status_event e JOIN entry n ON n.entry_id = e.subject_id WHERE e.subject_table = 'entry' AND e.field = 'status' AND n.key = 'b-1' ORDER BY e.status_event_id");
  ok(readFileSync(file, 'utf8').includes('- status: fixed') && statusOf('b-1') === 'fixed' && events.at(-1)?.old_value === 'open' && events.at(-1)?.new_value === 'fixed',
    `the file fold of the same args writes the status into the file, and its pass loads it with its event (${folded.notes})`);

  writeFileSync(file, readFileSync(file, 'utf8').replace('**What:** w2.', '**What:** w2, edited by hand.'));
  command(s.config, 'args', '--backlog', dir, '--fold-only');
  eq(revisionsOf('b-2'), 2, 'a hand edit loads on the next args');
  writeFileSync(file, `${readFileSync(file, 'utf8')}### [b-3] b-3\n- file: src/b-3.js:1\n- decision: ACTIONABLE\n- status: open\n\n**What:** w3.\n**Fix:** f.\n`);
  command(s.config, 'args', '--backlog', dir, '--fold-only');
  eq(statusOf('b-3'), 'open', 'an entry a run wrote loads on the args after the run');
  eq(checkLines(s.root), '', 'the store passes check');
}

section('the usages name the entry pass and its lines, and keep the phrases their tests pin');
{
  const adminUsage = adminCli('--help').stdout.replace(/\s+/g, ' ');
  ok(adminUsage.includes('then run the ledger pass, which') && adminUsage.includes('then the entry pass, which loads every backlog file, audit issue file and plan file under <root>/plans/ with a fix block')
    && adminUsage.includes('then the entry pass\'s lines, each "entry " and a line of the pass'), 'the fold usage of store-admin.mjs names the entry pass and its lines');
  const editUsage = (() => { try { planEdit.run(['bogus']); return ''; } catch (err) { return err.message.replace(/\s+/g, ' '); } })();
  ok(editUsage.includes('That fold step also loads the ledger files of each develop and refine run with a launch the import did not write, with its lines on stderr.')
    && editUsage.includes('After its file writes, and before --fold-only returns and --reserve reserves, args loads every entry file of the root')
    && editUsage.includes('and refine loads them in its fold step'), 'the usage of plan-edit.mjs names the entry pass of args and of refine');
  const guide = readFileSync(join(REPO_ROOT, 'CLAUDE.md'), 'utf8').replace(/\s+/g, ' ');
  ok(guide.includes('A plan file that holds a fix block and every backlog file stay file plans in store mode.')
    && guide.includes('loads every entry file into the store, `plan-edit.mjs args` after its own file writes'), 'the root guide keeps the file-plans sentence and names the entry pass');
}

removeTempFolders();
