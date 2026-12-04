// tools/store-import.mjs: the import of a state root that the file-based tools wrote into a store that holds no plan,
// no run and no import_source row. store-admin.mjs runs it as its verb import, which an operator runs and no agent does.
//
//   import { importStore, importReport } from './store-import.mjs'
//
// The import reads every file of the plan bus phase before its first write, then writes in this order: the plan bus
// phase in one transaction, the ingest phase through ingestStore of store-admin.mjs, and the history step in one
// transaction. On `dev` a store is created again whenever the schema or the importer changes, so no import matches a
// file to a row an earlier import made, and a failure after the first commit asks for a new store.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { FILE_DEFAULTS, SECTION_FILE_DEFAULTS, parseBlocks, parseFileKeys, validate } from './plan-block.mjs';
import { STORE_FILE as PROJECTS_FILE, projectName, readStore as readProjects, savedKey } from './project-settings.mjs';
// store-admin.mjs imports this module back, so no top-level line here reads one of its bindings.
import {
  FOLDS_CASE, IMPORT_MAP_FILE, folded, heldPlanOf, hostConfigDir, ingestStore, keyForm, lastSegment, mapMatch,
  openCheckedStore, readImportMap, runProject, skippedState, storePathOf,
} from './store-admin.mjs';
import { STORE_ERRORS, STORE_SCHEMA, StoreError, storeBody, withWrite } from './store-db.mjs';
import {
  developUnitBlocks, findRuntimeRuns, isAbsolutePath, isObject, isText, pathUnder, readRuntimeRecord, slashed,
} from './store-runtime.mjs';

