// tools/risk-check.mjs: the risk file checker develop's CLASSIFY phase and acceptance's sweep check run.
//
// What matters here is that a skeleton never passes, that each format error is named, that a rerun search finds a
// hit written inside an escaped source string, and that the low-risk line follows the answers.
//
// Fixtures live under os.tmpdir(), never under tests/fixtures/, as in plan-entry.test.mjs.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPO_ROOT, section, ok, eq, tempDir } from './harness.mjs';
import { FORMAT, NO_CHANGES, RISK_KEYS, SNAPSHOT_LINE, SWEEP_HEADING, changedNames, codeNames, parseRiskFile, repoPath, run, searchForms, skeleton } from '../tools/risk-check.mjs';
import * as riskCheck from '../tools/risk-check.mjs';

const UNCOVERED_NOTE = riskCheck.UNCOVERED_NOTE ?? '<no UNCOVERED_NOTE export>';
const INVISIBLE_NOTE = riskCheck.INVISIBLE_NOTE ?? '<no INVISIBLE_NOTE export>';
const invisibleLines = riskCheck.invisibleLines ?? (() => ['<no invisibleLines export>']);
// Built from code points, so this file holds none of the characters the tool reports.
const cp = (n) => String.fromCodePoint(n);

const UID = typeof process.getuid === 'function' ? process.getuid() : null;
const tmpDir = () => tempDir('aipg-risk-check-');
const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();

/** A repo holding `files`, and the tree id of its working tree. */
function fixtureRepo(files) {
  const repo = tmpDir();
  git(repo, ['init', '-q']);
  // A user-level autocrlf would warn on each fixture file and change no byte the test reads.
  git(repo, ['config', 'core.autocrlf', 'false']);
  return { repo, tree: writeTree(repo, files) };
}

/** Writes `files` into the repo's working tree, and returns the tree id of the result. */
function writeTree(repo, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(repo, ['add', '-A']);
  return git(repo, ['write-tree']);
}

const FILES = {
  'src/a.mjs': "const one = 'the old rule';\nconst two = 'a block\\'s rule';\n",
  'src/b.md': 'The old rule lives here.\nthe old rule again\n',
  'gen/snap.md': 'the old rule\nthe old rule\nthe old rule\n',
};
const answers = (systems = 'no') => [`- Systems: ${systems}`, '- Paths: no', '- Critical code: no: reads only', '- Assumptions: no.'];
const fileOf = (tree, body) => [`Snapshot: ${tree}`, '', '## src/a.mjs:1', ...answers(), '', '## Sweep', ...body, ''].join('\n');
const check = (repo, tree, text, snapshot = tree) => {
  const path = join(tmpDir(), 'risk-x-r1.md');
  writeFileSync(path, text);
  return { path, ...run([path, '--repo', repo, '--snapshot', snapshot]) };
};
const ALL_HITS = [
  'search: the old rule',
  'scope: src gen',
  '- src/a.mjs:1 updated: the constant',
  '- src/b.md:2 unaffected: prose example',
  '- gen/snap.md (3 hits) unaffected: generated, the gate checks it',
];

section('a missing file gets a printed skeleton and no write, and the skeleton never passes');
{
  const { repo, tree } = fixtureRepo(FILES);
  const path = join(tmpDir(), 'nested', 'risk-x-r1.md');
  const first = run([path, '--repo', repo, '--snapshot', tree]);
  const printed = first.lines.join('\n');
  eq(first.code, 1, 'a missing file exits 1, since no file is filled');
  ok(first.lines[0].startsWith(`no risk file at ${path}. Write it from the skeleton below`), `the first line says the file is missing and to write it from the skeleton (${first.lines[0]})`);
  ok(printed.includes('A risk file holds, in this order:') && printed.endsWith(skeleton(tree).trimEnd()), 'it prints the format, then the skeleton with the snapshot id it was given');
  ok(!existsSync(path) && !existsSync(dirname(path)), 'and writes no file or folder');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, skeleton(tree));
  const second = run([path, '--repo', repo, '--snapshot', tree]);
  eq(second.code, 1, 'an unfilled skeleton fails the check');
  ok(second.lines.filter((l) => l.includes("still holds the skeleton's placeholder")).length === 8, `each of the 8 slots is named (${second.lines.length} lines)`);
  ok(!second.lines.some((l) => l.startsWith('low risk:')), 'an unfilled answer prints no low-risk line');
}

section('a complete file passes and prints the low-risk line from its answers');
{
  const { repo, tree } = fixtureRepo(FILES);
  const clean = check(repo, tree, fileOf(tree, ALL_HITS));
  eq(clean.lines.join('\n'), `ok: ${clean.path}\nlow risk: yes`, 'every answer no: ok, then low risk: yes');
  eq(clean.code, 0, 'and exit 0');
  const risky = check(repo, tree, fileOf(tree, ALL_HITS).replace('- Systems: no', '- Systems: yes: edits two engines'));
  eq(risky.lines.at(-1), 'low risk: no', 'one yes answer makes the change not low risk');
  eq(risky.code, 0, 'a yes answer is no problem');
  const noHit = check(repo, tree, fileOf(tree, [...ALL_HITS, '', 'search: a phrase no file holds', 'scope: .']));
  eq(noHit.code, 0, 'a search that finds no hit passes with no hit line');
  ok(FORMAT.includes('A search that finds no hit holds\n      its search: and scope: lines and no hit line.'), 'the format says a search with no hit takes no hit line');
  eq(parseRiskFile(fileOf(tree, ['search:   runtime:  \t', 'scope: .'])).searches[0]?.literal, 'runtime:', 'a search text loses the spaces and tabs at both ends');
  ok(FORMAT.includes('The tool trims spaces and tabs at both ends of <text>'), 'the format says a search text is trimmed');
  const none = check(repo, tree, `Snapshot: ${tree}\n\nNo changes.\n`);
  eq(none.lines.join('\n'), `ok: ${none.path}\nlow risk: yes`, 'a round that changed nothing passes as low risk');
  const absolute = check(repo, tree, fileOf(tree, ALL_HITS.map((l) => l.replace('- src/a.mjs:1', `- ${repo.replace(/\\/g, '/')}/src/a.mjs:1`))));
  eq(absolute.code, 0, 'a hit written as an absolute path inside the repo matches');
}

section('the rerun search finds every hit the file leaves out, in plain and escaped forms');
{
  const { repo, tree } = fixtureRepo(FILES);
  const leftOut = check(repo, tree, fileOf(tree, ALL_HITS.filter((l) => !l.includes('src/b.md'))));
  eq(leftOut.code, 1, 'a left-out hit fails the check');
  ok(leftOut.lines.some((l) => l === 'left out: the search on line 10 ("the old rule") finds src/b.md:2: the old rule again'), `the left-out hit is named with its text: ${leftOut.lines.join(' | ')}`);
  const printedAt = leftOut.lines.indexOf('left out: the search on line 10 ("the old rule") finds src/b.md:2: the old rule again');
  eq(leftOut.lines[printedAt + 1], '- src/b.md:2 updated|unaffected: <reason>', 'the sweep line for the hit prints right under its left out line');
  ok(leftOut.lines.includes('1 problem(s):'), 'a left-out hit counts as one problem, whatever lines it prints');
  const withLine = (line) => fileOf(tree, [...ALL_HITS.filter((l) => !l.includes('src/b.md')), line]);
  eq(check(repo, tree, withLine('- src/b.md:2 unaffected: prose example')).code, 0, 'the printed line passes once its verdict and reason are filled in');
  const asPrinted = check(repo, tree, withLine(leftOut.lines[printedAt + 1]));
  ok(asPrinted.code === 1 && asPrinted.lines.some((l) => l.startsWith('error:') && l.includes('keeps `updated|unaffected` as printed, and a hit line takes one verdict')), `the line as printed fails the check: ${asPrinted.lines.join(' | ')}`);
  const unreasoned = check(repo, tree, withLine('- src/b.md:2 updated: <reason>'));
  ok(unreasoned.code === 1 && unreasoned.lines.some((l) => l.startsWith('error:') && l.includes('still holds the printed reason `<reason>`')), `a verdict kept with the printed reason fails the check: ${unreasoned.lines.join(' | ')}`);
  ok(!leftOut.lines.some((l) => l.includes('src/b.md:1')), 'the search is case-sensitive, so "The old rule" is no hit');
  eq(leftOut.lines.at(-1), 'low risk: yes', 'the low-risk line still prints');
  ok(!leftOut.lines.includes(FORMAT), 'a left-out hit alone prints no format');
  const escaped = check(repo, tree, fileOf(tree, ["search: block's rule", 'scope: .']));
  ok(escaped.lines.some((l) => l.startsWith('left out:') && l.includes("src/a.mjs:2: const two = 'a block\\'s rule';")),
    `a hit written as block\\'s in a single-quoted string is found: ${escaped.lines.join(' | ')}`);
  const listed = check(repo, tree, fileOf(tree, ["search: block's rule", 'scope: .', '- src/a.mjs:2 updated: the string']));
  eq(listed.code, 0, 'and listing it passes');
}

