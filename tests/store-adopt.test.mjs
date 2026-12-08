// tools/store-admin.mjs adopt: the switch of a root whose store the import filled to store mode, its lines and counts,
// the canonical form of each plan path, also through a link to the root, the fold after it, its refusals, a second
// adopt after a stop before the marker or a failed marker write, and the plan tools on the adopted root. Every root,
// store and host config folder lies under os.tmpdir().
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import {
  REPO, T, block, fixBlock, head, planText, raw, record, removeTempFolders, rows, statusEdit, tempFolder, writeAt, writeRun,
} from './store-fixtures.mjs';

// Imported at run time, so a tree without a tool fails one assertion per tool and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const admin = await load('tools/store-admin.mjs');
const importer = await load('tools/store-import.mjs');
const fold = await load('tools/store-fold.mjs');
const mode = await load('tools/store-mode.mjs');

for (const [rel, module] of [['store-admin', admin], ['store-import', importer], ['store-fold', fold], ['store-mode', mode]]) {
  eq(module.loadError?.message ?? null, null, `tools/${rel}.mjs loads`);
}

const NOW = T + 900_000;
// The synced: time of the plan the fold case reads, between the ends of its two runs.
const SYNCED = T + 100_000;
const KEY_LINE = 'mode: the store holds the store_meta key plans_on_store and the root holds no marker, so run store-admin.mjs adopt, which writes the marker';
const slashed = (text) => text.replace(/\\/g, '/');

const thrown = (fn) => {
  try { fn(); return null; } catch (err) { return err; }
};
/** What adoptStore returns, or the error it throws. */
const adopt = (s) => {
  try { return admin.adoptStore(s.root, { configDir: s.config, now: NOW }); } catch (err) { return err; }
};
const checkText = (root) => {
  try { return admin.checkStore(root).join(' | '); } catch (err) { return err.message; }
};
const planOf = (root, rel) => rows(root, 'SELECT * FROM plan WHERE working_path = ?', `${root}/${rel}`)[0] ?? {};
const statusesOf = (root, rel) => rows(root, 'SELECT b.key, b.status FROM block b JOIN plan p USING (plan_id) WHERE p.working_path = ? ORDER BY b.key', `${root}/${rel}`)
  .map((row) => `${row.key}:${row.status}`).join(',');
const keyRows = (root) => rows(root, "SELECT value FROM store_meta WHERE key = 'plans_on_store'").map((row) => row.value).join();
const countOf = (root, table) => rows(root, `SELECT count(*) AS n FROM ${table}`)[0].n;
const planTable = (root) => JSON.stringify(rows(root, 'SELECT * FROM plan ORDER BY plan_id'));

/** A root on its real path with a new store, the project REPO in projects.json, a map that gives each plan and backlog file to REPO, and an empty host config folder. */
function newRoot() {
  const root = slashed(realpathSync.native(tempFolder()));
  const config = join(tempFolder(), 'config');
  admin.initStore(root);
  writeFileSync(join(root, 'projects.json'), JSON.stringify({ [REPO]: {} }));
  writeFileSync(join(root, 'import-map.json'), JSON.stringify({ plans: { 'plans/*': REPO, 'backlog/*': REPO } }));
  mkdirSync(config);
  return { root, config };
}

/** newRoot after an import of `files`, a map from a path below the root to its text, through the root's spelling `spell` gives. */
function importedRoot(files, spell = (root) => root) {
  const s = newRoot();
  for (const [rel, text] of Object.entries(files)) writeAt(s.root, rel, text);
  importer.importStore(spell(s.root), { configDir: s.config, now: T });
  return s;
}

/** A root with two authored plans, a plan with a fix block, a backlog file, a deleted plan file, a plan file written after the import and a file with no block. */
function mixedRoot(spell) {
  const s = importedRoot({
    'plans/one/plan.md': `${head()}${block('a1')}${block('a2', 'done')}`,
    'plans/two/plan.md': planText(['b1']),
    'plans/fix/plan.md': `${head()}${fixBlock('f1')}`,
    'backlog/app/backlog.md': `${head()}${fixBlock('k1')}`,
    'plans/gone/plan.md': planText(['g1']),
    'plans/notes/readme.md': 'Notes with no plan block.\n',
  }, spell);
  rmSync(`${s.root}/plans/gone/plan.md`);
  writeAt(s.root, 'plans/late/plan.md', planText(['l1']));
  return s;
}

