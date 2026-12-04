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
import {
  FILE_DEFAULTS, KEBAB_RE, SECTION_FILE_DEFAULTS, fenceState, parseBlocks, parseFileKeys, validate,
} from './plan-block.mjs';
import { WRITER_TITLE, isPlaceholderLine } from './plan-edit.mjs';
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
  planFile: 'plan file', backlogFile: 'backlog file', issueFile: 'audit issue file', keptCopy: 'kept copy',
  projects: PROJECTS_FILE, map: 'import map', record: 'runtime record in the record index',
});
// The family of a plan bus file, named by the folder that holds it.
const FAMILIES = Object.freeze({ plans: 'plans', backlog: 'backlog', issues: 'issues' });
const FAMILY_READ_KINDS = Object.freeze({
  [FAMILIES.plans]: READ_KINDS.planFile, [FAMILIES.backlog]: READ_KINDS.backlogFile, [FAMILIES.issues]: READ_KINDS.issueFile,
});
const PLAN_KINDS = Object.freeze({ authored: 'authored', backlog: 'backlog', auditIssues: 'audit-issues', handInventory: 'hand-inventory' });
const LEFT_OUT = Object.freeze({
  scratch: 'in a scratch folder', link: 'a link the import does not follow', noBlock: 'no plan block', refused: 'the parser refuses it',
  badEntry: 'an entry with no decision line or no What text', runFolder: 'audit issue file with no plan block, left for the run folder phase',
  noProject: 'no project', manyProjects: 'records of two or more projects', keptOfLeftOut: 'kept copy of a plan left out',
  keptNoBlock: 'kept copy with no plan block', keptFix: 'kept copy that holds a fix block',
  keptRefused: 'kept copy the parser refuses', keptShared: 'kept copy of a launch that names two or more plans of its name',
});
const UNFIT = Object.freeze({
  noGate: 'block with no gate line', noMarker: 'line under no marker', otherLabel: 'line with a label that is no marker',
  repeated: 'repeated marker whose text no row holds', absoluteFile: 'entry file path that is absolute',
  noTarget: 'link id that names no entry', sharedTarget: 'link id that other entries hold as original_key',
});
export const UNLINKED_UNITS = 'develop unit with no unit_block row whose record names a held plan';
const DUP_KEYS = 'key with a -dup-<n> suffix';
const MTIME_NOTE = "effective time from the file's modification time";
const SECTIONS = Object.freeze({ read: 'read', written: 'written', leftOut: 'left out', unfit: 'unfit', ingest: 'ingest' });
// The tables the plan bus phase writes, in the order the report counts them.
const PLAN_BUS_TABLES = [
  'project', 'document_body', 'import_source', 'plan', 'plan_revision', 'block', 'block_revision', 'entry', 'entry_revision',
  'revision_entry', 'entry_file', 'entry_origin', 'entry_link', 'entry_note',
];
// A store that holds a row of one of these was filled before, and import fills only a new one. Only import writes
// import_source, so it marks a store whose import wrote no plan and no run.
const HELD_TABLES = ['plan', 'run', 'import_source'];
// The file keys a plan_revision column holds. file_keys_json keeps every other one.
const COLUMN_FILE_KEYS = ['goal', 'ordered', 'suite', 'sweep'];
const PLANS_FOLDER = 'plans';
const BACKLOG_FOLDER = 'backlog';
const RUNS_FOLDER = 'runs';
const ISSUES_FOLDER = 'issues';
const SCRATCH_FOLDER = 'scratch';
const PLAN_EXTENSION = '.md';
// launch.mjs --keep copies a plan into this folder of its launch under the plan's own base name.
const KEPT_FOLDER = 'kept';
const DEVELOP_ENGINE = 'develop-cycle';
const FIX_MODE = 'fix';
const SECTION_MODE = 'section';
const DEFAULT_GATE = 'green';
const DEFAULT_STATUS = 'todo';
// plan-entry.mjs reads an entry with no status line as open.
const DEFAULT_ENTRY_STATUS = 'open';
const IMPORT_ACTOR = 'import';
const OPERATOR_ACTOR = 'operator';
const LINK_CASES = Object.freeze({ linked: 'linked', none: 'none', unresolved: 'unresolved' });
const FRONTMATTER_FENCE = '---';
const FRONTMATTER_KEY_RE = /^([^\s:#][^:]*):[ \t]*(.*)$/;
// The report line of a refused file starts with its path, so validate's messages name the file this way.
const VALIDATE_LABEL = 'this file';
const BOM = '\uFEFF';   // escaped: the character itself is invisible in an editor
// plan-block.mjs refuses the entry key `- effort:`, which was renamed to `size`. The rewrite keeps the line's length,
// so every position the parser returns on the rewritten text points at the same character of the file.
const EFFORT_LINE_RE = /^- effort:/gm;
const EFFORT_AS_SIZE = '- size:  ';
// The values of the store's size table.
const SIZES = ['trivial', 'small', 'medium', 'large'];
const DIGITS_RE = /^\d+$/;
const FILE_LINES_RE = /^(.+):(\d+)(?:-(\d+))?$/;
const DUP_SUFFIX = '-dup-';
const FIRST_DUP = 2;
// The entry key lines that no column takes, which keys_json always keeps as written.
const KEYS_JSON_KEYS = ['category', 'ledger', 'amended', 'pulled'];
const MARKER_RE = /^\*\*(What|Evidence|Fix|Options|Recommendation|Triage|Closed by|Closed|Parked with):\*\*/;
const LABEL_RE = /^\*\*[^*\n]+:\*\*/;
// The entry_revision body each marker fills.
const BODY_MARKERS = Object.freeze({ What: 'what', Evidence: 'evidence', Fix: 'fix', Options: 'options', Recommendation: 'recommendation' });
// The entry note each marker fills. Both closing labels fill one note.
const NOTE_MARKERS = Object.freeze({ 'Closed by': 'closed', Closed: 'closed', 'Parked with': 'hold' });
const TRIAGE_MARKER = 'Triage';
const TRIAGE_NOTE = 'triage';
const LINK_RE = /\b(Supersedes|Pulled):([^\r\n]*)/g;
const LINK_KINDS = Object.freeze({ Supersedes: 'supersedes', Pulled: 'carries-pulled' });
// The categories that name exactly one kind. Every other category leaves the kind null until a reading sets it.
const CATEGORY_KINDS = Object.freeze({
  defect: [
    'correctness', 'guide-accuracy', 'defect', 'error-contract', 'test', 'consistency', 'prompt-contradiction', 'platform-paths',
    'guide-contradiction', 'path', 'error-handling', 'prose-accuracy', 'crash-safety-and-resume', 'concurrency', 'return-contract',
    'silent-coercion', 'nextstep-prose', 'test-reliability', 'fidelity', 'internal-failure', 'data-integrity', 'doc-accuracy',
    'contradictory', 'data-loss', 'missing-instruction',
  ],
  enhancement: ['efficiency', 'test-coverage', 'test-speed', 'usability'],
  cleanup: ['dead-guide-text', 'comment'],
});
const KIND_OF_CATEGORY = new Map(Object.entries(CATEGORY_KINDS).flatMap(([kind, categories]) => categories.map((category) => [category, kind])));
const ENTRY_KINDS = ['defect', 'feature', 'enhancement', 'cleanup'];
const ENTRY_SOURCES = Object.freeze({ run: 'run', park: 'park', audit: 'audit', enhance: 'enhance', survey: 'survey', operator: 'operator' });
// plan-entry.mjs writes this category for the entry of a parked block.
const PARK_CATEGORY = 'unfinished';
const SURVEY_FILE_PREFIX = 'survey-';
const SURVEY_TITLE_TEXT = 'exit survey';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const safeTime = (value) => (Number.isSafeInteger(value) ? value : null);
const isFile = (file) => existsSync(file) && statSync(file).isFile();
const isFolder = (folder) => existsSync(folder) && statSync(folder).isDirectory();
const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sourceKey = (source) => `${source.path}\n${source.sha256}`;
const entryRef = (projectKey, key) => `${folded(projectKey)}\n${key}`;
const planNameOf = (rel) => rel.slice(0, -PLAN_EXTENSION.length);
const joinNames = (names) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const nextLineStart = (text, index) => {
  const newline = text.indexOf('\n', index);
  return newline === -1 ? text.length : newline + 1;
};
const isBlank = (text) => text.trim() === '';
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

/** Each item of the folder `rel` below the root as { dirent, rel }, and none when it is no folder. */
function folderItems(rootPath, rel) {
  if (!isFolder(`${rootPath}/${rel}`)) return [];
  return readdirSync(`${rootPath}/${rel}`, { withFileTypes: true }).map((dirent) => ({ dirent, rel: `${rel}/${dirent.name}` }));
}

/**
 * Every plan bus file below the root as { rel, family, folder, run }, sorted by plan name: the files of planFiles, each
 * `.md` file of a folder under backlog/ and of runs/<run>/issues/. It also gives the links the walk meets and does not
 * follow, and the folded name of each folder under runs/.
 */
function planBusFiles(rootPath) {
  const planned = planFiles(rootPath);
  const files = planned.files.map((rel) => ({ rel, family: FAMILIES.plans }));
  const links = [...planned.links];
  const runNames = new Set();
  const addFiles = (rel, fields) => {
    for (const item of folderItems(rootPath, rel)) {
      if (item.dirent.isSymbolicLink()) links.push(item.rel);
      else if (item.dirent.isFile() && item.dirent.name.endsWith(PLAN_EXTENSION)) files.push({ rel: item.rel, ...fields });
    }
  };

  for (const item of folderItems(rootPath, BACKLOG_FOLDER)) {
    if (item.dirent.isSymbolicLink()) links.push(item.rel);
    else if (item.dirent.isDirectory()) addFiles(item.rel, { family: FAMILIES.backlog, folder: item.dirent.name });
  }
  for (const item of folderItems(rootPath, RUNS_FOLDER)) {
    if (isFolder(`${rootPath}/${item.rel}`)) runNames.add(folded(item.dirent.name));
    if (item.dirent.isSymbolicLink()) links.push(item.rel);
    if (!item.dirent.isDirectory()) continue;
    for (const issues of folderItems(rootPath, item.rel).filter((child) => child.dirent.name === ISSUES_FOLDER)) {
      if (issues.dirent.isSymbolicLink()) links.push(issues.rel);
      else if (issues.dirent.isDirectory()) addFiles(issues.rel, { family: FAMILIES.issues, run: item.dirent.name });
    }
  }
  files.sort((a, b) => compareText(planNameOf(a.rel), planNameOf(b.rel)));
  return { files, inScratch: planned.inScratch, links: links.sort(compareText), runNames };
}

/**
 * The file keys and blocks of a plan text, or the parser's message as `error`. Each `- effort:` line is read as
 * `- size:`, and `effortStarts` holds the position of each such line.
 */
function parsePlan(source) {
  const effortStarts = new Set();
  const text = source.text.replace(EFFORT_LINE_RE, (match, offset) => {
    effortStarts.add(offset);
    return EFFORT_AS_SIZE;
  });
  try {
    const fileKeys = parseFileKeys(text);
    const blocks = parseBlocks(text);
    if (blocks.length > 0) validate(blocks, VALIDATE_LABEL);
    return { fileKeys, blocks, effortStarts, error: null };
  } catch (err) {
    const rewritten = effortStarts.size === 0 ? '' : ` (the import reads each "- effort:" line as "${EFFORT_AS_SIZE.trim()}")`;
    return { fileKeys: null, blocks: [], effortStarts, error: `${err.message}${rewritten}` };
  }
}

/** The reason of LEFT_OUT a parsed plan bus file of `family` gets no row for, or null when it may give one. */
function leftOutReason(parsed, family) {
  if (parsed.error !== null) return LEFT_OUT.refused;
  if (parsed.blocks.length === 0) return family === FAMILIES.issues ? LEFT_OUT.runFolder : LEFT_OUT.noBlock;
  return null;
}

/** The reason of LEFT_OUT a parsed kept copy gives no revision for, or null when it gives one. */
function keptReason(parsed) {
  if (parsed.error !== null) return LEFT_OUT.keptRefused;
  if (parsed.blocks.length === 0) return LEFT_OUT.keptNoBlock;
  if (parsed.blocks.some((block) => block.mode === FIX_MODE)) return LEFT_OUT.keptFix;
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

/**
 * The body and tail of a block from the file's own text: the body runs from its header line to its first entry, and
 * the tail from the end of its last entry to the block's end, null when it has no entry or the text is blank.
 */
function blockTexts(text, block) {
  const bodyStart = block.start + block.text.length - block.body.length;
  const first = block.issues[0];
  const last = block.issues.at(-1);
  const tail = last === undefined ? '' : text.slice(last.end, block.end);
  return { body: text.slice(bodyStart, first?.start ?? block.end), tail: isBlank(tail) ? null : tail };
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
      ...blockTexts(source.text, block),
      line: lineOf(source.text, block.start),
    })),
  };
}