section('each sweep line that the search contradicts is an error');
{
  const { repo, tree } = fixtureRepo(FILES);
  const errorsOf = (body) => check(repo, tree, fileOf(tree, body)).lines.filter((l) => l.startsWith('error:'));
  ok(errorsOf([...ALL_HITS, '- src/a.mjs:9 unaffected: gone']).some((l) => l.includes('lists src/a.mjs:9, where the search on line 10 finds no hit')), 'a listed hit the search does not find');
  ok(errorsOf(ALL_HITS.map((l) => l.replace('(3 hits)', '(4 hits)'))).some((l) => l.includes('counts 4 hit(s) in gen/snap.md, and the search finds 3 there')), 'a hit count that differs');
  ok(errorsOf([...ALL_HITS, '- gen/snap.md (3 hits) unaffected: again']).some((l) => l.includes('counts the hits in gen/snap.md a second time')), 'a path counted twice');
  ok(errorsOf([...ALL_HITS, '- src/a.mjs:1 updated: twice']).some((l) => l.includes('lists src/a.mjs:1 a second time')), 'a hit listed twice');
  ok(errorsOf(ALL_HITS.map((l) => l.replace('scope: src gen', 'scope: src nowhere'))).some((l) => l.includes('the scope "nowhere" names no file')), 'a scope that names no file');
}

section('the <n> hits form covers every hit of a source file whose hits share one reason');
{
  const { repo, tree } = fixtureRepo({ ...FILES, 'src/other.mjs': "const RULE = 'the old rule';\nuse('the old rule');\nlog('the old rule');\n" });
  const withCount = (n) => check(repo, tree, fileOf(tree, [...ALL_HITS, `- src/other.mjs (${n} hits) unaffected: its own constant of the same name`]));
  const counted = withCount(3);
  eq(counted.lines.join('\n'), `ok: ${counted.path}\nlow risk: yes`, `a count line for a file that is not generated passes with the right count: ${counted.lines.join(' | ')}`);
  const miscounted = withCount(2);
  ok(miscounted.code === 1 && miscounted.lines.some((l) => l.startsWith('error:') && l.includes('counts 2 hit(s) in src/other.mjs, and the search finds 3 there')),
    `and fails with a wrong count: ${miscounted.lines.join(' | ')}`);
  ok(FORMAT.replace(/\s+/g, ' ').includes('The <n> hits form covers every hit in one file. It fits a generated file the gate checks, and a file whose every hit is unaffected for the one reason the line gives, such as its own constant of the same name. Any other file takes one line per hit.'),
    'the format says the count line fits a generated file and a file whose hits share one unaffected reason');
}

section('more than ten hits one search leaves out in one file print as one left out line that holds the count line');
{
  const lines = (n) => Array.from({ length: n }, (_, i) => `the old rule ${i + 1}`).join('\n') + '\n';
  const { repo, tree } = fixtureRepo({ 'big/many.md': lines(12), 'big/ten.md': lines(10) });
  const COUNT_LINE = '- big/many.md (12 hits) updated|unaffected: <reason>';
  const FOLDED = `left out: the search on line 10 ("the old rule") finds 11 hits in big/many.md that the file leaves out. One line covers the 12 hits there: ${COUNT_LINE}`;
  const sweep = (hitLines) => check(repo, tree, fileOf(tree, ['search: the old rule', 'scope: big', ...hitLines]));
  const eleven = sweep(['- big/many.md:1 unaffected: an example']);
  const leftOut = eleven.lines.filter((l) => l.startsWith('left out:'));
  eq(leftOut.filter((l) => l.includes('big/many.md')).join('\n'), FOLDED,
    `eleven left-out hits in one file print one line that names the search and holds the count of every hit there: ${eleven.lines.join(' | ')}`);
  eq(eleven.lines[eleven.lines.indexOf(FOLDED) + 1], 'left out: the search on line 10 ("the old rule") finds big/ten.md:1: the old rule 1', 'no hit line of the folded file follows its line');
  eq(leftOut.filter((l) => l.includes('big/ten.md')).length, 10, 'ten left-out hits in one file print one line each');
  eq(eleven.lines.filter((l) => l.startsWith('- big/ten.md:')).length, 10, 'each with its sweep line under it');
  eq(eleven.lines[0], '11 problem(s):', 'the folded line counts as one problem');
  const ten = sweep(['- big/many.md:1 unaffected: an example', '- big/many.md:2 unaffected: an example']);
  eq(ten.lines.filter((l) => l.startsWith('left out:') && l.includes('big/many.md:')).length, 10, `ten left-out hits of the larger file print one line each: ${ten.lines.join(' | ')}`);
  ok(!ten.lines.some((l) => l.includes('(12 hits)')), 'and print no count line');
  const filled = (verdict) => sweep([COUNT_LINE.replace('updated|unaffected: <reason>', verdict), '- big/ten.md (10 hits) unaffected: generated']);
  eq(filled('unaffected: generated').code, 0, 'the copied count line passes once its verdict and reason are filled in');
  ok(filled('updated|unaffected: <reason>').lines.some((l) => l.includes('keeps `updated|unaffected` as printed')), 'and fails as printed');
  ok(FORMAT.replace(/\s+/g, ' ').includes('more than ten that one search leaves out in one file as one `left out:` line for that file, which holds the file\'s <n> hits line to copy.'),
    'the format says a file with more than ten left-out hits prints one line');
}

