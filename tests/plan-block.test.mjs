// tools/plan-block.mjs — the roadmap block extractor.
//
// What matters here is the failure paths. A block printed correctly is verified constantly by use; the
// dangerous cases are the ones that would hand an agent something that LOOKS like a plan: a truncated
// body, a silently defaulted gate, a duplicate id quietly sharing another plan's review files.
import { execFileSync } from 'node:child_process';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, section, ok, eq, tempDir } from './harness.mjs';
import { emitList, parseBlocks, parseFileKeys, parseIssues, parsePreamble, readGate, resolveRoadmap, run, validate } from '../tools/plan-block.mjs';

const CLI = join(REPO_ROOT, 'tools/plan-block.mjs');
const SAMPLE = join(REPO_ROOT, 'tests/fixtures/roadmap-sample.md');
const sampleText = readFileSync(SAMPLE, 'utf8');
const LINE_SEPARATOR = String.fromCodePoint(0x2028);

/** The CLI as a user runs it, from an explicit script path: `{ stdout, stderr, code }`, never throwing. */
function cliAt(script, ...argv) {
  try {
    return { stdout: execFileSync(process.execPath, [script, ...argv], { encoding: 'utf8', stdio: 'pipe' }), stderr: '', code: 0 };
  } catch (e) {
    return { stdout: String(e.stdout || ''), stderr: String(e.stderr || ''), code: e.status ?? 1 };
  }
}

/** The CLI at its real path — what every case but the link one below runs. */
function cli(...argv) {
  return cliAt(CLI, ...argv);
}

/** The message from a `run()` that should fail, or '' if it wrongly succeeded. */
function failsWith(...argv) {
  try {
    run(argv);
    return '';
  } catch (e) { return e.message; }
}

section('the sample roadmap parses into its three plans, in file order');
{
  const blocks = parseBlocks(sampleText);
  eq(blocks.map((b) => b.id).join(','), 'session-store,login-endpoint,logout-endpoint', 'ids in order');
  eq(blocks[0].title, 'redis-backed session table', 'title split on the em dash, id keeps its hyphens');
  ok(!blocks.some((b) => b.id.includes(' ')), 'no id absorbed its title');
}

section('a body header does NOT end a block (the truncation bug this tool exists to prevent)');
{
  // Plan bodies use `## Feature`, `## Acceptance Criteria`, ... — an agent scanning for the next `##`
  // would stop one paragraph in. Only `## Plan:` may end a block.
  const [first] = parseBlocks(sampleText);
  ok(first.text.includes('## Feature'), 'the body starts with ## Feature');
  ok(first.text.includes('## Test Strategy'), 'and still contains the LAST section of the body');
  ok(first.text.includes('## Gate'), 'including the gate');
  ok(!first.text.includes('## Plan: login-endpoint'), 'and stops before the next plan');
}

section('every block is a verbatim slice of the file — no reassembly, no normalization');
for (const block of parseBlocks(sampleText)) {
  ok(sampleText.includes(block.text), `${block.id} appears in the source byte-for-byte`);
}

section('the last block runs to end of file');
{
  const blocks = parseBlocks(sampleText);
  const last = blocks[blocks.length - 1];
  ok(last.text.includes('build-only'), 'logout-endpoint keeps its trailing gate line');
  ok(sampleText.endsWith(last.text), 'and ends exactly where the file does');
}

section('CRLF input parses the same way (a pasted plan can arrive with Windows line endings)');
{
  const blocks = parseBlocks(sampleText.replace(/\n/g, '\r\n'));
  eq(blocks.length, 3, 'still three blocks');
  ok(blocks[0].text.includes('## Gate'), 'and the first block is still whole');
}

section('text before the first block is ignored');
{
  const blocks = parseBlocks('# Roadmap\n\nSome preamble.\n\n## Plan: only-one — t\n\nbody\n');
  eq(blocks.length, 1, 'one block');
  ok(!blocks[0].text.includes('preamble'), 'the preamble is not part of it');
}

section('--list derives the control object, so nothing about the roadmap is hand-typed');
{
  const listed = JSON.parse(run([SAMPLE, '--list']));
  eq(JSON.stringify(listed), JSON.stringify({
    goal: '', ordered: false, suite: 'green', sweep: 'none',
    blocks: [
      { id: 'session-store', title: 'redis-backed session table', mode: 'feature', gate: 'green', status: 'todo', design: 'missing' },
      { id: 'login-endpoint', title: 'POST /session', mode: 'feature', gate: 'green', status: 'todo', design: 'missing' },
      { id: 'logout-endpoint', title: 'DELETE /session', mode: 'feature', gate: 'build-only', status: 'todo', design: 'missing' },
    ],
  }), 'the file keys, then one row per block, every default already applied');
}

section('a gate reads from the block preamble');
{
  eq(readGate('\ngate: build-only\n'), 'build-only', 'a plan states its gate in its preamble');
  eq(readGate('\n## Feature\nno gate here\n'), null, 'absent reads as null, never as a default');
}