/** The position of each line from `from` up to `to` that is not blank. */
function filledLines(text, from, to) {
  const starts = [];
  for (let at = from; at < to; at = nextLineStart(text, at)) {
    if (!isBlank(text.slice(at, Math.min(to, nextLineStart(text, at))))) starts.push(at);
  }
  return starts;
}

/**
 * The text of an entry below its key lines, split at each column-0 marker outside a fence: the body of each body
 * marker, each triage text, the first closing and hold line with its label, and as `unfit` each line under no
 * marker, each other label and each repeated marker, by position.
 */
function entrySections(text, issue) {
  const from = issue.keys.length > 0 ? nextLineStart(text, issue.keys.at(-1).end) : issue.runFrom;
  const markers = [];
  const unfit = [];
  const bodies = {};
  const notes = {};
  const triage = [];
  let fence = '';

  for (let at = from; at < issue.end; at = nextLineStart(text, at)) {
    const line = text.slice(at, nextLineStart(text, at)).replace(/\r?\n$/, '');
    const wasFenced = fence;
    fence = fenceState(line, fence);
    const marker = wasFenced || fence ? null : MARKER_RE.exec(line);
    if (marker) markers.push({ label: marker[1], at, contentAt: at + marker[0].length });
    else if (markers.length === 0 && !isBlank(line)) unfit.push({ at, kind: UNFIT.noMarker, reason: `entry ${issue.id} holds a line under no marker` });
    else if (!wasFenced && !fence && LABEL_RE.test(line)) {
      unfit.push({ at, kind: UNFIT.otherLabel, reason: `entry ${issue.id} holds a label that is no marker, which stays in the text of the marker above it` });
    }
  }
  markers.forEach((marker, i) => {
    const end = markers[i + 1]?.at ?? issue.end;
    const content = text.slice(marker.contentAt, end).trim();
    const field = BODY_MARKERS[marker.label] ?? NOTE_MARKERS[marker.label] ?? null;
    const held = BODY_MARKERS[marker.label] ? bodies : notes;
    if (marker.label === TRIAGE_MARKER) triage.push({ text: content, at: marker.at });
    else if (Object.hasOwn(held, field)) unfit.push({ at: marker.at, kind: UNFIT.repeated, reason: `entry ${issue.id} repeats the marker **${marker.label}:**, and no row holds its text` });
    else held[field] = held === bodies ? content : text.slice(marker.at, end).trim();
  });
  return { bodies, closedNote: notes.closed ?? null, holdNote: notes.hold ?? null, triage, unfit, from };
}