// Raised whenever the rows that the import derives from the same files change, so each import_source row names it.
const IMPORTER_VERSION = 'import-1';
const PHASES = Object.freeze({ planBus: 'plan bus', ingest: 'ingest', history: 'history' });
const READ_KINDS = Object.freeze({
  planFile: 'plan file', keptCopy: 'kept copy', projects: PROJECTS_FILE, map: 'import map', record: 'runtime record in the record index',
});
const LEFT_OUT = Object.freeze({
  scratch: 'in a scratch folder', link: 'a link the import does not follow', noBlock: 'no plan block', fixBlock: 'holds a fix block', refused: 'the parser refuses it',
  noProject: 'no project', manyProjects: 'records of two or more projects', keptOfLeftOut: 'kept copy of a plan left out',
  keptNoBlock: 'kept copy with no plan block', keptFix: 'kept copy that holds a fix block',
  keptRefused: 'kept copy the parser refuses', keptShared: 'kept copy of a launch that names two or more plans of its name',
});
// The reason a kept copy gets no revision, by the reason a plan file with the same parse would get no row.
const KEPT_REASONS = Object.freeze({
  [LEFT_OUT.refused]: LEFT_OUT.keptRefused, [LEFT_OUT.noBlock]: LEFT_OUT.keptNoBlock, [LEFT_OUT.fixBlock]: LEFT_OUT.keptFix,
});
const NO_GATE = 'block with no gate line';
export const UNLINKED_UNITS = 'develop unit with no unit_block row whose record names a held plan';
const MTIME_NOTE = "effective time from the file's modification time";
const SECTIONS = Object.freeze({ read: 'read', written: 'written', leftOut: 'left out', unfit: 'unfit', ingest: 'ingest' });
// The tables the plan bus phase writes, in the order the report counts them.
const PLAN_BUS_TABLES = ['project', 'document_body', 'import_source', 'plan', 'plan_revision', 'block', 'block_revision'];
// A store that holds a row of one of these was filled before, and import fills only a new one. Only import writes
// import_source, so it marks a store whose import wrote no plan and no run.
const HELD_TABLES = ['plan', 'run', 'import_source'];
// The file keys a plan_revision column holds. file_keys_json keeps every other one.
const COLUMN_FILE_KEYS = ['goal', 'ordered', 'suite', 'sweep'];
const PLANS_FOLDER = 'plans';
const SCRATCH_FOLDER = 'scratch';
const PLAN_EXTENSION = '.md';
// launch.mjs --keep copies a plan into this folder of its launch under the plan's own base name.
const KEPT_FOLDER = 'kept';
const DEVELOP_ENGINE = 'develop-cycle';
const FIX_MODE = 'fix';
const SECTION_MODE = 'section';
const DEFAULT_GATE = 'green';
const DEFAULT_STATUS = 'todo';
const IMPORT_ACTOR = 'import';
const FRONTMATTER_FENCE = '---';
const FRONTMATTER_KEY_RE = /^([^\s:#][^:]*):[ \t]*(.*)$/;
// The report line of a refused file starts with its path, so validate's messages name the file this way.
const VALIDATE_LABEL = 'this file';
const BOM = '\uFEFF';   // escaped: the character itself is invisible in an editor

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const safeTime = (value) => (Number.isSafeInteger(value) ? value : null);
const isFile = (file) => existsSync(file) && statSync(file).isFile();
const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sourceKey = (source) => `${source.path}\n${source.sha256}`;
const joinNames = (names) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
// init refuses a store path that holds a file, so the step names the move first.
const recreateStep = (storePath) => `Move ${storePath} and its side files to the trash, then run store-admin init and import again.`;

/** The bytes of `file` as an import source: its slashed absolute path, text, SHA-256 and modification time in ms. */
function readSource(file) {
  const bytes = readFileSync(file);
  return {
    path: slashed(path.resolve(file)), text: bytes.toString('utf8'), sha256: sha256(bytes),
    mtime: Math.floor(statSync(file).mtimeMs),
  };
}

/**
 * The plan paths that the args of a record name, each resolved under `args.root` the way callsOfLabels of
 * store-runtime.mjs resolves one: `named` holds each folded path, and `launchPlan` is the folded path of
 * `args.planPath`, which `launchPlanPath` holds unfolded.
 */
function namedPlanPaths(args) {
  const root = isText(args?.root) ? slashed(args.root) : null;
  const rows = Array.isArray(args?.plans) ? args.plans.filter(isObject) : [];
  const members = rows.flatMap((row) => (Array.isArray(row.blocks) ? row.blocks.filter(isObject) : []));
  const launchPlanPath = isText(args?.planPath) ? pathUnder(root, args.planPath) : null;
  const launchPlan = launchPlanPath === null ? null : folded(launchPlanPath);
  const spellings = [...rows, ...members].filter((row) => isText(row.planPath)).map((row) => pathUnder(root, row.planPath));
  const named = new Set(spellings.concat(launchPlanPath ?? []).map(folded));
  return { named, launchPlan, launchPlanPath };
}

/**
 * The record index: each runtime run under `configDir` whose record ingest would not skip and that has no fault, with
 * its run key, engine name, start and end time, project, the plan paths its args name and the path of the kept copy
 * of its args.planPath in its launch folder.
 */
function recordIndex(configDir, rootPath, projects, map) {
  const index = [];
  for (const entry of findRuntimeRuns(configDir)) {
    const head = readRuntimeRecord(entry);
    if (skippedState(head, rootPath) !== null || head.faults.length > 0) continue;
    const args = isObject(head.record.args) ? head.record.args : null;
    const runKey = lastSegment(head.tie.stateDir);
    const { named, launchPlan, launchPlanPath } = namedPlanPaths(args);
    const launchDir = head.tie.launchDir !== null && isAbsolutePath(head.tie.launchDir) ? head.tie.launchDir : null;
    index.push({
      runKey,
      engine: head.record.workflowName,
      startTime: safeTime(head.record.startTime),
      endTime: safeTime(Date.parse(head.record.timestamp)),
      project: runProject(runKey, args, projects, map),
      planPaths: named,
      launchPlan,
      keptFile: launchDir === null || launchPlan === null ? null : `${launchDir}/${KEPT_FOLDER}/${path.posix.basename(launchPlanPath)}`,
    });
  }
  return index;
}

/**
 * The files under <root>/plans/ whose name ends in `.md` in that case, so no two files give one plan name, as sorted
 * paths below the root, apart from those in a scratch folder, and the links outside a scratch folder, which the walk
 * does not follow, since a link to a folder above it would never end.
 */
function planFiles(rootPath) {
  const files = [];
  const links = [];
  let inScratch = 0;
  const walk = (rel, scratch) => {
    for (const dirent of readdirSync(`${rootPath}/${rel}`, { withFileTypes: true })) {
      const child = `${rel}/${dirent.name}`;
      if (dirent.isDirectory()) walk(child, scratch || folded(dirent.name) === SCRATCH_FOLDER);
      else if (dirent.isSymbolicLink() && !scratch) links.push(child);
      else if (!dirent.isFile() || !dirent.name.endsWith(PLAN_EXTENSION)) continue;
      else if (scratch) inScratch += 1;
      else files.push(child);
    }
  };

  if (!existsSync(`${rootPath}/${PLANS_FOLDER}`)) return { files, inScratch, links };
  walk(PLANS_FOLDER, false);
  return { files: files.sort(compareText), inScratch, links: links.sort(compareText) };
}

/** The file keys and blocks of a plan text, or the parser's message as `error`. */
function parsePlan(source) {
  try {
    const fileKeys = parseFileKeys(source.text);
    const blocks = parseBlocks(source.text);
    if (blocks.length > 0) validate(blocks, VALIDATE_LABEL);
    return { fileKeys, blocks, error: null };
  } catch (err) {
    return { fileKeys: null, blocks: [], error: err.message };
  }
}

/** The reason of LEFT_OUT a parsed plan text gets no row for, or null when it gives one. */
function leftOutReason(parsed) {
  if (parsed.error !== null) return LEFT_OUT.refused;
  if (parsed.blocks.length === 0) return LEFT_OUT.noBlock;
  if (parsed.blocks.some((block) => block.mode === FIX_MODE)) return LEFT_OUT.fixBlock;
  return null;
}

/** The `key: value` lines of a `---` frontmatter fence that opens `text`, or null when it has none. */
function frontmatterKeys(text) {
  const lines = (text.startsWith(BOM) ? text.slice(BOM.length) : text).split(/\r?\n/);
  const end = lines.indexOf(FRONTMATTER_FENCE, 1);
  const keys = {};

  if (lines[0] !== FRONTMATTER_FENCE || end === -1) return null;
  for (const line of lines.slice(1, end)) {
    const match = FRONTMATTER_KEY_RE.exec(line);
    if (match) keys[match[1].trim()] = match[2].trim();
  }
  return keys;
}

/** The frontmatter keys and each file key no column holds, as JSON, or null when there is none. */
function fileKeysJson(text, fileKeys) {
  const extra = Object.fromEntries(Object.entries(fileKeys.values).filter(([key]) => !COLUMN_FILE_KEYS.includes(key)));
  const frontmatter = frontmatterKeys(text);
  const keys = frontmatter === null ? extra : { frontmatter, ...extra };
  return Object.keys(keys).length === 0 ? null : JSON.stringify(keys);
}

/** The values of one plan_revision and its block_revision rows, from a parsed plan text of kind `kind`. */
function revisionOf(source, parsed, kind) {
  const values = parsed.fileKeys.values;
  const defaults = parsed.blocks.some((block) => block.mode === SECTION_MODE) ? { ...FILE_DEFAULTS, ...SECTION_FILE_DEFAULTS } : FILE_DEFAULTS;
  const ordered = values.ordered === undefined ? defaults.ordered : values.ordered === 'true';
  return {
    kind,
    source,
    goal: values.goal ?? defaults.goal,
    isOrdered: ordered ? 1 : 0,
    suite: values.suite ?? defaults.suite,
    sweep: values.sweep ?? defaults.sweep,
    preamble: source.text.slice(0, parsed.blocks[0].start) || null,
    fileKeysJson: fileKeysJson(source.text, parsed.fileKeys),
    synced: safeTime(Date.parse(values.synced)),
    blocks: parsed.blocks.map((block) => ({
      key: block.id,
      title: block.title,
      mode: block.mode,
      gate: block.preamble.values.gate ?? null,
      status: block.preamble.values.status ?? null,
      model: block.preamble.values.model ?? null,
      effort: block.preamble.values.effort ?? null,
      testSelector: block.preamble.values.test_selector ?? null,
      dependsOn: block.preamble.values.depends_on ?? null,
      body: block.body,
      line: lineOf(source.text, block.start),
    })),
  };
}

/** The project keys a plan file gets: the map's for its plan name, else those of the records that name its path. */
function planProjects(name, planKey, index, projects, map) {
  const mapped = mapMatch(map.plans, name);
  const keys = new Map();

  if (mapped !== null) return [savedKey(projects, mapped, FOLDS_CASE) ?? mapped];
  for (const entry of index) {
    if (entry.project !== null && entry.planPaths.has(planKey)) keys.set(folded(entry.project), entry.project);
  }
  return [...keys.values()];
}

/**
 * The kept copies, by folded path, whose launch's records name two or more plans in args.planPath. launch.mjs keeps one
 * copy per base name, so such a copy holds the text of one of those plans, and no record says which.
 */
function sharedKeptFiles(index) {
  const byFile = new Map();
  for (const entry of index) {
    if (entry.keptFile === null) continue;
    const held = byFile.get(folded(entry.keptFile)) ?? { file: entry.keptFile, plans: new Set() };
    byFile.set(folded(entry.keptFile), { ...held, plans: held.plans.add(entry.launchPlan) });
  }
  return new Map([...byFile].filter(([, kept]) => kept.plans.size > 1 && isFile(kept.file)).map(([key, kept]) => [key, kept.file]));
}

/** The kept copies of the launch folders whose records name `planKey` in args.planPath, apart from `shared`, oldest launch first. */
function keptCopiesOf(planKey, index, shared) {
  const byFile = new Map();
  for (const entry of index) {
    if (entry.launchPlan !== planKey || entry.keptFile === null || shared.has(folded(entry.keptFile))) continue;
    const held = byFile.get(folded(entry.keptFile));
    const start = entry.startTime ?? Infinity;
    if (!held || start < held.start) byFile.set(folded(entry.keptFile), { file: entry.keptFile, start });
  }
  return [...byFile.values()].filter((kept) => isFile(kept.file))
    .sort((a, b) => (a.start === b.start ? compareText(a.file, b.file) : a.start < b.start ? -1 : 1));
}

/** The effective time of a status_event from `revision`, its synced: value, else the latest record end, else its mtime. */
function effectiveTime(revision, planKey, index) {
  const ends = index.filter((entry) => entry.endTime !== null && entry.planPaths.has(planKey)).map((entry) => entry.endTime);
  if (revision.synced !== null) return { effectiveAt: revision.synced, note: null };
  if (ends.length > 0) return { effectiveAt: ends.reduce((latest, end) => Math.max(latest, end)), note: null };
  return { effectiveAt: revision.source.mtime, note: MTIME_NOTE };
}

/**
 * The block rows of a plan's revisions, the file revision last: one per block id any revision holds, made from the file
 * revision when it holds the block, else from the newest snapshot that does, with that block's status, else todo.
 */
function blockRowsOf(revisions, planKey, index) {
  const fileRevision = revisions.at(-1);
  const snapshots = revisions.slice(0, -1);
  const keys = [...new Set([fileRevision, ...[...snapshots].reverse()].flatMap((revision) => revision.blocks.map((block) => block.key)))];

  return keys.map((key) => {
    const fileBlock = fileRevision.blocks.find((block) => block.key === key);
    const snapshot = snapshots.findLast((revision) => revision.blocks.some((block) => block.key === key));
    const snapshotBlock = snapshot?.blocks.find((block) => block.key === key);
    const [revision, block] = fileBlock ? [fileRevision, fileBlock] : [snapshot, snapshotBlock];
    return {
      key, status: block.status ?? DEFAULT_STATUS, source: revision.source, line: block.line,
      ...effectiveTime(revision, planKey, index),
    };
  });
}

/**
 * The snapshot revisions of a plan from its kept copies apart from `shared`. It counts each kept copy as read, and each
 * that gives none under its reason, and adds its folded path to `counted`.
 */
function snapshotsOf(planKey, index, shared, report, counted) {
  const snapshots = [];
  for (const kept of keptCopiesOf(planKey, index, shared)) {
    const source = readSource(kept.file);
    const parsed = parsePlan(source);
    const reason = leftOutReason(parsed);
    if (reason === null) snapshots.push(revisionOf(source, parsed, 'launch-snapshot'));
    counted.add(folded(kept.file));
    report.read[READ_KINDS.keptCopy] += 1;
    if (reason === LEFT_OUT.refused) report.listed.push({ section: SECTIONS.leftOut, path: source.path, reason: parsed.error });
    if (reason !== null) report.leftOut[KEPT_REASONS[reason]] += 1;
  }
  return snapshots;
}

/**
 * Everything the plan bus phase writes, read and computed before its transaction: each plan with its revisions,
 * blocks and status times, each source an import_source row keeps, and the project keys. It counts and lists what it
 * leaves out in `report`.
 */
function planBusWork(rootPath, index, projects, map, report) {
  const plans = [];
  const sources = [];
  const sharedKept = sharedKeptFiles(index);
  const keptCounted = new Set(sharedKept.keys());
  const { files, inScratch, links } = planFiles(rootPath);

  report.leftOut[LEFT_OUT.scratch] = inScratch;
  report.leftOut[LEFT_OUT.link] = links.length;
  report.leftOut[LEFT_OUT.keptShared] = sharedKept.size;
  report.listed.push(...links.map((link) => ({ section: SECTIONS.leftOut, path: `${rootPath}/${link}`, reason: LEFT_OUT.link })));
  report.listed.push(...[...sharedKept.values()].map((file) => ({ section: SECTIONS.leftOut, path: file, reason: LEFT_OUT.keptShared })));
  for (const rel of files) {
    const source = readSource(`${rootPath}/${rel}`);
    const parsed = parsePlan(source);
    const reason = leftOutReason(parsed);
    const planKey = folded(source.path);
    const projectKeys = reason === null ? planProjects(rel.slice(0, -PLAN_EXTENSION.length), planKey, index, projects, map) : [];
    report.read[READ_KINDS.planFile] += 1;
    if (reason === LEFT_OUT.refused) {
      report.listed.push({ section: SECTIONS.leftOut, path: source.path, reason: parsed.error });
      sources.push(source);
    }
    if (reason !== null) {
      report.leftOut[reason] += 1;
      continue;
    }
    if (projectKeys.length !== 1) {
      const projectReason = projectKeys.length === 0 ? LEFT_OUT.noProject : LEFT_OUT.manyProjects;
      report.leftOut[projectReason] += 1;
      report.listed.push({ section: SECTIONS.leftOut, path: source.path, reason: projectKeys.length === 0 ? projectReason : `${projectReason}: ${projectKeys.join(', ')}` });
      continue;
    }
    const approved = index.some((entry) => entry.engine === DEVELOP_ENGINE && entry.planPaths.has(planKey));
    const fileRevision = revisionOf(source, parsed, approved ? 'approved' : 'draft');
    const revisions = [...snapshotsOf(planKey, index, sharedKept, report, keptCounted), fileRevision];
    sources.push(...revisions.map((revision) => revision.source));
    plans.push({
      name: rel.slice(0, -PLAN_EXTENSION.length), planKey, projectKey: projectKeys[0], state: approved ? 'approved' : 'draft',
      source, revisions, blocks: blockRowsOf(revisions, planKey, index), ...effectiveTime(fileRevision, planKey, index),
    });
  }
  report.leftOut[LEFT_OUT.keptOfLeftOut] = keptCopiesOfLeftOut(index, new Set(plans.map((plan) => plan.planKey)), keptCounted);
  for (const plan of plans) {
    for (const revision of plan.revisions) {
      for (const block of revision.blocks.filter((b) => b.gate === null)) {
        report.unfit += 1;
        report.listed.push({ section: SECTIONS.unfit, path: revision.source.path, reason: `block ${block.key} has no gate line and takes gate ${DEFAULT_GATE}` });
      }
    }
  }
  return { plans, sources };
}

/**
 * The count of kept copies whose launch's records name, in args.planPath, a plan the import left out, apart from those
 * `counted` holds, which the report counts already.
 */
function keptCopiesOfLeftOut(index, planKeys, counted) {
  const files = new Set();
  for (const entry of index) {
    if (entry.keptFile === null || planKeys.has(entry.launchPlan) || counted.has(folded(entry.keptFile))) continue;
    if (isFile(entry.keptFile)) files.add(folded(entry.keptFile));
  }
  return files.size;
}

/** Every project key of projects.json, and each a map value names, as savedKey spells it. */
function projectKeysOf(projects, map) {
  const mapKeys = [...map.runs, ...map.repos, ...map.plans].map(([, key]) => keyForm(key));
  return [...Object.keys(projects), ...mapKeys.map((key) => savedKey(projects, key, FOLDS_CASE) ?? key)];
}

const countRows = (db, tables) => Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n]));

