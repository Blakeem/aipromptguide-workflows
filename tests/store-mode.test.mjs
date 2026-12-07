// tools/store-mode.mjs, and what the mode of a state root changes in tools/store-admin.mjs and tools/store-import.mjs:
// the canonical form of a path, the root a path lies under, the marker, the import's plan columns, heldPlanOf's match
// rule and the mode part of check. Every root, store, link and host config folder is built under os.tmpdir().
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import { block } from './store-fixtures.mjs';
import { foldsCase } from '../tools/trash.mjs';

const MODE_URL = pathToFileURL(join(REPO_ROOT, 'tools/store-mode.mjs')).href;
// Imported at run time, so a tree without a tool fails one assertion and not the entire file.
const load = (rel) => import(pathToFileURL(join(REPO_ROOT, rel)).href).catch((err) => ({ loadError: err }));
const mode = await load('tools/store-mode.mjs');
const admin = await load('tools/store-admin.mjs');
const importer = await load('tools/store-import.mjs');
const storeDb = await load('tools/store-db.mjs');

const T = 1_790_000_000_000;
const REPO = 'E:/repos/app';
const FOLDS = foldsCase(process.platform);
const tempRoots = [];

const json = (value) => JSON.stringify(value);
const slashed = (text) => text.replace(/\\/g, '/');

function tempFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'aipg-store-mode-'));
  tempRoots.push(folder);
  return folder;
}

/** The error a call throws, or null, so a refusal is an assertable value. */
function thrown(fn) {
  try { fn(); return null; } catch (err) { return err; }
}

