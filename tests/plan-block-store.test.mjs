// tools/plan-block.mjs under a state root in store mode: a store plan printed from the store, the newest revision or the
// one --rev names, every other path under the root printed from its file, and the faults of the root's marker and store.
// Each root lies under os.tmpdir().
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path, { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { REPO, T, block, fixBlock, head, planText, removeTempFolders, storeRoot, tempFolder, writeAt } from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const grammar = await load('tools/plan-block.mjs');
const plan = await load('tools/store-plan.mjs');
const mode = await load('tools/store-mode.mjs');

const CLI = join(REPO_ROOT, 'tools/plan-block.mjs');
const LAUNCHER = join(REPO_ROOT, 'bin/aipg-plan-block').replace(/\\/g, '/');
const FOLDS = foldsCase(process.platform);
const SH = process.platform === 'win32' ? 'sh.exe' : 'sh';
const FIRST = planText(['a1', 'a2']);
const SECOND = `${FIRST}${block('a3')}`;

eq(typeof grammar.main, 'function', 'tools/plan-block.mjs exports main');

/** What main prints for `argv`, or `error: <message>` when it fails. */
async function printed(...argv) {
  try {
    return await grammar.main(argv);
  } catch (err) {
    return `error: ${err.message}`;
  }
}

/** The three forms of a read of `file`, with `--rev <rev>` when `rev` is set. */
async function forms(file, rev = null) {
  const revArgs = rev === null ? [] : ['--rev', String(rev)];
  return { block: await printed(file, ...revArgs, 'a1'), list: await printed(file, ...revArgs, '--list'), all: await printed(file, ...revArgs, '--all') };
}

/** The exit code, stdout and stderr of the CLI for `argv`. */
function cli(...argv) {
  const r = spawnSync(process.execPath, [CLI, ...argv], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** The sh on the path, else bin/sh.exe of the Git for Windows install, else null, as tests/launchers.test.mjs finds it. */
function findShell() {
  const onPath = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, SH)).find((p) => existsSync(p));
  let execPath = '';
  if (onPath) return onPath;
  try {
    execPath = execFileSync('git', ['--exec-path'], { encoding: 'utf8', stdio: 'pipe' }).trim();
  } catch { return null; }
  for (let dir = execPath; dirname(dir) !== dir; dir = dirname(dir)) {
    if (existsSync(join(dir, 'bin', 'sh.exe'))) return join(dir, 'bin', 'sh.exe');
  }
  return null;
}

/** A root in store mode with the store plan plans/alpha.md of two revisions and a backlog file, as { root, file, backlog }. */
function twoRevisions() {
  const s = storeRoot();
  const file = writeAt(s.root, 'plans/alpha.md', FIRST);
  const backlog = writeAt(s.root, 'backlog/app/backlog.md', `${head()}${fixBlock('b1')}`);
  plan.firstLoad(s.root, file, REPO, { now: T });
  writeAt(s.root, 'plans/alpha.md', SECOND);
  plan.load(s.root, file, 'refined', { now: T + 1000 });
  return { ...s, file, backlog };
}

if (!grammar.loadError && !plan.loadError) {

section('a store plan prints its newest revision with no --rev and its first with --rev 1, and --list holds rev after sweep');
{
  const { file } = twoRevisions();
  const newest = await forms(file);
  const first = await forms(file, 1);
  eq(newest.block, block('a1'), 'one block of the newest revision');
  eq(newest.all, SECOND, '--all gives the newest revision\'s render');
  eq(first.all, FIRST, '--rev 1 --all gives the first revision\'s render');
  eq(first.block, block('a1'), '--rev 1 gives a block of the first revision');
  eq(await printed(file, 'a3'), block('a3'), 'a block only the newest revision holds prints with no --rev');
  const listLines = newest.list.split('\n');
  ok(listLines[1]?.includes('"sweep": "none"') && listLines[2] === '  "rev": 2,' && listLines[3] === '  "blocks": [',
    `--list holds "rev": 2 on a line of its own after sweep (${listLines.slice(1, 4).join(' / ')})`);
  const parsed = (text) => { try { return JSON.parse(text); } catch { return {}; } };
  eq(`${parsed(newest.list).rev}|${parsed(newest.list).blocks?.map((b) => b.id).join()}`, '2|a1,a2,a3', '...and parses with the newest revision\'s blocks');
  eq(`${parsed(first.list).rev}|${parsed(first.list).blocks?.map((b) => b.id).join()}`, '1|a1,a2', '--rev 1 --list gives rev 1 and the first revision\'s blocks');
}

section('a status change through setStatus shows in all three forms, for the newest revision and for --rev 1');
{
  const { root, file } = twoRevisions();
  plan.setStatus(root, file, 'a1', 'done', { now: T + 2000 });
  for (const rev of [null, 1]) {
    const read = await forms(file, rev);
    const label = rev === null ? 'the newest revision' : '--rev 1';
    eq(read.block, block('a1', 'done'), `${label}: the block holds the store status`);
    eq(JSON.parse(read.list.startsWith('{') ? read.list : '{}').blocks?.[0]?.status, 'done', `${label}: --list holds the store status`);
    ok(read.all.includes(block('a1', 'done')), `${label}: --all holds the store status`);
  }
}

section('a deleted working file and an edited one that no load read leave all three forms as they were');
{
  const { root, file } = twoRevisions();
  const before = [await forms(file), await forms(file, 1)];
  writeAt(root, 'plans/alpha.md', `${head()}${block('z9')}`);
  eq(JSON.stringify([await forms(file), await forms(file, 1)]), JSON.stringify(before), 'an edited working file that no load read changes no form');
  rmSync(file);
  eq(JSON.stringify([await forms(file), await forms(file, 1)]), JSON.stringify(before), 'a deleted working file changes no form');
}

section('a revision the plan lacks and a block the revision lacks fail with what the plan holds');
{
  const { file } = twoRevisions();
  const missing = await printed(file, '--rev', '9', 'a1');
  ok(missing.startsWith('error: the store holds no revision 9 of the plan') && missing.includes('newest revision is 2'),
    `--rev 9 fails with the no-revision message (${missing})`);
  const lacked = await printed(file, '--rev', '1', 'a3');
  ok(lacked.includes('no plan "a3" in revision 1 of') && lacked.includes(file) && lacked.endsWith('it has: a1, a2'),
    `an id revision 1 lacks fails naming the path, the revision and its ids (${lacked})`);
}

section('a path the store holds as no store plan under the same root is read from its file, and refuses --rev');
{
  const { root, backlog } = twoRevisions();
  const fixFile = writeAt(root, 'plans/fix.md', `${head()}${fixBlock('f1')}`);
  const loose = writeAt(root, 'plans/loose.md', planText(['l1']));
  for (const [label, file, id] of [['a plan file with a fix block', fixFile, 'f1'], ['a backlog file', backlog, 'b1'], ['a plan file the store holds no row for', loose, 'l1']]) {
    const text = readFileSync(file, 'utf8');
    eq(await printed(file, '--all'), text, `${label}: --all prints the file`);
    ok(text.includes(await printed(file, id)), `${label}: a block read prints the file's block`);
    ok(!(await printed(file, '--list')).includes('"rev"'), `${label}: --list holds no rev`);
    ok((await printed(file, '--rev', '1', '--all')).startsWith('error: --rev names a revision of a plan in the store'), `${label}: --rev is refused`);
  }
}

section('a fault of the marker or the store exits 1 with its message, for a store plan and for a backlog file');
{
  const faults = [
    ['a marker of another schema', (root) => writeFileSync(join(root, mode.MODE_FILE), `${'a'.repeat(64)}\n`), 'holds the marker of schema'],
    ['a deleted store file', (root) => rmSync(join(root, 'aipg-store.db')), 'No state store exists at'],
    ['a store file of other bytes', (root) => writeFileSync(join(root, 'aipg-store.db'), 'not a store, '.repeat(100)), 'is not a state store'],
  ];
  for (const [label, damage, message] of faults) {
    const { root, file, backlog } = twoRevisions();
    damage(root);
    for (const [what, target] of [['a store plan', file], ['a backlog file', backlog]]) {
      for (const selector of ['a1', '--all']) {
        const r = cli(target, selector);
        ok(r.code === 1 && r.stderr.startsWith('plan-block: ') && r.stderr.includes(message), `${label}, ${what}, ${selector}: exit 1 with the fault's message (${r.code}: ${r.stderr.trim()})`);
        ok(r.stdout === '' && !r.stderr.includes('Body of'), `${label}, ${what}, ${selector}: no line of the plan file`);
      }
    }
  }
}

section('run with no store modules refuses a path under a store root and names main');
{
  const { file } = twoRevisions();
  const refusal = (() => { try { grammar.run([file, 'a1']); return ''; } catch (err) { return err.message; } })();
  ok(refusal.includes('run got no store modules') && refusal.includes('main(argv)'), `the message names main (${refusal})`);
}

section('another spelling of a store plan\'s path reads the same plan');
{
  const { root, file } = twoRevisions();
  const expected = await printed(file, '--all');
  eq(await printed(file.split('/').join(path.sep), '--all'), expected, 'a path with the platform separator');
  if (FOLDS) eq(await printed(file.toUpperCase(), '--all'), expected, `a path typed in upper case on ${process.platform}`);
  const link = join(tempFolder(), 'link');
  let linked = false;
  try {
    symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir');
    linked = true;
  } catch { linked = false; }
  if (linked) eq(await printed(join(link, 'plans', 'alpha.md'), '--all'), expected, 'a path through a link to the root');
  else ok(true, 'skipped: this machine cannot create a link');
}

section('the command line prints a store plan and exits 0, also through bin/aipg-plan-block');
{
  const { file } = twoRevisions();
  const direct = cli(file, '--rev', '1', '--all');
  eq(`${direct.code}|${direct.stdout}|${direct.stderr}`, `0|${FIRST}|`, 'the CLI prints revision 1 and exits 0');
  const shell = findShell();
  if (shell) {
    const env = { ...process.env, PATH: [dirname(process.execPath), process.env.PATH ?? ''].join(delimiter) };
    const r = spawnSync(shell, [LAUNCHER, file, '--rev', '1', '--all'], { encoding: 'utf8', env });
    eq(`${r.status}|${r.stdout}|${r.stderr}`, `0|${FIRST}|`, '...and so does bin/aipg-plan-block');
  } else {
    ok(true, 'skipped: no sh on the path and no Git for Windows bin/sh.exe');
  }
}

}

removeTempFolders();