/** Adds a project row for each key the store lacks and returns the project id of each key, folded. */
function writeProjects(db, keys, projects, now) {
  const ids = new Map(db.prepare('SELECT project_id, key FROM project').all().map((row) => [folded(row.key), row.project_id]));
  const insert = db.prepare('INSERT INTO project(key, name, settings_json, created_at) VALUES (?, ?, ?, ?) RETURNING project_id');
  for (const key of keys) {
    if (ids.has(folded(key))) continue;
    const saved = savedKey(projects, key, FOLDS_CASE);
    ids.set(folded(key), insert.get(key, projectName(key, FOLDS_CASE), JSON.stringify(saved === null ? {} : projects[saved]), now).project_id);
  }
  return ids;
}

/** Adds one import_source row per source path and hash, and returns each row's id by sourceKey. */
function writeSources(db, sources, now) {
  const ids = new Map();
  const insert = db.prepare(`INSERT INTO import_source(path, sha256, body_id, imported_at, importer_version)
    VALUES (?, ?, ?, ?, ?) RETURNING import_source_id`);
  for (const source of sources) {
    if (ids.has(sourceKey(source))) continue;
    ids.set(sourceKey(source), insert.get(source.path, source.sha256, storeBody(db, source.text).body_id, now, IMPORTER_VERSION).import_source_id);
  }
  return ids;
}