section('every structural fault throws, naming the plan — none may resolve to a default');
{
  const nogate = '## Plan: a — t\n\n## Feature\nx\n';
  ok(failsWith(SAMPLE, 'nope').includes('session-store'), 'unknown id lists the ids that do exist');
  ok(/empty body/.test(failsWith0('## Plan: a — t\n\n## Plan: b — t\n\nbody\n')), 'an empty body throws');
  ok(/twice/.test(failsWith0('## Plan: a — t\n\nbody\n\n## Plan: a — t2\n\nbody\n')), 'a duplicate id throws');
  ok(/kebab/.test(failsWith0('## Plan: Not A Slug\n\nbody\n')), 'a non-kebab id throws');
  ok(/no "## Plan/.test(failsWith0('# just a plan\n\n## Feature\nx\n')), 'a file with no blocks throws');
  ok(/no gate for: a/.test(planFails(nogate)), 'a missing gate throws rather than defaulting to green');
  ok(/no gate for: a \(mode feature\)/.test(planFails('## Plan: a — t\n\n## Gate\ngreen\n')),
    'a "## Gate" heading with no preamble gate is body text, so the gate is missing');
  ok(/mode feature does not allow/.test(planFails('## Plan: a — t\ngate: red-baseline\n\nbody\n')),
    'a gate outside green|build-only throws — the engine would silently fall back to green');
}

/** Validate arbitrary roadmap text through the same path the CLI uses. */
function failsWith0(text) {
  try {
    validate(parseBlocks(text), 'test');
    return '';
  } catch (e) { return e.message; }
}

// ---------------------------------------------------------------------------------------------------
// The metadata grammar: three runs of `key: value` lines and nowhere else. Every case
// here is either a DEFAULT nobody may re-derive, or a typo that must not silently take one.
// ---------------------------------------------------------------------------------------------------

/** --list for arbitrary plan text, through the whole path the CLI uses. */
function listOf(text) {
  return JSON.parse(emitList(validate(parseBlocks(text), 'test'), 'test', parseFileKeys(text)));
}

/** The message from a listOf() that should fail, or '' if it wrongly succeeded. */
function planFails(text) {
  try {
    listOf(text);
    return '';
  } catch (e) { return e.message; }
}

const ONE = (preamble = 'gate: green\n', body = '') => `## Plan: a - t\n${preamble}\nbody\n${body}`;

section('the file keys open the file, and every default is applied in the output');
{
  const bare = listOf(ONE());
  eq(bare.goal, '', 'goal defaults to empty');
  eq(bare.ordered, false, 'ordered defaults to false');
  eq(bare.suite, 'green', 'suite defaults to green');
  eq(bare.sweep, 'none', 'sweep defaults to none');

  const keyed = listOf(`goal: ship it\nordered: true\nsuite: scoped\nsweep: goal-coverage\n\n${ONE()}`);
  eq(keyed.goal, 'ship it', 'a goal is free text');
  eq(keyed.ordered, true, 'ordered is emitted as a boolean, not the string');
  eq(keyed.suite, 'scoped', 'suite is read');
  eq(keyed.sweep, 'goal-coverage', 'sweep is read');

  // The run is the top of the file only. A colon-bearing line that is not a file key stays prose, so a
  // plan that discusses its own topic cannot rewrite the file's control values.
  eq(listOf(`# Title\n\nnote: prose, not a file key\n\n${ONE()}`).goal, '',
    'a key: line whose key is not a file key, below the opening heading, is body text');
  eq(listOf(`---\ntitle: x\nowner: y\n---\ngoal: after the fence\n\n${ONE()}`).goal, 'after the fence',
    'a --- frontmatter fence is skipped by the run scan, and the keys under it are the file keys');

  // Markdown puts a blank line under a `---` fence, and a blank misses the run shape. Reading that gap
  // as "no keys" replaced every declared value with its default at exit 0 — ordered silently false.
  const gapped = listOf(`---\ntitle: x\n---\n\ngoal: ship it\nordered: true\n\n${ONE()}`);
  eq(gapped.goal, 'ship it', 'the file keys are found across the blank line under the fence');
  eq(gapped.ordered, true, 'so a declared ordered is not replaced by its default');
  eq(listOf(`\ngoal: g\nsweep: goal-coverage\n\n${ONE()}`).sweep, 'goal-coverage',
    'and across a blank line that opens the file');

  // The gap above the run is crossed; a gap INSIDE it still ends it, so a file key below the gap is
  // refused rather than read as prose.
  ok(/file key "suite" on line 3 .*outside the file-key run/.test(planFails(`goal: real\n\nsuite: scoped\n\n${ONE()}`)),
    'a blank INSIDE the run ends it, and the file key below it fails naming its line');
}

section('a file key outside the opening run and above the first block fails, naming its line and key');
{
  const FENCE = '```';
  const MOVE = /move it into the file-key run at the top of the file \(after any frontmatter, before any heading, with no blank line between file keys\)/;

  const under = planFails(`# Title\n\nordered: true\n\n${ONE()}`);
  ok(/file key "ordered" on line 3 \("ordered: true"\)/.test(under), `a key under the title heading fails with its line and key: ${under}`);
  ok(MOVE.test(under), 'and the message says where the key goes');
  for (const key of ['goal: g', 'suite: scoped', 'sweep: none', 'synced: 2026-10-24T00:00:00Z']) {
    ok(new RegExp(`file key "${key.split(':')[0]}" on line 3 .*outside the file-key run`).test(planFails(`# Title\n\n${key}\n\n${ONE()}`)), `${key.split(':')[0]} under a heading fails the same way`);
  }
  ok(/on line 6 /.test(planFails(`---\ntitle: x\n---\n\n# Title\nordered: true\n\n${ONE()}`)), 'the line number counts the frontmatter');
  ok(/on line 3 /.test(planFails(`# Title\r\n\r\nordered: true\r\n\r\n${ONE()}`)), 'and counts CRLF lines');

  const fenced = `# Title\n\n${FENCE}\nordered: true\n${FENCE}\n\n${ONE()}`;
  eq(planFails(fenced), '', 'a key in a fenced example above the first block is not an error');
  eq(listOf(fenced).ordered, false, 'and it is not read as a key');
  eq(listOf(`ordered: true\n\n# Title\n\n${ONE()}`).ordered, true, 'a key at the top of the file is read');
  ok(/file key "ordered" on line 2 /.test(planFails(`---\nordered: true\n---\n\n# Title\n\n${ONE()}`)), 'a file key inside frontmatter fails naming its line');
  eq(planFails(`---\ntitle: x\n---\nordered: true\n\n# Title\n\n${ONE()}`), '', 'a non-file key in frontmatter, with the file key under it, is fine');
  eq(planFails(`${ONE()}\nordered: true\n`), '', 'a key line in a block body, below the first header, is body text');

  const dir = tempDir('aipg-plan-block-stray-');
  const file = join(dir, 'plan.md');
  writeFileSync(file, `# Title\n\nordered: true\n\n${ONE()}`);
  const viaList = cli(file, '--list');
  eq(viaList.code, 1, '--list exits 1');
  ok(/file key "ordered" on line 3/.test(viaList.stderr), 'and the stderr names the key and line');
  eq(cli(file, 'a').code, 1, 'fetching one block fails too, since the file itself is at fault');
}

section('a section-mode block flips the FILE defaults, and an explicit key still wins');
{
  const flipped = listOf(`goal: g\n\n${ONE('mode: section\ngate: red-baseline\n', '')}`);
  eq(flipped.ordered, true, 'ordered flips to true — sections run in order');
  eq(flipped.sweep, 'goal-coverage', 'and sweep flips to goal-coverage');
  // migrate never demanded a green whole suite, so a test-first migration must not park on its own red.
  eq(flipped.suite, 'scoped', 'and suite flips to scoped');

  const explicit = listOf(`goal: g\nordered: false\n\n${ONE('mode: section\ngate: green\n', '')}`);
  eq(explicit.ordered, false, 'an explicit ordered outranks the flip');
  eq(explicit.sweep, 'goal-coverage', 'and the other defaults still flip');
  eq(explicit.suite, 'scoped', 'suite among them');
  eq(listOf(`goal: g\nsuite: green\n\n${ONE('mode: section\ngate: green\n', '')}`).suite, 'green',
    'an explicit suite outranks the flip');
}

section('a goal-coverage sweep with no goal exits 1 naming the goal: file key');
{
  const GOALLESS = /sweep is goal-coverage but no goal is set.*"goal:" file key/;
  ok(GOALLESS.test(planFails(ONE('mode: section\ngate: green\n', ''))),
    'a section file with no goal fails on the flipped default');
  ok(GOALLESS.test(planFails(`sweep: goal-coverage\n\n${ONE()}`)), 'an explicit sweep with no goal fails too');
  eq(listOf(`sweep: none\n\n${ONE('mode: section\ngate: green\n', '')}`).sweep, 'none',
    'sweep: none is the way out, and passes with no goal');
}

section('block metadata is read from the preamble run and NOWHERE else');
{
  const [block] = parseBlocks(ONE('mode: fix\ngate: green\nstatus: parked\ntest_selector: -k parser\ndepends_on: bus-parser\n', ''));
  eq(block.mode, 'fix', 'mode');
  eq(block.preamble.values.status, 'parked', 'status');
  eq(block.preamble.values.test_selector, '-k parser', 'test_selector is recognized and free text');
  eq(block.preamble.values.depends_on, 'bus-parser', 'depends_on likewise');

  const row = listOf(ONE('mode: fix\ngate: green\nstatus: done\n', '')).blocks[0];
  eq(JSON.stringify(row), JSON.stringify({ id: 'a', title: 't', mode: 'fix', gate: 'green', status: 'done' }),
    'and each reaches --list');

  // The live case: a plan body's ## Test Strategy section is `kind:` / `unit:` / `method:` / `details:`
  // at column 0. Below the first blank line those are prose — reading them would fail on an unknown key.
  const [sample] = parseBlocks(sampleText);
  eq(JSON.stringify(sample.preamble.values), '{"gate":"green"}', 'the sample roadmap\'s blocks carry a gate-only preamble');
  eq(sample.mode, 'feature', 'so mode falls to its default');
  eq(listOf(ONE('gate: green\n', '\n## Test Strategy\nkind: tests-after\ndetails: node --test\n')).blocks[0].mode,
    'feature', 'a Test Strategy body section does not register as metadata');
  eq(listOf(ONE('gate: green\n', '\nmode: fix\n')).blocks[0].mode, 'feature',
    'and neither does a bare "mode:" line in prose — the preamble is the only place it may be written');

  // The blank line under `## Plan: <id>` is what the shipped template writes (tests/fixtures/roadmap-sample.md).
  // It used to end the run before it started, so every declared key took its default at exit 0.
  const gapBlock = listOf('goal: g\n\n' + ONE('\nmode: section\ngate: red-baseline\nstatus: done\n', ''));
  eq(gapBlock.blocks[0].mode, 'section', 'a blank line under the header does not void the preamble');
  eq(gapBlock.blocks[0].gate, 'red-baseline', 'the declared gate is still read');
  eq(gapBlock.blocks[0].status, 'done', 'and the declared status is still read');
  eq(gapBlock.ordered, true, 'the file defaults flip on the mode that gap nearly hid');
  eq(readGate('\n\ngate: red-baseline\n'), 'red-baseline',
    'readGate crosses the same gap, so it cannot disagree with the block about the gate');

  // Crossed to FIND a run, never to continue one — a blank INSIDE the run still ends it.
  ok(/no gate for: a \(mode fix\)/.test(planFails(ONE('\nmode: fix\n\ngate: green\n', ''))),
    'a blank line inside the run ends it, and the line below is body prose again');
}

section('issue entries live under a fix-mode block, and carry their own `- key:` run');
{
  const FIXES = ['## Plan: inventory - the verified issues', 'mode: fix', 'gate: green', '',
    '### [null-deref] the loader crashes', '- severity: high', '- file: src/loader.js',
    '- decision: ACTIONABLE', '', 'What happens: prose, and a bullet that is not metadata.',
    '- status: not read here', '', '### [stale-cache] the cache never expires', '- id: stale-cache',
    '- status: fixed', '', '## Files', '- src/loader.js', ''].join('\n');
  const [block] = parseBlocks(FIXES);
  eq(block.issues.map((e) => e.id).join(','), 'null-deref,stale-cache', 'both entries, in file order');
  eq(block.issues[0].title, 'the loader crashes', 'the heading text after the bracketed id is the title');
  eq(block.issues[0].values.severity, 'high', 'its run is read');
  eq(block.issues[0].values.status, undefined,
    'and the `- status:` bullet below the blank line is prose, not a second value');
  eq(block.issues[1].values.status, 'fixed', 'the second entry has its own run');
  eq(JSON.stringify(listOf(FIXES).blocks[0].id), '"inventory"', 'the block still lists normally');

  // Same fence rule as every other header here: a quoted example is not an entry.
  eq(parseBlocks(ONE('', '\n```\n### [x-y] an example entry\n```\n\n## Gate\ngreen\n'))[0].issues.length, 0,
    'a fenced entry heading is an example, not an entry');

  // A park entry copies a question or review verbatim, indented, so its headings stay inside the entry.
  const PARK_ENTRY = ['## Plan: f-1 - backlog', 'mode: fix', 'gate: green', '', '### [f-1-1] unfinished: t',
    '- id: f-1-1', '- status: open', '- category: unfinished', '- decision: NEEDS_USER', '**What:** copied below',
    '    ## Question: block-a r2', '    ### [i-1] a verdict heading', '    ```', '    code', '    ```', '    - status: fixed',
    '**Fix:** close the gaps', ''].join('\n');
  const [parkEntry] = parseBlocks(PARK_ENTRY)[0].issues;
  eq(parseBlocks(PARK_ENTRY)[0].issues.length, 1, 'an indented copied heading is neither an entry end nor an entry');
  ok(PARK_ENTRY.slice(parkEntry.start, parkEntry.end).includes('**Fix:** close the gaps'), 'and the entry still holds its **Fix:** line');
  eq(parkEntry.values.status, 'open', 'and a copied key line is not read as a value');
  // Unindented, the same copy splits the entry, which is the harm the indent prevents.
  eq(parseBlocks(PARK_ENTRY.replace(/^ {4}/gm, ''))[0].issues.map((e) => e.id).join(','), 'f-1-1,i-1',
    'a copy at column 0 starts a phantom entry');

  // The entry twin of the preamble gap: markdown convention puts a blank line under a heading, and that
  // blank used to leave `values` empty — severity, decision and status all silently absent, at exit 0.
  const [gapEntry] = parseBlocks(['## Plan: a - t', 'mode: fix', 'gate: green', '',
    '### [x-y] an entry', '', '- severity: low', '- decision: DEFER', '', 'body', ''].join('\n'))[0].issues;
  eq(gapEntry.values.severity, 'low', 'a blank line under an entry heading does not void its run');
  eq(gapEntry.values.decision, 'DEFER', 'and the whole run is read, not just its first line');
}

section('--list rejects a todo fix block with no issue entry, and validate() does not');
{
  // An empty todo inventory used to pass --list and halt a launched run only after a developer spawned.
  const fixBlock = (preamble, entries = '', id = 'empty-inv') => `## Plan: ${id} - t\nmode: fix\ngate: green\n${preamble}\n${entries}body\n`;
  const FIXES = /add one, delete the block, or set its "status:" to skip/;

  const todo = planFails(fixBlock('status: todo\n'));
  ok(/empty-inv/.test(todo), 'a todo fix block with no entry throws, naming the block');
  ok(todo.includes('"### [<id>]"'), 'the message names the entry heading it needs');
  ok(FIXES.test(todo), 'and the three fixes');
  ok(/empty-inv/.test(planFails(fixBlock(''))), 'a fix block with no status: line is todo by default, so it throws');
  ok(/empty-inv/.test(planFails(fixBlock('status: todo\n', '```\n### [x-y] an example entry\n```\n\n'))),
    'a fenced entry heading is an example, so its block still throws');

  const both = planFails(`${fixBlock('')}\n${fixBlock('', '', 'other-inv')}`);
  ok(/in test/.test(both) && /empty-inv/.test(both) && /other-inv/.test(both), 'one throw names every such block and the file');

  for (const status of ['done', 'skip', 'backlogged', 'parked', 'blocked']) {
    eq(listOf(fixBlock(`status: ${status}\n`)).blocks[0].status, status, `a ${status} fix block with no entry still lists`);
  }
  eq(listOf(fixBlock('status: todo\n', '### [x-y] t\n\n')).blocks[0].id, 'empty-inv', 'a todo fix block with one entry lists');
  eq(failsWith0(fixBlock('status: todo\n')), '', 'validate() still accepts a todo fix block with no entry');
}

// Each row differs in every cell and the notes stand out of order, so a fault read from a wrong row, column or note shows.
const DESIGN = [
  '### Design', '', '**Who touches what**', '', '| Thing | Written by | Wins |', '|---|:---|---:|',
  '| The saved volume | the page, the sync job (4) | the page |', '| The log `a|b` | the tool | the tool, at exit |', '',
  '**What can go wrong**', '', '| Event | Missing | Twice | Out of order | Odd value | Halfway |', '|---|---|---|---|---|---|',
  '| The page loads | 2 | ok | OK | 1, 3 | ok |', '| A \\| B is saved (1) | ok | 4 | ok | ok | 2 |', '',
  '3. Case three → outcome. (owner)', '1. Case one → outcome. (default)', '4) Case four → outcome. (repo: a.mjs)', '2. Is it there? → outcome. (default)', '',
  '### Acceptance criteria', '', '- It works?', '',
].join('\n');
const designFault = (from, to, preamble) => {
  if (!DESIGN.includes(from)) throw new Error(`the Design fixture lacks "${from}"`);
  return planFails(ONE(preamble, DESIGN.replace(from, to)));
};

section('--list fails on an open place in a todo block\'s Design section, naming the block, the table, the row and the column, or the note');
{
  eq(planFails(ONE(undefined, DESIGN)), '', 'settled tables list, with a quoted and an escaped "|" read as text');
  const WHO = 'plan "a", table "Who touches what"';
  const CASES = 'plan "a", table "What can go wrong"';
  const kinds = [
    ['| the tool, at exit |', '| |', `${WHO}, row "The log \`a|b\`", column "Wins": the cell is empty`, 'an empty cell'],
    ['| 4 | ok | ok | 2 |', '| 4 | ok | ok |', `${CASES}, row "A \\| B is saved (1)", column "Halfway": the cell is empty`, 'a row with too few cells'],
    ['| The page loads |', '| |', `${CASES}, row 1, column "Event": the cell is empty`, 'an empty first cell'],
    ['| 1, 3 |', '| ? |', `${CASES}, row "The page loads", column "Odd value": "?" holds a "?"`, 'a "?"'],
    ['| the page |', '| the page? |', `${WHO}, row "The saved volume", column "Wins": "the page?" holds a "?"`, 'a winner with a "?"'],
    ['| the page |', '| Last writer |', `${WHO}, row "The saved volume", column "Wins": "Last writer" names no owner`, 'the winner "last writer"'],
    ['| the page |', '| the last write wins |', `${WHO}, row "The saved volume", column "Wins": "the last write wins" names no owner`, 'the last writer in other words'],
    ['| the page |', '| - |', `${WHO}, row "The saved volume", column "Wins": "-" names no owner`, 'a dash as the winner'],
    ['| 1, 3 |', '| 1, 5, 3 |', `${CASES}, row "The page loads", column "Odd value": no note 5 stands below the tables`, 'a case note that does not exist'],
    ['the sync job (4)', 'the sync job (4, 6)', `${WHO}, row "The saved volume", column "Written by": no note 6 stands below the tables`, 'a writer note that does not exist'],
    ['4) Case four', 'Case four', `${CASES}, row "A \\| B is saved (1)", column "Twice": no note 4 stands below the tables`, 'a note that lost its number'],
    ['| OK |', '| later |', `${CASES}, row "The page loads", column "Out of order": "later" is neither "ok" nor note numbers`, 'a case that is neither ok nor a note'],
    ['`a|b`', 'a|b', `${WHO}, row "The log a": it has 4 cells for 3 columns.`, 'a "|" that is neither quoted nor escaped'],
    ['| Out of order | Odd value |', '| Odd value | Out of order |', `${CASES}: it does not open with the header "| Event | Missing | Twice | Out of order | Odd value | Halfway |"`, 'swapped columns'],
    ['|---|:---|---:|\n', '', `${WHO}: it does not open with the header "| Thing | Written by | Wins |" and a divider line`, 'a table with no divider line'],
    ['**What can go wrong**', '**What can fail**', `${CASES}: it holds no row, and no "None: <reason>" line stands in for it under the title "**What can go wrong**"`, 'a missing table'],
    ['2. Is it there?', '4. Is it there?', 'plan "a", note 4: an earlier note has the same number', 'a repeated note number'],
    ['3. Case three → outcome. (owner)', '3. Case three → outcome. (ASK)', 'plan "a", note 3: "(ASK)" marks an outcome that nobody chose yet', 'a note left for the owner'],
    ['4) Case four → outcome. (repo: a.mjs)', '4) Case four → outcome.\n   (ASK)', 'plan "a", note 4: "(ASK)" marks an outcome that nobody chose yet', 'the same mark on a wrapped line'],
    ['| the page |', '| the page (ASK) |', `${WHO}, row "The saved volume", column "Wins": "the page (ASK)" holds a "(ASK)"`, 'a winner left for the owner'],
    ['| the page |', '| — |', `${WHO}, row "The saved volume", column "Wins": "—" names no owner`, 'an em dash as the winner'],
    ['| the page |', '| –– |', `${WHO}, row "The saved volume", column "Wins": "––" names no owner`, 'a run of en dashes as the winner'],
    ['1. Case one → outcome. (default)', '1. Case one → ? (default)', 'plan "a", note 1: its outcome holds a "?"', 'a note with an open outcome'],
    ['1. Case one → outcome. (default)', '1. Case one →\n   the page, or the job? (default)', 'plan "a", note 1: its outcome holds a "?"', 'the same on a wrapped line'],
    ['1. Case one → outcome. (default)', '1. Case one → keep a (repo: x.js) or use b? (default)', 'plan "a", note 1: its outcome holds a "?"', 'an open outcome after a cited place'],
    ['1. Case one → outcome. (default)', '1. Case one?', 'plan "a", note 1: it gives no outcome after an arrow', 'a note with no arrow'],
    ['1. Case one → outcome. (default)', '1. Case one → (default)', 'plan "a", note 1: it gives no outcome after an arrow', 'a note whose arrow leads to its source alone'],
  ];
  for (const [from, to, want, what] of kinds) {
    const msg = designFault(from, to);
    ok(msg.startsWith('open "### Design" section(s) in test:') && msg.includes(want), `${what}: ${msg}`);
  }
  const both = designFault('| ok | OK | 1, 3 | ok |', '| | OK | ? | ok |');
  ok(both.includes('column "Twice": the cell is empty\n') && both.includes('column "Odd value": "?" holds a "?"\n'), `one error names every open place: ${both}`);

  const NOTE = '3. Case three → outcome. (owner)';
  eq(designFault(NOTE, '3. Case three → the check runs\n   a || b in the shell. (owner)'), '', 'a "|" in a wrapped note is text');
  eq(designFault(NOTE, '3. Case three → the check runs with the\n| b flag. (owner)'), '', 'and so is one that opens the wrapped line');
  eq(designFault('### Acceptance criteria', 'Each case runs a | b.\n\n### Acceptance criteria'), '', 'and one in prose below the notes');
  eq(designFault(NOTE, '3. Case three → `(ASK)` shows. (owner)'), '', 'a quoted (ASK) is text');
  eq(designFault('| The log `a|b` |', '| The log `a|b?` |'), '', 'a quoted "?" in a cell is text');
  eq(designFault(NOTE, '3. Case three → `?`. (owner)'), '', 'an outcome that is a code span alone is an outcome, and its "?" is text');
  eq(designFault(NOTE, '3. Is a->b null? -> outcome. (source: https://example.com/?page=1)'), '', 'a "?" before the arrow or in the source opens no note, and an ASCII arrow counts');
  eq(designFault(NOTE, '3. Case three → (repo: x.js) already keeps it. (owner)'), '', 'an outcome may open with a cited place');
  eq(designFault(NOTE, '3. Case three → follow (source: https://example.com/A_(b)?page=1) as it stands. (owner)'), '', 'a "?" in a source inside the outcome is text, also after a parenthesis in its address');
  ok(designFault('| The log `a|b` | the tool | the tool, at exit |', '\n| The log `a|b` | the tool | |').includes('row "The log `a|b`", column "Wins": the cell is empty'), 'a row below a blank line is still checked');

  ok(/column "Twice": the cell is empty/.test(designFault('| ok | OK |', '| | OK |', 'gate: green\nstatus: todo\n')), 'a status: todo line is checked as an absent one is');
  for (const status of ['done', 'skip', 'backlogged', 'parked', 'blocked']) {
    eq(designFault('| ok | OK |', '| | OK |', `gate: green\nstatus: ${status}\n`), '', `a ${status} block is not checked`);
  }
  ok(/column "Twice": the cell is empty/.test(planFails(ONE(undefined, DESIGN.replace('| ok | OK |', '| | OK |').replace(/\n/g, '\r\n')))), 'a CRLF file is checked too');
  ok(!failsWith0(ONE(undefined, DESIGN.replace('| ok | OK |', '| | OK |'))), 'validate() accepts an open cell, so plan-edit set can still edit the file');
}

section('a None line stands in for a table that has no row, and a block with no Design section lists as missing');
{
  const designOf = (body, preamble) => { const plan = ONE(preamble, body); return planFails(plan) || (listOf(plan).blocks[0].design ?? 'present'); };
  const [, who, cases] = DESIGN.match(/(\*\*Who[^]*?)(\*\*What[^]*?)3\. Case/);
  const notes = DESIGN.slice(DESIGN.indexOf('3. Case'));
  const whoNone = '**Who touches what**\n\nNone: one part writes each thing.\n\n';
  const casesNone = '**What can go wrong**\n\nNone: the block takes no input.\n\n';
  eq(designOf(DESIGN), 'present', 'a block with settled tables carries no design field');
  eq(designOf('### Design\n\nNone: the block changes one comment.\n'), 'present', 'one None line above the titles stands in for both tables');
  eq(designOf(`### Design\n\n${whoNone}${cases}${notes}`), 'present', 'a None line under the first title stands in for that table');
  eq(designOf(`### Design\n\n${who}${casesNone}${notes}`), 'present', 'and one under the second title for that one');
  eq(designOf(`### Design\n\n${whoNone.replace('thing.', 'thing, as in\n  a | b.')}${cases}${notes}`), 'present', 'a "|" in a wrapped None line is text');
  const openWho = who.replace('**Who touches what**\n\n', '').replace('| the page |', '| |');
  ok(/row "The saved volume", column "Wins": the cell is empty/.test(designOf(`### Design\n\n${whoNone}${openWho}${cases}${notes}`)), 'a table below a None line is still checked');
  ok(/column "Missing": the cell is empty/.test(designOf(`### Design\n\n${whoNone.trimEnd()}\n${cases.replace(/\n\n/g, '\n').replace('| 2 |', '| |')}\n${notes}`)), 'and so is one whose title follows that line with no blank line between');
  ok(/table "What can go wrong": it holds no row/.test(designOf(`### Design\n\n${whoNone}`)), 'a None line of one table leaves the other open');
  ok(/table "Who touches what": it holds no row, and no "None: <reason>" line/.test(designOf(`### Design\n\n**Who touches what**\n\nNone:\n\n${casesNone}`)), 'a None line with no reason stands in for nothing');
  ok(/table "Who touches what": it holds no row\. Write "None: <reason>"/.test(designOf(`### Design\n\n**Who touches what**\n\n| Thing | Written by | Wins |\n|---|---|---|\n\n${casesNone}`)), 'a table with a header alone is open');

  eq(designOf(''), 'missing', 'a feature block with no section passes, and its row says so');
  eq(listOf(`goal: g\n\n${ONE('mode: section\ngate: green\n')}`).blocks[0].design, 'missing', 'and so does a section block');
  eq(designOf('### Design\n\nUse the existing cache. Who wins?\n'), 'missing', 'prose under the heading, as an older plan may hold, passes as missing');
  eq(designOf('### Design\n\n**Approach**\n\n1. Use the existing cache.\n'), 'missing', 'and so does prose under a bold line that names neither table');
  eq(designOf(`\`\`\`\n${DESIGN.replace('| ok | OK |', '| | OK |')}\`\`\`\n`), 'missing', 'a fenced section is an example');
  eq(designOf(`### Repo state\n\n${cases.replace('| ok | OK |', '| | OK |')}`), 'missing', 'a table under another heading is not read');
  const fix = listOf('## Plan: f - t\nmode: fix\ngate: green\n\n### [x-y] t\n- status: open\n').blocks[0];
  ok(!Object.hasOwn(fix, 'design'), 'a fix block owes no section, so its row says nothing');
}

section('the develop guide shows the Design section in a form --list accepts');
{
  const guide = readFileSync(join(REPO_ROOT, 'workflows/develop/CLAUDE.md'), 'utf8');
  const example = (/\n```\n(### Design\n[^]*?)```\n/.exec(guide) ?? [])[1] ?? '';
  ok(example.includes('**Who touches what**') && example.includes('**What can go wrong**'), 'the guide holds an example section with both tables');
  eq(planFails(ONE(undefined, example)), '', 'and the tool accepts it');
}

section('every metadata fault exits 1 naming the offending key, value or id');
{
  ok(/unknown file key "goa"/.test(planFails(`goa: x\n\n${ONE()}`)), 'an unknown file key names it');
  ok(/goal, ordered, suite, sweep/.test(planFails(`goa: x\n\n${ONE()}`)), 'and lists the run\'s keys');
  ok(/illegal file key "suite: turquoise"/.test(planFails(`suite: turquoise\n\n${ONE()}`)),
    'an illegal file enum names the key AND the value');
  ok(/unknown preamble key "gaet"/.test(planFails(ONE('gaet: green\n'))), 'an unknown preamble key names it');
  ok(/illegal preamble key "mode: fixup"/.test(planFails(ONE('mode: fixup\n'))), 'an illegal mode too');
  ok(/illegal preamble key "status: nearly"/.test(planFails(ONE('status: nearly\n'))), 'and an illegal status');
  ok(/is set twice in one run/.test(planFails(ONE('gate: green\ngate: build-only\n'))),
    'one key twice in a run throws — there is no rule for which value wins');

  // A gate legal for another mode is not legal here. Silently coercing it is how a feature gets accepted
  // on a green build with nothing tested.
  ok(/mode feature does not allow/.test(planFails(ONE('gate: red-baseline\n'))),
    'a gate outside the block\'s own mode set throws');
  ok(/a fix-mode plan takes green/.test(planFails(ONE('mode: fix\ngate: build-only\n', ''))),
    'and the message names the mode\'s legal set');

  const fix = (entry) => `## Plan: a - t\nmode: fix\ngate: green\n\n${entry}\n\nbody\n`;
  ok(/unknown issue key "sevrity"/.test(planFails(fix('### [x-y] t\n- sevrity: high'))), 'an unknown issue key');
  ok(/illegal issue key "severity: urgent"/.test(planFails(fix('### [x-y] t\n- severity: urgent'))),
    'an illegal issue enum');
  eq(planFails(fix('### [x-y] t\n- severity: high\n- lens: bugs\n- decision: ACTIONABLE')), '', 'an entry with a `- lens:` line parses');
  let lensValue = '';
  try { lensValue = parseBlocks(fix('### [x-y] t\n- lens: bugs'))[0].issues[0].values.lens; } catch (e) { lensValue = e.message; }
  eq(lensValue, 'bugs', 'and its lens value is read');
  ok(/illegal issue key "severity: urgent"/.test(planFails(fix('### [x-y] t\n- lens: bugs\n- severity: urgent'))),
    'a `- lens:` line leaves the entry\'s other keys validated');
  let sizeValue = '';
  try { sizeValue = parseBlocks(fix('### [x-y] t\n- size: small'))[0].issues[0].values.size; } catch (e) { sizeValue = e.message; }
  eq(sizeValue, 'small', 'an entry with a `- size:` line parses and its value is read');
  // A park's entry links the branch that holds its block's work, names the block that work was built for, and names its ledger and amendments.
  let parkValues = {};
  try { parkValues = parseBlocks(fix('### [x-y] t\n- category: unfinished\n- decision: NEEDS_USER\n- branch: aipg-unfinished/r-b-1a2b3c4d\n- origin: E:/plans/p.md#b\n- ledger: E:/r/runs/t/gate/DISMISSED-b.md\n- amended: E:/r/runs/t/AMENDED-b.md'))[0].issues[0].values; } catch (e) { parkValues = { error: e.message }; }
  eq(`${parkValues.branch}|${parkValues.origin}|${parkValues.ledger}|${parkValues.amended}`, 'aipg-unfinished/r-b-1a2b3c4d|E:/plans/p.md#b|E:/r/runs/t/gate/DISMISSED-b.md|E:/r/runs/t/AMENDED-b.md',
    'a park entry\'s branch, origin, ledger and amended lines parse and their values are read');
  // A proactive developer marks an entry it took beside its block with its run and block.
  let pulledValue = '';
  try { pulledValue = parseBlocks(fix('### [x-y] t\n- decision: ACTIONABLE\n- pulled: run-1#block-a'))[0].issues[0].values.pulled; } catch (e) { pulledValue = e.message; }
  eq(pulledValue, 'run-1#block-a', 'an entry\'s pulled line parses and its value is read');
  const renamedFault = planFails(fix('### [x-y] t\n- severity: high\n- effort: small'));
  ok(/issue entry \[x-y\] holds "- effort: small"/.test(renamedFault), `a \`- effort:\` issue line fails naming its entry and the line: ${renamedFault}`);
  ok(/"effort" was renamed to "size", so rename the key on that line/.test(renamedFault), `and says the key was renamed to size and to rename the line: ${renamedFault}`);
  eq(planFails(ONE('gate: green\neffort: low\n')), '', 'a block preamble keeps its `effort:` reasoning level');
  ok(/issue id "Not Kebab".*kebab/.test(planFails(fix('### [Not Kebab] t'))), 'a non-kebab entry id');
  ok(/heading id and the id key disagree/.test(planFails(fix('### [x-y] t\n- id: z-w'))),
    'an `- id:` that contradicts its heading');
  ok(/legal only under a fix-mode plan/.test(planFails(ONE('', '\n### [x-y] t\n\n## Gate\ngreen\n'))),
    'an entry under a feature-mode block');
  ok(/is claimed twice/.test(planFails(fix('### [a] t'))),
    'an issue id colliding with a BLOCK id — the two namespaces are one');
  ok(/is claimed twice/.test(planFails(`${fix('### [x-y] t')}\n## Plan: b - t\nmode: fix\ngate: green\n\n### [x-y] t\n\nbody\n`)),
    'and two entries sharing an id across blocks');

  // If a known key with nothing or no space after its colon ended the run as prose, each key from it on would take its
  // default at exit 0.
  const refused = (what, form, quoted) => new RegExp(`^the ${what} line "${quoted}" has no space or no value after its colon\\. A metadata line is "${form}" with a space after the colon, so add the space, or delete the line of a key with no value$`);
  const lineCases = [
    ['preamble key', '<key>: <value>', 'test_selector:', ONE('gate: green\ntest_selector:\nstatus: done\nmodel: haiku\n')],
    ['preamble key', '<key>: <value>', 'status:skip', ONE('gate: green\nstatus:skip\n')],
    ['issue key', '- <key>: <value>', '- loc:', fix('### [x-y] t\n- severity: high\n- loc:\n- status: fixed')],
    ['issue key', '- <key>: <value>', '- status:fixed', fix('### [x-y] t\n- severity: high\n- status:fixed')],
    ['file key', '<key>: <value>', 'goal:', `goal:\nordered: true\n\n${ONE()}`],
    ['file key', '<key>: <value>', 'ordered:true', `goal: g\nordered:true\n\n${ONE()}`],
  ];
  for (const [what, form, quoted, text] of lineCases) {
    const message = planFails(text);
    ok(refused(what, form, quoted).test(message), `${what} "${quoted}" is refused, quoting the line: ${message || 'no error'}`);
  }
  ok(/file key "ordered" on line 3 \("ordered:true"\) sits outside the file-key run/.test(planFails(`# Title\n\nordered:true\n\n${ONE()}`)), 'a stray file key with no space is refused above the first block');
  ok(/file key "goal" on line 3 \("goal:"\) sits outside the file-key run/.test(planFails(`# Title\n\ngoal:\n\n${ONE()}`)), 'and so is one with no value');
  ok(/"effort" was renamed to "size"/.test(planFails(fix('### [x-y] t\n- severity: high\n- effort:small\n- status: fixed'))), 'the renamed issue key with no space still fails with its new name');
  eq(planFails(ONE('gate: green\nnote:prose, not a key\n')), '', 'an unknown word with a colon and no space still ends the run as prose');
}

section('a preamble model line names the block\'s developer, and its --list row carries it only when set');
{
  const SONNET = ONE('gate: green\nmodel: sonnet\n');
  let text = '';
  try { text = emitList(validate(parseBlocks(SONNET), 'test'), 'test', parseFileKeys(SONNET)); } catch (e) { text = e.message; }
  ok(/"status": "todo", "model": "sonnet", "design": "missing" \}/.test(text), 'a model: sonnet block parses, and --list prints "model" after "status"');
  eq(String(planFails(SONNET) || listOf(SONNET).blocks[0].model), 'sonnet', 'and the parsed row carries model: sonnet');

  const fault = planFails(ONE('gate: green\nmodel: gpt\n'));
  ok(/illegal preamble key "model: gpt" — model takes opus \| sonnet \| haiku \| fable/.test(fault), `an unknown model fails loudly, naming the key and the four legal values: ${fault}`);

  const rowModel = (m) => { const plan = ONE(`gate: green\nmodel: ${m}\n`); return planFails(plan) || listOf(plan).blocks[0].model; };
  eq(['opus', 'sonnet', 'haiku', 'fable'].map(rowModel).join(','), 'opus,sonnet,haiku,fable', 'all four model names parse and reach the row');
  ok(/illegal preamble key "model: gemini"/.test(planFails(ONE('gate: green\nmodel: gemini\n'))), 'a fifth name is rejected');

  // The engines cannot import tools/*.mjs, so each keeps its own copy of the model set.
  const legal = (/model takes ([a-z |]+)/.exec(fault) || [])[1] || '';
  const engineText = readFileSync(join(REPO_ROOT, 'workflows/develop/develop-cycle.mjs'), 'utf8');
  const refineText = readFileSync(join(REPO_ROOT, 'workflows/refine/refine-cycle.mjs'), 'utf8');
  ok(legal.includes('fable'), `the fault message lists the legal models: ${legal}`);
  ok(engineText.includes(`are not one of ${legal}.`), 'develop\'s plan-model throw lists the same models as plan-block');
  ok(engineText.includes(`new Set(['${legal.split(' | ').join('\', \'')}'])`), 'develop\'s VALID_MODELS holds the same models as plan-block');
  ok(refineText.includes(`\\\`model\\\` (${legal})`), 'the refine critic prompt lists the same models as plan-block');

  const plain = emitList(validate(parseBlocks(ONE()), 'test'), 'test');
  ok(!Object.hasOwn(listOf(ONE()).blocks[0], 'model') && !/"model"/.test(plain), 'a block without the line has no model field in its row');
}