if (!admin.loadError && !importer.loadError && !fold.loadError && !mode.loadError) {

section('adopt makes each authored plan a store plan, leaves the others file plans with a line each, and passes check');
{
  const s = mixedRoot();
  eq(`${planOf(s.root, 'plans/one/plan.md').source}|${planOf(s.root, 'backlog/app/backlog.md').source}`, 'file|file', 'the import leaves every plan a file plan');
  const lines = adopt(s);
  ok(Array.isArray(lines), `adopt returns its lines (${lines?.message ?? ''})`);
  const text = Array.isArray(lines) ? lines : [];
  for (const rel of ['plans/one/plan.md', 'plans/two/plan.md']) eq(planOf(s.root, rel).source, 'store', `${rel} is a store plan`);
  for (const rel of ['plans/fix/plan.md', 'backlog/app/backlog.md', 'plans/gone/plan.md']) eq(planOf(s.root, rel).source, 'file', `${rel} stays a file plan`);
  eq(statusesOf(s.root, 'plans/one/plan.md'), 'a1:todo,a2:done', 'a store plan keeps the status of each block of its file');
  ok(/^backup .*aipg-store-manual-.*\.db$/.test(text[0] ?? '') && existsSync(text[0].slice('backup '.length)), `the first line names the backup it wrote (${text[0]})`);
  const lineOf = (rel) => text.filter((line) => line.includes(`${s.root}/${rel}`));
  ok(lineOf('plans/fix/plan.md').length === 1 && /stays a file plan, since .*holds the fix block f1/.test(lineOf('plans/fix/plan.md')[0]),
    `the plan with a fix block gets one line that names the fix block (${lineOf('plans/fix/plan.md')})`);
  ok(lineOf('plans/gone/plan.md').length === 1 && /stays a file plan, since .*does not exist/.test(lineOf('plans/gone/plan.md')[0]),
    `the deleted plan file gets one line that says it does not exist (${lineOf('plans/gone/plan.md')})`);
  ok(lineOf('plans/late/plan.md').length === 1
    && lineOf('plans/late/plan.md')[0].includes(`has no plan row. Load it with node tools/plan-edit.mjs load "${s.root}/plans/late/plan.md" --repo <repo>`),
  `the plan file written after the import gets one line that names plan-edit.mjs load (${lineOf('plans/late/plan.md')})`);
  eq(lineOf('plans/notes/readme.md').length + lineOf('backlog/app/backlog.md').length, 0, 'the file with no block and the backlog file get no line');
  eq(text.slice(-3).join(' | '), 'store plans: 2 | file plans: 3 | files with no row: 1', 'the last lines count store plans, file plans and files with no row');
  ok(mode.readMarker(s.root) !== null, 'the root holds the marker');
  eq(keyRows(s.root), '1', 'the store holds the key plans_on_store with the value 1');
  eq(checkText(s.root), '', 'check passes');
}

section('a plan file that no longer parses or is no UTF-8 text after the import stays a file plan, with a line that names the cause');
{
  const s = importedRoot({ 'plans/one/plan.md': planText(['a1']), 'plans/two/plan.md': planText(['b1']) });
  writeAt(s.root, 'plans/one/plan.md', `${head()}## Plan: Bad Id - Title\nmode: feature\n\n`);
  writeAt(s.root, 'plans/two/plan.md', Buffer.from(`${head()}${block('b1', 'todo')}Caf${String.fromCharCode(0xe9)}.\n`, 'latin1'));
  const lines = adopt(s);
  const text = Array.isArray(lines) ? lines.join('\n') : lines.message;
  ok(text.includes(`${s.root}/plans/one/plan.md stays a file plan, since the plan file ${s.root}/plans/one/plan.md does not parse`), `the file that does not parse gets its line (${text})`);
  ok(text.includes(`${s.root}/plans/two/plan.md stays a file plan, since the plan file ${s.root}/plans/two/plan.md is no UTF-8 text`), '...and so does the file that is no UTF-8 text');
  eq(`${planOf(s.root, 'plans/one/plan.md').source}|${planOf(s.root, 'plans/two/plan.md').source}|${mode.readMarker(s.root) !== null}`, 'file|file|true', '...and both stay file plans while adopt writes the marker');
}

section('fold after adopt applies the edit of a run that ended after the plan\'s synced: time and skips one that ended before it as file-fold');
{
  const s = newRoot();
  const file = writeAt(s.root, 'plans/one/plan.md', `${head(SYNCED)}${block('a1')}${block('a2')}`);
  writeRun(s.config, 'wf_early', { record: record(s, { runId: 'run-early', end: SYNCED - 1000, edits: [statusEdit(file, 'a1')] }) });
  writeRun(s.config, 'wf_late', { record: record(s, { runId: 'run-late', end: SYNCED + 1000, edits: [statusEdit(file, 'a2')] }) });
  importer.importStore(s.root, { configDir: s.config, now: T });
  adopt(s);
  eq(planOf(s.root, 'plans/one/plan.md').file_synced_at, SYNCED, 'the store plan keeps the synced: time as file_synced_at');
  const folded = thrown(() => fold.foldRoot(s.root, { configDir: s.config, now: NOW + 1000 }));
  eq(folded?.message ?? null, null, 'fold runs');
  const edits = rows(s.root, `SELECT b.key, e.applied_at, e.skipped_reason FROM status_edit e JOIN block b ON b.block_id = e.subject_id ORDER BY b.key`)
    .map((row) => `${row.key}:${row.applied_at === null ? 'skipped' : 'applied'}:${row.skipped_reason}`).join(',');
  eq(edits, 'a1:skipped:file-fold,a2:applied:null', 'the earlier run\'s edit is skipped as file-fold and the later run\'s is applied');
  eq(statusesOf(s.root, 'plans/one/plan.md'), 'a1:todo,a2:done', 'the store statuses hold the later run\'s edit alone');
  eq(checkText(s.root), '', 'check passes after the fold');
}

section('adopt puts each plan path in canonical form, and refuses two plan rows that name one file');
{
  const s = mixedRoot();
  const spellings = [['plans/one/plan.md', `${s.root}/plans/x/../one/plan.md`]];
  if (process.platform === 'win32') {
    spellings.push(['plans/two/plan.md', `${s.root}/plans/two/plan.md`.replace(/\//g, '\\')]);
    spellings.push(['plans/fix/plan.md', `${s.root}/plans/fix/plan.md`.toUpperCase()]);
  }
  raw(s.root, (db) => {
    for (const [rel, spelled] of spellings) db.prepare('UPDATE plan SET working_path = ? WHERE working_path = ?').run(spelled, `${s.root}/${rel}`);
  });
  adopt(s);
  for (const [rel, spelled] of spellings) eq(planOf(s.root, rel).working_path, `${s.root}/${rel}`, `the path ${spelled} is rewritten in canonical form`);
  eq(planOf(s.root, 'plans/one/plan.md').source, 'store', '...and the plan it names is a store plan');

  const twin = mixedRoot();
  raw(twin.root, (db) => db.prepare('UPDATE plan SET working_path = ? WHERE working_path = ?')
    .run(`${twin.root}/plans/two/../one/plan.md`, `${twin.root}/plans/two/plan.md`));
  const before = planTable(twin.root);
  const ids = rows(twin.root, 'SELECT plan_id FROM plan WHERE working_path LIKE ? ORDER BY plan_id', '%/one/plan.md').map((row) => row.plan_id);
  const refusal = adopt(twin);
  ok(refusal instanceof Error && ids.length === 2 && ids.every((id) => refusal.message.includes(`plan ${id} at`))
    && refusal.message.includes(`${twin.root}/plans/two/../one/plan.md`) && refusal.message.includes('name one file'),
  `adopt refuses two rows whose paths have one canonical form, naming both (${refusal?.message})`);
  eq(planTable(twin.root), before, '...and changes no plan row');
  eq(`${keyRows(twin.root)}|${mode.readMarker(twin.root)}`, '|null', '...and writes no key and no marker');
  ok(/^backup .*\.db$/.test(refusal?.lines?.[0] ?? ''), `...and carries the line of the backup it wrote before the transaction (${refusal?.lines})`);
}

section('adopt through a link to the root, and on win32 through the root typed in upper case, writes each plan path in canonical form');
{
  const linkTo = (root) => {
    const link = slashed(join(tempFolder(), 'link'));
    try {
      symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir');
      return link;
    } catch { return null; }
  };
  const cases = [['a link to the root', linkTo]];
  if (process.platform === 'win32') cases.push(['the root in upper case', (root) => root.toUpperCase()]);
  for (const [name, spellingOf] of cases) {
    let spelled = null;
    const s = mixedRoot((root) => { spelled = spellingOf(root) ?? root; return spelled; });
    if (spelled === s.root) {
      ok(true, `skipped ${name}: this machine cannot create a link`);
      continue;
    }
    const pathsOf = () => rows(s.root, 'SELECT working_path FROM plan ORDER BY plan_id').map((row) => row.working_path);
    ok(pathsOf().some((p) => p.startsWith(`${spelled}/`)), `the import through ${name} writes plan paths in its spelling (${pathsOf()})`);
    const lines = (() => {
      try { return admin.adoptStore(spelled, { configDir: s.config, now: NOW }); } catch (err) { return err; }
    })();
    const text = Array.isArray(lines) ? lines : [];
    ok(Array.isArray(lines), `adopt through ${name} returns its lines (${lines?.message ?? ''})`);
    ok(pathsOf().every((p) => p.startsWith(`${s.root}/`)), `...and rewrites every plan path into the real path of the root (${pathsOf()})`);
    eq(`${planOf(s.root, 'plans/one/plan.md').source}|${planOf(s.root, 'plans/two/plan.md').source}`, 'store|store', '...and makes both authored plans store plans');
    ok(text.includes(`${s.root}/plans/late/plan.md has no plan row. Load it with node tools/plan-edit.mjs load "${s.root}/plans/late/plan.md" --repo <repo>, where <repo> is a repo of its project`),
      `...and names the file with no row by its canonical path (${text.filter((line) => line.includes('no plan row'))})`);
    eq(text.slice(-3).join(' | '), 'store plans: 2 | file plans: 3 | files with no row: 1', '...and counts as through the real path');
    eq(`${mode.readMarker(s.root) !== null}|${checkText(spelled)}|${checkText(s.root)}`, 'true||', '...and writes the marker, and check passes through both spellings');
  }
}

section('adopt on a root whose plans/ folder is a link loads the plan under it and names a file with no row by its canonical path');
{
  const s = newRoot();
  const target = `${slashed(realpathSync.native(tempFolder()))}/t`;
  mkdirSync(target);
  symlinkSync(target, `${s.root}/plans`, process.platform === 'win32' ? 'junction' : 'dir');
  writeAt(s.root, 'plans/one/plan.md', planText(['a1']));
  importer.importStore(s.root, { configDir: s.config, now: T });
  writeAt(s.root, 'plans/late/plan.md', planText(['l1']));
  const lines = adopt(s);
  const text = Array.isArray(lines) ? lines : [];
  ok(Array.isArray(lines), `adopt returns its lines (${lines?.message ?? ''})`);
  eq(rows(s.root, 'SELECT source FROM plan WHERE working_path = ?', `${target}/one/plan.md`)[0]?.source, 'store', 'the plan under the link is a store plan at its canonical path');
  ok(text.includes(`${target}/late/plan.md has no plan row. Load it with node tools/plan-edit.mjs load "${target}/late/plan.md" --repo <repo>, where <repo> is a repo of its project`),
    `...and the file with no row is named by its canonical path (${text.filter((line) => line.includes('no plan row'))})`);
  eq(text.slice(-3).join(' | '), 'store plans: 1 | file plans: 0 | files with no row: 1', '...and the counts hold one store plan and one file with no row');
  eq(checkText(s.root), '', '...and check passes');
}

section('a marker write that fails after the transaction carries the lines of the committed work, and a second adopt writes the marker');
{
  const s = mixedRoot();
  const marker = `${s.root}/aipg-store.mode`;
  mkdirSync(marker);
  const failed = adopt(s);
  ok(failed instanceof Error && /^adopt committed its transaction, so the store holds its store plans and the store_meta key plans_on_store, and the root holds no marker, which it cannot write: cannot write the marker .*Repair that cause, then run adopt again, which writes the marker$/.test(failed.message),
    `adopt names the commit, the cause and the second adopt (${failed?.message})`);
  const carried = Array.isArray(failed?.lines) ? failed.lines : [];
  ok(/^backup .*\.db$/.test(carried[0] ?? '') && carried.some((line) => line.includes(`${s.root}/plans/fix/plan.md stays a file plan`))
    && carried.slice(-3).join(' | ') === 'store plans: 2 | file plans: 3 | files with no row: 1', `...and carries the backup, each file plan's line and the counts (${carried})`);
  eq(`${planOf(s.root, 'plans/one/plan.md').source}|${keyRows(s.root)}|${mode.readMarker(s.root)}`, 'store|1|null', '...since the transaction committed, and the root holds no marker');
  const run = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/store-admin.mjs'), 'adopt', '--root', s.root, '--config-dir', s.config], { encoding: 'utf8' });
  ok(run.status === 1 && run.stdout.startsWith('backup ') && run.stdout.endsWith('store plans: 2\nfile plans: 3\nfiles with no row: 1\n')
    && run.stderr.trim().split('\n').length === 1 && run.stderr.includes('adopt committed its transaction'),
  `the CLI exits 1, prints the carried lines and names the cause in one line (${run.stdout}${run.stderr})`);
  rmSync(marker, { recursive: true });
  const again = adopt(s);
  ok(Array.isArray(again) && mode.readMarker(s.root) !== null, `a second adopt after the cause is gone writes the marker (${again?.message ?? ''})`);
  eq(checkText(s.root), '', '...and check passes');
}

section('adopt refuses a root that holds the marker, a root with no store and a store with another check problem');
{
  const s = mixedRoot();
  adopt(s);
  const marked = adopt(s);
  ok(marked instanceof Error && marked.message.includes('holds the marker aipg-store.mode'), `adopt refuses a root that holds the marker (${marked?.message})`);

  const bare = { root: slashed(realpathSync.native(tempFolder())), config: s.config };
  const noStore = adopt(bare);
  ok(noStore instanceof Error && noStore.message.includes('No state store exists'), `adopt refuses a root with no store (${noStore?.message})`);
  eq(mode.readMarker(bare.root), null, '...and writes no marker');

  const broken = mixedRoot();
  raw(broken.root, (db) => db.prepare("UPDATE block SET status = 'done' WHERE key = 'a1'").run());
  const before = planTable(broken.root);
  const problem = adopt(broken);
  ok(problem instanceof Error && /holds problems that check reports.*history: block/.test(problem.message), `adopt refuses a store whose check finds another problem, naming it (${problem?.message})`);
  eq(`${planTable(broken.root) === before}|${keyRows(broken.root)}|${mode.readMarker(broken.root)}`, 'true||null', '...and changes no plan row and writes no key and no marker');
}

section('a first load or a real path that fails inside the transaction rolls it back, naming the plan');
{
  const s = mixedRoot();
  raw(s.root, (db) => db.prepare("UPDATE plan SET working_path = ? WHERE working_path = ?").run(`${s.root}/plans/x/../one/plan.md`, `${s.root}/plans/one/plan.md`));
  raw(s.root, (db) => db.prepare("UPDATE project SET key = ''").run());
  const before = planTable(s.root);
  const failed = adopt(s);
  ok(failed instanceof Error && /The first load of the plan \d+ at \S+ failed, so adopt changed no plan row and wrote no marker: a first load needs a project key/.test(failed.message),
    `a first load that fails with a refusal other than a file plan's names the plan (${failed?.message})`);
  eq(`${planTable(s.root) === before}|${keyRows(s.root)}|${mode.readMarker(s.root)}`, 'true||null', '...and leaves every plan row, including the rewritten path, and writes no key and no marker');

  const nul = mixedRoot();
  const badPath = `${nul.root}/plans/bad${String.fromCharCode(0)}.md`;
  raw(nul.root, (db) => db.prepare('UPDATE plan SET working_path = ? WHERE working_path = ?').run(badPath, `${nul.root}/plans/gone/plan.md`));
  const unreadable = adopt(nul);
  ok(unreadable instanceof Error && /The real path of plan \d+ at .*plans\/bad.* cannot be read, so adopt changed no plan row and wrote no marker/.test(unreadable.message),
    `a working path whose real path cannot be read refuses, naming the plan (${unreadable?.message})`);
  eq(`${keyRows(nul.root)}|${mode.readMarker(nul.root)}`, '|null', '...and writes no key and no marker');
}

section('adopt on a root whose import filled the store with no plan writes the key and the marker, and a second run after a stop does too');
{
  const s = importedRoot({});
  const lines = adopt(s);
  eq(Array.isArray(lines) ? lines.slice(1).join(' | ') : lines.message, 'store plans: 0 | file plans: 0 | files with no row: 0', 'adopt prints the backup and three zero counts');
  eq(`${keyRows(s.root)}|${mode.readMarker(s.root) !== null}|${checkText(s.root)}`, '1|true|', 'the store holds the key, the root the marker, and check passes');
  rmSync(`${s.root}/aipg-store.mode`);
  const again = adopt(s);
  eq(`${Array.isArray(again) ? again.at(-3) : again.message}|${mode.readMarker(s.root) !== null}|${checkText(s.root)}`, 'store plans: 0|true|', 'a second adopt after the stop writes the marker, and check passes');
}

section('a second adopt after a stop between its transaction and the marker writes the marker and loads no plan twice');
{
  const s = mixedRoot();
  adopt(s);
  rmSync(`${s.root}/aipg-store.mode`);
  eq(checkText(s.root), KEY_LINE, 'the stopped root holds the key and no marker, which check reports');
  const counts = () => ['plan_revision', 'block', 'status_event'].map((table) => countOf(s.root, table)).join(',');
  const before = counts();
  const lines = adopt(s);
  ok(Array.isArray(lines) && lines.at(-3) === 'store plans: 2', `the second adopt runs and counts the two store plans (${lines?.message ?? lines?.at(-3)})`);
  ok(mode.readMarker(s.root) !== null, '...and writes the marker');
  eq(counts(), before, '...and writes no revision, block or status event');
  eq(`${keyRows(s.root)}|${checkText(s.root)}`, '1|', '...and leaves one key, and check passes');
}

section('plan-edit.mjs args and plan-block.mjs on the adopted root read the store plan from the store');
{
  const s = mixedRoot();
  const file = `${s.root}/plans/one/plan.md`;
  adopt(s);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: s.config };
  const argsRun = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/plan-edit.mjs'), 'args', file], { encoding: 'utf8', env });
  const argsRows = (() => {
    try { return JSON.parse(argsRun.stdout).plans.map((r) => `${r.id}:${r.status}:${r.rev}`).join(','); } catch { return `${argsRun.stdout}${argsRun.stderr}`; }
  })();
  eq(argsRows, 'a1:todo:1,a2:done:1', 'args gives the rows of the store plan with its revision');
  const listRun = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/plan-block.mjs'), file, '--list'], { encoding: 'utf8', env });
  const list = (() => {
    try { return JSON.parse(listRun.stdout); } catch { return { stderr: listRun.stderr }; }
  })();
  eq(`${list.rev}|${list.blocks?.map((b) => b.id).join()}`, '1|a1,a2', `plan-block.mjs --list gives the store revision and its blocks (${list.stderr ?? ''})`);
}

section('the CLI runs adopt with --config-dir and prints its lines');
{
  const s = mixedRoot();
  const run = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/store-admin.mjs'), 'adopt', '--root', s.root, '--config-dir', s.config], { encoding: 'utf8' });
  eq(run.status, 0, `adopt exits 0 (${run.stderr.trim()})`);
  ok(run.stdout.includes('store plans: 2\nfile plans: 3\nfiles with no row: 1\n'), '...and prints the counts');
  const again = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/store-admin.mjs'), 'adopt', '--root', s.root, '--config-dir', s.config], { encoding: 'utf8' });
  ok(again.status === 1 && again.stderr.trim().split('\n').length === 1 && again.stderr.includes('holds the marker'), `a second adopt exits 1 with one line (${again.stderr.trim()})`);
}

}

removeTempFolders();
