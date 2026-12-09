// tools/red-run.mjs: the red-run recipe as one command.
//
// What matters here is that each verdict follows its rule, so a mutant that never applied, a failed build, a filter
// that matches no file or a tree that fails with no mutant never reads as red, that each --tree form exports the tree
// it names, and that the tool leaves the repo's index and working tree as they were.
//
// Each case runs the tool on a small repo under os.tmpdir() whose tests/run.mjs and dwfb are stand-ins, so the test
// never exports this repo and never runs its suite.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { EXPORT_PREFIX, WORK_PREFIX, run } from '../tools/red-run.mjs';

// exportFolders() lists the temporary folder, so this test and the tool it runs use one of their own, where another
// process that runs the tool or this test at the same time makes no folder. tests/run.mjs runs each test file in its
// own process, and os.tmpdir() reads these variables on each call.
const privateTemp = mkdtempSync(join(tmpdir(), 'aipg-red-run-test-'));
for (const key of ['TEMP', 'TMP', 'TMPDIR']) process.env[key] = privateTemp;
const tmpDir = () => mkdtempSync(join(tmpdir(), 'aipg-red-run-test-'));
const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
const slashed = (path) => String(path ?? '').replace(/\\/g, '/');

// The stand-in suite prints its inputs on one line, passes when src/value.txt reads good, and prints the two
// summary forms of tests/run.mjs. The filter nomatch fails the way tests/run.mjs fails a filter no file matches.
const STAND_IN_SUITE = `import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => (existsSync(root + path) ? readFileSync(root + path, 'utf8').trim() : 'missing');
const filter = process.argv[2] ?? '';
console.log(\`stand-in filter=\${filter} dwfb=\${process.env.DWFB} built=\${read('.built')} extra=\${read('extra/new.txt')} deep=\${read('extra2/deep/more.txt')}\`);
if (filter === 'nomatch') { console.error('no test file matches "nomatch"'); process.exit(1); }
const value = read('src/value.txt');
if (value === 'good') { console.log('OK — 2 assertions passed across 1 file(s)'); process.exit(0); }
console.log('FAILED — 1 of 2 assertions:\\n');
console.log(\`  ✗ value is \${value}\`);
process.exit(1);
`;
// The stand-in dwfb builds workflows/x/built.mjs from its source, run from the export's root as dwfb is.
const STAND_IN_DWFB = `import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
const text = readFileSync('workflows/x/src/a.mjs', 'utf8');
if (text.includes('BREAK BUILD')) { console.error('dwfb: the source does not parse'); process.exit(3); }
if (text.includes('DROP BUILT')) unlinkSync('workflows/x/built.mjs');
else writeFileSync('workflows/x/built.mjs', text);
writeFileSync('.built', 'yes');
console.log('built 1 engine');
`;
const ENGINE_SOURCE = 'export const a = 1;\n';

/** A repo whose HEAD holds the stand-ins and a passing src/value.txt, with the stand-in dwfb installed. */
function fixtureRepo() {
  const repo = tmpDir();
  git(repo, ['init', '-q']);
  // A user-level autocrlf would turn the fixture's line ends to CRLF in an export. A user-level signing requirement or
  // hooks path would run outside the fixture and may fail its commit.
  git(repo, ['config', 'core.autocrlf', 'false']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  git(repo, ['config', 'core.hooksPath', join(repo, '.git', 'hooks')]);
  const files = {
    '.gitignore': 'node_modules/\n',
    'tests/run.mjs': STAND_IN_SUITE,
    'src/value.txt': 'good\n',
    'src/other.txt': 'other\n',
    'src/twice.txt': 'ab ab\n',
    'workflows/x/src/a.mjs': ENGINE_SOURCE,
    'workflows/x/built.mjs': ENGINE_SOURCE,
    'node_modules/dynamic-workflow-bundler/bin/dwfb.js': STAND_IN_DWFB,
  };
  writeFiles(repo, files);
  git(repo, ['add', '-A']);
  git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'fixture']);
  return repo;
}

function writeFiles(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

// The caller's DWFB, which the suite of this repo sets, would replace the fixture's stand-in dwfb.
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'DWFB'));

/** Runs the tool on `repo` with a new log, and returns its lines, exit code, log path and log text. */
function redRun(repo, args, { mutants = null, env = BASE_ENV, log = join(tmpDir(), 'red.log') } = {}) {
  const mutantArgs = mutants === null ? [] : ['--mutants', writeMutants(mutants)];
  const repoArgs = args.includes('--repo') ? [] : ['--repo', repo];
  const result = run([...repoArgs, '--log', log, ...mutantArgs, ...args], env);
  const logText = existsSync(log) && statSync(log).isFile() ? readFileSync(log, 'utf8') : null;
  return { ...result, text: result.lines.join('\n'), log, logText };
}