section('a preamble effort line names the block\'s developer reasoning level, and its --list row carries it only when set');
{
  const listText = (plan) => {
    try { return emitList(validate(parseBlocks(plan), 'test'), 'test', parseFileKeys(plan)); } catch (e) { return e.message; }
  };
  ok(/"status": "todo", "effort": "xhigh", "design": "missing" \}/.test(listText(ONE('gate: green\neffort: xhigh\n'))), 'an effort: xhigh block parses, and --list prints "effort" after "status"');
  ok(/"model": "sonnet", "effort": "low", "design": "missing" \}/.test(listText(ONE('gate: green\nmodel: sonnet\neffort: low\n'))), 'a block with both lines prints "effort" after "model"');

  const rowEffort = (e) => { const plan = ONE(`gate: green\neffort: ${e}\n`); return planFails(plan) || listOf(plan).blocks[0].effort; };
  eq(['low', 'medium', 'high', 'xhigh', 'max'].map(rowEffort).join(','), 'low,medium,high,xhigh,max', 'all five levels parse and reach the row');

  const fault = planFails(ONE('gate: green\neffort: ultra\n'));
  ok(/illegal preamble key "effort: ultra" — effort takes low \| medium \| high \| xhigh \| max/.test(fault), `an unknown level fails loudly, naming the key and the five legal values: ${fault}`);

  // The engine cannot import tools/*.mjs, so it keeps its own copy of the level set.
  const legal = (/effort takes ([a-z |]+)/.exec(fault) || [])[1] || '';
  const engineText = readFileSync(join(REPO_ROOT, 'workflows/develop/develop-cycle.mjs'), 'utf8');
  ok(legal.includes('xhigh'), `the fault message lists the legal levels: ${legal}`);
  ok(engineText.includes(`are not one of ${legal}.`), 'develop\'s plan-effort throw lists the same levels as plan-block');
  ok(engineText.includes(`new Set(['${legal.split(' | ').join('\', \'')}'])`), 'develop\'s VALID_EFFORTS holds the same levels as plan-block');

  const plain = emitList(validate(parseBlocks(ONE()), 'test'), 'test');
  ok(!Object.hasOwn(listOf(ONE()).blocks[0], 'effort') && !/"effort"/.test(plain), 'a block without the line has no effort field in its row');
}