section('each format error is named by its line');
{
  const { repo, tree } = fixtureRepo(FILES);
  const errorsOf = (text) => parseRiskFile(text).errors;
  const has = (text, part, what) => ok(errorsOf(text).some((e) => e.includes(part)), `${what}: ${errorsOf(text).join(' | ')}`);
  const good = fileOf(tree, ALL_HITS);
  eq(errorsOf(good).length, 0, 'the complete file parses with no error');
  eq(errorsOf(`﻿${good.replace(/\n/g, '\r\n')}`).length, 0, 'a BOM and CRLF line endings parse the same');
  has(good.replace(`Snapshot: ${tree}`, 'snapshot here'), 'line 1 must be `Snapshot: <tree id>`', 'a missing Snapshot line');
  has(good.replace(`Snapshot: ${tree}`, 'Snapshot: HEAD'), 'which is no tree id', 'a Snapshot value that is no tree id');
  has(good.replace('- Paths: no', '- Paths: maybe'), 'the Paths answer is `no`, `no: <note>` or `yes: <evidence>`', 'an answer of neither shape');
  has(good.replace('- Paths: no', '- Paths: yes'), 'the Paths answer is', 'a yes with no evidence');
  has(good.replace('- Paths: no\n', ''), 'has no answer line for Paths', 'a missing answer');
  has(good.replace('- Paths: no', '- Paths: no\n- Paths: no'), 'answers Paths a second time', 'a repeated answer');
  has(good.replace('- Paths: no', '- Speed: no'), 'is no answer line', 'an unknown question');
  has(good.replace('## src/a.mjs:1', '## the parser'), 'a change section is named `## <path>:<line>`', 'a change section not named by its path and line');
  has(good.replace(/## Sweep[\s\S]*$/, ''), 'holds no `## Sweep` section', 'no sweep');
  eq(parseRiskFile(good.replace(/## Sweep[\s\S]*$/, '## Sweep\n')).emptySweepLine, 9, 'a sweep heading with no search is no format error, and the parse names its line');
  const emptyNoBase = check(repo, tree, good.replace(/## Sweep[\s\S]*$/, '## Sweep\n'));
  ok(emptyNoBase.code === 1 && emptyNoBase.lines.some((l) => l.startsWith('error:') && l.includes('holds no `search:` or `word:` line')), `an empty sweep without --base is an error: ${emptyNoBase.lines.join(' | ')}`);
  ok(emptyNoBase.lines.includes(FORMAT), 'and it prints the format');
  has(`${good}\n## src/b.md:1\n${answers().join('\n')}\n`, 'after `## Sweep`', 'a change section after the sweep');
  has(good.replace('scope: src gen\n', ''), 'before the `scope:` line', 'a hit before its scope');
  has(good.replace('scope: src gen\n', ''), 'has no `scope:` line', 'a search with no scope');
  has(`${good}\n## Sweep\nsearch: x\nscope: .\n`, 'is a second `## Sweep` section, after the one on line 9', 'a second sweep');
  has(good.replace('scope: src gen', 'scope: src gen\nscope: src'), 'is a second `scope:` line for the search on line 10', 'a second scope');
  has(good.replace('scope: src gen', 'scope:'), 'is a `scope:` line with no path', 'a scope with no path');
  has(good.replace('search: the old rule', 'search:'), 'is a `search:` line with no text', 'a search with no text');
  has(good.replace('search: the old rule', 'word:'), 'is a `word:` line with no text', 'a word with no text');
  has(good.replace('search: the old rule', 'word: old.rule'), 'is a `word:` line whose text "old.rule" holds a character outside letters, digits and `_`', 'a word text outside letters, digits and _');
  has(good.replace('search: the old rule', 'word: the old rule'), 'holds a character outside letters, digits and `_`', 'a word text with a space');
  has(good.replace('search: the old rule\n', ''), 'comes before the first `search:` or `word:` line of the sweep', 'a scope before any search');
  has(good.replace('- src/a.mjs:1 updated: the constant', '- src/a.mjs:1 fixed: the constant'), 'is no sweep line', 'a hit with an unknown mark');
  has(good.replace('- src/a.mjs:1 updated: the constant', '- src/a.mjs:1 updated:'), 'marks a hit with no reason', 'a hit with no reason');
  has(`${good}\nNo changes.\n`, 'stands alone', '`No changes.` beside sections');
  has(`Snapshot: ${tree}\n\n`, 'no change section and no `No changes.` line', 'an empty file body');
  has(`Snapshot: ${tree}\nstray text\nNo changes.\n`, 'sits before any section', 'text outside a section');
  const emptyTree = execFileSync('git', ['-C', repo, 'hash-object', '-t', 'tree', '-w', '--stdin'], { input: '', encoding: 'utf8' }).trim();
  const mismatch = check(repo, tree, good, emptyTree);
  ok(mismatch.lines.some((l) => l.includes(`line 1 holds the snapshot ${tree}, not`)), 'a Snapshot line that differs from --snapshot is an error');
  ok(mismatch.lines.includes(FORMAT), 'a file to replace in full gets the format');
  eq(mismatch.lines.at(-1), 'low risk: yes', 'and the low-risk line stays last');
  const malformed = check(repo, tree, good.replace('- Paths: no', '- Paths: maybe'));
  ok(malformed.code === 1 && malformed.lines.includes(FORMAT), 'a format error prints the format');
}

section('a usage or git error exits 2 and writes nothing');
{
  const { repo, tree } = fixtureRepo(FILES);
  const path = join(tmpDir(), 'risk-x-r1.md');
  eq(run([path, '--repo', repo]).code, 2, 'a missing --snapshot');
  eq(run([path, '--repo', repo, '--snapshot', 'HEAD']).code, 2, 'a --snapshot that is no tree id');
  ok(run([path, '--repo', repo, '--snapshot', 'f'.repeat(40)]).lines[0].includes('names no tree'), 'a --snapshot the repo does not hold');
  ok(run([path, '--repo', tmpDir(), '--snapshot', tree]).lines[0].includes('is no git work tree'), 'a --repo outside git');
  eq(run([path, '--repo', repo, '--snapshot', tree, 'extra']).code, 2, 'an extra argument');
  const absentBase = run([path, '--repo', repo, '--snapshot', tree, '--base', 'f'.repeat(40)]);
  ok(absentBase.code === 2 && absentBase.lines[0].includes(`--base ${'f'.repeat(40)} names no tree`), `a --base the repo does not hold exits 2: ${absentBase.lines.join(' | ')}`);
  const notTreeBase = run([path, '--repo', repo, '--snapshot', tree, '--base', 'HEAD']);
  ok(notTreeBase.code === 2 && notTreeBase.lines[0].includes('--base takes the tree id'), 'a --base that is no tree id exits 2');
  const blobBase = run([path, '--repo', repo, '--snapshot', tree, '--base', git(repo, ['rev-parse', `${tree}:src/a.mjs`])]);
  ok(blobBase.code === 2 && blobBase.lines[0].includes('names no tree'), 'a --base that names a blob exits 2');
  eq(run([path, '--repo', repo, '--snapshot', tree, '--base', tree, '--base', tree]).code, 2, 'a repeated --base');
  let exists = true;
  try { readFileSync(path); } catch { exists = false; }
  ok(!exists, 'no refused call wrote the file');
  const badScope = check(repo, tree, fileOf(tree, ALL_HITS.map((l) => l.replace('scope: src gen', 'scope: :(bad)x'))));
  ok(badScope.code === 2 && badScope.lines[0].includes('git ls-files failed for the scope ":(bad)x"'), `a failed git call exits 2: ${badScope.lines.join(' | ')}`);
  const cli = (() => {
    try { execFileSync(process.execPath, [join(REPO_ROOT, 'tools/risk-check.mjs'), path], { encoding: 'utf8', stdio: 'pipe' }); return { code: 0 }; }
    catch (e) { return { code: e.status, stderr: String(e.stderr) }; }
  })();
  ok(cli.code === 2 && cli.stderr.startsWith('risk-check: usage:'), `the CLI prints a usage error on stderr with exit 2 (exit ${cli.code})`);
}

section('a sweep search over a file git grep cannot read exits 2');
if (process.platform !== 'win32' && UID === 0) {
  console.log('    (skipped as root: no permission bit stops root from reading a file)');
} else {
  const { repo, tree } = fixtureRepo(FILES);
  const locked = join(repo, 'src', 'locked.md');
  // Windows ignores the mode bits, so a deny entry for Everyone stops the read there.
  const setLocked = (on) => {
    if (process.platform !== 'win32') chmodSync(locked, on ? 0o000 : 0o600);
    else execFileSync('icacls', on ? [locked, '/deny', '*S-1-1-0:(R)'] : [locked, '/remove:d', '*S-1-1-0'], { stdio: 'pipe' });
  };
  writeFileSync(locked, 'the old rule\n');
  setLocked(true);
  try {
    // git grep exits 0 when another file matches and 1 when none does, and names the unreadable file only on stderr.
    const withHits = check(repo, tree, fileOf(tree, ALL_HITS));
    ok(withHits.code === 2 && withHits.lines[0].startsWith('risk-check: git grep failed for the search on line '),
      `a search with hits in readable files exits 2: ${withHits.lines.join(' | ')}`);
    const noHits = check(repo, tree, fileOf(tree, ['search: a phrase no file holds', 'scope: src']));
    ok(noHits.code === 2 && noHits.lines[0].startsWith('risk-check: git grep failed for the search on line '),
      `a search with no other hit exits 2 instead of reading as no hit: ${noHits.lines.join(' | ')}`);
  } finally {
    // A failed unlock must not replace the try block's error.
    try { setLocked(false); } catch { /* best effort */ }
  }
}

section('with --base, each changed name a line outside the hunks holds and no search covers prints as uncovered');
{
  const BASE_FILES = {
    'src/lib.mjs': 'export function oldHelperName(x) {\n  return x;\n}\nconst MOVED_NAME = 1;\nconst other = 2;\nrun();\n',
    'src/use.mjs': "import { oldHelperName } from './lib.mjs';\noldHelperName(MOVED_NAME);\nrun();\n",
    'docs/guide.md': 'The parser reads the input.\n',
  };
  const { repo, tree: base } = fixtureRepo(BASE_FILES);
  const tree = writeTree(repo, {
    'src/lib.mjs': 'export function newHelperName(x) {\n  return x;\n}\nconst other = 2;\nconst MOVED_NAME = 1;\nconst ADDED_ONLY = 3;\nlog(ADDED_ONLY);\n',
    'docs/guide.md': 'The lexer reads the source.\n',
  });
  const RENAMED = ['search: newHelperName', 'scope: src', '- src/lib.mjs:1 updated: the renamed function'];
  const text = [`Snapshot: ${tree}`, '', '## src/lib.mjs:1', ...answers(), '', '## Sweep', ...RENAMED, ''].join('\n');
  const withBase = (body, extra = []) => {
    const path = join(tmpDir(), 'risk-x-r2.md');
    writeFileSync(path, body);
    return { path, ...run([path, '--repo', repo, '--snapshot', tree, '--base', base, ...extra]) };
  };
  const renamed = withBase(text);
  const uncovered = renamed.lines.filter((l) => l.startsWith('uncovered:'));
  eq(JSON.stringify(uncovered), JSON.stringify(["uncovered: oldHelperName is held outside the round's hunks by src/use.mjs:1 and 1 other line(s), and no search for it finds each of them"]),
    'the old name of a function renamed at its definition only is uncovered, with its first reader and the count of the others');
  ok(!renamed.lines.some((l) => /newHelperName|ADDED_ONLY|MOVED_NAME/.test(l) && l.startsWith('uncovered:')), 'a new name, a name added and used only on added lines, and a moved name print no uncovered line');
  ok(!renamed.lines.some((l) => /\brun\b|parser|input/.test(l) && l.startsWith('uncovered:')), 'a one-word name and an English word in a changed prose line print no uncovered line');
  eq(renamed.lines.join('\n'), `ok: ${renamed.path}\n${uncovered[0]}\n${UNCOVERED_NOTE}\nlow risk: yes`, 'an uncovered line is no problem: the file still prints ok, the note follows the uncovered lines, and the low-risk line stays last');
  eq(renamed.code, 0, 'and the exit code is the one the other checks give');
  const swept = withBase(`${text}search: oldHelperName\nscope: .\n- src/use.mjs:1 updated: the import\n- src/use.mjs:2 updated: the call\n`);
  eq(swept.lines.join('\n'), `ok: ${swept.path}\nlow risk: yes`, `a search for the old name with scope . and every hit listed removes the uncovered line: ${swept.lines.join(' | ')}`);
  ok(!swept.lines.some((l) => l.startsWith('note:')), `a run with no uncovered line prints no note: ${swept.lines.join(' | ')}`);
  const unlisted = withBase(`${text}search: oldHelperName\nscope: .\n`);
  ok(unlisted.code === 1 && unlisted.lines.filter((l) => l.startsWith('left out:')).length === 2 && !unlisted.lines.some((l) => l.startsWith('uncovered:')),
    `that search with its hits not yet listed prints each hit as left out instead: ${unlisted.lines.join(' | ')}`);
  const partial = withBase(`${text}search: oldHelperName\nscope: src/lib.mjs\n`);
  ok(partial.lines.some((l) => l.startsWith('uncovered: oldHelperName')), 'a search whose scope misses a reader does not cover the name');
  const failing = withBase(text.replace('- src/lib.mjs:1 updated', '- src/lib.mjs:9 updated'));
  ok(failing.code === 1 && failing.lines.at(-3) === uncovered[0] && failing.lines.at(-2) === UNCOVERED_NOTE && failing.lines.at(-1) === 'low risk: yes',
    `beside a problem the uncovered line and its note still print, and the exit code stays the problem's: ${failing.lines.join(' | ')}`);
  const pair = fixtureRepo({ 'src/names.mjs': 'export const FIRST_NAME = 1;\nexport const SECOND_NAME = 2;\n', 'src/use.mjs': 'log(FIRST_NAME, SECOND_NAME);\n' });
  const pairTree = writeTree(pair.repo, { 'src/names.mjs': 'export const firstRenamed = 1;\nexport const secondRenamed = 2;\n' });
  const pairPath = join(tmpDir(), 'risk-y-r2.md');
  writeFileSync(pairPath, [`Snapshot: ${pairTree}`, '', '## src/names.mjs:1', ...answers(), '', '## Sweep', 'search: firstRenamed', 'scope: src', '- src/names.mjs:1 updated: the renamed constant', ''].join('\n'));
  const twoNames = run([pairPath, '--repo', pair.repo, '--snapshot', pairTree, '--base', pair.tree]);
  const pairUncovered = twoNames.lines.filter((l) => l.startsWith('uncovered:'));
  eq(twoNames.lines.join('\n'), [`ok: ${pairPath}`, ...pairUncovered, UNCOVERED_NOTE, 'low risk: yes'].join('\n'),
    'two uncovered lines take one note, after the last of them');
  eq(pairUncovered.length, 2, `the fixture with two removed names prints two uncovered lines: ${twoNames.lines.join(' | ')}`);
  const plain = check(repo, tree, text);
  eq(plain.lines.join('\n'), `ok: ${plain.path}\nlow risk: yes`, 'without --base no uncovered line prints');
  eq(withBase(`Snapshot: ${tree}\n\nNo changes.\n`).lines.join('\n').includes('uncovered:'), false, 'a file with no change section reads no diff');
  ok(!withBase(text.replace('- Paths: no', '- Paths: maybe')).lines.some((l) => l.startsWith('uncovered:')), 'a file with a format error reads no diff');
  // An unchanged blob the diff never reads but the readers' grep does: losing it fails only that grep.
  const useBlob = git(repo, ['rev-parse', `${tree}:src/use.mjs`]);
  rmSync(join(repo, '.git', 'objects', useBlob.slice(0, 2), useBlob.slice(2)));
  const lostBlob = withBase(text);
  ok(lostBlob.code === 2 && lostBlob.lines[0].startsWith(`risk-check: git grep failed for the changed names in --snapshot ${tree}:`),
    `a failed grep for the readers exits 2 and names the snapshot: ${lostBlob.lines.join(' | ')}`);
  // A blob of a changed file, which the diff itself reads, fails the diff before the grep runs.
  const libBlob = git(repo, ['rev-parse', `${base}:src/lib.mjs`]);
  rmSync(join(repo, '.git', 'objects', libBlob.slice(0, 2), libBlob.slice(2)));
  const lostDiff = withBase(text);
  ok(lostDiff.code === 2 && lostDiff.lines[0].startsWith(`risk-check: git diff failed from --base ${base} to --snapshot ${tree}:`),
    `a failed diff of the round exits 2 and names both trees: ${lostDiff.lines.join(' | ')}`);
}

section('with --base, a sweep heading with no search passes only when no changed name has a reader outside the hunks');
{
  const { repo, tree: base } = fixtureRepo({
    'src/lib.mjs': 'export function oldHelperName(x) {\n  return x;\n}\n',
    'src/use.mjs': "import { oldHelperName } from './lib.mjs';\n",
    'src/test.mjs': 'const a = 1;\n',
  });
  const emptySweep = (tree, extra = []) => {
    const path = join(tmpDir(), 'risk-x-r3.md');
    writeFileSync(path, [`Snapshot: ${tree}`, '', '## src/test.mjs:1', ...answers(), '', '## Sweep', ...extra, ''].join('\n'));
    return { path, ...run([path, '--repo', repo, '--snapshot', tree, '--base', base]) };
  };
  const addedOnly = writeTree(repo, { 'src/test.mjs': 'const a = 1;\nconst added_only = 2;\n' });
  const accepted = emptySweep(addedOnly);
  eq(accepted.lines.join('\n'), `ok: ${accepted.path}\nlow risk: yes`, `a round that changed no name takes a sweep heading with no search: ${accepted.lines.join(' | ')}`);
  eq(accepted.code, 0, 'and exits 0');
  const renamed = writeTree(repo, { 'src/lib.mjs': 'export function newHelperName(x) {\n  return x;\n}\n' });
  const refused = emptySweep(renamed);
  ok(refused.code === 1 && refused.lines.some((l) => l.startsWith('error:') && l.includes('holds no `search:` or `word:` line') && l.includes('only with --base')),
    `a renamed name with a reader outside the hunks keeps the error: ${refused.lines.join(' | ')}`);
  ok(refused.lines.some((l) => l.startsWith('uncovered: oldHelperName')) && refused.lines.includes(FORMAT), 'and the uncovered line and the format print beside it');
  const dropped = writeTree(repo, { 'src/lib.mjs': 'export function x() {}\n', 'src/use.mjs': 'x();\n' });
  eq(emptySweep(dropped).code, 0, 'a name no line holds after the round needs no search either');
  const withoutBase = (() => {
    const path = join(tmpDir(), 'risk-x-r3.md');
    writeFileSync(path, [`Snapshot: ${addedOnly}`, '', '## src/test.mjs:1', ...answers(), '', '## Sweep', ''].join('\n'));
    return run([path, '--repo', repo, '--snapshot', addedOnly]);
  })();
  ok(withoutBase.code === 1 && withoutBase.lines.some((l) => l.includes('holds no `search:` or `word:` line')), 'without --base the same file is an error, since no diff shows the names');
  const noHeading = (() => {
    const path = join(tmpDir(), 'risk-x-r3.md');
    writeFileSync(path, [`Snapshot: ${addedOnly}`, '', '## src/test.mjs:1', ...answers(), ''].join('\n'));
    return run([path, '--repo', repo, '--snapshot', addedOnly, '--base', base]);
  })();
  ok(noHeading.code === 1 && noHeading.lines.some((l) => l.includes('holds no `## Sweep` section')), `a file with no sweep heading is still an error with --base: ${noHeading.lines.join(' | ')}`);
}

section('git config that colors output or adds a column changes no result');
{
  const { repo, tree: base } = fixtureRepo({ 'a.js': 'const OLD_NAME = 1;\nuse(OLD_NAME);\n' });
  const tree = writeTree(repo, { 'a.js': 'const NEW_NAME = 1;\nuse(OLD_NAME);\n' });
  const resultOf = (sweep) => {
    const path = join(tmpDir(), 'risk-x-r1.md');
    writeFileSync(path, [`Snapshot: ${tree}`, '', '## a.js:1', ...answers(), '', '## Sweep', ...sweep, ''].join('\n'));
    const { lines, code } = run([path, '--repo', repo, '--snapshot', tree, '--base', base]);
    return { code, text: lines.join('\n').replaceAll(path, 'risk.md') };
  };
  const cases = [[], ['search: OLD_NAME', 'scope: .', '- a.js:2 updated: the call'], ['search: OLD_NAME', 'scope: .']];
  const before = cases.map(resultOf);
  git(repo, ['config', 'color.ui', 'always']);
  git(repo, ['config', 'grep.column', 'true']);
  const after = cases.map(resultOf);
  ok(after[0].code === 1 && after[0].text.includes("uncovered: OLD_NAME is held outside the round's hunks by a.js:2"), `an empty sweep is still refused with its uncovered line: ${after[0].text}`);
  eq(after[1].text, 'ok: risk.md\nlow risk: yes', 'a correct search with its hit line still passes');
  ok(after[2].code === 1 && after[2].text.includes('use(OLD_NAME)') && !after[2].text.includes('\0'), `a left out line holds the hit's own text: ${after[2].text}`);
  eq(JSON.stringify(after), JSON.stringify(before), 'and each result equals the one under the default config');

  // This setting joins two hunks over the lines between them, which would shift each line number after the first hunk.
  const spaced = fixtureRepo({ 'b.js': 'one\ntwo\nthree\n' });
  git(spaced.repo, ['config', 'diff.interHunkContext', '5']);
  const spacedTree = writeTree(spaced.repo, { 'b.js': `ONE\ntwo\nTHREE${cp(0x200b)}\n` });
  const spacedPath = join(tmpDir(), 'risk-y-r1.md');
  writeFileSync(spacedPath, [`Snapshot: ${spacedTree}`, '', '## b.js:1', ...answers(), '', '## Sweep', ''].join('\n'));
  const { lines } = run([spacedPath, '--repo', spaced.repo, '--snapshot', spacedTree, '--base', spaced.tree]);
  ok(lines.some((l) => l.startsWith('invisible: b.js:3 holds U+200B')), `an invisible line names the line of the new file: ${lines.join(' | ')}`);
}

section('with --base, a shell $ name and a code name are one name, and a name with no reader left prints nothing');
{
  const { repo, tree: base } = fixtureRepo({
    'a.mjs': 'const v = process.env.OLD_VAR;\nconst w = process.env.SHELL_VAR;\nconst gone_name = 1;\n',
    'run.sh': 'echo $OLD_VAR\necho $SHELL_VAR\n',
  });
  const riskOf = (tree) => {
    const path = join(tmpDir(), 'risk-x-r2.md');
    writeFileSync(path, [`Snapshot: ${tree}`, '', '## a.mjs:1', ...answers(), '', '## Sweep', 'search: NEW_VAR', 'scope: a.mjs', '- a.mjs:1 updated: the renamed variable', ''].join('\n'));
    return { path, ...run([path, '--repo', repo, '--snapshot', tree, '--base', base]) };
  };
  const partTree = writeTree(repo, {
    'a.mjs': 'const v = process.env.NEW_VAR;\nconst w = process.env.SHELL_VAR;\n',
    'run.sh': 'echo $OLD_VAR\necho $SHELL_NAME\n',
  });
  const part = riskOf(partTree);
  eq(JSON.stringify(part.lines.filter((l) => l.startsWith('uncovered:'))), JSON.stringify([
    "uncovered: OLD_VAR is held outside the round's hunks by run.sh:1, and no search for it finds each of them",
    "uncovered: SHELL_VAR is held outside the round's hunks by a.mjs:2, and no search for it finds each of them",
  ]), `a code line's dropped name is held by a shell $ line, and a shell line's dropped $ name by a code line: ${part.lines.join(' | ')}`);
  const fullTree = writeTree(repo, { 'a.mjs': 'const v = process.env.NEW_VAR;\n', 'run.sh': 'echo $NEW_VAR\n' });
  const full = riskOf(fullTree);
  eq(full.lines.join('\n'), `ok: ${full.path}\nlow risk: yes`, `a round whose dropped names no line still holds prints ok and no uncovered line: ${full.lines.join(' | ')}`);
  eq(full.code, 0, 'and exits 0');
}

section('a word: search matches its name only as a whole word, and a longer name that holds it is no hit');
{
  const { repo, tree } = fixtureRepo({ 'src/w.mjs': 'removeWorktree();\nmoveWorktree();\nremoveWorktree(); moveWorktree();\nx.moveWorktree_2;\n' });
  const listed = check(repo, tree, fileOf(tree, ['word: moveWorktree', 'scope: src', '- src/w.mjs:2 updated: the call', '- src/w.mjs:3 updated: the second call']));
  eq(listed.lines.join('\n'), `ok: ${listed.path}\nlow risk: yes`, `the word finds the whole-word hits, a later one on a line that opens with a longer name included: ${listed.lines.join(' | ')}`);
  const asSearch = check(repo, tree, fileOf(tree, ['search: moveWorktree', 'scope: src', '- src/w.mjs:2 updated: the call', '- src/w.mjs:3 updated: the second call']));
  eq(JSON.stringify(asSearch.lines.filter((l) => l.startsWith('left out:')).map((l) => l.replace(/^.* finds /, '').replace(/:.*$/, ''))), JSON.stringify(['src/w.mjs', 'src/w.mjs']),
    `the same text as a search: line still finds the prefix hits: ${asSearch.lines.join(' | ')}`);
  ok(asSearch.lines.some((l) => l.includes('finds src/w.mjs:1:')) && asSearch.lines.some((l) => l.includes('finds src/w.mjs:4:')), 'at the longer names on lines 1 and 4');
  const extra = check(repo, tree, fileOf(tree, ['word: moveWorktree', 'scope: src', '- src/w.mjs:1 updated: the call', '- src/w.mjs:2 updated: the call', '- src/w.mjs:3 updated: the second call']));
  ok(extra.code === 1 && extra.lines.some((l) => l.includes('lists src/w.mjs:1, where the search on line 10 finds no hit')), `a listed longer-name line is no hit of the word: ${extra.lines.join(' | ')}`);

  const { repo: baseRepo, tree: base } = fixtureRepo({ 'src/lib.mjs': 'export function moveWorktree() {}\n', 'src/use.mjs': 'moveWorktree();\nremoveWorktree();\n' });
  const renamed = writeTree(baseRepo, { 'src/lib.mjs': 'export function shiftWorktree() {}\n' });
  const path = join(tmpDir(), 'risk-x-r2.md');
  writeFileSync(path, [`Snapshot: ${renamed}`, '', '## src/lib.mjs:1', ...answers(), '', '## Sweep', 'word: moveWorktree', 'scope: .', '- src/use.mjs:1 updated: the call', ''].join('\n'));
  const covered = run([path, '--repo', baseRepo, '--snapshot', renamed, '--base', base]);
  eq(covered.lines.join('\n'), `ok: ${path}\nlow risk: yes`, `a word: search for a removed name covers it, with no line for the longer name: ${covered.lines.join(' | ')}`);
}

section('a scope may leave out a generated file through an exclude pathspec that a 0-hit line records, and a reader it leaves out counts as covered');
{
  const { repo, tree } = fixtureRepo(FILES);
  const KEPT = ['- src/a.mjs:1 updated: the constant', '- src/b.md:2 unaffected: prose example', '- gen (0 hits) unaffected: node gen.mjs --check proves it matches its source'];
  const UNRECORDED = 'the scope leaves out gen/snap.md, and no `- <path> (0 hits) unaffected: <command>` line of the search names it or a folder holding it';
  for (const scope of ['. :!gen', '. :(exclude)gen', ':^gen', '. :/!gen', '. :!/gen', '. :(top,exclude)gen']) {
    const excluded = check(repo, tree, fileOf(tree, ['search: the old rule', `scope: ${scope}`, ...KEPT]));
    eq(excluded.lines.join('\n'), `ok: ${excluded.path}\nlow risk: yes`, `scope "${scope}" leaves the generated file's hits out, and its path takes a 0-hit line: ${excluded.lines.join(' | ')}`);
    const unrecorded = check(repo, tree, fileOf(tree, ['search: the old rule', `scope: ${scope}`, ...KEPT.slice(0, 2)]));
    ok(unrecorded.code === 1 && unrecorded.lines.includes(`error: line 10: ${UNRECORDED}`), `scope "${scope}" reads as an exclude, so its left-out file needs the 0-hit line: ${unrecorded.lines.join(' | ')}`);
  }
  const counted = check(repo, tree, fileOf(tree, ['search: the old rule', 'scope: . :!gen', ...KEPT.slice(0, 2), '- gen/snap.md (3 hits) unaffected: generated']));
  ok(counted.code === 1 && counted.lines.some((l) => l.includes('counts 3 hit(s) in gen/snap.md, and the search finds 0 there')), `a count of the hits the scope leaves out is an error: ${counted.lines.join(' | ')}`);
  for (const zeroLine of [null, '- gen/sn (0 hits) unaffected: a prefix that is no folder', '- src (0 hits) unaffected: a folder the scope keeps']) {
    const hits = zeroLine ? [...KEPT.slice(0, 2), zeroLine] : KEPT.slice(0, 2);
    const unnamed = check(repo, tree, fileOf(tree, ['search: the old rule', 'scope: . :!gen', ...hits]));
    ok(unnamed.code === 1 && unnamed.lines.includes(`error: line 10: ${UNRECORDED}`), `a left-out file that no 0-hit line names is an error (${zeroLine ?? 'no 0-hit line'}): ${unnamed.lines.join(' | ')}`);
  }
  const byFile = check(repo, tree, fileOf(tree, ['search: the old rule', 'scope: . :!gen/', ...KEPT.slice(0, 2), '- gen/snap.md (0 hits) unaffected: node gen.mjs --check']));
  eq(byFile.code, 0, `a 0-hit line may name the left-out file itself: ${byFile.lines.join(' | ')}`);
  const bySlash = check(repo, tree, fileOf(tree, ['search: the old rule', 'scope: . :!gen', ...KEPT.slice(0, 2), '- gen/ (0 hits) unaffected: node gen.mjs --check']));
  eq(bySlash.code, 0, `a folder named with a trailing slash holds the file: ${bySlash.lines.join(' | ')}`);

  const { repo: baseRepo, tree: base } = fixtureRepo({ 'src/lib.mjs': 'export const OLD_NAME = 1;\n', 'src/use.mjs': 'OLD_NAME;\n', 'gen/snap.md': 'OLD_NAME\n' });
  const renamed = writeTree(baseRepo, { 'src/lib.mjs': 'export const NEW_NAME = 1;\n' });
  const withScope = (scope, hits) => {
    const path = join(tmpDir(), 'risk-x-r2.md');
    writeFileSync(path, [`Snapshot: ${renamed}`, '', '## src/lib.mjs:1', ...answers(), '', '## Sweep', 'search: OLD_NAME', `scope: ${scope}`, ...hits, ''].join('\n'));
    return { path, ...run([path, '--repo', baseRepo, '--snapshot', renamed, '--base', base]) };
  };
  const USE = '- src/use.mjs:1 updated: the reader';
  const GEN = '- gen (0 hits) unaffected: node gen.mjs --check proves it matches its source';
  const covered = withScope('. :!gen', [USE, GEN]);
  eq(covered.lines.join('\n'), `ok: ${covered.path}\nlow risk: yes`, `a removed name whose only unfound reader the scope leaves out prints no uncovered line: ${covered.lines.join(' | ')}`);
  const excludesOnly = withScope(':!gen', [USE, GEN]);
  eq(excludesOnly.lines.join('\n'), `ok: ${excludesOnly.path}\nlow risk: yes`, `a scope of excludes alone reads as the entire repo less the excluded paths: ${excludesOnly.lines.join(' | ')}`);
  const combined = withScope('. :/!gen', [USE, GEN]);
  eq(combined.lines.join('\n'), `ok: ${combined.path}\nlow risk: yes`, `a combined short magic run such as ":/!" is an exclude too: ${combined.lines.join(' | ')}`);
  const unrecorded = withScope('. :!gen', [USE]);
  ok(unrecorded.code === 1 && unrecorded.lines.some((l) => l.startsWith("uncovered: OLD_NAME is held outside the round's hunks by gen/snap.md:1")),
    `a reader the scope leaves out with no 0-hit line stays uncovered beside the error: ${unrecorded.lines.join(' | ')}`);
  const narrow = withScope('src :!src/none', [USE]);
  ok(narrow.lines.some((l) => l.startsWith("uncovered: OLD_NAME is held outside the round's hunks by gen/snap.md:1")),
    `a reader outside the scope's other pathspecs stays uncovered, whatever the scope excludes: ${narrow.lines.join(' | ')}`);
  ok(withScope('src', [USE]).lines.some((l) => l.startsWith('uncovered: OLD_NAME')), 'a scope that names no exclude leaves the generated reader uncovered');
}

section('invisibleLines names each file whose added lines hold a character no diff shows');
{
  const filePatch = (path, lines, header = `+++ b/${path}`) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, header, ...lines].join('\n');
  const newFile = (path, lines, header = `+++ b/${path}`) => [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', header, ...lines].join('\n');
  const linesOf = (patch) => JSON.stringify(invisibleLines(patch));
  eq(linesOf(filePatch('plain.txt', ['@@ -2 +2 @@', '-two x', `+two ${cp(0x2028)}x`, '@@ -3,0 +4 @@', `+four${cp(0x200b)}`])),
    JSON.stringify(['invisible: plain.txt:2 holds U+2028, and 1 other added line(s) of the file hold such a character']),
    'the first such added line of a file is named by its new line number, and the file\'s other such lines are counted');
  eq(linesOf(filePatch('x.txt', ['@@ -1 +1 @@', '-a', `+a${cp(0x200b)}b${cp(0x2028)}c${cp(0x200b)}`])), JSON.stringify(['invisible: x.txt:1 holds U+200B, U+2028']),
    'the distinct characters of the line print in order of first appearance');
  eq(linesOf(filePatch('x.txt', ['@@ -3 +5,2 @@', '-a', '+b', `+c${cp(0x200d)}`])), JSON.stringify(['invisible: x.txt:6 holds U+200D']),
    'the line number counts the hunk\'s added lines from its new start');
  eq(linesOf(newFile('crlf.txt', ['@@ -0,0 +1,2 @@', `+one${cp(0x0d)}`, `+two${cp(0x0d)}`])), '[]', 'a CR that ends an added line is no invisible character');
  eq(linesOf(filePatch('x.txt', ['@@ -1 +1 @@', '-a', `+a${cp(0x09)}b`])), '[]', 'a tab is no invisible character');
  eq(linesOf(filePatch('x.txt', ['@@ -1 +1 @@', '-a', `+a${cp(0x0d)}b`])), JSON.stringify(['invisible: x.txt:1 holds U+000D']), 'a CR inside an added line is one');
  eq(linesOf(newFile('with space.txt', ['@@ -0,0 +1,2 @@', `+${cp(0xfeff)}bom line`, `+mid${cp(0xfeff)}line`], `+++ b/with space.txt${cp(0x09)}`)),
    JSON.stringify(['invisible: with space.txt:2 holds U+FEFF']), 'a byte order mark that opens line 1 is none, one inside a line is one, and the header\'s ending tab is no part of the path');
  eq(linesOf(newFile('x.txt', ['@@ -0,0 +1 @@', `+a${cp(0xfeff)}b`])), JSON.stringify(['invisible: x.txt:1 holds U+FEFF']), 'a byte order mark inside line 1 is one');
  eq(linesOf(filePatch('x.txt', ['@@ -1,0 +2 @@', `+${cp(0xfeff)}b`])), JSON.stringify(['invisible: x.txt:2 holds U+FEFF']), 'a byte order mark that opens a line other than line 1 is one');
  eq(linesOf(newFile('caf.txt', ['@@ -0,0 +1 @@', `+a${cp(0x2028)}`], '+++ "b/caf\\303\\251.txt"')), JSON.stringify(['invisible: caf\\303\\251.txt:1 holds U+2028']),
    'a quoted header path keeps git\'s escapes and loses its quotes');
  eq(linesOf(filePatch('x.txt', ['@@ -1 +0,0 @@', `-a${cp(0x2028)}`])), '[]', 'a removed line is no added line');
  eq(linesOf([filePatch('first.txt', ['@@ -1 +1 @@', '-a', `+a${cp(0x2029)}`]), filePatch('second.txt', ['@@ -1 +1 @@', '-a', `+a${cp(0x00ad)}`])].join('\n')),
    JSON.stringify(['invisible: first.txt:1 holds U+2029', 'invisible: second.txt:1 holds U+00AD']), 'each file takes its own line, in patch order');
  eq(linesOf(filePatch('real.txt', ['@@ -0,0 +1,2 @@', '+++ b/other.txt', `+a${cp(0x2028)}`])), JSON.stringify(['invisible: real.txt:2 holds U+2028']),
    'an added line whose text reads like a header sets no path');
  eq(linesOf(filePatch('x.txt', ['@@ -1 +1 @@', '-a', `+a${cp(0xe0001)}`])), JSON.stringify(['invisible: x.txt:1 holds U+E0001']), 'a format character above U+FFFF prints its entire number');
  eq(INVISIBLE_NOTE.replace(/\s+/g, ' '), 'note: an invisible: line names a character that an added line holds and no diff shows. Keep it only when the change means that character, and write its escape otherwise.',
    'the note holds the rule an agent follows');
}

section('with --base, the invisible lines and their note print after the uncovered lines and change no exit code');
{
  const { repo, tree: base } = fixtureRepo({ 'src/lib.mjs': 'export const OLD_NAME = 1;\n', 'src/use.mjs': 'OLD_NAME;\n' });
  const riskOf = (tree, sweep = [], extra = ['--base', base]) => {
    const path = join(tmpDir(), 'risk-x-r4.md');
    writeFileSync(path, [`Snapshot: ${tree}`, '', '## src/lib.mjs:1', ...answers(), '', '## Sweep', ...sweep, ''].join('\n'));
    return { path, ...run([path, '--repo', repo, '--snapshot', tree, ...extra]) };
  };
  const INVISIBLE = 'invisible: src/lib.mjs:2 holds U+2028';
  const added = writeTree(repo, { 'src/lib.mjs': `export const OLD_NAME = 1;\nconst text = 'a${cp(0x2028)}b';\n` });
  const alone = riskOf(added);
  eq(alone.lines.join('\n'), [`ok: ${alone.path}`, INVISIBLE, INVISIBLE_NOTE, 'low risk: yes'].join('\n'),
    `a round that adds the character and changes no name prints the line and its note before the low-risk line: ${alone.lines.join(' | ')}`);
  eq(alone.code, 0, 'and exits 0');
  eq(riskOf(added, [], []).lines.some((l) => l.startsWith('invisible:')), false, 'without --base no invisible line prints');
  const renamed = writeTree(repo, { 'src/lib.mjs': `export const NEW_NAME = 1;\nconst text = 'a${cp(0x2028)}b';\n` });
  const RENAMED = ['search: NEW_NAME', 'scope: src', '- src/lib.mjs:1 updated: the renamed constant'];
  const both = riskOf(renamed, RENAMED);
  const uncovered = "uncovered: OLD_NAME is held outside the round's hunks by src/use.mjs:1, and no search for it finds each of them";
  eq(both.lines.join('\n'), [`ok: ${both.path}`, uncovered, UNCOVERED_NOTE, INVISIBLE, INVISIBLE_NOTE, 'low risk: yes'].join('\n'),
    `the invisible line and its note follow the uncovered line and its note: ${both.lines.join(' | ')}`);
  const wrongHit = RENAMED.map((l) => l.replace('lib.mjs:1', 'lib.mjs:9'));
  const failing = riskOf(renamed, wrongHit);
  const failingPlain = riskOf(renamed, wrongHit, []);
  ok(failing.code === 1 && failing.lines[0] === failingPlain.lines[0] && /^\d+ problem\(s\):$/.test(failing.lines[0]) && failing.lines.at(-3) === INVISIBLE && failing.lines.at(-2) === INVISIBLE_NOTE,
    `beside a problem the lines still print, and the problem count and exit code stay those of the run without --base: ${failing.lines.join(' | ')}`);
  const clean = riskOf(writeTree(repo, { 'src/lib.mjs': 'export const OLD_NAME = 1;\nconst text = 2;\n' }));
  eq(clean.lines.join('\n'), `ok: ${clean.path}\nlow risk: yes`, `a round that adds no such character prints neither line: ${clean.lines.join(' | ')}`);

  const named = fixtureRepo({ 'a.txt': 'a\n' });
  // The repo's own config would quote the path and drop the b/ prefix, which the tool's diff call overrides.
  git(named.repo, ['config', 'core.quotePath', 'true']);
  git(named.repo, ['config', 'diff.noprefix', 'true']);
  const accented = writeTree(named.repo, { [`caf${cp(0xe9)}.txt`]: `x${cp(0x2028)}\n` });
  const path = join(tmpDir(), 'risk-x-r4.md');
  writeFileSync(path, [`Snapshot: ${accented}`, '', '## a.txt:1', ...answers(), '', '## Sweep', ''].join('\n'));
  const unquoted = run([path, '--repo', named.repo, '--snapshot', accented, '--base', named.tree]);
  ok(unquoted.lines.includes(`invisible: caf${cp(0xe9)}.txt:1 holds U+2028`), `a path with a non-ASCII character prints unquoted, whatever the repo's quotePath and noprefix: ${unquoted.lines.join(' | ')}`);
}

section('with --base, each file or untracked folder git neither tracks nor ignores prints as an untracked line that changes no exit code');
{
  const { repo, tree } = fixtureRepo({ ...FILES, '.gitignore': 'build/\n' });
  writeFileSync(join(repo, 'stray.log'), 'a crash dump\n');
  mkdirSync(join(repo, 'build'));
  writeFileSync(join(repo, 'build', 'out.js'), 'ignored\n');
  writeFileSync(join(repo, 'new.mjs'), 'const added = 1;\n');
  git(repo, ['add', '-N', 'new.mjs']);
  const STRAY = 'untracked: stray.log is a new file of the round to mark with `git add -N`, a stray file to remove, or build output a gate regenerates';
  const noBase = check(repo, tree, fileOf(tree, ALL_HITS));
  const based = run([noBase.path, '--repo', repo, '--snapshot', tree, '--base', tree]);
  eq(based.lines.join('\n'), `ok: ${noBase.path}\n${STRAY}\nlow risk: yes`,
    `only the file git neither tracks nor ignores prints, before the low-risk line, and an intent-to-add file and an ignored one print nothing: ${based.lines.join(' | ')}`);
  eq(based.code, 0, 'and the exit code stays 0');
  eq(noBase.lines.some((l) => l.startsWith('untracked:')), false, 'without --base no untracked line prints');
  const failing = check(repo, tree, fileOf(tree, ALL_HITS.filter((l) => !l.includes('src/b.md'))));
  const failingBase = run([failing.path, '--repo', repo, '--snapshot', tree, '--base', tree]);
  ok(failingBase.code === 1 && failingBase.lines[0] === failing.lines[0] && failingBase.lines.at(-2) === STRAY && failingBase.lines.at(-1) === 'low risk: yes',
    `beside a problem the line still prints, and the problem count, exit code and low-risk line stay those of the run without --base: ${failingBase.lines.join(' | ')}`);
  const missingPath = join(tmpDir(), 'risk-x-r5.md');
  const missing = run([missingPath, '--repo', repo, '--snapshot', tree, '--base', tree]);
  eq(missing.lines[1], STRAY, `a missing file's run prints the line under its first line: ${missing.lines.slice(0, 3).join(' | ')}`);
  ok(missing.lines.join('\n').endsWith(skeleton(tree).trimEnd()), 'and still ends with the skeleton');
  ok(FORMAT.replace(/\s+/g, ' ').includes('With --base the tool also prints an `untracked:` line for each file, or folder with no tracked file, that git neither tracks nor ignores'), 'the format names the untracked line');
  mkdirSync(join(repo, 'out', 'deep'), { recursive: true });
  for (const name of ['a.js', 'b.js', 'deep/c.js']) writeFileSync(join(repo, 'out', name), 'x\n');
  writeFileSync(join(repo, 'src', 'stray.txt'), 'x\n');
  mkdirSync(join(repo, 'empty'));
  const folders = run([noBase.path, '--repo', repo, '--snapshot', tree, '--base', tree]);
  eq(folders.lines.filter((l) => l.startsWith('untracked:')).join('\n'), [
    'untracked: out/ holds files git neither tracks nor ignores, each of them a new file of the round to mark with `git add -N`, a stray file to remove, or build output a gate regenerates',
    'untracked: src/stray.txt is a new file of the round to mark with `git add -N`, a stray file to remove, or build output a gate regenerates',
    STRAY,
  ].join('\n'), `a folder with no tracked file prints as one line, a file beside a tracked one prints alone, and an empty folder prints nothing: ${folders.lines.join(' | ')}`);
  writeFileSync(join(repo, '.git', 'index'), 'not an index');
  const brokenIndex = run([noBase.path, '--repo', repo, '--snapshot', tree, '--base', tree]);
  ok(brokenIndex.code === 2 && brokenIndex.lines[0].startsWith('risk-check: git ls-files failed to list the untracked files:'), `a failed listing exits 2 and says so: ${brokenIndex.lines.join(' | ')}`);
}

section('helpers');
{
  eq(JSON.stringify(searchForms('plain')), JSON.stringify(['plain']), 'a literal with no quote or backslash has one form');
  eq(JSON.stringify(searchForms("block's ${x}")), JSON.stringify(["block's ${x}", "block\\'s ${x}", "block's \\${x}"]), 'each quote escapes in its own form, and a template escapes ${');
  eq(JSON.stringify(searchForms('a\\b')), JSON.stringify(['a\\b', 'a\\\\b']), 'a backslash doubles');
  eq(repoPath('.\\src\\a.mjs', 'E:/r'), 'src/a.mjs', 'a Windows relative path takes forward slashes');
  eq(repoPath('e:/R/src/a.mjs', 'E:/r'), 'src/a.mjs', 'an absolute path inside the repo becomes relative');
  eq(JSON.stringify(codeNames('PLUGIN_ROOT installedSiblings run Parser 3fooBar a.b_c $x_y __x v2_0')), JSON.stringify(['PLUGIN_ROOT', 'installedSiblings', 'b_c', 'x_y', 'v2_0']),
    'a code name holds an _ between two letters or digits or a lowercase letter before an uppercase one, and starts at a token boundary, a $ included');
  const patch = ['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1,2 +1,2 @@', '-old_name kept_name', '-moved_name', '+kept_name', '+moved_name\r', '-- a/y', '@@ -5 +5 @@', '--- line_gone'].join('\n');
  eq(JSON.stringify(changedNames(patch)), JSON.stringify(['line_gone', 'old_name']),
    'a changed name is held by a removed line and no added line, a header line holds none, and a removed line that starts with -- is content');
}

section("the risk file constants agree with develop's copies");
{
  const engine = readFileSync(join(REPO_ROOT, 'workflows/develop/develop-cycle.mjs'), 'utf8');
  const questions = engine.slice(engine.indexOf('const RISK_QUESTIONS'), engine.indexOf('`;', engine.indexOf('const RISK_QUESTIONS')));
  const names = [...questions.matchAll(/^ {2}- ([A-Za-z ]+):/gm)].map((m) => m[1]);
  eq(JSON.stringify(names), JSON.stringify(RISK_KEYS), 'the tool parses one answer line per question, by the name the prompt gives it');
  const engineConst = (name) => engine.match(new RegExp(`^const ${name} = '([^']*)';$`, 'm'))?.[1];
  eq(engineConst('SNAPSHOT_LINE'), SNAPSHOT_LINE, 'the engine names the first line as the tool parses it');
  eq(engineConst('SWEEP_HEADING'), SWEEP_HEADING, 'the engine names the sweep heading as the tool parses it');
  ok(engine.includes(`reads "${NO_CHANGES}"`), 'the engine names the no-change line as the tool parses it');
  const uncoveredSentence = engine.match(/An \\`uncovered:\\` line for a name [^.]*\./)?.[0] ?? '';
  for (const clause of ['removed or renamed', 'only stopped using']) {
    ok(uncoveredSentence.includes(clause) && UNCOVERED_NOTE.includes(clause), `the tool's note and the uncovered: sentence of the engine's sweepCheck both hold "${clause}"`);
  }
  const phaseScopeRule = engine.match(/A removed or renamed one needs [^.]*\.[^.]*\./)?.[0] ?? '';
  for (const clause of ['with scope .', 'only stopped using needs none']) {
    ok(phaseScopeRule.includes(clause) && UNCOVERED_NOTE.includes(clause), `the tool's note and the engine's Develop phase detail both hold "${clause}"`);
  }
}
