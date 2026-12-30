// Test runner. `node tests/run.mjs [filter | --reuse] [--jobs <n>]` — exit 0 green, 1 red.
// DWFB=none skips the dwfb checks.
// A filtered run includes build-check.test.mjs, since engine tests run the built script, never its source.
// --reuse leaves out the wt-*.test.mjs files when a run passed them on the same inputs (tests/reuse.mjs).
// This IS the project's build+test gate: point args.gates.build/test at it when running a workflow
// against this repo.
//
// A child reports its tally over the IPC channel, which test output cannot forge. tests/README.md
// describes the rest of how the runner runs files.
//
// Add a case: edit the matching tests/<engine>.test.mjs (or add a new one — it is picked up
// automatically). See tests/README.md.

import { fork } from 'node:child_process';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { removeTree, results, setFile } from './harness.mjs';
import { GROUP_NAME, currentRecord, hasRecord, isGroupFile, removeRecord, writeRecord } from './reuse.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const CHILD_FLAG = '--run-file';   // internal: the parent forks this file with it, one per test file
const USAGE = 'usage: node tests/run.mjs [filter | --reuse] [--jobs <n>]';
const BUILD_CHECK = 'build-check.test.mjs';
const SWEEP_PREFIX = 'aipg-';
// mkdtemp adds six letters or digits to each aipg- prefix of tests/ and tools/, which ends in `-`. A name matches only
// when its part after `aipg-` ends in `-` and six letters or digits, so the tools/wt.mjs worktree root `aipg-wt` does not.
const SWEEP_NAME = new RegExp(`^${SWEEP_PREFIX}.*-[A-Za-z0-9]{6}$`);
// No run of the suite or of a red run lasts a day, so a folder older than that belongs to no run in flight.
const SWEEP_AGE_MS = 24 * 60 * 60 * 1000;
// Windows and macOS volumes compare names without regard to case by default, as foldsCase of tools/trash.mjs says.
const FOLDS_CASE = process.platform === 'win32' || process.platform === 'darwin';

function fail(message) {
  console.error(`${message}\n${USAGE}`);
  process.exit(1);
}

/** Reads the filter, --jobs and --reuse off argv. A bad argument exits 1 before any file runs. */
function parseArgs(argv) {
  let filter = '';
  let jobs = null;
  let childFile = '';
  let reuse = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--reuse') {
      reuse = true;
    } else if (arg === '--jobs') {
      const value = argv[++i] ?? '';
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) fail(`--jobs must be a positive integer, got ${JSON.stringify(value)}`);
      jobs = Number(value);
    } else if (arg === CHILD_FLAG) {
      childFile = argv[++i] ?? '';
    } else if (arg.startsWith('--')) {
      fail(`unknown flag ${JSON.stringify(arg)}`);
    } else if (!arg.trim()) {
      // An unset shell variable in quotes gives this argument, and '' would read as no filter and run every file.
      fail(`the filter is empty, got ${JSON.stringify(arg)}`);
    } else if (filter) {
      fail(`one filter at most, got ${JSON.stringify(filter)} and ${JSON.stringify(arg)}`);
    } else {
      filter = arg;
    }
  }
  if (reuse && filter) fail(`--reuse runs the entire suite, so it takes no filter, got ${JSON.stringify(filter)}`);
  return { filter, jobs, childFile, reuse };
}

/** Child mode: run one test file in this process, then send its tally to the parent. */
async function runOneFile(file) {
  if (!process.send) fail(`${CHILD_FLAG} is internal: only this runner sets it, over an IPC channel`);
  setFile(file);
  try {
    await import(pathToFileURL(join(HERE, file)).href);
  } catch (e) {
    results.failed++;
    process.exitCode = 1;
    results.failures.push(`${file} :: threw before/while running :: ${e.message}`);
    console.log(`    ✗ FAIL the test file itself threw: ${e.message}`);
  }
  process.send({ passed: results.passed, failed: results.failed, failures: results.failures });
}

const isReport = (m) => Boolean(m) && Number.isSafeInteger(m.passed) && Number.isSafeInteger(m.failed)
  && Array.isArray(m.failures) && m.failures.every((line) => typeof line === 'string');

