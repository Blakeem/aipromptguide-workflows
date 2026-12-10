// tools/store-admin.mjs preview: its arguments, each row of its table of root states, the removal of an earlier
// preview, the outputs and summary on a root with every kind of gap, the proposed map by each rule and --rest, each
// form of the next line with its command run as printed, the problem lines of check, each failure after it made the
// store, and a busy store. Every root and host config folder lies under os.tmpdir(), and every trash call goes to the
// Linux backend with an XDG_DATA_HOME in such a folder, so a test sees a move to the trash that preview must not make.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { OTHER, REPO, fixBlock, planText, record, removeTempFolders, tempFolder, writeAt, writeRun } from './store-fixtures.mjs';

const CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
// Imported at run time, so a tree without a tool fails the assertions of this file and not its load.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const admin = await load('tools/store-admin.mjs');
const storeDb = await load('tools/store-db.mjs');
const mode = await load('tools/store-mode.mjs');
const importer = await load('tools/store-import.mjs');
const settings = await load('tools/project-settings.mjs');

const STORE = 'aipg-store.db';
const PREVIEW = 'aipg-store.preview.db';
const REPORT = 'aipg-store.report.txt';
const PROPOSED = 'import-map.proposed.json';
const FOLDS = admin.FOLDS_CASE === true;
const xdgHome = join(tempFolder(), 'xdg');
mkdirSync(xdgHome);
const TRASH_ENV = { AIPG_TRASH_BACKEND: 'xdg', XDG_DATA_HOME: xdgHome };
Object.assign(process.env, TRASH_ENV);
const trashedNames = () => (existsSync(join(xdgHome, 'Trash', 'files')) ? readdirSync(join(xdgHome, 'Trash', 'files')) : []);

const slashed = (text) => text.replace(/\\/g, '/');
const filesOf = (root) => readdirSync(root).sort().join(',');
// The store, the preview store, the report file and each side file.
const storeFilesOf = (root) => readdirSync(root).filter((name) => name.startsWith('aipg-store.')).sort();
const linesOf = (text) => text.split('\n').filter((line) => line !== '');
const json = (value) => JSON.stringify(value);

function cli(args, env = {}) {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...TRASH_ENV, ...env } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

// The CLI's main with a schema of the test in the place of the repo's own.
const RUNNER = join(tempFolder(), 'run-with-schema.mjs');
writeFileSync(RUNNER, `import { readFileSync } from 'node:fs';
const admin = await import(process.argv[2]);
process.exitCode = admin.main(process.argv.slice(4), { schema: JSON.parse(readFileSync(process.argv[3], 'utf8')) });
`);

/** A schema file whose source is the repo's schema with `extra` after it, for the runner. */
function schemaWith(extra) {
  const source = join(tempFolder(), 'schema.sql');
  const file = join(tempFolder(), 'schema.json');
  writeFileSync(source, `${readFileSync(join(REPO_ROOT, 'tools/store-schema.sql'), 'utf8')}\n${extra}\n`);
  writeFileSync(file, JSON.stringify({ path: source, version: storeDb.STORE_SCHEMA?.version, migrations: [] }));
  return file;
}