/** The repo path of a `- file:` value, with a `:<line>` or `:<from>-<to>` suffix moved into its lines. */
function fileRefOf(value) {
  const match = FILE_LINES_RE.exec(value);
  const lineFrom = match === null ? null : Number(match[2]);
  const lineTo = match?.[3] === undefined ? null : Number(match[3]);
  const fits = match !== null && Number.isSafeInteger(lineFrom) && (lineTo === null || Number.isSafeInteger(lineTo));
  const filePath = fits ? match[1] : value;
  return { path: filePath, lineFrom: fits ? lineFrom : null, lineTo: fits ? lineTo : null, absolute: isAbsolutePath(slashed(filePath)) };
}

/** Each comma-separated value of the entry's `- origin:` line, with the plan path and block id of the `<path>#<id>` form. */
function originsOf(text, issue) {
  const key = issue.keys.find((line) => line.key === 'origin');
  if (key === undefined) return [];
  return key.value.split(',').map((value) => value.trim()).filter((value) => value !== '').map((value) => {
    const hash = value.lastIndexOf('#');
    const blockKey = hash > 0 && KEBAB_RE.test(value.slice(hash + 1)) ? value.slice(hash + 1) : null;
    return { text: value, planPath: blockKey === null ? null : slashed(value.slice(0, hash)), blockKey, line: lineOf(text, key.start) };
  });
}