section('every scanner reports positions into the RAW bytes — a splice cannot corrupt a BOM or a CRLF');
{
  const PLAN = ['goal: ship it', 'ordered: true', '', '## Plan: a - t', 'mode: fix', 'gate: green', '',
    '### [x-y] an entry', '- severity: low', '- decision: DEFER', '', 'body', ''].join('\n');

  for (const [name, text] of [['plain', PLAN], ['CRLF', PLAN.replace(/\n/g, '\r\n')], ['BOM', `\uFEFF${PLAN}`]]) {
    const slice = (p) => text.slice(p.start, p.end);
    const fileKeys = parseFileKeys(text);
    const [block] = parseBlocks(text);

    eq(fileKeys.keys.map(slice).join('|'), 'goal: ship it|ordered: true', `${name}: each file-key line`);
    eq(slice(fileKeys), text.includes('\r') ? 'goal: ship it\r\nordered: true' : 'goal: ship it\nordered: true',
      `${name}: and the run as a whole`);
    eq(text.slice(fileKeys.keys[0].valueStart, fileKeys.keys[0].valueEnd), 'ship it',
      `${name}: the value span is the value alone, which is what a set tool overwrites`);

    eq(block.preamble.keys.map(slice).join('|'), 'mode: fix|gate: green', `${name}: each preamble line`);
    eq(block.issues[0].keys.map(slice).join('|'), '- severity: low|- decision: DEFER', `${name}: each issue line`);
    ok(slice(block.issues[0]).startsWith('### [x-y] an entry'), `${name}: the entry span opens at its heading`);
    eq(slice(block), block.text, `${name}: and the block span reproduces the block`);
  }

  // A crossed gap moves the run's start, and `runStart` measures on the BOM-stripped text while the
  // reported positions must land on the raw bytes — so the skip and the shift are asserted together.
  const GAPPED = ['---', 'title: x', '---', '', 'goal: ship it', '', '## Plan: a - t', 'gate: green', '',
    'body', ''].join('\n');
  for (const [name, text] of [['plain', GAPPED], ['CRLF', GAPPED.replace(/\n/g, '\r\n')], ['BOM', `\uFEFF${GAPPED}`]]) {
    const run = parseFileKeys(text);
    eq(text.slice(run.start, run.end), 'goal: ship it', `${name}: the run span opens past the crossed gap`);
  }

  // The scanners take a position, so they can be pointed at any run without re-reading the file.
  eq(parsePreamble('mode: fix\ngate: green\n', 0).values.gate, 'green', 'parsePreamble scans from an index');
  eq(parseIssues(PLAN, 0, PLAN.length).map((e) => e.id).join(','), 'x-y', 'parseIssues scans a range');
}

