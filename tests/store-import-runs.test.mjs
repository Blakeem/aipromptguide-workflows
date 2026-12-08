// tools/store-admin.mjs import with tools/store-import.mjs: the run folder phase that ties the files of each state folder
// and notes folder under runs/ to the runs, launches, units and rounds of the store, and writes the launch_plan and
// launch_input rows of each launch. Every state root, store and host config folder is built under os.tmpdir() by the
// test, and no real state file or runtime record is read.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { block } from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

const CLI = join(REPO_ROOT, 'tools/store-admin.mjs');
// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const admin = await load('tools/store-admin.mjs');
const slug = await load('workflows/shared/slug.mjs');

const T = 1_790_000_000_000;
const REPO = 'E:/repos/app';
const OTHER = 'E:/repos/other';
const FOLDS = foldsCase(process.platform);
// 61 characters, so hashedSlug and the cut slug of 60 characters differ.
const LONG = `long-${'a'.repeat(56)}`;
const BIG = '99999999999999999999';
const tempRoots = [];

const json = (value) => JSON.stringify(value);
const iso = (offsetMs) => new Date(T + offsetMs).toISOString();
const slashed = (path) => path.replace(/\\/g, '/');

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-runs-'));
  tempRoots.push(folder);
  return folder;
}

/** A state root on its real path with a new store and a projects.json, and an empty host config folder. */
function setup() {
  const root = slashed(realpathSync(tempFolder()));
  const config = join(tempFolder(), 'config');
  const storePath = admin.initStore(root);
  writeFileSync(join(root, 'projects.json'), json({ [REPO]: {}, [OTHER]: {} }));
  mkdirSync(config);
  return { root, config, storePath };
}

function writeFile(root, rel, text = `Text of ${rel}.\n`) {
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
const countOf = (storePath, from, ...args) => one(storePath, `SELECT count(*) AS n FROM ${from}`, ...args).n;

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

function importCli(s, cwd = undefined) {
  const run = spawnSync(process.execPath, [CLI, 'import', '--root', s.root, '--config-dir', s.config], { encoding: 'utf8', cwd });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr, lines: run.stdout.trim().split('\n') };
}