/** The ids each `Supersedes:` and `Pulled:` list names, up to the first item that is no kebab id. */
function linksOf(text) {
  const links = [];
  for (const [, label, list] of text.matchAll(LINK_RE)) {
    const items = list.split(',').map((item) => item.trim());
    const end = items.findIndex((item) => !KEBAB_RE.test(item));
    for (const id of end === -1 ? items : items.slice(0, end)) links.push({ kind: LINK_KINDS[label], id });
  }
  return links;
}

/**
 * The values of one entry of a fix block: its key lines by column, the keys no column takes, its texts and notes and
 * the lines that fit no form. `missing` names a required part the entry lacks, else it is null.
 */
function entryOf(source, issue, effortStarts) {
  const { values } = issue;
  const loc = DIGITS_RE.test(values.loc ?? '') && Number.isSafeInteger(Number(values.loc)) ? Number(values.loc) : null;
  const sections = entrySections(source.text, issue);
  const keysJson = {};

  for (const key of issue.keys) {
    if (key.key === 'size' && effortStarts.has(key.start)) keysJson.effort = key.value;
    else if (KEYS_JSON_KEYS.includes(key.key) || (key.key === 'loc' && loc === null)) keysJson[key.key] = key.value;
    else if (key.key === 'size' && !SIZES.includes(key.value)) keysJson.size = key.value;
  }
  return {
    id: issue.id,
    title: issue.title,
    line: lineOf(source.text, issue.start),
    status: values.status ?? DEFAULT_ENTRY_STATUS,
    decision: values.decision ?? null,
    category: values.category ?? null,
    kind: KIND_OF_CATEGORY.get(values.category) ?? null,
    severity: values.severity ?? null,
    lens: values.lens ?? null,
    theme: values.theme ?? null,
    branch: values.branch ?? null,
    size: SIZES.includes(values.size) ? values.size : null,
    loc,
    keysJson: Object.keys(keysJson).length === 0 ? null : JSON.stringify(keysJson),
    isPlaceholder: source.text.slice(issue.start, issue.end).split('\n').some(isPlaceholderLine) ? 1 : 0,
    file: values.file === undefined || isBlank(values.file) ? null : fileRefOf(values.file),
    origins: originsOf(source.text, issue),
    links: linksOf(source.text.slice(sections.from, issue.end)),
    ...sections,
    missing: values.decision === undefined ? 'has no decision line' : sections.bodies.what ? null : 'has no What text',
  };
}

/**
 * The entries of a parsed plan bus file in block and file order, each with its block key and position from 1, the
 * lines that fit no form, and the first entry that lacks a required part, else null.
 */
function fileEntries(source, parsed) {
  const entries = [];
  const unfit = [];
  for (const block of parsed.blocks) {
    block.issues.forEach((issue, i) => {
      const entry = entryOf(source, issue, parsed.effortStarts);
      const next = block.issues[i + 1];
      const between = next === undefined ? [] : filledLines(source.text, issue.end, next.start);
      entries.push({ ...entry, blockKey: block.id, blockTitle: block.title, position: i + 1 });
      unfit.push(...entry.unfit, ...between.map((at) => ({ at, kind: UNFIT.noMarker, reason: `the line after entry ${issue.id} is under no entry` })));
    });
  }
  return { entries, unfit, missing: entries.find((entry) => entry.missing !== null) ?? null };
}