/** Runs the tool's CLI with `args`, and returns its exit code with its stdout, or with its stderr when it fails. */
function cliOf(args) {
  try { return { code: 0, stdout: execFileSync(process.execPath, [join(REPO_ROOT, 'tools/red-run.mjs'), ...args], { encoding: 'utf8', stdio: 'pipe' }) }; }
  catch (e) { return { code: e.status, stderr: String(e.stderr) }; }
}

function writeMutants(mutants) {
  const path = join(tmpDir(), 'mutants.json');
  writeFileSync(path, typeof mutants === 'string' ? mutants : JSON.stringify(mutants));
  return path;
}

/** The log text of each run, by its position. */
function logRuns(logText) {
  const runs = new Map();
  for (const chunk of String(logText ?? '').split(/^(?==== red-run )/m)) {
    const position = chunk.match(/^=== red-run (\d+)\//)?.[1];
    if (position) runs.set(Number(position), chunk);
  }
  return runs;
}

const exportFolders = () => readdirSync(tmpdir()).filter((name) => name.startsWith(EXPORT_PREFIX) || name.startsWith(WORK_PREFIX));
const CAUGHT = { name: 'value goes bad', file: 'src/value.txt', from: 'good', to: 'bad' };
const MISSED = { file: 'src/other.txt', from: 'other', to: 'changed' };

section('a run with no mutant on a failing tree is red, and on a passing tree is GREEN');
{
  const repo = fixtureRepo();
  writeFileSync(join(repo, 'src/value.txt'), 'bad\n');
  const red = redRun(repo, ['--tree', 'working']);
  ok(red.lines[0]?.startsWith('red 1/1 no mutant: FAILED — 1 of 2 assertions: ✗ value is bad'), `the run is red with the failure line as its detail (${red.lines[0]})`);
  eq(red.lines.at(-1), '1 of 1 red', 'the last line counts the red runs');
  eq(red.code, 0, 'every run red exits 0');
  const green = redRun(repo, ['--tree', 'HEAD']);
  eq(green.lines[0], 'GREEN 1/1 no mutant: the suite passes', 'a passing suite is GREEN');
  ok(green.code === 1 && green.lines.at(-1) === '0 of 1 red', `a GREEN run exits 1 (exit ${green.code})`);
}

section('a caught mutant is red, a missed one is GREEN, and a failed export, copy or mutant is BROKEN with no suite run');
{
  const repo = fixtureRepo();
  const mutants = [
    CAUGHT,
    MISSED,
    { name: 'absent', file: 'src/value.txt', from: 'no such text', to: 'x' },
    { name: 'twice', file: 'src/twice.txt', from: 'ab', to: 'cd' },
    { name: 'no file', file: 'src/none.txt', from: 'a', to: 'b' },
  ];
  const r = redRun(repo, ['--tree', 'HEAD'], { mutants });
  const runs = logRuns(r.logText);
  ok(r.lines[0]?.startsWith('red 1/5 value goes bad: FAILED — 1 of 2 assertions: ✗ value is bad'), `a caught mutant is red, labeled by its name (${r.lines[0]})`);
  eq(r.lines[1], 'GREEN 2/5 src/other.txt: the suite passes', 'a missed mutant is GREEN, labeled by its file');
  eq(r.lines[2], 'BROKEN 3/5 absent: mutate: "from" occurs 0 times in src/value.txt', 'a from that occurs zero times is BROKEN');
  eq(r.lines[3], 'BROKEN 4/5 twice: mutate: "from" occurs more than once in src/twice.txt', 'a from that occurs twice is BROKEN');
  eq(r.lines[4], 'BROKEN 5/5 no file: mutate: src/none.txt is missing in the export', 'a missing file is BROKEN');
  ok([3, 4, 5].every((p) => runs.get(p)?.includes('| BROKEN | exit none') && !runs.get(p)?.includes('stand-in')), 'the suite does not run for a mutant that does not apply');
  ok(r.code === 1 && r.lines.at(-1) === '1 of 5 red', `a run that is not red exits 1 (${r.lines.at(-1)}, exit ${r.code})`);
  const crlf = fixtureRepo();
  writeFileSync(join(crlf, 'src/lines.txt'), 'one\r\ntwo\r\n');
  const crlfRun = redRun(crlf, ['--tree', 'working'], { mutants: [{ file: 'src/lines.txt', from: 'one\ntwo', to: 'x' }] });
  ok(crlfRun.lines[0]?.endsWith('occurs 0 times in src/lines.txt, whose lines end in CRLF'), `a multi-line from that misses CRLF line ends names them (${crlfRun.lines[0]})`);
  const folderRun = redRun(repo, ['--tree', 'HEAD'], { mutants: [{ name: 'folder', file: 'src', from: 'a', to: 'b' }] });
  ok(folderRun.lines[0]?.startsWith('BROKEN 1/1 folder: mutate: src cannot be read: ') && folderRun.code === 1, `a mutant file that names a folder is BROKEN (${folderRun.lines[0]})`);
  ok(logRuns(folderRun.logText).get(1)?.includes('| BROKEN | exit none') && !logRuns(folderRun.logText).get(1)?.includes('stand-in'), 'the suite does not run for a mutant file that cannot be read');
  const fileToFolder = fixtureRepo();
  rmSync(join(fileToFolder, 'src/other.txt'));
  writeFiles(fileToFolder, { 'src/other.txt/inner.txt': 'inner\n' });
  const copyRun = redRun(fileToFolder, ['--tree', 'HEAD', '--copy', 'src/other.txt']);
  ok(copyRun.lines[0]?.startsWith('BROKEN 1/1 no mutant: copy: src/other.txt cannot be copied: ') && copyRun.code === 1, `a --copy folder over a file of the export is BROKEN (${copyRun.lines[0]})`);
  ok(logRuns(copyRun.logText).get(1)?.includes('| BROKEN | exit none') && !copyRun.logText?.includes('stand-in'), 'the suite does not run after a failed copy');
  // git mktree writes a tree with an entry named .git, which git read-tree refuses, and with --missing a tree whose
  // blob is absent, which git read-tree takes and git checkout-index cannot write.
  const mktree = (entry, flags = []) => execFileSync('git', ['-C', repo, 'mktree', ...flags], { input: `${entry}\n`, encoding: 'utf8' }).trim();
  const blob = git(repo, ['rev-parse', 'HEAD:src/value.txt']);
  const dotGitRun = redRun(repo, ['--tree', mktree(`100644 blob ${blob}\t.git`)]);
  ok(dotGitRun.lines[0]?.startsWith('BROKEN 1/1 no mutant: export: git read-tree failed: ') && dotGitRun.lines[0].includes('.git') && dotGitRun.code === 1, `a tree git read-tree refuses is BROKEN (${dotGitRun.lines[0]})`);
  ok(logRuns(dotGitRun.logText).get(1)?.includes('| BROKEN | exit none') && !dotGitRun.logText?.includes('stand-in'), 'the suite does not run after a failed git read-tree');
  const absentBlobRun = redRun(repo, ['--tree', mktree(`100644 blob ${'1'.repeat(blob.length)}\tgone.txt`, ['--missing'])]);
  ok(absentBlobRun.lines[0]?.startsWith('BROKEN 1/1 no mutant: export: git checkout-index failed: ') && absentBlobRun.lines[0].includes('gone.txt') && absentBlobRun.code === 1, `a tree git checkout-index cannot write is BROKEN (${absentBlobRun.lines[0]})`);
  ok(logRuns(absentBlobRun.logText).get(1)?.includes('| BROKEN | exit none') && !absentBlobRun.logText?.includes('stand-in'), 'the suite does not run after a failed git checkout-index');
}

section('a suite that fails with no FAILED line is BROKEN');
{
  const repo = fixtureRepo();
  const plain = redRun(repo, ['--tree', 'HEAD', '--filter', 'nomatch']);
  eq(plain.lines[0], 'BROKEN 1/1 no mutant: suite: exits 1 with no "FAILED —" line: no test file matches "nomatch"', 'a filter that matches no file is BROKEN, not red');
  const noMatch = { name: 'no match', file: 'tests/run.mjs', from: "if (filter === 'nomatch')", to: 'if (true)' };
  const r = redRun(repo, ['--tree', 'HEAD'], { mutants: [noMatch] });
  eq(r.lines[0], 'BROKEN 1/1 no match: suite: exits 1 with no "FAILED —" line: no test file matches "nomatch"', 'a mutant whose suite fails with no FAILED line is BROKEN, not red');
  eq(r.code, 1, 'and exits 1');
  ok(logRuns(r.logText).get(1)?.includes('| BROKEN | exit 1'), 'its header holds the suite exit code');
}

section('a mutants file first runs the export with no mutant for each filter, and a failing one makes the mutants of that filter BROKEN');
{
  const repo = fixtureRepo();
  const tree = git(repo, ['rev-parse', 'HEAD^{tree}']);
  const baselineHeaders = (logText) => String(logText ?? '').split('\n').filter((line) => line.startsWith('=== red-run baseline '));
  const baselineOf = (filter, verdict, exit) => `=== red-run baseline | no mutant, filter ${filter} | tree ${tree} | ${verdict} | exit ${exit}`;
  const perFilter = redRun(repo, ['--tree', 'HEAD'], { mutants: [CAUGHT, { ...CAUGHT, name: 'kept one', filter: 'kept' }, { ...MISSED, filter: 'kept' }] });
  eq(baselineHeaders(perFilter.logText).join('\n'), [baselineOf('none', 'GREEN', 0), baselineOf('kept', 'GREEN', 0)].join('\n'), 'one run with no mutant for each distinct filter, under a baseline header');
  const lastBaselineAt = perFilter.logText?.indexOf(baselineOf('kept', 'GREEN', 0)) ?? -1;
  ok(lastBaselineAt >= 0 && lastBaselineAt < perFilter.logText.indexOf('=== red-run 1/3 '), 'the runs with no mutant come before the mutants');
  ok(perFilter.lines[0]?.startsWith('red 1/3 value goes bad: ') && perFilter.lines[1]?.startsWith('red 2/3 kept one: ') && perFilter.lines[2]?.startsWith('GREEN 3/3 ') && perFilter.lines.length === 4,
    `a passing run with no mutant prints no line, and each mutant then runs (${perFilter.text})`);

  const failing = fixtureRepo();
  writeFileSync(join(failing, 'src/value.txt'), 'bad\n');
  const broken = redRun(failing, ['--tree', 'working', '--keep'], { mutants: [MISSED, { ...MISSED, name: 'second' }] });
  const verdicts = broken.lines.filter((line) => !line.startsWith('kept '));
  eq(verdicts[0], 'BROKEN 1/2 src/other.txt: baseline: the tree fails with no mutant: red FAILED — 1 of 2 assertions: ✗ value is bad', 'a tree that fails with no mutant makes the mutant BROKEN and names why');
  ok(verdicts[1]?.startsWith('BROKEN 2/2 second: baseline: the tree fails with no mutant: ') && verdicts.at(-1) === '0 of 2 red' && broken.code === 1, `each mutant of that filter is BROKEN and the invocation exits 1 (${broken.text})`);
  eq(broken.lines.filter((line) => line.startsWith('kept ')).length, 1, 'no export runs for a mutant whose tree fails with no mutant');
  ok([1, 2].every((p) => logRuns(broken.logText).get(p)?.includes('| BROKEN | exit none') && !logRuns(broken.logText).get(p)?.includes('stand-in')), 'each such mutant is logged with no suite output');
  ok(baselineHeaders(broken.logText)[0]?.endsWith('| red | exit 1'), `the failed run with no mutant is logged under its baseline header (${baselineHeaders(broken.logText)[0]})`);

  const oneFilter = redRun(repo, ['--tree', 'HEAD'], { mutants: [CAUGHT, { ...CAUGHT, name: 'no match', filter: 'nomatch' }] });
  ok(oneFilter.lines[0]?.startsWith('red 1/2 ') && oneFilter.lines[1] === 'BROKEN 2/2 no match: baseline: the tree fails with no mutant: BROKEN suite: exits 1 with no "FAILED —" line: no test file matches "nomatch"' && oneFilter.code === 1,
    `a failed run with no mutant makes only the mutants of its own filter BROKEN (${oneFilter.text})`);

  const noFile = redRun(failing, ['--tree', 'working']);
  ok(noFile.lines[0]?.startsWith('red 1/1 no mutant: ') && noFile.code === 0 && baselineHeaders(noFile.logText).length === 0, `with no mutants file one run with no mutant is red on a failing tree (${noFile.text})`);

  const only = redRun(repo, ['--tree', 'HEAD', '--only', '1,3'], { mutants: [CAUGHT, { ...CAUGHT, filter: 'nomatch' }, { ...MISSED, filter: 'kept' }] });
  eq(baselineHeaders(only.logText).join('\n'), [baselineOf('none', 'GREEN', 0), baselineOf('kept', 'GREEN', 0)].join('\n'), '--only runs with no mutant only the filters of the selected mutants');
  ok(only.lines[0]?.startsWith('red 1/3 ') && only.lines[1]?.startsWith('GREEN 3/3 ') && !only.logText?.includes('filter=nomatch'), `--only still selects the mutants (${only.text})`);
}

section('--expect and a mutant\'s own expect and filter');
{
  const repo = fixtureRepo();
  const flagged = redRun(repo, ['--tree', 'HEAD', '--expect', 'value is bad'], { mutants: [CAUGHT] });
  ok(flagged.lines[0]?.startsWith('red 1/1') && flagged.code === 0, `a failure line that holds the text is red (${flagged.lines[0]})`);
  const missed = redRun(repo, ['--tree', 'HEAD', '--expect', 'value is other'], { mutants: [CAUGHT] });
  ok(missed.lines[0]?.startsWith('UNEXPECTED 1/1 value goes bad: FAILED — 1 of 2 assertions: ✗ value is bad') && missed.code === 1,
    `a failure line that lacks the text is UNEXPECTED and exits 1 (${missed.lines[0]}, exit ${missed.code})`);
  const own = redRun(repo, ['--tree', 'HEAD', '--expect', 'value is other', '--filter', 'nomatch'], { mutants: [{ ...CAUGHT, expect: 'value is bad', filter: 'kept' }] });
  ok(own.lines[0]?.startsWith('red 1/1'), `the mutant's expect and filter replace the flags' values (${own.lines[0]})`);
  ok(logRuns(own.logText).get(1)?.includes('stand-in filter=kept '), 'the suite gets the mutant\'s filter');
  const ownFilter = redRun(repo, ['--tree', 'HEAD'], { mutants: [{ ...CAUGHT, filter: 'nomatch' }] });
  ok(ownFilter.lines[0]?.startsWith('BROKEN 1/1'), `a mutant's filter applies with no --filter (${ownFilter.lines[0]})`);
  const dashed = redRun(repo, ['--tree', 'HEAD', '--expect', '--only needs --mutants'], { mutants: [CAUGHT] });
  ok(dashed.lines[0]?.startsWith('UNEXPECTED 1/1') && dashed.code === 1, `an --expect text that starts with a flag name is a value (${dashed.lines[0]})`);
}

section('each --tree form exports the tree it names and leaves the index and working tree as they were');
{
  const repo = fixtureRepo();
  writeFileSync(join(repo, 'src/value.txt'), 'index\n');
  git(repo, ['add', 'src/value.txt']);
  writeFileSync(join(repo, 'src/value.txt'), 'working\n');
  writeFileSync(join(repo, 'untracked.txt'), 'new\n');
  const indexPath = git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
  const state = () => [git(repo, ['ls-files', '-s']), git(repo, ['status', '--porcelain']), readFileSync(indexPath).toString('base64')].join('\n');
  for (const [tree, value] of [['HEAD', 'good'], ['index', 'index'], ['working', 'working']]) {
    const before = state();
    const r = redRun(repo, ['--tree', tree]);
    const line = r.lines[0] ?? '';
    ok(value === 'good' ? line.startsWith('GREEN 1/1') : line.includes(`✗ value is ${value}`), `--tree ${tree} exports the ${value} content (${line})`);
    eq(state(), before, `--tree ${tree} leaves the index and working tree as they were`);
  }
  const commit = git(repo, ['rev-parse', 'HEAD']);
  ok(redRun(repo, ['--tree', commit]).lines[0]?.startsWith('GREEN'), 'a commit id names its tree');
  ok(redRun(repo, ['--tree', git(repo, ['rev-parse', 'HEAD^{tree}'])]).lines[0]?.startsWith('GREEN'), 'a tree id names itself');
  const header = redRun(repo, ['--tree', 'HEAD']).logText ?? '';
  ok(header.startsWith(`=== red-run 1/1 | no mutant | tree ${git(repo, ['rev-parse', 'HEAD^{tree}'])} | GREEN | exit 0\n`), `the header names the tree id (${header.split('\n')[0]})`);
  // Git reads a missing index file as an empty index, so the export is empty and its suite cannot start.
  rmSync(indexPath);
  const noIndex = redRun(repo, ['--tree', 'index']);
  ok(noIndex.code === 1 && noIndex.lines[0]?.startsWith('BROKEN 1/1 no mutant: suite: exits '), `--tree index with no index file exports the empty tree (${noIndex.text})`);
}

section('--copy brings a file and a folder of the working tree over the export');
{
  const repo = fixtureRepo();
  writeFiles(repo, { 'extra/new.txt': 'fresh\n', 'extra2/deep/more.txt': 'deeper\n' });
  const copied = redRun(repo, ['--tree', 'HEAD', '--copy', 'extra/new.txt,extra2']);
  ok(copied.logText?.includes('extra=fresh deep=deeper'), 'a copied file and a copied folder reach the export');
  ok(redRun(repo, ['--tree', 'HEAD']).logText?.includes('extra=missing deep=missing'), 'without --copy the export of HEAD lacks them');
  ok(redRun(repo, ['--tree', 'HEAD', '--copy', 'extra\\new.txt']).logText?.includes('extra=fresh'), 'a path with backslashes names the same file');
  const absent = redRun(repo, ['--tree', 'HEAD', '--copy', 'extra/none.txt']);
  ok(absent.code === 2 && absent.text.includes('extra/none.txt, which the working tree'), `a path the working tree lacks is a usage error (${absent.text})`);
}

section('the build step runs only for a path under workflows/ or the root dwfb.config.mjs, and a failed or rewriting build is BROKEN');
{
  const repo = fixtureRepo();
  const plain = redRun(repo, ['--tree', 'HEAD'], { mutants: [MISSED] });
  ok(plain.logText?.includes('built=missing') && !plain.logText?.includes('built 1 engine'), 'no build without a path under workflows/');
  writeFileSync(join(repo, 'workflows/x/src/a.mjs'), 'export const a = 2;\n');
  const copied = redRun(repo, ['--tree', 'HEAD', '--copy', 'workflows/x/src/a.mjs']);
  ok(copied.logText?.includes('built 1 engine') && copied.logText?.includes('built=yes'), 'a copied path under workflows/ builds, and the build output is logged');
  const mutants = [
    { name: 'source', file: 'workflows/x/src/a.mjs', from: 'a = 1', to: 'a = 3' },
    { name: 'built', file: 'workflows/x/built.mjs', from: 'a = 1', to: 'a = 3' },
    { name: 'break', file: 'workflows/x/src/a.mjs', from: 'a = 1', to: 'BREAK BUILD' },
  ];
  const r = redRun(repo, ['--tree', 'HEAD'], { mutants });
  const runs = logRuns(r.logText);
  ok(r.lines[0]?.startsWith('GREEN 1/3 source') && runs.get(1)?.includes('built=yes'), `a mutant under workflows/ builds before the suite (${r.lines[0]})`);
  eq(r.lines[1], 'BROKEN 2/3 built: build: dwfb rewrote workflows/x/built.mjs, which it builds from source. Mutate the source file', 'a build that rewrites the mutated file is BROKEN');
  eq(r.lines[2], 'BROKEN 3/3 break: build: dwfb exits 3: dwfb: the source does not parse', 'a build that exits nonzero is BROKEN');
  ok(!runs.get(2)?.includes('stand-in') && !runs.get(3)?.includes('stand-in'), 'the suite does not run after a BROKEN build');
  const mixed = redRun(repo, ['--tree', 'HEAD'], { mutants: [MISSED, { ...mutants[0], filter: 'kept' }] });
  const baselineRun = (filter) => String(mixed.logText ?? '').split(/^(?==== red-run )/m).find((chunk) => chunk.startsWith(`=== red-run baseline | no mutant, filter ${filter} |`)) ?? '';
  ok(baselineRun('kept').includes('built=yes') && baselineRun('none').includes('built=missing'),
    `a run with no mutant builds only for a filter with a mutant that builds (${mixed.text})`);
  writeFileSync(join(repo, 'workflows/x/src/a.mjs'), 'DROP BUILT\n');
  const dropped = redRun(repo, ['--tree', 'HEAD', '--copy', 'workflows/x/src/a.mjs'], { mutants: [mutants[1]] });
  ok(dropped.lines[0]?.startsWith('BROKEN 1/1 built: build: dwfb rewrote workflows/x/built.mjs'), `a build that removes the mutated file is BROKEN (${dropped.lines[0]})`);
  // On a file system that folds case this file lies in workflows/, and elsewhere in a folder of its own.
  writeFiles(repo, { 'workflows/x/src/a.mjs': ENGINE_SOURCE, 'Workflows/case.txt': 'case one\n' });
  const folded = redRun(repo, ['--tree', 'working'], { mutants: [{ file: 'Workflows/case.txt', from: 'one', to: 'two' }] });
  ok(logRuns(folded.logText).get(1)?.includes('built=yes'), `a path under Workflows/ builds as one under workflows/ (${folded.lines[0]})`);
  writeFiles(repo, { 'dwfb.config.mjs': 'export default {};\n', 'src/dwfb.config.mjs': 'export default {};\n' });
  const config = redRun(repo, ['--tree', 'HEAD', '--copy', 'dwfb.config.mjs']);
  ok(config.logText?.includes('built 1 engine') && config.logText?.includes('built=yes'), `a copied root dwfb.config.mjs builds (${config.lines[0]})`);
  const nested = redRun(repo, ['--tree', 'HEAD', '--copy', 'src/dwfb.config.mjs']);
  ok(nested.logText?.includes('built=missing') && !nested.logText?.includes('built 1 engine'), `a dwfb.config.mjs below the root does not build (${nested.lines[0]})`);
}

section('the suite gets the dwfb folder in DWFB, and the caller\'s DWFB wins unless it is none');
{
  const repo = fixtureRepo();
  const dwfbOf = (logText) => slashed(String(logText ?? '').match(/dwfb=(.*?) built=/)?.[1]);
  ok(dwfbOf(redRun(repo, ['--tree', 'HEAD']).logText).endsWith('/node_modules/dynamic-workflow-bundler'), 'with no DWFB the repo\'s installed dwfb');
  ok(dwfbOf(redRun(repo, ['--tree', 'HEAD'], { env: { ...BASE_ENV, DWFB: 'none' } }).logText).endsWith('/node_modules/dynamic-workflow-bundler'), 'DWFB=none does not win');
  const alt = tmpDir();
  writeFiles(alt, { 'bin/dwfb.js': STAND_IN_DWFB });
  eq(dwfbOf(redRun(repo, ['--tree', 'HEAD'], { env: { ...BASE_ENV, DWFB: alt } }).logText), slashed(alt), 'the caller\'s DWFB wins when it names a folder');
  const empty = tmpDir();
  const noBin = redRun(repo, ['--tree', 'HEAD'], { env: { ...BASE_ENV, DWFB: empty } });
  ok(noBin.code === 2 && noBin.text.includes('holds no bin/dwfb.js. Run npm ci in'), `a dwfb folder with no bin/dwfb.js is a usage error that names npm ci (${noBin.text})`);
}

section('the log gets one header per run, appended, and --only keeps the positions');
{
  const repo = fixtureRepo();
  const log = join(tmpDir(), 'deep', 'red.log');
  mkdirSync(join(log, '..'), { recursive: true });
  writeFileSync(log, 'earlier text\n');
  const mutants = [CAUGHT, MISSED, { ...CAUGHT, name: 'third' }];
  const r = redRun(repo, ['--tree', 'HEAD', '--only', '3,1'], { mutants, log });
  const headers = (r.logText ?? '').split('\n').filter((line) => line.startsWith('=== red-run '));
  ok(r.logText?.startsWith('earlier text\n'), 'the log keeps what it held');
  const tree = git(repo, ['rev-parse', 'HEAD^{tree}']);
  eq(headers.join('\n'), [`=== red-run baseline | no mutant, filter none | tree ${tree} | GREEN | exit 0`, `=== red-run 1/3 | value goes bad | tree ${tree} | red | exit 1`, `=== red-run 3/3 | third | tree ${tree} | red | exit 1`].join('\n'),
    'one header per run, in the order of the file, with each position kept');
  ok(r.logText?.includes(`${JSON.stringify(CAUGHT)}\nstand-in`), 'the mutant follows its header as one JSON line, then the suite output');
  ok(r.lines[0]?.startsWith('red 1/3 ') && r.lines[1]?.startsWith('red 3/3 ') && r.lines.at(-1) === '2 of 2 red' && r.code === 0, `the printed lines keep the positions (${r.text})`);
  const fresh = join(tmpDir(), 'new', 'folder', 'red.log');
  ok(redRun(repo, ['--tree', 'HEAD'], { log: fresh }).logText?.startsWith('=== red-run 1/1'), 'a missing log folder is created');
  const before = new Set(exportFolders());
  const stopped = redRun(repo, ['--tree', 'HEAD'], { mutants: [CAUGHT, MISSED], log: tmpDir() });
  ok(stopped.code === 1 && stopped.lines.length === 1 && stopped.lines[0].startsWith('red-run: stopped at the baseline run of filter none: '),
    `a log that cannot be written stops the invocation with exit 1 and names the run (${stopped.text})`);
  eq(exportFolders().filter((name) => !before.has(name)).join(', '), '', 'a stopped invocation still removes its folders');
  const stoppedKept = redRun(repo, ['--tree', 'HEAD', '--keep'], { log: tmpDir() });
  ok(stoppedKept.code === 1 && stoppedKept.lines.length === 2 && stoppedKept.lines[0].startsWith('red-run: stopped at run 1/1 no mutant: ') && stoppedKept.lines[1].startsWith('kept '),
    `a stopped invocation with --keep prints its stop line before the kept folder (${stoppedKept.text})`);
}

section('each export folder is removed, and --keep keeps and prints it');
{
  const repo = fixtureRepo();
  const before = new Set(exportFolders());
  redRun(repo, ['--tree', 'working'], { mutants: [CAUGHT, { name: 'absent', file: 'src/value.txt', from: 'no such text', to: 'x' }] });
  eq(exportFolders().filter((name) => !before.has(name)).join(', '), '', 'no export folder or index folder is left');
  const kept = redRun(repo, ['--tree', 'HEAD', '--keep'], { mutants: [CAUGHT, MISSED] });
  const keptLines = kept.lines.filter((line) => line.startsWith('kept '));
  const folders = keptLines.map((line) => line.slice('kept '.length).replace(/ \(baseline, filter none\)$/, ''));
  ok(folders.length === 3 && folders.every((folder) => existsSync(join(folder, 'tests/run.mjs'))), `--keep prints each export folder, which still holds the export (${folders.join(', ')})`);
  ok(keptLines[0]?.endsWith(' (baseline, filter none)') && keptLines.slice(1).every((line) => !line.includes('(baseline')), `the kept folder of a run with no mutant names its filter (${keptLines.join(', ')})`);
}

section('each usage error exits 2, names its reason and starts no run');
{
  const repo = fixtureRepo();
  // A folder that does not exist, since a temporary folder may sit inside a git work tree of the user's own.
  const outside = join(tmpDir(), 'none');
  const cases = [
    [['--tree', 'HEAD', '--bogus'], {}, 'unknown argument "--bogus"'],
    [['--tree', 'HEAD', '--tree', 'HEAD'], {}, '--tree is given twice'],
    [['--tree'], {}, '--tree takes a value'],
    [['--tree', '--keep'], {}, '--tree takes a value'],
    [['--tree', 'HEAD', '--filter', ''], {}, '--filter takes a value'],
    [['--tree', 'HEAD', '--keep', '--keep'], {}, '--keep is given twice'],
    [['--tree', 'HEAD', '--mutants', outside], {}, 'cannot be read'],
    [[], {}, '--tree is required'],
    [['--tree', 'HEAD', '--only', '1'], {}, '--only needs --mutants'],
    [['--tree', 'no-such-rev'], {}, '--tree no-such-rev names no tree'],
    [['--tree', '-x'], {}, '--tree -x names no tree'],
    [['--tree', 'HEAD', '--repo', outside], {}, 'is no git work tree'],
    [['--tree', 'HEAD'], { mutants: '{not json' }, 'is no JSON'],
    [['--tree', 'HEAD'], { mutants: '[]' }, 'holds no array of mutants'],
    [['--tree', 'HEAD'], { mutants: '{"file":"a"}' }, 'holds no array of mutants'],
    [['--tree', 'HEAD'], { mutants: '[1]' }, 'is no object'],
    [['--tree', 'HEAD'], { mutants: [{ file: 'a', from: 'x' }] }, 'needs the string "to"'],
    [['--tree', 'HEAD'], { mutants: [{ file: 'a', from: '', to: 'x' }] }, 'holds an empty "from"'],
    [['--tree', 'HEAD'], { mutants: [{ file: 'a', from: 'x', to: 'x' }] }, 'holds the same "from" and "to"'],
    [['--tree', 'HEAD'], { mutants: [{ file: 'a', from: 'x', to: 'y', expected: 'z' }] }, 'holds the unknown key "expected"'],
    [['--tree', 'HEAD'], { mutants: [{ file: 'a', from: 'x', to: 'y', filter: '' }] }, 'holds a "filter" that is no nonempty string'],
    [['--tree', 'HEAD'], { mutants: [{ file: '../a', from: 'x', to: 'y' }] }, 'leaves the repo through ..'],
    [['--tree', 'HEAD'], { mutants: [{ file: '/abs/a', from: 'x', to: 'y' }] }, 'is absolute'],
    [['--tree', 'HEAD', '--only', '2'], { mutants: [CAUGHT] }, '--only names position 2, outside the 1 mutant(s)'],
    [['--tree', 'HEAD', '--only', '0'], { mutants: [CAUGHT] }, '--only names position 0'],
    [['--tree', 'HEAD', '--only', 'x'], { mutants: [CAUGHT] }, '--only takes positions counted from 1'],
    [['--tree', 'HEAD', '--copy', 'C:\\abs'], {}, 'is absolute'],
    [['--tree', 'HEAD', '--copy', 'C:abs'], {}, 'is absolute'],
    [['--tree', 'HEAD', '--copy', 'src/..\\..'], {}, 'leaves the repo through ..'],
    [['--tree', 'HEAD', '--copy', '.'], {}, 'names the repo root'],
  ];
  for (const [args, { mutants = null }, reason] of cases) {
    const before = new Set(exportFolders());
    const r = redRun(repo, args, { mutants });
    const started = r.logText !== null || exportFolders().some((name) => !before.has(name));
    ok(r.code === 2 && r.lines[0]?.startsWith('red-run: ') && r.text.includes(reason) && !started,
      `${JSON.stringify(args)}${mutants ? ` with ${JSON.stringify(mutants)}` : ''} exits 2 with "${reason}" and starts no run (exit ${r.code}: ${r.lines[0]?.split('\n')[0]})`);
  }
  // An index with unmerged entries makes git write-tree fail while the tree is resolved.
  const unmerged = fixtureRepo();
  const blob = git(unmerged, ['rev-parse', 'HEAD:src/value.txt']);
  const zeroId = '0'.repeat(blob.length);
  execFileSync('git', ['-C', unmerged, 'update-index', '--index-info'], { input: `0 ${zeroId}\tsrc/value.txt\n100644 ${blob} 1\tsrc/value.txt\n100644 ${blob} 2\tsrc/value.txt\n` });
  const beforeUnmerged = new Set(exportFolders());
  const unmergedRun = redRun(unmerged, ['--tree', 'index']);
  const unmergedStarted = unmergedRun.logText !== null || exportFolders().some((name) => !beforeUnmerged.has(name));
  ok(unmergedRun.code === 2 && unmergedRun.lines[0]?.startsWith('red-run: git write-tree failed in ') && unmergedRun.text.includes('unmerged') && !unmergedStarted,
    `a git call that fails while the tree is resolved exits 2, names the call and leaves no folder (exit ${unmergedRun.code}: ${unmergedRun.lines[0]})`);
  const cli = cliOf(['--tree', 'HEAD']);
  ok(cli.code === 2 && cli.stderr?.startsWith('red-run: --log is required\nusage: node tools/red-run.mjs'), `the CLI prints a usage error on stderr with exit 2 (exit ${cli.code})`);
}

section('--help and -h print the usage on stdout and exit 0 wherever they stand, before any usage error');
{
  for (const flag of ['--help', '-h']) {
    // Each lead alone is a usage error: a missing --log, a value flag with no value, an unknown argument.
    for (const lead of [['--tree', 'HEAD'], ['--tree'], ['--bogus']]) {
      const help = cliOf([...lead, flag]);
      ok(help.code === 0 && help.stdout?.startsWith('usage: node tools/red-run.mjs') && !help.stdout.includes('red-run: '),
        `${JSON.stringify([...lead, flag])} prints the usage on stdout with exit 0 and no error line (exit ${help.code}: ${(help.stdout ?? help.stderr ?? '').split('\n')[0]})`);
    }
  }
}

section('the CLI prints each verdict line on stdout');
{
  const repo = fixtureRepo();
  const log = join(tmpDir(), 'cli.log');
  const out = execFileSync(process.execPath, [join(REPO_ROOT, 'tools/red-run.mjs'), '--repo', repo, '--tree', 'HEAD', '--log', log, '--mutants', writeMutants([CAUGHT])], { encoding: 'utf8', env: BASE_ENV });
  ok(out.startsWith('red 1/1 value goes bad: ') && out.endsWith('1 of 1 red\n'), `exit 0 with the lines on stdout (${out})`);
}

rmSync(privateTemp, { recursive: true, force: true, maxRetries: 5 });