/** Writes one runtime run: its record, and a journal with a started and a result line per label. */
function writeRun(config, wfId, record, labels = []) {
  const session = join(config, 'projects', 'proj', 'sess');
  const folder = join(session, 'subagents', 'workflows', wfId);
  const agents = labels.map((label, i) => ({ id: `${wfId}-a${i + 1}`, index: i + 1, label }));
  const progress = agents.map((agent) => ({
    type: 'workflow_agent', index: agent.index, label: agent.label, model: 'claude-opus-5-5', state: 'done',
    agentId: agent.id, startedAt: T, queuedAt: T, durationMs: 4000, tokens: 9000, toolCalls: 3,
  }));
  mkdirSync(join(session, 'workflows'), { recursive: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(session, 'workflows', `${wfId}.json`), json({ ...record, runId: wfId, workflowProgress: progress }));
  const journal = agents.flatMap((agent) => [
    { type: 'started', agentId: agent.id, label: agent.label, phase: 'Run' },
    { type: 'result', agentId: agent.id, result: { answer: agent.label } },
  ]);
  writeFileSync(join(folder, 'journal.jsonl'), journal.map((line) => `${json(line)}\n`).join(''));
}

function record(root, args, workflowName, repo = REPO) {
  return {
    timestamp: iso(600_000), taskId: 't', script: 'engine text', workflowName, status: 'completed', startTime: T,
    durationMs: 600_000, logs: [], result: { status: 'done' }, args: { root, target: { repo }, ...args },
  };
}

const AUDIT_FILE = '## Plan: unit-one - Issues of unit one\nmode: fix\ngate: green\nstatus: todo\n\nBody.\n\n### [u-one] One\n- status: open\n- category: correctness\n- decision: ACTIONABLE\n\n**What:** A what.\n\n';
const DEV_FILES = [
  'gate/quality-review-blk-a-r1.md', 'acceptance-review-blk-a-r2.md', 'risk-blk-a-r1.md', 'commit-blk-a.txt', 'PULLED-blk-a.md', 'SWEEP.md',
  'gate/DISMISSED-blk-a.md', 'AMENDED-blk-a.md', 'DECISIONS.md', 'NEEDS-USER.md', 'question-blk-a.md',
  'develop-result.json', 'parked-blk-a.patch', 'parked-blk-a-reviews/r1.md', 'gate/build.txt', 'OBS-1.md', 'OBSERVATIONS.md',
  'notes/n.md', 'workflow-notes/w.md', 'docs/page.html', 'stray.md', `risk-blk-a-r${BIG}.md`, 'scratch/x.md', 'scripts/s.mjs',
];
const FORM_FILES = [
  'investigations/i1.md', 'decision-r1.md', 'decision-review-r1-cost.md', 'decision-review-r1.md', 'decision.md', 'review.md',
  'lenses/speed.md', 'DETERMINATION.md', 'acceptance-review-r1.md', 'DISQUALIFIED.md', 'SEARCHED.md', 'candidates/bold.md',
];

/**
 * The main fixture: state folders of a develop, a refine and an audit run that records name, state folders that the
 * map places and one it does not, the forms of every engine, notes folders that serve a run, a project or neither,
 * and the records that name a rubric, a missing file and a plan of another project.
 */
function mainFixture() {
  const s = setup();
  const runs = `${s.root}/runs`;
  const linkTarget = tempFolder();
  writeFile(s.root, 'plans/run-dev/plan.md', block('blk-a'));
  writeFile(s.root, 'plans/ref/plan.md', block('r1'));
  writeFile(s.root, 'plans/run-norec/plan.md', block('nb-one'));
  writeFile(s.root, 'plans/run-pair/plan.md', block('pb-one'));
  writeFile(s.root, 'plans/rub/rubric.md', '# Rubric\n\nNo block.\n');
  writeFile(s.root, 'plans/rub2/rubric.md', '# Another rubric\n');
  writeFile(s.root, admin.IMPORT_MAP_FILE, json({
    runs: { 'run-norec': REPO, 'run-forms': REPO, 'run-brain': REPO, 'run-empty': REPO, 'run-pair': OTHER, 'zzz-notes': OTHER },
    plans: { 'plans/ref/plan': REPO, 'plans/run-norec/plan': REPO, 'plans/run-pair/plan': REPO },
  }));

  for (const rel of DEV_FILES) writeFile(s.root, `runs/run-dev/${rel}`);
  writeFile(s.root, `runs/run-dev/risk-${slug.cutSlug(LONG, 60)}-r1.md`);
  mkdirSync(join(linkTarget, 'inner'));
  writeFile(linkTarget, 'inner/through-link.md');
  s.linked = true;
  // A junction needs no privilege on Windows, and other platforms ignore the type and make a symlink.
  try {
    symlinkSync(join(linkTarget, 'inner'), join(s.root, 'runs', 'run-dev', 'linked'), 'junction');
    symlinkSync(join(linkTarget, 'inner'), join(s.root, 'runs', 'run-linked'), 'junction');
  } catch (err) {
    if (err.code !== 'EPERM') throw err;
    s.linked = false;
    console.log('      note: symlinkSync raised EPERM (no symlink privilege), the link case is skipped');
  }
  writeFile(s.root, 'runs/run-ref-refine/launch-1/kept/plan.md', block('r1'));
  writeFile(s.root, 'runs/run-ref-refine/launch-1/kept/notes.md');
  writeFile(s.root, 'runs/run-ref-refine/launch-1/plan-critique-1.md');
  writeFile(s.root, 'runs/run-ref-refine/launch-1/plan-critique-2.md');
  writeFile(s.root, 'runs/run-ref-refine/launch-1/scripts/x.js');
  writeFile(s.root, 'runs/run-ref-refine/launch-2/plan-critique-1.md');
  writeFile(s.root, 'runs/run-ref-refine/launch-2/plan-read-1.md');
  writeFile(s.root, 'runs/run-ref-refine/launch-2/plan-save-1.txt');
  writeFile(s.root, `runs/run-ref-refine/launch-${BIG}/plan-critique-1.md`);
  writeFile(s.root, 'runs/run-ref-refine/DISMISSED-PLAN.md');
  for (const rel of ['reviews/unit_one-sec_lens.md', 'reviews/unit_one-style.md', 'reviews/other_unit-x.md', 'proposals/lens-a.md',
    'manifest.json', 'args.json', 'units.json', 'lens.json']) writeFile(s.root, `runs/run-aud/${rel}`);
  writeFile(s.root, 'runs/run-aud/issues/unit_one.md', '---\nunit: Unit One\n---\n\nNo findings.\n');
  writeFile(s.root, 'runs/run-aud/issues/blocked.md', AUDIT_FILE);
  for (const rel of ['gate/quality-review-nb-one-r1.md', 'risk-nb-one-plus-2-r1.md', 'commit-loose.txt', 'plan-critique-1.md']) writeFile(s.root, `runs/run-norec/${rel}`);
  writeFile(s.root, 'runs/run-pair/gate/quality-review-pb-one-r1.md');
  for (const rel of FORM_FILES) writeFile(s.root, `runs/run-forms/${rel}`);
  writeFile(s.root, 'runs/run-brain/variations/bold/a.md');
  writeFile(s.root, 'runs/run-brain/variations/bold/b.md');
  writeFile(s.root, 'runs/run-empty/notes/n.md');
  writeFile(s.root, 'runs/run-l0-refine/plan-critique-1.md');
  writeFile(s.root, 'runs/run-lost/a.md');
  writeFile(s.root, 'runs/run-lost/b/c.md');
  writeFile(s.root, 'runs/run-dev-notes-2/SURVEY.md');
  writeFile(s.root, 'runs/run-dev-notes-2/develop-blk-a-r1.md', 'Q1: yes\nQ2: no\n');
  writeFile(s.root, 'runs/run-dev-notes-2/plain.md', 'No answer line.\n');
  writeFile(s.root, 'runs/run-dev-notes-2/sub/deep.md', 'Q1: in a subfolder\n');
  writeFile(s.root, 'runs/run-dev-notes/SURVEY.md');
  writeFile(s.root, 'runs/run-dev-notes-dev/SURVEY.md');
  writeFile(s.root, 'runs/run-ref-notes-refine/SURVEY.md');
  writeFile(s.root, 'runs/zzz-notes/a.md');
  writeFile(s.root, 'runs/orphan-notes/a.md');
  writeFile(s.root, 'runs/loose.txt');

  writeRun(s.config, 'wf_dev', record(s.root, {
    // The plan of the long id is no file, so only the unit ingest wrote can give its cut slug.
    runId: 'run-dev', plans: [{ id: 'blk-a', planPath: 'plans/run-dev/plan.md' }, { id: LONG, planPath: 'plans/gone-dev/plan.md' }],
  }, 'develop-cycle'), ['develop blk-a r1', 'quality blk-a r1', `develop ${LONG} r1`]);
  writeRun(s.config, 'wf_ref', record(s.root, { runId: 'run-ref', planPath: 'plans/ref/plan.md', launchDir: `${runs}/run-ref-refine/launch-1` }, 'refine-cycle'), ['plan-critic r1']);
  writeRun(s.config, 'wf_lp', record(s.root, { runId: 'run-lp', planPath: 'plans/ref/plan.md' }, 'refine-cycle', OTHER), ['plan-critic r1']);
  writeRun(s.config, 'wf_l0', record(s.root, { runId: 'run-l0', launchDir: `${runs}/run-l0-refine/launch-3` }, 'refine-cycle'), ['plan-critic r1']);
  writeRun(s.config, 'wf_aud', record(s.root, { runId: 'run-aud', units: [{ id: 'Unit One' }] }, 'audit'), ['review:Unit One/sec-lens', 'review:Unit One/perf']);
  writeRun(s.config, 'wf_rub1', record(s.root, { runId: 'run-rub', planPath: 'plans/rub/rubric.md', launchDir: `${runs}/run-rub-refine/launch-1` }, 'refine-cycle'));
  writeRun(s.config, 'wf_rub2', record(s.root, { runId: 'run-rub', planPath: `${s.root}/plans/rub/rubric.md`, launchDir: `${runs}/run-rub-refine/launch-2` }, 'refine-cycle'));
  writeRun(s.config, 'wf_rub3', record(s.root, { runId: 'run-rub', planPath: 'plans/rub2/rubric.md', launchDir: `${runs}/run-rub-refine/launch-2` }, 'refine-cycle'));
  writeRun(s.config, 'wf_rub4', record(s.root, { runId: 'run-rub', planPath: 'plans/rub/rubric.md', launchDir: `${runs}/run-rub-refine/launch-1` }, 'refine-cycle'));
  writeRun(s.config, 'wf_gone', record(s.root, { runId: 'run-gone', planPath: 'plans/gone/plan.md' }, 'refine-cycle'));
  return s;
}

/** The documents of the files of a run's state folder: kind, unit key, round, part, scope, seq and title below it. */
function documentsOf(s, runKey, launchN = null) {
  const launchFilter = launchN === null ? 'd.run_id = r.run_id' : 'd.launch_id = l.launch_id AND l.n = ?';
  return rows(s.storePath, `SELECT DISTINCT d.kind, u.key AS unit, o.n AS round, d.part, d.scope_case, d.seq, d.title FROM document d
    JOIN run r ON r.key = ? LEFT JOIN launch l ON l.run_id = r.run_id LEFT JOIN unit u ON u.unit_id = d.unit_id LEFT JOIN round o ON o.round_id = d.round_id
    WHERE ${launchFilter} AND d.title LIKE 'runs/' || r.key || '/%' ORDER BY d.title`, runKey, ...(launchN === null ? [] : [launchN]))
    .map((d) => `${d.kind}|${d.unit ?? '-'}|${d.round ?? '-'}|${d.part}|${d.scope_case}|${d.seq}|${d.title.replace(`runs/${runKey}/`, '')}`);
}

if ([admin, slug].some((module) => module.loadError)) {
  ok(false, `the import tools load (${[admin, slug].find((module) => module.loadError).loadError.message})`);
} else {

section('import ties the files of each run folder to its run, launch, unit and round, and the store passes check');
{
  const s = mainFixture();
  const run = importCli(s);
  const { lines } = run;
  eq(run.code, 0, `import of the run folder fixture exits 0 (${run.stderr.trim()})`);
  for (const line of [
    'read: state folder: 10', 'read: launch place: 11', 'read: notes folder: 6',
    'written: run from a state folder: 5', 'written: launch from a launch place: 6', 'written: unit from a round file: 10',
    'written: round from a round file: 9', 'written: unit_block from a round file: 1', 'written: document with seq above 0: 1',
    'written: launch_plan read from the kept copy: 1', 'written: launch_plan read from the newest revision: 1', 'written: launch_input: 2',
    'written: document of kind other: 3', 'written: document of kind survey-digest: 4', 'written: document of kind variation: 2',
    'left out: file directly in runs/: 1', `left out: ${s.root}/runs/loose.txt: file directly in runs/`, 'left out: scratch folder in a run folder: 1', 'left out: scripts folder in a state or launch folder: 2',
    'left out: state folder with no run and no project: 1', `left out: ${s.root}/runs/run-lost: state folder with no run and no project, 2 files`,
    'left out: launch folder whose number is no safe integer: 1',
    `left out: ${s.root}/runs/run-ref-refine/launch-${BIG}: launch folder whose number is no safe integer, 1 file`,
    'left out: notes folder with no run and no project: 1', `left out: ${s.root}/runs/orphan-notes: notes folder with no run and no project, 1 file`,
    'left out: launch input file that is missing: 1', `left out: ${s.root}/plans/gone/plan.md: launch input file that is missing`,
    'left out: launch input whose base name another input of its launch holds: 1',
    `left out: ${s.root}/plans/rub2/rubric.md: launch input whose base name another input of its launch holds`,
    'unfit: run folder file of no form, kept as a document of kind other: 3', `unfit: ${s.root}/runs/run-dev/stray.md: run folder file of no form, kept as a document of kind other`,
    `unfit: ${s.root}/runs/run-ref-refine/launch-1/kept/notes.md: run folder file of no form, kept as a document of kind other`,
    `unfit: ${s.root}/runs/run-dev/risk-blk-a-r${BIG}.md: run folder file of no form, kept as a document of kind other`,
    'pair: unit_block_project_insert: 1 left out, 0 in the store', 'pair: launch_plan_project_insert: 1 left out, 0 in the store',
  ]) ok(lines.includes(line), `the report holds "${line}"`);
  ok(lines.indexOf('unfit: run folder file of no form, kept as a document of kind other: 3') < lines.indexOf('pair: unit_block_project_insert: 1 left out, 0 in the store')
    && lines.indexOf('pair: launch_plan_project_insert: 1 left out, 0 in the store') < lines.findIndex((line) => line.startsWith('ingest: ')), 'the pair section comes after unfit and before ingest');
  if (s.linked) {
    ok(lines.includes('left out: a link the import does not follow: 1') && lines.includes(`left out: ${s.root}/runs/run-linked: a link the import does not follow`),
      `a link directly in runs/ is the plan bus phase's link and no file directly in runs/ (${lines.filter((line) => line.includes('link')).join(' | ')})`);
    ok(lines.includes('left out: link or other entry that is no file or folder, in a run folder: 1')
      && lines.includes(`left out: ${s.root}/runs/run-dev/linked: link or other entry that is no file or folder, in a run folder`),
    `a link in a state folder is counted and listed as left out (${lines.filter((line) => line.includes('link')).join(' | ')})`);
  }
  eq(checkText(s.root), '', 'the filled store passes check');

  eq(documentsOf(s, 'run-dev', 0).join(' ; '), [
    'acceptance-review|blk-a|2||round|0|acceptance-review-blk-a-r2.md', 'commit-message|blk-a|-||unit|0|commit-blk-a.txt',
    'pulled-list|blk-a|-||unit|0|PULLED-blk-a.md', 'sweep-report|-|-||launch|0|SWEEP.md',
    'quality-review|blk-a|1||round|0|gate/quality-review-blk-a-r1.md', 'risk|blk-a|1||round|0|risk-blk-a-r1.md',
    `risk|${LONG}|1||round|0|risk-${slug.cutSlug(LONG, 60)}-r1.md`,
  ].sort((a, b) => (a.split('|').at(-1) < b.split('|').at(-1) ? -1 : 1)).join(' ; '),
  'a state folder with no launch folder attaches its round files to launch 0 that its record wrote, each to its unit and round, a round file of the cut slug of a 61-character id included');
  eq(rows(s.storePath, "SELECT o.n, o.is_closing, o.created_at = l.created_at AS same FROM round o JOIN unit u USING (unit_id) JOIN launch l USING (launch_id) JOIN run r USING (run_id) WHERE r.key = 'run-dev' AND u.key = 'blk-a' ORDER BY o.n")
    .map((o) => `${o.n}:${o.is_closing}`).join(','), '1:0,2:0', '...the round ingest wrote is reused, and the round the unit lacked is added as no closing round');
  eq(countOf(s.storePath, "unit u JOIN launch l USING (launch_id) JOIN run r USING (run_id) WHERE r.key = 'run-dev'"), 2, '...and no unit is added for a slug that names a unit ingest wrote');
  eq(documentsOf(s, 'run-dev').join(' ; '), [
    'docs-capture|-|-|docs/page.html|run|0|docs/page.html', 'gate-text|-|-|gate/build.txt|run|0|gate/build.txt',
    'notes|-|-|notes/n.md|run|0|notes/n.md', 'observation|-|-|OBS-1.md|run|0|OBS-1.md', 'observation|-|-|OBSERVATIONS.md|run|0|OBSERVATIONS.md',
    'legacy-parked-review|-|-|parked-blk-a-reviews/r1.md|run|0|parked-blk-a-reviews/r1.md', 'legacy-park-patch|-|-|parked-blk-a.patch|run|0|parked-blk-a.patch',
    'saved-return|-|-|develop-result.json|run|0|develop-result.json', `other|-|-|risk-blk-a-r${BIG}.md|run|0|risk-blk-a-r${BIG}.md`,
    'other|-|-|stray.md|run|0|stray.md', 'notes|-|-|workflow-notes/w.md|run|0|workflow-notes/w.md',
  ].sort((a, b) => (a.split('|').at(-1) < b.split('|').at(-1) ? -1 : 1)).join(' ; '),
  'every other file of the state folder is a document of the run with its path as part, a round file whose round is no safe integer included');
  const sources = rows(s.storePath, 'SELECT path FROM import_source').map((r) => r.path.replace(`${s.root}/`, ''));
  ok(['gate/DISMISSED-blk-a.md', 'AMENDED-blk-a.md', 'DECISIONS.md', 'NEEDS-USER.md', 'question-blk-a.md'].every((rel) => sources.includes(`runs/run-dev/${rel}`))
    && sources.includes('runs/run-ref-refine/DISMISSED-PLAN.md')
    && countOf(s.storePath, "document WHERE title LIKE '%DISMISSED%' OR title LIKE '%AMENDED%' OR title LIKE '%DECISIONS%' OR title LIKE '%NEEDS-USER%' OR title LIKE '%question-%'") === 0,
  '...and each ledger and question file is an import source and no document');
  ok(!sources.some((path) => path.includes('/scratch/') || path.includes('/scripts/') || path.includes('/linked/') || path.includes('run-lost') || path === 'runs/loose.txt'),
    `...and no file of a left-out folder, a link, a state folder with no project or directly in runs/ is read into the store (${sources.filter((p) => p.startsWith('runs/')).join(', ')})`);
  eq(rows(s.storePath, "SELECT title, format FROM document WHERE title LIKE 'runs/run-dev/%' ORDER BY title")
    .map((d) => `${d.title.slice(d.title.lastIndexOf('.') + 1)}:${d.format}`).filter((pair, i, all) => all.indexOf(pair) === i).sort().join(','),
  'html:text,json:json,md:md,patch:patch,txt:txt', 'the format follows the extension: md, json, txt and patch, else text');
  eq(countOf(s.storePath, "document d JOIN import_source s USING (import_source_id) WHERE d.kind NOT IN ('run-record', 'journal') AND s.path <> ? || '/' || d.title", s.root), 0,
    'each document of the phase names the import source of its file, whose path is the root and its title');
  eq(countOf(s.storePath, "document WHERE kind NOT IN ('run-record', 'journal') AND (is_current <> 1 OR scope_case <> CASE WHEN round_id IS NOT NULL THEN 'round' WHEN unit_id IS NOT NULL THEN 'unit' WHEN launch_id IS NOT NULL THEN 'launch' WHEN run_id IS NOT NULL THEN 'run' ELSE 'project' END)"), 0,
    '...and is current, with the scope of its most specific set column');

  eq(documentsOf(s, 'run-ref-refine', 1).join(' ; '), 'critique|main|1||round|0|launch-1/plan-critique-1.md ; critique|main|2||round|0|launch-1/plan-critique-2.md',
    'a launch folder of a launch the run holds attaches its critiques to unit main, and the kept copy of its plan gives no document');
  eq(documentsOf(s, 'run-ref-refine').join(' ; '), 'other|-|-|launch-1/kept/notes.md|run|0|launch-1/kept/notes.md',
    '...a file in kept/ that is no copy of a plan its launch names is a document of kind other, and a ledger gives none');
  eq(documentsOf(s, 'run-ref-refine', 2).join(' ; '), [
    'critique|main|1||round|0|launch-2/plan-critique-1.md', 'plan-read|main|1||round|0|launch-2/plan-read-1.md',
    'save-output|main|1||round|0|launch-2/plan-save-1.txt',
  ].join(' ; '), 'a launch folder of a launch the run lacks gets a new launch, unit main and round, and the plan read and save output of a round join its round');
  eq(rows(s.storePath, "SELECT l.n, l.engine, l.reserve_case, l.key_secret, l.reserved_at FROM launch l JOIN run r USING (run_id) WHERE r.key = 'run-ref-refine' ORDER BY l.n")
    .map((l) => `${l.n}:${l.engine}:${l.reserve_case}:${l.key_secret}:${l.reserved_at}`).join(','), '1:refine-cycle:imported:null:null,2:refine-cycle:imported:null:null',
  '...the new launch takes the engine of its files and reserve_case imported, and so does the launch ingest wrote');
  eq(countOf(s.storePath, `launch WHERE n NOT IN (0, 1, 2, 3)`), 0, '...and the launch folder whose number is no safe integer gives no launch');
  eq(rows(s.storePath, "SELECT l.n, l.engine, l.reserve_case FROM launch l JOIN run r USING (run_id) WHERE r.key = 'run-l0-refine' ORDER BY l.n").map((l) => `${l.n}:${l.engine}:${l.reserve_case}`).join(','),
    '0:refine-cycle:imported,3:refine-cycle:imported', 'a state folder with no launch folder whose run lacks launch 0 gets a new launch 0, and the launch of its record stays');
  eq(one(s.storePath, "SELECT l.reserve_case FROM launch l JOIN run r USING (run_id) WHERE r.key = 'run-lp-refine'").reserve_case, 'unreserved', 'a launch of a run with no state folder keeps the case ingest wrote');

  eq(documentsOf(s, 'run-aud', 0).join(' ; '), [
    'audit-review|other_unit|-|x|unit|0|reviews/other_unit-x.md', 'audit-review|Unit One|-|sec-lens|unit|0|reviews/unit_one-sec_lens.md',
    'audit-review|Unit One|-|style|unit|0|reviews/unit_one-style.md',
  ].join(' ; '), 'an audit review file takes the unit whose key gives its unit part, and the review call part that gives its lens part, else the lens part as written');
  eq(one(s.storePath, "SELECT kind FROM unit WHERE key = 'other_unit'").kind, 'audit-unit', '...and a unit part no unit gives is a new audit unit');
  eq(documentsOf(s, 'run-aud').join(' ; '), [
    'audit-input|-|-|args.json|run|0|args.json', 'issue-file|-|-|issues/unit_one.md|run|0|issues/unit_one.md', 'audit-input|-|-|lens.json|run|0|lens.json',
    'audit-input|-|-|manifest.json|run|0|manifest.json', 'proposals|-|-|lens-a|run|0|proposals/lens-a.md', 'audit-input|-|-|units.json|run|0|units.json',
  ].join(' ; '), 'the audit inputs and proposals are documents of the run, and an audit issue file with no block is an issue-file document');
  eq(countOf(s.storePath, "plan WHERE name = 'runs/run-aud/issues/blocked'") + countOf(s.storePath, "document WHERE title LIKE '%blocked.md'"), 1,
    '...and an audit issue file with a block is the plan bus phase\'s plan and no document');

  eq(json(one(s.storePath, "SELECT r.key, r.run_id_arg, j.key AS project FROM run r JOIN project j USING (project_id) WHERE r.key = 'run-norec'")),
    json({ key: 'run-norec', run_id_arg: 'run-norec', project: REPO }), 'a state folder no record names gets a run of the project the map gives it, with its name as key and run_id_arg');
  eq(rows(s.storePath, "SELECT u.key, u.kind, (SELECT b.key FROM unit_block ub JOIN block b USING (block_id) WHERE ub.unit_id = u.unit_id) AS block FROM unit u JOIN launch l USING (launch_id) JOIN run r USING (run_id) WHERE r.key = 'run-norec' ORDER BY u.key")
    .map((u) => `${u.key}:${u.kind}:${u.block}`).join(','), 'loose:block:null,main:main:null,nb-one:block:nb-one,nb-one-plus-2:pass:null',
  '...a slug of a block of plans/<run key>/plan.md gets a unit with its unit_block row, a slug ending in -plus-2 a pass, another slug a block unit, and a critique the unit main');
  eq(documentsOf(s, 'run-norec', 0).join(' ; '), [
    'commit-message|loose|-||unit|0|commit-loose.txt', 'quality-review|nb-one|1||round|0|gate/quality-review-nb-one-r1.md',
    'critique|main|1||round|0|plan-critique-1.md', 'risk|nb-one-plus-2|1||round|0|risk-nb-one-plus-2-r1.md',
  ].join(' ; '), '...and each round file of that state folder is its document, the critique of a state folder no record names on unit main');
  eq(json(one(s.storePath, "SELECT l.n, l.engine, l.reserve_case FROM launch l JOIN run r USING (run_id) WHERE r.key = 'run-norec'")),
    json({ n: 0, engine: null, reserve_case: 'imported' }), '...on a new launch 0 whose engine is null, since its files are of two engines');
  eq(rows(s.storePath, "SELECT u.key, (SELECT count(*) FROM unit_block ub WHERE ub.unit_id = u.unit_id) AS n FROM unit u JOIN launch l USING (launch_id) JOIN run r USING (run_id) WHERE r.key = 'run-pair'")
    .map((u) => `${u.key}:${u.n}`).join(','), 'pb-one:0', 'a block of another project gives the unit and no unit_block row');

  eq(documentsOf(s, 'run-forms', 0).join(' ; '), [
    'investigate-acceptance|main|1||round|0|acceptance-review-r1.md', 'candidates|main|-|bold|unit|0|candidates/bold.md',
    'decide-review|main|1||round|0|decision-review-r1.md', 'decide-review|main|1|cost|round|0|decision-review-r1-cost.md',
    'decision|main|1||round|0|decision-r1.md', 'decision|main|-||unit|0|decision.md', 'determination|main|-||unit|0|DETERMINATION.md',
    'investigation|main|1||round|0|investigations/i1.md', 'lens-report|main|-|speed|unit|0|lenses/speed.md', 'decide-review|main|-||unit|0|review.md',
  ].sort((a, b) => (a.split('|').at(-1) < b.split('|').at(-1) ? -1 : 1)).join(' ; '), 'the decide, investigate and candidate forms are documents of unit main, a lens as part');
  eq(documentsOf(s, 'run-forms').join(' ; '), 'investigate-ledger|-|-|DISQUALIFIED.md|run|0|DISQUALIFIED.md ; investigate-ledger|-|-|SEARCHED.md|run|0|SEARCHED.md',
    '...and the investigate ledgers are documents of the run');
  eq(documentsOf(s, 'run-brain', 0).join(' ; '), 'variation|main|-|bold|unit|0|variations/bold/a.md ; variation|main|-|bold|unit|1|variations/bold/b.md',
    'two files of one document key count seq on in path order');
  eq(one(s.storePath, "SELECT l.engine FROM launch l JOIN run r USING (run_id) WHERE r.key = 'run-brain'").engine, 'brainstorm-cycle', '...on a new launch whose engine is the one its files name');
  eq(`${countOf(s.storePath, "launch l JOIN run r USING (run_id) WHERE r.key = 'run-empty'")} ${documentsOf(s, 'run-empty').join(',')}`, '0 notes|-|-|notes/n.md|run|0|notes/n.md',
    'a state folder with no launch folder and no round file gets no launch');
  eq(countOf(s.storePath, "run WHERE key = 'run-lost'"), 0, 'a state folder with no run and no project gets no run');

  eq(rows(s.storePath, `SELECT r.key AS run, j.key AS project, d.kind, d.part, d.scope_case FROM document d JOIN project j USING (project_id) LEFT JOIN run r ON r.run_id = d.run_id
    WHERE substr(d.title, 6, instr(substr(d.title, 6), '/') - 1) LIKE '%-notes%' ORDER BY d.part`).map((d) => `${d.run}|${d.project}|${d.kind}|${d.part}|${d.scope_case}`).join(' ; '), [
    `run-dev|${REPO}|survey-digest|run-dev-notes-2/SURVEY.md|run`, `run-dev|${REPO}|survey-answers|run-dev-notes-2/develop-blk-a-r1.md|run`,
    `run-dev|${REPO}|notes|run-dev-notes-2/plain.md|run`, `run-dev|${REPO}|notes|run-dev-notes-2/sub/deep.md|run`, `run-dev|${REPO}|survey-digest|run-dev-notes/SURVEY.md|run`,
    `run-dev|${REPO}|survey-digest|run-dev-notes-dev/SURVEY.md|run`,
    `run-ref-refine|${REPO}|survey-digest|run-ref-notes-refine/SURVEY.md|run`, `null|${OTHER}|notes|zzz-notes/a.md|project`,
  ].sort((a, b) => (a.split('|')[3] < b.split('|')[3] ? -1 : 1)).join(' ; '),
  'a notes folder <run>-notes-2, <run>-notes, <run>-notes-dev and <run>-notes-refine serve their run, with the path below runs/ as part, and a notes folder that serves no run takes the project of the map');

  const plans = rows(s.storePath, `SELECT r.key AS run, l.n, p.name, v.kind, v.rev FROM launch_plan lp JOIN launch l USING (launch_id) JOIN run r USING (run_id)
    JOIN plan p USING (plan_id) JOIN plan_revision v ON v.plan_revision_id = lp.read_revision_id ORDER BY r.key`).map((p) => `${p.run}:${p.n}:${p.name}:${p.kind}:${p.rev}`);
  eq(plans.join(','), 'run-dev:0:plans/run-dev/plan:approved:1,run-ref-refine:1:plans/ref/plan:launch-snapshot:1',
    'a refine launch reads the snapshot of its kept copy, a develop launch the newest revision, and a launch of another project gets no row');
  eq(rows(s.storePath, `SELECT l.n, i.name, d.kind, d.part, d.scope_case, d.launch_id = l.launch_id AS same FROM launch_input i JOIN launch l USING (launch_id)
    JOIN document d ON d.document_id = i.document_id ORDER BY l.n`).map((i) => `${i.n}:${i.name}:${i.kind}:${i.part}:${i.scope_case}:${i.same}`).join(','),
  '1:rubric.md:launch-input:plans/rub/rubric.md:launch:1,2:rubric.md:launch-input:plans/rub/rubric.md:launch:1',
  'a rubric that two launches name gives a launch_input row and a document in each launch, named by its base name');
  eq(countOf(s.storePath, 'import_source WHERE path = ?', `${s.root}/plans/rub/rubric.md`), 1, '...and one import_source row');

  const dump = join(tempFolder(), 'dump');
  const copy = slashed(tempFolder());
  admin.dumpStore(s.root, dump);
  const loaded = admin.loadStore(copy, dump);
  // ok rather than eq, since eq prints the entire store on every run.
  ok(allRows(loaded) === allRows(s.storePath), 'the filled store dumps and loads with equal rows in every table');
}

section('each document of a develop or refine round kind but the commit message takes the agent call that wrote it, and every other document takes none');
{
  const s = setup();
  const runs = `${s.root}/runs`;
  writeFile(s.root, 'plans/run-call/plan.md', block('blk-a'));
  const files = {
    'run-call/launch-1': ['gate/quality-review-blk-a-r1.md', 'gate/quality-review-blk-a-r2.md', 'acceptance-review-blk-a-r1.md',
      'risk-blk-a-r1.md', 'risk-blk-a-r2.md', 'risk-blk-a-r3.md', 'commit-blk-a.txt', 'PULLED-blk-a.md', 'PULLED-blk-b.md', 'SWEEP.md'],
    'run-call-refine/launch-1': ['plan-critique-1.md', 'plan-read-1.md', 'plan-save-1.txt'],
    'run-idea/launch-1': ['variations/bold/a.md'],
  };
  for (const [folder, rels] of Object.entries(files)) for (const rel of rels) writeFile(s.root, `runs/${folder}/${rel}`);
  // develop-closing blk-a runs in round 2, one past the highest develop round, and blk-b holds no round 1.
  writeRun(s.config, 'wf_call_dev', record(s.root, {
    runId: 'run-call', launchDir: `${runs}/run-call/launch-1`,
    plans: [{ id: 'blk-a', planPath: 'plans/run-call/plan.md' }, { id: 'blk-b', planPath: 'plans/run-call/plan.md' }],
  }, 'develop-cycle'), ['develop blk-a r1', 'quality blk-a r1', 'acceptance blk-a r1', 'develop-closing blk-a', 'quality blk-a r2', 'final-sweep',
    'develop blk-b r2']);
  writeRun(s.config, 'wf_call_ref', record(s.root, { runId: 'run-call', planPath: 'plans/run-call/plan.md', launchDir: `${runs}/run-call-refine/launch-1` },
    'refine-cycle'), ['plan-critic r1', 'plan-editor r1']);
  writeRun(s.config, 'wf_call_idea', record(s.root, { runId: 'run-idea', brief: 'b', launchDir: `${runs}/run-idea/launch-1` }, 'brainstorm-cycle'), ['generate:bold']);
  const run = importCli(s);
  eq(run.code, 0, `import of the call fixture exits 0 (${run.stderr.trim()})`);
  const calls = rows(s.storePath, `SELECT d.title, c.role, cu.key AS unit, co.n AS round, co.is_closing, c.launch_id = d.launch_id AS same FROM document d
    LEFT JOIN agent_call c ON c.agent_call_id = d.created_by_call_id LEFT JOIN unit cu ON cu.unit_id = c.unit_id LEFT JOIN round co ON co.round_id = c.round_id
    WHERE d.title LIKE 'runs/%'`).map((d) => `${d.title.slice('runs/'.length)}=${d.role === null ? 'none'
    : `${d.role}@${d.unit ?? '-'}/${d.round ?? '-'}${d.is_closing === 1 ? ' closing' : ''}${d.same === 1 ? '' : ' of another launch'}`}`);
  eq(calls.sort().join(' ; '), [
    'run-call/launch-1/gate/quality-review-blk-a-r1.md=quality@blk-a/1', 'run-call/launch-1/gate/quality-review-blk-a-r2.md=quality@blk-a/2 closing',
    'run-call/launch-1/acceptance-review-blk-a-r1.md=acceptance@blk-a/1', 'run-call/launch-1/risk-blk-a-r1.md=develop@blk-a/1',
    'run-call/launch-1/risk-blk-a-r2.md=develop@blk-a/2 closing', 'run-call/launch-1/PULLED-blk-a.md=develop@blk-a/1',
    'run-call/launch-1/SWEEP.md=sweep@-/-', 'run-call-refine/launch-1/plan-critique-1.md=critic@main/1', 'run-call-refine/launch-1/plan-read-1.md=critic@main/1',
    'run-call-refine/launch-1/plan-save-1.txt=editor@main/1', 'run-call/launch-1/commit-blk-a.txt=none', 'run-call/launch-1/risk-blk-a-r3.md=none',
    'run-call/launch-1/PULLED-blk-b.md=none', 'run-idea/launch-1/variations/bold/a.md=none',
  ].sort().join(' ; '), 'each round kind takes the call of its role in its unit and round, the closing risk file the call of develop-closing, a pulled list the '
    + 'develop call of its unit\'s round 1 and the sweep report the launch\'s sweep call, and a commit message, a round no label names, a unit with no '
    + 'round 1 and a brainstorm variation take none');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a root with an empty runs folder, an empty state folder and an empty notes folder writes no row of the phase');
{
  const s = setup();
  mkdirSync(join(s.root, 'runs', 'run-blank'), { recursive: true });
  mkdirSync(join(s.root, 'runs', 'run-blank-notes'), { recursive: true });
  writeFile(s.root, admin.IMPORT_MAP_FILE, json({ runs: { 'run-blank*': REPO } }));
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  ok(['read: state folder: 1', 'read: launch place: 1', 'read: notes folder: 1', 'written: run from a state folder: 1', 'written: launch from a launch place: 0'].every((line) => run.lines.includes(line)),
    `...reads both folders and adds only the run the map names (${run.lines.filter((line) => /state folder|launch place|notes folder/.test(line)).join(' | ')})`);
  eq(`${countOf(s.storePath, 'launch')} ${countOf(s.storePath, 'document')}`, '0 0', '...with no launch and no document');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a record-named state folder whose name ends in -notes is a state folder, and a file that is no UTF-8 text or a plan path no row takes is listed');
{
  const s = setup();
  const notText = 'run folder file or launch input that is no UTF-8 text';
  const unheld = 'file of a launch plan path that is no launch input and no plan the store holds';
  writeFile(s.root, 'runs/release-notes/gate/quality-review-blk-n-r1.md');
  writeFile(s.root, 'runs/release-notes-notes-2/SURVEY.md');
  mkdirSync(join(s.root, 'inputs'), { recursive: true });
  writeFileSync(join(s.root, 'runs', 'release-notes', 'image.bin'), Buffer.from([0xff, 0xfe, 0x00, 0x80]));
  writeFileSync(join(s.root, 'inputs', 'data.bin'), Buffer.from([0xc3, 0x28]));
  writeFile(s.root, 'inputs/plan.md', block('out-one'));
  writeFile(s.root, 'inputs/rubric.md', '# Rubric\n');
  writeFile(s.root, 'plans/held/plan.md', block('held-one'));
  writeRun(s.config, 'wf_held', record(s.root, { runId: 'run-held', planPath: 'plans/held/plan.md' }, 'refine-cycle'));
  writeRun(s.config, 'wf_rn', record(s.root, { runId: 'release-notes', plans: [{ id: 'blk-n', planPath: 'plans/gone/plan.md' }] }, 'develop-cycle'), ['develop blk-n r1']);
  writeRun(s.config, 'wf_bin', record(s.root, { runId: 'run-bin', planPath: 'inputs/data.bin' }, 'refine-cycle'));
  writeRun(s.config, 'wf_out', record(s.root, { runId: 'run-out', planPath: 'inputs/plan.md' }, 'refine-cycle'));
  writeRun(s.config, 'wf_rub', record(s.root, { runId: 'run-rubric', planPath: 'inputs/rubric.md' }, 'refine-cycle'));
  writeRun(s.config, 'wf_miss', record(s.root, { runId: 'run-miss', planPath: 'inputs/gone.md' }, 'refine-cycle'));
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  ok(['read: state folder: 1', 'read: notes folder: 1', 'written: run from a state folder: 0'].every((line) => run.lines.includes(line)),
    `...reads the folder a record names as a state folder (${run.lines.filter((line) => /state folder|notes folder/.test(line)).join(' | ')})`);
  eq(documentsOf(s, 'release-notes', 0).join(' ; '), 'quality-review|blk-n|1||round|0|gate/quality-review-blk-n-r1.md', '...whose round file attaches to the unit and round ingest wrote');
  eq(rows(s.storePath, "SELECT d.part FROM document d JOIN run r USING (run_id) WHERE r.key = 'release-notes' AND d.kind = 'survey-digest'").map((d) => d.part).join(','),
    'release-notes-notes-2/SURVEY.md', '...and whose notes folder serves its run');
  ok(run.lines.includes(`left out: ${notText}: 2`) && run.lines.includes(`left out: ${s.root}/runs/release-notes/image.bin: ${notText}`)
    && run.lines.some((line) => line.startsWith('left out: ') && line.endsWith(`inputs/data.bin: ${notText}`)),
  `a run folder file and a launch input that are no UTF-8 text are counted and listed (${run.lines.filter((line) => line.includes('UTF-8')).join(' | ')})`);
  eq(countOf(s.storePath, "import_source WHERE path LIKE '%.bin'") + countOf(s.storePath, "document WHERE title LIKE '%.bin'") + countOf(s.storePath, 'launch_input l JOIN document d USING (document_id) WHERE d.part LIKE ?', '%data.bin'), 0,
    '...and give no import source, document or launch input');
  ok(run.lines.includes(`left out: ${unheld}: 1`) && run.lines.some((line) => line.startsWith('left out: ') && line.endsWith(`inputs/plan.md: ${unheld}`)),
    `a launch plan path whose file holds a block of no plan the store holds is counted and listed once, and a held plan, a rubric, a missing file and a file that is no text are not (${run.lines.filter((line) => line.includes(unheld)).join(' | ')})`);
  eq(`${countOf(s.storePath, 'launch_input')} ${countOf(s.storePath, 'launch_plan')}`, '1 1', '...while the rubric gives its launch_input row and the held plan its launch_plan row');
  eq(run.lines.filter((line) => line.startsWith(`left out: ${s.root}/`)).map((line) => line.slice(`left out: ${s.root}/`.length)).sort().join(' ; '), [
    `inputs/data.bin: ${notText}`, 'inputs/gone.md: launch input file that is missing', `inputs/plan.md: ${unheld}`, `runs/release-notes/image.bin: ${notText}`,
  ].join(' ; '), '...and the report lists each file it leaves out once, with its one reason');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a notes folder that a record names in args.notes.dir serves that record\'s run, and a launch input outside the root or of a record with no run is reported');
{
  const s = setup();
  const runs = `${s.root}/runs`;
  const far = slashed(realpathSync(tempFolder()));
  const noRun = 'file of a launch plan path that only records with no workflow run name';
  const notes = (dir) => ({ dir, survey: `${s.root}/EXIT-SURVEY.md` });
  writeFile(s.root, 'runs/run-x-notes/SURVEY.md');
  writeFile(s.root, 'runs/run-y-fix-notes/SURVEY.md');
  writeFile(s.root, 'runs/run-x-notes-3/SURVEY.md');
  writeFile(s.root, 'inputs/np-rubric.md', '# Rubric of a run with no project\n');
  writeFile(far, 'far-rubric.md', '# Rubric outside the root\n');
  writeRun(s.config, 'wf_xd', record(s.root, { runId: 'run-x' }, 'develop-cycle'));
  writeRun(s.config, 'wf_xr', record(s.root, { runId: 'run-x', notes: notes(`${runs}/run-x-notes`) }, 'refine-cycle'));
  // A record with no project gives no run, and its key sorts before run-x-refine.
  writeRun(s.config, 'wf_xa', record(s.root, { runId: 'run-a', notes: notes(`${runs}/run-x-notes`) }, 'develop-cycle', 'E:/repos/none'));
  // A record on Windows may spell the folder with backslashes, and the engines accept a trailing slash.
  const yNotes = process.platform === 'win32' ? `${runs}/run-y-fix-notes/`.replace(/\//g, '\\') : `${runs}/run-y-fix-notes/`;
  writeRun(s.config, 'wf_yd', record(s.root, { runId: 'run-y', notes: notes(yNotes) }, 'develop-cycle'));
  writeRun(s.config, 'wf_np', record(s.root, { runId: 'run-np', planPath: 'inputs/np-rubric.md', notes: notes(` ${runs}/run-x-notes-3`) }, 'refine-cycle', 'E:/repos/none'));
  writeRun(s.config, 'wf_far', record(s.root, { runId: 'run-far', planPath: `${far}/far-rubric.md` }, 'refine-cycle'));
  // The engines refuse a relative notes dir, so the import ties no folder to one, even with the root as working folder.
  writeRun(s.config, 'wf_rel', record(s.root, { runId: 'run-rel', notes: notes('runs/run-x-notes-3') }, 'develop-cycle'));
  const run = importCli(s, s.root);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(rows(s.storePath, `SELECT d.part, r.key FROM document d LEFT JOIN run r USING (run_id) WHERE d.kind = 'survey-digest' ORDER BY d.part`).map((d) => `${d.part}:${d.key}`).join(','),
    'run-x-notes/SURVEY.md:run-x-refine,run-y-fix-notes/SURVEY.md:run-y',
    'a refine notes folder <runId>-notes and a develop notes folder <runId>-fix-notes go to the first held run whose record names them, not to the run their name serves');
  ok(run.lines.includes(`left out: ${runs}/run-x-notes-3: notes folder with no run and no project, 1 file`),
    `...a notes folder named by a record with no run takes no run its name serves, and a relative notes dir names no folder (${run.lines.filter((line) => line.includes('notes folder')).join(' | ')})`);
  ok(run.lines.includes(`left out: ${noRun}: 1`) && run.lines.includes(`left out: ${s.root}/inputs/np-rubric.md: ${noRun}`),
    `a launch input that only a record with no workflow run names is counted and listed (${run.lines.filter((line) => line.includes(noRun)).join(' | ')})`);
  eq(json(one(s.storePath, 'SELECT i.name, d.part, d.title FROM launch_input i JOIN document d USING (document_id)')),
    json({ name: 'far-rubric.md', part: `${far}/far-rubric.md`, title: `${far}/far-rubric.md` }),
    'a launch input outside the root keeps its absolute path as part and title, and is the only launch_input row');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a file the phase cannot read refuses the import before its first write');
{
  const s = setup();
  const file = join(s.root, 'runs', 'run-x', 'locked.md');
  writeFile(s.root, 'plans/p/plan.md', block('p1'));
  writeFile(s.root, 'runs/run-x/locked.md');
  const denied = process.platform === 'win32'
    ? spawnSync('icacls', [file, '/deny', `${userInfo().username}:(R)`], { encoding: 'utf8' }).status === 0
    : process.getuid?.() !== 0 && (chmodSync(file, 0o000), true);
  if (!denied) {
    console.log('      note: the file could not be made unreadable, so the case is skipped');
  } else {
    const run = importCli(s);
    if (process.platform === 'win32') spawnSync('icacls', [file, '/remove:d', userInfo().username]);
    else chmodSync(file, 0o644);
    eq(run.code, 1, 'import of a root with an unreadable run folder file exits 1');
    ok(run.stderr.startsWith(`store-admin: The file ${slashed(file)} cannot be read, and the import wrote nothing: `) && run.stderr.trim().split('\n').length === 1,
      `...with one line that names the file and the cause (${run.stderr.trim()})`);
    eq(countOf(s.storePath, 'plan') + countOf(s.storePath, 'import_source') + countOf(s.storePath, 'project'), 0, '...and writes nothing');
  }
}

section('a failure in the run folder phase names it and the committed phases, and the phase writes nothing');
{
  const s = setup();
  writeFile(s.root, 'runs/run-f-refine/launch-1/plan-critique-1.md');
  writeRun(s.config, 'wf_f', record(s.root, { runId: 'run-f', launchDir: `${s.root}/runs/run-f-refine/launch-1` }, 'refine-cycle'), ['plan-critic r1']);
  raw(s.storePath, (db) => db.exec("CREATE TRIGGER test_refusal BEFORE INSERT ON document WHEN NEW.kind = 'critique' BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"));
  const run = importCli(s);
  eq(run.code, 1, 'a failure in the run folder phase exits 1');
  ok(run.stderr.startsWith('store-admin: The import failed in the run folder phase after the plan bus and ingest phases committed, so the store holds part of the import.')
    && run.stderr.includes('refused by the test'), `...with one line that names the phase and the committed phases (${run.stderr.trim()})`);
  eq(`${countOf(s.storePath, 'workflow_run')} ${countOf(s.storePath, 'round')} ${countOf(s.storePath, "launch WHERE reserve_case = 'imported'")}`, '1 1 0',
    '...and the rows of ingest stay while the phase writes none');
}

section('a refine state folder no record names stores its runId without the refine suffix as run_id_arg');
{
  const s = setup();
  writeFile(s.root, 'runs/run-nr-refine/launch-1/plan-critique-1.md');
  writeFile(s.root, 'runs/run-nr-refine/launch-2/plan-critique-1.md');
  writeFile(s.root, 'runs/run-nd-refine/gate/quality-review-x-r1.md');
  writeFile(s.root, 'runs/run-ns/plan-critique-1.md');
  writeFile(s.root, 'runs/run-nm-refine/plan-critique-1.md');
  writeFile(s.root, 'runs/run-nm-refine/risk-x-r1.md');
  writeFile(s.root, 'runs/-refine/plan-critique-1.md');
  writeFile(s.root, admin.IMPORT_MAP_FILE, json({ runs: { 'run-n*': REPO, '-refine': REPO } }));
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(rows(s.storePath, 'SELECT key, run_id_arg FROM run ORDER BY key').map((r) => `${r.key}=${r.run_id_arg}`).join(','),
    '-refine=-refine,run-nd-refine=run-nd-refine,run-nm-refine=run-nm-refine,run-nr-refine=run-nr,run-ns=run-ns',
    'a folder whose launches hold refine files only drops the suffix, and a develop, mixed or unsuffixed folder and the bare suffix keep the folder name');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a record and an import that spell the root two ways, through a link and its real path, keep the kept copy out of the documents and tie the notes folder to its run');
for (const linkIn of ['record', 'import']) {
  const s = setup();
  const link = slashed(join(tempFolder(), 'link'));
  const recordRoot = linkIn === 'record' ? link : s.root;
  let linked = true;
  try { symlinkSync(s.root, link, 'junction'); } catch { linked = false; }
  if (linked) {
    writeFile(s.root, 'plans/ref/plan.md', block('r1'));
    writeFile(s.root, 'runs/run-ref-refine/launch-1/kept/plan.md', block('r1'));
    writeFile(s.root, 'runs/run-ref-refine/launch-1/plan-critique-1.md');
    writeFile(s.root, 'runs/free-notes/SURVEY.md');
    writeRun(s.config, 'wf_ref', record(recordRoot, {
      runId: 'run-ref', planPath: 'plans/ref/plan.md', launchDir: `${recordRoot}/runs/run-ref-refine/launch-1`,
      notes: { dir: `${recordRoot}/runs/free-notes`, survey: `${recordRoot}/EXIT-SURVEY.md` },
    }, 'refine-cycle'), ['plan-critic r1']);
    const run = importCli(linkIn === 'import' ? { ...s, root: link } : s);
    eq(run.code, 0, `with the link in the ${linkIn}, import exits 0 (${run.stderr.trim()})`);
    eq(`${documentsOf(s, 'run-ref-refine', 1).join(' ; ')} / ${documentsOf(s, 'run-ref-refine').join(' ; ')}`, 'critique|main|1||round|0|launch-1/plan-critique-1.md / ',
      '...the kept copy gives no document of kind other');
    eq(countOf(s.storePath, "plan_revision WHERE kind = 'launch-snapshot'"), 1, '...and is the one snapshot revision of its plan');
    eq(rows(s.storePath, "SELECT r.key FROM document d JOIN run r USING (run_id) WHERE d.kind = 'survey-digest'").map((r) => r.key).join(','), 'run-ref-refine',
      '...the notes folder serves its run');
    eq(checkText(s.root), '', '...and the store passes check');
  } else {
    ok(true, 'this platform lets the test make no link, so the case is skipped');
  }
}

section('on a platform that folds case, a state folder whose name differs in case from the key of its run attaches to that run');
if (FOLDS) {
  const s = setup();
  writeFile(s.root, 'runs/run-case-refine/plan-critique-2.md');
  writeRun(s.config, 'wf_case', record(s.root, { runId: 'Run-Case' }, 'refine-cycle'), ['plan-critic r1']);
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(rows(s.storePath, 'SELECT key FROM run').map((r) => r.key).join(','), 'Run-Case-refine', '...and adds no run for the folder');
  eq(json(one(s.storePath, "SELECT r.key, l.n, o.n AS round FROM document d JOIN launch l ON l.launch_id = d.launch_id JOIN run r ON r.run_id = l.run_id JOIN round o ON o.round_id = d.round_id WHERE d.kind = 'critique'")),
    json({ key: 'Run-Case-refine', n: 0, round: 2 }), '...and the critique goes to launch 0 of the run its record wrote');
  eq(checkText(s.root), '', '...and the store passes check');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