function cliWith(schemaFile, args) {
  const run = spawnSync(process.execPath, [RUNNER, pathToFileURL(CLI).href, schemaFile, ...args], { encoding: 'utf8', env: { ...process.env, ...TRASH_ENV } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** A root on its real path with a projects.json and an empty host config folder, as { root, config }. */
function bareRoot() {
  const root = slashed(realpathSync.native(tempFolder()));
  const config = join(tempFolder(), 'config');
  mkdirSync(config);
  writeFileSync(join(root, 'projects.json'), JSON.stringify({ [REPO]: {} }));
  return { root, config };
}

/** A root whose one plan file a runtime record names, so the import holds a project, a plan, a run and a launch. */
function namedRoot() {
  const s = bareRoot();
  const named = record(s, { runId: 'run-p' });
  writeAt(s.root, 'plans/run-p/plan.md', planText(['p1']));
  writeRun(s.config, 'wf_p', { record: { ...named, args: { ...named.args, planPath: `${s.root}/plans/run-p/plan.md` } } });
  return s;
}

/**
 * namedRoot with a plan file no record names, a plan file the records of two projects name, a state folder and a notes
 * folder no record names, a backlog file whose folder names no key of projects.json and an audit issue file of a run
 * no record names.
 */
function gapRoot() {
  const s = namedRoot();
  const namingTwo = (runId, repo) => {
    const named = record(s, { runId });
    return { ...named, args: { ...named.args, planPath: `${s.root}/plans/two/plan.md`, target: { repo } } };
  };
  writeFileSync(join(s.root, 'projects.json'), JSON.stringify({ [REPO]: {}, [OTHER]: {} }));
  writeAt(s.root, 'plans/two/plan.md', planText(['t1']));
  writeRun(s.config, 'wf_t_app', { record: namingTwo('run-t', REPO) });
  writeRun(s.config, 'wf_t_other', { record: namingTwo('run-t2', OTHER) });
  writeAt(s.root, 'plans/loose.md', planText(['l1']));
  writeAt(s.root, 'runs/run-x/DECISIONS.md', 'A decision.\n');
  writeAt(s.root, 'runs/run-x-notes/develop-a-r1.md', 'A note.\n');
  writeAt(s.root, 'backlog/stray/x.md', fixBlock('bx'));
  writeAt(s.root, 'runs/run-y/issues/i.md', fixBlock('iy'));
  return s;
}

const preview = (s) => cli(['preview', '--root', s.root, '--config-dir', s.config]);

function rowLines(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return ['project', 'plan', 'entry', 'run', 'launch', 'document'].map((table) => `rows: ${table}: ${db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n}`);
  } finally {
    db.close();
  }
}

/** The error previewStore throws in-process, or null. */
function previewFailure(s, options) {
  try {
    admin.previewStore(s.root, { configDir: s.config, ...options });
    return null;
  } catch (err) {
    return err;
  }
}

/** Asserts that a failed preview left no store, no side file of it, no report file, no preview store and no proposed map. */
function leftNothing(root, label) {
  eq(storeFilesOf(root).join(','), '', `${label} leaves no store, no side file of it, no report file and no preview store`);
  ok(!existsSync(join(root, PROPOSED)), `${label} leaves no proposed map`);
}

/** Places an earlier proposed map in the root of `s`, which a failed preview must remove, and returns `s`. */
function withProposal(s) {
  writeFileSync(join(s.root, PROPOSED), '{}\n');
  return s;
}

const writerBlock = (id, runId) => `## Plan: ${id} - backlog from block blk-${id} of run ${runId}\nmode: fix\ngate: green\n\n### [${id}-one] One\n- decision: ACTIONABLE\n\n**What:** w\n\n`;

/**
 * gapRoot with backlog files of both projects whose block titles name writer runs, the state and notes folders of each
 * runId rule of the writer rule, a runId both projects name, one no writer names and one a writer names in another case,
 * a run of the store whose record names another plan file of its plan folder and that the other project's writers name,
 * and plan files of each case of the plan folder rule.
 */
function writerRoot() {
  const s = gapRoot();
  const named = record(s, { runId: 'run-q' });
  writeAt(s.root, `backlog/${settings.projectName(REPO, FOLDS)}/w.md`, ['ra', 'rb', 'rc'].map((id, i) => writerBlock(id, ['run-x', 'run-both', 'RUN-C'][i])).join(''));
  writeAt(s.root, `backlog/${settings.projectName(OTHER, FOLDS)}/w.md`, ['oa', 'ob'].map((id, i) => writerBlock(id, ['run-both', 'run-q'][i])).join(''));
  for (const folder of ['run-x-refine', 'run-both', 'run-none', 'run-c']) writeAt(s.root, `runs/${folder}/DECISIONS.md`, 'A decision.\n');
  for (const folder of ['run-x-notes-2', 'run-x-notes-dev', 'run-x-notes-refine', 'run-x-notes-old']) writeAt(s.root, `runs/${folder}/develop-a-r1.md`, 'A note.\n');
  writeAt(s.root, 'plans/run-q/a.md', planText(['qa']));
  writeAt(s.root, 'plans/run-q/b.md', planText(['qb']));
  writeRun(s.config, 'wf_q', { record: { ...named, args: { ...named.args, planPath: `${s.root}/plans/run-q/a.md` } } });
  writeAt(s.root, 'plans/run-x/plan.md', planText(['xa']));
  writeAt(s.root, 'plans/run-x/sub/deep.md', planText(['xd']));
  writeAt(s.root, 'plans/nobody/plan.md', planText(['na']));
  return s;
}

// The texts the writer rule and the plan folder rule give writerRoot, and the folders and files they leave.
const WRITER_TEXTS = [...(FOLDS ? ['run-c'] : []), 'run-x', 'run-x-notes', 'run-x-notes-2', 'run-x-notes-dev', 'run-x-notes-refine', 'run-x-refine'];
const PLAN_TEXTS = ['plans/run-q/b', 'plans/run-x/plan', 'plans/run-x/sub/deep'];
const LEFT_TEXTS = { runs: ['run-both', ...(FOLDS ? [] : ['run-c']), 'run-none', 'run-x-notes-old', 'run-y'], plans: ['plans/loose', 'plans/nobody/plan'] };
const proposalOf = (s) => JSON.parse(readFileSync(join(s.root, PROPOSED), 'utf8'));
const proposalSummary = (lines) => lines.filter((line) => line.startsWith('proposal') || line.startsWith('proposed map'));

const noRerunStep = (text) => !text.includes('init') && !text.includes('import again');

const RELEASE_LINE = 'Until the release, move only a root that can be lost, since a change of the schema file stops a root in store mode on dev.';
/** The command of a next: line for `verb` on the root of `s`, with the host config folder unless `config` is false. */
const printed = (s, verb, flags = '', config = true) => `node "${resolve(CLI)}" ${verb} --root "${resolve(s.root)}"${config ? ` --config-dir "${resolve(s.config)}"` : ''}${flags}`;

/** Runs a command that a next: line prints, `node "<tool>" <verb> ...`, with this Node, its words split at spaces outside quotes. */
function runPrinted(command) {
  const [node, ...args] = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2]);
  const run = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...TRASH_ENV } });
  return { node, code: run.status, stdout: run.stdout, stderr: run.stderr };
}

