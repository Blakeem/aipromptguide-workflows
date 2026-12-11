// tests/run.mjs — each test file runs in its own child process, `--jobs` at a time, and a child that ends
// in any way its tally does not explain fails its file. The runner copied beside fixture test files in a
// temp folder runs those files, so no directory seam is needed and nothing here touches tests/. The one
// seam is AIPG_RUN_EXEC_PATH, used for the spawn-error case.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, chmodSync, copyFileSync, existsSync, lstatSync, lutimesSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { REPO_ROOT, section, ok, eq, tempDir } from './harness.mjs';

const HEAD = "import { section, ok } from './harness.mjs';\nsection('fixture');\n";
const SLEEP = 'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));\n';
// reuse.mjs is absent from a tree older than --reuse, and a red run of that tree still runs every other case here.
const RUNNER_FILES = ['run.mjs', 'harness.mjs', 'reuse.mjs'].filter((name) => existsSync(join(REPO_ROOT, 'tests', name)));
const reuseModule = await import('./reuse.mjs').catch(() => ({}));

/** A temp folder holding the runner, the harness and the fixture test files `files` maps by name. */
function suite(files) {
  const dir = tempDir('aipg-run-');
  for (const name of RUNNER_FILES) copyFileSync(join(REPO_ROOT, 'tests', name), join(dir, name));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), HEAD + body);
  return dir;
}

function runner(dir, ...args) {
  return runnerWith({}, dir, ...args);
}

function runnerWith(env, dir, ...args) {
  const r = spawnSync(process.execPath, [join(dir, 'run.mjs'), ...args], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, ...env } });
  if (r.error) throw r.error;
  return { code: r.status, out: r.stdout, err: r.stderr };
}