function writeFile(root, rel, text) {
  mkdirSync(path.dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

function raw(storePath, fn) {
  const db = new DatabaseSync(storePath);
  try { return fn(db); } finally { db.close(); }
}

const rows = (storePath, sql, ...args) => raw(storePath, (db) => db.prepare(sql).all(...args));

const checkLines = (root) => {
  try { return admin.checkStore(root); } catch (err) { return [err.message]; }
};

/** Writes one refine run's record and an empty journal under the host config folder `config`. */
function writeRefineRun(config, wfId, root, args) {
  const session = join(config, 'projects', 'proj', 'sess');
  mkdirSync(join(session, 'workflows'), { recursive: true });
  mkdirSync(join(session, 'subagents', 'workflows', wfId), { recursive: true });
  writeFileSync(join(session, 'subagents', 'workflows', wfId, 'journal.jsonl'), '');
  writeFileSync(join(session, 'workflows', `${wfId}.json`), json({
    timestamp: new Date(T + 600_000).toISOString(), taskId: 't', script: 'engine text', workflowName: 'refine-cycle',
    status: 'completed', startTime: T, durationMs: 600_000, logs: [], result: { status: 'done' },
    args: { root, target: { repo: REPO }, ...args }, runId: wfId, workflowProgress: [],
  }));
}

/** A folder for the path cases: real/sub/plan.md, a link to real, and deep/link to real/sub. */
function pathFixture() {
  const base = tempFolder();
  const real = slashed(realpathSync.native(base));
  mkdirSync(join(base, 'real', 'sub'), { recursive: true });
  mkdirSync(join(base, 'deep'));
  writeFileSync(join(base, 'real', 'sub', 'plan.md'), 'plan');
  // A junction needs no privilege on Windows, and POSIX ignores the type and makes a symbolic link.
  symlinkSync(join(base, 'real'), join(base, 'link'), 'junction');
  symlinkSync(join(base, 'real', 'sub'), join(base, 'deep', 'link'), 'junction');
  return { base: slashed(base), real, plan: `${real}/real/sub/plan.md` };
}

if ([mode, admin, importer, storeDb].some((module) => module.loadError)) {
  ok(false, `the store tools load (${[mode, admin, importer, storeDb].find((module) => module.loadError).loadError.message})`);
} else {

section('canonicalPath gives every spelling of one file one form: resolved, real as far as it exists, with forward slashes');
{
  const { base, real, plan } = pathFixture();
  eq(mode.canonicalPath(join(base, 'real', 'sub', 'plan.md')), plan, `a path in the platform's separators gives the real path in forward slashes (${process.platform})`);
  eq(mode.canonicalPath(`${base}/real/gone/../sub/plan.md`), plan, 'a path with .. gives the path it resolves to');
  eq(mode.canonicalPath(`${base}/link/sub/plan.md`), plan, 'a path through a link gives the path of the file the link leads to');
  eq(mode.canonicalPath(`${base}/deep/link/../other.md`), `${real}/deep/other.md`,
    '...and a .. after a link resolves before the link is followed');
  eq(mode.canonicalPath(`${base}/link/none/plan.md`), `${real}/real/none/plan.md`,
    'a path that does not exist takes the real path of its nearest ancestor that exists, with the rest as given');
  const belowFile = `${base}/link/sub/plan.md/x.md`;
  eq(thrown(() => mode.canonicalPath(belowFile))?.code ?? mode.canonicalPath(belowFile), `${plan}/x.md`,
    `...and so does a path below a file (${process.platform})`);
  // Windows gives ENOENT below a file, so a stub gives the ENOTDIR of Linux and macOS on every platform.
  const native = realpathSync.native;
  realpathSync.native = (p, ...rest) => {
    if (slashed(p).includes('/plan.md/')) throw Object.assign(new Error(`ENOTDIR: not a directory, realpath '${p}'`), { code: 'ENOTDIR' });
    return native(p, ...rest);
  };
  try {
    eq(thrown(() => mode.canonicalPath(belowFile))?.code ?? mode.canonicalPath(belowFile), `${plan}/x.md`,
      '...also where realpath reports that path as ENOTDIR');
  } finally {
    realpathSync.native = native;
  }
  eq(mode.canonicalPath(`${base}/real/sub/`), `${real}/real/sub`, 'a trailing slash goes');
  const root = path.parse(realpathSync.native(base)).root;
  eq(mode.canonicalPath(root), slashed(root), `...apart from that of a root (${slashed(root)})`);
  const cwd = process.cwd();
  try {
    process.chdir(join(base, 'real'));
    eq(mode.canonicalPath('sub/plan.md'), plan, 'a relative path resolves against the working folder');
  } finally {
    process.chdir(cwd);
  }
  if (process.platform === 'win32') {
    eq(mode.canonicalPath(plan.toUpperCase()), plan, 'a path typed in another case gives the case on disk on Windows');
    const missingDrive = 'QRSTUVWXYZ'.split('').find((letter) => thrown(() => realpathSync.native(`${letter}:\\`))?.code === 'ENOENT');
    if (missingDrive) eq(mode.canonicalPath(`${missingDrive}:\\a\\b.md`), `${missingDrive}:/a/b.md`, 'a path on a drive that does not exist keeps its text, in forward slashes');
    // The admin share is absent on a machine that disables it, so the case runs only where it exists.
    if (thrown(() => realpathSync.native('//localhost/C$/')) === null) {
      eq(mode.canonicalPath('//?/UNC/localhost/C$/'), '//localhost/C$', 'a share root in the long-path form, whose real path ends in a slash, loses that slash');
      eq(mode.canonicalPath('//localhost/C$/'), '//localhost/C$', '...and gives the form its short spelling gives');
    }
  }
  symlinkSync(join(base, 'loop-b'), join(base, 'loop-a'), 'junction');
  symlinkSync(join(base, 'loop-a'), join(base, 'loop-b'), 'junction');
  eq(thrown(() => mode.canonicalPath(`${base}/loop-a/plan.md`))?.code, 'ELOOP', 'an ancestor whose real path fails with an error other than ENOENT or ENOTDIR ends the walk with that error');
  for (const value of ['', null]) {
    ok(/canonicalPath takes a path as text/.test(thrown(() => mode.canonicalPath(value))?.message), `a ${json(value)} path is refused with a message`);
  }
  eq(mode.samePath('C:/A/b.md', 'c:/a/B.md'), FOLDS, `samePath folds case only where the platform folds case (${process.platform})`);
}

section('rootOf gives the nearest folder that holds the marker, and oneRootOf the one root of a list of paths');
{
  const { base, real } = pathFixture();
  writeFile(base, 'outer/inner/plans/p/plan.md', 'plan');
  writeFile(base, 'outer/plans/q/plan.md', 'plan');
  const outer = `${real}/outer`;
  const inner = `${real}/outer/inner`;
  eq(mode.rootOf(`${base}/outer/plans/q/plan.md`), null, 'a path under no marked folder is under no root');
  mode.writeMarker(outer);
  eq(mode.rootOf(`${base}/outer/plans/q/plan.md`), outer, 'a path under a marked folder gives that folder');
  eq(mode.rootOf(`${base}/outer/inner/plans/p/plan.md`), outer, '...and so does a path in an unmarked folder inside it');
  const belowFile = `${base}/outer/plans/q/plan.md/x.md`;
  eq(thrown(() => mode.rootOf(belowFile))?.code ?? mode.rootOf(belowFile), outer, `...and a path below a file in it (${process.platform})`);
  mode.writeMarker(inner);
  eq(mode.rootOf(`${base}/outer/inner/plans/p/plan.md`), inner, 'a path under a marked root inside another marked root gives the inner root');
  eq(mode.rootOf(`${base}/outer`), outer, 'a marked folder is its own root');
  const outerPlan = `${base}/outer/plans/q/plan.md`;
  const innerPlan = `${base}/outer/inner/plans/p/plan.md`;
  const freePlan = `${base}/real/sub/plan.md`;
  eq(mode.oneRootOf([freePlan, `${base}/link/sub/plan.md`]), null, 'oneRootOf gives null when no path lies under a root');
  eq(mode.oneRootOf([outerPlan, `${base}/outer/plans/q/../q/plan.md`]), outer, '...the root when every path lies under the same one');
  const two = thrown(() => mode.oneRootOf([outerPlan, innerPlan]));
  ok(two?.message.includes(`${outerPlan} (root ${outer})`) && two.message.includes(`${innerPlan} (root ${inner})`) && two.message.includes('two or more state roots'),
    `...and throws for paths under two roots, with each path and its root (${two?.message})`);
  ok(/Move each plan file under one root, or reserve in a state folder under no root/.test(two?.message), '...and names the two ways on');
  const mixed = thrown(() => mode.oneRootOf([outerPlan, freePlan]));
  ok(mixed?.message.includes(`${freePlan} (no root)`) && mixed.message.includes('under a state root and under none'),
    `...and throws for a path under a root beside one under none (${mixed?.message})`);
  symlinkSync(join(base, 'real', 'loop-y'), join(base, 'real', 'sub', mode.MODE_FILE), 'junction');
  symlinkSync(join(base, 'real', 'sub', mode.MODE_FILE), join(base, 'real', 'loop-y'), 'junction');
  eq(thrown(() => mode.rootOf(`${base}/real/sub/plan.md`))?.code, 'ELOOP', 'a marker that cannot be read for a cause other than its absence stops rootOf with that error');
  eq(thrown(() => mode.readMarker(`${base}/real/sub`))?.code, 'ELOOP', '...and readMarker too');
  const blocked = `${base}/outer/plans/q`;
  const realpath = fs.realpathSync;
  const native = realpath.native;
  const refusing = (which, real) => (p, ...rest) => {
    if (slashed(path.resolve(p)).startsWith(blocked)) throw Object.assign(new Error(`EPERM: ${which} realpath '${p}'`), { code: 'EPERM' });
    return real(p, ...rest);
  };
  const nativeCause = `EPERM: native realpath '${path.resolve(`${blocked}/plan.md`)}'`;
  let both = null;
  // syncBuiltinESMExports carries the stub into store-mode.mjs's named import of realpathSync.
  fs.realpathSync = Object.assign(refusing('node', realpath), { native: refusing('native', native) });
  syncBuiltinESMExports();
  try {
    both = thrown(() => mode.rootOf(`${blocked}/plan.md`));
  } finally {
    fs.realpathSync = realpath;
    syncBuiltinESMExports();
  }
  eq(both?.message, `cannot tell whether ${blocked}/plan.md lies under a state root in store mode: ${nativeCause}`,
    'a path that neither realpath places stops rootOf with a message that names the native cause');
  eq(both?.cause?.message, nativeCause, '...and carries that cause');
}

section('the marker holds the hex SHA-256 of the schema source and a line feed, and checkMarker refuses another hash');
{
  const root = tempFolder();
  const schemaPath = join(REPO_ROOT, 'tools/store-schema.sql');
  eq(mode.MODE_FILE, 'aipg-store.mode', 'the marker file is aipg-store.mode');
  eq(mode.PLANS_ON_STORE_KEY, 'plans_on_store', 'the store_meta key is plans_on_store');
  eq(mode.readMarker(root), null, 'a root with no marker reads null');
  ok(/holds no aipg-store\.mode/.test(thrown(() => mode.checkMarker(root))?.message), 'checkMarker refuses a root with no marker');
  const file = mode.writeMarker(root);
  const hash = createHash('sha256').update(readFileSync(schemaPath)).digest('hex');
  eq(file, join(root, 'aipg-store.mode'), 'writeMarker writes beside the store file and returns the path');
  eq(readFileSync(file, 'utf8'), `${hash}\n`, '...one line, the lower-case hex SHA-256 of the schema source, and a line feed');
  eq(mode.readMarker(root), hash, 'readMarker gives the hash');
  eq(typeof mode.schemaHash === 'function' ? mode.schemaHash(schemaPath) : 'no export', hash, 'schemaHash gives that hash');
  eq(thrown(() => mode.checkMarker(root)), null, 'checkMarker accepts the marker of this schema');
  const otherSchema = join(tempFolder(), 'other-schema.sql');
  writeFileSync(otherSchema, '-- another schema\n');
  const otherHash = createHash('sha256').update('-- another schema\n').digest('hex');
  const refusal = thrown(() => mode.checkMarker(root, { schemaPath: otherSchema }));
  ok(refusal?.message.includes(hash) && refusal.message.includes(otherHash), `checkMarker refuses a schema source of another text, naming both hashes (${refusal?.message})`);
  ok(/the tool version that matches the root, or make a new root when the root is a test root/.test(refusal?.message), '...and the two ways on');
  mode.writeMarker(root, { schemaPath: otherSchema });
  eq(mode.readMarker(root), otherHash, 'writeMarker takes another schema source for a test');
  eq(json(readdirSync(root)), json([mode.MODE_FILE]), '...and leaves no temporary file beside the marker');
  writeFileSync(file, '');
  const damaged = thrown(() => mode.checkMarker(root));
  ok(/holds "", which is no hex SHA-256, so the marker is damaged/.test(damaged?.message) && !/holds the marker of schema/.test(damaged?.message),
    `checkMarker names an empty marker as damaged, and not as another schema (${damaged?.message})`);
  const folderRoot = tempFolder();
  mkdirSync(join(folderRoot, mode.MODE_FILE));
  eq(mode.rootOf(folderRoot), null, 'a folder at the marker\'s name is no marker to rootOf');
  const folderRead = thrown(() => mode.readMarker(folderRoot));
  eq(folderRead?.message ?? null, null, '...and readMarker does not throw on it');
  eq(folderRead === null ? mode.readMarker(folderRoot) : undefined, null, '...and gives none for it');
  const blocked = thrown(() => mode.writeMarker(folderRoot));
  ok(/^cannot write the marker /.test(blocked?.message), `writeMarker names the marker it cannot write (${blocked?.message})`);
  eq(json(readdirSync(folderRoot)), json([mode.MODE_FILE]), '...and removes its temporary file');
}

section('store-mode.mjs loads in a process where an import of node:sqlite fails');
{
  const code = `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      if (specifier === 'node:sqlite') throw new Error('node:sqlite is blocked');
      return next(specifier, context);
    } });
    const blocked = await import('node:sqlite').then(() => 'loaded', (err) => err.message);
    const loaded = await import(${json(MODE_URL)}).catch((err) => ({ loadError: err.message }));
    const mode = loaded.loadError ?? typeof loaded.rootOf;
    const modules = await Promise.resolve().then(() => loaded.storeModules()).then(() => 'loaded', (err) => err.message);
    console.log(JSON.stringify({ blocked, mode, modules }));`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  const out = (() => { try { return JSON.parse(child.stdout.trim()); } catch { return {}; } })();
  eq(out.blocked, 'node:sqlite is blocked', `the child process cannot import node:sqlite (${child.stderr.trim()})`);
  eq(out.mode, 'function', '...and store-mode.mjs loads there');
  eq(out.modules, 'node:sqlite is blocked', '...and storeModules there fails with the import error of node:sqlite');
}

section('storeModules resolves to the five store modules');
{
  const modules = await Promise.resolve().then(() => mode.storeModules()).catch((err) => ({ loadError: err }));
  const [db, plan, fold, runtime] = [storeDb, await load('tools/store-plan.mjs'), await load('tools/store-fold.mjs'), await load('tools/store-runtime.mjs')];
  eq(modules.loadError?.message ?? null, null, 'storeModules resolves');
  eq(Object.keys(modules).join(), 'db,admin,plan,fold,runtime', '...to { db, admin, plan, fold, runtime }');
  ok(modules.db === db && modules.admin === admin && modules.plan === plan && modules.fold === fold && modules.runtime === runtime,
    '...whose values are the namespaces of store-db.mjs, store-admin.mjs, store-plan.mjs, store-fold.mjs and store-runtime.mjs');
}

section('import fills the plan columns of each plan file: source file, the recorded text and the synced: time, and each revision its source text');
{
  const root = slashed(realpathSync(tempFolder()));
  const config = join(tempFolder(), 'config');
  const storePath = admin.initStore(root);
  const synced = '2026-11-01T00:00:00.000Z';
  const alpha = `goal: Alpha goal\nsynced: ${synced}\n\n# Alpha\n\n${block('a1')}`;
  const kept = `# Alpha\n\n${block('a1')}${block('a0')}`;
  const beta = `# Beta\n\n${block('b1')}`;
  const gamma = `synced: 2026-13-01T00:00:00Z\n\n# Gamma\n\n${block('g1')}`;
  writeFileSync(join(root, 'projects.json'), json({ [REPO]: {} }));
  writeFileSync(join(root, 'import-map.json'), json({ plans: { 'plans/*': REPO } }));
  writeFile(root, 'plans/alpha/plan.md', alpha);
  writeFile(root, 'plans/beta/plan.md', beta);
  writeFile(root, 'plans/gamma/plan.md', gamma);
  writeFile(root, 'runs/run-a-refine/launch-1/kept/plan.md', kept);
  mkdirSync(config);
  writeRefineRun(config, 'wf_a', root, { runId: 'run-a', planPath: `${root}/plans/alpha/plan.md`, launchDir: `${root}/runs/run-a-refine/launch-1` });
  const result = thrown(() => importer.importStore(root, { configDir: config, now: T + 9_000_000 }));
  eq(result?.message ?? null, null, 'the import of the fixture root succeeds');
  const plans = rows(storePath, `SELECT p.name, p.source, p.file_synced_at, p.working_path, b.text FROM plan p
    LEFT JOIN document_body b ON b.body_id = p.working_body_id ORDER BY p.name`);
  eq(plans.map((p) => `${p.name}|${p.source}|${p.file_synced_at}|${p.working_path}`).join(' ; '),
    [`plans/alpha/plan|file|${Date.parse(synced)}|${root}/plans/alpha/plan.md`, `plans/beta/plan|file|null|${root}/plans/beta/plan.md`,
      `plans/gamma/plan|file|null|${root}/plans/gamma/plan.md`].join(' ; '),
    'each plan is of source file, with the synced: time of its file, null for a file with no synced: key or one Date.parse cannot read, and working_path as before');
  eq(json(plans.map((p) => p.text)), json([alpha, beta, gamma]), '...and its working_body_id holds the text of its file');
  const revisions = rows(storePath, `SELECT r.rev, r.kind, b.text FROM plan_revision r JOIN plan p USING (plan_id)
    LEFT JOIN document_body b ON b.body_id = r.source_body_id WHERE p.name = 'plans/alpha/plan' ORDER BY r.rev`);
  eq(json(revisions.map((r) => `${r.rev}:${r.kind}`)), json(['1:launch-snapshot', '2:draft']), 'the plan has a revision from its kept copy, then one from its file');
  eq(json(revisions.map((r) => r.text)), json([kept, alpha]), '...and each revision\'s source_body_id holds the text it was read from');
  eq(checkLines(root).join(' | '), '', 'the filled store passes check');
}

section('heldPlanOf finds a plan by the canonical form of its path, so each spelling of one file finds it');
{
  const { base, real, plan } = pathFixture();
  const storePath = admin.initStore(tempFolder());
  const relative = 'aipg-store-mode-relative-probe/plan.md';
  raw(storePath, (d) => {
    d.prepare("INSERT INTO project(project_id, key, name, settings_json, created_at) VALUES (1, ?, 'app', '{}', ?)").run(REPO, T);
    const insert = d.prepare("INSERT INTO plan(plan_id, project_id, name, kind, state, working_path, writer_case, created_at) VALUES (?, 1, ?, 'authored', 'draft', ?, 'none', ?)");
    // In the platform's separators, so the stored path holds backslashes on Windows.
    insert.run(1, 'plans/one', path.join(realpathSync.native(base), 'real', 'sub', 'plan.md'), T);
    insert.run(2, 'plans/cwd', path.resolve(relative), T);
  });
  const db = storeDb.openStore(storePath, { readOnly: true });
  try {
    const held = (planPath) => json(admin.heldPlanOf(db, planPath));
    const one = json({ plan_id: 1, project_id: 1 });
    eq(held(plan), one, 'the canonical path finds a plan whose stored path holds backslashes on Windows, or the same path elsewhere');
    eq(held(join(base, 'real', 'sub', 'plan.md')), one, 'a path in the platform\'s separators finds it');
    eq(held(`${base}/real/gone/../sub/plan.md`), one, 'a path with a .. segment finds it');
    eq(held(`${base}/link/sub/plan.md`), one, 'a path through a link finds it');
    eq(held(plan.toUpperCase()), FOLDS ? one : 'null', `a path in another case ${FOLDS ? 'finds it' : 'finds none'} on ${process.platform}`);
    eq(held(relative), 'null', 'a relative path finds none, also when the working folder makes it name a stored plan');
    eq(held(path.resolve(relative)), json({ plan_id: 2, project_id: 1 }), '...which its absolute path finds');
    eq(held(`${real}/real/sub/other.md`), 'null', 'a path of another file finds none');
  } finally {
    db.close();
  }
  raw(storePath, (d) => {
    d.prepare('UPDATE plan SET working_path = ? WHERE plan_id = 1').run(`${real}/real/gone/../sub/plan.md`);
    d.prepare("INSERT INTO plan(plan_id, project_id, name, kind, state, working_path, writer_case, created_at) VALUES (3, 1, 'plans/two', 'authored', 'draft', ?, 'none', ?)").run(plan, T);
  });
  const twoRows = storeDb.openStore(storePath, { readOnly: true });
  try {
    eq(json(admin.heldPlanOf(twoRows, `${base}/link/sub/plan.md`)), json({ plan_id: 3, project_id: 1 }),
      'of two rows that name the file, the one whose stored text is the canonical form of the path wins');
  } finally {
    twoRows.close();
  }
  raw(storePath, (d) => d.prepare('UPDATE plan SET working_path = ? WHERE plan_id = 3').run(`${real}/real/./sub/plan.md`));
  const noWinner = storeDb.openStore(storePath, { readOnly: true });
  try {
    eq(json(admin.heldPlanOf(noWinner, plan)), 'null', '...and when neither stored text is the canonical form, none is given');
  } finally {
    noWinner.close();
  }
  symlinkSync(join(base, 'loop-b'), join(base, 'loop-a'), 'junction');
  symlinkSync(join(base, 'loop-a'), join(base, 'loop-b'), 'junction');
  const looped = `${base}/loop-a/plan.md`;
  const relativeOnly = 'aipg-store-mode-relative-only/plan.md';
  raw(storePath, (d) => {
    const insert = d.prepare("INSERT INTO plan(plan_id, project_id, name, kind, state, working_path, writer_case, created_at) VALUES (?, 1, ?, 'authored', 'draft', ?, 'none', ?)");
    insert.run(4, 'plans/loop', looped, T);
    insert.run(5, 'plans/empty', '', T);
    insert.run(6, 'plans/relative', relativeOnly, T);
  });
  const unreadable = storeDb.openStore(storePath, { readOnly: true });
  // A throw is the value asserted, so the case fails as an assertion and the later sections still run.
  const lookup = (planPath) => {
    try { return json(admin.heldPlanOf(unreadable, planPath)); } catch (err) { return err.message; }
  };
  try {
    eq(lookup(path.resolve(relative)), json({ plan_id: 2, project_id: 1 }),
      'a stored path whose real path fails with an error other than ENOENT or ENOTDIR fails no lookup of another path');
    eq(lookup(looped), json({ plan_id: 4, project_id: 1 }), '...and its own path finds it by its resolved text');
    eq(lookup(path.resolve(relativeOnly)), 'null', 'a stored working_path that is relative matches no path, also the one the working folder makes it name');
    eq(lookup(process.cwd()), 'null', '...and an empty one matches none, also the working folder');
  } finally {
    unreadable.close();
  }
}

section('check prints one line when the marker and the store_meta key plans_on_store disagree');
{
  const root = tempFolder();
  const storePath = admin.initStore(root);
  const markerLine = 'mode: the root holds the marker and the store holds no store_meta key plans_on_store';
  const keyLine = 'mode: the store holds the store_meta key plans_on_store and the root holds no marker, so run store-admin.mjs adopt, which writes the marker';
  eq(checkLines(root).join(' | '), '', 'a root with neither passes check');
  mode.writeMarker(root);
  eq(checkLines(root).join(' | '), markerLine, 'a marker with no key is one mode line');
  raw(storePath, (d) => d.prepare("INSERT INTO store_meta(key, value) VALUES ('plans_on_store', '1')").run());
  eq(checkLines(root).join(' | '), '', 'a marker with the key passes check');
  rmSync(join(root, mode.MODE_FILE));
  eq(checkLines(root).join(' | '), keyLine, 'a key with no marker is one mode line');
  const cli = spawnSync(process.execPath, [join(REPO_ROOT, 'tools/store-admin.mjs'), 'check', '--root', root], { encoding: 'utf8' });
  eq(`${cli.status} ${cli.stdout.trim()}`, `2 ${keyLine}`, '...which the CLI prints, and exits 2');
}

}

for (const folder of tempRoots) rmSync(folder, { recursive: true, force: true });