/** One file's output and tally. Each unexplained way to end adds a failure line that names the file and the cause. */
function tally(file, output, report, spawnError, code, signal) {
  const ended = signal ? `was killed by signal ${signal}` : `exited with code ${code}`;
  const problems = [];
  if (spawnError) problems.push(`its process could not run: ${spawnError.message}`);
  else if (!report) problems.push(`its process ${ended} without reporting its assertions (a crash, a process.exit inside a test, or a kill)`);
  else if (signal) problems.push(`its process reported, then ${ended}`);
  else if (code !== 0 && !(report.failed > 0 && code === 1)) problems.push(`its process reported ${report.failed} failed assertion(s) but ${ended}`);

  const lines = problems.map((p) => `${file} :: ran as a child process :: ${p}`);
  const suffix = problems.map((p) => `    ✗ FAIL ${p}\n`).join('');
  return {
    text: `\n${file}\n${output}${output && !output.endsWith('\n') ? '\n' : ''}${suffix}`,
    passed: report?.passed ?? 0,
    failed: (report?.failed ?? 0) + lines.length,
    failures: [...(report?.failures ?? []), ...lines],
  };
}

/** Runs one test file in a child. Every way the child can end becomes part of the returned tally. */
function runInChild(file) {
  return new Promise((resolve) => {
    // AIPG_RUN_EXEC_PATH is a seam for tests/run.test.mjs: a missing executable reaches the spawn-error path.
    const child = fork(SELF, [CHILD_FLAG, file], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], execPath: process.env.AIPG_RUN_EXEC_PATH });
    const chunks = [];
    let report = null;
    let spawnError = null;
    let closed = false;
    let disconnected = false;

    const settle = () => {
      if (!closed || !disconnected) return;
      resolve(tally(file, Buffer.concat(chunks).toString('utf8'), report, spawnError, child.exitCode, child.signalCode));
    };
    // Each stream keeps its own order. Lines across the two streams may interleave out of order.
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    child.on('message', (m) => { if (report === null && isReport(m)) report = m; });
    // A process that never started has no exit or IPC close to wait for.
    child.on('error', (e) => {
      spawnError = e;
      if (child.pid === undefined) resolve(tally(file, Buffer.concat(chunks).toString('utf8'), null, e, null, null));
    });
    child.on('disconnect', () => { disconnected = true; settle(); });
    // The IPC channel can outlive the process by a tick, and a message may still be queued on it.
    child.on('close', () => { closed = true; disconnected = disconnected || !child.connected; settle(); });
  });
}

