// tools/store-admin.mjs import with tools/store-import.mjs: the ledger phase, which reads the declined-findings ledgers,
// decision logs, amendment files and question files of each state folder into rows, and whose link step links the
// writers, closing rounds and held blocks of the entries and the entries each unit pulled. Every state root, store and
// host config folder is built under os.tmpdir() by the test, and no real state file or runtime record is read.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const settings = await load('tools/project-settings.mjs');
const slug = await load('workflows/shared/slug.mjs');

const T = 1_790_000_000_000;
const REPO = 'E:/repos/app';
const FOLDS = foldsCase(process.platform);
const EM = '\u2014';
const BIG = '99999999999999999999';
// Built from its code point, since the character itself is invisible in an editor.
const BOM = String.fromCharCode(0xfeff);
const tempRoots = [];

const json = (value) => JSON.stringify(value);
const iso = (offsetMs) => new Date(T + offsetMs).toISOString();
const slashed = (path) => path.replace(/\\/g, '/');

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-ledgers-'));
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

/** Writes one runtime run: its record, and a journal with a started and a result line per label. */
function writeRun(config, wfId, root, args, workflowName, labels) {
  const session = join(config, 'projects', 'proj', 'sess');
  const folder = join(session, 'subagents', 'workflows', wfId);
  const agents = labels.map((label, i) => ({ id: `${wfId}-a${i + 1}`, index: i + 1, label }));
  const progress = agents.map((agent) => ({
    type: 'workflow_agent', index: agent.index, label: agent.label, model: 'claude-opus-5-5', state: 'done',
    agentId: agent.id, startedAt: T, queuedAt: T, durationMs: 4000, tokens: 9000, toolCalls: 3,
  }));
  const record = {
    timestamp: iso(600_000), taskId: 't', script: 'engine text', workflowName, status: 'completed', startTime: T,
    durationMs: 600_000, logs: [], result: { status: 'done' }, args: { root, target: { repo: REPO }, ...args }, runId: wfId, workflowProgress: progress,
  };
  mkdirSync(join(session, 'workflows'), { recursive: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(session, 'workflows', `${wfId}.json`), json(record));
  const journal = agents.flatMap((agent) => [
    { type: 'started', agentId: agent.id, label: agent.label, phase: 'Run' },
    { type: 'result', agentId: agent.id, result: { answer: agent.label } },
  ]);
  writeFileSync(join(folder, 'journal.jsonl'), journal.map((line) => `${json(line)}\n`).join(''));
}

const fixBlock = (id, title, entries) => `## Plan: ${id} - ${title}\nmode: fix\ngate: green\nstatus: todo\n\nBody of ${id}.\n\n${entries}`;
const entry = (id, text = '') => `### [${id}] Title of ${id}\n- id: ${id}\n- status: open\n- category: correctness\n- decision: ACTIONABLE\n\n**What:** A what.${text ? `\n\n${text}` : ''}\n\n`;
const dismissed = (place, gist, mark) => `${place} ${EM} ${gist} ${EM} ${mark}`;

const DEV_DISMISSED = [
  dismissed('tools/a.mjs:12', 'gist one', 'SKIPPED: not real.'),
  dismissed('tools/a.mjs:3-9', 'range gist', 'SKIPPED: LATER: tools/b.mjs:4'),
  dismissed('tools/c.mjs:5', 'spec gist', `SKIPPED: SPEC: tools/plan.md:40 says ${EM} so`),
  dismissed('every caller of run()', 'class gist', 'ESCALATED: default taken.'),
  dismissed('tools/d.mjs', 'the ESCALATED: flag gist', 'SKIPPED: fine.'),
  dismissed('tools/e.mjs:1', 'same gist', 'SKIPPED: first.'),
  dismissed('tools/e.mjs:1', 'same gist', 'SKIPPED: ESCALATED: second.'),
  `RETIRED launch 1: ${dismissed('tools/f.mjs:2', 'retired gist', 'SKIPPED: old.')}`,
  dismissed('tools/f.mjs:2', 'retired gist', 'SKIPPED: old.'),
  `RETIRED launch 7: ${dismissed('tools/g.mjs:1', 'g gist', 'SKIPPED: x.')}`,
  'tools/a.mjs:12 - dash gist - SKIPPED: x',
  '# A heading',
  '',
  dismissed('tools/a.mjs:12', 'gist one', 'SKIPPED: not real.'),
  dismissed('- tools/h.mjs:4', 'list gist', 'SKIPPED: listed.'),
  dismissed('- ', 'markerless gist', 'SKIPPED: z.'),
].join('\n');
const AMENDED = [
  `# AMENDED ${EM} blk-a`, '', 'Stray text before.', '',
  '## Plan amendment: blk-a r1, launch 1', '', '**Clause overridden:** "the quoted clause"', '', `**Defect:** tools/x.mjs:12 ${EM} why it is real`, '',
  '### A sub heading', '', 'More defect text.', '', '**Built instead:** the built text', '',
  '## RETIRED launch 1: Plan amendment: blk-a r2, launch 1', '', '- Defect: tools/y.mjs:3 why', '- Built instead: z', '',
  '## Plan amendment: blk-a r1, launch 5', '', '**Defect:** tools/z.mjs:1 why', '',
  '## Plan amendment: blk-p r1, launch 1', '', '**Plan clause:** the clause', '**Clause:** a second clause', '',
  '## Plan amendment: blk-q r1, launch 1', '', '**Clause:** a fenced clause', '```', 'Defect: tools/w.mjs:9 code', '```', '',
  '## Plan amendment: blk-a r2, launch 1', '', '### Plan clause overridden (verbatim)', '', 'the clause', '', '**The defect.** `tools/v.mjs:8` why', '',
  '### What was built instead', '', 'the built text', '',
  '## AMENDED notes', '', 'Defect: see the review', '',
].join('\n');
const DECISIONS = [
  'Stray line before any record.',
  `FOCUSED blk-a: tools/a.mjs:1 ${EM} changed ${EM} why`,
  '- AMEND pointer: blk-a r1, launch 1, defect tools/x.mjs:12, AMENDED-blk-a.md',
  'RETIRED launch 1: AMENDMENT POINTER blk-a r2, launch 1, tools/y.mjs:3, AMENDED-blk-a.md',
  '- RETIRED launch 1: AMENDMENT POINTER blk-a r3, launch 1, tools/z.mjs:4, AMENDED-blk-a.md',
  'ESCALATED blk-a r1: the default', '- Options: one, two', '- Default taken: one', '```bash', '# run the gate', 'blk-a r3 in a fence', '```', '',
  '## A heading record', 'Its text.',
  'blk-a r2 picked the cheap path',
  `ESCALATED blk-a r1, launch 1: tools/q.mjs:2 ${EM} the default. Backlog entry k-closed.`,
  `ESCALATED blk-a r1, launch 9: tools/q.mjs:3 ${EM} a launch the run lacks. Backlog entry k-closed.`,
].join('\n');
const REFINE_QUESTIONS = [
  '## launch 1 r1 critic', '', 'A critic question?', '',
  '## launch 1 r1 editor', '', 'An editor question?', '',
  '## launch 1 r1 answer, by the operator, 2026-12-01', '', 'The answer.', '',
  '## launch 1 r2 critic', '', 'A later question?', '',
  '## launch 1 r9 answer', '', 'An answer to nothing.', '',
  '## r1 critic', '', 'An old critic question?', '',
].join('\n');

/**
 * The main fixture: a develop run with a launch folder whose unit blk-a has rounds 1 and 2 and whose pass holds blk-p, a
 * refine run, a develop run with no launch folder, an audit run, a state folder with no run, and backlog files of
 * every writer form with the closing and hold lines and the pulled lists the link step reads.
 */
function mainFixture() {
  const s = setup();
  const runs = `${s.root}/runs`;
  const backlog = `backlog/${settings.projectName(REPO, FOLDS)}`;
  writeFile(s.root, 'plans/run-dev/plan.md', `${block('blk-a')}${block('blk-p')}${block('blk-q')}`);
  writeFile(s.root, 'plans/ref/plan.md', block('r1'));
  writeFile(s.root, `${backlog}/w-key.md`, fixBlock('wk', 'backlog from block blk-a of run run-dev', [
    entry('k-closed', '**Closed by:** block blk-a r2 of run run-dev. Confirm the fix.'),
    entry('k-prose', '**Closed:** fixed by hand in a later commit.'),
    entry('k-noround', '**Closed by:** block blk-a r9 of run run-dev. Confirm the fix.'),
    entry('k-big', `**Closed by:** block blk-a r${BIG} of run run-dev. Confirm the fix.`),
    entry('k-parked', '**Parked with:** block blk-p, on its branch.'),
    entry('k-nowhere', '**Parked with:** block nowhere'),
    entry('dup-id'),
  ].join('')));
  writeFile(s.root, `${backlog}/w-pass.md`, fixBlock('wp', 'backlog from block blk-p of run run-dev', entry('p-one') + entry('dup-id')));
  writeFile(s.root, `${backlog}/w-gone.md`, fixBlock('wg', 'backlog from block blk-x of run hand-1203', entry('g-one')));
  writeFile(s.root, `${backlog}/free.md`, fixBlock('fr', 'loose findings', entry('f-one')));
  // A pulled id names its backlog file: a-old.md keeps the bare key of bl-alpha-1, and two bl-twice.md files hold bl-twice-1.
  writeFile(s.root, `${backlog}/a-old.md`, fixBlock('ao', 'loose findings', entry('bl-alpha-1')));
  writeFile(s.root, `${backlog}/bl-alpha.md`, fixBlock('ba', 'loose findings', entry('bl-alpha-1') + entry('bl-alpha-2')));
  writeFile(s.root, `${backlog}/bl-twice.md`, fixBlock('bt', 'loose findings', entry('bl-twice-1')));
  writeFile(s.root, 'backlog/other/bl-twice.md', fixBlock('bo', 'loose findings', entry('bl-twice-1')));
  writeFile(s.root, 'import-map.json', json({ plans: { 'backlog/other/bl-twice': REPO } }));
  writeFile(s.root, 'runs/run-aud/issues/unit_one.md', `---\nunit: Unit One\n---\n\n${fixBlock('unit-one', 'Issues of unit one', entry('a-one'))}`);
  writeFile(s.root, 'runs/run-aud/issues/gone.md', `---\nunit: Gone Unit\n---\n\n${fixBlock('gone-unit', 'Issues of gone unit', entry('a-two'))}`);

  writeFile(s.root, 'runs/run-dev/launch-1/PULLED-blk-a.md', `${BOM}bl-alpha-1\nnot an id!\n\nno-such-entry-1\nbl-twice-1\nbl-alpha-1\nbl-alpha-2\nk-closed\n`);
  writeFile(s.root, 'runs/run-dev/gate/DISMISSED-blk-a.md', `${DEV_DISMISSED}\n`);
  writeFile(s.root, 'runs/run-dev/gate/DISMISSED-nounit.md', `${dismissed('x.mjs:1', 'g', 'SKIPPED: y')}\n`);
  writeFile(s.root, 'runs/run-dev/gate/DISMISSED-pass-plus-2.md', `${dismissed('y.mjs:1', 'g', 'SKIPPED: y')}\n`);
  writeFile(s.root, 'runs/run-dev/AMENDED-blk-a.md', AMENDED);
  writeFile(s.root, 'runs/run-dev/DECISIONS.md', `${DECISIONS}\n`);
  writeFile(s.root, 'runs/run-dev/NEEDS-USER.md', 'Intro text.\n\n## Parked block: blk-a\n\nParked.\n\n## Test observation: slow\n\nSlow.\n');
  writeFile(s.root, 'runs/run-dev/question-blk-a.md', '## Question: blk-a r1, launch 1\n\nShould we?\n');
  writeFile(s.root, 'runs/run-ref-refine/launch-1/plan-critique-1.md', 'Critique.\n');
  writeFile(s.root, 'runs/run-ref-refine/DISMISSED-PLAN.md', [
    'r1 - a gap - DECLINED: out of scope', 'r1 - a part - PART-DROPPED: later', 'r1 - a ruling - USER-RULED: the owner says so',
    'nope - g - DECLINED: x', 'a bad line',
  ].join('\n'));
  writeFile(s.root, 'runs/run-ref-refine/NEEDS-USER.md', REFINE_QUESTIONS);
  writeFile(s.root, 'runs/run-l0/AMENDED-blk-a.md', `## Plan amendment: blk-a r1\n\n**Defect:** ./tools/q.mjs:7 why\n`);
  writeFile(s.root, 'runs/run-lost/DECISIONS.md', 'FOCUSED x: y\n');

  writeRun(s.config, 'wf_dev', s.root, {
    runId: 'run-dev', launchDir: `${runs}/run-dev/launch-1`,
    plans: [
      { id: 'blk-a', planPath: 'plans/run-dev/plan.md' },
      { id: 'pass-plus-2', blocks: [{ id: 'blk-p', planPath: 'plans/run-dev/plan.md' }, { id: 'blk-q', planPath: 'plans/run-dev/plan.md' }] },
      { id: 'pair-plus-3', blocks: [{ id: 'blk-q', planPath: 'plans/run-dev/plan.md' }] },
    ],
  }, 'develop-cycle', ['develop blk-a r1', 'develop blk-a r2', 'develop pass-plus-2 r1', 'develop pair-plus-3 r1']);
  writeRun(s.config, 'wf_ref', s.root, { runId: 'run-ref', planPath: 'plans/ref/plan.md', launchDir: `${runs}/run-ref-refine/launch-1` }, 'refine-cycle', ['plan-critic r1', 'plan-critic r2']);
  writeRun(s.config, 'wf_l0', s.root, { runId: 'run-l0', plans: [{ id: 'blk-a', planPath: 'plans/run-dev/plan.md' }] }, 'develop-cycle', ['develop blk-a r1']);
  writeRun(s.config, 'wf_aud', s.root, { runId: 'run-aud', units: [{ id: 'Unit One' }] }, 'audit', ['review:Unit One/sec']);
  return s;
}

/** The dismissal rows of a run as `kind|domain|file_path|line_from|line_to|place_class|gist|reason|cited_path|cited_line|retired n|block key`. */
function dismissalsOf(s, runKey) {
  return rows(s.storePath, `SELECT d.kind, d.domain, d.file_path, d.line_from, d.line_to, d.place_class, d.gist, d.reason, d.cited_path, d.cited_line,
      l.n AS retired, b.key AS block FROM dismissal d JOIN run r ON r.run_id = d.run_id LEFT JOIN launch l ON l.launch_id = d.retired_at_launch_id
      LEFT JOIN block b ON b.block_id = d.block_id WHERE r.key = ? ORDER BY d.dismissal_id`, runKey)
    .map((d) => [d.kind, d.domain, d.file_path, d.line_from, d.line_to, d.place_class, d.gist, d.reason, d.cited_path, d.cited_line, d.retired, d.block].join('|'));
}

/** The amendment rows of a run as `round_case|unit key|round n|block key|clause|defect path|defect line|defect part|built|retired n|body start`. */
function amendmentsOf(s, runKey) {
  return rows(s.storePath, `SELECT a.round_case, u.key AS unit, o.n AS round, b.key AS block, c.text AS clause, a.defect_path, a.defect_line,
      w.text AS why, t.text AS built, l.n AS retired, y.text AS body FROM amendment a JOIN run r ON r.run_id = a.run_id
      LEFT JOIN unit u ON u.unit_id = a.unit_id LEFT JOIN round o ON o.round_id = a.round_id LEFT JOIN block b ON b.block_id = a.block_id
      LEFT JOIN document_body c ON c.body_id = a.clause_body_id LEFT JOIN document_body w ON w.body_id = a.defect_why_body_id
      LEFT JOIN document_body t ON t.body_id = a.built_body_id LEFT JOIN launch l ON l.launch_id = a.retired_at_launch_id
      JOIN document_body y ON y.body_id = a.body_id WHERE r.key = ? ORDER BY a.source_ordinal`, runKey)
    .map((a) => [a.round_case, a.unit, a.round, a.block, a.clause, a.defect_path, a.defect_line, a.why, a.built, a.retired, a.body.split('\n')[0]].join('|'));
}

if ([admin, settings].some((module) => module.loadError)) {
  ok(false, `the import tools load (${[admin, settings].find((module) => module.loadError).loadError.message})`);
} else {

section('import reads each ledger and question file into rows, links the entries, and the store passes check');
{
  const s = mainFixture();
  const run = importCli(s);
  const { lines } = run;
  const dev = `${s.root}/runs/run-dev`;
  eq(run.code, 0, `import of the ledger fixture exits 0 (${run.stderr.trim()})`);
  eq(checkText(s.root), '', 'the filled store passes check');

  eq(dismissalsOf(s, 'run-dev').join('\n'), [
    'skipped|develop|tools/a.mjs|12|||gist one|not real.||||blk-a',
    'later|develop|tools/a.mjs|3|9||range gist|tools/b.mjs:4|tools/b.mjs|4||blk-a',
    `legacy-spec|develop|tools/c.mjs|5|||spec gist|tools/plan.md:40 says ${EM} so|tools/plan.md|40||blk-a`,
    'escalated|develop||||every caller of run()|class gist|default taken.||||blk-a',
    'skipped|develop|tools/d.mjs||||the ESCALATED: flag gist|fine.||||blk-a',
    'skipped|develop|tools/e.mjs|1|||same gist|first.||||blk-a',
    'escalated|develop|tools/e.mjs|1|||same gist|second.||||blk-a',
    'skipped|develop|tools/f.mjs|2|||retired gist|old.|||1|blk-a',
    'skipped|develop|tools/f.mjs|2|||retired gist|old.||||blk-a',
    'skipped|develop|tools/g.mjs|1|||g gist|x.||||blk-a',
    'skipped|develop|tools/h.mjs|4|||list gist|listed.||||blk-a',
    'skipped|develop|x.mjs|1|||g|y||||', 'skipped|develop|y.mjs|1|||g|y||||',
  ].join('\n'),
  'a develop ledger line gives one row: its place as a file with lines or a class, a list item\'s place after its marker, the gist up to the first separator before a mark, the longest mark as its kind, a LATER or SPEC reason\'s cited place, and the one member block of the units its slug names, none for no unit or two members');
  ok(lines.includes('unfit: retired mark that names a launch its run lacks: 1') && lines.includes(`unfit: ${dev}/gate/DISMISSED-blk-a.md: line 10: RETIRED launch 7: retired mark that names a launch its run lacks`),
    `...a retired mark whose launch the run lacks leaves retired_at_launch_id null and is counted and listed (${lines.filter((line) => line.includes('retired mark')).join(' | ')})`);
  for (const line of [
    `unfit: ${dev}/gate/DISMISSED-blk-a.md: line 11: a line that fits no form of a develop ledger line`,
    `unfit: ${dev}/gate/DISMISSED-blk-a.md: line 12: a line that fits no form of a develop ledger line`,
    `unfit: ${dev}/gate/DISMISSED-blk-a.md: line 16: a line that fits no form of a develop ledger line`,
    'unfit: ledger record whose content key a row of its run holds: 1',
  ]) ok(lines.includes(line), `...a line with ' - ' separators, a heading and a list marker with no place are listed as unfit, and a repeated line is counted as a repeated record: "${line}"`);

  eq(dismissalsOf(s, 'run-ref-refine').join('\n'), [
    'declined|refine|||||a gap|out of scope||||r1', 'part-dropped|refine|||||a part|later||||r1',
    'user-ruled|refine|||||a ruling|the owner says so||||r1', 'declined|refine|||||g|x||||',
  ].join('\n'), 'a refine ledger line gives its kind and domain refine, with the block of its key in the plan the run\'s record names in args.planPath, else none');
  ok(lines.includes(`unfit: ${s.root}/runs/run-ref-refine/DISMISSED-PLAN.md: line 5: a line that fits no form of a refine ledger line`), '...and a line of no refine form is listed as unfit');

  const decisions = rows(s.storePath, `SELECT d.kind, u.key AS unit, o.n AS round, k.key AS block, e.key AS entry, l.n AS retired, b.text FROM decision d
    JOIN run r ON r.run_id = d.run_id LEFT JOIN unit u ON u.unit_id = d.unit_id LEFT JOIN round o ON o.round_id = d.round_id
    LEFT JOIN block k ON k.block_id = d.block_id LEFT JOIN entry e ON e.entry_id = d.entry_id
    LEFT JOIN launch l ON l.launch_id = d.retired_at_launch_id JOIN document_body b ON b.body_id = d.what_body_id WHERE r.key = 'run-dev' ORDER BY d.source_ordinal`);
  eq(decisions.map((d) => `${d.kind}|${d.retired}|${d.unit}|${d.round}|${d.block}|${d.entry}`).join(','),
    'focused|null|null|null|null|null,amend-pointer|null|blk-a|1|blk-a|null,amendment-pointer|1|blk-a|2|blk-a|null,amendment-pointer|1|blk-a|null|blk-a|null,'
    + 'escalated|null|null|null|null|null,heading|null|null|null|null|null,untagged|null|null|null|null|null,escalated|null|blk-a|1|blk-a|k-closed,escalated|null|null|null|null|k-closed',
    'a decision record starts at a tag, plain or after "- ", at a heading or at "<block id> r<N>", a retired pointer line takes its launch, plain or after "- ", a line "<tag>[:] <block id> r<n>, launch <n>" takes the unit, block and held round of its key, a line that ends "Backlog entry <id>." its entry, also when its launch is one the run lacks, and a line of an older form none');
  eq(decisions[2]?.text, 'RETIRED launch 1: AMENDMENT POINTER blk-a r2, launch 1, tools/y.mjs:3, AMENDED-blk-a.md',
    '...a retired pointer line written as a list item starts its own record, so the record before it holds none of it');
  eq(decisions[4]?.text, 'ESCALATED blk-a r1: the default\n- Options: one, two\n- Default taken: one\n```bash\n# run the gate\nblk-a r3 in a fence\n```',
    '...a record holds its "- Options:" and "- Default taken:" continuation lines, and a heading or record start inside a fence starts no record');
  eq(decisions[5]?.text, '## A heading record\nIts text.', '...and a heading record its text');
  ok(lines.includes(`unfit: ${dev}/DECISIONS.md: line 1: a line before the first decision record`), '...and a line before the first record is listed as unfit');

  eq(amendmentsOf(s, 'run-dev').join('\n'), [
    `linked|blk-a|1|blk-a|**Clause overridden:** "the quoted clause"|tools/x.mjs|12|**Defect:** tools/x.mjs:12 ${EM} why it is real\n\n### A sub heading\n\nMore defect text.|**Built instead:** the built text||## Plan amendment: blk-a r1, launch 1`,
    'linked|blk-a|2|blk-a||tools/y.mjs|3|- Defect: tools/y.mjs:3 why|- Built instead: z|1|## RETIRED launch 1: Plan amendment: blk-a r2, launch 1',
    'unresolved|||||tools/z.mjs|1|**Defect:** tools/z.mjs:1 why|||## Plan amendment: blk-a r1, launch 5',
    'linked|pass-plus-2|1|blk-p|**Plan clause:** the clause||||||## Plan amendment: blk-p r1, launch 1',
    'unresolved||||**Clause:** a fenced clause\n```\nDefect: tools/w.mjs:9 code\n```||||||## Plan amendment: blk-q r1, launch 1',
    'linked|blk-a|2|blk-a|### Plan clause overridden (verbatim)\n\nthe clause|tools/v.mjs|8|**The defect.** `tools/v.mjs:8` why|### What was built instead\n\nthe built text||## Plan amendment: blk-a r2, launch 1',
    'none|||||||Defect: see the review|||## AMENDED notes',
  ].join('\n'), 'an amendment section gives its unit, by key or the one unit that holds its block, round and member block, its first clause, defect and built parts, list lines, heading labels and "The defect" and "What was built instead" labels included and a label inside a fence left out, a retired heading its launch, a launch the run lacks or a block two units hold unresolved, and a heading of another form none');
  eq(one(s.storePath, "SELECT a.defect_path, b.text FROM amendment a JOIN document_body b ON b.body_id = a.body_id WHERE a.round_case = 'none'").text,
    '## AMENDED notes\n\nDefect: see the review', '...a section with no defect <path>:<line> keeps its body and a null defect_path');
  eq(amendmentsOf(s, 'run-l0').join('\n'), 'linked|blk-a|1|blk-a||./tools/q.mjs|7|**Defect:** ./tools/q.mjs:7 why|||## Plan amendment: blk-a r1',
    '...a heading with no launch in a state folder with no launch folder links to round N of launch 0, and a defect path that opens with ./ keeps it');
  ok(lines.includes(`unfit: ${dev}/AMENDED-blk-a.md: line 1: text before the first amendment heading`), '...and text before the first amendment heading, a level-1 title that holds AMENDED included, is listed as unfit');

  const questions = rows(s.storePath, `SELECT r.key AS run, u.key AS unit, o.n AS round, q.state, q.answered_by, q.answered_at, a.text AS answer, b.text AS body
    FROM question q JOIN run r ON r.run_id = q.run_id LEFT JOIN unit u ON u.unit_id = q.unit_id LEFT JOIN round o ON o.round_id = q.round_id
    LEFT JOIN document_body a ON a.body_id = q.answer_body_id JOIN document_body b ON b.body_id = q.body_id ORDER BY r.key, q.source_ordinal`);
  eq(questions.map((q) => `${q.run}|${q.unit}|${q.round}|${q.state}|${q.answered_by}|${q.answered_at}|${q.body.split('\n')[0]}`).join('\n'), [
    'run-dev|blk-a|1|open|null|null|## Question: blk-a r1, launch 1',
    'run-ref-refine|main|1|answered|operator|null|## launch 1 r1 critic',
    'run-ref-refine|main|1|answered|operator|null|## launch 1 r1 editor',
    'run-ref-refine|main|2|open|null|null|## launch 1 r2 critic',
    'run-ref-refine|null|null|open|null|null|## r1 critic',
  ].join('\n'), 'a question section takes the unit and round its heading names, unit main for refine, answered by the operator when a later answer of its launch and round follows, else open');
  eq(questions[1]?.answer, '## launch 1 r1 answer, by the operator, 2026-12-01\n\nThe answer.', '...with the answer section as its answer body');
  for (const line of [
    `unfit: ${dev}/NEEDS-USER.md: line 1: text before the first section`,
    `unfit: ${dev}/NEEDS-USER.md: line 3: a section that is no question and no answer`,
    `unfit: ${dev}/NEEDS-USER.md: line 7: a section that is no question and no answer`,
    `unfit: ${s.root}/runs/run-ref-refine/NEEDS-USER.md: line 17: an answer section that answers no question above it of its launch and round`,
  ]) ok(lines.includes(line), `...and the report lists "${line}"`);
  eq(one(s.storePath, "SELECT count(*) AS n FROM decision d JOIN run r ON r.run_id = d.run_id WHERE r.key LIKE 'run-lost%'").n, 0,
    'a ledger of a state folder that got no run gives no row');
  ok(lines.includes(`left out: ${s.root}/runs/run-lost: state folder with no run and no project, 1 file`), '...and the folder is listed already');

  const plans = rows(s.storePath, `SELECT p.name, p.writer_case, u.key AS unit, b.key AS block FROM plan p LEFT JOIN unit u ON u.unit_id = p.writer_unit_id
    LEFT JOIN block b ON b.block_id = p.writer_block_id WHERE p.kind = 'backlog' ORDER BY p.name`);
  eq(plans.map((p) => `${p.name.slice(p.name.lastIndexOf('/') + 1)}|${p.writer_case}|${p.unit}|${p.block}`).join(','),
    'a-old|none|null|null,bl-alpha|none|null|null,bl-twice|none|null|null,free|none|null|null,w-gone|unresolved|null|null,w-key|linked|blk-a|blk-a,w-pass|linked|pass-plus-2|blk-p,bl-twice|none|null|null',
    'a writer title links the unit of its key, or the unit whose member block its id names, with that member block; one whose run the store lacks stays unresolved and a free title none');
  const entries = rows(s.storePath, `SELECT e.key, e.writer_case, w.key AS writer, e.closed_by_case, o.n AS round, e.closed_by_note, e.held_case, h.key AS held, e.hold_note
    FROM entry e LEFT JOIN unit w ON w.unit_id = e.writer_unit_id LEFT JOIN round o ON o.round_id = e.closed_by_round_id LEFT JOIN block h ON h.block_id = e.held_for_block_id ORDER BY e.key`);
  const byKey = Object.fromEntries(entries.map((e) => [e.key, e]));
  eq(['k-closed', 'p-one', 'g-one', 'f-one', 'a-one', 'a-two'].map((key) => `${key}:${byKey[key]?.writer_case}:${byKey[key]?.writer}`).join(','),
    'k-closed:linked:blk-a,p-one:linked:pass-plus-2,g-one:unresolved:null,f-one:none:null,a-one:linked:Unit One,a-two:unresolved:null',
    'each entry takes its plan\'s writer, and an audit issue file\'s entries the unit its frontmatter names, else unresolved');
  eq(json(['k-closed', 'k-prose', 'k-noround', 'k-big'].map((key) => [byKey[key]?.closed_by_case, byKey[key]?.round, byKey[key]?.closed_by_note])), json([
    ['linked', 2, null], ['unresolved', null, '**Closed:** fixed by hand in a later commit.'], ['unresolved', null, '**Closed by:** block blk-a r9 of run run-dev. Confirm the fix.'],
    ['unresolved', null, `**Closed by:** block blk-a r${BIG} of run run-dev. Confirm the fix.`],
  ]), 'a closing line of the tool form links its round and clears its note, and one in prose or whose round the store lacks or is no safe integer stays unresolved with its note');
  eq(json(['k-parked', 'k-nowhere', 'f-one'].map((key) => [byKey[key]?.held_case, byKey[key]?.held, byKey[key]?.hold_note])), json([
    ['linked', 'blk-p', null], ['unresolved', null, '**Parked with:** block nowhere'], ['none', null, null],
  ]), 'a **Parked with:** line that names one block of the project links it, and one that names none stays unresolved');

  eq(rows(s.storePath, `SELECT u.key AS unit, e.key, ue.via, ue.entry_revision_id = (SELECT max(entry_revision_id) FROM entry_revision WHERE entry_id = e.entry_id) AS newest
    FROM unit_entry ue JOIN unit u ON u.unit_id = ue.unit_id JOIN entry e ON e.entry_id = ue.entry_id ORDER BY e.key`).map((r) => `${r.unit}|${r.key}|${r.via}|${r.newest}`).join(','),
  'blk-a|bl-alpha-1-dup-2|pulled|1,blk-a|bl-alpha-2|pulled|1,blk-a|bl-twice-1|pulled|1,blk-a|bl-twice-1-dup-2|pulled|1',
  'each id of a pulled list gives one unit_entry row of via pulled at the entry\'s newest revision per entry of its heading id in the backlog plan the id names, the one of bl-alpha and not of a-old, and two for an id two such plans hold');
  for (const line of [
    `unfit: ${dev}/launch-1/PULLED-blk-a.md: line 2: pulled not an id!: link id that names no entry`,
    `unfit: ${dev}/launch-1/PULLED-blk-a.md: line 4: pulled no-such-entry-1: link id that names no entry`,
    `unfit: ${dev}/launch-1/PULLED-blk-a.md: line 5: pulled bl-twice-1: link id that two or more entries hold`,
    `unfit: ${dev}/launch-1/PULLED-blk-a.md: line 8: pulled k-closed: link id that names no entry`,
  ]) ok(lines.includes(line), `...an id that names no entry, the key of an entry of no backlog plan it names included, or that two or more entries hold, is listed: "${line}"`);
  ok(!lines.some((line) => line.includes('PULLED-blk-a.md: line 1:')), '...and the byte order mark before the first id is no part of that id');

  for (const line of [
    'written: dismissal: 17', 'written: dismissal of kind skipped: 9', 'written: dismissal of kind escalated: 2', 'written: dismissal of kind later: 1',
    'written: dismissal of kind legacy-spec: 1', 'written: dismissal of kind declined: 2', 'written: dismissal of kind part-dropped: 1', 'written: dismissal of kind user-ruled: 1',
    'written: decision: 9', 'written: decision of kind amendment-pointer: 2', 'written: amendment: 8', 'written: amendment of round_case linked: 5',
    'written: amendment of round_case unresolved: 2', 'written: amendment of round_case none: 1', 'written: question: 5', 'written: question of state answered: 2',
    'written: question of state open: 3', 'written: unit_entry: 4', 'written: plan.writer_case linked: 2', 'written: plan.writer_case unresolved: 1',
    'written: entry.closed_by_case linked: 1', 'written: entry.held_case linked: 1', 'written: entry.writer_case linked: 10', 'unfit: ledger line or section of no form: 10',
  ]) ok(lines.includes(line), `the report counts "${line}" (${lines.filter((held) => held.startsWith(line.slice(0, line.lastIndexOf(':')))).join(' | ')})`);

  const events = rows(s.storePath, 'SELECT subject_table, field, new_value, actor, effective_at, note FROM status_event WHERE subject_table IN (\'dismissal\', \'decision\', \'amendment\', \'question\') ORDER BY subject_table, field, new_value');
  eq(events.map((e) => `${e.subject_table}.${e.field}=${e.new_value}`).join(','),
    `amendment.retired_at_launch_id=${one(s.storePath, "SELECT l.launch_id FROM launch l JOIN run r ON r.run_id = l.run_id WHERE r.key = 'run-dev' AND l.n = 1").launch_id},`
    + `decision.retired_at_launch_id=${one(s.storePath, "SELECT l.launch_id FROM launch l JOIN run r ON r.run_id = l.run_id WHERE r.key = 'run-dev' AND l.n = 1").launch_id},`.repeat(2)
    + `dismissal.retired_at_launch_id=${one(s.storePath, "SELECT l.launch_id FROM launch l JOIN run r ON r.run_id = l.run_id WHERE r.key = 'run-dev' AND l.n = 1").launch_id},`
    + 'question.state=answered,question.state=answered,question.state=open,question.state=open,question.state=open',
  'the history step writes the event of each question state and of each retirement the phase set');
  ok(events.every((e) => e.actor === 'import' && e.effective_at === T + 600_000 && e.note === null), '...by import, effective at the latest end of the run\'s records');
  eq(rows(s.storePath, "SELECT n.key, e.field, e.new_value FROM status_event e JOIN entry n ON n.entry_id = e.subject_id WHERE e.subject_table = 'entry' AND n.key IN ('k-closed', 'k-parked') AND e.field IN ('closed_by_case', 'closed_by_round_id', 'held_case', 'held_for_block_id') ORDER BY n.key, e.field")
    .map((e) => `${e.key}.${e.field}=${e.new_value}`).join(','),
  `k-closed.closed_by_case=linked,k-closed.closed_by_round_id=${one(s.storePath, "SELECT closed_by_round_id FROM entry WHERE key = 'k-closed'").closed_by_round_id},k-closed.held_case=none,`
    + `k-parked.closed_by_case=none,k-parked.held_case=linked,k-parked.held_for_block_id=${one(s.storePath, "SELECT held_for_block_id FROM entry WHERE key = 'k-parked'").held_for_block_id}`,
  '...and of each entry field the link step set, with the value the row keeps');

  const dump = join(tempFolder(), 'dump');
  const copy = slashed(tempFolder());
  admin.dumpStore(s.root, dump);
  ok(allRows(admin.loadStore(copy, dump)) === allRows(s.storePath), 'the filled store dumps and loads with equal rows in every table');
}

section('a ledger line declined again after its retirement is no repeated record, and an equal line in one file is one');
{
  const s = setup();
  writeFile(s.root, 'import-map.json', json({ runs: { 'run-m': REPO } }));
  writeFile(s.root, 'runs/run-m/launch-1/risk-blk-m-r1.md', 'Risk.\n');
  const line = dismissed('tools/m.mjs:1', 'gist', 'SKIPPED: why.');
  writeFile(s.root, 'runs/run-m/gate/DISMISSED-blk-m.md', `${line}\nRETIRED launch 1: ${line}\n${line}\n`);
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(rows(s.storePath, 'SELECT retired_at_launch_id IS NOT NULL AS retired FROM dismissal ORDER BY source_ordinal').map((d) => d.retired).join(','), '0,1',
    'the line and its retired copy give two rows, and the same line a second time gives none');
  ok(run.lines.includes('unfit: ledger record whose content key a row of its run holds: 1'), '...and the report counts the repeated record');
  eq(json(one(s.storePath, "SELECT effective_at > 0 AS timed, note FROM status_event WHERE subject_table = 'dismissal'")), json({ timed: 1, note: "effective time from the file's modification time" }),
    '...and a run with no record dates the retirement event by the file\'s modification time, with a note');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a retired develop ledger line written as a list item is retired with its file place, in either order of mark and marker');
{
  const s = setup();
  writeFile(s.root, 'import-map.json', json({ runs: { 'run-l': REPO } }));
  writeFile(s.root, 'runs/run-l/launch-1/risk-blk-l-r1.md', 'Risk.\n');
  writeFile(s.root, 'runs/run-l/gate/DISMISSED-blk-l.md', [
    `- RETIRED launch 1: ${dismissed('tools/i.mjs:5', 'marker first', 'SKIPPED: i.')}`,
    `RETIRED launch 1: ${dismissed('- tools/j.mjs:6', 'mark first', 'SKIPPED: j.')}`,
  ].join('\n'));
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(rows(s.storePath, 'SELECT file_path, line_from, place_class, gist, retired_at_launch_id IS NOT NULL AS retired FROM dismissal ORDER BY source_ordinal')
    .map((d) => [d.file_path, d.line_from, d.place_class, d.gist, d.retired].join('|')).join(','),
  'tools/i.mjs|5||marker first|1,tools/j.mjs|6||mark first|1', 'each line is retired and keeps its file and line, with no place class');
}

section('edge inputs: a number past the safe range binds null, a blank place or gist fits no form, and a gist may hold the separator');
{
  const s = setup();
  writeFile(s.root, 'import-map.json', json({ runs: { 'run-b': REPO } }));
  writeFile(s.root, 'runs/run-b/launch-1/risk-blk-b-r1.md', 'Risk.\n');
  writeFile(s.root, 'runs/run-b/gate/DISMISSED-blk-b.md', [
    dismissed(`tools/a.mjs:${BIG}`, 'big line', 'SKIPPED: x'),
    dismissed('tools/a.mjs:1', 'big cited', `SKIPPED: SPEC: tools/p.md:${BIG} says`),
    `RETIRED launch ${BIG}: ${dismissed('tools/a.mjs:2', 'big retired', 'SKIPPED: x')}`,
    dismissed(' ', 'blank place', 'SKIPPED: x'),
    dismissed('tools/a.mjs:3', ' ', 'SKIPPED: x'),
    dismissed('tools/a.mjs:4', `a gist ${EM} with a dash`, 'SKIPPED: x'),
  ].join('\n'));
  writeFile(s.root, 'runs/run-b/AMENDED-blk-b.md', `${BOM}## Plan amendment: blk-b r${BIG}, launch 1\n\n**Defect:** tools/x.mjs:${BIG} why\n\n\`\`\`\n## Plan amendment: blk-b r1, launch 1\n\`\`\`\n`);
  writeFile(s.root, 'runs/run-b/NEEDS-USER.md', `${BOM}## launch 1 r${BIG} critic\n\nA question?\n\n\`\`\`\n## launch 1 r2 critic\n\`\`\`\n`);
  writeFile(s.root, 'runs/run-b/DECISIONS.md', `${BOM}FOCUSED blk-b: a fix\n`);
  const run = importCli(s);
  const ledger = `${s.root}/runs/run-b/gate/DISMISSED-blk-b.md`;
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(rows(s.storePath, 'SELECT file_path, line_from, gist, cited_path, cited_line, retired_at_launch_id FROM dismissal ORDER BY source_ordinal').map((d) => [d.file_path, d.line_from, d.gist, d.cited_path, d.cited_line, d.retired_at_launch_id].join('|')).join(','),
    `tools/a.mjs:${BIG}||big line|||,tools/a.mjs|1|big cited|||,tools/a.mjs|2|big retired|||,tools/a.mjs|4|a gist ${EM} with a dash|||`,
    'a place line, a cited line and a retired launch past the safe range bind null, and a gist holds a separator no mark follows');
  for (const line of [
    `unfit: ${ledger}: line 3: RETIRED launch ${BIG}: retired mark that names a launch its run lacks`,
    `unfit: ${ledger}: line 4: a line that fits no form of a develop ledger line`, `unfit: ${ledger}: line 5: a line that fits no form of a develop ledger line`,
  ]) ok(run.lines.includes(line), `...the retired mark, the blank place and the blank gist are listed: "${line}"`);
  eq(json(one(s.storePath, 'SELECT a.round_case, u.key AS unit, a.defect_path, a.defect_line FROM amendment a LEFT JOIN unit u ON u.unit_id = a.unit_id')), json({ round_case: 'unresolved', unit: 'blk-b', defect_path: null, defect_line: null }),
    'an amendment heading whose round the store lacks is unresolved with its unit, and a defect line past the safe range gives no defect place');
  eq(json(one(s.storePath, 'SELECT state, unit_id, round_id FROM question')), json({ state: 'open', unit_id: null, round_id: null }), 'a question heading whose unit and round the store lacks gives an open question with neither');
  eq(one(s.storePath, 'SELECT kind FROM decision').kind, 'focused', 'a first line that opens with a byte order mark starts a record');
  eq(rows(s.storePath, `SELECT 'amendment' AS tab, b.text FROM amendment a JOIN document_body b ON b.body_id = a.body_id
      UNION ALL SELECT 'decision', b.text FROM decision d JOIN document_body b ON b.body_id = d.what_body_id
      UNION ALL SELECT 'question', b.text FROM question q JOIN document_body b ON b.body_id = q.body_id ORDER BY 1`).map((r) => `${r.tab}|${r.text.split('\n')[0]}|${r.text.includes('```')}`).join(','),
    `amendment|## Plan amendment: blk-b r${BIG}, launch 1|true,decision|FOCUSED blk-b: a fix|false,question|## launch 1 r${BIG} critic|true`,
    '...each body of a file with a byte order mark is stored without the mark, and a heading inside a fence stays in its section');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a closing line whose run id holds a space links its round from the newest launch that holds that round');
{
  const s = setup();
  const runs = `${s.root}/runs`;
  const backlog = `backlog/${settings.projectName(REPO, FOLDS)}`;
  const closedBy = (id, round) => `**Closed by:** block ${id} r${round} of run Run 1. Confirm the fix.`;
  writeFile(s.root, 'plans/run-s/plan.md', block('blk-s') + block('blk-t'));
  writeFile(s.root, `${backlog}/w-space.md`, fixBlock('ws', 'backlog from block blk-s of run Run 1',
    entry('k-old', closedBy('blk-s', 3)) + entry('k-new', closedBy('blk-s', 1)) + entry('k-pass', closedBy('blk-t', 1))));
  const plans = [{ id: 'blk-s', planPath: 'plans/run-s/plan.md' }, { id: 'pass-t', blocks: [{ id: 'blk-t', planPath: 'plans/run-s/plan.md' }] }];
  const args = (n) => ({ runId: 'Run 1', launchDir: `${runs}/Run 1/launch-${n}`, plans });
  writeRun(s.config, 'wf_s1', s.root, args(1), 'develop-cycle', ['develop blk-s r1', 'develop blk-s r2', 'develop blk-s r3']);
  writeRun(s.config, 'wf_s2', s.root, args(2), 'develop-cycle', ['develop blk-s r1', 'develop pass-t r1']);
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(rows(s.storePath, `SELECT e.key, e.closed_by_case, u.key AS unit, o.n AS round, l.n AS launch, e.closed_by_note FROM entry e LEFT JOIN round o ON o.round_id = e.closed_by_round_id
    LEFT JOIN unit u ON u.unit_id = o.unit_id LEFT JOIN launch l ON l.launch_id = u.launch_id ORDER BY e.key`).map((e) => [e.key, e.closed_by_case, e.unit, e.round, e.launch, e.closed_by_note].join('|')).join(','),
  'k-new|linked|blk-s|1|2|,k-old|linked|blk-s|3|1|,k-pass|linked|pass-t|1|2|',
  'a run id with a space links, a round the newest launch lacks links to the older launch that holds it, a round both hold to the newest, and a block a unit holds as a member to that unit\'s round');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('an investigate question file gives a question per investigator and critic section');
{
  const s = setup();
  writeFile(s.root, 'import-map.json', json({ runs: { 'run-i': REPO } }));
  writeFile(s.root, 'runs/run-i/NEEDS-USER.md', '## launch 1 r1 investigator\n\nA premise question?\n\n## launch 1 r1 critic\n\nA criteria question?\n');
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(rows(s.storePath, 'SELECT b.text FROM question q JOIN document_body b ON b.body_id = q.body_id ORDER BY q.source_ordinal').map((q) => q.text.split('\n')[0]).join(','),
    '## launch 1 r1 investigator,## launch 1 r1 critic', 'each section gives one question row');
  ok(run.lines.includes('unfit: ledger line or section of no form: 0'), '...and no section is listed as unfit');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a failure in the ledger phase names it and the committed phases, and rolls back its links and rows');
{
  const s = mainFixture();
  raw(s.storePath, (db) => db.exec("CREATE TRIGGER test_refusal BEFORE INSERT ON dismissal BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"));
  const run = importCli(s);
  eq(run.code, 1, 'a failure in the ledger phase exits 1');
  ok(run.stderr.startsWith('store-admin: The import failed in the ledger phase after the plan bus, ingest and run folder phases committed, so the store holds part of the import.')
    && run.stderr.includes('refused by the test'), `...with one line that names the phase and the committed phases (${run.stderr.trim()})`);
  eq(json(one(s.storePath, `SELECT (SELECT closed_by_case FROM entry WHERE key = 'k-closed') AS closed, (SELECT held_case FROM entry WHERE key = 'k-parked') AS held,
      (SELECT count(*) FROM plan WHERE writer_case = 'linked') AS writers, (SELECT count(*) FROM unit_entry WHERE via = 'pulled') AS pulled,
      (SELECT count(*) FROM decision) + (SELECT count(*) FROM amendment) + (SELECT count(*) FROM question) AS ledgerRows`)),
  json({ closed: 'unresolved', held: 'unresolved', writers: 0, pulled: 0, ledgerRows: 0 }), '...and the link step\'s updates and every ledger row roll back');
  ok(one(s.storePath, "SELECT count(*) AS n FROM import_source WHERE path LIKE '%/DECISIONS.md'").n > 0, '...while the run folder phase\'s rows stay');
}

section('a pulled list that names an unfit id on two lines lists it once, at its first line, with one count');
{
  const s = setup();
  writeFile(s.root, 'import-map.json', json({ runs: { 'run-m': REPO } }));
  writeFile(s.root, `backlog/${settings.projectName(REPO, FOLDS)}/bl-m.md`, fixBlock('bm', 'loose findings', entry('bl-m-1')));
  writeFile(s.root, 'runs/run-m/launch-1/PULLED-blk-m.md', 'no-such-1\nbl-m-1\nno-such-1\nbl-m-1\n');
  const run = importCli(s);
  const pulledPath = `${s.root}/runs/run-m/launch-1/PULLED-blk-m.md`;
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(json(run.lines.filter((line) => line.includes('PULLED-blk-m.md'))), json([`unfit: ${pulledPath}: line 1: pulled no-such-1: link id that names no entry`]),
    'the unfit id is listed once, at the first line that names it');
  ok(run.lines.includes('unfit: link id that names no entry: 1') && run.lines.includes('written: unit_entry: 1'), '...with one count, and the fitting id named twice gives one row');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('a unit with two pulled lists, by the hashed and the cut slug of one key, follows its newest one');
{
  const s = setup();
  const key = `blk-${'w'.repeat(70)}`;
  writeFile(s.root, 'plans/run-w/plan.md', block(key));
  writeRun(s.config, 'wf_w', s.root, { runId: 'run-w', launchDir: `${s.root}/runs/run-w/launch-1`, plans: [{ id: key, planPath: 'plans/run-w/plan.md' }] },
    'develop-cycle', [`develop ${key} r1`]);
  writeFile(s.root, `backlog/${settings.projectName(REPO, FOLDS)}/bl-w.md`, fixBlock('bw', 'loose findings', entry('bl-w-1') + entry('bl-w-2')));
  writeFile(s.root, `runs/run-w/launch-1/PULLED-${slug.hashedSlug(key)}.md`, 'bl-w-1\nno-hashed-1\n');
  writeFile(s.root, `runs/run-w/launch-1/PULLED-${slug.cutSlug(key, 60)}.md`, 'bl-w-2\nno-cut-1\n');
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(json(one(s.storePath, "SELECT count(DISTINCT unit_id) AS units, count(*) AS lists FROM document WHERE kind = 'pulled-list' AND is_current = 1")),
    json({ units: 1, lists: 2 }), 'both pulled lists are current documents of one unit');
  const newest = one(s.storePath, `SELECT s.path, b.text FROM document d JOIN import_source s ON s.import_source_id = d.import_source_id
    JOIN document_body b ON b.body_id = d.body_id WHERE d.kind = 'pulled-list' AND d.is_current = 1 ORDER BY d.document_id DESC LIMIT 1`);
  const [pulledId, unfitId] = (newest.text ?? '').split('\n');
  eq(json(rows(s.storePath, "SELECT coalesce(e.original_key, e.key) AS id FROM unit_entry ue JOIN entry e ON e.entry_id = ue.entry_id WHERE ue.via = 'pulled'")),
    json([{ id: pulledId }]), '...whose pull rows follow the newest of them');
  eq(json(run.lines.filter((line) => line.includes('/PULLED-'))), json([`unfit: ${newest.path}: line 2: pulled ${unfitId}: link id that names no entry`]),
    '...and only its unfit id is listed');
  eq(checkText(s.root), '', '...and the store passes check');
}

section('an empty ledger and a ledger of blank lines give no row and no unfit line');
{
  const s = setup();
  writeFile(s.root, 'import-map.json', json({ runs: { 'run-e': REPO } }));
  for (const rel of ['gate/DISMISSED-e.md', 'AMENDED-e.md', 'DECISIONS.md', 'NEEDS-USER.md']) writeFile(s.root, `runs/run-e/${rel}`, '');
  writeFile(s.root, 'runs/run-e/question-e.md', '\n\n  \n');
  const run = importCli(s);
  eq(run.code, 0, `import exits 0 (${run.stderr.trim()})`);
  eq(['dismissal', 'decision', 'amendment', 'question'].map((table) => one(s.storePath, `SELECT count(*) AS n FROM ${table}`).n).join(','), '0,0,0,0', 'no ledger row is written');
  ok(run.lines.includes('unfit: ledger line or section of no form: 0') && run.lines.includes('written: unit_entry: 0'), '...and no line is unfit');
  eq(checkText(s.root), '', '...and the store passes check');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