section('--kind is retired: any form of it exits 1 naming the one remaining grammar, never ignored');
{
  const forms = [[SAMPLE, '--list', '--kind', 'section'], [SAMPLE, 'session-store', '--kind=component'],
    [SAMPLE, 'session-store', '--kind']];
  for (const argv of forms) {
    const res = cli(...argv);
    eq(res.code, 1, `${argv.slice(1).join(' ')}: exit 1`);
    ok(res.stdout === '', `${argv.slice(1).join(' ')}: nothing on stdout`);
    ok(/--kind is retired/.test(res.stderr) && /"## Plan: <id>" with a preamble "gate:" line/.test(res.stderr),
      `${argv.slice(1).join(' ')}: the reason names the retirement and what replaces it`);
  }
}

section('a bare name resolves to the plan-mode directory; a path is left alone');
{
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = '/tmp/cfg';
  eq(resolveRoadmap('swirling-amber-moth').replace(/\\/g, '/'), '/tmp/cfg/plans/swirling-amber-moth.md',
    'CLAUDE_CONFIG_DIR is honoured');
  eq(resolveRoadmap(SAMPLE), SAMPLE, 'an absolute path passes through unchanged');
  ok(resolveRoadmap('some/where/roadmap.md').includes('roadmap.md'), 'a relative path stays a path');
  if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved;
}

