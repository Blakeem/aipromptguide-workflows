// tools/plan-entry.mjs: the backlog entry tool every develop backlog writer runs.
//
// What matters here is that each entry it appends reads back through plan-block's grammar with the next free id,
// that the files plan-edit.mjs and plan-pull.mjs parse keep their header, that list writes nothing, that closed-by
// adds one line and nothing else, that plan-edit.mjs reads the hold line as a hold on its block, that the closed-by
// line keeps the wording the develop guide's backlog steps read, and that a refused call writes nothing.
//
// Fixtures live under os.tmpdir(), never under tests/fixtures/, as in plan-edit.test.mjs.
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, section, ok, eq, tempDir } from './harness.mjs';
import { parseBlocks } from '../tools/plan-block.mjs';
import * as planEdit from '../tools/plan-edit.mjs';
import * as entryTool from '../tools/plan-entry.mjs';

const { appendEntry, run } = entryTool;
const { PLACEHOLDER } = planEdit;
const CLI = join(REPO_ROOT, 'tools/plan-entry.mjs');
const BOM = String.fromCharCode(0xfeff);
const tmpDir = () => tempDir('aipg-plan-entry-');
const read = (p) => readFileSync(p, 'utf8');
const BASE = ['--block', 'blk-a', '--run', 'Judgment Review', '--file-ref', 'src/a.js:3', '--category', 'correctness', '--size', 'small', '--decision', 'ACTIONABLE'];
const newEntry = (path, extra = []) => run(['new', '--file', path, ...BASE, ...extra]);
const throwsWith = (fn) => { try { fn(); return ''; } catch (e) { return e.message; } };
/** What `fn` returns, or the message it throws, so a failed call fails one assertion and not the file. */
const outputOf = (fn) => { try { return fn(); } catch (e) { return e.message; } };
const entriesOf = (path) => parseBlocks(read(path))[0].issues;
/** Every file of `dir` with its bytes, so a test can prove nothing was written. */
const snapshot = (dir) => JSON.stringify(Object.fromEntries(readdirSync(dir).map((name) => [name, read(join(dir, name))])));

/** A filled backlog file's text: one fix block `name` and one entry per { id, status, file, category, fix } item. */
const backlogText = (name, entries) => [`## Plan: ${name} - backlog from block blk-a of run r1`, 'mode: fix', 'gate: green', 'status: todo', '',
  ...entries.flatMap(({ id, status, file, category = 'correctness', fix = ['**Fix:** f'] }) => [`### [${id}] title of ${id}`, `- id: ${id}`,
    ...(status ? [`- status: ${status}`] : []), `- file: ${file}`, `- category: ${category}`, '- size: small', '- decision: ACTIONABLE', '**What:** w', ...fix, '']),
].join('\n');

section('new writes the header of a missing file, then appends entries with the next free id');
{
  const path = join(tmpDir(), 'bk-run-blk-a-1234abcd.md');
  const out = newEntry(path, ['--severity', 'low']);
  ok(out.startsWith('bk-run-blk-a-1234abcd-1\n'), `it prints the new id on its first line: ${JSON.stringify(out.split('\n')[0])}`);
  ok(/^Appended the entry \S+ to .+\. Read the file, replace the entry's title and each ".+" in it with the Edit tool, then run this tool's check verb on the file\.$/.test(out.split('\n')[1]),
    `its second line says to Read the file, to replace the title and each placeholder with the Edit tool, then to run check: ${out.split('\n')[1]}`);
  ok(read(path).startsWith('## Plan: bk-run-blk-a-1234abcd - backlog from block blk-a of run Judgment Review\nmode: fix\ngate: green\nstatus: todo\n\n### [bk-run-blk-a-1234abcd-1] '),
    'the header names the block and the run, as the writer hold of plan-edit.mjs args --backlog reads it');
  newEntry(path, ['--branch', 'aipg-unfinished/x', '--origin', 'E:/p/plan.md#blk-a', '--ledger', 'E:/s/gate/DISMISSED-blk-a.md', '--amended', 'E:/s/AMENDED-blk-a.md']);
  const [first, second] = entriesOf(path);
  eq(second.id, 'bk-run-blk-a-1234abcd-2', 'the second entry takes one past the highest n');
  eq(first.keys.map((k) => k.key).join(','), 'id,status,file,severity,category,size,decision', 'the key lines sit in grammar order');
  eq(JSON.stringify(second.values), JSON.stringify({ id: 'bk-run-blk-a-1234abcd-2', status: 'open', file: 'src/a.js:3', category: 'correctness', size: 'small', decision: 'ACTIONABLE',
    branch: 'aipg-unfinished/x', origin: 'E:/p/plan.md#blk-a', ledger: 'E:/s/gate/DISMISSED-blk-a.md', amended: 'E:/s/AMENDED-blk-a.md' }), 'a park entry carries its branch, origin, ledger and amended lines');
  ok(!('severity' in second.values), 'an entry given no --severity holds no severity line');
  ok(read(path).includes(`\n\n### [bk-run-blk-a-1234abcd-2] ${PLACEHOLDER}\n`), 'one blank line separates two entries');
}