/** Runs every file, `jobs` at a time, and prints each file's chunk once it and every file before it have finished. */
async function runAll(files, jobs) {
  const outcomes = new Array(files.length);
  let started = 0;
  let printed = 0;
  const worker = async () => {
    while (started < files.length) {
      const i = started++;
      outcomes[i] = await runInChild(files[i]);
      for (; printed < files.length && outcomes[printed]; printed++) process.stdout.write(outcomes[printed].text);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  return outcomes;
}

/** The real path of `path`, or `path` when it cannot be resolved, lower-cased where the volume folds case. */
function comparablePath(path) {
  let real = path;
  try {
    real = realpathSync.native(path);
  } catch {}
  return FOLDS_CASE ? real.toLowerCase() : real;
}

/**
 * Removes each folder directly under `root`, no link, whose name matches `SWEEP_NAME`, that was last modified over a
 * day before `now`, that holds no `.git` entry and that does not hold the comparable path `runnerFolder`, since a
 * killed test process runs no exit handler and leaves its temp folders. Returns the count removed. A folder it cannot
 * remove in full keeps what it could not remove, and the run goes on.
 */
function sweepTempFolders(root, now, runnerFolder) {
  let names = [];
  let removed = 0;
  try {
    names = readdirSync(root).filter((name) => SWEEP_NAME.test(name));
  } catch {
    return 0;
  }
  for (const name of names) {
    const path = join(root, name);
    try {
      const stat = lstatSync(path);
      if (!stat.isDirectory() || now - stat.mtimeMs <= SWEEP_AGE_MS) continue;
      // tools/wt.mjs names a worktree `aipg-<name>` under any --dir, and its mtime stays old while it holds work.
      if (lstatSync(join(path, '.git'), { throwIfNoEntry: false })) continue;
      // A person reruns the suite of a kept red-run export from inside it, and may have edited files there.
      const folder = comparablePath(path);
      if (runnerFolder === folder || runnerFolder.startsWith(folder + sep)) continue;
      removeTree(path);
      removed++;
    } catch {}
  }
  return removed;
}

/** The record of the group's current inputs and whether it exists, or the error that stopped the runner reading it. */
function readRecord() {
  try {
    const record = currentRecord(HERE, SELF);
    return { record, found: hasRecord(record), error: null };
  } catch (error) {
    return { record: null, found: false, error };
  }
}

/**
 * Writes the record `before` once every group file ran and passed on inputs that the run left as they were, and
 * removes it once a group file that ran failed. `ranAll` says whether every group file ran. Returns the lines that say
 * why --reuse ran the group and what became of the record.
 */
function settleRecord(before, groupOutcomes, ranAll) {
  if (before.error) return [`reuse: ran the ${GROUP_NAME} files, since the runner could not compute their key or read their record: ${before.error.message}`];
  const lines = [`reuse: ran the ${GROUP_NAME} files, since no run passed them on their inputs, key ${before.record.key}`];
  const passed = groupOutcomes.every((o) => o.failed === 0);
  if (passed && !ranAll) return lines;
  // A failure withdraws the record of the inputs it started on, whatever became of those inputs during the run.
  if (passed) {
    const after = readRecord();
    if (after.error) return [...lines, `reuse: wrote no record, since the runner could not compute the key or read the record after the run: ${after.error.message}`];
    if (after.record.key !== before.record.key) return [...lines, 'reuse: wrote no record, since the inputs changed during the run'];
  }

  try {
    if (passed) writeRecord(before.record);
    else removeRecord(before.record);
  } catch (e) {
    lines.push(`reuse: could not ${passed ? 'write' : 'remove'} the record ${before.record.path}: ${e.message}`);
  }
  return lines;
}

const { filter, jobs: requestedJobs, childFile, reuse } = parseArgs(process.argv.slice(2));

if (childFile) {
  await runOneFile(childFile);
} else {
  const tempRoot = tmpdir();
  const swept = sweepTempFolders(tempRoot, Date.now(), comparablePath(HERE));
  if (swept > 0) console.log(`temp sweep: removed ${swept} ${SWEEP_PREFIX}* folder(s) under ${tempRoot} last modified over a day ago`);
  const testFiles = readdirSync(HERE).filter((f) => f.endsWith('.test.mjs'));
  const matched = testFiles.filter((f) => !filter || f.includes(filter));

  if (!matched.length) {
    console.error(filter ? `no test file matches "${filter}"` : 'no *.test.mjs files found in tests/');
    process.exit(1);
  }

  const addBuildCheck = Boolean(filter) && testFiles.includes(BUILD_CHECK) && !matched.includes(BUILD_CHECK);
  const files = (addBuildCheck ? [...matched, BUILD_CHECK] : matched).sort();
  const groupSize = testFiles.filter(isGroupFile).length;
  const selectedGroupSize = files.filter(isGroupFile).length;
  // Only a run of every group file can vouch for the group, but a failure of any group file withdraws its record.
  const ranAllGroup = selectedGroupSize === groupSize;
  const before = selectedGroupSize > 0 ? readRecord() : null;
  const leaveOut = reuse && Boolean(before?.found);
  const ran = leaveOut ? files.filter((f) => !isGroupFile(f)) : files;

  const outcomes = await runAll(ran, Math.min(requestedJobs ?? availableParallelism(), ran.length));
  let reuseLines = [];
  if (leaveOut) reuseLines = [`reuse: left out ${groupSize} ${GROUP_NAME} file(s), since a run passed them on the same inputs, key ${before.record.key}`];
  else if (before) reuseLines = settleRecord(before, outcomes.filter((o, i) => isGroupFile(ran[i])), ranAllGroup);
  if (reuse && reuseLines.length) console.log(`\n${reuseLines.join('\n')}`);
  const passed = outcomes.reduce((n, o) => n + o.passed, 0);
  const failed = outcomes.reduce((n, o) => n + o.failed, 0);
  const total = passed + failed;
  console.log(`\n${'-'.repeat(60)}`);
  if (failed) {
    console.log(`FAILED — ${failed} of ${total} assertions:\n`);
    for (const line of outcomes.flatMap((o) => o.failures)) console.log(`  ✗ ${line}`);
    process.exit(1);
  }
  console.log(`OK — ${total} assertions passed across ${ran.length} file(s)`);
}