section('the CLI itself: exit codes and where the message goes');
{
  const good = cli(SAMPLE, 'login-endpoint');
  eq(good.code, 0, 'exit 0 on success');
  ok(good.stdout.startsWith('## Plan: login-endpoint'), 'the block goes to stdout');
  ok(good.stdout.includes('## Gate'), 'whole, not truncated at the first body header');

  const bad = cli(SAMPLE, 'no-such-plan');
  eq(bad.code, 1, 'exit 1 on an unknown id');
  ok(bad.stdout === '', 'nothing on stdout — a caller cannot mistake an error for a plan');
  ok(bad.stderr.includes('plan-block:'), 'the reason goes to stderr');

  eq(cli(join(REPO_ROOT, 'tests/fixtures/does-not-exist.md'), 'x').code, 1, 'exit 1 on a missing file');
  eq(cli(SAMPLE).code, 1, 'exit 1 with usage when the selector is missing');
  for (const [extra, named] of [[[''], '""'], [['session-store', '--list'], '"session-store", "--list"']]) {
    const refused = cli(SAMPLE, 'login-endpoint', ...extra);
    ok(refused.code === 1 && refused.stdout === '' && refused.stderr.startsWith(`plan-block: unexpected argument ${named}. usage:`),
      `an argument past the selector is refused, not dropped: ${refused.stderr.split('\n')[0]}`);
  }
}