/** Writes one plan with its revisions, blocks and block revisions, and returns the status_event of each covered value. */
function writePlan(db, plan, projectId, sourceIds, now) {
  const blockIds = new Map();
  const insertRevision = db.prepare(`INSERT INTO plan_revision(plan_id, rev, kind, title, goal, is_ordered, suite, sweep,
      preamble_body_id, source_path, source_sha256, file_keys_json, loaded_by, created_at, import_source_id, source_ordinal)
    VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1) RETURNING plan_revision_id`);
  const insertBlock = db.prepare(`INSERT INTO block(plan_id, key, status, created_at, import_source_id, source_ordinal)
    VALUES (?, ?, ?, ?, ?, ?) RETURNING block_id`);
  const insertBlockRevision = db.prepare(`INSERT INTO block_revision(block_id, plan_revision_id, position, title, mode, gate,
      model, effort, test_selector, depends_on, body_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const planId = db.prepare(`INSERT INTO plan(project_id, name, kind, state, working_path, writer_case, created_at,
      import_source_id, source_ordinal) VALUES (?, ?, 'authored', ?, ?, 'none', ?, ?, 1) RETURNING plan_id`)
    .get(projectId, plan.name, plan.state, plan.source.path, now, sourceIds.get(sourceKey(plan.source))).plan_id;
  const revisionIds = plan.revisions.map((revision, i) => insertRevision
    .get(planId, i + 1, revision.kind, revision.goal, revision.isOrdered, revision.suite, revision.sweep,
      revision.preamble === null ? null : storeBody(db, revision.preamble).body_id, revision.source.path,
      revision.source.sha256, revision.fileKeysJson, IMPORT_ACTOR, now, sourceIds.get(sourceKey(revision.source))).plan_revision_id);

  for (const block of plan.blocks) {
    blockIds.set(block.key, insertBlock.get(planId, block.key, block.status, now, sourceIds.get(sourceKey(block.source)), block.line).block_id);
  }
  plan.revisions.forEach((revision, i) => revision.blocks.forEach((block, position) => {
    insertBlockRevision.run(blockIds.get(block.key), revisionIds[i], position + 1, block.title, block.mode, block.gate ?? DEFAULT_GATE,
      block.model, block.effort, block.testSelector, block.dependsOn, storeBody(db, block.body).body_id);
  }));
  return [
    { table: 'plan', id: planId, field: 'state', value: plan.state, effectiveAt: plan.effectiveAt, note: plan.note },
    ...plan.blocks.map((block) => ({
      table: 'block', id: blockIds.get(block.key), field: 'status', value: block.status, effectiveAt: block.effectiveAt, note: block.note,
    })),
  ];
}

/**
 * The plan bus phase, inside withWrite: it refuses a store whose `held` count of HELD_TABLES, read in the same
 * transaction, is not zero, then writes the projects, the import sources and the plans, and returns the rows written
 * per table and the status events of the history step.
 */
function writePlanBus(db, work, held, now) {
  const before = countRows(db, PLAN_BUS_TABLES);
  const events = [];

  if (HELD_TABLES.some((table) => held[table] > 0)) {
    const counts = HELD_TABLES.map((table) => `${table} rows: ${held[table]}`).join(', ');
    throw new StoreError(STORE_ERRORS.badInput, `Import fills only a store whose ${joinNames(HELD_TABLES)} tables are empty, and this store holds ${counts}. ${recreateStep(work.storePath)}`);
  }
  const projectIds = writeProjects(db, work.projectKeys, work.projects, now);
  const sourceIds = writeSources(db, work.sources, now);
  for (const plan of work.plans) events.push(...writePlan(db, plan, projectIds.get(folded(plan.projectKey)), sourceIds, now));
  const after = countRows(db, PLAN_BUS_TABLES);
  return { written: Object.fromEntries(PLAN_BUS_TABLES.map((table) => [table, after[table] - before[table]])), events };
}

/** The history step, inside withWrite: one status_event per covered value the plan bus phase wrote. */
function writeHistory(db, events, now) {
  const insert = db.prepare(`INSERT INTO status_event(at, effective_at, subject_table, subject_id, field, old_value,
    new_value, actor, note) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`);
  for (const event of events) insert.run(now, event.effectiveAt, event.table, event.id, event.field, event.value, IMPORT_ACTOR, event.note);
  return events.length;
}

/** The count of develop units with no unit_block row whose plans row names a plan path the store holds as a plan. */
function unlinkedDevelopUnits(db) {
  const counted = new Set();
  const units = db.prepare(`SELECT u.unit_id, u.key, w.args_json FROM unit u JOIN workflow_run w ON w.launch_id = u.launch_id
    WHERE w.engine = ? AND NOT EXISTS (SELECT 1 FROM unit_block ub WHERE ub.unit_id = u.unit_id)`).all(DEVELOP_ENGINE);
  for (const unit of units) {
    const args = unit.args_json === null ? null : JSON.parse(unit.args_json);
    const planPaths = developUnitBlocks(args, unit.key).map((block) => block.planPath).filter((planPath) => planPath !== null);
    if (planPaths.some((planPath) => heldPlanOf(db, planPath) !== null)) counted.add(unit.unit_id);
  }
  return counted.size;
}

/** The sources of projects.json and the map file, those that exist, counting each as read. */
function settingsSources(projectsPath, mapPath, report) {
  const sources = [];
  for (const [file, kind] of [[projectsPath, READ_KINDS.projects], [mapPath, READ_KINDS.map]]) {
    if (!isFile(file)) continue;
    sources.push(readSource(file));
    report.read[kind] += 1;
  }
  return sources;
}

/** The one error of a failure after the plan bus phase committed: the phase that failed and the phases that committed. */
function phaseFailure(phase, committed, storePath, err) {
  const phases = `${joinNames(committed)} ${committed.length === 1 ? 'phase' : 'phases'}`;
  return new Error(`The import failed in the ${phase} phase after the ${phases} committed, so the store holds part of the import. ${recreateStep(storePath)} Cause: ${err.message}`, { cause: err });
}

/**
 * Imports the state root `root` into its store, which must hold no plan, no run and no import_source row, and returns
 * the report as { read, written, leftOut, unfit, listed, ingest }. `configDir` and `mapFile` are those of ingestStore.
 * It reads the map, projects.json, the record index and every plan file before the plan bus phase, which writes
 * nothing on a refusal, and throws one error that names the failed phase once a phase has committed.
 */
export function importStore(root, { configDir = null, mapFile = null, schema = STORE_SCHEMA, now = Date.now() } = {}) {
  const rootFolder = path.resolve(root);
  const mapPath = mapFile ?? path.join(rootFolder, IMPORT_MAP_FILE);
  const projectsPath = path.join(rootFolder, PROJECTS_FILE);
  const report = {
    read: Object.fromEntries(Object.values(READ_KINDS).map((kind) => [kind, 0])),
    written: {},
    leftOut: Object.fromEntries(Object.values(LEFT_OUT).map((reason) => [reason, 0])),
    unfit: 0,
    listed: [],
    ingest: [],
  };
  const storePath = storePathOf(root);
  const committed = [];
  let phase = PHASES.planBus;
  const db = openCheckedStore(root, schema);

  try {
    const map = readImportMap(mapPath, { named: mapFile !== null });
    const projects = readProjects(projectsPath);
    const index = recordIndex(hostConfigDir(configDir), slashed(rootFolder), projects, map);
    // The root as the command names it and not its real path, since the records of the index name this root and ingest
    // finds a plan by the path a record spells under it.
    const work = planBusWork(slashed(rootFolder), index, projects, map, report);
    const input = {
      ...work, sources: [...settingsSources(projectsPath, mapPath, report), ...work.sources], projects, projectKeys: projectKeysOf(projects, map), storePath,
    };
    report.read[READ_KINDS.record] = index.length;
    const planBus = withWrite(db, (conn) => writePlanBus(conn, input, countRows(conn, HELD_TABLES), now), { schemaVersion: schema.version });
    report.written = planBus.written;
    committed.push(phase);
    phase = PHASES.ingest;
    report.ingest = ingestStore(root, { configDir, mapFile, schema, now }).lines;
    committed.push(phase);
    phase = PHASES.history;
    // The unlinked count reads inside the history transaction, so no step after the last commit can fail.
    const history = withWrite(db, (conn) => ({
      events: writeHistory(conn, planBus.events, now),
      unlinked: unlinkedDevelopUnits(conn),
    }), { schemaVersion: schema.version });
    report.written.status_event = history.events;
    report.written[UNLINKED_UNITS] = history.unlinked;
  } catch (err) {
    if (committed.length === 0) throw err;
    throw phaseFailure(phase, committed, storePath, err);
  } finally {
    db.close();
  }
  return report;
}

/**
 * The lines of an import report: per section `<section>: <label>: <count>`, then `<section>: <path>: <reason>`, and last
 * the lines ingestStore returned, each after `ingest: `.
 */
export function importReport(report) {
  const counts = (section, values) => Object.entries(values).map(([label, count]) => `${section}: ${label}: ${count}`);
  const listed = (section) => report.listed.filter((line) => line.section === section).map((line) => `${section}: ${line.path}: ${line.reason}`);
  return [
    ...counts(SECTIONS.read, report.read),
    ...counts(SECTIONS.written, report.written),
    ...counts(SECTIONS.leftOut, report.leftOut),
    ...listed(SECTIONS.leftOut),
    ...counts(SECTIONS.unfit, { [NO_GATE]: report.unfit }),
    ...listed(SECTIONS.unfit),
    ...report.ingest.map((line) => `${SECTIONS.ingest}: ${line}`),
  ];
}