section('new numbers past the highest n, keeps the header and sets a skip file to todo');
{
  const path = join(tmpDir(), 'bk-x.md');
  const text = '\uFEFF## Plan: bk-x - backlog from block old of run r0\r\nmode: fix\r\ngate: green\r\nstatus: skip\r\n\r\n### [bk-x-7] t\r\n- id: bk-x-7\r\n- status: fixed\r\n**What:** w\r\n**Fix:** f';
  writeFileSync(path, text);
  newEntry(path);
  const after = read(path);
  ok(after.startsWith('\uFEFF## Plan: bk-x - backlog from block old of run r0\r\n'), 'the BOM and the existing header stay');
  ok(after.includes('status: todo\r\n') && !after.includes('status: skip'), 'a skip file is set to todo');
  ok(after.includes('**Fix:** f\r\n\r\n### [bk-x-8] '), 'an unterminated last line is ended, a blank line follows, and the id is one past 7');
  ok(!after.replace(/\r\n/g, '').includes('\n'), 'the appended text takes the file\'s CRLF line ending');
}

section('a refused call writes nothing and names its cause');
{
  const dir = tmpDir();
  const plan = join(dir, 'plan.md');
  const planText = '## Plan: a\nmode: fix\ngate: green\n\n### [a-1] t\n- id: a-1\n\n## Plan: b\nmode: feature\ngate: green\n\nBody.\n';
  writeFileSync(plan, planText);
  ok(/is not a backlog file/.test(throwsWith(() => newEntry(plan))) && read(plan) === planText, 'a plan file of several blocks is refused and left as it was');
  const path = join(dir, 'bk-y.md');
  ok(/--size takes trivial \| small \| medium \| large/.test(throwsWith(() => run(['new', '--file', path, ...BASE.slice(0, 8), '--size', 'huge', '--decision', 'ACTIONABLE']))), 'a size outside the set is refused');
  ok(/--severity takes critical/.test(throwsWith(() => newEntry(path, ['--severity', 'nit']))), 'a severity outside the grammar is refused');
  ok(/missing --decision/.test(throwsWith(() => run(['new', '--file', path, ...BASE.slice(0, 10)]))), 'a missing required flag is named');
  ok(/one non-blank line/.test(throwsWith(() => newEntry(path, ['--origin', 'a\n- status: fixed']))), 'a multi-line value is refused, so no key line can be smuggled in');
  ok(/usage:/.test(throwsWith(() => newEntry(path, ['--severity', 'low', '--severity', 'low']))), 'a repeated flag is refused');
  ok(/--block takes a block id, a kebab slug/.test(throwsWith(() => run(['new', '--file', path, '--block', 'Block A', ...BASE.slice(2)]))),
    'a block id the WRITER_TITLE pattern of plan-edit.mjs cannot read is refused');
  ok(/ends \.md/.test(throwsWith(() => run(['new', '--file', join(dir, 'bk-y.txt'), ...BASE]))), 'a file that is not .md is refused');
  ok(throwsWith(() => read(path)) !== '', 'no refused call created the file');
  const untrimmed = { file: ' src/a.js:3 ', category: 'correctness', size: 'small', decision: 'ACTIONABLE' };
  ok(/the entry bk-y-1 would not read back from .* \(--file-ref\), so nothing was written/.test(throwsWith(() => appendEntry('', path, { blockId: 'blk-a', runId: 'r1', values: untrimmed }))),
    'a value the parser reads back changed is refused, naming its flag');
}