section('a plan file that is no UTF-8 text exits 1 and prints nothing, for one block and for --list');
{
  // A Windows-1252 editor saves é as the one byte 0xE9. Decoded, it reached the agent as U+FFFD at exit 0.
  const file = join(tempDir('aipg-plan-block-latin1-'), 'latin1.md');
  writeFileSync(file, Buffer.from(ONE('gate: green\n', `\ncaf${String.fromCharCode(0xe9)}\n`), 'latin1'));
  for (const selector of ['a', '--list']) {
    const r = cli(file, selector);
    ok(r.code === 1 && r.stdout === '' && /^plan-block: the plan file .*latin1\.md is no UTF-8 text, so it is left as it was\. Save it as UTF-8, then run this again$/.test(r.stderr.trim()),
      `${selector} exits ${r.code} with the reason on stderr: ${r.stderr.trim()}`);
  }
}

section('stdout is byte-identical to the slice (the plan reaches the agent verbatim)');
{
  const printed = cli(SAMPLE, 'session-store').stdout;
  const parsed = parseBlocks(sampleText).find((b) => b.id === 'session-store').text;
  eq(printed.replace(/\r/g, ''), parsed, 'what the agent reads is what the user approved');
}

// ---------------------------------------------------------------------------------------------------
// The class that matters: inputs where the parser could return a WRONG answer at exit 0. Every case
// above this line is a fault `validate()` already throws on; these are the silent ones, and each was a
// live defect found by adversarial review rather than by the suite.
// ---------------------------------------------------------------------------------------------------

section('a header inside a fenced code block is an example, not a boundary');
{
  // Before the fix this minted a PHANTOM plan from the example (which would get a full build loop) and
  // truncated the real block at the opening fence, losing its remaining steps AND its gate — exit 0.
  const text = [
    '## Plan: real-one — the actual feature', 'gate: green', '',
    '## Implementation Steps',
    '1. The roadmap format looks like:', '',
    '```markdown',
    '## Plan: example-block — do not implement me', '',
    '## Gate',
    'build-only',
    '```', '',
    '2. Do the real work.', '',
    '## Gate',
    'green', '',
  ].join('\n');
  const blocks = parseBlocks(text);
  eq(blocks.length, 1, 'the fenced example is not a second plan');
  ok(blocks[0].text.includes('2. Do the real work.'), 'the real block keeps the steps after the fence');
  ok(blocks[0].text.includes('## Gate\ngreen'), 'and its own gate');
  eq(readGate(blocks[0].body), 'green', 'the fenced "build-only" example is not mistaken for the gate');
  eq(JSON.parse(emitList(blocks, 'test')).blocks.length, 1, '--list agrees');
}