/** The project keys a plan bus file gets: the map's for its plan name, else by the rule of its family. */
function fileProjects(file, planKey, index, projects, map) {
  const mapped = mapMatch(map.plans, planNameOf(file.rel));
  const keys = new Map();

  if (mapped !== null) return [savedKey(projects, mapped, FOLDS_CASE) ?? mapped];
  if (file.family === FAMILIES.backlog) {
    const named = Object.keys(projects).find((key) => folded(projectName(key, FOLDS_CASE)) === folded(file.folder));
    return named === undefined ? [] : [named];
  }
  for (const entry of index) {
    const names = file.family === FAMILIES.plans ? entry.planPaths.has(planKey) : folded(entry.runKey) === folded(file.run);
    if (entry.project !== null && names) keys.set(folded(entry.project), entry.project);
  }
  if (keys.size > 0 || file.family === FAMILIES.plans) return [...keys.values()];
  const runMapped = mapMatch(map.runs, file.run);
  return runMapped === null ? [] : [savedKey(projects, runMapped, FOLDS_CASE) ?? runMapped];
}

/** The plan kind of a plan bus file of `family` with `blocks`. */
function planKindOf(family, blocks) {
  if (family === FAMILIES.backlog) return PLAN_KINDS.backlog;
  if (family === FAMILIES.issues) return PLAN_KINDS.auditIssues;
  return blocks.every((block) => block.mode === FIX_MODE) ? PLAN_KINDS.handInventory : PLAN_KINDS.authored;
}

/** The source and source_ref of an entry of `file`, by the family of the file, the category and the block title. */
function entrySourceOf(file, entry, runNames) {
  const writerRun = WRITER_TITLE.exec(entry.blockTitle)?.[2] ?? null;
  if (file.family === FAMILIES.issues) return { source: ENTRY_SOURCES.audit, sourceRef: file.run };
  if (file.family === FAMILIES.plans) return { source: ENTRY_SOURCES.operator, sourceRef: null };
  if (entry.category === PARK_CATEGORY) return { source: ENTRY_SOURCES.park, sourceRef: null };
  if (path.posix.basename(file.rel).startsWith(SURVEY_FILE_PREFIX) || entry.blockTitle.includes(SURVEY_TITLE_TEXT)) {
    return { source: ENTRY_SOURCES.survey, sourceRef: null };
  }
  if (writerRun !== null && runNames.has(folded(writerRun))) return { source: ENTRY_SOURCES.run, sourceRef: writerRun };
  return { source: ENTRY_SOURCES.operator, sourceRef: null };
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
    const reason = keptReason(parsed);
    if (reason === null) snapshots.push(revisionOf(source, parsed, 'launch-snapshot'));
    counted.add(folded(kept.file));
    report.read[READ_KINDS.keptCopy] += 1;
    if (reason === LEFT_OUT.keptRefused) report.listed.push({ section: SECTIONS.leftOut, path: source.path, reason: parsed.error });
    if (reason !== null) report.leftOut[reason] += 1;
  }
  return snapshots;
}

/** Counts and lists in `report` the lines of an imported file that fit no form, and its entry file paths that are absolute. */
function reportUnfit(source, entries, unfit, report) {
  for (const line of unfit) {
    report.unfit[line.kind] += 1;
    report.listed.push({ section: SECTIONS.unfit, path: source.path, reason: `line ${lineOf(source.text, line.at)}: ${line.reason}` });
  }
  for (const entry of entries.filter((item) => item.file?.absolute)) {
    report.unfit[UNFIT.absoluteFile] += 1;
    report.listed.push({ section: SECTIONS.unfit, path: source.path, reason: `entry ${entry.id}: ${UNFIT.absoluteFile}` });
  }
}

/** The entries of `plans` with the key each gets in its project, in the order of `plans`, and the count of suffixed keys. */
function keyedPlans(plans) {
  const held = new Map();
  const freeKey = (id, keys) => {
    let n = FIRST_DUP;
    if (!keys.has(id)) return id;
    while (keys.has(`${id}${DUP_SUFFIX}${n}`)) n += 1;
    return `${id}${DUP_SUFFIX}${n}`;
  };
  const keyed = plans.map((plan) => {
    const keys = held.get(folded(plan.projectKey)) ?? new Set();
    held.set(folded(plan.projectKey), keys);
    return {
      ...plan,
      entries: plan.entries.map((entry) => {
        const key = freeKey(entry.id, keys);
        keys.add(key);
        return { ...entry, key, originalKey: key === entry.id ? null : entry.id };
      }),
    };
  });
  return { plans: keyed, suffixed: keyed.flatMap((plan) => plan.entries).filter((entry) => entry.originalKey !== null).length };
}

/**
 * The entry links of `plans` as { from, to, kind } entry refs, once each. It lists in `report` each id that names no
 * entry of its project, which gives no link, and each id that other entries hold as original_key.
 */