if ([admin, storeDb, mode, importer, settings].some((module) => module.loadError)) {
  ok(false, `the store tools load (${[admin, storeDb, mode, importer, settings].find((module) => module.loadError).loadError.message})`);
} else {

section('preview takes no positional and no --map, and --config-dir needs a folder');
{
  for (const [args, pattern] of [
    [['preview', 'extra', '--root', 'x'], /preview takes 0 arguments besides --root, and got 1/],
    [['preview', '--root', 'x', '--map', 'm.json'], /unknown argument --map for preview/],
    [['preview', '--root', 'x', '--daily'], /unknown argument --daily for preview/],
    [['preview', '--root', 'x', '--config-dir'], /--config-dir needs a folder/],
  ]) {
    const run = cli(args);
    eq(run.code, 1, `"${args.join(' ')}" exits 1`);
    ok(pattern.test(run.stderr) && run.stderr.includes('usage: node tools/store-admin.mjs'), `...with its cause and the usage text (${run.stderr.split('\n')[0]})`);
  }
  ok(cli(['--help']).stdout.includes('preview --root <root> [--config-dir <dir>]'), '--help names the verb preview');
}

section('preview refuses a root by the table of its marker, its store and the store\'s key, and changes nothing there');
{
  const refusal = (s, label, pattern) => {
    const before = filesOf(s.root);
    const run = preview(s);
    const after = readdirSync(s.root).sort();
    eq(run.code, 1, `preview of a root that holds ${label} exits 1`);
    ok(pattern.test(run.stderr) && linesOf(run.stderr).length === 1, `...with one line that names the cause of ${label} (${run.stderr.trim()})`);
    // A read-only read of the store's key may leave its -wal and -shm.
    eq(after.filter((name) => ![`${STORE}-wal`, `${STORE}-shm`].includes(name) || before.includes(name)).join(','), before, '...and leaves the root as it was, apart from the side files of a read of the store');
    return { run, after };
  };
  const namesHeld = (s, { run, after }, label) => {
    const held = after.filter((name) => name.startsWith(STORE));
    ok(held.length > 0 && held.every((name) => run.stderr.includes(join(s.root, name))), `...and names ${label} and each side file the root holds (${held.join(', ')})`);
    ok(/Move th(at file|ose files) to the trash/.test(run.stderr), `...to move ${label} to the trash`);
  };

  const alone = bareRoot();
  admin.initStore(alone.root);
  namesHeld(alone, refusal(alone, 'a store with no key and no marker', /holds .*aipg-store\.db.* preview makes a store of its own there/), 'the store');

  const wal = bareRoot();
  writeFileSync(join(wal.root, `${STORE}-wal`), 'x');
  namesHeld(wal, refusal(wal, 'a lone -wal of the store', /holds .*aipg-store\.db-wal/), 'the -wal');

  const notStore = bareRoot();
  writeFileSync(join(notStore.root, STORE), 'no SQLite database');
  namesHeld(notStore, refusal(notStore, 'a file at the store\'s name that is no SQLite database', /holds .*aipg-store\.db/), 'that file');

  const keyed = bareRoot();
  admin.initStore(keyed.root);
  const db = new DatabaseSync(join(keyed.root, STORE));
  db.prepare("INSERT INTO store_meta(key, value) VALUES ('plans_on_store', '1')").run();
  db.close();
  refusal(keyed, 'a store with the key and no marker', /an adopt stopped before its marker.*Run store-admin\.mjs adopt, which writes the marker/);

  const storeMode = bareRoot();
  admin.initStore(storeMode.root);
  mode.writeMarker(storeMode.root);
  refusal(storeMode, 'the marker and the store', /holds the marker aipg-store\.mode and the store .*so it is in store mode/);

  const lost = bareRoot();
  mode.writeMarker(lost.root);
  refusal(lost, 'the marker and no store', /holds the marker aipg-store\.mode and no store .*store-backups/);

  const missing = join(bareRoot().root, 'absent');
  const run = cli(['preview', '--root', missing, '--config-dir', bareRoot().config]);
  eq(run.code, 1, 'preview of a root folder that does not exist exits 1');
  ok(/does not exist or is no folder/.test(run.stderr) && linesOf(run.stderr).length === 1, `...with the STORE_MISSING message of createStore (${run.stderr.trim()})`);
  ok(!existsSync(missing), '...and writes nothing');

  const folderMarker = namedRoot();
  mkdirSync(join(folderMarker.root, 'aipg-store.mode'));
  eq(preview(folderMarker).code, 0, 'a folder at the marker\'s name is no marker, so preview runs');
}

section('preview removes an earlier preview store with its side files, and a lone side file of one');
{
  const s = namedRoot();
  eq(preview(s).code, 0, 'a first preview exits 0');
  writeFileSync(join(s.root, `${PREVIEW}-wal`), 'stale');
  eq(preview(s).code, 0, 'a second preview over an earlier preview store and its -wal exits 0');
  eq(storeFilesOf(s.root).join(','), `${PREVIEW},${REPORT}`, '...and the -wal is gone');

  const lone = namedRoot();
  writeFileSync(join(lone.root, `${PREVIEW}-shm`), 'stale');
  eq(preview(lone).code, 0, 'a preview over a lone -shm of a preview store exits 0');
  eq(storeFilesOf(lone.root).join(','), `${PREVIEW},${REPORT}`, '...and the -shm is gone');

  // Windows refuses the removal of a file a connection holds open, and Linux and macOS remove it.
  if (process.platform === 'win32') {
    const held = new DatabaseSync(join(s.root, PREVIEW), { readOnly: true });
    let run = null;
    try { run = preview(s); } finally { held.close(); }
    eq(run.code, 1, 'a preview store that a connection holds open refuses the verb');
    ok(run.stderr.includes(join(s.root, PREVIEW)) && /cannot remove the earlier preview file/.test(run.stderr), `...with its name and cause (${run.stderr.trim()})`);
    ok(!existsSync(join(s.root, STORE)), '...and makes no store');
  }
}

section('preview writes the report and the preview store, removes the store and prints the summary with every kind of gap');
{
  const s = gapRoot();
  const run = preview(s);
  const lines = linesOf(run.stdout);
  eq(run.code, 0, `preview of a root with gaps exits 0 (${run.stderr.trim()})`);
  eq(filesOf(s.root), `${PREVIEW},${REPORT},backlog,plans,projects.json,runs`, '...and the root holds the preview store and the report file and no store or side file of it');
  eq(lines.slice(0, 6).join(' | '), rowLines(join(s.root, PREVIEW)).join(' | '), '...and the rows: lines equal the row counts of the preview store');
  eq(lines.slice(6).join('\n'), [
    'left out: no project: 3',
    'left out: records of two or more projects: 1',
    'left out: state folder with no run and no project: 2',
    'left out: notes folder with no run and no project: 1',
    'left out: file of a launch plan path that is no launch input and no plan the store holds: 1',
    'gap that stays: state folders with no run and no project: 2',
    'gap that stays: notes folders with no run and no project: 1',
    'A state folder or notes folder that the store lacks at the switch to store mode stays outside the store for good, with its documents and ledger rows.',
    'gap that closes later: plan files under plans/: 2',
    'A plan file under plans/ loads at the first plan-edit.mjs args or refine that names it with --repo, and one that holds no fix block also loads with plan-edit.mjs load <file> --repo <repo>.',
    'gap that closes later: backlog files: 1',
    'A backlog file loads at the first fold after projects.json holds a key whose backlog folder name is its folder.',
    'gap that closes later: audit issue files: 1',
    'An audit issue file loads at the first fold after the store holds a run whose key is its run folder name.',
    'proposal: runs texts by the writer rule: 0',
    'proposal: plans texts by the plan folder rule: 0',
    'proposal: texts by --rest: 0',
    'proposal: folders whose runId two or more projects name: 0',
    'proposal: folders and files left with no text: 4',
    'proposed map: none, since the proposal adds no text',
    `next: ${printed(s, 'move', ' --with-gaps')}, or ${printed(s, 'preview', ' --rest <project key>')}`,
    RELEASE_LINE,
  ].join('\n'), '...and the counts above 0, each gap line, each with what follows, the proposal lines, and with a gap that stays and no proposed map the next step move --with-gaps or preview --rest and the line on the release');
  const preview2 = new DatabaseSync(join(s.root, PREVIEW), { readOnly: true });
  eq(preview2.prepare('PRAGMA journal_mode').get().journal_mode, 'delete', '...and the preview store is a VACUUM INTO copy, which keeps no WAL');
  preview2.close();
  const report = readFileSync(join(s.root, REPORT), 'utf8');

  const again = preview(s);
  eq(`${again.code}|${again.stdout}`, `0|${run.stdout}`, 'a second preview gives the same summary');

  const [withGaps, withRest] = lines.find((line) => line.startsWith('next: ')).slice('next: '.length).split(', or ');
  const gapsRun = runPrinted(withGaps);
  ok(gapsRun.node === 'node' && gapsRun.code === 1 && /a run may be writing them: runs\/run-x, runs\/run-y \(2 in all\)/.test(gapsRun.stderr),
    `...and its move --with-gaps, run as printed, passes the gap check and stops at the run guard on the young gap folders (${gapsRun.stderr.trim()})`);
  const restRun = runPrinted(withRest.replace('<project key>', REPO));
  eq(restRun.code, 0, `...and its preview --rest, run as printed with a key, exits 0 (${restRun.stderr.trim()})`);

  // The report file holds the lines an import of the same root gives.
  eq(cli(['init', '--root', s.root]).code, 0, 'init of the previewed root exits 0');
  const imported = cli(['import', '--root', s.root, '--config-dir', s.config]);
  eq(imported.code, 0, `...and its import exits 0 (${imported.stderr.trim()})`);
  ok(report.endsWith('\n') && report === imported.stdout, '...and the report file holds each line of that import\'s report, each with a line feed');

  const plain = namedRoot();
  const quiet = preview(plain);
  eq(quiet.code, 0, 'preview of a root with no gap exits 0');
  ok(linesOf(quiet.stdout).length === 14 && !/gap/.test(quiet.stdout), `...and prints the rows: lines, the proposal lines, the next line, the line on the release and no gap line (${linesOf(quiet.stdout).join(' | ')})`);
  eq(linesOf(quiet.stdout).slice(6).join(' | '), [
    'proposal: runs texts by the writer rule: 0', 'proposal: plans texts by the plan folder rule: 0', 'proposal: texts by --rest: 0',
    'proposal: folders whose runId two or more projects name: 0', 'proposal: folders and files left with no text: 0',
    'proposed map: none, since the proposal adds no text', `next: ${printed(plain, 'move')}`, RELEASE_LINE,
  ].join(' | '), '...each proposal line with its count of 0, then with no gap that stays the command of move and the line on the release');
  const moved = runPrinted(linesOf(quiet.stdout).at(-2).slice('next: '.length));
  eq(moved.code, 0, `...and that command, run as printed, moves the root (${moved.stderr.trim()})`);
  ok(mode.readMarker(plain.root) !== null, '...and writes the marker');

  const unnamed = namedRoot();
  const hostRun = cli(['preview', '--root', unnamed.root], { CLAUDE_CONFIG_DIR: unnamed.config });
  eq(linesOf(hostRun.stdout).at(-2), `next: ${printed(unnamed, 'move', '', false)}`, 'a preview with no --config-dir prints a command of move with none');
}

section('preview proposes a runs text by the writer rule and a plans text by the plan folder rule, and leaves the rest');
{
  const s = writerRoot();
  const run = preview(s);
  const lines = linesOf(run.stdout);
  eq(run.code, 0, `preview of a root with writer runs exits 0 (${run.stderr.trim()})`);
  eq(proposalSummary(lines).join(' | '), [
    `proposal: runs texts by the writer rule: ${WRITER_TEXTS.length}`,
    `proposal: plans texts by the plan folder rule: ${PLAN_TEXTS.length}`,
    'proposal: texts by --rest: 0',
    'proposal: folders whose runId two or more projects name: 1',
    `proposal: folders and files left with no text: ${LEFT_TEXTS.runs.length + LEFT_TEXTS.plans.length}`,
    `proposed map: ${join(s.root, PROPOSED)}`,
  ].join(' | '), '...and prints each proposal line with its count above 0, after the gap lines');
  ok(lines.findIndex((line) => line.startsWith('proposal')) > lines.findLastIndex((line) => line.startsWith('gap')), '...after the gap lines');
  const expected = { runs: Object.fromEntries(WRITER_TEXTS.map((text) => [text, REPO])), plans: Object.fromEntries(PLAN_TEXTS.map((text) => [text, REPO])) };
  eq(readFileSync(join(s.root, PROPOSED), 'utf8'), `${JSON.stringify(expected, null, 2)}\n`,
    '...and writes the proposed map with each text in text order, a writer runId in another case only where the platform folds case, two spaces of indent and a final line feed');
  eq(json(admin.readImportMap?.(join(s.root, PROPOSED))), json({ runs: Object.entries(expected.runs), repos: [], plans: Object.entries(expected.plans) }), '...which readImportMap reads');

  // The proposal copied over the map ties each folder and file of its texts, so a second preview proposes nothing.
  const next = `next: copy ${join(s.root, PROPOSED)} over ${join(resolve(s.root), 'import-map.json')}, then run ${printed(s, 'preview')}`;
  eq(lines.slice(-2).join(' | '), `${next} | ${RELEASE_LINE}`, '...and with a gap that stays and a proposed map, the next step copies it over the map and runs preview again');
  writeFileSync(join(s.root, 'import-map.json'), readFileSync(join(s.root, PROPOSED)));
  const again = runPrinted(next.slice(next.indexOf('node "')));
  const againLines = linesOf(again.stdout);
  eq(again.code, 0, `a preview after the proposal was copied over the map exits 0 (${again.stderr.trim()})`);
  eq(againLines.filter((line) => /^left out: (state|notes) folder/.test(line)).join(' | '),
    `left out: state folder with no run and no project: ${LEFT_TEXTS.runs.filter((name) => !name.includes('-notes')).length} | left out: notes folder with no run and no project: 1`,
    '...and leaves out only the folders the proposal left');
  const db = new DatabaseSync(join(s.root, PREVIEW), { readOnly: true });
  const runKeys = db.prepare('SELECT key FROM run').all().map((row) => row.key);
  const planNames = db.prepare('SELECT name FROM plan').all().map((row) => row.name);
  db.close();
  ok(WRITER_TEXTS.filter((text) => !text.includes('-notes')).every((text) => runKeys.includes(text)), `...and holds a run of each state folder of a runs text (${runKeys.join(', ')})`);
  ok(PLAN_TEXTS.every((text) => planNames.includes(text)), `...and a plan of each plans text (${planNames.join(', ')})`);
  eq(proposalSummary(againLines).join(' | '), [
    'proposal: runs texts by the writer rule: 0', 'proposal: plans texts by the plan folder rule: 0', 'proposal: texts by --rest: 0',
    'proposal: folders whose runId two or more projects name: 1', `proposal: folders and files left with no text: ${LEFT_TEXTS.runs.length + LEFT_TEXTS.plans.length}`,
    'proposed map: none, since the proposal adds no text',
  ].join(' | '), '...and gives no text for them again');
  ok(!existsSync(join(s.root, PROPOSED)), '...and removes the earlier proposed map');
}

section('with a proposed map and no gap that stays, the next step copies the proposed map over the map before a move');
{
  const s = namedRoot();
  writeAt(s.root, 'plans/run-p/other.md', planText(['p2']));
  const run = preview(s);
  const lines = linesOf(run.stdout);
  eq(run.code, 0, `preview of a root whose plan folder rule ties a plan file of no project exits 0 (${run.stderr.trim()})`);
  ok(!lines.some((line) => line.startsWith('gap that stays')) && existsSync(join(s.root, PROPOSED)), '...with no gap that stays and a proposed map');
  const next = `next: copy ${join(s.root, PROPOSED)} over ${join(resolve(s.root), 'import-map.json')}, then run ${printed(s, 'preview')}`;
  eq(lines.at(-2), next, '...and the next step copies the proposed map over the map and runs preview again, and names no move');
  writeFileSync(join(s.root, 'import-map.json'), readFileSync(join(s.root, PROPOSED)));
  const again = runPrinted(next.slice(next.indexOf('node "')));
  eq(again.code, 0, `a preview after the proposal was copied over the map exits 0 (${again.stderr.trim()})`);
  eq(linesOf(again.stdout).at(-2), `next: ${printed(s, 'move')}`, '...and with no text to add, its next step is the command of move');
}

section('a path of the next command that a shell expands inside double quotes gets a line that says to quote it');
{
  const base = bareRoot();
  const s = { root: `${base.root}/state$old`, config: join(tempFolder(), 'config%x%') };
  mkdirSync(s.root);
  mkdirSync(s.config);
  writeFileSync(join(s.root, 'projects.json'), JSON.stringify({ [REPO]: {} }));
  const run = preview(s);
  const lines = linesOf(run.stdout);
  eq(run.code, 0, `preview of a root whose name holds $ exits 0 (${run.stderr.trim()})`);
  const quote = (p) => `quote: the path ${p} holds $, ", %, ! or a backtick, which a shell may expand inside double quotes, so quote it for your shell before you run the command`;
  eq(lines.slice(-4).join(' | '), [`next: ${printed(s, 'move')}`, RELEASE_LINE, quote(resolve(s.root)), quote(resolve(s.config))].join(' | '),
    '...and after the next line and the line on the release, one quote line names the root and one the host config folder');
}

section('the writer rule reads the newest revision of each backlog plan and no authored plan');
{
  const s = writerRoot();
  const oldTitle = 'backlog from block blk-old of run run-none';
  const authoredTitle = 'backlog from block blk-au of run run-y';
  // The import writes one revision of each plan, so the test adds an older backlog revision and gives authored blocks a writer title.
  const edited = (root, options) => {
    const report = importer.importStore(root, options);
    const db = new DatabaseSync(join(s.root, STORE));
    try {
      const newest = db.prepare("SELECT pr.plan_revision_id AS id FROM plan_revision pr JOIN plan pl ON pl.plan_id = pr.plan_id WHERE pl.kind = 'backlog' ORDER BY pl.plan_id LIMIT 1").get().id;
      const older = db.prepare(`INSERT INTO plan_revision(plan_id, rev, kind, title, goal, is_ordered, suite, sweep, loaded_by, created_at)
        SELECT plan_id, rev - 1, kind, title, goal, is_ordered, suite, sweep, loaded_by, created_at FROM plan_revision WHERE plan_revision_id = ?`).run(newest).lastInsertRowid;
      db.prepare(`INSERT INTO block_revision(block_id, plan_revision_id, position, title, mode, gate, body_id)
        SELECT block_id, ?, position, ?, mode, gate, body_id FROM block_revision WHERE plan_revision_id = ?`).run(older, oldTitle, newest);
      db.prepare("UPDATE block_revision SET title = ? WHERE plan_revision_id IN (SELECT pr.plan_revision_id FROM plan_revision pr JOIN plan pl ON pl.plan_id = pr.plan_id WHERE pl.kind = 'authored')").run(authoredTitle);
    } finally {
      db.close();
    }
    return report;
  };
  const result = admin.previewStore?.(s.root, { configDir: s.config, importRoot: edited });
  const db = new DatabaseSync(join(s.root, PREVIEW), { readOnly: true });
  const held = (title) => db.prepare('SELECT count(*) AS n FROM block_revision WHERE title = ?').get(title).n;
  const heldOld = held(oldTitle);
  const heldAuthored = held(authoredTitle);
  db.close();
  ok(heldOld > 0 && heldAuthored > 0, `the store holds an older backlog revision whose titles name run-none and authored blocks whose titles name run-y (${heldOld}, ${heldAuthored})`);
  const expected = { runs: Object.fromEntries(WRITER_TEXTS.map((text) => [text, REPO])), plans: Object.fromEntries(PLAN_TEXTS.map((text) => [text, REPO])) };
  eq(readFileSync(join(s.root, PROPOSED), 'utf8'), `${JSON.stringify(expected, null, 2)}\n`, '...and the proposed map gives run-none and run-y no text');
  eq(proposalSummary(result?.summary ?? []).slice(3, 5).join(' | '),
    `proposal: folders whose runId two or more projects name: 1 | proposal: folders and files left with no text: ${LEFT_TEXTS.runs.length + LEFT_TEXTS.plans.length}`,
    '...and counts neither as a folder of two projects');
}

section('preview --rest gives each folder and file the rules leave a text of that key, and a key of no project refuses');
{
  const s = writerRoot();
  const restKey = FOLDS ? OTHER.toUpperCase() : OTHER;
  const run = cli(['preview', '--root', s.root, '--config-dir', s.config, '--rest', restKey]);
  eq(run.code, 0, `preview --rest with a key of projects.json${FOLDS ? ' in another case' : ''} exits 0 (${run.stderr.trim()})`);
  const proposal = proposalOf(s);
  eq(json(proposal.runs), json(Object.fromEntries([...WRITER_TEXTS.map((text) => [text, REPO]), ...LEFT_TEXTS.runs.map((text) => [text, OTHER])].sort(([a], [b]) => (a < b ? -1 : 1)))),
    '...and gives each folder the writer rule leaves a runs text of the key as projects.json spells it');
  eq(json(proposal.plans), json(Object.fromEntries([...PLAN_TEXTS.map((text) => [text, REPO]), ...LEFT_TEXTS.plans.map((text) => [text, OTHER])].sort(([a], [b]) => (a < b ? -1 : 1)))),
    '...and each plan file the plan folder rule leaves a plans text of that key, the file of two projects none');
  ok(linesOf(run.stdout).includes(`proposal: texts by --rest: ${LEFT_TEXTS.runs.length + LEFT_TEXTS.plans.length}`) && linesOf(run.stdout).includes('proposal: folders and files left with no text: 0'),
    '...and counts each text by --rest');

  const before = Object.fromEntries([PREVIEW, REPORT, PROPOSED].map((name) => [name, readFileSync(join(s.root, name))]));
  const refused = cli(['preview', '--root', s.root, '--config-dir', s.config, '--rest', 'E:/repos/none']);
  eq(refused.code, 1, 'a --rest key that is no key of projects.json exits 1');
  ok(refused.stderr.includes('E:/repos/none') && refused.stderr.includes('projects.json') && linesOf(refused.stderr).length === 1, `...with one line that names the key and projects.json (${refused.stderr.trim()})`);
  ok([PREVIEW, REPORT, PROPOSED].every((name) => existsSync(join(s.root, name)) && readFileSync(join(s.root, name)).equals(before[name])),
    '...and leaves the earlier preview store, report file and proposed map in place');
  ok(!existsSync(join(s.root, STORE)), '...and makes no store');

  const missing = join(bareRoot().root, 'absent');
  const missingRun = cli(['preview', '--root', missing, '--rest', 'E:/repos/none']);
  ok(missingRun.code === 1 && /does not exist or is no folder/.test(missingRun.stderr), `a root folder that does not exist refuses before the key (${missingRun.stderr.trim()})`);
  const storeMode = bareRoot();
  admin.initStore(storeMode.root);
  mode.writeMarker(storeMode.root);
  const modeRun = cli(['preview', '--root', storeMode.root, '--rest', 'E:/repos/none']);
  ok(modeRun.code === 1 && /so it is in store mode/.test(modeRun.stderr), `a root in store mode refuses before the key (${modeRun.stderr.trim()})`);

  for (const args of [['--rest'], ['--rest', '--config-dir'], ['--rest', REPO, '--rest', OTHER], [`--rest=${REPO}`]]) {
    const usage = cli(['preview', '--root', s.root, ...args]);
    ok(usage.code === 1 && usage.stderr.includes('usage: node tools/store-admin.mjs'), `"preview ${args.join(' ')}" exits 1 with the usage text (${usage.stderr.split('\n')[0]})`);
  }
  const otherVerb = cli(['import', '--root', s.root, '--rest', REPO]);
  ok(otherVerb.code === 1 && /unknown argument --rest for import/.test(otherVerb.stderr) && otherVerb.stderr.includes('usage: node tools/store-admin.mjs'),
    `--rest on another verb exits 1 with the usage text (${otherVerb.stderr.split('\n')[0]})`);
  ok(cli(['--help']).stdout.includes('preview --root <root> [--config-dir <dir>] [--rest <project key>]'), '--help names --rest');
}

section('the proposed map keeps the map\'s own texts and sections first, and a proposal that adds none removes an earlier one');
{
  const s = writerRoot();
  // Written as text, since an object would put the text of digits first, and JSON.parse keeps the last runs section.
  const o = JSON.stringify(OTHER);
  writeFileSync(join(s.root, 'import-map.json'),
    `{"plans": {"plans/elsewhere/*": ${o}}, "repos": {"E:/repos/elsewhere": ${o}}, "runs": {"dropped": ${o}}, "runs": {"zz-{own}": ${o}, "1209": ${o}}}`);
  eq(preview(s).code, 0, 'preview of a root whose map holds a prefix text, a repos section, a text of digits and a repeated section exits 0');
  eq(readFileSync(join(s.root, PROPOSED), 'utf8'), [
    '{',
    '  "plans": {',
    `    "plans/elsewhere/*": ${JSON.stringify(OTHER)},`,
    PLAN_TEXTS.map((text) => `    ${JSON.stringify(text)}: ${JSON.stringify(REPO)}`).join(',\n'),
    '  },',
    '  "repos": {',
    `    "E:/repos/elsewhere": ${JSON.stringify(OTHER)}`,
    '  },',
    '  "runs": {',
    `    "zz-{own}": ${JSON.stringify(OTHER)},`,
    `    "1209": ${JSON.stringify(OTHER)},`,
    WRITER_TEXTS.map((text) => `    ${JSON.stringify(text)}: ${JSON.stringify(REPO)}`).join(',\n'),
    '  }',
    '}',
    '',
  ].join('\n'), '...and the proposed map holds the map\'s sections and own texts in file order, those of the last runs section, before the added ones');

  const none = withProposal(namedRoot());
  const run = preview(none);
  eq(run.code, 0, 'preview of a root whose rules add no text exits 0');
  ok(!existsSync(join(none.root, PROPOSED)) && linesOf(run.stdout).includes('proposed map: none, since the proposal adds no text'), '...removes the earlier proposed map and says so');

  const problem = writerRoot();
  const schemaFile = schemaWith("CREATE TRIGGER test_key AFTER INSERT ON project BEGIN INSERT OR IGNORE INTO store_meta(key, value) VALUES ('plans_on_store', '1'); END;");
  const problemRun = cliWith(schemaFile, ['preview', '--root', problem.root, '--config-dir', problem.config]);
  eq(problemRun.code, 2, `preview whose check finds a problem exits 2 (${problemRun.stderr.trim()})`);
  ok(existsSync(join(problem.root, PROPOSED)) && linesOf(problemRun.stdout).includes(`proposed map: ${join(problem.root, PROPOSED)}`), '...and writes the proposed map');
}

section('a text that would end in the prefix mark takes none, by every rule');
{
  const root = bareRoot().root;
  const listed = [
    { section: 'left out', path: `${root}/runs/w*`, reason: 'state folder with no run and no project, 1 file' },
    { section: 'left out', path: `${root}/runs/w`, reason: 'state folder with no run and no project, 1 file' },
    { section: 'left out', path: `${root}/plans/w/a*.md`, reason: 'no project' },
    { section: 'left out', path: `${root}/plans/w/a.md`, reason: 'no project' },
    { section: 'left out', path: `${root}/runs/v*`, reason: 'state folder with no run and no project, 1 file' },
  ];
  const ties = { writers: new Map([['w*', new Set([REPO])], ['w', new Set([REPO])]]), runs: [] };
  const proposal = admin.proposalTexts?.(root, listed, ties, OTHER);
  eq(json(proposal && { runs: proposal.runs, plans: proposal.plans }), json({ runs: [['w', REPO]], plans: [['plans/w/a', REPO]] }),
    'the writer rule, the plan folder rule and --rest give a name or plan name that ends in * no text');
  eq(proposal?.counts?.none, 3, '...and count each as left with no text');
}

section('the writer rule takes a folder name that a writer holds as its runId, else the name without the suffix of a refine run');
{
  const root = bareRoot().root;
  const stateLine = (name) => ({ section: 'left out', path: `${root}/runs/${name}`, reason: 'state folder with no run and no project, 1 file' });
  const listed = [...['plan-refine', 'x-refine', 'y-REFINE'].map(stateLine),
    { section: 'left out', path: `${root}/runs/plan-refine-notes`, reason: 'notes folder with no run and no project, 1 file' }];
  const ties = { writers: new Map([['plan-refine', new Set([OTHER])], ['plan', new Set([REPO])], ['x', new Set([REPO])], ['y', new Set([REPO])]]), runs: [] };
  const proposal = admin.proposalTexts?.(root, listed, ties);
  eq(json(proposal?.runs), json([['plan-refine', OTHER], ['plan-refine-notes', OTHER], ['x-refine', REPO], ...(FOLDS ? [['y-REFINE', REPO]] : [])]),
    `a develop run whose key ends in -refine keeps its name, a refine run's folder drops the suffix, and one in another case does ${FOLDS ? '' : 'not '}where the platform ${FOLDS ? 'folds' : 'keeps'} case`);
}

section('the gap lines take the path below a root whose text ends in a separator, as a drive root does');
{
  // A test cannot write at a drive root, so it calls the rule with the paths an import of such a root lists.
  for (const root of ['E:/', '/']) {
    const listed = ['plans/loose.md', 'backlog/stray/x.md', 'runs/run-y/issues/i.md'].map((rel) => ({ section: 'left out', path: `${root}${rel}`, reason: 'no project' }));
    eq((admin.gapLines?.(root, listed) ?? []).filter((line) => line.startsWith('gap')).join(' | '),
      'gap that closes later: plan files under plans/: 1 | gap that closes later: backlog files: 1 | gap that closes later: audit issue files: 1',
      `a root of the text ${root} counts each kind of a gap that closes later`);
  }
}

section('a check problem exits 2, prints the problem lines after the summary, and keeps the preview store and the report');
{
  const s = namedRoot();
  // A trigger of the schema sets the key plans_on_store, which check reports in a root with no marker.
  const schemaFile = schemaWith("CREATE TRIGGER test_key AFTER INSERT ON project BEGIN INSERT OR IGNORE INTO store_meta(key, value) VALUES ('plans_on_store', '1'); END;");
  const run = cliWith(schemaFile, ['preview', '--root', s.root, '--config-dir', s.config]);
  const lines = linesOf(run.stdout);
  eq(run.code, 2, `preview whose check finds a problem exits 2 (${run.stderr.trim()})`);
  eq(lines.slice(12).join(' | '), 'mode: the store holds the store_meta key plans_on_store and the root holds no marker, so run store-admin.mjs adopt, which writes the marker',
    '...and prints the problem line after the summary');
  ok(lines[0]?.startsWith('rows: project: '), '...whose summary comes first');
  eq(storeFilesOf(s.root).join(','), `${PREVIEW},${REPORT}`, '...and leaves the preview store and the report file and no store');
}

section('a failure after preview made the store removes the store, its side files, the report file, the proposed map and the preview store');
{
  const badMap = namedRoot();
  eq(preview(badMap).code, 0, 'a first preview writes a report file and a preview store');
  writeFileSync(join(badMap.root, 'import-map.json'), '{');
  withProposal(badMap);
  const mapRun = preview(badMap);
  eq(mapRun.code, 1, 'a failure before the import\'s first commit, a map that is no JSON, exits 1');
  ok(mapRun.stderr.startsWith('store-admin: The preview failed in the import') && /is no JSON/.test(mapRun.stderr) && linesOf(mapRun.stderr).length === 1,
    `...with one line that names the cause (${mapRun.stderr.trim()})`);
  ok(noRerunStep(mapRun.stderr), '...and no step to run init or import again');
  leftNothing(badMap.root, '...and');

  const phase = withProposal(namedRoot());
  const refusing = schemaWith("CREATE TRIGGER test_refusal BEFORE INSERT ON workflow_run BEGIN SELECT RAISE(ABORT, 'refused by the test'); END;");
  const phaseRun = cliWith(refusing, ['preview', '--root', phase.root, '--config-dir', phase.config]);
  eq(phaseRun.code, 1, 'a failure after the import\'s first commit exits 1');
  ok(phaseRun.stderr.startsWith('store-admin: The preview failed in the ingest phase of the import') && phaseRun.stderr.includes('refused by the test'),
    `...with a message that names the phase and the cause (${phaseRun.stderr.trim()})`);
  ok(noRerunStep(phaseRun.stderr), '...and no step to run init or import again');
  leftNothing(phase.root, '...and');

  const noConfig = withProposal(namedRoot());
  const configRun = cli(['preview', '--root', noConfig.root, '--config-dir', join(noConfig.config, 'absent')]);
  eq(configRun.code, 1, 'a --config-dir that names no folder exits 1');
  ok(/host config folder .* does not exist or is no folder/.test(configRun.stderr) && noRerunStep(configRun.stderr), `...with the cause and no step to run init or import again (${configRun.stderr.trim()})`);
  leftNothing(noConfig.root, '...and');

  // A preview store that is there when the copy runs makes VACUUM INTO fail after the report file and the proposed map were written.
  const copy = writerRoot();
  const placed = (root, options) => {
    writeFileSync(join(copy.root, PREVIEW), 'in the way');
    return importer.importStore(root, options);
  };
  const copyFailure = previewFailure(copy, { importRoot: placed });
  ok(/^The preview failed in the copy into /.test(String(copyFailure?.message)), `a failure of the copy names its step (${copyFailure?.message})`);
  leftNothing(copy.root, '...and');

  // A store that is gone when check opens it fails the check step.
  const check = withProposal(namedRoot());
  const removed = (root, options) => {
    const report = importer.importStore(root, options);
    unlinkSync(join(check.root, STORE));
    return report;
  };
  const checkFailure = previewFailure(check, { importRoot: removed });
  ok(/^The preview failed in the check, /.test(String(checkFailure?.message)) && /No state store exists/.test(String(checkFailure?.message)),
    `a failure of check names its step and the cause (${checkFailure?.message})`);
  leftNothing(check.root, '...and');

  // A column the proposal reads that is gone when it reads the store fails that read, and check only reports it.
  const read = withProposal(writerRoot());
  const renamed = (root, options) => {
    const report = importer.importStore(root, options);
    const db = new DatabaseSync(join(read.root, STORE));
    try { db.exec('ALTER TABLE block_revision RENAME COLUMN title TO renamed_title'); } finally { db.close(); }
    return report;
  };
  const readFailure = String(previewFailure(read, { importRoot: renamed })?.message);
  ok(readFailure.startsWith('The preview failed in the read of the store for the proposed map, ') && /no such column/.test(readFailure),
    `a failure of the read for the proposed map names its step and the cause (${readFailure})`);
  leftNothing(read.root, '...and');

  // A folder at the report file's name fails the write, and the cleanup cannot remove that folder.
  const write = withProposal(namedRoot());
  const blocked = (root, options) => {
    mkdirSync(join(write.root, REPORT));
    return importer.importStore(root, options);
  };
  const writeFailure = String(previewFailure(write, { importRoot: blocked })?.message);
  ok(writeFailure.startsWith(`The preview failed in the write of ${join(write.root, REPORT)}, `), `a failure of the write of the report names its step (${writeFailure})`);
  ok(writeFailure.includes(`apart from ${join(write.root, REPORT)} (`) && writeFailure.includes('which the root still holds'), '...and the file it could not remove');
  eq(storeFilesOf(write.root).join(','), REPORT, '...and leaves that folder alone, with no store, no side file of it and no preview store');
  ok(!existsSync(join(write.root, PROPOSED)), '...and no proposed map');

  // A folder at the proposed map's name fails its write, or the removal of an earlier one when the rules add no text.
  for (const [s, step] of [[writerRoot(), 'write'], [namedRoot(), 'removal']]) {
    mkdirSync(join(s.root, PROPOSED));
    const run = preview(s);
    eq(run.code, 1, `a folder at the proposed map's name fails the ${step} of it, with exit 1`);
    ok(run.stderr.startsWith(`store-admin: The preview failed in the ${step} of ${join(s.root, PROPOSED)}, `) && run.stderr.includes(`apart from ${join(s.root, PROPOSED)} (`),
      `...with a message that names the step and the folder it could not remove (${run.stderr.trim()})`);
    eq(storeFilesOf(s.root).join(','), '', '...and leaves no store, no side file of it, no report file and no preview store');
  }

  // Windows refuses the removal of a file a connection holds open, and Linux and macOS remove it.
  if (process.platform === 'win32') {
    const removal = withProposal(namedRoot());
    let holder = null;
    const held = (root, options) => {
      const report = importer.importStore(root, options);
      holder = new DatabaseSync(join(removal.root, STORE), { readOnly: true });
      holder.prepare('SELECT count(*) FROM project').get();
      return report;
    };
    let removalFailure = '';
    try { removalFailure = String(previewFailure(removal, { importRoot: held })?.message); } finally { holder?.close(); }
    ok(removalFailure.startsWith(`The preview failed in the removal of ${join(removal.root, STORE)}, `) && removalFailure.includes('could not be removed after the copy'),
      `a store that a connection holds open fails the removal step (${removalFailure})`);
    ok(removalFailure.includes(`apart from ${join(removal.root, STORE)} (`), '...and names the store as a file the root still holds');
    ok(!existsSync(join(removal.root, PREVIEW)) && !existsSync(join(removal.root, REPORT)) && !existsSync(join(removal.root, PROPOSED)),
      '...and removes the report file, the proposed map and the preview store');
  }
}

section('a busy store fails with the busy code, which the CLI exits 3 for, after preview removed the store it made');
{
  const s = withProposal(namedRoot());
  const sqliteBusy = Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
  const busy = previewFailure(s, { importRoot: () => { throw sqliteBusy; } });
  eq(busy?.code, storeDb.STORE_ERRORS.busy, `a busy store at the import throws the busy StoreError (${busy?.message})`);
  ok(String(busy?.message).includes('Run the same command again'), '...whose message says to run the command again');
  leftNothing(s.root, '...and');

  const inPhase = withProposal(namedRoot());
  const busyPhase = Object.assign(new Error('The import failed in the ingest phase. Move it to the trash, then run store-admin init and import again.'), {
    phase: 'ingest', cause: new storeDb.StoreError(storeDb.STORE_ERRORS.busy, 'The state store was busy. Run the same command again.'),
  });
  const phaseBusy = previewFailure(inPhase, { importRoot: () => { throw busyPhase; } });
  eq(phaseBusy?.code, storeDb.STORE_ERRORS.busy, `a busy cause of an import phase failure throws the busy StoreError (${phaseBusy?.message})`);
  ok(/^The preview failed in the ingest phase of the import/.test(String(phaseBusy?.message)) && noRerunStep(String(phaseBusy?.message)), '...that names the phase and no step to run init or import again');
  leftNothing(inPhase.root, '...and');

  // The busy timeout is 10,000 ms on every connection, so this case waits that long.
  const locked = bareRoot();
  admin.initStore(locked.root);
  const holder = new DatabaseSync(join(locked.root, STORE));
  let lockedFailure = null;
  try {
    holder.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
    lockedFailure = previewFailure(locked, {});
  } finally {
    if (holder.isTransaction) holder.exec('ROLLBACK');
    holder.close();
  }
  eq(lockedFailure?.code, storeDb.STORE_ERRORS.busy, `a busy store at the read of its key throws the busy StoreError before preview writes (${lockedFailure?.message})`);
  ok(!existsSync(join(locked.root, PREVIEW)) && !existsSync(join(locked.root, REPORT)), '...and writes no preview store and no report file');
}

section('preview moves no file to the trash');
{
  eq(trashedNames().join(','), '', 'the trash of this file\'s environment holds no file');
}

}

removeTempFolders();