section('a line that is no code fence never flips the fence state, so no later block or entry vanishes');
{
  // Two wrong flips cancel out, so the unclosed-fence check never saw the blocks dropped between them.
  const idsOf = (inOneAndThree) => {
    const body = (id) => ['one', 'three'].includes(id) ? inOneAndThree : ['body'];
    const text = ['one', 'two', 'three', 'four'].flatMap((id) => [`## Plan: ${id} - t`, 'gate: green', '', ...body(id), '']).join('\n');
    try { return parseBlocks(text).map((b) => b.id).join(','); } catch (e) { return e.message; }
  };
  eq(idsOf(['```npm test``` must pass.']), 'one,two,three,four', 'an inline-code line that starts with three backticks opens no fence');
  eq(idsOf(['```text', '```js', '## Plan: example - not a block', '```']), 'one,two,three,four', 'a run with an info string closes no fence, so the content line of an open fence stays content');
  eq(idsOf(['~~~ `sh` example', '## Plan: example - not a block', '~~~ ', 'after']), 'one,two,three,four', 'a tilde run opens a fence although its line holds a backtick, and trailing spaces still close it');
  eq(idsOf([`\`\`\`text${LINE_SEPARATOR}x`, '## Plan: example - not a block', '```']), 'one,two,three,four', 'an info string that holds a line separator still opens its fence');

  const inline = '```npm test``` must pass.';
  const fix = ['## Plan: a - t', 'mode: fix', 'gate: green', '', '### [a-1] first', '- severity: low', '', inline, '',
    '### [a-2] second', '- severity: low', '', '### [a-3] third', '- severity: low', '', inline, ''].join('\n');
  let issues = '';
  try { issues = parseBlocks(fix)[0].issues.map((e) => e.id).join(','); } catch (e) { issues = e.message; }
  eq(issues, 'a-1,a-2,a-3', 'the entries between two inline-code lines stay entries');
  ok(/file key "ordered" on line 5/.test(planFails(`# Title\n\n${inline}\n\nordered: true\n\n${inline}\n\n${ONE()}`)), 'a misplaced file key between two inline-code lines is still refused');
}

section('a heading that holds a line separator is still a heading');
{
  // `.` matches no U+2028, so such a header read as body text and its unit vanished into the one above it.
  const title = `a${LINE_SEPARATOR}b`;
  const blocks = parseBlocks(`## Plan: one - t\ngate: green\n\nbody\n\n## Plan: two - ${title}\nmode: fix\ngate: green\n\n### [x-y] ${title}\n- severity: low\n`);
  eq(blocks.map((b) => b.id).join(','), 'one,two', 'the block header is a boundary');
  eq(blocks[1]?.issues.map((e) => `${e.id}=${e.title}`).join(','), `x-y=${title}`, 'and the entry heading opens its entry');
}

section('an UNCLOSED fence throws — it used to delete every block after it, at exit 0');
{
  // `fence` is threaded across the whole file and was never inspected after the loop, so ONE unbalanced
  // marker left it open to EOF and every later header was read as an example. --list then printed a SHORTER
  // roadmap at exit 0: the missing units never run, and the survivor's gate becomes the merged tail's.
  const plan = ['## Plan: session-store — a', '', '## Implementation Steps', '```js',
    'const a = 1;', '', '## Plan: login-endpoint — b', '', '## Gate', 'build-only', ''].join('\n');
  ok(/unclosed "```" code fence/.test(failsWith0(plan)), 'the open fence is named and refused');
}

section('a column-0 header that misses the shape throws — it must never merge into its neighbour');
{
  // Neither a boundary nor an error before the fix, so the block merged into the previous one: `beta`
  // vanished from --list AND alpha's gate flipped green -> build-only (beta's), in one exit-0 answer.
  const noColon = '## Plan: alpha — a\n\nbody a\n\n## Gate\ngreen\n\n## Plan beta — b\n\nbody b\n\n## Gate\nbuild-only\n';
  ok(/malformed "## Plan:"/.test(failsWith0(noColon)), 'a forgotten colon is named and refused');
  ok(/## Plan beta — b/.test(failsWith0(noColon)), 'and the offending header is quoted back');

  const emptyId = '## Plan: alpha — a\n\nbody a\n\n## Gate\ngreen\n\n## Plan:\n\nbody b\n\n## Gate\nbuild-only\n';
  ok(/malformed "## Plan:"/.test(failsWith0(emptyId)), 'a colon with no id throws the same way');

  // Same mechanism, same exit-0 corruption, two more near-miss shapes: a space before the colon, and a
  // header one level too deep. Both were live-reproduced printing `[{ id: alpha, gate: build-only }]`.
  const spacedColon = '## Plan: alpha — a\n\nbody a\n\n## Gate\ngreen\n\n## Plan : beta — b\n\nbody b\n\n## Gate\nbuild-only\n';
  ok(/malformed "## Plan:"/.test(failsWith0(spacedColon)), 'a space before the colon is named and refused');
  ok(/## Plan : beta — b/.test(failsWith0(spacedColon)), 'and that header is quoted back too');

  const deepHeader = '## Plan: alpha — a\n\nbody a\n\n## Gate\ngreen\n\n### Plan: beta — b\n\nbody b\n\n## Gate\nbuild-only\n';
  ok(/malformed "## Plan:"/.test(failsWith0(deepHeader)), 'a "###" header throws rather than merging');

  // The kebab-token requirement is what keeps ordinary prose headings out of that throw.
  eq(parseBlocks('## Plan: alpha — a\n\n## Plan Rationale\n\nwhy\n\n## Gate\ngreen\n').length, 1,
    'a prose heading such as "## Plan Rationale" is still just body text');
}

section('an indented header throws — it must never be silently dropped');
{
  // 1-3 spaces still renders as a heading, so a human sees a plan the parser does not. Dropping it
  // silently removes a whole feature from the roadmap; --list would report N-1 plans at exit 0.
  const text = '## Plan: a — t\n\n## Implementation Steps\n1. Then:\n\n   ## Plan: b — lost feature\n\n## Gate\ngreen\n';
  ok(/indented "## Plan:"/.test(failsWith0(text)), 'named and refused');
  ok(/lost feature/.test(failsWith0(text)), 'and the offending header is quoted back');
}

section('a BOM does not swallow the first block');
{
  // `^` does not match before a BOM, so header 1 never matched and its whole block was absorbed by
  // "text before the first block is ignored" — one plan silently missing from --list.
  const blocks = parseBlocks('\uFEFF## Plan: first — a\n\n## Gate\ngreen\n\n## Plan: second — b\n\n## Gate\ngreen\n');
  eq(blocks.map((b) => b.id).join(','), 'first,second', 'both blocks survive');
}

section('the CLI still prints when its own path goes through a symlink or junction');
{
  // Node resolves the MAIN module through realpath, so comparing `import.meta.url` against the RAW argv[1]
  // makes `invokedDirectly` false through any link. The process then writes nothing and exits 0, bypassing
  // every loud failure above. An installed plugin dir, a subst drive or macOS /tmp -> /private/tmp all
  // trigger it.
  // Skipped where a link cannot be created (no privilege, no support) rather than failing for the machine.
  const dir = tempDir('aipg-plan-block-');
  const link = join(dir, 'tools');
  let linked = false;
  try {
    symlinkSync(join(REPO_ROOT, 'tools'), link, process.platform === 'win32' ? 'junction' : 'dir');
    linked = true;
  } catch { linked = false; }

  if (linked) {
    const viaLink = cliAt(join(link, 'plan-block.mjs'), SAMPLE, '--list');
    eq(viaLink.code, 0, 'exit 0 through the link');
    ok(viaLink.stdout.includes('session-store'), 'and it actually printed the control array, rather than nothing');
  } else {
    ok(true, 'skipped — this machine cannot create a link');
  }
}