function linkWork(plans, report) {
  const keys = new Set();
  const originals = new Set();
  const links = new Map();
  const list = (plan, entry, link, kind) => {
    report.unfit[kind] += 1;
    report.listed.push({ section: SECTIONS.unfit, path: plan.source.path, reason: `entry ${entry.id}: ${link.kind} ${link.id}: ${kind}` });
  };

  for (const plan of plans) {
    for (const entry of plan.entries) {
      keys.add(entryRef(plan.projectKey, entry.key));
      if (entry.originalKey !== null) originals.add(entryRef(plan.projectKey, entry.originalKey));
    }
  }
  for (const plan of plans) {
    for (const entry of plan.entries) {
      for (const link of entry.links) {
        const from = entryRef(plan.projectKey, entry.key);
        const to = entryRef(plan.projectKey, link.id);
        if (!keys.has(to)) {
          list(plan, entry, link, UNFIT.noTarget);
          continue;
        }
        if (originals.has(to)) list(plan, entry, link, UNFIT.sharedTarget);
        links.set(`${from}\n${to}\n${link.kind}`, { from, to, kind: link.kind });
      }
    }
  }
  return [...links.values()];
}

/** The `written` counts the plan bus phase knows before its transaction: suffixed keys and entries per kind and source. */
function entryCounts(plans, suffixed) {
  const entries = plans.flatMap((plan) => plan.entries);
  const byKind = ENTRY_KINDS.map((kind) => [`entry of kind ${kind}`, entries.filter((entry) => entry.kind === kind).length]);
  const bySource = Object.values(ENTRY_SOURCES).map((source) => [`entry of source ${source}`, entries.filter((entry) => entry.source === source).length]);
  return Object.fromEntries([[DUP_KEYS, suffixed], ...byKind, ['entry of no kind', entries.filter((entry) => entry.kind === null).length], ...bySource]);
}

/**
 * Everything the plan bus phase writes, read and computed before its transaction: each plan with its revisions,
 * blocks, entries and status times, the entry links, each source an import_source row keeps, and the `written` counts
 * of its entries. It counts and lists what it reads, leaves out and finds unfit in `report`.
 */