section('new and list refuse a path no reader of the backlog can match, and a park entry may name any path');
{
  const dir = tmpDir();
  const path = join(dir, 'bk-p.md');
  const at = (fileRef, category = 'correctness') => ['new', '--file', path, '--block', 'blk-a', '--run', 'r1', '--file-ref', fileRef, '--category', category, '--size', 'small', '--decision', 'ACTIONABLE'];
  const refusal = (flag, value) => `${flag} takes a repo path, got "${value}". Give one path relative to the repo root with at most one line suffix, such as src/a.js:12 or src/a.js:12-20`;
  for (const value of ['E:/repo/tools/z.mjs:3', 'E:\\repo\\tools\\z.mjs:3', '/repo/tools/z.mjs', 'tools/x.mjs:3, tools/y.mjs:4', 'tools/x.mjs:3 and tools/y.mjs', ':12', './']) {
    eq(outputOf(() => run(at(value))), refusal('--file-ref', value), `new refuses "${value}"`);
    eq(outputOf(() => run(['list', '--dir', dir, '--path', value])), refusal('--path', value), `and so does list`);
  }
  eq(snapshot(dir), '{}', 'no refused new wrote a file');
  ok(/usage:/.test(throwsWith(() => newEntry(path, ['--branch', '--origin']))) && snapshot(dir) === '{}', 'a flag that stands where a value belongs is a usage error');
  ok(outputOf(() => run(at('E:/plans/work.md', 'unfinished'))).startsWith('bk-p-1\n'), 'new --category unfinished accepts the absolute path of a plan file');
  ok(outputOf(() => run(at('tools/x.mjs:3, 7-9'))).startsWith('bk-p-2\n'), 'a list of lines of one file is accepted');
  ok(outputOf(() => run(['list', '--dir', dir, '--path', 'tools/x.mjs'])).startsWith('bk-p-2 (open) tools/x.mjs:3, 7-9 '), 'and list finds that entry by its file');
  ok(outputOf(() => run(at('docs/a, b.md:3'))).startsWith('bk-p-3\n'), 'a file name that holds a comma and a space is accepted');
  ok(outputOf(() => run(['list', '--dir', dir, '--path', 'docs/a, b.md'])).startsWith('bk-p-3 (open) docs/a, b.md:3 '), 'and list finds that entry by its file');
}

section('check reports each placeholder and the grammar error, and passes a filled file');
{
  const path = join(tmpDir(), 'bk-z.md');
  newEntry(path);
  const pending = throwsWith(() => run(['check', path]));
  ok(/3 problem\(s\)/.test(pending) && /placeholder on line 6 of entry bk-z-1/.test(pending), `each placeholder is listed by line and entry: ${pending.split('\n')[1]}`);
  writeFileSync(path, read(path).replace(`] ${PLACEHOLDER}`, '] a title').replace(`**What:** ${PLACEHOLDER}`, '**What:** w').replace(`**Fix:** ${PLACEHOLDER}`, '**Fix:** f'));
  eq(run(['check', path]), `ok: ${path}\n`, 'a filled file passes');
  writeFileSync(path, read(path).replace('- size: small', '- effort: small'));
  ok(/grammar: .*renamed to "size"/.test(throwsWith(() => run(['check', path]))), 'a grammar error is reported');
  writeFileSync(path, read(path).replace('- effort: small', '- size: small').replace('**What:** w', `**What:** a check that flags "${PLACEHOLDER}"
    **Fix:** ${PLACEHOLDER}`));
  eq(run(['check', path]), `ok: ${path}
`, 'a placeholder quoted inside a filled field, or on an indented line, is filled text');
}