{
  section('a passing file is green and prints its name, its lines and the summary');
  {
    const r = runner(suite({ 'a.test.mjs': "ok(true, 'one'); ok(true, 'two');" }));
    eq(r.code, 0, 'exit 0');
    ok(r.out.includes('\na.test.mjs\n  fixture\n    ✓ one\n    ✓ two\n'), 'the file name heads its own output');
    ok(r.out.includes('OK — 2 assertions passed across 1 file(s)'), 'the OK summary counts the assertions and files');
  }

  section('a failed assertion is red, counted, and listed under its file and section');
  {
    const r = runner(suite({ 'a.test.mjs': "ok(true, 'fine'); ok(false, 'boom');", 'b.test.mjs': "ok(true, 'also fine');" }));
    eq(r.code, 1, 'exit 1');
    ok(r.out.includes('FAILED — 1 of 3 assertions:'), 'the FAILED summary counts failed of total');
    ok(r.out.includes('  ✗ a.test.mjs :: fixture :: boom'), 'the failure line names file, section and message');
  }

  section('a file that throws on import is red and keeps its own failure line');
  {
    const r = runner(suite({ 'a.test.mjs': "ok(true, 'before'); throw new Error('kaboom');" }));
    eq(r.code, 1, 'exit 1');
    ok(r.out.includes('✗ FAIL the test file itself threw: kaboom'), 'the chunk says the file threw');
    ok(r.out.includes('  ✗ a.test.mjs :: threw before/while running :: kaboom'), 'the summary names the file and the cause');
  }

  section('a file whose process ends before it reports is red, whether it exits 0 or is killed');
  {
    const exited = runner(suite({ 'a.test.mjs': "ok(true, 'before'); process.exit(0);" }));
    eq(exited.code, 1, 'process.exit(0) inside a test: exit 1');
    ok(/✗ a\.test\.mjs :: ran as a child process :: its process exited with code 0 without reporting/.test(exited.out), 'the line names the file and the exit code');
    ok(exited.out.includes('FAILED — 1 of 1 assertions:'), '...and the failure counts as one assertion of its own, with the lost assertion uncounted');

    const killed = runner(suite({ 'a.test.mjs': "ok(true, 'before'); process.kill(process.pid, 'SIGKILL');" }));
    eq(killed.code, 1, 'a kill inside a test: exit 1');
    ok(/✗ a\.test\.mjs :: ran as a child process :: its process .* without reporting/.test(killed.out), 'the line names the file and says it never reported');
  }

  section('a file that reports only passing assertions and then ends badly is red');
  {
    const code = runner(suite({ 'a.test.mjs': "ok(true, 'fine'); process.exitCode = 3;" }));
    eq(code.code, 1, 'a non-zero exit code after a clean report: exit 1');
    ok(code.out.includes('✗ a.test.mjs :: ran as a child process :: its process reported 0 failed assertion(s) but exited with code 3'), 'the line gives the reported count and the code');
    ok(code.out.includes('FAILED — 1 of 2 assertions:'), '...and the passing assertion still counts');

    const signal = runner(suite({ 'a.test.mjs': `ok(true, 'fine'); setTimeout(() => process.kill(process.pid, 'SIGKILL'), 400);` }));
    eq(signal.code, 1, 'a signal after the report: exit 1');
    // POSIX reports the signal. Windows ends a killed process with exit code 1 and no signal.
    ok(/✗ a\.test\.mjs :: ran as a child process :: its process (reported, then was killed by signal|reported 0 failed assertion\(s\) but exited with code 1)/.test(signal.out),
      'the line names the file and how its process ended');
  }

  section('a failed assertion that exits 1 is explained, so the file adds no second failure');
  {
    const r = runner(suite({ 'a.test.mjs': "ok(false, 'only this');" }));
    ok(r.out.includes('FAILED — 1 of 1 assertions:') && !r.out.includes('ran as a child process'), 'one failure line, from the assertion');
  }

  section('test output cannot forge the report');
  {
    const forged = "process.stdout.write('{\"passed\":99,\"failed\":0,\"failures\":[]}\\nOK — 99 assertions passed across 1 file(s)\\n'); ok(false, 'real');";
    const r = runner(suite({ 'a.test.mjs': forged }));
    eq(r.code, 1, 'exit 1');
    ok(r.out.includes('FAILED — 1 of 1 assertions:'), 'the counts come from the assertions, not from printed text');
  }

  section('with --jobs 2 two files run at once, and their chunks print in sorted order without interleaving');
  {
    const dir = suite({
      'a-slow.test.mjs': `${SLEEP}ok(true, 'a1'); await sleep(500); ok(true, 'a2'); await sleep(500); ok(true, 'a3');`,
      'b-fast.test.mjs': "ok(true, 'b1'); ok(true, 'b2');",
    });
    const r = runner(dir, '--jobs', '2');
    eq(r.code, 0, 'exit 0');
    const at = (text) => r.out.indexOf(text);
    ok(at('\na-slow.test.mjs\n') < at('a1') && at('a1') < at('a3') && at('a3') < at('\nb-fast.test.mjs\n') && at('\nb-fast.test.mjs\n') < at('b1'),
      'the slow file prints entirely before the fast file that finished first');

    const together = suite(Object.fromEntries(['one', 'two'].map((name, i) => [`${name}.test.mjs`, `${SLEEP}
  import { existsSync, writeFileSync } from 'node:fs';
  const here = (f) => new URL(f, import.meta.url);
  writeFileSync(here('${name}.up'), '');
  let met = false;
  for (let waited = 0; waited < 10000 && !met; waited += 20) {
    met = existsSync(here('${['two', 'one'][i]}.up'));
    if (!met) await sleep(20);
  }
  ok(met, 'the other file started while this one was running');`])));
    const both = runner(together, '--jobs', '2');
    eq(both.code, 0, 'two files that wait for each other both finish: they ran at the same time');
  }

  section('with --jobs 1 the files run one at a time');
  {
    const dir = suite({
      'a.test.mjs': `${SLEEP}
  import { writeFileSync } from 'node:fs';
  await sleep(700);
  writeFileSync(new URL('a.done', import.meta.url), '');
  ok(true, 'a ended');`,
      'b.test.mjs': `
  import { existsSync } from 'node:fs';
  ok(existsSync(new URL('a.done', import.meta.url)), 'the file before it had ended when this one began');`,
    });
    const r = runner(dir, '--jobs', '1');
    eq(r.code, 0, 'exit 0');
    ok(r.out.includes('✓ the file before it had ended when this one began'), 'the second file saw the first one finished');
  }

  section('a --jobs value that is not a positive integer exits 1 naming the flag and the value, before any file runs');
  {
    const dir = suite({ 'a.test.mjs': "import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('ran', import.meta.url), '');\nok(true, 'ran');" });
    const bad = [['0', '0'], ['-1', '-1'], ['1.5', '1.5'], ['abc', 'abc'], ['2x', '2x'], ['', '']];
    for (const [value, shown] of bad) {
      const r = runner(dir, '--jobs', value);
      eq(r.code, 1, `--jobs ${JSON.stringify(value)} exits 1`);
      ok(r.err.includes(`--jobs must be a positive integer, got ${JSON.stringify(shown)}`), `...naming the flag and the value: ${r.err.split('\n')[0]}`);
    }
    const missing = runner(dir, '--jobs');
    eq(missing.code, 1, '--jobs with no value exits 1');
    ok(missing.err.includes('--jobs must be a positive integer'), `...naming the flag: ${missing.err.split('\n')[0]}`);
    ok(!existsSync(join(dir, 'ran')), 'no test file ran for any of them');
  }

  section('a --jobs value past six digits or with a leading zero is still a positive integer');
  {
    const dir = suite({ 'a.test.mjs': "ok(true, 'ran');" });
    for (const value of ['1000000', '01']) {
      const r = runner(dir, '--jobs', value);
      eq(r.code, 0, `--jobs ${value} is accepted`);
    }
  }

  section('a file whose process cannot start is red and the run still ends');
  {
    const dir = suite({ 'a.test.mjs': "ok(true, 'never runs');", 'b.test.mjs': "ok(true, 'never runs');" });
    const missing = join(dir, 'no-such-node');
    const r = runnerWith({ AIPG_RUN_EXEC_PATH: missing }, dir);
    eq(r.code, 1, 'exit 1');
    ok(/✗ a.test.mjs :: ran as a child process :: its process could not run: /.test(r.out), 'the line names the file and says it could not run');
    ok(r.out.includes('FAILED — 2 of 2 assertions:'), 'each file adds one failure');
  }

  section('--run-file without an IPC channel is refused and runs nothing');
  {
    const dir = suite({ 'a.test.mjs': "ok(true, 'never runs');" });
    const r = runner(dir, '--run-file', 'a.test.mjs');
    eq(r.code, 1, 'exit 1');
    ok(r.err.includes('--run-file is internal'), 'the message says the flag is internal');
    ok(!r.out.includes('fixture'), 'the fixture file did not run');
  }

  section('the filter selects files by substring, and an unknown flag or a second filter is refused');
  {
    const dir = suite({ 'alpha.test.mjs': "ok(true, 'alpha');", 'beta.test.mjs': "ok(true, 'beta');" });
    const one = runner(dir, 'alp');
    ok(one.out.includes('alpha.test.mjs') && !one.out.includes('beta.test.mjs') && one.out.includes('across 1 file(s)'), 'a substring selects only the file whose name holds it');
    const none = runner(dir, 'zzz');
    eq(none.code, 1, 'a filter that matches nothing exits 1');
    ok(none.err.includes('no test file matches "zzz"'), 'saying so');
    const flag = runner(dir, '--nope');
    eq(flag.code, 1, 'an unknown flag exits 1');
    ok(flag.err.includes('unknown flag "--nope"'), 'naming it');
    const two = runner(dir, 'alp', 'bet');
    eq(two.code, 1, 'a second filter exits 1');
  }

  section('a filtered run also runs build-check.test.mjs once, when the folder holds it');
  {
    const BUILD_CHECK_HEAD = '\nbuild-check.test.mjs\n';
    const heads = (out) => out.split(BUILD_CHECK_HEAD).length - 1;
    const dir = suite({ 'alpha.test.mjs': "ok(true, 'alpha');", 'beta.test.mjs': "ok(true, 'beta');", 'build-check.test.mjs': "ok(true, 'built');" });
    const filtered = runner(dir, 'alp');
    eq(filtered.code, 0, 'a filtered run exits 0');
    eq(heads(filtered.out), 1, 'a filter that misses the build check still runs it, once');
    ok(filtered.out.includes('\nalpha.test.mjs\n') && !filtered.out.includes('\nbeta.test.mjs\n') && filtered.out.includes('across 2 file(s)'), 'beside the matched file alone');
    const itself = runner(dir, 'build-check');
    eq(heads(itself.out), 1, 'a filter that selects the build check runs it once');
    ok(itself.out.includes('across 1 file(s)'), '...and nothing else');
    const none = runner(dir, 'zzz');
    eq(none.code, 1, 'a filter that matches nothing exits 1 though the folder holds the build check');
    eq(heads(none.out), 0, '...and runs no file');

    const without = runner(suite({ 'alpha.test.mjs': "ok(true, 'alpha');" }), 'alp');
    eq(without.code, 0, 'a folder with no build check runs the matched file');
    ok(without.out.includes('across 1 file(s)') && heads(without.out) === 0, '...alone');
  }

  section('at its start the runner removes each aipg- mkdtemp folder of its temp folder last modified over a day ago, and keeps every other entry');
  {
    const base = tempDir('aipg-run-sweep-');
    const temp = join(base, 'temp');
    const target = join(base, 'target');
    const at = (name) => join(temp, name);
    const env = (folder) => ({ TEMP: folder, TMP: folder, TMPDIR: folder });
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    // Each name but OTHER and WT_ROOT has the shape mkdtemp gives an aipg- prefix, so no name of those keeps its entry.
    const OLD = 'aipg-sweep-old000';
    const YOUNG = 'aipg-sweep-young0';
    const FILE = 'aipg-sweep-file00';
    const WORKTREE = 'aipg-sweep-tree00';
    const LINK = 'aipg-sweep-link00';
    const HELD = 'aipg-sweep-held00';
    const OTHER = 'other-old000';
    const WT_ROOT = 'aipg-wt';
    // A process whose working folder it is holds a folder on Windows, and a folder with no write permission holds its
    // files on POSIX, apart from root, which ignores that permission.
    const canHold = process.platform === 'win32' || process.getuid?.() !== 0;
    mkdirSync(at(`${OLD}/inner`), { recursive: true });
    writeFileSync(at(`${OLD}/inner/file.txt`), 'x\n');
    mkdirSync(at(YOUNG));
    mkdirSync(at(OTHER));
    writeFileSync(at(FILE), 'x\n');
    mkdirSync(at(WORKTREE));
    writeFileSync(at(`${WORKTREE}/.git`), 'gitdir: elsewhere\n');
    mkdirSync(at(`${WT_ROOT}/proj/aipg-feature`), { recursive: true });
    writeFileSync(at(`${WT_ROOT}/proj/aipg-feature/.git`), 'gitdir: elsewhere\n');
    mkdirSync(target);
    writeFileSync(join(target, 'kept.txt'), 'x\n');
    symlinkSync(target, at(LINK), 'junction');
    if (canHold) {
      mkdirSync(at(HELD));
      writeFileSync(at(`${HELD}/file.txt`), 'x\n');
    }
    for (const path of [at(OLD), at(OTHER), at(FILE), at(WORKTREE), at(WT_ROOT), target, ...(canHold ? [at(HELD)] : [])]) utimesSync(path, old, old);
    lutimesSync(at(LINK), old, old);

    const dir = suite({ 'a.test.mjs': "ok(true, 'ran');" });
    let holder = null;
    let first = null;
    let second = null;
    if (canHold && process.platform === 'win32') holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { cwd: at(HELD), stdio: 'ignore' });
    else if (canHold) chmodSync(at(HELD), 0o555);
    try {
      first = runnerWith(env(temp), dir, 'a.test');
      second = runnerWith(env(temp), dir);
    } finally {
      if (holder) {
        holder.kill();
        await once(holder, 'exit');
      } else if (canHold) {
        chmodSync(at(HELD), 0o755);
      }
    }
    eq(first.code, 0, 'a filtered run exits 0');
    ok(first.out.includes(`temp sweep: removed 1 aipg-* folder(s) under ${temp} last modified over a day ago\n`), `...and prints the count of folders it removed: ${first.out.match(/^temp sweep: .*/m)?.[0]}`);
    ok(!existsSync(at(OLD)), 'an old aipg- folder with files in it is gone');
    ok(existsSync(at(YOUNG)), 'a young aipg- folder stays');
    ok(existsSync(at(OTHER)), 'an old folder with another name stays');
    ok(existsSync(at(`${WORKTREE}/.git`)), 'an old aipg- folder that holds a .git entry, such as a worktree of tools/wt.mjs, stays');
    ok(existsSync(at(`${WT_ROOT}/proj/aipg-feature/.git`)), 'an old aipg- folder whose name mkdtemp does not make, such as the worktree root of tools/wt.mjs, stays');
    ok(statSync(at(FILE), { throwIfNoEntry: false })?.isFile(), 'an old file named aipg- stays');
    ok(lstatSync(at(LINK), { throwIfNoEntry: false })?.isSymbolicLink() && existsSync(join(target, 'kept.txt')), 'an old link named aipg- stays, and so does the folder it points at');
    if (canHold) ok(existsSync(at(HELD)), 'an old aipg- folder the sweep cannot remove in full stays, and the run goes on');
    else ok(true, 'skipped: root removes a folder with no write permission');
    ok(second.code === 0 && !second.out.includes('temp sweep:'), 'a run that removes no folder exits 0 and prints no sweep line');

    const unread = runnerWith(env(join(base, 'gone')), dir);
    ok(unread.code === 0 && !unread.out.includes('temp sweep:'), 'a temp folder that cannot be read leaves the run green with no sweep line');
  }

  section('the sweep keeps an old aipg- mkdtemp folder that holds the runner, such as a kept red-run export whose suite runs');
  {
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const dir = suite({ 'a.test.mjs': "ok(true, 'ran');" });
    for (const [where, sub] of [['in a subfolder of', 'tests'], ['directly in', '']]) {
      const temp = tempDir('aipg-run-own-');
      const own = join(temp, 'aipg-red-run-export-own000');
      const runnerDir = join(own, sub);
      mkdirSync(runnerDir, { recursive: true });
      for (const name of readdirSync(dir)) copyFileSync(join(dir, name), join(runnerDir, name));
      utimesSync(own, old, old);

      const r = runnerWith({ TEMP: temp, TMP: temp, TMPDIR: temp }, runnerDir);
      ok(r.code === 0 && existsSync(join(runnerDir, 'run.mjs')), `a runner ${where} an old aipg- folder exits 0 and keeps that folder: ${r.err}`);
      ok(!r.out.includes('temp sweep:'), '...and prints no sweep line');
    }
  }

  section('--reuse with a filter exits 1 with the usage text, before any file runs');
  {
    const dir = suite({ 'wt-a.test.mjs': "import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('ran', import.meta.url), '');\nok(true, 'a');" });
    for (const args of [['wt', '--reuse'], ['--reuse', 'wt']]) {
      const r = runner(dir, ...args);
      eq(r.code, 1, `${args.join(' ')} exits 1`);
      ok(r.err.includes('--reuse runs the entire suite, so it takes no filter, got "wt"') && r.err.includes('usage: node tests/run.mjs'),
        `...naming the flag and printing the usage: ${r.err.split('\n')[0]}`);
    }
    ok(!existsSync(join(dir, 'ran')), 'no test file ran');
  }

  section('the inputs of the real tests/ folder hold every file the worktree test files load');
  {
    const tests = join(REPO_ROOT, 'tests');
    const loaders = readdirSync(tests).filter((name) => /^wt-.*\.test\.mjs$/.test(name) || name === 'wt-helpers.mjs');
    const named = loaders.flatMap((name) => [...readFileSync(join(tests, name), 'utf8').matchAll(/join\(REPO_ROOT((?:,\s*'[^']*')+)\)/g)]
      .map((call) => [...call[1].matchAll(/'([^']*)'/g)].map((part) => part[1]).join('/')))
      .filter((path) => statSync(join(REPO_ROOT, path), { throwIfNoEntry: false })?.isFile());
    const imported = ['tests/wt-helpers.mjs', 'tests/harness.mjs', 'tools/wt.mjs', 'tools/trash.mjs', 'tools/project-settings.mjs', 'tools/plan-block.mjs'];
    const namedByUrl = ['tools/trash-windows.ps1'];
    const required = [...new Set([...imported, ...namedByUrl, ...named, ...loaders.map((name) => `tests/${name}`), 'tests/run.mjs'])];
    let inputs = [];
    let error = '';
    try {
      inputs = reuseModule.groupInputs(tests, join(tests, 'run.mjs')).map((file) => relative(REPO_ROOT, file).split(sep).join('/'));
    } catch (e) {
      error = e.message;
    }
    eq(error, '', 'tests/reuse.mjs computes the inputs of tests/');
    ok(named.length >= 5, `the scan found the files the group loads by a join(REPO_ROOT, ...) path: ${named.join(', ')}`);
    const lacking = required.filter((path) => !inputs.includes(path));
    ok(lacking.length === 0, `the inputs hold all ${required.length} required files${lacking.length ? `, and lack ${lacking.join(', ')}` : ''}`);
  }

  const hasGit = spawnSync('git', ['--version']).status === 0;
  const LEFT_OUT = /^reuse: left out (\d+) wt-\*\.test\.mjs file\(s\), since a run passed them on the same inputs, key ([0-9a-f]{64})$/m;
  const NO_RECORD = /^reuse: ran the wt-\*\.test\.mjs files, since no run passed them on their inputs, key [0-9a-f]{64}$/m;
  const ranGroup = (out) => out.includes('\nwt-a.test.mjs\n');
  /** `dir` made a git repo of its own, whose git dir holds the record folder. */
  const inGit = (dir) => {
    const r = spawnSync('git', ['init', '-q', dir], { encoding: 'utf8', stdio: 'pipe' });
    if (r.status !== 0) throw new Error(`git init failed in ${dir}: ${r.stderr}`);
    return dir;
  };
  const records = (dir) => {
    const folder = join(dir, '.git', 'aipg-test-reuse');
    return existsSync(folder) ? readdirSync(folder) : [];
  };

  section('a run whose group passes writes a record, the next --reuse run leaves the group out, and a plain run starts it');
  if (!hasGit) ok(true, 'skipped: git is not on the path');
  else {
    const dir = inGit(suite({ 'wt-a.test.mjs': "ok(true, 'a');", 'wt-b.test.mjs': "ok(true, 'b');", 'other.test.mjs': "ok(true, 'other');" }));
    const first = runner(dir);
    eq(first.code, 0, 'the first run exits 0');
    ok(ranGroup(first.out) && !first.out.includes('reuse:'), 'a run without --reuse starts the group and prints no reuse line');
    eq(records(dir).length, 1, 'the passing run wrote one record');

    const reused = runner(dir, '--reuse');
    eq(reused.code, 0, 'the --reuse run exits 0');
    ok(!ranGroup(reused.out) && !reused.out.includes('\nwt-b.test.mjs\n') && reused.out.includes('\nother.test.mjs\n'),
      'the --reuse run left out both group files and ran the other file');
    const line = reused.out.match(LEFT_OUT);
    ok(line?.[1] === '2' && line?.[2] === records(dir)[0], `the line names the count and the key of the record: ${line?.[0]}`);
    ok(Boolean(line) && reused.out.indexOf(line[0]) < reused.out.indexOf('OK —'), '...before the summary');
    ok(reused.out.includes('OK — 1 assertions passed across 1 file(s)'), 'the summary counts only the file that ran');

    const plain = runner(dir);
    ok(ranGroup(plain.out) && plain.out.includes('across 3 file(s)'), 'a run without --reuse starts the group though the record exists');
  }

  section('a group file that fails leaves no record, and removes the record of the same inputs');
  if (!hasGit) ok(true, 'skipped: git is not on the path');
  else {
    const dir = inGit(suite({
      'wt-a.test.mjs': "ok(!process.env.AIPG_REUSE_TEST_GROUP_FAIL, 'a');",
      'other.test.mjs': "ok(!process.env.AIPG_REUSE_TEST_OTHER_FAIL, 'other');",
    }));
    const red = runnerWith({ AIPG_REUSE_TEST_GROUP_FAIL: '1' }, dir);
    eq(red.code, 1, 'a failing group file: exit 1');
    eq(records(dir).length, 0, '...and no record');
    runner(dir);
    eq(records(dir).length, 1, 'a passing run then writes the record');
    runnerWith({ AIPG_REUSE_TEST_GROUP_FAIL: '1' }, dir);
    eq(records(dir).length, 0, 'a failure on the same inputs removes it');

    const reused = runner(dir, '--reuse');
    ok(ranGroup(reused.out) && NO_RECORD.test(reused.out), `so the next --reuse run starts the group and says why: ${reused.out.match(/^reuse: .*/m)?.[0]}`);
    const otherRed = runnerWith({ AIPG_REUSE_TEST_OTHER_FAIL: '1' }, dir, '--reuse');
    ok(!ranGroup(otherRed.out) && LEFT_OUT.test(otherRed.out), 'with the record back, --reuse leaves the group out');
    eq(otherRed.code, 1, '...and exits 1 on the file that ran and failed');
  }

  section('a filtered run writes the record only when it selects every group file, and a failure of a group file it selects removes it');
  if (!hasGit) ok(true, 'skipped: git is not on the path');
  else {
    const dir = inGit(suite({ 'wt-a.test.mjs': "ok(!process.env.AIPG_REUSE_TEST_GROUP_FAIL, 'a');", 'wt-b.test.mjs': "ok(true, 'b');" }));
    eq(runner(dir, 'wt-a').code, 0, 'a filter that selects one of two group files passes');
    eq(records(dir).length, 0, '...and writes no record, since the other group file never ran');
    eq(runner(dir, 'wt-').code, 0, 'a filter that selects every group file passes');
    eq(records(dir).length, 1, '...and writes the record');
    eq(runnerWith({ AIPG_REUSE_TEST_GROUP_FAIL: '1' }, dir, 'wt-a').code, 1, 'a filter that selects one group file, which fails: exit 1');
    eq(records(dir).length, 0, '...and the failure removes the record');
  }

  section('one byte changed in each kind of input makes the next --reuse run start the group');
  if (!hasGit) ok(true, 'skipped: git is not on the path');
  else {
    const dir = inGit(suite({ 'wt-a.test.mjs': "const { deep } = await import('./helper.mjs');\nok(deep === 1, 'a');" }));
    writeFileSync(join(dir, 'helper.mjs'), "import './side.mjs';\nexport { deep } from './deep.mjs';\nexport const script = new URL('./script.ps1', import.meta.url);\nexport const folder = new URL('./sub/', import.meta.url);\nexport const bare = new URL('bare.txt', import.meta.url);\nexport const off = [new URL('https://example.com/x', import.meta.url), new URL('/absent.ps1', import.meta.url), new URL('C:/absent.ps1', import.meta.url)];\nexport const typed = () => import('./typed.jsx');\nexport const typedUrl = new URL('./typed.jsx', import.meta.url);\nexport const child = new URL('./child.mts', import.meta.url);\n");
    // Node runs no .jsx module without a hook, so no call loads typed.jsx. Its new URL() comes last, so the walk reaches
    // it first through the new URL(), and the import must still have its text searched.
    writeFileSync(join(dir, 'typed.jsx'), "export { deep } from './typed-dep.mjs';\n");
    writeFileSync(join(dir, 'typed-dep.mjs'), 'export const deep = 1;\n');
    writeFileSync(join(dir, 'child.mts'), "import './child-dep.mjs';\n");
    writeFileSync(join(dir, 'child-dep.mjs'), 'export {};\n');
    // A folder a new URL() names, a URL with a scheme or a drive, and an absolute path are no input, so none of them
    // may make every --reuse run start the group.
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'bare.txt'), 'bare\n');
    writeFileSync(join(dir, 'deep.mjs'), 'export const deep = 1;\n');
    writeFileSync(join(dir, 'side.mjs'), 'export {};\n');
    // A search of this text would find an import of a file that does not exist, and so start the group on every run.
    writeFileSync(join(dir, 'script.ps1'), "# import './absent.mjs'\n");
    mkdirSync(join(dir, 'fixtures', 'nested'), { recursive: true });
    writeFileSync(join(dir, 'fixtures', 'nested', 'data.txt'), 'data\n');
    writeFileSync(join(dir, 'fixtures', 'stub.mjs'), "import '../stub-dep.mjs';\n");
    writeFileSync(join(dir, 'stub-dep.mjs'), 'export {};\n');
    writeFileSync(join(dir, 'fixtures', 'pre.js'), "import '../pre-dep.mjs';\n");
    writeFileSync(join(dir, 'pre-dep.mjs'), 'export {};\n');
    writeFileSync(join(dir, 'fixtures', 'pre.mts'), "import '../mts-pre-dep.mjs';\n");
    writeFileSync(join(dir, 'mts-pre-dep.mjs'), 'export {};\n');
    runner(dir);
    const kinds = [['a group test file', 'wt-a.test.mjs'], ['a file two imports away', 'deep.mjs'], ['a file a bare import statement loads', 'side.mjs'], ['a file under fixtures/', 'fixtures/nested/data.txt'], ['a file only a fixture module imports', 'stub-dep.mjs'], ['a file only a .js fixture module imports', 'pre-dep.mjs'], ['a file only a new URL(..., import.meta.url) names', 'script.ps1'], ['a file a new URL() names with no ./ prefix', 'bare.txt'], ['a file only an imported .jsx module imports', 'typed-dep.mjs'], ['a file only a .mts module a new URL() names imports', 'child-dep.mjs'], ['a file only a .mts fixture module imports', 'mts-pre-dep.mjs'], ['the runner', 'run.mjs']];
    for (const [kind, file] of kinds) {
      ok(!ranGroup(runner(dir, '--reuse').out), `before ${kind} changes, --reuse leaves the group out`);
      appendFileSync(join(dir, file), '\n');
      ok(ranGroup(runner(dir, '--reuse').out), `one byte added to ${kind}, ${file}, makes --reuse start the group`);
    }
  }

  section('a run whose inputs change or vanish while it runs, or whose record cannot be written, writes none and says why, and a failure removes the record it started on');
  if (!hasGit) ok(true, 'skipped: git is not on the path');
  else {
    const changing = inGit(suite({ 'wt-a.test.mjs': "import { appendFileSync } from 'node:fs';\nappendFileSync(new URL('fixtures/data.txt', import.meta.url), '\\n');\nok(true, 'a');" }));
    mkdirSync(join(changing, 'fixtures'));
    writeFileSync(join(changing, 'fixtures', 'data.txt'), 'data\n');
    const changed = runner(changing, '--reuse');
    ok(changed.code === 0 && changed.out.includes('\nreuse: wrote no record, since the inputs changed during the run\n'), `an input changed by the run: ${changed.out.match(/^reuse: wrote.*/m)?.[0]}`);
    eq(records(changing).length, 0, '...leaves no record');

    const failing = inGit(suite({ 'wt-a.test.mjs': "import { appendFileSync } from 'node:fs';\nif (process.env.AIPG_REUSE_TEST_GROUP_FAIL) appendFileSync(new URL('fixtures/data.txt', import.meta.url), '\\n');\nok(!process.env.AIPG_REUSE_TEST_GROUP_FAIL, 'a');" }));
    mkdirSync(join(failing, 'fixtures'));
    writeFileSync(join(failing, 'fixtures', 'data.txt'), 'data\n');
    runner(failing);
    eq(records(failing).length, 1, 'a passing run writes the record of the first inputs');
    runnerWith({ AIPG_REUSE_TEST_GROUP_FAIL: '1' }, failing);
    eq(records(failing).length, 0, 'a failure that changes an input during the run still removes the record of the inputs it started on');

    const vanishing = inGit(suite({ 'wt-a.test.mjs': "import { rmSync } from 'node:fs';\nif (process.env.AIPG_REUSE_TEST_NEVER) await import('./helper.mjs');\nrmSync(new URL('helper.mjs', import.meta.url));\nok(true, 'a');" }));
    writeFileSync(join(vanishing, 'helper.mjs'), 'export {};\n');
    const vanished = runner(vanishing, '--reuse');
    ok(vanished.code === 0 && vanished.out.includes('reuse: wrote no record, since the runner could not compute the key or read the record after the run: wt-a.test.mjs imports ./helper.mjs, which resolves to no file'),
      `an input removed by the run: ${vanished.out.match(/^reuse: wrote.*/m)?.[0]}`);
    eq(records(vanishing).length, 0, '...leaves no record');

    const blocked = inGit(suite({ 'wt-a.test.mjs': "ok(true, 'a');" }));
    writeFileSync(join(blocked, '.git', 'aipg-test-reuse'), 'a file where the record folder goes\n');
    const unwritten = runner(blocked, '--reuse');
    ok(unwritten.code === 0 && /^reuse: could not write the record .*aipg-test-reuse[\\/][0-9a-f]{64}: /m.test(unwritten.out),
      `a record that cannot be written leaves the run green and is named: ${unwritten.out.match(/^reuse: could.*/m)?.[0]}`);

    const stuck = inGit(suite({ 'wt-a.test.mjs': "ok(!process.env.AIPG_REUSE_TEST_GROUP_FAIL, 'a');" }));
    runner(stuck);
    const recordPath = join(stuck, '.git', 'aipg-test-reuse', records(stuck)[0] ?? 'none');
    rmSync(recordPath, { force: true });
    mkdirSync(join(recordPath, 'inner'), { recursive: true });
    const unremoved = runnerWith({ AIPG_REUSE_TEST_GROUP_FAIL: '1' }, stuck, '--reuse');
    ok(ranGroup(unremoved.out), 'a folder at the record path is no record, so --reuse starts the group');
    ok(unremoved.code === 1 && /^reuse: could not remove the record .*[0-9a-f]{64}: /m.test(unremoved.out),
      `a record that cannot be removed after a failure is named, and the run stays red: ${unremoved.out.match(/^reuse: could.*/m)?.[0]}`);
  }

  section('a copy outside a git repo, a group file whose import or new URL() path names nothing on disk, or a record check that throws runs the group under --reuse');
  if (!hasGit) ok(true, 'skipped: git is not on the path');
  else {
    const outside = suite({ 'wt-a.test.mjs': "ok(true, 'a');" });
    const env = { GIT_CEILING_DIRECTORIES: dirname(outside) };
    const probe = spawnSync('git', ['rev-parse', '--git-dir'], { cwd: outside, env: { ...process.env, ...env }, stdio: 'pipe' });
    ok(probe.status !== 0, 'the copy is outside every git repo');
    eq(runnerWith(env, outside).code, 0, 'a plain run passes there');
    const r = runnerWith(env, outside, '--reuse');
    ok(r.code === 0 && ranGroup(r.out), 'the --reuse run after it starts the group and exits 0');
    ok(/^reuse: ran the wt-\*\.test\.mjs files, since the runner could not compute their key or read their record: git rev-parse --git-common-dir exited with code \d+/m.test(r.out),
      `...and names the failed git call: ${r.out.match(/^reuse: .*/m)?.[0]}`);

    const missing = inGit(suite({ 'wt-a.test.mjs': "if (process.env.AIPG_REUSE_TEST_NEVER) await import('./gone.mjs');\nok(true, 'a');" }));
    runner(missing);
    const gone = runner(missing, '--reuse');
    ok(gone.code === 0 && ranGroup(gone.out) && gone.out.includes('wt-a.test.mjs imports ./gone.mjs, which resolves to no file'),
      `an import that resolves to no file starts the group and is named: ${gone.out.match(/^reuse: .*/m)?.[0]}`);

    const missingUrl = inGit(suite({ 'wt-a.test.mjs': "const script = new URL('./gone.ps1', import.meta.url);\nok(true, 'a');" }));
    runner(missingUrl);
    const goneUrl = runner(missingUrl, '--reuse');
    ok(goneUrl.code === 0 && ranGroup(goneUrl.out) && goneUrl.out.includes('wt-a.test.mjs names ./gone.ps1 in a new URL(), which resolves to no file'),
      `a new URL() path that resolves to no file starts the group and is named: ${goneUrl.out.match(/^reuse: .*/m)?.[0]}`);

    // No setup that works on every platform makes the stat of the record fail, so the copy's record check throws instead.
    const unreadable = inGit(suite({ 'wt-a.test.mjs': "ok(true, 'a');" }));
    const reuseCopy = join(unreadable, 'reuse.mjs');
    const stub = "export const hasRecord = () => { throw new Error('stat of the record failed'); };";
    const stubbed = existsSync(reuseCopy) ? readFileSync(reuseCopy, 'utf8').replace(/^export const hasRecord = .*$/m, () => stub) : '';
    ok(stubbed.includes(stub), 'the copy of tests/reuse.mjs holds a record check that throws');
    if (stubbed) writeFileSync(reuseCopy, stubbed);
    eq(runner(unreadable).code, 0, 'a plain run passes though the record check throws');
    const failedCheck = runner(unreadable, '--reuse');
    ok(failedCheck.code === 0 && ranGroup(failedCheck.out), 'the --reuse run starts the group and exits 0');
    ok(failedCheck.out.includes('\nreuse: ran the wt-*.test.mjs files, since the runner could not compute their key or read their record: stat of the record failed\n'),
      `...and names the failed record check: ${failedCheck.out.match(/^reuse: .*/m)?.[0]}`);
  }
}