function planBusWork(rootPath, index, projects, map, report) {
  const plans = [];
  const sources = [];
  const sharedKept = sharedKeptFiles(index);
  const keptCounted = new Set(sharedKept.keys());
  const { files, inScratch, links, runNames } = planBusFiles(rootPath);

  report.leftOut[LEFT_OUT.scratch] = inScratch;
  report.leftOut[LEFT_OUT.link] = links.length;
  report.leftOut[LEFT_OUT.keptShared] = sharedKept.size;
  report.listed.push(...links.map((link) => ({ section: SECTIONS.leftOut, path: `${rootPath}/${link}`, reason: LEFT_OUT.link })));
  report.listed.push(...[...sharedKept.values()].map((file) => ({ section: SECTIONS.leftOut, path: file, reason: LEFT_OUT.keptShared })));
  for (const kind of Object.values(PLAN_KINDS)) report.read[`entry in plan kind ${kind}`] = 0;
  for (const file of files) {
    const source = readSource(`${rootPath}/${file.rel}`);
    const parsed = parsePlan(source);
    const reason = leftOutReason(parsed, file.family);
    const work = reason === null ? fileEntries(source, parsed) : null;
    const planKey = folded(source.path);
    const projectKeys = reason === null && work.missing === null ? fileProjects(file, planKey, index, projects, map) : [];
    const kind = work === null ? null : planKindOf(file.family, parsed.blocks);
    report.read[FAMILY_READ_KINDS[file.family]] += 1;
    if (work !== null) report.read[`entry in plan kind ${kind}`] += work.entries.length;
    if (reason === LEFT_OUT.refused || work?.missing) {
      const listedReason = reason === LEFT_OUT.refused ? parsed.error : `entry ${work.missing.id} ${work.missing.missing}`;
      report.listed.push({ section: SECTIONS.leftOut, path: source.path, reason: listedReason });
      report.leftOut[reason ?? LEFT_OUT.badEntry] += 1;
      sources.push(source);
      continue;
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
    const writerCase = kind === PLAN_KINDS.backlog && parsed.blocks.some((block) => WRITER_TITLE.test(block.title)) ? LINK_CASES.unresolved : LINK_CASES.none;
    const entryWriterCase = writerCase === LINK_CASES.unresolved || file.family === FAMILIES.issues ? LINK_CASES.unresolved : LINK_CASES.none;
    sources.push(...revisions.map((revision) => revision.source));
    reportUnfit(source, work.entries, work.unfit, report);
    plans.push({
      name: planNameOf(file.rel), planKey, projectKey: projectKeys[0], state: approved ? 'approved' : 'draft', kind, writerCase,
      source, revisions, blocks: blockRowsOf(revisions, planKey, index), ...effectiveTime(fileRevision, planKey, index),
      entries: work.entries.map((entry) => ({ ...entry, ...entrySourceOf(file, entry, runNames), writerCase: entryWriterCase })),
    });
  }
  report.leftOut[LEFT_OUT.keptOfLeftOut] = keptCopiesOfLeftOut(index, new Set(plans.map((plan) => plan.planKey)), keptCounted);
  for (const plan of plans) {
    for (const revision of plan.revisions) {
      for (const block of revision.blocks.filter((b) => b.gate === null)) {
        report.unfit[UNFIT.noGate] += 1;
        report.listed.push({ section: SECTIONS.unfit, path: revision.source.path, reason: `block ${block.key} has no gate line and takes gate ${DEFAULT_GATE}` });
      }
    }
  }
  const keyed = keyedPlans(plans);
  return { plans: keyed.plans, sources, links: linkWork(keyed.plans, report), written: entryCounts(keyed.plans, keyed.suffixed) };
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

const bodyIdOf = (db, text) => (text === null || text === undefined || text === '' ? null : storeBody(db, text).body_id);

/**
 * Writes the entries of a plan into its file revision, `revisionId`, with the block ids `blockIds`, and returns each
 * written entry as { id, ref, origins }.
 */
function writeEntries(db, plan, projectId, planId, revisionId, blockIds, sourceId, now) {
  const insertEntry = db.prepare(`INSERT INTO entry(project_id, plan_id, block_id, key, original_key, status, decision, kind,
      source, source_ref, severity, size, lens, theme, loc, branch, writer_case, held_case, hold_note, closed_by_case,
      closed_by_note, is_placeholder, keys_json, created_at, import_source_id, source_ordinal)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING entry_id`);
  const insertRevision = db.prepare(`INSERT INTO entry_revision(entry_id, n, title, what_body_id, fix_body_id, evidence_body_id,
      options_body_id, recommendation_body_id, actor, created_at, import_source_id, source_ordinal)
    VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING entry_revision_id`);
  const insertRevisionEntry = db.prepare('INSERT INTO revision_entry(plan_revision_id, entry_revision_id, block_id, position) VALUES (?, ?, ?, ?)');
  const insertFile = db.prepare('INSERT INTO entry_file(entry_id, position, file_path, line_from, line_to) VALUES (?, 1, ?, ?, ?)');
  const insertNote = db.prepare(`INSERT INTO entry_note(entry_id, kind, actor, body_id, created_at, import_source_id, source_ordinal)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);

  return plan.entries.map((entry) => {
    const blockId = blockIds.get(entry.blockKey);
    const caseOf = (note) => (note === null ? LINK_CASES.none : LINK_CASES.unresolved);
    const entryId = insertEntry.get(projectId, planId, blockId, entry.key, entry.originalKey, entry.status, entry.decision, entry.kind,
      entry.source, entry.sourceRef, entry.severity, entry.size, entry.lens, entry.theme, entry.loc, entry.branch, entry.writerCase,
      caseOf(entry.holdNote), entry.holdNote, caseOf(entry.closedNote), entry.closedNote, entry.isPlaceholder, entry.keysJson, now,
      sourceId, entry.line).entry_id;
    const { what, fix, evidence, options, recommendation } = entry.bodies;
    const revisionEntryId = insertRevision.get(entryId, entry.title, bodyIdOf(db, what), bodyIdOf(db, fix), bodyIdOf(db, evidence),
      bodyIdOf(db, options), bodyIdOf(db, recommendation), IMPORT_ACTOR, now, sourceId, entry.line).entry_revision_id;
    insertRevisionEntry.run(revisionId, revisionEntryId, blockId, entry.position);
    if (entry.file !== null) insertFile.run(entryId, entry.file.path, entry.file.lineFrom, entry.file.lineTo);
    for (const note of entry.triage) {
      insertNote.run(entryId, TRIAGE_NOTE, OPERATOR_ACTOR, storeBody(db, note.text).body_id, now, sourceId, lineOf(plan.source.text, note.at));
    }
    return { id: entryId, ref: entryRef(plan.projectKey, entry.key), origins: entry.origins, sourceId };
  });
}

/** Writes one plan with its revisions, blocks, block revisions and entries, and returns its status events and entries. */
function writePlan(db, plan, projectId, sourceIds, now) {
  const blockIds = new Map();
  const insertRevision = db.prepare(`INSERT INTO plan_revision(plan_id, rev, kind, title, goal, is_ordered, suite, sweep,
      preamble_body_id, source_path, source_sha256, file_keys_json, loaded_by, created_at, import_source_id, source_ordinal)
    VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1) RETURNING plan_revision_id`);
  const insertBlock = db.prepare(`INSERT INTO block(plan_id, key, status, created_at, import_source_id, source_ordinal)
    VALUES (?, ?, ?, ?, ?, ?) RETURNING block_id`);
  const insertBlockRevision = db.prepare(`INSERT INTO block_revision(block_id, plan_revision_id, position, title, mode, gate,
      model, effort, test_selector, depends_on, body_id, tail_body_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const planId = db.prepare(`INSERT INTO plan(project_id, name, kind, state, working_path, writer_case, created_at,
      import_source_id, source_ordinal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1) RETURNING plan_id`)
    .get(projectId, plan.name, plan.kind, plan.state, plan.source.path, plan.writerCase, now, sourceIds.get(sourceKey(plan.source))).plan_id;
  const revisionIds = plan.revisions.map((revision, i) => insertRevision
    .get(planId, i + 1, revision.kind, revision.goal, revision.isOrdered, revision.suite, revision.sweep,
      revision.preamble === null ? null : storeBody(db, revision.preamble).body_id, revision.source.path,
      revision.source.sha256, revision.fileKeysJson, IMPORT_ACTOR, now, sourceIds.get(sourceKey(revision.source))).plan_revision_id);

  for (const block of plan.blocks) {
    blockIds.set(block.key, insertBlock.get(planId, block.key, block.status, now, sourceIds.get(sourceKey(block.source)), block.line).block_id);
  }
  plan.revisions.forEach((revision, i) => revision.blocks.forEach((block, position) => {
    insertBlockRevision.run(blockIds.get(block.key), revisionIds[i], position + 1, block.title, block.mode, block.gate ?? DEFAULT_GATE,
      block.model, block.effort, block.testSelector, block.dependsOn, storeBody(db, block.body).body_id, bodyIdOf(db, block.tail));
  }));
  const entries = writeEntries(db, plan, projectId, planId, revisionIds.at(-1), blockIds, sourceIds.get(sourceKey(plan.source)), now);
  return {
    events: [
      { table: 'plan', id: planId, field: 'state', value: plan.state, effectiveAt: plan.effectiveAt, note: plan.note },
      ...plan.blocks.map((block) => ({
        table: 'block', id: blockIds.get(block.key), field: 'status', value: block.status, effectiveAt: block.effectiveAt, note: block.note,
      })),
    ],
    entries: entries.map((entry) => ({ ...entry, effectiveAt: plan.effectiveAt, note: plan.note })),
  };
}

/**
 * Writes the entry_origin rows of the written entries once every plan is written, since an origin may name a plan read
 * later: `linked` to the block of a `<plan path>#<block id>` value whose plan the store holds for that path, else `none`.
 */
function writeOrigins(db, entries, now) {
  const insert = db.prepare(`INSERT INTO entry_origin(entry_id, block_id, origin_case, origin_text, created_at, import_source_id,
      source_ordinal) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const findBlock = db.prepare('SELECT block_id FROM block WHERE plan_id = ? AND key = ?');
  for (const entry of entries) {
    for (const origin of entry.origins) {
      const plan = origin.planPath === null ? null : heldPlanOf(db, origin.planPath);
      const block = plan === null ? undefined : findBlock.get(plan.plan_id, origin.blockKey);
      const linked = block !== undefined;
      insert.run(entry.id, linked ? block.block_id : null, linked ? LINK_CASES.linked : LINK_CASES.none, linked ? null : origin.text,
        now, entry.sourceId, origin.line);
    }
  }
}

/** One status_event per covered entry field whose value is not null, with the effective time of the entry's plan. */
function entryEvents(db, entries) {
  const fields = db.prepare("SELECT field FROM covered_field WHERE subject_table = 'entry' ORDER BY field").all().map((row) => row.field);
  const select = db.prepare('SELECT * FROM entry WHERE entry_id = ?');
  return entries.flatMap((entry) => {
    const row = select.get(entry.id);
    return fields.filter((field) => row[field] !== null).map((field) => ({
      table: 'entry', id: entry.id, field, value: String(row[field]), effectiveAt: entry.effectiveAt, note: entry.note,
    }));
  });
}

/**
 * The plan bus phase, inside withWrite: it refuses a store whose `held` count of HELD_TABLES, read in the same
 * transaction, is not zero, then writes the projects, the import sources, the plans with their entries, the entry
 * origins and the entry links, and returns the rows written per table and the status events of the history step.
 */
function writePlanBus(db, work, held, now) {
  const before = countRows(db, PLAN_BUS_TABLES);
  const events = [];
  const entries = [];

  if (HELD_TABLES.some((table) => held[table] > 0)) {
    const counts = HELD_TABLES.map((table) => `${table} rows: ${held[table]}`).join(', ');
    throw new StoreError(STORE_ERRORS.badInput, `Import fills only a store whose ${joinNames(HELD_TABLES)} tables are empty, and this store holds ${counts}. ${recreateStep(work.storePath)}`);
  }
  const projectIds = writeProjects(db, work.projectKeys, work.projects, now);
  const sourceIds = writeSources(db, work.sources, now);
  for (const plan of work.plans) {
    const written = writePlan(db, plan, projectIds.get(folded(plan.projectKey)), sourceIds, now);
    events.push(...written.events);
    entries.push(...written.entries);
  }
  const entryIds = new Map(entries.map((entry) => [entry.ref, entry.id]));
  const insertLink = db.prepare('INSERT INTO entry_link(from_entry_id, to_entry_id, kind) VALUES (?, ?, ?)');
  writeOrigins(db, entries, now);
  for (const link of work.links) insertLink.run(entryIds.get(link.from), entryIds.get(link.to), link.kind);
  events.push(...entryEvents(db, entries));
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
 * It reads the map, projects.json, the record index and every plan bus file before the plan bus phase, which writes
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
    unfit: Object.fromEntries(Object.values(UNFIT).map((kind) => [kind, 0])),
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
    report.written = { ...planBus.written, ...work.written };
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
    ...counts(SECTIONS.unfit, report.unfit),
    ...listed(SECTIONS.unfit),
    ...report.ingest.map((line) => `${SECTIONS.ingest}: ${line}`),
  ];
}