section('the CLI prints the id on stdout and a refusal on stderr with exit 1');
{
  const path = join(tmpDir(), 'bk-cli.md');
  const out = execFileSync(process.execPath, [CLI, 'new', '--file', path, ...BASE], { encoding: 'utf8' });
  ok(out.startsWith('bk-cli-1\n'), 'exit 0 prints the id first');
  let code = 0;
  let stderr = '';
  try {
    execFileSync(process.execPath, [CLI, 'check', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) { code = e.status; stderr = String(e.stderr); }
  ok(code === 1 && /^plan-entry: .*3 problem\(s\)/.test(stderr), `an unfilled file fails check with exit 1 on stderr (exit ${code})`);
}

section('list prints the entries that name a file, open ones first, then the rule line, and writes nothing');
{
  const dir = tmpDir();
  const list = (folder, path) => outputOf(() => run(['list', '--dir', folder, '--path', path]));
  writeFileSync(join(dir, 'bk-a.md'), backlogText('bk-a', [
    { id: 'bk-a-1', status: 'fixed', file: 'src/a.mjs:20-30' },
    { id: 'bk-a-2', status: 'open', file: 'src/a.mjs:10' },
    { id: 'bk-a-3', status: 'open', file: 'src/a.mjs.bak:1' },
    { id: 'bk-a-4', status: 'open', file: 'src/a.mjs:2', category: 'unfinished' },
  ]));
  writeFileSync(join(dir, 'bk-b.md'), backlogText('bk-b', [
    { id: 'bk-b-1', status: 'stale', file: './src/a.mjs' },
    { id: 'bk-b-2', file: 'src\\a.mjs:5' },
    { id: 'bk-b-3', status: 'needs-attention', file: 'src/a.mjs:7' },
  ]));
  writeFileSync(join(dir, 'bk-c.md'), backlogText('bk-c', [{ id: 'bk-c-1', status: 'open', file: 'src/a.mjs:1' }]).replace('- size: small', '- effort: small'));
  writeFileSync(join(dir, 'other.md'), backlogText('not-other', [{ id: 'o-1', status: 'open', file: 'src/a.mjs:1' }]));
  writeFileSync(join(dir, 'bk-d.txt'), backlogText('bk-d', [{ id: 'bk-d-1', status: 'open', file: 'src/a.mjs:1' }]));
  const before = snapshot(dir);

  const out = list(dir, 'src/a.mjs:40');
  const lines = out.split('\n');
  eq(lines.slice(0, 5).join('\n'), ['bk-a-2 (open) src/a.mjs:10 title of bk-a-2', 'bk-b-2 (open) src\\a.mjs:5 title of bk-b-2', 'bk-b-3 (needs-attention) src/a.mjs:7 title of bk-b-3',
    'bk-a-1 (fixed) src/a.mjs:20-30 title of bk-a-1', 'bk-b-1 (stale) ./src/a.mjs title of bk-b-1'].join('\n'),
  'each entry that names the file prints "<id> (<status>) <file value> <title>", open, needs-attention and status-less first, then fixed and stale, across files; a line, a range, ./ and a backslash match, a longer path and the unfinished category do not');
  ok(/^rule: write no new entry when an entry above whose status is open or needs-attention already holds what you record\. When only a fixed or stale entry above holds it, write the entry and name that entry's id in its \*\*What:\*\*/.test(lines[5] ?? ''),
    `the rule line follows the entry lines: ${lines[5]}`);
  ok(/^note: skipped .*bk-c\.md: /.test(lines[6] ?? '') && /^note: skipped .*other\.md: .*is not a backlog file/.test(lines[7] ?? ''), `a file that fails to parse and one that is no backlog file are each named by a note line: ${lines.slice(6).join(' | ')}`);
  eq(lines.length, 9, 'and nothing else is printed, so a file that is not .md is not read');
  eq(snapshot(dir), before, 'list writes nothing');
  eq(list(dir, './src/a.mjs:3-4'), out, 'a path given with a range and a leading ./ lists the same entries');

  eq(list(tmpDir(), 'src/a.mjs'), 'no entry names src/a.mjs\n', 'an empty folder prints that no entry names the path');
  eq(list(join(dir, 'missing'), 'src/a.mjs'), 'no entry names src/a.mjs\n', 'a missing folder prints the same');
  ok(list(dir, 'src/b.mjs').startsWith('no entry names src/b.mjs\nnote: skipped '), 'a folder whose entries name other files prints the same, then the notes');
  ok(/missing --path/.test(throwsWith(() => run(['list', '--dir', dir]))), 'a missing flag is named');
  ok(/--dir takes one non-blank line/.test(throwsWith(() => run(['list', '--dir', ' ', '--path', 'a.js']))), 'a blank value is refused');
  ok(/--path takes one non-blank line/.test(throwsWith(() => run(['list', '--dir', dir, '--path', 'a.js\nb.js']))), 'a multi-line value is refused');
  ok(/--path takes a repo path, got ":12"/.test(throwsWith(() => run(['list', '--dir', dir, '--path', ':12']))), 'a path that is only a line suffix is refused');
  ok(/usage:/.test(throwsWith(() => run(['list', '--dir', dir, '--path', 'a.js', '--file', 'x']))), 'a flag list does not take is refused');
}

section('new --parked-with writes the hold line after the **Fix:** line, and args --backlog holds that entry');
{
  const dir = tmpDir();
  const path = join(dir, 'bk-p.md');
  const hold = entryTool.parkedWithLine?.('other-block') ?? '';
  const parsed = hold.match(planEdit.PARKED_WITH ?? /$^/);
  ok(parsed?.[0] === hold && parsed[1] === 'other-block', `plan-edit.mjs's PARKED_WITH reads the entire hold line and its block id: ${JSON.stringify(parsed)}`);
  newEntry(path, ['--parked-with', 'other-block']);
  newEntry(path);
  ok(read(path).includes(`**Fix:** ${PLACEHOLDER}\n${hold}\n\n### [bk-p-2] `), 'the hold line directly follows the **Fix:** line, and an entry without the flag holds none');
  const refused = join(dir, 'bk-q.md');
  ok(/--parked-with takes a block id, a kebab slug/.test(throwsWith(() => newEntry(refused, ['--parked-with', 'Other Block']))) && throwsWith(() => read(refused)) !== '',
    'a --parked-with that is not a kebab slug is refused and writes nothing');

  writeFileSync(path, read(path).replaceAll(`] ${PLACEHOLDER}`, '] a title').replaceAll(`**What:** ${PLACEHOLDER}`, '**What:** w').replaceAll(`**Fix:** ${PLACEHOLDER}`, '**Fix:** f'));
  const args = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/plan-edit.mjs'), 'args', '--backlog', dir], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: tmpDir() } });
  ok(args.status === 0 && /kept the hold on bk-p-1 in .*bk-p\.md: no run record names block other-block/.test(args.stderr) && !/bk-p-2/.test(args.stderr),
    `args --backlog holds the entry with the hold line and builds the file for the other one (exit ${args.status}): ${args.stderr.trim()}`);
}

section('closed-by inserts the closed-by line after the last line of the entry\'s **Fix:** text and changes no other byte');
{
  const dir = tmpDir();
  const path = join(dir, 'bk-c.md');
  const parked = '**Parked with:** block blk-z. Hold this entry until that block is done or skip.';
  const text = backlogText('bk-c', [
    { id: 'bk-c-1', status: 'open', file: 'a.js:1' },
    { id: 'bk-c-2', status: 'open', file: 'a.js:2', fix: ['**Fix:** first line', 'second line', '  - an indented item', parked] },
    { id: 'bk-c-3', status: 'fixed', file: 'a.js:3', fix: ['**Fix:** g', 'more'] },
  ]).trimEnd();
  writeFileSync(path, text);
  const line = '**Closed by:** block blk-a r2 of run Run 1. Confirm before the entry is built that the accepted baseline holds the fix.';
  eq(entryTool.closedByLine?.('blk-a', 2, 'Run 1') ?? null, line, 'the tool\'s closed-by line keeps the wording the develop guide\'s backlog steps read');
  const closeBy = (folder, entry, extra = []) => run(['closed-by', '--dir', folder, '--entry', entry, '--block', 'blk-a', '--round', '2', '--run', 'Run 1', ...extra]);
  const closed = (folder, entry) => outputOf(() => closeBy(folder, entry));

  eq(closed(dir, 'bk-c-1'), `closed-by: bk-c-1 in ${path}\n`, 'it prints the entry and its file');
  const one = text.replace('**Fix:** f\n', `**Fix:** f\n${line}\n`);
  eq(read(path), one, 'after a one-line **Fix:** the closed-by line is the one added line');
  closed(dir, 'bk-c-2');
  const several = one.replace('  - an indented item\n', `  - an indented item\n${line}\n`);
  eq(read(path), several, 'after a several-line **Fix:** the line follows its last line and comes before a line that starts with **');
  closed(dir, 'bk-c-3');
  eq(read(path), `${several}\n${line}`, 'a **Fix:** text that ends the file takes the line after its last line');
  eq(parseBlocks(read(path))[0].issues.map((e) => e.values.status).join(','), 'open,open,fixed', 'each entry keeps its status');
  eq(outputOf(() => run(['check', path])), `ok: ${path}\n`, 'check passes the file');
  const done = read(path);
  ok(/^closed-by: bk-c-1 in .*, which already held the line/.test(closed(dir, 'bk-c-1')) && read(path) === done, 'a repeated call leaves the file as it was and exits 0');

  const crlf = join(dir, 'bk-d.md');
  const crlfText = `${BOM}${backlogText('bk-d', [{ id: 'bk-d-1', status: 'open', file: 'a.js:1' }]).replace(/\n/g, '\r\n')}`;
  writeFileSync(crlf, crlfText);
  closed(dir, 'bk-d-1');
  eq(read(crlf), crlfText.replace('**Fix:** f\r\n', `**Fix:** f\r\n${line}\r\n`), 'the line takes the file\'s CRLF ending, and the BOM stays');

  const fenced = tmpDir();
  const fencedPath = join(fenced, 'bk-h.md');
  const code = ['```js', 'const a = 1;', '', '# a comment', '**not a key**', '```', 'after the fence'];
  const fencedText = backlogText('bk-h', [
    { id: 'bk-h-1', status: 'open', file: 'a.js:1', fix: ['**Fix:** replace the loop with:', ...code] },
    { id: 'bk-h-2', status: 'open', file: 'a.js:2', fix: ['~~~', '**Fix:** an example inside a fence', '~~~', '**Fix:** real'] },
  ]);
  writeFileSync(fencedPath, fencedText);
  closed(fenced, 'bk-h-1');
  closed(fenced, 'bk-h-2');
  eq(read(fencedPath), fencedText.replace('after the fence\n', `after the fence\n${line}\n`).replace('**Fix:** real\n', `**Fix:** real\n${line}\n`),
    'a fenced code block in the **Fix:** text counts whole, and a **Fix:** line inside a fence is passed over');

  const bad = tmpDir();
  writeFileSync(join(bad, 'bk-e.md'), backlogText('bk-e', [{ id: 'twin-1', status: 'open', file: 'a.js:1' }]));
  writeFileSync(join(bad, 'bk-f.md'), backlogText('bk-f', [{ id: 'twin-1', status: 'open', file: 'a.js:1' }]));
  writeFileSync(join(bad, 'bk-g.md'), backlogText('bk-g', [{ id: 'bk-g-1', status: 'open', file: 'a.js:1', fix: [] }]));
  writeFileSync(join(bad, 'bk-n.md'), backlogText('not-bk-n', [{ id: 'n-1', status: 'open', file: 'a.js:1' }]));
  writeFileSync(join(bad, 'bk-u.md'), `${backlogText('bk-u', [{ id: 'bk-u-1', status: 'open', file: 'a.js:1' }])}\n\`\`\`\n`);
  const before = { dir: snapshot(dir), bad: snapshot(bad) };
  ok(/missing --run/.test(throwsWith(() => run(['closed-by', '--dir', dir, '--entry', 'bk-c-1', '--block', 'blk-a', '--round', '2']))), 'a missing flag is named');
  ok(/--entry takes one non-blank line/.test(throwsWith(() => closeBy(dir, ' '))), 'a blank value is refused');
  ok(/--run takes one non-blank line/.test(throwsWith(() => run(['closed-by', '--dir', dir, '--entry', 'bk-c-1', '--block', 'blk-a', '--round', '2', '--run', 'a\nb']))), 'a multi-line value is refused');
  ok(/--round takes a round number, a positive integer, got "r2"/.test(throwsWith(() => run(['closed-by', '--dir', dir, '--entry', 'bk-c-1', '--block', 'blk-a', '--round', 'r2', '--run', 'r']))), 'a round that is not a positive integer is refused');
  ok(/--block takes a block id, a kebab slug/.test(throwsWith(() => run(['closed-by', '--dir', dir, '--entry', 'bk-c-1', '--block', 'Blk A', '--round', '2', '--run', 'r']))), 'a block id that is not a kebab slug is refused');
  ok(/no entry bk-c-9 in the backlog files of /.test(throwsWith(() => closeBy(dir, 'bk-c-9'))), 'an unknown entry id is refused');
  ok(/no entry bk-c-1 in the backlog files of .*missing, which does not exist/.test(throwsWith(() => closeBy(join(dir, 'missing'), 'bk-c-1'))), 'a missing folder is named');
  ok(/the entry id twin-1 is in 2 files, .*bk-e\.md, .*bk-f\.md/.test(throwsWith(() => closeBy(bad, 'twin-1'))), 'an id two files hold is refused, naming both');
  ok(/the entry bk-g-1 in .*bk-g\.md holds no \*\*Fix:\*\* line/.test(throwsWith(() => closeBy(bad, 'bk-g-1'))), 'an entry with no **Fix:** line is refused');
  ok(/no entry bk-u-1 in the backlog files of .*, and cannot parse .*bk-u\.md/.test(throwsWith(() => closeBy(bad, 'bk-u-1'))), 'an id no parsed file holds names each file that fails to parse');
  ok(/bk-n\.md is not a backlog file/.test(throwsWith(() => closeBy(bad, 'n-1'))), 'an entry in a file that is no backlog file is refused');
  const notFolder = join(bad, 'bk-e.md');
  ok(/cannot read the backlog folder .*bk-e\.md/.test(throwsWith(() => closeBy(notFolder, 'twin-1'))), 'a --dir that is a file is refused');
  ok(/cannot read the backlog folder .*bk-e\.md/.test(throwsWith(() => run(['list', '--dir', notFolder, '--path', 'a.js']))), 'list refuses a --dir that is a file');
  eq(JSON.stringify({ dir: snapshot(dir), bad: snapshot(bad) }), JSON.stringify(before), 'no refused call wrote a file');
}

section('new, check and closed-by refuse a backlog file that is no UTF-8 text, and it keeps its bytes');
{
  // A Windows-1252 editor saves é as the one byte 0xE9, which a UTF-8 decode turns into U+FFFD on the write back.
  const dir = tmpDir();
  const path = join(dir, 'bk-l.md');
  const latin1 = Buffer.from(backlogText('bk-l', [{ id: 'bk-l-1', status: 'open', file: 'a.js:1', fix: [`**Fix:** caf${String.fromCharCode(0xe9)}`] }]), 'latin1');
  writeFileSync(path, latin1);
  const refusal = /^the plan file .*bk-l\.md is no UTF-8 text, so it is left as it was\. Save it as UTF-8, then run this again$/;
  ok(refusal.test(throwsWith(() => newEntry(path))), 'new refuses the file and names it');
  ok(refusal.test(throwsWith(() => run(['check', path]))), 'check refuses it, since every other reader does');
  ok(/^no entry names a\.js\nnote: skipped .*bk-l\.md: the plan file .*bk-l\.md is no UTF-8 text/.test(outputOf(() => run(['list', '--dir', dir, '--path', 'a.js']))), 'list skips it with a note, as it skips each file no reader takes');
  ok(refusal.test(throwsWith(() => run(['closed-by', '--dir', dir, '--entry', 'bk-l-1', '--block', 'blk-a', '--round', '2', '--run', 'r']))), 'closed-by refuses it');
  ok(readFileSync(path).equals(latin1), 'the file keeps each byte');
}

section('list and closed-by read a linked backlog file, as args --backlog does');
{
  const dir = tmpDir();
  const target = join(tmpDir(), 'bk-l.md');
  writeFileSync(target, backlogText('bk-l', [{ id: 'bk-l-1', status: 'open', file: 'a.js:1' }]));
  let linked = true;
  // A symlink on Windows needs Developer Mode or an elevated shell, so this case skips without it.
  try { symlinkSync(target, join(dir, 'bk-l.md'), 'file'); } catch (err) {
    if (err.code !== 'EPERM') throw err;
    linked = false;
    console.log('      note: symlinkSync raised EPERM (no symlink privilege), the linked file case is skipped');
  }
  if (linked) {
    ok(outputOf(() => run(['list', '--dir', dir, '--path', 'a.js'])).startsWith('bk-l-1 (open) a.js:1 '), 'list prints the linked file\'s entry');
    ok(outputOf(() => run(['closed-by', '--dir', dir, '--entry', 'bk-l-1', '--block', 'blk-a', '--round', '1', '--run', 'r'])).startsWith('closed-by: bk-l-1 in '),
      'closed-by finds the linked file\'s entry');
  }
}
