// tools/store-import.mjs: the import of a state root that the file-based tools wrote into a store that holds no plan,
// no run and no import_source row. store-admin.mjs runs it as its verb import, which an operator runs and no agent does.
// It also holds the ledger load, which the ledger pass of foldRoot in store-fold.mjs runs, the entry load, which the
// entry pass of store-fold.mjs runs, and the round load and the notes load, which the round pass of store-fold.mjs runs.
//
//   import { importStore, importReport, loadLedgerFolder, loadEntryFiles, loadRoundFiles, loadNotesFolder } from './store-import.mjs'
//
// The import reads every file of the plan bus phase, the run folder phase and the ledger phase before its first write,
// then writes in this order: the plan bus phase in one transaction, the ingest phase through ingestStore of
// store-admin.mjs, the run folder phase in one transaction, the ledger phase in one transaction, and the history step in
// one transaction. On `dev` a store is created again whenever
// the schema or the importer changes, so no import matches a file to a row an earlier import made, and a failure after
// the first commit asks for a new store. The ledger load matches the records of a state folder's ledger files to the
// rows an earlier import or load wrote, through the parsers and inserts of the ledger phase. The entry load matches the
// entries of each entry file of a store root to the rows of the file's plan, through the parsers and inserts of the plan
// bus phase, one transaction per file, then marks gone the entries of each plan whose file left or holds no fix block,
// one transaction per plan, after a first check that writes nothing when a plan row lies outside the root. The round
// load matches the round files of one launch folder, and the notes load the files of one notes folder, to the documents
// an earlier import or load wrote, through the shared writer writeRunDocument of the run folder phase, in one
// transaction.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  KEBAB_RE, blockTitle, fenceState, fileHead, frontmatterFence, headRefusal, parseBlocks, parseFileKeys, validate,
  withoutBom,
} from './plan-block.mjs';
import { PARKED_WITH, WRITER_TITLE, isPlaceholderLine } from './plan-edit.mjs';
import { cutSlug, hashedSlug } from '../workflows/shared/slug.mjs';
import { STORE_FILE as PROJECTS_FILE, projectName, readStore as readProjects, savedKey } from './project-settings.mjs';
// store-admin.mjs imports this module back, so no top-level line here reads one of its bindings.
import {
  FOLDS_CASE, IMPORT_MAP_FILE, canonicalOrResolved, folded, heldPlanOf, hostConfigDir, ingestStore, keyForm, lastSegment, mapMatch,
  openCheckedStore, planPathKey, readImportMap, runProject, skippedState, storePathOf,
} from './store-admin.mjs';
import { STORE_ERRORS, STORE_SCHEMA, StoreError, asBusyError, storeBody, withWrite } from './store-db.mjs';
import { canonicalPath } from './store-mode.mjs';
// store-plan.mjs imports this module back, so no top-level line here reads one of its bindings.
import { STORE_SOURCE, addEvent, canonicalPathOf } from './store-plan.mjs';
import {
  DEVELOP_ENGINE, DEVELOP_ROLE, MAIN_UNIT, REFINE_ENGINE, UNIT_KINDS, developUnitBlocks, findRuntimeRuns, isAbsolutePath, isObject, isText, pathUnder,
  readRuntimeRecord, runIdOfKey, slashed,
} from './store-runtime.mjs';

// Raised whenever the rows that the import derives from the same files change, so each import_source row names it.
const IMPORTER_VERSION = 'import-1';
const PHASES = Object.freeze({ planBus: 'plan bus', ingest: 'ingest', runFolder: 'run folder', ledger: 'ledger', history: 'history' });
const READ_KINDS = Object.freeze({
  planFile: 'plan file', backlogFile: 'backlog file', issueFile: 'audit issue file', keptCopy: 'kept copy',
  projects: PROJECTS_FILE, map: 'import map', record: 'runtime record in the record index',
  stateFolder: 'state folder', launchPlace: 'launch place', notesFolder: 'notes folder',
});
// The family of a plan bus file, named by the folder that holds it.
export const FAMILIES = Object.freeze({ plans: 'plans', backlog: 'backlog', issues: 'issues' });
const FAMILY_READ_KINDS = Object.freeze({
  [FAMILIES.plans]: READ_KINDS.planFile, [FAMILIES.backlog]: READ_KINDS.backlogFile, [FAMILIES.issues]: READ_KINDS.issueFile,
});
export const PLAN_KINDS = Object.freeze({ authored: 'authored', backlog: 'backlog', auditIssues: 'audit-issues', handInventory: 'hand-inventory' });
export const LEFT_OUT = Object.freeze({
  scratch: 'in a scratch folder', link: 'a link the import does not follow', noBlock: 'no plan block', refused: 'the parser refuses it',
  badEntry: 'an entry with no decision line or no What text', runFolder: 'audit issue file with no plan block, left for the run folder phase',
  noProject: 'no project', manyProjects: 'records of two or more projects', keptOfLeftOut: 'kept copy of a plan left out',
  keptNoBlock: 'kept copy with no plan block', keptFix: 'kept copy that holds a fix block',
  keptRefused: 'kept copy the parser refuses', keptShared: 'kept copy of a launch that names two or more plans of its name',
  runsFile: 'file directly in runs/', runScratch: 'scratch folder in a run folder',
  runScripts: 'scripts folder in a state or launch folder', runLink: 'link or other entry that is no file or folder, in a run folder',
  noRunFolder: 'state folder with no run and no project', badLaunch: 'launch folder whose number is no safe integer',
  noRunNotes: 'notes folder with no run and no project', inputMissing: 'launch input file that is missing',
  inputSameName: 'launch input whose base name another input of its launch holds',
  inputUnheld: 'file of a launch plan path that is no launch input and no plan the store holds',
  inputNoRun: 'file of a launch plan path that only records with no workflow run name',
  notText: 'run folder file or launch input that is no UTF-8 text',
});
const UNFIT = Object.freeze({
  noGate: 'block with no gate line', goallessSweep: 'plan file that plan-block refuses for a goal-coverage sweep with no goal',
  noMarker: 'line under no marker', otherLabel: 'line with a label that is no marker',
  repeated: 'repeated marker whose text no row holds', absoluteFile: 'entry file path that is absolute',
  noTarget: 'link id that names no entry', manyTargets: 'link id that two or more entries hold',
  otherFile: 'run folder file of no form, kept as a document of kind other',
  ledgerForm: 'ledger line or section of no form', repeatedRecord: 'ledger record whose content key a row of its run holds',
  retiredNoLaunch: 'retired mark that names a launch its run lacks',
});
export const UNLINKED_UNITS = 'develop unit with no unit_block row whose record names a held plan';
const DUP_KEYS = 'key with a -dup-<n> suffix';
export const MTIME_NOTE = "effective time from the file's modification time";
export const SECTIONS = Object.freeze({
  read: 'read', written: 'written', leftOut: 'left out', unfit: 'unfit', pair: 'pair', rule: 'rule', link: 'link', ingest: 'ingest',
});
// The pair triggers of tools/store-schema.sql a row of the run folder phase may break, so the phase checks the pair first.
const PAIR_TRIGGERS = Object.freeze({ unitBlock: 'unit_block_project_insert', launchPlan: 'launch_plan_project_insert' });
// The tables the plan bus phase writes, in the order the report counts them.
const PLAN_BUS_TABLES = [
  'project', 'document_body', 'import_source', 'plan', 'plan_revision', 'block', 'block_revision', 'entry', 'entry_revision',
  'revision_entry', 'entry_file', 'entry_origin', 'entry_link', 'entry_note',
];
// A store that holds a row of one of these was filled before, and import fills only a new one. Beside import, only the
// ledger load, the round load and the notes load, into a store that holds a run, and the entry load write import_source,
// so it marks a store whose import wrote no plan and no run.
const HELD_TABLES = ['plan', 'run', 'import_source'];
// The file keys a plan_revision column holds. file_keys_json keeps every other one.
const COLUMN_FILE_KEYS = ['goal', 'ordered', 'suite', 'sweep'];
export const PLANS_FOLDER = 'plans';
export const BACKLOG_FOLDER = 'backlog';
export const RUNS_FOLDER = 'runs';
const ISSUES_FOLDER = 'issues';
const SCRATCH_FOLDER = 'scratch';
export const PLAN_EXTENSION = '.md';
// launch.mjs --keep copies a plan into this folder of its launch under the plan's own base name.
const KEPT_FOLDER = 'kept';
export const FIX_MODE = 'fix';
const DEFAULT_GATE = 'green';
export const FILE_PLAN_SOURCE = 'file';
export const DEFAULT_STATUS = 'todo';
// plan-entry.mjs reads an entry with no status line as open.
const DEFAULT_ENTRY_STATUS = 'open';
export const IMPORT_ACTOR = 'import';
export const OPERATOR_ACTOR = 'operator';
const LINK_CASES = Object.freeze({ linked: 'linked', none: 'none', unresolved: 'unresolved' });
const FRONTMATTER_KEY_RE = /^([^\s:#][^:]*):[ \t]*(.*)$/;
// The report line of a refused file starts with its path, so validate's messages name the file this way.
const VALIDATE_LABEL = 'this file';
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
const ORIGIN_INSERT = `INSERT INTO entry_origin(entry_id, block_id, origin_case, origin_text, created_at, import_source_id, source_ordinal)
  VALUES (?, ?, ?, ?, ?, ?, ?)`;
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

// ---- run folder phase constants
const NOTES_FOLDER_RE = /-notes(-|$)/;
export const LAUNCH_FOLDER_RE = /^launch-(\d+)$/;
const SCRIPTS_FOLDER = 'scripts';
// tools/plan-edit.mjs names a pass `<id>-plus-<k>`.
const PASS_SLUG_RE = /-plus-\d+$/;
// The develop engine named a round file by the first 60 characters of the slug before commit 7513539.
const CUT_SLUG_LENGTH = 60;
const KEPT_KIND = 'kept copy';
const PULLED_KIND = 'pulled-list';
// How a round-scope form finds its unit: by a slug, the unit main, an audit review file's unit part, or none for a file
// of the launch.
const UNIT_FORMS = Object.freeze({ slug: 'slug', main: 'main', audit: 'audit', launch: 'launch' });
// The forms of a round-scope file by its path below its launch place, tried in order. A `round` group is a round, and a
// `lens` group the document's part.
const ROUND_FORMS = [
  { re: /^gate\/quality-review-(?<slug>[^/]+)-r(?<round>\d+)\.md$/, kind: 'quality-review', unit: UNIT_FORMS.slug },
  { re: /^acceptance-review-r(?<round>\d+)\.md$/, kind: 'investigate-acceptance', unit: UNIT_FORMS.main },
  { re: /^acceptance-review-(?<slug>[^/]+)-r(?<round>\d+)\.md$/, kind: 'acceptance-review', unit: UNIT_FORMS.slug },
  { re: /^risk-(?<slug>[^/]+)-r(?<round>\d+)\.md$/, kind: 'risk', unit: UNIT_FORMS.slug },
  { re: /^commit-(?<slug>[^/]+)\.txt$/, kind: 'commit-message', unit: UNIT_FORMS.slug },
  { re: /^PULLED-(?<slug>[^/]+)\.md$/, kind: PULLED_KIND, unit: UNIT_FORMS.slug },
  { re: /^SWEEP\.md$/, kind: 'sweep-report', unit: UNIT_FORMS.launch },
  { re: /^plan-critique-(?<round>\d+)\.md$/, kind: 'critique', unit: UNIT_FORMS.main },
  { re: /^plan-read-(?<round>\d+)\.md$/, kind: 'plan-read', unit: UNIT_FORMS.main },
  { re: /^plan-save-(?<round>\d+)\.txt$/, kind: 'save-output', unit: UNIT_FORMS.main },
  { re: /^investigations\/i(?<round>\d+)\.md$/, kind: 'investigation', unit: UNIT_FORMS.main },
  { re: /^decision-r(?<round>\d+)\.md$/, kind: 'decision', unit: UNIT_FORMS.main },
  { re: /^decision-review-r(?<round>\d+)(?:-(?<lens>[^/]+))?\.md$/, kind: 'decide-review', unit: UNIT_FORMS.main },
  { re: /^decision\.md$/, kind: 'decision', unit: UNIT_FORMS.main },
  { re: /^review\.md$/, kind: 'decide-review', unit: UNIT_FORMS.main },
  { re: /^DETERMINATION\.md$/, kind: 'determination', unit: UNIT_FORMS.main },
  { re: /^candidates\/(?<lens>[^/]+)\.md$/, kind: 'candidates', unit: UNIT_FORMS.main },
  { re: /^lenses\/(?<lens>[^/]+)\.md$/, kind: 'lens-report', unit: UNIT_FORMS.main },
  { re: /^variations\/(?<lens>[^/]+)\/.+$/, kind: 'variation', unit: UNIT_FORMS.main },
  // fileSafe of the audit engine writes no `-`, so the first `-` ends the unit part.
  { re: /^reviews\/(?<unitPart>[^/-]+)-(?<lensPart>[^/]+)\.md$/, kind: 'audit-review', unit: UNIT_FORMS.audit },
];
const KEPT_FORM_RE = /^kept\/[^/]+$/;
// The ledger and question files, by their path below the state folder, which the run folder phase keeps only as sources
// and the ledger phase reads into rows of `table`. A `slug` group names the file in its rows' content keys.
const DOMAINS = Object.freeze({ develop: 'develop', refine: 'refine' });
const LEDGER_FILES = [
  { re: /^gate\/DISMISSED-(?<slug>[^/]+)\.md$/, table: 'dismissal', domain: DOMAINS.develop },
  { re: /^DISMISSED-PLAN\.md$/, table: 'dismissal', domain: DOMAINS.refine },
  { re: /^AMENDED-(?<slug>[^/]+)\.md$/, table: 'amendment' },
  { re: /^DECISIONS\.md$/, table: 'decision' },
  { re: /^(?:NEEDS-USER|question-(?<slug>[^/]+))\.md$/, table: 'question' },
];
const ISSUE_FORM_RE = /^issues\/[^/]+\.md$/;
// The run-scope forms by their path below the state folder, tried in order. A `lens` group is the document's part.
const RUN_FORMS = [
  { re: /^proposals\/(?<lens>[^/]+)\.md$/, kind: 'proposals' },
  { re: /^(?:manifest|args|units|lens)\.json$/, kind: 'audit-input' },
  { re: /^(?:DISQUALIFIED|SEARCHED)\.md$/, kind: 'investigate-ledger' },
  { re: /^docs\/./, kind: 'docs-capture' },
  { re: /^(?:OBS-[^/]+|OBSERVATIONS)\.md$/, kind: 'observation' },
  { re: /^(?:workflow-notes|notes)\/./, kind: 'notes' },
  { re: /^parked-[^/]+-reviews\/./, kind: 'legacy-parked-review' },
  { re: /^parked-[^/]+\.patch$/, kind: 'legacy-park-patch' },
  { re: /^develop-result\.json$/, kind: 'saved-return' },
  { re: /^gate\/[^/]+\.txt$/, kind: 'gate-text' },
];
const DOC_KINDS = Object.freeze({ issueFile: 'issue-file', other: 'other', surveyDigest: 'survey-digest', surveyAnswers: 'survey-answers', notes: 'notes', launchInput: 'launch-input' });
const SURVEY_DIGEST_FILE = 'SURVEY.md';
const SURVEY_ANSWER_RE = /^Q\d+:/m;
// The file kinds that name the engine of a launch the run folder phase makes.
const ENGINE_KINDS = Object.freeze({
  'develop-cycle': ['quality-review', 'acceptance-review', 'risk', 'commit-message', PULLED_KIND, 'sweep-report'],
  'refine-cycle': ['critique', 'plan-read', 'save-output', KEPT_KIND],
  audit: ['audit-review', 'candidates'],
  'decide-cycle': ['investigation', 'decision', 'decide-review', 'lens-report'],
  'brainstorm-cycle': ['variation'],
  'investigate-cycle': ['determination', 'investigate-acceptance'],
});
// The role of the agent call that writes a document of each develop and refine round kind but the commit message, in the
// unit and round of the document. A pulled list sits at unit scope and is written in its unit's round 1. The commit
// message names no round, and a round kind of another engine maps to no role, so neither takes a call.
const DOCUMENT_CALL_ROLES = new Map([
  ['quality-review', 'quality'], ['acceptance-review', 'acceptance'], ['risk', DEVELOP_ROLE], [PULLED_KIND, DEVELOP_ROLE],
  ['sweep-report', 'sweep'], ['critique', 'critic'], ['plan-read', 'critic'], ['save-output', 'editor'],
]);
const PULLED_ROUND = 1;
const ALL_DOC_KINDS = [...new Set([...ROUND_FORMS, ...RUN_FORMS].map((form) => form.kind).concat(Object.values(DOC_KINDS)))];
const FORMATS = ['md', 'json', 'txt', 'patch'];
const DEFAULT_FORMAT = 'text';
const SCOPES = Object.freeze({ round: 'round', unit: 'unit', launch: 'launch', run: 'run', project: 'project' });
const RUN_FOLDER_WRITTEN = Object.freeze({
  run: 'run from a state folder', launch: 'launch from a launch place', unit: 'unit from a round file', round: 'round from a round file',
  unitBlock: 'unit_block from a round file', source: 'import_source from the run folder phase', seq: 'document with seq above 0',
  planKept: 'launch_plan read from the kept copy', planNewest: 'launch_plan read from the newest revision', input: 'launch_input',
});
export const IMPORTED_CASE = 'imported';
const REVIEW_ROLE = 'review';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const safeTime = (value) => (Number.isSafeInteger(value) ? value : null);
const isFile = (file) => existsSync(file) && statSync(file).isFile();
const isFolder = (folder) => existsSync(folder) && statSync(folder).isDirectory();
const lineOf = (text, index) => text.slice(0, index).split('\n').length;
export const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sourceKey = (source) => `${source.path}\n${source.sha256}`;
const entryRef = (projectKey, key) => `${folded(projectKey)}\n${key}`;
const planNameOf = (rel) => rel.slice(0, -PLAN_EXTENSION.length);
export const joinNames = (names) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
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
 * store-runtime.mjs resolves one: `named` holds the planPathKey of each path, `spellings` each path as the args spell
 * it, and `launchPlan` is the planPathKey of `args.planPath`, which `launchPlanPath` holds as spelled.
 */
function namedPlanPaths(args) {
  const root = isText(args?.root) ? slashed(args.root) : null;
  const rows = Array.isArray(args?.plans) ? args.plans.filter(isObject) : [];
  const members = rows.flatMap((row) => (Array.isArray(row.blocks) ? row.blocks.filter(isObject) : []));
  const launchPlanPath = isText(args?.planPath) ? pathUnder(root, args.planPath) : null;
  const launchPlan = launchPlanPath === null ? null : planPathKey(launchPlanPath);
  const spellings = [...new Set([...rows, ...members].filter((row) => isText(row.planPath))
    .map((row) => pathUnder(root, row.planPath)).concat(launchPlanPath ?? []))];
  return { named: new Set(spellings.map(planPathKey)), spellings, launchPlan, launchPlanPath };
}

/**
 * The record index: each runtime run under `configDir` whose record ingest would not skip and that has no fault, with
 * its runtime id, run key, engine name, start and end time, project, the plan paths its args name, by planPathKey and as
 * spelled, its args.planPath, the path of the kept copy of that plan in its launch folder, and the planPathKey of its
 * args.notes.dir.
 */
function recordIndex(configDir, rootPath, projects, map) {
  const index = [];
  const canonicalRoot = canonicalOrResolved(rootPath);
  for (const entry of findRuntimeRuns(configDir)) {
    const head = readRuntimeRecord(entry);
    if (skippedState(head, rootPath, canonicalRoot) !== null || head.faults.length > 0) continue;
    const args = isObject(head.record.args) ? head.record.args : null;
    const runKey = lastSegment(head.tie.stateDir);
    const { named, spellings, launchPlan, launchPlanPath } = namedPlanPaths(args);
    const launchDir = head.tie.launchDir !== null && isAbsolutePath(head.tie.launchDir) ? head.tie.launchDir : null;
    // notesArg of workflows/shared/exit-survey.mjs takes only an absolute dir, after a trim.
    const notesDir = isObject(args?.notes) && isText(args.notes.dir) ? slashed(args.notes.dir.trim()) : null;
    index.push({
      wfId: head.id,
      runKey,
      engine: head.record.workflowName,
      startTime: safeTime(head.record.startTime),
      endTime: safeTime(Date.parse(head.record.timestamp)),
      project: runProject(runKey, args, projects, map),
      planPaths: named,
      planSpellings: spellings,
      launchPlan,
      launchPlanPath,
      keptFile: launchDir === null || launchPlan === null ? null : `${launchDir}/${KEPT_FOLDER}/${path.posix.basename(launchPlanPath)}`,
      notesDir: notesDir !== null && isAbsolutePath(notesDir) ? planPathKey(notesDir) : null,
    });
  }
  return index;
}

const isScratchFolder = (name) => folded(name) === SCRATCH_FOLDER;
const isPlanFileName = (name) => name.endsWith(PLAN_EXTENSION);

/** Whether `below`, a path below `<root>/plans/` in forward slashes, names a file that planFiles reads as a plan. */
export function isPlanFileBelowPlans(below) {
  const segments = below.split('/');
  return isPlanFileName(segments.at(-1)) && !segments.slice(0, -1).some(isScratchFolder);
}

/** The plan name the import gives the plan file `below`, a path below `<root>/plans/` in forward slashes. */
export const planNameBelowPlans = (below) => planNameOf(`${PLANS_FOLDER}/${below}`);

/**
 * The files under <root>/plans/ whose name ends in `.md` in that case, so no two files give one plan name, as sorted
 * paths below the root, apart from those in a scratch folder, and the links outside a scratch folder, which the walk
 * does not follow, since a link to a folder above it would never end.
 */
export function planFiles(rootPath) {
  const files = [];
  const links = [];
  let inScratch = 0;
  const walk = (rel, scratch) => {
    for (const dirent of readdirSync(`${rootPath}/${rel}`, { withFileTypes: true })) {
      const child = `${rel}/${dirent.name}`;
      if (dirent.isDirectory()) walk(child, scratch || isScratchFolder(dirent.name));
      else if (dirent.isSymbolicLink() && !scratch) links.push(child);
      else if (!dirent.isFile() || !isPlanFileName(dirent.name)) continue;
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
  const fence = frontmatterFence(withoutBom(text));
  const keys = {};

  if (fence === null) return null;
  for (const line of fence.lines) {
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

/** The `synced:` file key of parsed file keys in milliseconds, or null when it is absent or Date.parse cannot read it. */
export const syncedOf = (fileKeys) => safeTime(Date.parse(fileKeys.values.synced));

/**
 * The values of one plan_revision and its block_revision rows, from a parsed plan text of kind `kind`. `source` is
 * { path, text, sha256, mtime } and `parsed` is { fileKeys, blocks } with one block or more.
 */
export function revisionOf(source, parsed, kind) {
  const head = fileHead(parsed.blocks, parsed.fileKeys);
  return {
    kind,
    source,
    goal: head.goal,
    isOrdered: head.ordered ? 1 : 0,
    suite: head.suite,
    sweep: head.sweep,
    headRefusal: headRefusal(head, VALIDATE_LABEL),
    preamble: source.text.slice(0, parsed.blocks[0].start) || null,
    fileKeysJson: fileKeysJson(source.text, parsed.fileKeys),
    synced: syncedOf(parsed.fileKeys),
    blocks: parsed.blocks.map((block) => ({
      key: block.id,
      title: blockTitle(block),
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

/**
 * The writer_case of the plan of a plan bus file of `family` with `blocks`, unresolved for a backlog file one of whose
 * block titles fits WRITER_TITLE, and that of its entries, also unresolved for an audit issue file.
 */
function writerCasesOf(family, blocks) {
  const plan = family === FAMILIES.backlog && blocks.some((block) => WRITER_TITLE.test(block.title)) ? LINK_CASES.unresolved : LINK_CASES.none;
  return { plan, entry: plan === LINK_CASES.unresolved || family === FAMILIES.issues ? LINK_CASES.unresolved : LINK_CASES.none };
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

/** The key an entry of heading id `id` takes: the id when `isHeld` says no row holds it, else `<id>-dup-<n>` with the smallest free n from 2. */
function freeKey(id, isHeld) {
  let n = FIRST_DUP;
  if (!isHeld(id)) return id;
  while (isHeld(`${id}${DUP_SUFFIX}${n}`)) n += 1;
  return `${id}${DUP_SUFFIX}${n}`;
}

/** The entries of `plans` with the key each gets in its project, in the order of `plans`, and the count of suffixed keys. */
function keyedPlans(plans) {
  const held = new Map();
  const keyed = plans.map((plan) => {
    const keys = held.get(folded(plan.projectKey)) ?? new Set();
    held.set(folded(plan.projectKey), keys);
    return {
      ...plan,
      entries: plan.entries.map((entry) => {
        const key = freeKey(entry.id, (candidate) => keys.has(candidate));
        keys.add(key);
        return { ...entry, key, originalKey: key === entry.id ? null : entry.id };
      }),
    };
  });
  return { plans: keyed, suffixed: keyed.flatMap((plan) => plan.entries).filter((entry) => entry.originalKey !== null).length };
}

/**
 * The entry links of `plans` as { from, to, kind } entry refs, once each, by the entry load's rule: an id links the one
 * entry of its project whose heading id, its original_key, else its key, is the id. It lists in `report` each id that
 * names no entry and each id that two or more entries hold, which give no link.
 */
function linkWork(plans, report) {
  const holders = new Map();
  const links = new Map();
  const list = (plan, entry, link, kind) => {
    report.unfit[kind] += 1;
    report.listed.push({ section: SECTIONS.unfit, path: plan.source.path, reason: `entry ${entry.id}: ${link.kind} ${link.id}: ${kind}` });
  };

  // An entry's id is its heading id, since keyedPlans keeps the id as original_key when it suffixes the key.
  for (const plan of plans) {
    for (const entry of plan.entries) {
      const heading = entryRef(plan.projectKey, entry.id);
      holders.set(heading, [...(holders.get(heading) ?? []), entryRef(plan.projectKey, entry.key)]);
    }
  }
  for (const plan of plans) {
    for (const entry of plan.entries) {
      for (const link of entry.links) {
        const from = entryRef(plan.projectKey, entry.key);
        const targets = holders.get(entryRef(plan.projectKey, link.id)) ?? [];
        if (targets.length !== 1) {
          list(plan, entry, link, targets.length === 0 ? UNFIT.noTarget : UNFIT.manyTargets);
          continue;
        }
        links.set(`${from}\n${targets[0]}\n${link.kind}`, { from, to: targets[0], kind: link.kind });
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
    const planKey = planPathKey(source.path);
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
    const writer = writerCasesOf(file.family, parsed.blocks);
    sources.push(...revisions.map((revision) => revision.source));
    reportUnfit(source, work.entries, work.unfit, report);
    plans.push({
      name: planNameOf(file.rel), planKey, projectKey: projectKeys[0], state: approved ? 'approved' : 'draft', kind, writerCase: writer.plan,
      source, revisions, blocks: blockRowsOf(revisions, planKey, index), ...effectiveTime(fileRevision, planKey, index),
      entries: work.entries.map((entry) => ({ ...entry, ...entrySourceOf(file, entry, runNames), writerCase: writer.entry })),
    });
  }
  report.leftOut[LEFT_OUT.keptOfLeftOut] = keptCopiesOfLeftOut(index, new Set(plans.map((plan) => plan.planKey)), keptCounted);
  for (const plan of plans) {
    for (const revision of plan.revisions) {
      for (const block of revision.blocks.filter((b) => b.gate === null)) {
        report.unfit[UNFIT.noGate] += 1;
        report.listed.push({ section: SECTIONS.unfit, path: revision.source.path, reason: `block ${block.key} has no gate line and takes gate ${DEFAULT_GATE}` });
      }
      if (revision.headRefusal !== null) {
        report.unfit[UNFIT.goallessSweep] += 1;
        report.listed.push({ section: SECTIONS.unfit, path: revision.source.path, reason: revision.headRefusal });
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
export function writeProjects(db, keys, projects, now) {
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

/** The statements that write an entry of a plan bus file, its revisions, its file path, its triage notes and its plan revisions. */
function entryStatements(db) {
  return {
    entry: db.prepare(`INSERT INTO entry(project_id, plan_id, block_id, key, original_key, status, decision, kind,
        source, source_ref, severity, size, lens, theme, loc, branch, writer_case, held_case, hold_note, closed_by_case,
        closed_by_note, is_placeholder, keys_json, created_at, import_source_id, source_ordinal)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING entry_id`),
    revision: db.prepare(`INSERT INTO entry_revision(entry_id, n, title, what_body_id, fix_body_id, evidence_body_id,
        options_body_id, recommendation_body_id, actor, created_at, import_source_id, source_ordinal)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING entry_revision_id`),
    revisionEntry: db.prepare('INSERT INTO revision_entry(plan_revision_id, entry_revision_id, block_id, position) VALUES (?, ?, ?, ?)'),
    file: db.prepare('INSERT INTO entry_file(entry_id, position, file_path, line_from, line_to) VALUES (?, 1, ?, ?, ?)'),
    note: db.prepare(`INSERT INTO entry_note(entry_id, kind, actor, body_id, created_at, import_source_id, source_ordinal)
      VALUES (?, ?, ?, ?, ?, ?, ?)`),
  };
}

/** Inserts revision `n` of an entry from the title and texts of `entry`, and returns its id. */
function insertEntryRevision(db, sql, entryId, n, entry, { actor, sourceId, now }) {
  const { what, fix, evidence, options, recommendation } = entry.bodies;
  return sql.revision.get(entryId, n, entry.title, bodyIdOf(db, what), bodyIdOf(db, fix), bodyIdOf(db, evidence), bodyIdOf(db, options),
    bodyIdOf(db, recommendation), actor, now, sourceId, entry.line).entry_revision_id;
}

/** Inserts one triage note of the actor operator per triage text of an entry of the file text `text`. */
function insertTriage(db, sql, entryId, triage, { text, sourceId, now }) {
  for (const note of triage) sql.note.run(entryId, TRIAGE_NOTE, OPERATOR_ACTOR, storeBody(db, note.text).body_id, now, sourceId, lineOf(text, note.at));
}

/**
 * Inserts one entry of a plan bus file, which holds its key, originalKey, source, sourceRef and writerCase beside the
 * values of entryOf, with revision 1 by `actor`, its file path and its triage notes, and returns { entryId, revisionId }.
 */
function insertEntry(db, sql, entry, { projectId, planId, blockId, actor, text, sourceId, now }) {
  const caseOf = (note) => (note === null ? LINK_CASES.none : LINK_CASES.unresolved);
  const entryId = sql.entry.get(projectId, planId, blockId, entry.key, entry.originalKey, entry.status, entry.decision, entry.kind,
    entry.source, entry.sourceRef, entry.severity, entry.size, entry.lens, entry.theme, entry.loc, entry.branch, entry.writerCase,
    caseOf(entry.holdNote), entry.holdNote, caseOf(entry.closedNote), entry.closedNote, entry.isPlaceholder, entry.keysJson, now,
    sourceId, entry.line).entry_id;
  const revisionId = insertEntryRevision(db, sql, entryId, 1, entry, { actor, sourceId, now });

  if (entry.file !== null) sql.file.run(entryId, entry.file.path, entry.file.lineFrom, entry.file.lineTo);
  insertTriage(db, sql, entryId, entry.triage, { text, sourceId, now });
  return { entryId, revisionId };
}

/**
 * Writes the entries of a plan into its file revision, `revisionId`, with the block ids `blockIds`, and returns each
 * written entry as { id, ref, origins }.
 */
function writeEntries(db, plan, projectId, planId, revisionId, blockIds, sourceId, now) {
  const sql = entryStatements(db);
  return plan.entries.map((entry) => {
    const blockId = blockIds.get(entry.blockKey);
    const written = insertEntry(db, sql, entry, { projectId, planId, blockId, actor: IMPORT_ACTOR, text: plan.source.text, sourceId, now });
    sql.revisionEntry.run(revisionId, written.revisionId, blockId, entry.position);
    return { id: written.entryId, ref: entryRef(plan.projectKey, entry.key), origins: entry.origins, sourceId };
  });
}

/**
 * Inserts the plan_revision row of a revision that revisionOf gives, as revision `rev` of the plan, and returns its id.
 * Its source_path is `revision.source.path`, and a revision with no `sourceId` holds no import_source row.
 */
export function insertPlanRevision(db, { planId, rev, revision, loadedBy, sourceId = null, now }) {
  return db.prepare(`INSERT INTO plan_revision(plan_id, rev, kind, title, goal, is_ordered, suite, sweep, preamble_body_id,
      source_path, source_sha256, source_body_id, file_keys_json, loaded_by, created_at, import_source_id, source_ordinal)
    VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING plan_revision_id`)
    .get(planId, rev, revision.kind, revision.goal, revision.isOrdered, revision.suite, revision.sweep,
      revision.preamble === null ? null : storeBody(db, revision.preamble).body_id, revision.source.path,
      revision.source.sha256, storeBody(db, revision.source.text).body_id, revision.fileKeysJson, loadedBy, now, sourceId,
      sourceId === null ? null : 1).plan_revision_id;
}

/** Inserts one block_revision row per block of a revision that revisionOf gives, each block's id read from `blockIds` by key. */
export function insertBlockRevisions(db, revisionId, blocks, blockIds) {
  const insert = db.prepare(`INSERT INTO block_revision(block_id, plan_revision_id, position, title, mode, gate, model, effort,
      test_selector, depends_on, body_id, tail_body_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  blocks.forEach((block, position) => {
    insert.run(blockIds.get(block.key), revisionId, position + 1, block.title, block.mode, block.gate ?? DEFAULT_GATE,
      block.model, block.effort, block.testSelector, block.dependsOn, storeBody(db, block.body).body_id, bodyIdOf(db, block.tail));
  });
}

/**
 * Inserts the plan row of source `file` of a plan bus file, whose `source` is the file's text and `synced` its synced:
 * value, and returns its id.
 */
function insertFilePlan(db, { projectId, name, kind, state, source, synced, writerCase, sourceId, now }) {
  return db.prepare(`INSERT INTO plan(project_id, name, kind, state, working_path, source, working_body_id,
      file_synced_at, writer_case, created_at, import_source_id, source_ordinal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    RETURNING plan_id`)
    .get(projectId, name, kind, state, source.path, FILE_PLAN_SOURCE, storeBody(db, source.text).body_id, synced, writerCase, now, sourceId).plan_id;
}

/** Inserts the row of a block { key, status, line } of a plan, read from the source `sourceId`, and returns its id. */
function insertBlockRow(db, planId, block, sourceId, now) {
  return db.prepare(`INSERT INTO block(plan_id, key, status, created_at, import_source_id, source_ordinal)
    VALUES (?, ?, ?, ?, ?, ?) RETURNING block_id`).get(planId, block.key, block.status, now, sourceId, block.line).block_id;
}

/** Writes one plan with its revisions, blocks, block revisions and entries, and returns its status events and entries. */
function writePlan(db, plan, projectId, sourceIds, now) {
  const blockIds = new Map();
  const planId = insertFilePlan(db, {
    projectId, name: plan.name, kind: plan.kind, state: plan.state, source: plan.source, synced: plan.revisions.at(-1).synced,
    writerCase: plan.writerCase, sourceId: sourceIds.get(sourceKey(plan.source)), now,
  });
  const revisionIds = plan.revisions.map((revision, i) => insertPlanRevision(db, {
    planId, rev: i + 1, revision, loadedBy: IMPORT_ACTOR, sourceId: sourceIds.get(sourceKey(revision.source)), now,
  }));

  for (const block of plan.blocks) blockIds.set(block.key, insertBlockRow(db, planId, block, sourceIds.get(sourceKey(block.source)), now));
  plan.revisions.forEach((revision, i) => insertBlockRevisions(db, revisionIds[i], revision.blocks, blockIds));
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
  const insert = db.prepare(ORIGIN_INSERT);
  const findBlock = db.prepare('SELECT block_id FROM block WHERE plan_id = ? AND key = ?');
  for (const entry of entries) {
    for (const origin of entry.origins) insert.run(entry.id, ...originColumns(origin, originBlockOf(db, findBlock, origin)), now, entry.sourceId, origin.line);
  }
}

/** The block of key `<id>` that a `<plan path>#<id>` origin names in the plan heldPlanOf finds for its path, else null. */
function originBlockOf(db, findBlock, origin) {
  const plan = origin.planPath === null ? null : heldPlanOf(db, origin.planPath);
  return plan === null ? null : findBlock.get(plan.plan_id, origin.blockKey)?.block_id ?? null;
}

/** The block_id, origin_case and origin_text of an origin's entry_origin row: linked to `blockId`, else none with its text. */
const originColumns = (origin, blockId) => (blockId === null ? [null, LINK_CASES.none, origin.text] : [blockId, LINK_CASES.linked, null]);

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
 * origins and the entry links, and returns the rows written per table, the status events of the plans and blocks, and
 * the written entries, whose events the history step reads once the ledger phase has linked them.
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
  const after = countRows(db, PLAN_BUS_TABLES);
  return { written: Object.fromEntries(PLAN_BUS_TABLES.map((table) => [table, after[table] - before[table]])), events, entries };
}

/** The history step, inside withWrite: one status_event per event the plan bus and ledger phases return. */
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

// ---- run folder phase

// fileSafe of workflows/audit/src/entry.js, which no module exports, so a review file name maps back to its unit and lens.
const fileSafe = (id) => String(id).replace(/[^a-z0-9]+/gi, '_').toLowerCase();
const docLabel = (kind) => `document of kind ${kind}`;
const filesText = (count) => `${count} ${count === 1 ? 'file' : 'files'}`;
const resolvedKey = (file) => folded(slashed(path.resolve(file)));
// A document body is text, so bytes that no UTF-8 decode gives back would be stored as a body that differs from its hash.
const isUtf8Text = (source) => sha256(Buffer.from(source.text, 'utf8')) === source.sha256;

/** The source of `file`, or a refusal that names it, since the import reads every file before its first write. */
function readImportFile(file) {
  try {
    return readSource(file);
  } catch (err) {
    throw new StoreError(STORE_ERRORS.badInput, `The file ${slashed(file)} cannot be read, and the import wrote nothing: ${err.message}`, { cause: err });
  }
}

/**
 * The files of the folder runs/<name> as { rel, source } in the order of their paths below it, and the names of its
 * launch folders when it is a state folder. A scratch folder, a scripts folder directly in a state folder or a launch
 * folder, a file that is no UTF-8 text, and a link or other entry that is no file or folder are counted in `report` as
 * left out, apart from a link at or directly in issues/, which the plan bus phase counts.
 */
function folderFiles(rootPath, name, isState, report) {
  const files = [];
  const launchFolders = [];
  const walk = (rel) => {
    const folder = `${rootPath}/${RUNS_FOLDER}/${name}${rel === '' ? '' : `/${rel}`}`;
    const inPlace = isState && (rel === '' || LAUNCH_FOLDER_RE.test(rel));
    for (const dirent of readdirSync(folder, { withFileTypes: true })) {
      const child = rel === '' ? dirent.name : `${rel}/${dirent.name}`;
      const parts = child.split('/');
      if (dirent.isDirectory() && folded(dirent.name) === SCRATCH_FOLDER) report.leftOut[LEFT_OUT.runScratch] += 1;
      else if (dirent.isDirectory() && inPlace && folded(dirent.name) === SCRIPTS_FOLDER) report.leftOut[LEFT_OUT.runScripts] += 1;
      else if (dirent.isDirectory()) {
        if (isState && rel === '' && LAUNCH_FOLDER_RE.test(dirent.name)) launchFolders.push(dirent.name);
        walk(child);
      } else if (dirent.isFile()) {
        const source = readImportFile(`${folder}/${dirent.name}`);
        if (isUtf8Text(source)) files.push({ rel: child, source });
        else {
          report.leftOut[LEFT_OUT.notText] += 1;
          report.listed.push({ section: SECTIONS.leftOut, path: `${folder}/${dirent.name}`, reason: LEFT_OUT.notText });
        }
      } else if (!(dirent.isSymbolicLink() && parts[0] === ISSUES_FOLDER && parts.length <= 2)) {
        report.leftOut[LEFT_OUT.runLink] += 1;
        report.listed.push({ section: SECTIONS.leftOut, path: `${folder}/${dirent.name}`, reason: LEFT_OUT.runLink });
      }
    }
  };

  walk('');
  return { files: files.sort((a, b) => compareText(a.rel, b.rel)), launchFolders: launchFolders.sort(compareText) };
}

/**
 * The round-scope form of a file at `relPlace` below its launch place as { kind, unit, slug, round, lens, unitPart,
 * lensPart }, or null. A form whose round is no safe integer does not fit, since round.n is a STRICT INTEGER column.
 */
function roundFormOf(relPlace, source, keptFiles) {
  if (KEPT_FORM_RE.test(relPlace) && keptFiles.has(planPathKey(source.path))) return { kind: KEPT_KIND };
  return fittingForm(relPlace, ROUND_FORMS);
}

/** The form of the first of `forms`, taken from ROUND_FORMS, that fits the path `relPlace` below a launch place, or null. */
function fittingForm(relPlace, forms) {
  for (const form of forms) {
    const match = form.re.exec(relPlace);
    const groups = match?.groups ?? {};
    const round = groups.round === undefined ? null : Number(groups.round);
    if (!match || (round !== null && !Number.isSafeInteger(round))) continue;
    return {
      kind: form.kind, unit: form.unit, slug: groups.slug ?? null, round, lens: groups.lens ?? null,
      unitPart: groups.unitPart ?? null, lensPart: groups.lensPart ?? null,
    };
  }
  return null;
}

/**
 * The run-scope form of a file at `rel` below its state folder as { kind, part }, kind null for a ledger or question
 * file, which the run folder phase keeps as a source and the ledger phase reads into rows, or null for an audit issue
 * file with a plan block, which is the plan bus phase's.
 */
function runFormOf(rel, source) {
  if (LEDGER_FILES.some((form) => form.re.test(rel))) return { kind: null, part: null };
  if (ISSUE_FORM_RE.test(rel)) {
    const parsed = parsePlan(source);
    return parsed.error === null && parsed.blocks.length === 0 ? { kind: DOC_KINDS.issueFile, part: rel } : null;
  }
  for (const form of RUN_FORMS) {
    const match = form.re.exec(rel);
    if (match) return { kind: form.kind, part: match.groups?.lens ?? rel };
  }
  return { kind: DOC_KINDS.other, part: rel };
}

/** The one engine whose file kinds the round-scope files hold, else null. */
function engineOf(files) {
  const kinds = new Set(files.map((file) => file.kind));
  const engines = Object.keys(ENGINE_KINDS).filter((engine) => ENGINE_KINDS[engine].some((kind) => kinds.has(kind)));
  return engines.length === 1 ? engines[0] : null;
}

/**
 * A state folder as { name, fileCount, placeCount, places, badLaunches, runFiles }: each launch place that makes a
 * launch with its number, engine and round-scope files, each launch folder whose number is no safe integer with the
 * count of its files, and each other file with its run-scope form.
 */
function stateFolderWork(name, files, launchFolders, keptFiles) {
  const numbers = new Map(launchFolders.map((folder) => [folder, Number(LAUNCH_FOLDER_RE.exec(folder)[1])]));
  const safe = launchFolders.filter((folder) => Number.isSafeInteger(numbers.get(folder)));
  const places = new Map((launchFolders.length === 0 ? [''] : safe).map((folder) => [folder, []]));
  const badCounts = new Map(launchFolders.filter((folder) => !safe.includes(folder)).map((folder) => [folder, 0]));
  const runFiles = [];

  for (const file of files) {
    const [first, ...rest] = file.rel.split('/');
    const inLaunch = numbers.has(first) && rest.length > 0;
    const placeName = inLaunch ? first : launchFolders.length === 0 ? '' : null;
    const form = placeName === null || !places.has(placeName) ? null : roundFormOf(inLaunch ? rest.join('/') : file.rel, file.source, keptFiles);
    const runForm = form === null && !badCounts.has(placeName) ? runFormOf(file.rel, file.source) : null;
    if (badCounts.has(placeName)) badCounts.set(placeName, badCounts.get(placeName) + 1);
    else if (form !== null) places.get(placeName).push({ ...form, rel: file.rel, source: file.source });
    else if (runForm !== null) runFiles.push({ ...runForm, rel: file.rel, source: file.source });
  }
  return {
    name,
    fileCount: files.length,
    placeCount: places.size,
    places: [...places].filter(([folder, placeFiles]) => folder !== '' || placeFiles.length > 0)
      .map(([folder, placeFiles]) => ({ n: folder === '' ? 0 : numbers.get(folder), engine: engineOf(placeFiles), files: placeFiles })),
    badLaunches: [...badCounts].map(([folder, count]) => ({ folder, count })),
    runFiles,
  };
}

/** The state folder a notes folder serves by its name, or null when its name names none. */
export function servedFolderOf(name) {
  const served = name.endsWith('-notes-refine') ? `${name.slice(0, -'-notes-refine'.length)}-refine` : name.replace(/-notes(?:-\d+|-dev)?$/, '');
  return served === name ? null : served;
}

/** The kind of the file at `rel` below a notes folder, which the import and the notes load both give it. */
function notesKindOf(rel, text) {
  if (rel === SURVEY_DIGEST_FILE) return DOC_KINDS.surveyDigest;
  return !rel.includes('/') && SURVEY_ANSWER_RE.test(text) ? DOC_KINDS.surveyAnswers : DOC_KINDS.notes;
}

/**
 * A notes folder as { name, runKeys, fileCount, files }: runKeys the run keys of the records that name it in
 * args.notes.dir, in key order, else the state folder its name serves, and each file with its kind and its path below
 * runs/ as its part.
 */
function notesFolderWork(name, files, namedBy) {
  const served = servedFolderOf(name);
  return {
    name, runKeys: namedBy.length > 0 ? namedBy : served === null ? [] : [served], fileCount: files.length,
    files: files.map((file) => ({ ...file, kind: notesKindOf(file.rel, file.source.text), part: `${name}/${file.rel}` })),
  };
}

/**
 * Each file that a record names in args.planPath, by its launchPlan key, as { path, source, isInput }: source null for
 * a file that is missing or is no UTF-8 text, which `report` counts and lists, and isInput true for a file that holds no
 * plan block.
 */
function launchInputSources(index, report) {
  const inputs = new Map();
  for (const entry of index) {
    const file = entry.launchPlanPath;
    const key = entry.launchPlan;
    if (file === null || inputs.has(key)) continue;
    if (!isAbsolutePath(file) || !isFile(file)) {
      inputs.set(key, { path: file, source: null, isInput: false });
      report.leftOut[LEFT_OUT.inputMissing] += 1;
      report.listed.push({ section: SECTIONS.leftOut, path: file, reason: LEFT_OUT.inputMissing });
      continue;
    }
    const source = readImportFile(file);
    if (!isUtf8Text(source)) {
      inputs.set(key, { path: file, source: null, isInput: false });
      report.leftOut[LEFT_OUT.notText] += 1;
      report.listed.push({ section: SECTIONS.leftOut, path: file, reason: LEFT_OUT.notText });
      continue;
    }
    const parsed = parsePlan(source);
    inputs.set(key, { path: file, source, isInput: parsed.error === null && parsed.blocks.length === 0 });
  }
  return inputs;
}

/**
 * Everything the run folder phase reads, before the plan bus phase: each state folder and notes folder under runs/ in
 * name order, and each file a record names in args.planPath. A folder whose name ends like a notes folder's is a state
 * folder when a record names it as one, since a run id may end in `-notes`. A notes folder that a record names in
 * args.notes.dir serves that record's run, since a refine run's state folder is `<runId>-refine` and its notes folder is
 * free text. It counts in `report` what it reads and leaves out. A link directly in runs/ is the plan bus phase's to
 * count.
 */
function runFolderWork(rootPath, index, report) {
  // A record may spell the root through a link that `rootPath` does not, so both sides key by canonical form.
  const keptFiles = new Set(index.filter((entry) => entry.keptFile !== null).map((entry) => planPathKey(entry.keptFile)));
  const recordRunKeys = new Set(index.map((entry) => folded(entry.runKey)));
  const notesRunKeys = new Map();
  for (const entry of index.filter((held) => held.notesDir !== null)) notesRunKeys.set(entry.notesDir, [...(notesRunKeys.get(entry.notesDir) ?? []), entry.runKey]);
  const states = [];
  const notes = [];
  const items = folderItems(rootPath, RUNS_FOLDER).sort((a, b) => compareText(a.dirent.name, b.dirent.name));

  for (const { dirent } of items) {
    const isNotes = NOTES_FOLDER_RE.test(dirent.name) && !recordRunKeys.has(folded(dirent.name));
    if (dirent.isSymbolicLink()) continue;
    if (!dirent.isDirectory()) {
      report.leftOut[LEFT_OUT.runsFile] += 1;
      report.listed.push({ section: SECTIONS.leftOut, path: `${rootPath}/${RUNS_FOLDER}/${dirent.name}`, reason: LEFT_OUT.runsFile });
      continue;
    }
    const { files, launchFolders } = folderFiles(rootPath, dirent.name, !isNotes, report);
    if (isNotes) {
      report.read[READ_KINDS.notesFolder] += 1;
      report.notesFolders.push(dirent.name);
      const namedBy = notesRunKeys.get(planPathKey(`${rootPath}/${RUNS_FOLDER}/${dirent.name}`)) ?? [];
      notes.push(notesFolderWork(dirent.name, files, [...new Set(namedBy)].sort(compareText)));
      continue;
    }
    const state = stateFolderWork(dirent.name, files, launchFolders, keptFiles);
    report.read[READ_KINDS.stateFolder] += 1;
    report.read[READ_KINDS.launchPlace] += state.placeCount;
    states.push(state);
  }
  return { states, notes, inputs: launchInputSources(index, report) };
}

/** The run whose key equals `name` once folded has folded both, the first in key order, or undefined. */
const heldRunOf = (db, name) => db.prepare('SELECT run_id, project_id, key FROM run ORDER BY key').all().find((run) => folded(run.key) === folded(name));

/** The id of the project that the map's runs text gives `name`, added when the store lacks it, or null. */
function mappedProjectId(ctx, name) {
  const mapped = mapMatch(ctx.map.runs, name);
  if (mapped === null) return null;
  const key = savedKey(ctx.projects, mapped, FOLDS_CASE) ?? mapped;
  return writeProjects(ctx.db, [key], ctx.projects, ctx.now).get(folded(key));
}

/** Adds one to the report count `label`, which a ledger load, an entry load, a round load and a notes load skip, since they keep no report. */
const countWritten = (ctx, label) => {
  if (ctx.report !== null) ctx.report.written[label] += 1;
};

/**
 * The import_source row of a source, added when the store lacks its path and hash. A ledger load, an entry load, a round
 * load and a notes load pass only a text that differs from the file's last load, with their importer_version in
 * `ctx.load.version`, and write their loadedAt time on a held row too, since UNIQUE(path, sha256) refuses a second row
 * of a text that returned, and that row must be the file's last load.
 */
function sourceIdOf(ctx, source) {
  const held = ctx.db.prepare('SELECT import_source_id FROM import_source WHERE path = ? AND sha256 = ?').get(source.path, source.sha256);
  const importedAt = ctx.load ? loadedAt(ctx, source.path) : ctx.now;
  if (held && ctx.load) ctx.db.prepare('UPDATE import_source SET imported_at = ? WHERE import_source_id = ?').run(importedAt, held.import_source_id);
  if (held) return held.import_source_id;
  countWritten(ctx, RUN_FOLDER_WRITTEN.source);
  return ctx.db.prepare(`INSERT INTO import_source(path, sha256, body_id, imported_at, importer_version)
    VALUES (?, ?, ?, ?, ?) RETURNING import_source_id`)
    .get(source.path, source.sha256, storeBody(ctx.db, source.text).body_id, importedAt, ctx.load ? ctx.load.version : IMPORTER_VERSION).import_source_id;
}

/**
 * The agent call of the launch, with part '', that wrote a document of `kind` at `place`: the call of the role
 * DOCUMENT_CALL_ROLES gives, in the document's unit and round, or in round 1 of its unit for a pulled list. Null for a
 * kind with no role and for a call the store lacks.
 */
function documentCallId(ctx, place, kind) {
  const role = DOCUMENT_CALL_ROLES.get(kind);
  const { launchId = null, unitId = null } = place;
  let roundId = place.roundId ?? null;
  if (role === undefined) return null;
  if (kind === PULLED_KIND) {
    roundId = ctx.db.prepare('SELECT round_id FROM round WHERE unit_id = ? AND n = ?').get(unitId, PULLED_ROUND)?.round_id ?? null;
    if (roundId === null) return null;
  }
  // The expressions of the agent_call_key index, so the query reads that index.
  return ctx.db.prepare(`SELECT agent_call_id FROM agent_call WHERE launch_id = ? AND ifnull(unit_id, 0) = ? AND ifnull(round_id, 0) = ?
    AND role = ? AND part = ''`).get(launchId, unitId ?? 0, roundId ?? 0, role)?.agent_call_id ?? null;
}

/**
 * Writes the current document of `place` { projectId, runId?, launchId?, unitId?, roundId? }, `part` and `title` from a
 * source, and returns its id. It finds the current document of that place, part and title, whose kind is no part of the
 * find. With none it adds one with the next free seq of its place, kind and part. One with the source's body and `kind`
 * stays, and takes the agent call documentCallId gives when it holds none. Any other one turns is_current 0, and a row
 * with `kind`, the source's body and its seq, or the next free seq of `kind` when its kind differs, replaces it. A row
 * it adds takes that call and the import_source row `sourceId`. Its scope is the most specific column it sets.
 */
function writeRunDocument(ctx, place, kind, part, source, title, sourceId = sourceIdOf(ctx, source)) {
  const { projectId, runId = null, launchId = null, unitId = null, roundId = null } = place;
  const scope = roundId !== null ? SCOPES.round : unitId !== null ? SCOPES.unit : launchId !== null ? SCOPES.launch : runId !== null ? SCOPES.run : SCOPES.project;
  const extension = path.posix.extname(title).slice(1).toLowerCase();
  const keyValues = [projectId, runId ?? 0, launchId ?? 0, unitId ?? 0, roundId ?? 0, part];
  const bodyId = storeBody(ctx.db, source.text).body_id;
  const callId = documentCallId(ctx, place, kind);
  // The expressions of the document_key index, so both queries read that index.
  const held = ctx.db.prepare(`SELECT document_id, kind, seq, body_id, created_by_call_id FROM document WHERE project_id = ? AND ifnull(run_id, 0) = ?
    AND ifnull(launch_id, 0) = ? AND ifnull(unit_id, 0) = ? AND ifnull(round_id, 0) = ? AND part = ? AND is_current = 1 AND title = ?
    ORDER BY document_id LIMIT 1`).get(...keyValues, title);
  let seq = held?.kind === kind ? held.seq : null;

  if (held?.body_id === bodyId && held.kind === kind) {
    if (held.created_by_call_id === null && callId !== null) ctx.db.prepare('UPDATE document SET created_by_call_id = ? WHERE document_id = ?').run(callId, held.document_id);
    return held.document_id;
  }
  if (held) ctx.db.prepare('UPDATE document SET is_current = 0 WHERE document_id = ?').run(held.document_id);
  // A held row of another kind gives no seq, since a current row of the new kind may hold its seq in document_key.
  if (seq === null) {
    seq = ctx.db.prepare(`SELECT coalesce(max(seq) + 1, 0) AS seq FROM document WHERE project_id = ? AND ifnull(run_id, 0) = ?
      AND ifnull(launch_id, 0) = ? AND ifnull(unit_id, 0) = ? AND ifnull(round_id, 0) = ? AND part = ? AND kind = ? AND is_current = 1`)
      .get(...keyValues, kind).seq;
  }
  const documentId = ctx.db.prepare(`INSERT INTO document(project_id, run_id, launch_id, unit_id, round_id, part, kind, seq, title, format,
      body_id, replaces_document_id, is_current, scope_case, created_at, created_by_call_id, import_source_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?) RETURNING document_id`)
    .get(projectId, runId, launchId, unitId, roundId, part, kind, seq, title, FORMATS.includes(extension) ? extension : DEFAULT_FORMAT,
      bodyId, held?.document_id ?? null, scope, ctx.now, callId, sourceId).document_id;
  countWritten(ctx, docLabel(kind));
  if (seq > 0) countWritten(ctx, RUN_FOLDER_WRITTEN.seq);
  return documentId;
}

/** The units of a launch as { unit_id, key } in key order, read once and kept up to date as the phase adds units. */
function launchUnits(ctx, launchId) {
  if (!ctx.units.has(launchId)) ctx.units.set(launchId, ctx.db.prepare('SELECT unit_id, key FROM unit WHERE launch_id = ? ORDER BY key').all(launchId));
  return ctx.units.get(launchId);
}

/** The unit of `key` in the launch, added with `kind` when the launch lacks it. */
function unitIdOf(ctx, launchId, key, kind) {
  const units = launchUnits(ctx, launchId);
  const held = units.find((unit) => unit.key === key);
  if (held) return held.unit_id;
  const unitId = ctx.db.prepare('INSERT INTO unit(launch_id, key, kind, created_at) VALUES (?, ?, ?, ?) RETURNING unit_id').get(launchId, key, kind, ctx.now).unit_id;
  units.push({ unit_id: unitId, key });
  ctx.report.written[RUN_FOLDER_WRITTEN.unit] += 1;
  return unitId;
}

/**
 * The blocks a slug of a run may name, as { block_id, key, project_id }: those of the plans its records name, then
 * those of the plans under plans/<run key>/, each plan in name order and each block in key order.
 */
function runBlocks(ctx, run) {
  if (ctx.blocks.has(run.run_id)) return ctx.blocks.get(run.run_id);
  const spellings = ctx.index.filter((entry) => folded(entry.runKey) === folded(run.key)).flatMap((entry) => entry.planSpellings);
  const named = new Set(spellings.map((spelling) => heldPlanOf(ctx.db, spelling)?.plan_id).filter((id) => id !== undefined));
  const stem = folded(`${ctx.rootPath}/${PLANS_FOLDER}/${run.key}/`);
  const plans = ctx.db.prepare('SELECT plan_id, project_id, working_path FROM plan ORDER BY name').all();
  const inFolder = plans.filter((plan) => !named.has(plan.plan_id) && plan.working_path !== null && folded(plan.working_path).startsWith(stem));
  const selectBlocks = ctx.db.prepare('SELECT block_id, key FROM block WHERE plan_id = ? ORDER BY key');
  const blocks = [...plans.filter((plan) => named.has(plan.plan_id)), ...inFolder]
    .flatMap((plan) => selectBlocks.all(plan.plan_id).map((block) => ({ ...block, project_id: plan.project_id })));
  ctx.blocks.set(run.run_id, blocks);
  return blocks;
}

/** Whether a unit or block key gives a file slug, by hashedSlug or by the cut form. */
function slugGives(key, slug) {
  return hashedSlug(key) === slug || cutSlug(key, CUT_SLUG_LENGTH) === slug;
}

/**
 * The unit a slug names in the launch: the unit whose key gives it by hashedSlug, else by the cut form, else a new
 * unit keyed by the block id of the first block of the run that gives it, with its unit_block row when the pair rule
 * holds, else a new unit keyed by the slug.
 */
function slugUnitId(ctx, run, launchId, slug) {
  const units = launchUnits(ctx, launchId);
  const unit = units.find((held) => hashedSlug(held.key) === slug) ?? units.find((held) => cutSlug(held.key, CUT_SLUG_LENGTH) === slug);
  if (unit) return unit.unit_id;
  const block = runBlocks(ctx, run).find((held) => slugGives(held.key, slug));
  if (block === undefined) return unitIdOf(ctx, launchId, slug, PASS_SLUG_RE.test(slug) ? UNIT_KINDS.pass : UNIT_KINDS.block);
  const unitId = unitIdOf(ctx, launchId, block.key, UNIT_KINDS.block);
  if (block.project_id !== run.project_id) {
    ctx.report.pair[PAIR_TRIGGERS.unitBlock] += 1;
    return unitId;
  }
  ctx.report.written[RUN_FOLDER_WRITTEN.unitBlock] += Number(ctx.db.prepare('INSERT OR IGNORE INTO unit_block(unit_id, block_id) VALUES (?, ?)').run(unitId, block.block_id).changes);
  return unitId;
}

/** The round `n` of a unit, added as no closing round when the unit lacks it. */
function roundIdOf(ctx, unitId, n) {
  const held = ctx.db.prepare('SELECT round_id FROM round WHERE unit_id = ? AND n = ?').get(unitId, n);
  if (held) return held.round_id;
  countWritten(ctx, RUN_FOLDER_WRITTEN.round);
  return ctx.db.prepare('INSERT INTO round(unit_id, n, is_closing, created_at) VALUES (?, ?, 0, ?) RETURNING round_id').get(unitId, n, ctx.now).round_id;
}

/** Writes the document of a round-scope file in its launch, with the unit and round its form names. A kept copy gives none. */
function writeRoundFile(ctx, run, launchId, file, title) {
  let unitId = null;
  let part = file.lens ?? '';
  if (file.kind === KEPT_KIND) return;
  if (file.unit === UNIT_FORMS.slug) unitId = slugUnitId(ctx, run, launchId, file.slug);
  else if (file.unit === UNIT_FORMS.main) unitId = unitIdOf(ctx, launchId, MAIN_UNIT, UNIT_KINDS.main);
  else if (file.unit === UNIT_FORMS.audit) {
    const unit = launchUnits(ctx, launchId).find((held) => fileSafe(held.key) === file.unitPart);
    unitId = unit?.unit_id ?? unitIdOf(ctx, launchId, file.unitPart, UNIT_KINDS.auditUnit);
    const parts = ctx.db.prepare('SELECT DISTINCT part FROM agent_call WHERE unit_id = ? AND role = ? ORDER BY part').all(unitId, REVIEW_ROLE);
    part = parts.map((row) => row.part).find((held) => fileSafe(held) === file.lensPart) ?? file.lensPart;
  }
  const roundId = unitId !== null && file.round !== null ? roundIdOf(ctx, unitId, file.round) : null;
  writeRunDocument(ctx, { projectId: run.project_id, launchId, unitId, roundId }, file.kind, part, file.source, title);
}

/** The launch `n` of a run, added as imported with `engine` when the run lacks it. */
function launchIdOf(ctx, run, n, engine) {
  const held = ctx.db.prepare('SELECT launch_id FROM launch WHERE run_id = ? AND n = ?').get(run.run_id, n);
  if (held) return held.launch_id;
  ctx.report.written[RUN_FOLDER_WRITTEN.launch] += 1;
  return ctx.db.prepare('INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, ?, ?, ?, ?) RETURNING launch_id')
    .get(run.run_id, n, engine, IMPORTED_CASE, ctx.now).launch_id;
}

/**
 * Writes the rows of one state folder: its run, or a new run of the project the map gives it, else nothing and a
 * listed line, then each launch place's launch, units, rounds and documents, each run-scope file's document or source,
 * and reserve_case imported on every launch of the run.
 */
function writeStateFolder(ctx, state) {
  const folder = `${ctx.rootPath}/${RUNS_FOLDER}/${state.name}`;
  const held = heldRunOf(ctx.db, state.name);
  const projectId = held ? null : mappedProjectId(ctx, state.name);
  const listed = (where, reason, count) => ctx.report.listed.push({ section: SECTIONS.leftOut, path: where, reason: `${reason}, ${filesText(count)}` });
  let run = held;

  if (!run && projectId === null) {
    ctx.report.leftOut[LEFT_OUT.noRunFolder] += 1;
    listed(folder, LEFT_OUT.noRunFolder, state.fileCount);
    return;
  }
  if (!run) {
    const engine = engineOf(state.places.flatMap((place) => place.files));
    run = ctx.db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (?, ?, ?, ?) RETURNING run_id, project_id, key')
      .get(projectId, state.name, runIdOfKey(engine, state.name), ctx.now);
    ctx.report.written[RUN_FOLDER_WRITTEN.run] += 1;
  }
  for (const bad of state.badLaunches) {
    ctx.report.leftOut[LEFT_OUT.badLaunch] += 1;
    listed(`${folder}/${bad.folder}`, LEFT_OUT.badLaunch, bad.count);
  }
  for (const place of state.places) {
    const launchId = launchIdOf(ctx, run, place.n, place.engine);
    for (const file of place.files) writeRoundFile(ctx, run, launchId, file, `${RUNS_FOLDER}/${state.name}/${file.rel}`);
  }
  for (const file of state.runFiles) {
    if (file.kind === null) {
      sourceIdOf(ctx, file.source);
      continue;
    }
    if (file.kind === DOC_KINDS.other) {
      ctx.report.unfit[UNFIT.otherFile] += 1;
      ctx.report.listed.push({ section: SECTIONS.unfit, path: `${folder}/${file.rel}`, reason: UNFIT.otherFile });
    }
    writeRunDocument(ctx, { projectId: run.project_id, runId: run.run_id }, file.kind, file.part, file.source, `${RUNS_FOLDER}/${state.name}/${file.rel}`);
  }
  ctx.db.prepare('UPDATE launch SET reserve_case = ? WHERE run_id = ?').run(IMPORTED_CASE, run.run_id);
}

/** Writes the documents of a notes folder on the first held run of its run keys, else on the project the map gives it. */
function writeNotesFolder(ctx, notes) {
  const run = notes.runKeys.map((key) => heldRunOf(ctx.db, key)).find((held) => held !== undefined);
  const projectId = run?.project_id ?? mappedProjectId(ctx, notes.name);
  if (projectId === null) {
    ctx.report.leftOut[LEFT_OUT.noRunNotes] += 1;
    ctx.report.listed.push({ section: SECTIONS.leftOut, path: `${ctx.rootPath}/${RUNS_FOLDER}/${notes.name}`, reason: `${LEFT_OUT.noRunNotes}, ${filesText(notes.fileCount)}` });
    return;
  }
  for (const file of notes.files) {
    writeRunDocument(ctx, { projectId, runId: run?.run_id ?? null }, file.kind, file.part, file.source, `${RUNS_FOLDER}/${notes.name}/${file.rel}`);
  }
}

/**
 * Writes one launch_plan row per plan the store holds for a plan path the launch's records name, apart from a plan of
 * another project, which the report counts. It reads the snapshot of the launch's kept copy, else the newest revision.
 */
function writeLaunchPlans(ctx, launchId, projectId, entries) {
  const kept = new Set(entries.filter((entry) => entry.keptFile !== null).map((entry) => resolvedKey(entry.keptFile)));
  const plans = new Map();
  const insert = ctx.db.prepare('INSERT INTO launch_plan(launch_id, plan_id, read_revision_id) VALUES (?, ?, ?)');
  for (const plan of entries.flatMap((entry) => entry.planSpellings).map((spelling) => heldPlanOf(ctx.db, spelling))) {
    if (plan !== null) plans.set(plan.plan_id, plan);
  }
  for (const plan of plans.values()) {
    if (plan.project_id !== projectId) {
      ctx.report.pair[PAIR_TRIGGERS.launchPlan] += 1;
      continue;
    }
    const snapshot = ctx.db.prepare("SELECT plan_revision_id, source_path FROM plan_revision WHERE plan_id = ? AND kind = 'launch-snapshot' ORDER BY rev")
      .all(plan.plan_id).find((revision) => kept.has(folded(revision.source_path)));
    const newest = ctx.db.prepare('SELECT plan_revision_id FROM plan_revision WHERE plan_id = ? ORDER BY rev DESC LIMIT 1').get(plan.plan_id);
    insert.run(launchId, plan.plan_id, (snapshot ?? newest).plan_revision_id);
    ctx.report.written[snapshot ? RUN_FOLDER_WRITTEN.planKept : RUN_FOLDER_WRITTEN.planNewest] += 1;
  }
}

/**
 * Writes one launch-input document and launch_input row per file with no plan block that a record of the launch names
 * in args.planPath, named by its base name. A second file of one base name in the launch gives none and is listed.
 */
function writeLaunchInputs(ctx, launchId, projectId, entries, inputs) {
  const names = new Map();
  const rootStem = `${folded(ctx.rootPath)}/`;
  for (const entry of entries) {
    const input = entry.launchPlan === null ? undefined : inputs.get(entry.launchPlan);
    if (!input?.isInput) continue;
    const name = path.posix.basename(input.path);
    const heldPath = names.get(folded(name));
    if (heldPath === folded(input.path)) continue;
    if (heldPath !== undefined) {
      ctx.report.leftOut[LEFT_OUT.inputSameName] += 1;
      ctx.report.listed.push({ section: SECTIONS.leftOut, path: input.path, reason: LEFT_OUT.inputSameName });
      continue;
    }
    names.set(folded(name), folded(input.path));
    const part = folded(input.path).startsWith(rootStem) ? input.path.slice(rootStem.length) : input.path;
    const documentId = writeRunDocument(ctx, { projectId, launchId }, DOC_KINDS.launchInput, part, input.source, part);
    ctx.db.prepare('INSERT INTO launch_input(launch_id, name, document_id) VALUES (?, ?, ?)').run(launchId, name, documentId);
    ctx.report.written[RUN_FOLDER_WRITTEN.input] += 1;
  }
}

/**
 * The run folder phase, inside withWrite: the rows of each state folder, then of each notes folder, then the
 * launch_plan and launch_input rows of each launch whose records the record index holds. It counts in `report` what it
 * writes, leaves out and lists, a launch plan path whose file gives neither row included, such as a file that only
 * records with no workflow run name.
 */
function writeRunFolders(db, work, report, now) {
  const ctx = { db, now, report, rootPath: work.rootPath, index: work.index, map: work.map, projects: work.projects, units: new Map(), blocks: new Map() };
  const launchOfRun = new Map(db.prepare('SELECT wf_id, launch_id FROM workflow_run').all().map((row) => [row.wf_id, row.launch_id]));
  const byLaunch = new Map();

  for (const label of [...Object.values(RUN_FOLDER_WRITTEN), ...ALL_DOC_KINDS.map(docLabel)]) report.written[label] = 0;
  for (const state of work.states) writeStateFolder(ctx, state);
  for (const notes of work.notes) writeNotesFolder(ctx, notes);
  for (const entry of work.index.filter((held) => launchOfRun.has(held.wfId))) {
    const launchId = launchOfRun.get(entry.wfId);
    byLaunch.set(launchId, [...(byLaunch.get(launchId) ?? []), entry]);
  }
  for (const [launchId, entries] of [...byLaunch].sort(([a], [b]) => a - b)) {
    const { project_id: projectId } = db.prepare('SELECT r.project_id FROM launch l JOIN run r ON r.run_id = l.run_id WHERE l.launch_id = ?').get(launchId);
    writeLaunchPlans(ctx, launchId, projectId, entries);
    writeLaunchInputs(ctx, launchId, projectId, entries, work.inputs);
  }
  const withRun = new Set([...byLaunch.values()].flat().map((entry) => entry.launchPlan).filter((key) => key !== null));
  for (const [key, input] of work.inputs) {
    let reason = null;
    if (input.source === null) continue;
    if (!withRun.has(key)) reason = LEFT_OUT.inputNoRun;
    else if (!input.isInput && heldPlanOf(db, input.path) === null) reason = LEFT_OUT.inputUnheld;
    if (reason === null) continue;
    report.leftOut[reason] += 1;
    report.listed.push({ section: SECTIONS.leftOut, path: input.path, reason });
  }
}

// ---- ledger phase

const LEDGER_TABLES = ['dismissal', 'decision', 'amendment', 'question', 'unit_entry'];
const RETIRED_RE = /^RETIRED launch (\d+): /;
const DEVELOP_SEPARATOR = ' — ';
// A develop ledger line or a decision line written as a markdown list item holds a `- ` marker before its retired mark
// or before its place or tag.
const LIST_MARKER_RE = /^- /;
// The marks of a develop ledger line, longest first, since `SKIPPED:` opens three of them.
const DEVELOP_MARKS = [
  ['SKIPPED: ESCALATED:', 'escalated'], ['SKIPPED: LATER:', 'later'], ['SKIPPED: SPEC:', 'legacy-spec'], ['ESCALATED:', 'escalated'], ['SKIPPED:', 'skipped'],
];
// The kinds whose reason cites the code that settles it, since `SKIPPED: SPEC:` is the old mark of `SKIPPED: LATER:`.
const CITING_KINDS = new Set(['later', 'legacy-spec']);
const REFINE_LINE_RE = /^([a-z0-9]+(?:-[a-z0-9]+)*) - (.+?) - (DECLINED|PART-DROPPED|USER-RULED):[ \t]*(.*)$/;
const REFINE_KINDS = Object.freeze({ DECLINED: 'declined', 'PART-DROPPED': 'part-dropped', 'USER-RULED': 'user-ruled' });
const DISMISSAL_KINDS = [...new Set([...DEVELOP_MARKS.map(([, kind]) => kind), ...Object.values(REFINE_KINDS)])];
const CITED_RE = /^([^\s`]+?):(\d+)(?!\d)/;
// Longest first where one tag opens another, so AMENDMENT POINTER is no AMENDMENT record.
const DECISION_TAGS = [
  'PROACTIVE', 'FOCUSED', 'AMENDMENT POINTER', 'AMEND pointer', 'Amendment pointer', 'AMENDMENT', 'AMENDED', 'AMEND', 'ESCALATED',
  'ESCALATE', 'DECISION', 'DEFAULT', 'LOSS CHECK', 'PROBE',
];
const DECISION_TAG_RE = new RegExp(`^(?:- )?(${DECISION_TAGS.join('|')})\\b`);
const MARKDOWN_HEADING_RE = /^#{1,6} /;
const UNTAGGED_RE = /^(?:- )?[a-z0-9]+(?:-[a-z0-9]+)* r\d+\b/;
const DECISION_KINDS = [...new Set([...DECISION_TAGS.map((tag) => tag.toLowerCase().replaceAll(' ', '-')), 'heading', 'untagged'])];
// Level 2 only, since a level-1 file title such as `# AMENDED — <slug>` opens no amendment.
const AMENDMENT_SECTION_RE = /^## (.*)$/;
const AMENDMENT_HEADING_RE = /^Plan amendment: ([^\s,]+) r(\d+)(?:, launch (\d+))?$/;
const PART_LABELS = Object.freeze({
  clause: ['Clause overridden', 'Clauses overridden', 'Plan clause overridden', 'Plan clauses overridden', 'Overridden clause', 'Plan clause', 'Overrode', 'Clause'],
  defect: ['Defect', 'Defect found', 'The defect'],
  built: ['Built instead', 'What was built instead'],
});
const PART_OF_LABEL = new Map(Object.entries(PART_LABELS).flatMap(([part, labels]) => labels.map((label) => [label, part])));
// Longest first, so a label that opens another, such as Defect, never cuts it short.
const PART_RE = new RegExp(`^(?:- )?(?:#{1,3}\\s*)?(?:\\*\\*)?(${[...PART_OF_LABEL.keys()].sort((a, b) => b.length - a.length).join('|')})(?![A-Za-z])`);
// The punctuation a label ends on, such as `**Defect:**` or `**The defect.**`, where a `.` that opens `./<path>` is no end.
const DEFECT_REF_RE = /^(?:[\s:*`]|[.,](?=[\s*`]))*([^\s`]+?):(\d+)(?!\d)/;
const QUESTION_SECTION_RE = /^## (.*)$/;
// The question headings of refine's critic and editor and of investigate's investigator and critic.
const MAIN_QUESTION_RE = /^launch (\d+) r(\d+) (critic|editor|investigator)$/;
// The agent call roles of each heading word, as ingest stores them from refine's and investigate's labels (store-runtime.mjs).
// Refine's critic call and investigate's critique call share the heading word critic.
const MAIN_QUESTION_ROLES = Object.freeze({ critic: ['critic', 'critique'], editor: ['editor'], investigator: ['investigate'] });
const OLD_REFINE_QUESTION_RE = /^r(\d+) critic$/;
const DEVELOP_QUESTION_RE = /^Question: ([^\s,]+) r(\d+), launch (\d+)$/;
const ANSWER_RE = /^launch (\d+) r(\d+) answer\b/;
const QUESTION_STATES = Object.freeze({ open: 'open', answered: 'answered' });
// The run id may hold a space, since `closedByLine` of plan-entry.mjs writes any run id the develop engine passes.
const CLOSED_BY_RE = /^\*\*Closed by:\*\* block ([a-z0-9]+(?:-[a-z0-9]+)*) r(\d+) of run (.+?)\.(?:\s|$)/;
// The link columns the report counts per case once the link step has run.
const LINK_COLUMNS = [['plan', 'writer_case'], ['entry', 'writer_case'], ['entry', 'closed_by_case'], ['entry', 'held_case']];
const PULLED_VIA = 'pulled';
// The backlog file name of a pulled id, the id without its last -<n>, as api_v1_unit_result and the develop engine cut it.
const PULLED_BACKLOG_RE = /^(.*)-\d+$/;
// The newest current document of the kind ?1 of each unit, its pulled list, with its id, what alignPulls reads and its
// source path. A unit follows one list, since PULLED files of a hashed and a cut slug of one key name the same unit.
const PULLED_LISTS = `SELECT d.document_id, d.unit_id, b.text, s.path, r.project_id FROM document d JOIN document_body b ON b.body_id = d.body_id
  JOIN import_source s ON s.import_source_id = d.import_source_id JOIN unit u ON u.unit_id = d.unit_id
  JOIN launch l ON l.launch_id = u.launch_id JOIN run r ON r.run_id = l.run_id WHERE d.kind = ?1 AND d.is_current = 1
  AND d.document_id = (SELECT max(other.document_id) FROM document other WHERE other.unit_id = d.unit_id AND other.kind = ?1 AND other.is_current = 1)`;
// The entries in force of a project whose heading id, original_key else key, is an id. The entry load links a listed
// id by it, and the ledger phase and the ledger load link a decision row's backlog entry by it.
const ENTRY_IN_FORCE = `SELECT entry_id FROM entry WHERE project_id = ? AND coalesce(original_key, key) = ? AND retired_at_launch_id IS NULL
  AND gone_at IS NULL ORDER BY entry_id`;
// The head a decision line may name after its tag, its unit or block key, round and launch, and the closing sentence
// that names the backlog entry a default went to. The develop prompt prescribes both, and other wording links nothing.
const DECISION_KEY_RE = new RegExp(`^(?:- )?(?:(?:${DECISION_TAGS.join('|')}):?\\s+)?([a-z0-9]+(?:-[a-z0-9]+)*) r(\\d+), launch (\\d+)\\b`);
const BACKLOG_ENTRY_RE = /\bBacklog entry ([a-z0-9]+(?:-[a-z0-9]+)*)\.$/;

// A number bound to a STRICT INTEGER column, which refuses a number past the safe range as REAL.
const safeNumber = (text) => (Number.isSafeInteger(Number(text)) ? Number(text) : null);
const oneOf = (ids) => (ids.length === 1 ? ids[0] : null);
const contentKeyOf = (table, name, text) => sha256(JSON.stringify([table, name, text]));

/** Each line of `text` as { at, n, text }, without its line ending. */
function linesOf(text) {
  const lines = [];
  for (let at = 0, n = 1; at < text.length; at = nextLineStart(text, at), n += 1) {
    lines.push({ at, n, text: text.slice(at, nextLineStart(text, at)).replace(/\r?\n$/, '') });
  }
  return lines;
}

/** The launch number of a `RETIRED launch <n>: ` prefix of `text` as text, or null, and the text after the prefix. */
function retiredPrefix(text) {
  const match = RETIRED_RE.exec(text);
  return match === null ? { retired: null, body: text } : { retired: match[1], body: text.slice(match[0].length) };
}

/** The file columns of a dismissal place: a place with no space is a file path with its lines, and any other a class. */
function placeColumns(place) {
  if (/\s/.test(place)) return { filePath: null, lineFrom: null, lineTo: null, placeClass: place };
  const ref = fileRefOf(place);
  return { filePath: ref.path, lineFrom: ref.lineFrom, lineTo: ref.lineTo, placeClass: null };
}

/** The columns of a develop ledger line `<place> <em dash> <gist> <em dash> <mark> <reason>`, or null when it fits no form. */
function developDismissal(body) {
  const placeEnd = body.indexOf(DEVELOP_SEPARATOR);
  const rest = placeEnd === -1 ? '' : body.slice(placeEnd + DEVELOP_SEPARATOR.length);
  const place = placeEnd === -1 ? '' : body.slice(0, placeEnd).replace(LIST_MARKER_RE, '');
  if (placeEnd === -1 || isBlank(place)) return null;
  for (let at = rest.indexOf(DEVELOP_SEPARATOR); at !== -1; at = rest.indexOf(DEVELOP_SEPARATOR, at + 1)) {
    const after = rest.slice(at + DEVELOP_SEPARATOR.length);
    const mark = DEVELOP_MARKS.find(([text]) => after.startsWith(text));
    if (mark === undefined) continue;
    if (isBlank(rest.slice(0, at))) return null;
    const reason = after.slice(mark[0].length).trim() || null;
    const cited = CITING_KINDS.has(mark[1]) && reason !== null ? CITED_RE.exec(reason) : null;
    const citedLine = cited === null ? null : safeNumber(cited[2]);
    return {
      ...placeColumns(place), gist: rest.slice(0, at), kind: mark[1], reason, blockKey: null,
      citedPath: citedLine === null ? null : cited[1], citedLine,
    };
  }
  return null;
}

/** The columns of a refine ledger line `<block id> - <gist> - <MARK>: <reason>`, or null when it fits no form. */
function refineDismissal(body) {
  const match = REFINE_LINE_RE.exec(body);
  if (match === null) return null;
  return {
    filePath: null, lineFrom: null, lineTo: null, placeClass: null, gist: match[2], kind: REFINE_KINDS[match[3]],
    reason: match[4].trim() || null, blockKey: match[1], citedPath: null, citedLine: null,
  };
}

/** The dismissal rows of a ledger of `domain`, one per line that fits its form, and each other filled line as unfit. */
function parseDismissals(text, domain) {
  const rows = [];
  const unfit = [];
  const isDevelop = domain === DOMAINS.develop;
  for (const line of linesOf(text).filter((held) => !isBlank(held.text))) {
    const { retired, body } = retiredPrefix(isDevelop ? line.text.replace(LIST_MARKER_RE, '') : line.text);
    const columns = isDevelop ? developDismissal(body) : refineDismissal(body);
    if (columns === null) unfit.push({ n: line.n, reason: `a line that fits no form of a ${domain} ledger line` });
    else rows.push({ n: line.n, text: line.text, retired, ...columns });
  }
  return { rows, unfit };
}

/**
 * The kind, retired launch and head of a line that starts a decision record, or null for a line that continues one. The
 * head is the { blockKey, round, launch } the line names after its tag, each null for a line of another form.
 */
function decisionStart(line) {
  const unmarked = line.replace(LIST_MARKER_RE, '');
  const { retired, body } = retiredPrefix(RETIRED_RE.test(unmarked) ? unmarked : line);
  const tag = DECISION_TAG_RE.exec(body)?.[1];
  const kind = tag ? tag.toLowerCase().replaceAll(' ', '-') : MARKDOWN_HEADING_RE.test(body) ? 'heading' : UNTAGGED_RE.test(body) ? 'untagged' : null;
  const key = DECISION_KEY_RE.exec(body);
  const head = key === null ? { blockKey: null, round: null, launch: null } : { blockKey: key[1], round: Number(key[2]), launch: Number(key[3]) };
  return kind === null ? null : { kind, retired, head };
}

/**
 * The decision records of a decision log, each its start line outside a fence and every line up to the next start,
 * with the head of its start line and, for a head that names a key, the id of the backlog entry its text ends on, else
 * null, so a line of an older form keeps every link empty.
 */
function parseDecisions(text) {
  const starts = [];
  const unfit = [];
  let fence = '';
  for (const line of linesOf(text).filter((held) => !isBlank(held.text))) {
    const wasFenced = fence;
    fence = fenceState(line.text, fence);
    const start = wasFenced || fence ? null : decisionStart(line.text);
    if (start !== null) starts.push({ ...line, ...start });
    else if (starts.length === 0) unfit.push({ n: line.n, reason: 'a line before the first decision record' });
  }
  const rows = starts.map((start, i) => {
    const recordText = text.slice(start.at, starts[i + 1]?.at ?? text.length).trimEnd();
    const entryKey = start.head.blockKey === null ? null : BACKLOG_ENTRY_RE.exec(recordText)?.[1] ?? null;
    return { n: start.n, kind: start.kind, retired: start.retired, head: start.head, entryKey, text: recordText };
  });
  return { rows, unfit };
}

/**
 * The sections of `text` that start at each line outside a fence for which `headingOf` returns a value, as { n, head,
 * text }, and the first filled line before the first section as `before`, else null.
 */
function sectionsOf(text, headingOf) {
  const lines = linesOf(text);
  const starts = [];
  let fence = '';
  for (const line of lines) {
    const wasFenced = fence;
    fence = fenceState(line.text, fence);
    const head = wasFenced || fence ? null : headingOf(line.text);
    if (head !== null) starts.push({ ...line, head });
  }
  const firstAt = starts[0]?.at ?? text.length;
  return {
    sections: starts.map((start, i) => ({ n: start.n, head: start.head, text: text.slice(start.at, starts[i + 1]?.at ?? text.length).trimEnd() })),
    before: lines.find((line) => line.at < firstAt && !isBlank(line.text)) ?? null,
  };
}

/**
 * The heading of an amendment section, a heading of level 2 that holds the word amendment or AMENDED, as
 * { retired, blockKey, round, launch }, blockKey null for a heading that is no `Plan amendment: <id> r<N>[, launch <n>]`.
 */
function amendmentHeading(line) {
  const heading = AMENDMENT_SECTION_RE.exec(line);
  const { retired, body } = retiredPrefix(heading?.[1] ?? '');
  const form = AMENDMENT_HEADING_RE.exec(body.trimEnd());
  if (heading === null || (!/\bamendment\b/i.test(body) && !/\bAMENDED\b/.test(body))) return null;
  return { retired, blockKey: form?.[1] ?? null, round: form === null ? null : Number(form[2]), launch: form?.[3] === undefined ? null : Number(form[3]) };
}

/**
 * The clause, defect and built parts of an amendment section, each its first part that starts outside a fence, and the
 * `<path>:<line>` of its defect.
 */
function amendmentParts(sectionText) {
  const starts = [];
  const parts = { clause: null, defect: null, built: null };
  let defectRef = null;
  let fence = '';

  for (const line of linesOf(sectionText).slice(1)) {
    const wasFenced = fence;
    fence = fenceState(line.text, fence);
    const match = wasFenced || fence ? null : PART_RE.exec(line.text);
    if (match !== null) starts.push({ ...line, match });
  }

  starts.forEach((start, i) => {
    const part = PART_OF_LABEL.get(start.match[1]);
    if (parts[part] !== null) return;
    parts[part] = sectionText.slice(start.at, starts[i + 1]?.at ?? sectionText.length).trimEnd();
    if (part === 'defect') defectRef = DEFECT_REF_RE.exec(start.text.slice(start.match[0].length));
  });
  const defectLine = defectRef === null ? null : safeNumber(defectRef[2]);
  return { ...parts, defectPath: defectLine === null ? null : defectRef[1], defectLine };
}

/** The amendment rows of an amendment file, one per section, and the text before its first section as unfit. */
function parseAmendments(text) {
  const { sections, before } = sectionsOf(text, amendmentHeading);
  return {
    rows: sections.map((section) => ({ n: section.n, text: section.text, retired: section.head.retired, head: section.head, ...amendmentParts(section.text) })),
    unfit: before === null ? [] : [{ n: before.n, reason: 'text before the first amendment heading' }],
  };
}

/**
 * The form of a question file's section heading as { kind, unitKey, launch, round, roles }: a question of refine or
 * investigate, whose unit is main, or of develop, an answer, or null for any other heading. The roles are the agent call
 * roles the heading names, none for an answer. A launch or round only finds rows, so it may be no safe integer.
 */
function questionHeading(heading) {
  const main = MAIN_QUESTION_RE.exec(heading);
  const old = OLD_REFINE_QUESTION_RE.exec(heading);
  const develop = DEVELOP_QUESTION_RE.exec(heading);
  const answer = ANSWER_RE.exec(heading);
  if (main) return { kind: 'question', unitKey: MAIN_UNIT, launch: Number(main[1]), round: Number(main[2]), roles: MAIN_QUESTION_ROLES[main[3]] };
  if (old) return { kind: 'question', unitKey: MAIN_UNIT, launch: null, round: Number(old[1]), roles: ['critic'] };
  if (develop) return { kind: 'question', unitKey: develop[1], launch: Number(develop[3]), round: Number(develop[2]), roles: [DEVELOP_ROLE] };
  return answer ? { kind: 'answer', unitKey: null, launch: Number(answer[1]), round: Number(answer[2]), roles: [] } : null;
}

/**
 * The question rows of a question file, one per question section with the first later answer section of its launch and
 * round, and as unfit the text before the first section, each section of no form and each answer no question takes.
 */
function parseQuestions(text) {
  const { sections, before } = sectionsOf(text, (line) => QUESTION_SECTION_RE.exec(line)?.[1].trimEnd() ?? null);
  const heads = sections.map((section) => ({ ...section, form: questionHeading(section.head) }));
  const used = new Set();
  const rows = [];
  const unfit = before === null ? [] : [{ n: before.n, reason: 'text before the first section' }];

  heads.forEach((section, i) => {
    if (section.form === null) unfit.push({ n: section.n, reason: 'a section that is no question and no answer' });
    if (section.form?.kind !== 'question') return;
    const answer = heads.slice(i + 1).find((later) => later.form?.kind === 'answer' && later.form.launch === section.form.launch && later.form.round === section.form.round);
    if (answer) used.add(answer);
    rows.push({
      n: section.n, text: section.text, retired: null, form: section.form, answer: answer?.text ?? null,
      state: answer ? QUESTION_STATES.answered : QUESTION_STATES.open,
    });
  });
  for (const section of heads.filter((held) => held.form?.kind === 'answer' && !used.has(held))) {
    unfit.push({ n: section.n, reason: 'an answer section that answers no question above it of its launch and round' });
  }
  return { rows, unfit: unfit.sort((a, b) => a.n - b.n) };
}

const LEDGER_PARSERS = Object.freeze({ dismissal: parseDismissals, decision: parseDecisions, amendment: parseAmendments, question: parseQuestions });

/**
 * A ledger or question file at `rel` below its state folder, parsed: its source, table, domain, the slug or name its
 * content keys hold, and its rows and unfit lines.
 */
function parseLedgerFile(rel, source) {
  const form = LEDGER_FILES.find((held) => held.re.test(rel));
  const slug = form.re.exec(rel).groups?.slug ?? null;
  return {
    source, table: form.table, domain: form.domain ?? null, slug, name: slug ?? path.posix.basename(rel),
    ...LEDGER_PARSERS[form.table](withoutBom(source.text), form.domain),
  };
}

/** Every ledger and question file of the state folders, parsed before the first write, with its state folder. */
function ledgerWork(states) {
  return states.flatMap((state) => state.runFiles.filter((file) => file.kind === null)
    .map((file) => ({ state: state.name, ...parseLedgerFile(file.rel, file.source) })));
}

/** The statements the ledger phase runs per row, each prepared once. */
function ledgerStatements(db) {
  return {
    launchByN: db.prepare('SELECT launch_id FROM launch WHERE run_id = ? AND n = ?'),
    memberBlocks: db.prepare('SELECT b.block_id FROM unit_block ub JOIN block b ON b.block_id = ub.block_id WHERE ub.unit_id = ? AND b.key = ? ORDER BY b.block_id'),
    unitInLaunchByKey: db.prepare('SELECT unit_id FROM unit WHERE launch_id = ? AND key = ?'),
    unitsInLaunchByMember: db.prepare(`SELECT DISTINCT u.unit_id FROM unit u JOIN unit_block ub ON ub.unit_id = u.unit_id
      JOIN block b ON b.block_id = ub.block_id WHERE u.launch_id = ? AND b.key = ?`),
    unitOfRunByKey: db.prepare(`SELECT u.unit_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id WHERE l.run_id = ? AND u.key = ?
      ORDER BY l.n DESC LIMIT 1`),
    unitOfRunByMember: db.prepare(`SELECT u.unit_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id JOIN unit_block ub ON ub.unit_id = u.unit_id
      JOIN block b ON b.block_id = ub.block_id WHERE l.run_id = ? AND b.key = ? ORDER BY l.n DESC, u.key LIMIT 1`),
    roundByN: db.prepare('SELECT round_id FROM round WHERE unit_id = ? AND n = ?'),
    roundOfRunByKey: db.prepare(`SELECT o.round_id FROM round o JOIN unit u ON u.unit_id = o.unit_id JOIN launch l ON l.launch_id = u.launch_id
      WHERE l.run_id = ? AND u.key = ? AND o.n = ? ORDER BY l.n DESC LIMIT 1`),
    roundOfRunByMember: db.prepare(`SELECT o.round_id FROM round o JOIN unit u ON u.unit_id = o.unit_id JOIN launch l ON l.launch_id = u.launch_id
      JOIN unit_block ub ON ub.unit_id = u.unit_id JOIN block b ON b.block_id = ub.block_id WHERE l.run_id = ? AND b.key = ? AND o.n = ?
      ORDER BY l.n DESC, u.key LIMIT 1`),
    unitsOfRun: db.prepare('SELECT u.unit_id, u.key FROM unit u JOIN launch l ON l.launch_id = u.launch_id WHERE l.run_id = ?'),
    unitBlocks: db.prepare('SELECT block_id FROM unit_block WHERE unit_id = ?'),
    blockOfKey: db.prepare('SELECT block_id FROM block WHERE plan_id = ? AND key = ?'),
    blocksOfKeyInProject: db.prepare('SELECT b.block_id FROM block b JOIN plan p ON p.plan_id = b.plan_id WHERE p.project_id = ? AND b.key = ? ORDER BY b.block_id'),
    entriesInForce: db.prepare(ENTRY_IN_FORCE),
    held: Object.fromEntries(Object.keys(LEDGER_PARSERS).map((table) => [table, db.prepare(`SELECT 1 FROM ${table} WHERE run_id = ? AND content_key = ?`)])),
    insert: {
      dismissal: db.prepare(`INSERT INTO dismissal(run_id, block_id, domain, kind, file_path, line_from, line_to, place_class, gist, reason,
          cited_path, cited_line, retired_at_launch_id, content_key, created_at, import_source_id, source_ordinal)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING dismissal_id AS id`),
      decision: db.prepare(`INSERT INTO decision(run_id, unit_id, round_id, block_id, kind, what_body_id, entry_id, retired_at_launch_id,
          content_key, created_at, import_source_id, source_ordinal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING decision_id AS id`),
      amendment: db.prepare(`INSERT INTO amendment(run_id, unit_id, round_id, round_case, block_id, body_id, clause_body_id, defect_path,
          defect_line, defect_why_body_id, built_body_id, retired_at_launch_id, content_key, created_at, import_source_id, source_ordinal)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING amendment_id AS id`),
      question: db.prepare(`INSERT INTO question(run_id, unit_id, round_id, body_id, state, answer_body_id, answered_by, content_key, created_at,
          import_source_id, source_ordinal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING question_id AS id`),
    },
  };
}

/** The launch `n` of a run, or null when the run lacks it or `n` is null. */
function launchIdByN(ctx, runId, n) {
  return n === null ? null : ctx.sql.launchByN.get(runId, n)?.launch_id ?? null;
}

/** The ids of the member blocks of key `key` of a unit. */
function memberBlocks(ctx, unitId, key) {
  return ctx.sql.memberBlocks.all(unitId, key).map((row) => row.block_id);
}

/** The unit of a launch whose key is `key`, else the one unit of the launch that holds a member block of key `key`, else null. */
function unitInLaunch(ctx, launchId, key) {
  const byKey = ctx.sql.unitInLaunchByKey.get(launchId, key);
  if (byKey) return byKey.unit_id;
  return oneOf(ctx.sql.unitsInLaunchByMember.all(launchId, key).map((row) => row.unit_id));
}

/**
 * The unit of a run whose key is `key`, else with `members` the first unit by key that holds a member block of key
 * `key`, each the newest launch first, else null.
 */
function unitOfRun(ctx, runId, key, { members = true } = {}) {
  const byKey = ctx.sql.unitOfRunByKey.get(runId, key);
  if (byKey || !members) return byKey?.unit_id ?? null;
  return ctx.sql.unitOfRunByMember.get(runId, key)?.unit_id ?? null;
}

const roundIdByN = (ctx, unitId, n) => ctx.sql.roundByN.get(unitId, n)?.round_id ?? null;

/**
 * Round `n` of a unit of a run whose key is `key`, else of a unit that holds a member block of key `key`, each from the
 * newest launch that holds such a round, else null. Round numbers restart in each launch, so an older launch may hold
 * the round a newer one lacks.
 */
function roundOfRun(ctx, runId, key, n) {
  const byKey = ctx.sql.roundOfRunByKey.get(runId, key, n);
  if (byKey) return byKey.round_id;
  return ctx.sql.roundOfRunByMember.get(runId, key, n)?.round_id ?? null;
}

/** The writer line of a block title that fits WRITER_TITLE as { run, key, members }, `run` undefined when the store lacks it, else null. */
function titleWriterLine(db, title) {
  const writer = WRITER_TITLE.exec(title ?? '');
  return writer === null ? null : { run: heldRunOf(db, writer[2]), key: writer[1], members: true };
}

/** The unit unitOfRun gives a writer line { run, key, members }, else null. */
const writerUnitOf = (ctx, line) => (line.run === undefined ? null : unitOfRun(ctx, line.run.run_id, line.key, { members: line.members }));

/** The run, block key and round number of a `**Closed by:**` section of the tool form, `run` undefined when the store lacks it, else null. */
function closingLineOf(db, note) {
  const closed = CLOSED_BY_RE.exec(note ?? '');
  return closed === null ? null : { run: heldRunOf(db, closed[3]), key: closed[1], n: safeNumber(closed[2]) };
}

/** The round roundOfRun gives a closing line, else null. */
const roundOfLine = (ctx, line) => (line?.run === undefined ? null : roundOfRun(ctx, line.run.run_id, line.key, line.n));

const holdKeyOf = (note) => PARKED_WITH.exec(note ?? '')?.[1];

/** The one block of the project `projectId` whose key a `**Parked with:**` section names, else null. */
function holdBlockOf(ctx, projectId, note) {
  const blockKey = holdKeyOf(note);
  return blockKey === undefined ? null : oneOf(ctx.sql.blocksOfKeyInProject.all(projectId, blockKey).map((row) => row.block_id));
}

/** Links the writer of each backlog plan whose title names one, and its entries, and the writer of each audit issue file's entries. */
function linkWriters(ctx) {
  const { db } = ctx;
  const titles = db.prepare(`SELECT br.title FROM block_revision br JOIN plan_revision pr ON pr.plan_revision_id = br.plan_revision_id
    WHERE pr.plan_id = ? ORDER BY pr.rev DESC, br.position`);
  const linkEntries = db.prepare("UPDATE entry SET writer_case = 'linked', writer_unit_id = ? WHERE plan_id = ? AND writer_case = 'unresolved'");
  const keysOf = db.prepare('SELECT file_keys_json FROM plan_revision WHERE plan_id = ? ORDER BY rev DESC LIMIT 1');
  const linkPlan = db.prepare("UPDATE plan SET writer_case = 'linked', writer_unit_id = ?, writer_block_id = ? WHERE plan_id = ?");

  for (const { plan_id: planId } of db.prepare("SELECT plan_id FROM plan WHERE writer_case = 'unresolved' ORDER BY plan_id").all()) {
    const line = titleWriterLine(db, titles.all(planId).map((row) => row.title).find((title) => WRITER_TITLE.test(title)));
    const unitId = line === null ? null : writerUnitOf(ctx, line);
    if (unitId === null) continue;
    linkPlan.run(unitId, oneOf(memberBlocks(ctx, unitId, line.key)), planId);
    linkEntries.run(unitId, planId);
  }
  // An audit issue file's plan name is `runs/<run>/issues/<file>`.
  for (const plan of db.prepare("SELECT plan_id, name FROM plan WHERE kind = 'audit-issues' ORDER BY plan_id").all()) {
    const runName = plan.name.split('/')[1];
    const unitKey = JSON.parse(keysOf.get(plan.plan_id)?.file_keys_json ?? 'null')?.frontmatter?.unit;
    const unitId = isText(unitKey) ? writerUnitOf(ctx, { run: heldRunOf(db, runName), key: unitKey, members: false }) : null;
    if (unitId !== null) linkEntries.run(unitId, plan.plan_id);
  }
}

/** Links the round of each entry's closing line of the tool form, and the block of each `**Parked with:**` line. */
function linkClosedAndHeld(ctx) {
  const { db } = ctx;
  const linkClosed = db.prepare("UPDATE entry SET closed_by_case = 'linked', closed_by_round_id = ?, closed_by_note = NULL WHERE entry_id = ?");
  const linkHeld = db.prepare("UPDATE entry SET held_case = 'linked', held_for_block_id = ?, hold_note = NULL WHERE entry_id = ?");
  for (const entry of db.prepare("SELECT entry_id, closed_by_note FROM entry WHERE closed_by_case = 'unresolved' ORDER BY entry_id").all()) {
    const roundId = roundOfLine(ctx, closingLineOf(db, entry.closed_by_note));
    if (roundId !== null) linkClosed.run(roundId, entry.entry_id);
  }
  for (const entry of db.prepare("SELECT entry_id, project_id, hold_note FROM entry WHERE held_case = 'unresolved' ORDER BY entry_id").all()) {
    const blockId = holdBlockOf(ctx, entry.project_id, entry.hold_note);
    if (blockId !== null) linkHeld.run(blockId, entry.entry_id);
  }
}

/**
 * Brings the unit_entry rows of via pulled of the unit of one pulled-list document `pulled` { unit_id, text, project_id }
 * in line with the ids of its text, each distinct trimmed line that is not blank. Each entry an id names by the rule of
 * api_v1_unit_result, an entry of a backlog plan of the run's project whose name ends in `/<the id without its last
 * -<n>>` and whose original_key, else key, is the id, a retired or gone entry included, gets a row at its newest
 * revision when the unit holds none, and a held row keeps the revision of the pull. A row stays while its entry's
 * heading id is an id of the text, and every other pull row of the unit is deleted. Returns { id, n, cause } at the
 * first line n of each id that names no entry and of each id that two or more entries hold.
 */
function alignPulls(db, pulled) {
  const entriesOfId = db.prepare(`SELECT e.entry_id FROM entry e JOIN plan p ON p.plan_id = e.plan_id WHERE p.project_id = ?1 AND p.kind = ?2
    AND substr(p.name, -length(?3) - 1) = '/' || ?3 AND coalesce(e.original_key, e.key) = ?4 ORDER BY e.entry_id`);
  const newest = db.prepare('SELECT entry_revision_id FROM entry_revision WHERE entry_id = ? ORDER BY n DESC LIMIT 1');
  const insert = db.prepare('INSERT OR IGNORE INTO unit_entry(unit_id, entry_id, via, entry_revision_id) VALUES (?, ?, ?, ?)');
  const drop = db.prepare('DELETE FROM unit_entry WHERE unit_id = ? AND entry_id = ? AND via = ?');
  const held = db.prepare(`SELECT ue.entry_id, coalesce(e.original_key, e.key) AS heading_id FROM unit_entry ue JOIN entry e ON e.entry_id = ue.entry_id
    WHERE ue.unit_id = ? AND ue.via = ?`).all(pulled.unit_id, PULLED_VIA);
  const firstLines = new Map();
  const unfit = [];

  for (const line of linesOf(pulled.text)) {
    // trim also drops a byte order mark before the first id.
    const id = line.text.trim();
    if (!isBlank(id) && !firstLines.has(id)) firstLines.set(id, line.n);
  }
  for (const row of held) if (!firstLines.has(row.heading_id)) drop.run(pulled.unit_id, row.entry_id, PULLED_VIA);
  for (const [id, n] of firstLines) {
    const backlogName = PULLED_BACKLOG_RE.exec(id)?.[1];
    const entries = backlogName === undefined ? [] : entriesOfId.all(pulled.project_id, PLAN_KINDS.backlog, backlogName, id);
    if (entries.length !== 1) unfit.push({ id, n, cause: entries.length === 0 ? UNFIT.noTarget : UNFIT.manyTargets });
    for (const entry of entries) insert.run(pulled.unit_id, entry.entry_id, PULLED_VIA, newest.get(entry.entry_id).entry_revision_id);
  }
  return unfit;
}

/** The reason of one id alignPulls returns, as the import lists it and the round load gives it after the file's path. */
const pullReason = ({ id, n, cause }) => `line ${n}: pulled ${id}: ${cause}`;

/** Runs alignPulls on the newest pulled-list document of each unit, and lists each id it returns once. */
function writePulled(ctx) {
  for (const pulled of ctx.db.prepare(`${PULLED_LISTS} ORDER BY d.document_id`).all(PULLED_KIND)) {
    for (const pull of alignPulls(ctx.db, pulled)) {
      ctx.report.unfit[pull.cause] += 1;
      ctx.report.listed.push({ section: SECTIONS.unfit, path: pulled.path, reason: pullReason(pull) });
    }
  }
}

/**
 * The block of each line of a ledger file by its block key or slug: for a develop ledger the one member block of the
 * units of the run whose key gives the file's slug, for a refine ledger the one block of that key in the plans of
 * `planPaths`, the args.planPath values of the run's records, else null.
 */
function ledgerBlockOf(ctx, run, file, planPaths) {
  if (file.table !== 'dismissal') return () => null;
  if (file.domain === DOMAINS.develop) {
    const units = ctx.sql.unitsOfRun.all(run.run_id).filter((unit) => slugGives(unit.key, file.slug));
    const ids = new Set(units.flatMap((unit) => ctx.sql.unitBlocks.all(unit.unit_id).map((row) => row.block_id)));
    const blockId = oneOf([...ids]);
    return () => blockId;
  }
  const planIds = new Set(planPaths.map((planPath) => heldPlanOf(ctx.db, planPath)?.plan_id).filter((id) => id !== undefined));
  return (row) => oneOf([...planIds].map((planId) => ctx.sql.blockOfKey.get(planId, row.blockKey)?.block_id).filter((id) => id !== undefined));
}

/** The effective time of a ledger row's events: the latest end of its run's records, else its file's modification time with a note. */
function ledgerTime(ctx, run, source) {
  const ends = ctx.index.filter((entry) => entry.endTime !== null && folded(entry.runKey) === folded(run.key)).map((entry) => entry.endTime);
  return ends.length > 0 ? { effectiveAt: Math.max(...ends), note: null } : { effectiveAt: source.mtime, note: MTIME_NOTE };
}

/** The one entry in force of the project `projectId` whose heading id is `id`, else null, as the entry load links a listed id. */
const entryInForce = (ctx, projectId, id) => (id === null ? null : oneOf(ctx.sql.entriesInForce.all(projectId, id).map((row) => row.entry_id)));

/** The unit, round and round case of a heading that names a block or unit key, a launch and a round. */
function headingPlace(ctx, run, { unitKey, launch, round }) {
  const launchId = launchIdByN(ctx, run.run_id, launch ?? 0);
  const unitId = launchId === null ? null : unitInLaunch(ctx, launchId, unitKey);
  const roundId = unitId === null ? null : roundIdByN(ctx, unitId, round);
  return { unitId, roundId, roundCase: roundId === null ? LINK_CASES.unresolved : LINK_CASES.linked };
}

/** Inserts the row of one ledger line or section and returns its id. */
function insertLedgerRow(ctx, run, file, row, common) {
  const { db, sql } = ctx;
  const values = [common.contentKey, ctx.now, common.sourceId, row.n];
  if (file.table === 'dismissal') {
    return sql.insert.dismissal.get(run.run_id, common.blockId, file.domain, row.kind, row.filePath, row.lineFrom, row.lineTo, row.placeClass, row.gist, row.reason,
        row.citedPath, row.citedLine, common.retiredId, ...values).id;
  }
  if (file.table === 'decision') {
    const place = row.head.blockKey === null ? { unitId: null, roundId: null }
      : headingPlace(ctx, run, { unitKey: row.head.blockKey, launch: row.head.launch, round: row.head.round });
    const blockId = place.unitId === null ? null : oneOf(memberBlocks(ctx, place.unitId, row.head.blockKey));
    return sql.insert.decision.get(run.run_id, place.unitId, place.roundId, blockId, row.kind, storeBody(db, row.text).body_id,
        entryInForce(ctx, run.project_id, row.entryKey), common.retiredId, ...values).id;
  }
  if (file.table === 'amendment') {
    const place = row.head.blockKey === null ? { unitId: null, roundId: null, roundCase: LINK_CASES.none }
      : headingPlace(ctx, run, { unitKey: row.head.blockKey, launch: row.head.launch, round: row.head.round });
    const blockId = place.unitId === null ? null : oneOf(memberBlocks(ctx, place.unitId, row.head.blockKey));
    countWritten(ctx, `amendment of round_case ${place.roundCase}`);
    return sql.insert.amendment.get(run.run_id, place.unitId, place.roundId, place.roundCase, blockId, storeBody(db, row.text).body_id, bodyIdOf(db, row.clause),
        row.defectPath, row.defectLine, bodyIdOf(db, row.defect), bodyIdOf(db, row.built), common.retiredId, ...values).id;
  }
  const place = headingPlace(ctx, run, row.form);
  countWritten(ctx, `question of state ${row.state}`);
  return sql.insert.question.get(run.run_id, place.unitId, place.roundId, storeBody(db, row.text).body_id, row.state, bodyIdOf(db, row.answer),
      row.answer === null ? null : OPERATOR_ACTOR, ...values).id;
}

/**
 * Writes the rows of one ledger or question file of a run: one per line or section that fits its form and whose content
 * key no row of the run holds, with the launch its retired mark names. It counts and lists the rest in `report`, adds
 * the status events of question state and of each retirement to ctx.events, then fills the links of its records by
 * linkRecords, so the import and the ledger load link a row by one rule.
 */
function writeLedgerFile(ctx, run, file) {
  const sourceId = sourceIdOf(ctx, file.source);
  const planPaths = ctx.index.filter((entry) => folded(entry.runKey) === folded(run.key) && entry.launchPlanPath !== null).map((entry) => entry.launchPlanPath);
  const blockOf = ledgerBlockOf(ctx, run, file, planPaths);
  const time = ledgerTime(ctx, run, file.source);
  const held = ctx.sql.held[file.table];
  const records = recordsOf(file);
  const listUnfit = (n, kind, reason) => {
    ctx.report.unfit[kind] += 1;
    ctx.report.listed.push({ section: SECTIONS.unfit, path: file.source.path, reason: `line ${n}: ${reason}` });
  };

  for (const line of file.unfit) listUnfit(line.n, UNFIT.ledgerForm, line.reason);
  for (const { row, key: contentKey } of records) {
    if (held.get(run.run_id, contentKey)) {
      ctx.report.unfit[UNFIT.repeatedRecord] += 1;
      continue;
    }
    const retiredId = row.retired === null ? null : launchIdByN(ctx, run.run_id, Number(row.retired));
    if (row.retired !== null && retiredId === null) listUnfit(row.n, UNFIT.retiredNoLaunch, `RETIRED launch ${row.retired}: ${UNFIT.retiredNoLaunch}`);
    const id = insertLedgerRow(ctx, run, file, row, { contentKey, sourceId, retiredId, blockId: blockOf(row) });
    ctx.report.written[file.table] += 1;
    if (file.table === 'dismissal') ctx.report.written[`dismissal of kind ${row.kind}`] += 1;
    if (file.table === 'decision') ctx.report.written[`decision of kind ${row.kind}`] += 1;
    if (retiredId !== null) ctx.events.push({ table: file.table, id, field: 'retired_at_launch_id', value: String(retiredId), ...time });
    if (file.table === 'question') ctx.events.push({ table: 'question', id, field: 'state', value: row.state, ...time });
  }
  linkRecords({ ...ctx, run, load: ctx.links }, file, records);
}

/**
 * The ledger phase, inside withWrite: the link step, which links the writers, closing rounds and held blocks of the
 * entries and writes the unit_entry rows of the pulled lists, then the rows of each ledger and question file of a state
 * folder that got a run, with their links. It counts in `report` the rows per table and kind and the links per case,
 * and returns the status events of the history step.
 */
function writeLedgers(db, work, report, now) {
  // The load's statements go under `links`, since sourceIdOf reads a ctx that holds `load` as a load's and writes its source time and version.
  const ctx = { db, sql: ledgerStatements(db), links: loadStatements(db), now, report, index: work.index, events: [] };
  const labels = [
    ...LEDGER_TABLES, ...DISMISSAL_KINDS.map((kind) => `dismissal of kind ${kind}`), ...DECISION_KINDS.map((kind) => `decision of kind ${kind}`),
    ...Object.values(LINK_CASES).map((linkCase) => `amendment of round_case ${linkCase}`), ...Object.values(QUESTION_STATES).map((state) => `question of state ${state}`),
  ];
  for (const label of labels) report.written[label] = 0;
  linkWriters(ctx);
  linkClosedAndHeld(ctx);
  writePulled(ctx);
  report.written.unit_entry = db.prepare('SELECT count(*) AS n FROM unit_entry WHERE via = ?').get(PULLED_VIA).n;
  for (const file of work.ledgerFiles) {
    const run = heldRunOf(db, file.state);
    if (run !== undefined) writeLedgerFile(ctx, run, file);
  }
  for (const [table, column] of LINK_COLUMNS) {
    for (const linkCase of Object.values(LINK_CASES)) {
      report.written[`${table}.${column} ${linkCase}`] = db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`).get(linkCase).n;
    }
  }
  return ctx.events;
}

// ---- ledger load

// The importer_version of each import_source row the ledger load adds, so a reader tells it from a row of the import,
// from a row of the entry load, whose version is ENTRY_LOADER_VERSION, and from a row of the round load and of the notes
// load, whose version is ROUND_LOADER_VERSION.
const LOADER_VERSION = 'ledger-load-1';
const LOAD_ACTOR = 'tool';
const GATE_FOLDER = 'gate';
const RETIRED_FIELD = 'retired_at_launch_id';
// A question has no retirement column, so a question file that is gone withdraws nothing.
const WITHDRAWN_TABLES = ['dismissal', 'amendment', 'decision'];
// The places where the parsers read a retired mark: a line start, after a `- ` list marker, and after `## ` in an
// amendment heading.
const MARK_AT_RE = /^(## |- )?RETIRED launch \d+: /;
// The link each table's rows take, set only while empty. The unit of a dismissal must hold its block as a member, since
// the trigger dismissal_run_update refuses another block.
const LINK_UPDATES = Object.freeze({
  dismissal: `UPDATE dismissal SET unit_id = ?1 WHERE dismissal_id = ?2 AND unit_id IS NULL
    AND (block_id IS NULL OR EXISTS (SELECT 1 FROM unit_block ub WHERE ub.unit_id = ?1 AND ub.block_id = dismissal.block_id))`,
  amendment: 'UPDATE amendment SET created_by_call_id = ? WHERE amendment_id = ? AND created_by_call_id IS NULL',
  decision: 'UPDATE decision SET created_by_call_id = ? WHERE decision_id = ? AND created_by_call_id IS NULL',
  question: 'UPDATE question SET created_by_call_id = ? WHERE question_id = ? AND created_by_call_id IS NULL',
});
// The place a row whose round was unresolved takes once the store holds the round, as insertLedgerRow gives it, so
// the row's round agrees with the round of its call.
const PLACE_UPDATES = Object.freeze({
  amendment: `UPDATE amendment SET unit_id = ?, round_id = ?, round_case = '${LINK_CASES.linked}', block_id = ? WHERE amendment_id = ? AND round_id IS NULL`,
  decision: 'UPDATE decision SET unit_id = ?, round_id = ?, block_id = ? WHERE decision_id = ? AND round_id IS NULL',
  question: 'UPDATE question SET unit_id = ?, round_id = ? WHERE question_id = ? AND round_id IS NULL',
});
// The backlog entry a decision row takes once the store holds it, set only while empty.
const ENTRY_UPDATES = Object.freeze({ decision: 'UPDATE decision SET entry_id = ? WHERE decision_id = ? AND entry_id IS NULL' });

const unreadableCause = (err) => `the file cannot be read, so the load left it out: ${err.message}`;
const NOT_TEXT_CAUSE = 'the file is no UTF-8 text, so the load left it out';

/** The folder as canonicalPath gives it, or as given when that form cannot be made. */
function folderShown(folder) {
  try {
    return canonicalPath(folder);
  } catch {
    return String(folder);
  }
}

/**
 * The ledger files of the state folder `folder` in the order of their paths below it, as { rel, source } with the
 * source's path in canonical form, the path below the folder of every entry at a ledger file's name, and one file line
 * per entry it leaves out, or null when the folder is missing.
 */
function readLedgerFolder(folder) {
  const entries = [];
  const files = [];
  const lines = [];
  const walk = (rel) => {
    for (const dirent of readdirSync(rel === '' ? folder : `${folder}/${rel}`, { withFileTypes: true })) {
      const child = rel === '' ? dirent.name : `${rel}/${dirent.name}`;
      if (rel === '' && dirent.name === GATE_FOLDER && dirent.isDirectory()) walk(child);
      else if (LEDGER_FILES.some((form) => form.re.test(child))) entries.push({ rel: child, dirent });
    }
  };

  // canonicalPath refuses a folder that is no path text, which existsSync would read as a missing folder.
  const base = canonicalPath(folder);
  if (!existsSync(folder)) return null;
  walk('');
  for (const { rel, dirent } of entries.sort((a, b) => compareText(a.rel, b.rel))) {
    const filePath = `${base}/${rel}`;
    let source = null;
    if (!dirent.isFile()) {
      lines.push(`${filePath}: the entry is no file, so the load left it out`);
      continue;
    }
    try {
      source = { ...readSource(`${folder}/${rel}`), path: filePath };
    } catch (err) {
      lines.push(`${filePath}: ${unreadableCause(err)}`);
      continue;
    }
    if (isUtf8Text(source)) files.push({ rel, source });
    else lines.push(`${filePath}: ${NOT_TEXT_CAUSE}`);
  }
  return { base, files, lines, present: new Set(entries.map((entry) => entry.rel)) };
}

/**
 * The statements of a load that find the last load of a path and the path's latest imported_at, and the importer_version
 * `version` of the source rows it adds, which sourceIdOf reads.
 */
const sourceStatements = (db, version) => ({
  lastLoad: db.prepare(`SELECT s.import_source_id, s.sha256, b.text FROM import_source s JOIN document_body b ON b.body_id = s.body_id
    WHERE s.path = ? ORDER BY s.imported_at DESC, s.import_source_id DESC LIMIT 1`),
  latestAt: db.prepare('SELECT max(imported_at) AS at FROM import_source WHERE path = ?'),
  version,
});

/** The statements the ledger load runs, each prepared once: per table of LEDGER_PARSERS, and the shared ones. */
function loadStatements(db) {
  const tables = Object.fromEntries(Object.keys(LEDGER_PARSERS).map((table) => {
    const id = `${table}_id`;
    const isQuestion = table === 'question';
    return [table, {
      byKey: db.prepare(`SELECT ${id} AS id, ${isQuestion ? 'NULL AS retired, state' : `${RETIRED_FIELD} AS retired`} FROM ${table}
        WHERE run_id = ? AND content_key = ?`),
      ofRun: db.prepare(`SELECT t.${id} AS id, t.content_key AS key, ${isQuestion ? 'NULL' : `t.${RETIRED_FIELD}`} AS retired, s.path FROM ${table} t
        LEFT JOIN import_source s ON s.import_source_id = t.import_source_id WHERE t.run_id = ? ORDER BY t.${id}`),
      setRetired: isQuestion ? null : db.prepare(`UPDATE ${table} SET ${RETIRED_FIELD} = ? WHERE ${id} = ?`),
      rekey: isQuestion ? null : db.prepare(`UPDATE ${table} SET content_key = ? WHERE ${id} = ?`),
      link: LINK_UPDATES[table] === undefined ? null : db.prepare(LINK_UPDATES[table]),
      place: PLACE_UPDATES[table] === undefined ? null : db.prepare(PLACE_UPDATES[table]),
      entry: ENTRY_UPDATES[table] === undefined ? null : db.prepare(ENTRY_UPDATES[table]),
    }];
  }));
  return {
    ...sourceStatements(db, LOADER_VERSION),
    tables,
    unitsByLaunch: db.prepare('SELECT u.unit_id, u.key, l.n FROM unit u JOIN launch l ON l.launch_id = u.launch_id WHERE l.run_id = ? ORDER BY l.n DESC, u.key'),
    callOfRound: db.prepare("SELECT agent_call_id FROM agent_call WHERE round_id = ? AND role = ? AND part = ''"),
    changes: db.prepare('SELECT total_changes() AS n'),
    answer: db.prepare('UPDATE question SET state = ?, answer_body_id = ?, answered_by = ?, answered_at = ? WHERE question_id = ?'),
  };
}

/** The args.planPath of each workflow run of the run's launches, resolved under its args.root as namedPlanPaths resolves it. */
function runPlanPaths(db, runId) {
  return db.prepare(`SELECT w.args_json FROM workflow_run w JOIN launch l ON l.launch_id = w.launch_id
    WHERE l.run_id = ? AND w.args_json IS NOT NULL ORDER BY w.workflow_run_id`).all(runId)
    .map((row) => namedPlanPaths(JSON.parse(row.args_json)).launchPlanPath).filter((planPath) => planPath !== null);
}

/** The path below a state folder of the `table` file that a source path of the state folder `runKey` names, or null. */
function ledgerRelOf(sourcePath, runKey, table) {
  const segments = sourcePath.split('/');
  const fits = (rel) => LEDGER_FILES.some((form) => form.table === table && form.re.test(rel)) && folded(sourcePath).endsWith(folded(`/${runKey}/${rel}`));
  return [segments.slice(-2).join('/'), segments.at(-1)].find(fits) ?? null;
}

/** The rows of the run in `table` whose source path ends with the file's path below the state folder, both folded. */
function rowsOfFile(ctx, table, rel) {
  const suffix = folded(`/${ctx.run.key}/${rel}`);
  return ctx.load.tables[table].ofRun.all(ctx.run.run_id).filter((row) => row.path !== null && folded(row.path).endsWith(suffix));
}

/**
 * The imported_at of a source row the load writes: its now, raised to one past the path's latest row when that is not
 * earlier, so the last load follows the order of commits whatever the callers' clocks give.
 */
function loadedAt(ctx, sourcePath) {
  const latest = ctx.load.latestAt.get(sourcePath).at;
  return latest === null ? ctx.now : Math.max(ctx.now, latest + 1);
}

/** The import_source id of a file's text: the row of its last load when the text equals it, else the row sourceIdOf writes. */
const loadSourceId = (ctx, lastLoad, source) => (lastLoad?.sha256 === source.sha256 ? lastLoad.import_source_id : sourceIdOf(ctx, source));

/**
 * Runs `loadFile`, the writes of one file, and drops the lines it gave when `sameText`, the file's text equals that of
 * its last load, and it changed no row, so a file whose text and rows agree writes nothing and gives no line.
 */
function settleFile(ctx, sameText, loadFile) {
  const lineCount = ctx.lines.length;
  const changes = ctx.load.changes.get().n;
  loadFile();
  if (sameText && ctx.load.changes.get().n === changes) ctx.lines.length = lineCount;
}

/** The content key of a marked record's unmarked text. */
const unmarkedKeyOf = (file, row) => contentKeyOf(file.table, file.name, row.text.replace(MARK_AT_RE, '$1'));

/** The records of a parsed ledger file, each { row, key } with the row's content key, as linkRecords reads them. */
const recordsOf = (file) => file.rows.map((row) => ({ row, key: contentKeyOf(file.table, file.name, row.text) }));

/** One status_event at the load's now with the actor tool and no cause, through addEvent of store-plan.mjs. */
function writeEvent(ctx, table, id, field, oldValue, newValue) {
  addEvent(ctx.db, { table, id, field, from: oldValue, to: newValue, actor: LOAD_ACTOR, effectiveAt: ctx.now, note: null, now: ctx.now });
}

const recordLine = (ctx, file, n, cause) => ctx.lines.push(`${file.path}: line ${n}: ${cause}`);
const rowLine = (ctx, file, id, cause) => ctx.lines.push(`${file.path}: ${file.table} ${id}: ${cause}`);
const markCause = (n, outcome) => `RETIRED launch ${n}: ${UNFIT.retiredNoLaunch}, so ${outcome}`;
const newestOutcome = (ctx) => (ctx.newest === null ? 'the row stays in force, since the run has no launch' : `the row is retired with launch ${ctx.newest.n}`);

/** Sets the retired launch of a row that held `oldLaunchId`, null when in force, and writes its event. */
function retireRow(ctx, table, id, launchId, oldLaunchId) {
  ctx.load.tables[table].setRetired.run(launchId, id);
  writeEvent(ctx, table, id, RETIRED_FIELD, oldLaunchId === null ? null : String(oldLaunchId), String(launchId));
}

/**
 * The cases of a marked record: marked held, marked late, gains mark, rekey and marked new. A retirement that the
 * mark's launch cannot take, since the run lacks it, takes the newest launch of the run, else writes nothing.
 */
function loadMarked(ctx, file, record, insert) {
  const sql = ctx.load.tables[file.table];
  const markN = record.row.retired;
  const markLaunch = launchIdByN(ctx, ctx.run.run_id, Number(markN));
  const retireWith = markLaunch ?? ctx.newest?.launch_id ?? null;
  const held = sql.byKey.get(ctx.run.run_id, record.key);
  const unmarked = held ? undefined : sql.byKey.get(ctx.run.run_id, unmarkedKeyOf(file, record.row));
  const row = held ?? unmarked;
  const lacking = (outcome) => recordLine(ctx, file, record.row.n, markCause(markN, outcome));

  if (row === undefined) {
    const id = insertLedgerRow(ctx, ctx.run, file, record.row, { ...insert, contentKey: record.key, retiredId: retireWith, blockId: insert.blockOf(record.row) });
    if (retireWith !== null) writeEvent(ctx, file.table, id, RETIRED_FIELD, null, String(retireWith));
    if (markLaunch === null) lacking(newestOutcome(ctx));
    return;
  }
  if (row.retired !== null) {
    if (row === unmarked) sql.rekey.run(record.key, row.id);
    if (markLaunch !== null && row.retired !== markLaunch) retireRow(ctx, file.table, row.id, markLaunch, row.retired);
    if (markLaunch === null) lacking('the row keeps its retirement');
    return;
  }
  if (retireWith === null) {
    lacking(newestOutcome(ctx));
    return;
  }
  if (row === unmarked) sql.rekey.run(record.key, row.id);
  retireRow(ctx, file.table, row.id, retireWith, null);
  if (markLaunch === null) lacking(newestOutcome(ctx));
}

/** The cases of an unmarked record: held, return and new, and the answer of a held open question. */
function loadUnmarked(ctx, file, record, insert) {
  const sql = ctx.load.tables[file.table];
  const { row } = record;
  const held = sql.byKey.get(ctx.run.run_id, record.key);

  if (held === undefined) {
    const id = insertLedgerRow(ctx, ctx.run, file, row, { ...insert, contentKey: record.key, retiredId: null, blockId: insert.blockOf(row) });
    if (file.table === 'question') writeEvent(ctx, 'question', id, 'state', null, row.state);
    return;
  }
  if (held.retired !== null) {
    sql.setRetired.run(null, held.id);
    writeEvent(ctx, file.table, held.id, RETIRED_FIELD, String(held.retired), null);
    recordLine(ctx, file, row.n, `the row ${file.table} ${held.id} returns to force, since its record stands in the file again`);
    return;
  }
  if (file.table === 'question' && row.answer !== null && held.state === QUESTION_STATES.open) {
    ctx.load.answer.run(QUESTION_STATES.answered, storeBody(ctx.db, row.answer).body_id, OPERATOR_ACTOR, ctx.now, held.id);
    writeEvent(ctx, 'question', held.id, 'state', QUESTION_STATES.open, QUESTION_STATES.answered);
  }
}

/** The keys of the records of the text of the file's last load, or null when the store holds no load of its path. */
function lastLoadKeys(rel, lastLoad) {
  if (lastLoad === undefined) return null;
  const parsed = parseLedgerFile(rel, { text: lastLoad.text });
  return new Set(parsed.rows.map((row) => contentKeyOf(parsed.table, parsed.name, row.text)));
}

/**
 * The withdraw case of a row of the file that no record names: a row in force is retired with the newest launch. A row
 * that stays gives its line when `before`, the keys of the last load's text, is null or names it, so the line comes on
 * the load where its record left and not on each later text.
 */
function withdrawRow(ctx, file, row, before) {
  const leftNow = before === null || before.has(row.key);
  if (file.table === 'question') {
    if (leftNow) rowLine(ctx, file, row.id, 'its record left the file, and a question stays in the store');
    return;
  }
  if (row.retired !== null) return;
  if (ctx.newest === null) {
    if (leftNow) rowLine(ctx, file, row.id, 'its record left the file, and the run has no launch, so the row stays in force');
    return;
  }
  retireRow(ctx, file.table, row.id, ctx.newest.launch_id, null);
  rowLine(ctx, file, row.id, `its record left the file, so the row is retired with launch ${ctx.newest.n}`);
}

/**
 * The unit a dismissal file's declined findings take: the one unit whose key gives the file's slug, of the run's newest
 * launch that holds such a unit, else null. A refine ledger has no slug, so its rows take none.
 */
function slugUnitOf(ctx, file) {
  const units = ctx.load.unitsByLaunch.all(ctx.run.run_id).filter((unit) => slugGives(unit.key, file.slug));
  return oneOf(units.filter((unit) => unit.n === units[0].n).map((unit) => unit.unit_id));
}

/**
 * The links of an amendment's or a question's heading, or of a decision's head, as { place, callId }. The place is the
 * values of PLACE_UPDATES from the round headingPlace finds from the heading's unit, launch and round, with an
 * amendment's or a decision's block as insertLedgerRow gives it, else null. The call is the one call of a role the
 * heading names, with part '', on that round, else null. An amendment heading of no `Plan amendment:` form and a
 * decision line of no `<block id> r<n>, launch <n>` form name no unit, so they find neither.
 */
function headingLinksOf(ctx, file, row) {
  const isQuestion = file.table === 'question';
  const heading = isQuestion ? row.form : { unitKey: row.head.blockKey, launch: row.head.launch, round: row.head.round, roles: [DEVELOP_ROLE] };
  const { unitId, roundId } = headingPlace(ctx, ctx.run, heading);
  const callId = oneOf(heading.roles.map((role) => ctx.load.callOfRound.get(roundId, role)?.agent_call_id).filter((id) => id !== undefined));
  if (roundId === null) return { place: null, callId };
  return { place: isQuestion ? [unitId, roundId] : [unitId, roundId, oneOf(memberBlocks(ctx, unitId, heading.unitKey))], callId };
}

/**
 * Fills the empty links of the rows that the records of a file name by their key, and a marked record also by its
 * unmarked key: a develop dismissal's unit when that unit holds its block or it has none, an amendment's, a decision's
 * or a question's round, when it was unresolved, and agent call, and a decision's backlog entry. A link the store
 * cannot give stays empty for a later load.
 */
function linkRecords(ctx, file, records) {
  const sql = ctx.load.tables[file.table];
  if (sql.link === null) return;
  const isDismissal = file.table === 'dismissal';
  const unitId = isDismissal ? slugUnitOf(ctx, file) : null;

  for (const { row, key } of records) {
    const heading = isDismissal ? null : headingLinksOf(ctx, file, row);
    const place = heading?.place ?? null;
    const target = isDismissal ? unitId : heading.callId;
    const entryId = sql.entry === null ? null : entryInForce(ctx, ctx.run.project_id, row.entryKey);
    for (const named of row.retired === null ? [key] : [key, unmarkedKeyOf(file, row)]) {
      const held = sql.byKey.get(ctx.run.run_id, named);
      if (held && place !== null) sql.place.run(...place, held.id);
      if (held && target !== null) sql.link.run(target, held.id);
      if (held && entryId !== null) sql.entry.run(entryId, held.id);
    }
  }
}

/**
 * Loads one ledger file, as settleFile runs it: its unfit lines, its marked records, then its unmarked records, then
 * the rows of the file that no record's key names, then the links of its records. A record whose key an earlier record
 * of the file gave writes nothing.
 */
function loadLedgerFile(ctx, { rel, source }) {
  const lastLoad = ctx.load.lastLoad.get(source.path);
  const parsed = parseLedgerFile(rel, source);
  const file = { ...parsed, path: source.path };
  const records = recordsOf(parsed);
  const before = lastLoadKeys(rel, lastLoad);
  const named = new Set(records.map((record) => record.key));
  const done = new Set();

  settleFile(ctx, lastLoad?.sha256 === source.sha256, () => {
    const insert = { sourceId: loadSourceId(ctx, lastLoad, source), blockOf: ledgerBlockOf(ctx, ctx.run, parsed, ctx.planPaths) };
    for (const line of parsed.unfit) recordLine(ctx, file, line.n, line.reason);
    for (const record of [...records.filter((held) => held.row.retired !== null), ...records.filter((held) => held.row.retired === null)]) {
      if (done.has(record.key)) continue;
      done.add(record.key);
      if (record.row.retired === null) loadUnmarked(ctx, file, record, insert);
      else loadMarked(ctx, file, record, insert);
    }
    for (const row of rowsOfFile(ctx, parsed.table, rel)) {
      if (!named.has(row.key)) withdrawRow(ctx, file, row, before);
    }
    linkRecords(ctx, file, records);
  });
}

/**
 * Withdraws the rows in force of each dismissal, amendment and decision file that the folder no longer holds as an
 * entry, as settleFile runs it, and records the empty text as that file's last load, so a restored file is parsed
 * again. A run with no launch keeps those rows in force, and a run that gains a launch withdraws them on its next load.
 */
function withdrawGoneFiles(ctx, read) {
  const empty = { text: '', sha256: sha256('') };
  const gone = new Map();
  for (const table of WITHDRAWN_TABLES) {
    for (const row of ctx.load.tables[table].ofRun.all(ctx.run.run_id).filter((held) => held.retired === null && held.path !== null)) {
      const rel = ledgerRelOf(row.path, ctx.run.key, table);
      if (rel !== null && !read.present.has(rel)) gone.set(rel, table);
    }
  }
  for (const [rel, table] of [...gone].sort(([a], [b]) => compareText(a, b))) {
    const file = { table, path: `${read.base}/${rel}` };
    const lastLoad = ctx.load.lastLoad.get(file.path);
    const before = lastLoadKeys(rel, lastLoad);
    const inForce = rowsOfFile(ctx, table, rel).filter((row) => row.retired === null);
    settleFile(ctx, lastLoad?.sha256 === empty.sha256, () => {
      ctx.lines.push(`${file.path}: the file is gone, so the load reads its text as empty`);
      loadSourceId(ctx, lastLoad, { path: file.path, ...empty });
      for (const row of inForce) withdrawRow(ctx, file, row, before);
    });
  }
}

/** The writes of one load, inside withWrite, which returns its record, row and file lines. */
function writeLedgerLoad(db, runId, read, now) {
  const run = db.prepare('SELECT run_id, project_id, key FROM run WHERE run_id = ?').get(runId);
  if (run === undefined) throw new StoreError(STORE_ERRORS.badInput, `The store holds no run of run_id ${runId}.`);
  // Rows are found by the run key and named by the folder's real name, so the two must agree.
  if (folded(lastSegment(read.base)) !== folded(run.key)) {
    throw new StoreError(STORE_ERRORS.badInput, `The folder ${read.base} is no state folder of the run ${run.key}, since its real name is not the run key.`);
  }
  const ctx = {
    db, sql: ledgerStatements(db), load: loadStatements(db), now, report: null, run, lines: [],
    newest: db.prepare('SELECT launch_id, n FROM launch WHERE run_id = ? ORDER BY n DESC LIMIT 1').get(run.run_id) ?? null,
    planPaths: runPlanPaths(db, run.run_id),
  };
  for (const file of read.files) loadLedgerFile(ctx, file);
  withdrawGoneFiles(ctx, read);
  return ctx.lines;
}

/** The folder line of a load of `folder` that `err` stopped before it wrote anything. */
export const loadFailureLine = (folder, err) => `${folderShown(folder)}: the load wrote nothing for the folder, and the next load tries again: ${err.message}`;

/**
 * Loads the ledger files of the state folder `folder` of the run `runId` into the store `db`, so a row of the four
 * ledger tables is in force when and only when its record stands in its file with no retired mark. A missing folder
 * writes nothing and gives no line, and a folder whose real name is not the run's key gives the folder line. It parses
 * every file it reads, and a file whose text equals that of its last load, the import's or a load's, and whose cases
 * and links change no row writes nothing and gives no line, so no time decides whether a load writes. A row takes its
 * unit, or its round and its agent call, and a decision its backlog entry, where the store holds them. It reads the
 * files before its one transaction, and returns { lines }: a record line `<path>: line <n>: <cause>`, a row line
 * `<path>: <table> <id>: <cause>`, a file line `<path>: <cause>` or a folder line `<folder>: <cause>`. A busy store
 * throws its StoreError, and any other error rolls the folder back and gives one folder line. Each write checks the
 * store against `schema.version`.
 */
export function loadLedgerFolder(db, { folder, runId, now = Date.now(), schema = STORE_SCHEMA }) {
  try {
    const read = readLedgerFolder(folder);
    if (read === null) return { lines: [] };
    const lines = withWrite(db, (conn) => writeLedgerLoad(conn, runId, read, now), { schemaVersion: schema.version });
    return { lines: [...read.lines, ...lines] };
  } catch (err) {
    if (err instanceof StoreError && err.code === STORE_ERRORS.busy) throw err;
    return { lines: [loadFailureLine(folder, err)] };
  }
}

// ---- round load

// The importer_version of each import_source row the round load and the notes load add, so a reader tells it from a row
// of the import, of the ledger load and of the entry load.
const ROUND_LOADER_VERSION = 'round-load-1';
const PASS_ENGINES = [DEVELOP_ENGINE, REFINE_ENGINE];
// The folders directly in a launch folder that hold no round file: scripts, which the import leaves out too, and the
// kept copies of launch.mjs --keep.
const ROUND_LEFT_OUT_FOLDERS = [SCRIPTS_FOLDER, KEPT_FOLDER];

/**
 * Whether a folder is at `folder`, which a missing path, a path through a file and a path that names a file are not.
 * Any other stat error throws, so it reaches the load's folder line, where isFolder would read it as no folder.
 */
function isFolderThere(folder) {
  try {
    return statSync(folder).isDirectory();
  } catch (err) {
    if (ABSENT_CODES.has(err.code)) return false;
    throw err;
  }
}

/** The canonical path of the runs folder of the root `root`, which the round load and the notes load check a folder against. */
const runsFolderOf = (root) => canonicalPath(`${canonicalPath(root)}/${RUNS_FOLDER}`);

/**
 * The paths below the folder `folder` of a load of its files in the order of their paths, apart from those of a scratch
 * folder at any depth and of a folder directly in it whose folded name `leftOutFolders` holds, or null when the folder
 * is gone. It follows no link.
 */
function loadFolderFiles(folder, leftOutFolders) {
  const rels = [];
  const walk = (rel) => {
    for (const dirent of readdirSync(rel === '' ? folder : `${folder}/${rel}`, { withFileTypes: true })) {
      const child = rel === '' ? dirent.name : `${rel}/${dirent.name}`;
      const leftOut = isScratchFolder(dirent.name) || (rel === '' && leftOutFolders.includes(folded(dirent.name)));
      if (dirent.isFile()) rels.push(child);
      else if (dirent.isDirectory() && !leftOut) walk(child);
    }
  };

  if (!isFolderThere(folder)) return null;
  walk('');
  return rels.sort(compareText);
}

/**
 * The unit id of a form in the launch: the first unit in key order whose key gives the form's slug by hashedSlug, or the
 * unit main, undefined when the launch lacks it, and null for a form of launch scope.
 */
function roundUnitId(ctx, launchId, form) {
  const units = launchUnits(ctx, launchId);
  if (form.unit === UNIT_FORMS.slug) return units.find((unit) => hashedSlug(unit.key) === form.slug)?.unit_id;
  if (form.unit === UNIT_FORMS.main) return units.find((unit) => unit.key === MAIN_UNIT)?.unit_id;
  return null;
}

/**
 * The source of the file `file` { rel, path } below `folder` of a load, with `file.path` as its path, or null after its
 * file line when it cannot be read or is no UTF-8 text.
 */
function readLoadFile(ctx, folder, file) {
  let source = null;
  try {
    source = { ...readSource(`${folder}/${file.rel}`), path: file.path };
  } catch (err) {
    ctx.lines.push(`${file.path}: ${unreadableCause(err)}`);
    return null;
  }
  if (isUtf8Text(source)) return source;
  ctx.lines.push(`${file.path}: ${NOT_TEXT_CAUSE}`);
  return null;
}

/**
 * Loads one file of a launch folder, `file` { rel, path, title }: a file that cannot be read or is no UTF-8 text gives
 * its file line, and every other file is loaded as settleFile runs it, with its source row, then its line of no form or
 * no unit, or its document through writeRunDocument. A pulled list of a new text keeps its document id and path in
 * `ctx.newPulled`.
 */
function loadRoundFile(ctx, launch, forms, folder, file) {
  const source = readLoadFile(ctx, folder, file);
  if (source === null) return;
  const lastLoad = ctx.load.lastLoad.get(source.path);
  const sameText = lastLoad?.sha256 === source.sha256;

  settleFile(ctx, sameText, () => {
    const sourceId = loadSourceId(ctx, lastLoad, source);
    const form = fittingForm(file.rel, forms);
    const unitId = form === null ? null : roundUnitId(ctx, launch.launch_id, form);
    const unitName = form?.unit === UNIT_FORMS.slug ? `whose key gives the slug ${form.slug}` : MAIN_UNIT;
    if (form === null) {
      ctx.lines.push(`${file.path}: the file fits no form of the engine ${launch.engine}, so the load wrote no document for it`);
      return;
    }
    if (unitId === undefined) {
      ctx.lines.push(`${file.path}: the launch holds no unit ${unitName}, so the load wrote no document, and the next load tries again`);
      return;
    }
    const roundId = unitId !== null && form.round !== null ? roundIdOf(ctx, unitId, form.round) : null;
    const documentId = writeRunDocument(ctx, { projectId: launch.project_id, launchId: launch.launch_id, unitId, roundId }, form.kind, '', source, file.title, sourceId);
    if (form.kind === PULLED_KIND && !sameText) ctx.newPulled.set(documentId, source.path);
  });
}

/**
 * Runs alignPulls for each unit of the launch, in key order, on its newest current pulled-list document, so a unit with
 * none keeps its pull rows, and gives a pull line per id it returns only for a document of a pulled list of a new text.
 */
function loadRoundPulls(ctx, launchId) {
  const lists = ctx.db.prepare(`${PULLED_LISTS} AND l.launch_id = ?2 ORDER BY u.key`).all(PULLED_KIND, launchId);
  for (const pulled of lists) {
    const pulls = alignPulls(ctx.db, pulled);
    const filePath = ctx.newPulled.get(pulled.document_id);
    if (filePath !== undefined) ctx.lines.push(...pulls.map((pull) => `${filePath}: ${pullReason(pull)}`));
  }
}

/** The writes of one round load, inside withWrite, which returns its file lines. */
function writeRoundLoad(db, { launchId, folder, base, runsFolder, now }) {
  const launch = db.prepare('SELECT l.launch_id, l.engine, l.reserve_case, r.project_id FROM launch l JOIN run r ON r.run_id = l.run_id WHERE l.launch_id = ?')
    .get(launchId);
  if (launch === undefined) throw new StoreError(STORE_ERRORS.badInput, `The store holds no launch of launch_id ${launchId}.`);
  if (launch.reserve_case === IMPORTED_CASE) throw new StoreError(STORE_ERRORS.badInput, `The launch ${launchId} is no pass launch, since the import wrote it.`);
  if (!PASS_ENGINES.includes(launch.engine)) {
    throw new StoreError(STORE_ERRORS.badInput, `The launch ${launchId} is no pass launch, since its engine ${launch.engine} is neither ${DEVELOP_ENGINE} nor ${REFINE_ENGINE}.`);
  }
  const rels = loadFolderFiles(folder, ROUND_LEFT_OUT_FOLDERS);
  const ctx = {
    db, now, report: null, lines: [], units: new Map(), newPulled: new Map(),
    load: { ...sourceStatements(db, ROUND_LOADER_VERSION), changes: db.prepare('SELECT total_changes() AS n') },
  };
  const forms = ROUND_FORMS.filter((form) => ENGINE_KINDS[launch.engine].includes(form.kind));
  const titleStem = `${RUNS_FOLDER}/${base.slice(runsFolder.length + 1)}`;

  if (rels === null) return [];
  for (const rel of rels) loadRoundFile(ctx, launch, forms, folder, { rel, path: `${base}/${rel}`, title: `${titleStem}/${rel}` });
  loadRoundPulls(ctx, launch.launch_id);
  return ctx.lines;
}

/**
 * Loads the round files of the folder `folder` of the pass launch `launchId`, a launch of develop-cycle or refine-cycle
 * that the import did not write, into documents through the shared writer writeRunDocument, so the store holds one
 * current document per round file, and returns { lines }. A missing folder writes nothing and gives no line, and a
 * folder whose canonical path does not start with that of `<root>/runs` and a slash gives one folder line, each with no
 * transaction. One withWrite transaction, checked against `schema.version`, reads the launch, lists the folder and
 * reads each file, so a load that waited on a busy store writes the text the file holds then. A link gives no document
 * and no line. A file that cannot be read or is no UTF-8 text gives its file line on each load. Every other file writes
 * the import_source row of a new text with importer_version round-load-1, and gives its lines only where its text is
 * new or its writes changed a row:
 * a file that fits no form of the launch's engine and a round file whose unit the launch lacks give one line and no
 * document. A round file takes the round of its number, added with is_closing 0 at `now` when the store lacks it, and
 * adds no unit. Then alignPulls brings the pull rows of each unit with a pulled-list document in line with its ids, and
 * a pulled list whose text this load read as new gives a line per id that names no entry or that two or more hold. A
 * busy store throws its StoreError, and any other error rolls the folder back and gives one folder line.
 */
export function loadRoundFiles(db, { root, launchId, folder, now = Date.now(), schema = STORE_SCHEMA }) {
  try {
    if (!isFolderThere(folder)) return { lines: [] };
    const base = canonicalPath(folder);
    const runsFolder = runsFolderOf(root);
    if (!base.startsWith(`${runsFolder}/`)) return { lines: [`${base}: the folder lies outside the runs folder ${runsFolder}, so the load read no file of it`] };
    return { lines: withWrite(db, (conn) => writeRoundLoad(conn, { launchId, folder, base, runsFolder, now }), { schemaVersion: schema.version }) };
  } catch (err) {
    if (err instanceof StoreError && err.code === STORE_ERRORS.busy) throw err;
    return { lines: [loadFailureLine(folder, err)] };
  }
}

// ---- notes load

/**
 * The run of the notes folder `name` as { run_id, project_id, key }: the first run in key order that holds a current
 * document of its own whose part starts with the name and a slash and whose title is `runs/` and its part, as exact
 * text, so a run that names the folder later moves no document, else the first run in key order of `runIds`. A
 * `runIds` that names no run, or a run the store lacks, throws.
 */
function notesRunOf(db, name, runIds) {
  const ids = Array.isArray(runIds) ? runIds : [];
  const selectRun = db.prepare('SELECT 1 FROM run WHERE run_id = ?');
  const missing = ids.find((runId) => selectRun.get(runId) === undefined);
  if (ids.length === 0) throw new StoreError(STORE_ERRORS.badInput, 'The load names no run of the notes folder, since runIds holds no run id.');
  if (missing !== undefined) throw new StoreError(STORE_ERRORS.badInput, `The store holds no run of run_id ${missing}.`);
  // No index leads with run_id, so the query scans document once from its side instead of once per run. The title
  // tells a notes document from one of a state folder, whose part is its path below that folder.
  const holder = db.prepare(`SELECT r.run_id, r.project_id, r.key FROM document d JOIN run r ON r.run_id = d.run_id
    WHERE d.is_current = 1 AND substr(d.part, 1, length(?1)) = ?1 AND d.title = ?2 || d.part ORDER BY r.key LIMIT 1`).get(`${name}/`, `${RUNS_FOLDER}/`);
  return holder ?? db.prepare('SELECT run_id, project_id, key FROM run WHERE run_id IN (SELECT value FROM json_each(?)) ORDER BY key LIMIT 1').get(JSON.stringify(ids));
}

/** The writes of one notes load, inside withWrite, which returns its file lines. */
function writeNotesLoad(db, { folder, base, name, runIds, now }) {
  const ctx = { db, now, report: null, lines: [], load: sourceStatements(db, ROUND_LOADER_VERSION) };
  let run = null;
  let rels = null;

  if (heldRunOf(db, name) !== undefined) return [];
  run = notesRunOf(db, name, runIds);
  rels = loadFolderFiles(folder, []);
  if (rels === null) return [];
  for (const rel of rels) {
    const source = readLoadFile(ctx, folder, { rel, path: `${base}/${rel}` });
    const part = `${name}/${rel}`;
    if (source === null) continue;
    writeRunDocument(ctx, { projectId: run.project_id, runId: run.run_id }, notesKindOf(rel, source.text), part, source, `${RUNS_FOLDER}/${part}`,
      loadSourceId(ctx, ctx.load.lastLoad.get(source.path), source));
  }
  return ctx.lines;
}

/**
 * Loads the files of the notes folder `folder`, which a workflow run of each run of `runIds` names in args.notes.dir,
 * into documents of one run through the shared writer writeRunDocument, so the run holds one current document per file,
 * and returns { lines }. A document the import wrote on the project of a folder no run held then stays current. A
 * missing folder, a folder not directly in the canonical runs folder of `root` and one whose name does not fit the notes
 * form write nothing and give no line, with no transaction. One withWrite transaction, checked against
 * `schema.version`, writes nothing for a name that is the key of a run, compared folded, then finds the run of the
 * folder by notesRunOf, lists the folder, leaving out a scratch folder at any depth and following no link,
 * and reads each file. A file that cannot be read or is no UTF-8 text gives its file line on each load. Every other file
 * writes the import_source row of a new text with importer_version round-load-1 and one document of the notes kind its
 * path and text give, with part `<name>/<path below the folder>` and title `runs/` and that part. A busy store throws
 * its StoreError, and any other error rolls the folder back and gives one folder line.
 */
export function loadNotesFolder(db, { root, folder, runIds, now = Date.now(), schema = STORE_SCHEMA }) {
  try {
    if (!isFolderThere(folder)) return { lines: [] };
    const base = canonicalPath(folder);
    const name = lastSegment(base);
    // The parent of the real folder, so a notes folder that is a link lies outside runs/, as the import skips it.
    if (path.posix.dirname(base) !== runsFolderOf(root) || !NOTES_FOLDER_RE.test(name)) return { lines: [] };
    return { lines: withWrite(db, (conn) => writeNotesLoad(conn, { folder, base, name, runIds, now }), { schemaVersion: schema.version }) };
  } catch (err) {
    if (err instanceof StoreError && err.code === STORE_ERRORS.busy) throw err;
    return { lines: [loadFailureLine(folder, err)] };
  }
}

// ---- entry load

// The importer_version of each import_source row the entry load adds, so a reader tells it from a row of the import,
// of the ledger load and of the round load and the notes load.
const ENTRY_LOADER_VERSION = 'entry-load-1';
const ENTRY_LINE_LEAD = 'entry ';
const NEW_PLAN_STATE = 'draft';
const NEW_PLAN_REVISION = 'draft';
const CHANGED_PLAN_REVISION = 'amended';
const GONE_FIELD = 'gone_at';
const BLOCK_FIELD = 'block_id';
// The entry columns the load compares with an entry of its file, each with the field of entryOf that gives its value.
const COMPARED_COLUMNS = [
  ['status', 'status'], ['decision', 'decision'], ['kind', 'kind'], ['severity', 'severity'], ['size', 'size'], ['lens', 'lens'],
  ['theme', 'theme'], ['loc', 'loc'], ['branch', 'branch'], ['is_placeholder', 'isPlaceholder'], ['keys_json', 'keysJson'],
];
const TEXT_PARTS = Object.values(BODY_MARKERS);
const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR']);
// The entry_link kinds of the Supersedes: and Pulled: lists, which the load owns, and the label of each kind's list.
const LIST_KINDS = Object.values(LINK_KINDS);
const LIST_LABELS = new Map(Object.entries(LINK_KINDS).map(([label, kind]) => [kind, label]));
// The causes of a gone mark of the sweep, each the first words of the cause its entry line gives.
const SWEEP_CAUSES = Object.freeze({
  noFile: 'no file is there',
  otherPath: (real) => `the file's real path is ${real}`,
  noFix: 'the file holds no fix block',
});

const entryFileLine = (filePath, cause) => `${ENTRY_LINE_LEAD}${filePath}: ${cause}`;
const entryPlaceLine = (filePath, n, cause) => entryFileLine(filePath, `line ${n}: ${cause}`);
const entryIdLine = (filePath, id, cause) => entryFileLine(filePath, `entry ${id}: ${cause}`);
const asText = (value) => (value === null ? null : String(value));
// bodyIdOf stores no body for an empty text, so an empty text and no text compare equal.
const bodyTextOf = (text) => (text === undefined || text === '' ? null : text);
// The id an entry row's file gave it, which a row with a minted key keeps as original_key.
const headingIdOf = (row) => row.original_key ?? row.key;
const holdsFixBlock = (parsed) => parsed.blocks.some((block) => block.mode === FIX_MODE);

/** Marks the entry row `entryId` gone at the load's now, with its event. */
function markGone(ctx, entryId) {
  ctx.db.prepare('UPDATE entry SET gone_at = ? WHERE entry_id = ?').run(ctx.now, entryId);
  writeEvent(ctx, 'entry', entryId, GONE_FIELD, null, String(ctx.now));
}

/**
 * Whether a parsed candidate of `family` is an entry file: a backlog or audit issue file that the parser refuses or that
 * holds a fix block, or a file under plans/ that the parser takes and that holds a fix block.
 */
function isEntryFile(family, parsed) {
  return family === FAMILIES.plans ? parsed.error === null && holdsFixBlock(parsed) : parsed.error !== null || holdsFixBlock(parsed);
}

/**
 * The candidates of the entry load below the root's canonical path `rootPath` as { path, rel, family, folder, run } in the
 * order of their paths below the root, `path` in canonical form, with the folded names of the folders under runs/.
 */
function entryCandidates(rootPath) {
  const { files, runNames } = planBusFiles(rootPath);
  const candidates = files.map((file) => ({
    path: canonicalPath(`${rootPath}/${file.rel}`), rel: file.rel, family: file.family, folder: file.folder ?? null, run: file.run ?? null,
  }));
  return { rootPath, runNames, candidates: candidates.sort((a, b) => compareText(a.rel, b.rel)) };
}

/** A candidate read and parsed before any transaction, as { source, parsed, line }, `line` its file line when it gives one. */
function readCandidate(rootPath, candidate) {
  let source = null;
  try {
    source = { ...readSource(`${rootPath}/${candidate.rel}`), path: candidate.path };
  } catch (err) {
    return { source: null, parsed: null, line: entryFileLine(candidate.path, `the file cannot be read, so the load left it out: ${err.message}`) };
  }
  if (!isUtf8Text(source)) return { source, parsed: null, line: entryFileLine(candidate.path, 'the file is no UTF-8 text, so the load left it out') };
  return { source, parsed: parsePlan(source), line: null };
}

/** The source of a candidate read inside its transaction, or null when no file is there. */
function rereadCandidate(rootPath, candidate) {
  let source = null;
  try {
    source = { ...readSource(`${rootPath}/${candidate.rel}`), path: candidate.path };
  } catch (err) {
    if (ABSENT_CODES.has(err.code)) return null;
    throw err;
  }
  if (!isUtf8Text(source)) throw new Error('the file is no UTF-8 text');
  return source;
}

/** The place lines of the lines of a file's entries that fit no form, and the entry lines of its absolute entry file paths. */
const unfitLines = (source, work) => [
  ...work.unfit.map((line) => entryPlaceLine(source.path, lineOf(source.text, line.at), line.reason)),
  ...work.entries.filter((entry) => entry.file?.absolute).map((entry) => entryIdLine(source.path, entry.id, UNFIT.absoluteFile)),
];

/** The cause of the file line of an entry file whose project ids, from projectsOf, are not one. */
function projectCause(db, projectIds) {
  if (projectIds.length === 0) return 'the file belongs to no project, so the load leaves it out';
  const keys = db.prepare(`SELECT key FROM project WHERE project_id IN (${projectIds.map(() => '?').join(', ')}) ORDER BY key`).all(...projectIds);
  return `the file belongs to the projects ${joinNames(keys.map((row) => row.key))}, so the load leaves it out`;
}

/** The block rows of a plan by key. */
const blockRowsByKey = (db, planId) => new Map(db.prepare('SELECT block_id, key, status FROM block WHERE plan_id = ?').all(planId).map((row) => [row.key, row]));

/** Writes a new revision of an entry when its title or a text under a body marker differs from its newest revision. */
function compareTexts(ctx, entryId, entry) {
  const parts = TEXT_PARTS.map((part) => `(SELECT text FROM document_body WHERE body_id = r.${part}_body_id) AS ${part}`).join(', ');
  const newest = ctx.db.prepare(`SELECT r.n, r.title, ${parts} FROM entry_revision r WHERE r.entry_id = ? ORDER BY r.n DESC LIMIT 1`).get(entryId);
  const same = newest.title === entry.title && TEXT_PARTS.every((part) => newest[part] === bodyTextOf(entry.bodies[part]));

  if (!same) insertEntryRevision(ctx.db, ctx.inserts, entryId, newest.n + 1, entry, { actor: LOAD_ACTOR, sourceId: ctx.sourceId, now: ctx.now });
}

/** Replaces the entry_file row at position 1 of an entry when its `- file:` value differs, and removes it when the line left. */
function compareFile(ctx, entryId, file) {
  const held = ctx.db.prepare('SELECT file_path, line_from, line_to FROM entry_file WHERE entry_id = ? AND position = 1').get(entryId) ?? null;
  const same = held === null || file === null
    ? held === file
    : held.file_path === file.path && held.line_from === file.lineFrom && held.line_to === file.lineTo;

  if (same) return;
  ctx.db.prepare('DELETE FROM entry_file WHERE entry_id = ? AND position = 1').run(entryId);
  if (file !== null) ctx.inserts.file.run(entryId, file.path, file.lineFrom, file.lineTo);
}

/** Writes the triage notes of an entry again, in file order, when their texts differ from those of its notes in id order. */
function compareTriage(ctx, entryId, triage) {
  const held = ctx.db.prepare(`SELECT b.text FROM entry_note n JOIN document_body b ON b.body_id = n.body_id
    WHERE n.entry_id = ? AND n.kind = ? ORDER BY n.entry_note_id`).all(entryId, TRIAGE_NOTE).map((row) => row.text);

  if (JSON.stringify(held) === JSON.stringify(triage.map((note) => note.text))) return;
  ctx.db.prepare('DELETE FROM entry_note WHERE entry_id = ? AND kind = ?').run(entryId, TRIAGE_NOTE);
  insertTriage(ctx.db, ctx.inserts, entryId, triage, { text: ctx.source.text, sourceId: ctx.sourceId, now: ctx.now });
}

/**
 * The statements of the entry load's links: whether a linked unit or round still fits its line, the key of a block,
 * an entry's origins, and its links of the list kinds with each target's original_key, else key.
 */
function entryLinkStatements(db) {
  const holdsMember = (key) => `EXISTS (SELECT 1 FROM unit_block ub JOIN block b ON b.block_id = ub.block_id WHERE ub.unit_id = u.unit_id AND b.key = ${key})`;
  return {
    unitFits: db.prepare(`SELECT 1 FROM unit u JOIN launch l ON l.launch_id = u.launch_id WHERE u.unit_id = ?1 AND l.run_id = ?2
      AND (u.key = ?3 OR (?4 = 1 AND ${holdsMember('?3')}))`),
    roundFits: db.prepare(`SELECT 1 FROM round o JOIN unit u ON u.unit_id = o.unit_id JOIN launch l ON l.launch_id = u.launch_id
      WHERE o.round_id = ?1 AND o.n = ?2 AND l.run_id = ?3 AND (u.key = ?4 OR ${holdsMember('?4')})`),
    blockKey: db.prepare('SELECT key FROM block WHERE block_id = ?'),
    origins: db.prepare('SELECT block_id, origin_case, origin_text FROM entry_origin WHERE entry_id = ? ORDER BY entry_origin_id'),
    insertOrigin: db.prepare(ORIGIN_INSERT),
    links: db.prepare(`SELECT k.to_entry_id, k.kind, coalesce(t.original_key, t.key) AS heading FROM entry_link k JOIN entry t ON t.entry_id = k.to_entry_id
      WHERE k.from_entry_id = ? AND k.kind IN (${LIST_KINDS.map(() => '?').join(', ')})`),
    inForce: db.prepare(ENTRY_IN_FORCE),
    insertLink: db.prepare('INSERT INTO entry_link(from_entry_id, to_entry_id, kind) VALUES (?, ?, ?)'),
  };
}

/** Sets each column of `pairs`, [column, value] pairs of names from this module's constants, of an entry row in one statement. */
function setEntryColumns(db, entryId, pairs) {
  if (pairs.length === 0) return;
  db.prepare(`UPDATE entry SET ${pairs.map(([column]) => `${column} = ?`).join(', ')} WHERE entry_id = ?`).run(...pairs.map(([, value]) => value), entryId);
}

/** The case of a link: none when the file has no line for it, linked when `target` is not null, else unresolved. */
const linkCaseOf = (hasLine, target) => (!hasLine ? LINK_CASES.none : target === null ? LINK_CASES.unresolved : LINK_CASES.linked);

/**
 * The writer line of the file as { run, key, members }: the first block title that fits WRITER_TITLE of a backlog file,
 * or the frontmatter `unit` key in the run of an audit issue file's folder, else null.
 */
function fileWriterLine(ctx) {
  const { family, run } = ctx.candidate;
  if (family === FAMILIES.backlog) return titleWriterLine(ctx.db, ctx.parsed.blocks.map((block) => block.title).find((title) => WRITER_TITLE.test(title)));
  if (family !== FAMILIES.issues) return null;
  const unitKey = frontmatterKeys(ctx.source.text)?.unit;
  return { run: isText(unitKey) ? heldRunOf(ctx.db, run) : undefined, key: unitKey ?? null, members: false };
}

/**
 * The writer unit of a writer line: the unit `linkedId` a row links while it fits the line, by a member block only when
 * the line's `members` is set, else writerUnitOf's, else null.
 */
function lineUnitOf(ctx, line, linkedId) {
  const fits = linkedId !== null && line.run !== undefined
    && ctx.linkSql.unitFits.get(linkedId, line.run.run_id, line.key, line.members ? 1 : 0) !== undefined;
  return fits ? linkedId : writerUnitOf(ctx, line);
}

/**
 * Brings the writer of the plan `planId` in line with the writer line `line` of a backlog file, null for another file,
 * with no event since no writer column is covered. A kept unit keeps its writer block while that block's key is the
 * line's. Returns the plan's writer columns.
 */
function comparePlanWriter(ctx, planId, line) {
  const plan = ctx.db.prepare('SELECT writer_case, writer_unit_id, writer_block_id FROM plan WHERE plan_id = ?').get(planId);
  const linkedId = plan.writer_case === LINK_CASES.linked ? plan.writer_unit_id : null;
  const unitId = line === null ? null : lineUnitOf(ctx, line, linkedId);
  const blockFits = unitId !== null && unitId === linkedId && ctx.linkSql.blockKey.get(plan.writer_block_id)?.key === line.key;
  const blockId = unitId === null ? null : blockFits ? plan.writer_block_id : oneOf(memberBlocks(ctx, unitId, line.key));
  const wanted = { writer_case: linkCaseOf(line !== null, unitId), writer_unit_id: unitId, writer_block_id: blockId };

  if (Object.entries(wanted).some(([column, value]) => plan[column] !== value)) {
    ctx.db.prepare('UPDATE plan SET writer_case = ?, writer_unit_id = ?, writer_block_id = ? WHERE plan_id = ?').run(wanted.writer_case, unitId, blockId, planId);
  }
  return wanted;
}

/**
 * The link columns of an entry against its row `row`, null for a new entry: the writer, from the plan's writer columns
 * `planWriter` for a backlog file and from `line` for another file, the hold and the closing round. A linked target that
 * still fits its line stays, else the link resolves anew, else it is unresolved and keeps its section's text as its note.
 */
function linkColumnsOf(ctx, { projectId, planWriter, line }, entry, row) {
  const linkedOf = (caseColumn, idColumn) => (row?.[caseColumn] === LINK_CASES.linked ? row[idColumn] : null);
  const writerId = linkedOf('writer_case', 'writer_unit_id');
  const writerUnit = ctx.candidate.family === FAMILIES.backlog ? planWriter.writer_unit_id : line === null ? null : lineUnitOf(ctx, line, writerId);
  const writerCase = ctx.candidate.family === FAMILIES.backlog ? planWriter.writer_case : linkCaseOf(line !== null, writerUnit);
  const heldId = linkedOf('held_case', 'held_for_block_id');
  const heldKey = holdKeyOf(entry.holdNote);
  const holdFits = heldId !== null && heldKey !== undefined && ctx.linkSql.blockKey.get(heldId)?.key === heldKey;
  const holdBlock = entry.holdNote === null ? null : holdFits ? heldId : holdBlockOf(ctx, projectId, entry.holdNote);
  const closedId = linkedOf('closed_by_case', 'closed_by_round_id');
  const closing = closingLineOf(ctx.db, entry.closedNote);
  const roundFits = closedId !== null && closing?.run !== undefined && ctx.linkSql.roundFits.get(closedId, closing.n, closing.run.run_id, closing.key) !== undefined;
  const round = entry.closedNote === null ? null : roundFits ? closedId : roundOfLine(ctx, closing);

  return [
    ['writer_case', writerCase], ['writer_unit_id', writerUnit],
    ['held_case', linkCaseOf(entry.holdNote !== null, holdBlock)], ['held_for_block_id', holdBlock], ['hold_note', holdBlock === null ? entry.holdNote : null],
    ['closed_by_case', linkCaseOf(entry.closedNote !== null, round)], ['closed_by_round_id', round], ['closed_by_note', round === null ? entry.closedNote : null],
  ];
}

/**
 * Writes the origins of an entry again, one entry_origin per `- origin:` value in file order, when its rows in
 * entry_origin_id order differ from them: a linked row equals a value while its block is the one originBlockOf gives,
 * and a none row while its text is the value.
 */
function compareOrigins(ctx, entryId, origins) {
  const wanted = origins.map((origin) => originColumns(origin, originBlockOf(ctx.db, ctx.sql.blockOfKey, origin)));
  const held = ctx.linkSql.origins.all(entryId)
    .map((row) => [row.block_id, row.origin_case, row.origin_case === LINK_CASES.linked ? null : row.origin_text]);

  if (JSON.stringify(held) === JSON.stringify(wanted)) return;
  ctx.db.prepare('DELETE FROM entry_origin WHERE entry_id = ?').run(entryId);
  origins.forEach((origin, i) => ctx.linkSql.insertOrigin.run(entryId, ...wanted[i], ctx.now, ctx.sourceId, origin.line));
}

/**
 * Brings the supersedes and carries-pulled links of each entry of the file in line with its Supersedes: and Pulled:
 * lists. A link row whose target's original_key, else key, is a listed id stays, also when its target is gone, and any
 * other listed id links to the one row in force of the project that holds it. An id that no row in force holds, or that
 * two or more hold, gives no link and an entry line on a new text. When the links differ, the entry's links of the two
 * kinds are written again.
 */
function compareEntryLinks(ctx, projectId, entryIds) {
  for (const entry of ctx.work.entries) {
    const fromId = entryIds.get(entry.id);
    const held = ctx.linkSql.links.all(fromId, ...LIST_KINDS);
    const wanted = new Map();
    const listed = new Map(entry.links.map((link) => [`${link.kind}\n${link.id}`, link]));

    for (const link of listed.values()) {
      const kept = held.filter((row) => row.kind === link.kind && row.heading === link.id).map((row) => row.to_entry_id);
      const targets = kept.length > 0 ? kept : ctx.linkSql.inForce.all(projectId, link.id).map((row) => row.entry_id);
      if (kept.length === 0 && targets.length !== 1) {
        const named = targets.length === 0 ? 'no entry' : `${targets.length} entries`;
        if (ctx.textLines) ctx.lines.push(entryIdLine(ctx.source.path, entry.id, `the ${LIST_LABELS.get(link.kind)}: id ${link.id} names ${named} in force of the project, so the load links it to none`));
        continue;
      }
      for (const to of targets) wanted.set(`${to}\n${link.kind}`, [to, link.kind]);
    }
    if (held.length === wanted.size && held.every((row) => wanted.has(`${row.to_entry_id}\n${row.kind}`))) continue;
    ctx.db.prepare(`DELETE FROM entry_link WHERE from_entry_id = ? AND kind IN (${LIST_KINDS.map(() => '?').join(', ')})`).run(fromId, ...LIST_KINDS);
    for (const [to, kind] of wanted.values()) ctx.linkSql.insertLink.run(fromId, to, kind);
  }
}

/**
 * Brings the row of an entry in line with the entry: a gone row returns, each compared column and link column of
 * `columns` that differs is set, with an event for a covered one, and its texts, its file path, its triage notes and
 * its origins are compared. Returns the row's id.
 */
function updateEntry(ctx, row, entry, columns, covered) {
  const changed = [...COMPARED_COLUMNS.map(([column, field]) => [column, entry[field]]), ...columns].filter(([column, value]) => row[column] !== value);

  if (row.gone_at !== null) {
    ctx.db.prepare('UPDATE entry SET gone_at = NULL WHERE entry_id = ?').run(row.entry_id);
    writeEvent(ctx, 'entry', row.entry_id, GONE_FIELD, String(row.gone_at), null);
    ctx.lines.push(entryIdLine(ctx.source.path, entry.id, `the entry stands in the file again, so its row of key ${row.key} is no longer gone`));
  }
  // One statement, since a CHECK of entry ties each link case to its target column.
  setEntryColumns(ctx.db, row.entry_id, changed);
  for (const [column, value] of changed) {
    if (covered.includes(column)) writeEvent(ctx, 'entry', row.entry_id, column, asText(row[column]), asText(value));
  }
  compareTexts(ctx, row.entry_id, entry);
  compareFile(ctx, row.entry_id, entry.file);
  compareTriage(ctx, row.entry_id, entry.triage);
  compareOrigins(ctx, row.entry_id, entry.origins);
  return row.entry_id;
}

/**
 * Inserts an entry the rows of its plan lack, with the key freeKey gives against the rows of its project that no launch
 * retired, the block and link columns of `columns`, its origins, and one event per covered field it sets. Returns its id.
 */
function insertLoadedEntry(ctx, plan, entry, columns, covered) {
  const held = ctx.db.prepare('SELECT 1 FROM entry WHERE project_id = ? AND key = ? AND retired_at_launch_id IS NULL');
  const key = freeKey(entry.id, (candidate) => held.get(plan.project_id, candidate) !== undefined);
  // insertEntry writes no link target, which a linked case's CHECK needs, so the row starts unlinked and the link columns
  // are set after it, before the events read the row.
  const loaded = {
    ...entry, key, originalKey: key === entry.id ? null : entry.id, ...entrySourceOf(ctx.candidate, entry, ctx.runNames), writerCase: LINK_CASES.none,
  };
  const { entryId } = insertEntry(ctx.db, ctx.inserts, loaded, {
    projectId: plan.project_id, planId: plan.plan_id, blockId: new Map(columns).get(BLOCK_FIELD), actor: LOAD_ACTOR, text: ctx.source.text,
    sourceId: ctx.sourceId, now: ctx.now,
  });

  setEntryColumns(ctx.db, entryId, columns.filter(([column]) => column !== BLOCK_FIELD));
  compareOrigins(ctx, entryId, entry.origins);
  const row = ctx.db.prepare('SELECT * FROM entry WHERE entry_id = ?').get(entryId);
  if (key !== entry.id) ctx.lines.push(entryIdLine(ctx.source.path, entry.id, `another entry of the project holds the key ${entry.id}, so the row takes the key ${key}`));
  for (const field of covered.filter((name) => row[name] !== null)) writeEvent(ctx, 'entry', entryId, field, null, String(row[field]));
  return entryId;
}

/**
 * Compares the entries of the file with the rows of its plan that no launch retired, matched by heading id: it sets the
 * plan's writer, inserts an entry with no row, updates the row of each other entry, marks gone each row in force that no
 * entry matches, then compares the entry links, so a link sees the rows in force once the file's rows are written.
 * Returns the entry id of each heading id of the file.
 */
function compareEntries(ctx, plan, blockIds) {
  const rows = ctx.db.prepare('SELECT * FROM entry WHERE plan_id = ? AND retired_at_launch_id IS NULL ORDER BY entry_id').all(plan.plan_id);
  const covered = ctx.db.prepare("SELECT field FROM covered_field WHERE subject_table = 'entry' ORDER BY field").all().map((row) => row.field);
  const line = fileWriterLine(ctx);
  const writers = { projectId: plan.project_id, planWriter: comparePlanWriter(ctx, plan.plan_id, ctx.candidate.family === FAMILIES.backlog ? line : null), line };
  const rowOf = new Map();
  const entryIds = new Map();

  for (const row of rows) if (!rowOf.has(headingIdOf(row))) rowOf.set(headingIdOf(row), row);
  for (const entry of ctx.work.entries) {
    const row = rowOf.get(entry.id);
    const columns = [[BLOCK_FIELD, blockIds.get(entry.blockKey)], ...linkColumnsOf(ctx, writers, entry, row ?? null)];
    entryIds.set(entry.id, row === undefined ? insertLoadedEntry(ctx, plan, entry, columns, covered) : updateEntry(ctx, row, entry, columns, covered));
  }
  const matched = new Set(entryIds.values());
  for (const row of rows.filter((held) => !matched.has(held.entry_id) && held.gone_at === null)) {
    markGone(ctx, row.entry_id);
    ctx.lines.push(entryIdLine(ctx.source.path, headingIdOf(row), `the entry left the file, so its row of key ${row.key} is marked gone`));
  }
  compareEntryLinks(ctx, plan.project_id, entryIds);
  return entryIds;
}

/** Writes one revision_entry per entry of the file into the plan revision, at the entry's newest revision. */
function writeRevisionEntries(ctx, revisionId, entryIds, blockIds) {
  const newest = ctx.db.prepare('SELECT entry_revision_id FROM entry_revision WHERE entry_id = ? ORDER BY n DESC LIMIT 1');
  for (const entry of ctx.work.entries) {
    ctx.inserts.revisionEntry.run(revisionId, newest.get(entryIds.get(entry.id)).entry_revision_id, blockIds.get(entry.blockKey), entry.position);
  }
}

/** Writes the plan of an entry file the store lacks: its row, its blocks, revision 1 and its entries, with their events. */
function writeNewPlan(ctx, projectId) {
  const { db, candidate, source, parsed, sourceId, now } = ctx;
  const revision = revisionOf(source, parsed, NEW_PLAN_REVISION);
  const blocks = revision.blocks.map((block) => ({ ...block, status: block.status ?? DEFAULT_STATUS }));
  const planId = insertFilePlan(db, {
    projectId, name: planNameOf(candidate.rel), kind: planKindOf(candidate.family, parsed.blocks), state: NEW_PLAN_STATE, source,
    synced: revision.synced, writerCase: writerCasesOf(candidate.family, parsed.blocks).plan, sourceId, now,
  });
  const blockIds = new Map(blocks.map((block) => [block.key, insertBlockRow(db, planId, block, sourceId, now)]));
  const revisionId = insertPlanRevision(db, { planId, rev: 1, revision, loadedBy: LOAD_ACTOR, sourceId, now });

  writeEvent(ctx, 'plan', planId, 'state', null, NEW_PLAN_STATE);
  for (const block of blocks) writeEvent(ctx, 'block', blockIds.get(block.key), 'status', null, block.status);
  insertBlockRevisions(db, revisionId, revision.blocks, blockIds);
  writeRevisionEntries(ctx, revisionId, compareEntries(ctx, { plan_id: planId, project_id: projectId }, blockIds), blockIds);
}

/**
 * Brings the plan of a changed entry file in line with it: its blocks, its entries, a revision of kind amended and its
 * working text. The plan's state stays, and a block that left the file keeps its row and its status.
 */
function writeChangedPlan(ctx, plan) {
  const { db, source, parsed, sourceId, now } = ctx;
  const revision = revisionOf(source, parsed, CHANGED_PLAN_REVISION);
  const rows = blockRowsByKey(db, plan.plan_id);
  const blockIds = new Map([...rows].map(([key, row]) => [key, row.block_id]));
  const rev = (db.prepare('SELECT max(rev) AS rev FROM plan_revision WHERE plan_id = ?').get(plan.plan_id).rev ?? 0) + 1;

  for (const block of revision.blocks) {
    const status = block.status ?? DEFAULT_STATUS;
    const row = rows.get(block.key);
    if (row === undefined) {
      blockIds.set(block.key, insertBlockRow(db, plan.plan_id, { ...block, status }, sourceId, now));
      writeEvent(ctx, 'block', blockIds.get(block.key), 'status', null, status);
    } else if (row.status !== status) {
      db.prepare('UPDATE block SET status = ? WHERE block_id = ?').run(status, row.block_id);
      writeEvent(ctx, 'block', row.block_id, 'status', row.status, status);
    }
  }
  const entryIds = compareEntries(ctx, plan, blockIds);
  const revisionId = insertPlanRevision(db, { planId: plan.plan_id, rev, revision, loadedBy: LOAD_ACTOR, sourceId, now });
  insertBlockRevisions(db, revisionId, revision.blocks, blockIds);
  writeRevisionEntries(ctx, revisionId, entryIds, blockIds);
  db.prepare('UPDATE plan SET working_body_id = ?, file_synced_at = ? WHERE plan_id = ?').run(storeBody(db, source.text).body_id, revision.synced, plan.plan_id);
}

/**
 * Loads one entry file inside its withWrite transaction and returns its lines. It reads the file again, adds its path to
 * `walk.loaded` when that text is an entry file, finds its plan row by the exact text of its canonical path, and applies
 * the first case that fits: refused or an entry with no decision line or no What text, store plan, new plan or no
 * project, same text, changed text.
 */
function loadEntryFile(db, walk, candidate, before) {
  const source = rereadCandidate(walk.rootPath, candidate);
  if (source === null) return [];
  const parsed = source.sha256 === before.source.sha256 ? before.parsed : parsePlan(source);
  if (!isEntryFile(candidate.family, parsed)) return [];
  walk.loaded.add(source.path);
  const base = { db, now: walk.now, report: null, load: sourceStatements(db, ENTRY_LOADER_VERSION) };
  const lastLoad = base.load.lastLoad.get(source.path);
  const isNew = lastLoad?.sha256 !== source.sha256;
  const work = parsed.error === null ? fileEntries(source, parsed) : null;
  const plan = db.prepare('SELECT * FROM plan WHERE working_path = ?').get(source.path) ?? null;
  const ctx = {
    ...base, sourceId: loadSourceId(base, lastLoad, source), inserts: entryStatements(db), lines: [], candidate, source, parsed, work,
    runNames: walk.runNames, sql: ledgerStatements(db), linkSql: entryLinkStatements(db),
    // A text first left out for its project gave only its project line, so the lines of its text come when its plan is written.
    textLines: isNew || plan === null,
  };
  const leftOut = (cause) => (isNew ? [entryFileLine(source.path, cause)] : []);

  if (work === null) return leftOut(`the parser refuses the file, so the load leaves its rows as they are: ${parsed.error}`);
  if (work.missing !== null) return leftOut(`entry ${work.missing.id} ${work.missing.missing}, so the load leaves the file's rows as they are`);
  if (plan?.source === STORE_SOURCE) return leftOut('the store holds the file as a store plan, which holds no fix block, so the load leaves it out');
  const projectIds = plan === null ? walk.projectsOf(db, candidate) : null;
  if (projectIds !== null && projectIds.length !== 1) return leftOut(projectCause(db, projectIds));
  if (ctx.textLines) ctx.lines.push(...unfitLines(source, work));
  if (plan === null) writeNewPlan(ctx, projectIds[0]);
  else if (db.prepare('SELECT source_sha256 FROM plan_revision WHERE plan_id = ? ORDER BY rev DESC LIMIT 1').get(plan.plan_id)?.source_sha256 === source.sha256) {
    compareEntries(ctx, plan, new Map([...blockRowsByKey(db, plan.plan_id)].map(([key, row]) => [key, row.block_id])));
  } else writeChangedPlan(ctx, plan);
  return ctx.lines;
}

/** Throws a busy store's StoreError for `err`, its `lines` the lines given before it, and returns any other error. */
function throwIfBusy(err, lines) {
  const busy = asBusyError(err);
  if (busy instanceof StoreError && busy.code === STORE_ERRORS.busy) throw Object.assign(busy, { lines });
  return err;
}

/**
 * The first check: the root line of the first plan row, in the order of plan_id, whose working_path does not start with
 * the root's canonical path `rootPath`, or the canonical path of its plans/, backlog/ or runs/ folder, and a slash, as
 * exact text, else null.
 */
function outsideRootLine(db, rootPath) {
  // The walk and adopt read a top folder that is a link through it, so a row's canonical path may lie under its target.
  const prefixes = [rootPath, ...[PLANS_FOLDER, BACKLOG_FOLDER, RUNS_FOLDER].map((folder) => folderShown(`${rootPath}/${folder}`))]
    .map((folder) => `${folder}/`);
  const outside = db.prepare('SELECT plan_id, working_path FROM plan WHERE working_path IS NOT NULL ORDER BY plan_id').all()
    .find((plan) => !prefixes.some((prefix) => plan.working_path.startsWith(prefix)));

  if (outside === undefined) return null;
  return entryFileLine(rootPath, `the plan ${outside.plan_id} names its file at ${outside.working_path}, outside the root, so the pass wrote nothing, since a moved root would read as every file gone. Move the root, or point its plans/, backlog/ or runs/ link, back to where that path lies, and the next pass runs`);
}

/**
 * The cause that marks gone the rows in force of the plan whose working_path is `workingPath`, or null when they stay: no
 * file there, a real path that differs from it as text, or a UTF-8 text the parser takes that holds no fix block. A file
 * that cannot be read, that is no UTF-8 text, that the parser refuses or that holds a fix block keeps its rows.
 */
function sweepCause(workingPath) {
  let source = null;
  let real = null;

  try {
    if (!statSync(workingPath).isFile()) return SWEEP_CAUSES.noFile;
    real = canonicalPath(workingPath);
  } catch (err) {
    if (ABSENT_CODES.has(err.code)) return SWEEP_CAUSES.noFile;
    throw err;
  }
  if (real !== workingPath) return SWEEP_CAUSES.otherPath(real);
  try {
    source = readSource(workingPath);
  } catch {
    return null;
  }
  if (!isUtf8Text(source)) return null;
  const parsed = parsePlan(source);
  return parsed.error === null && !holdsFixBlock(parsed) ? SWEEP_CAUSES.noFix : null;
}

/**
 * One visit of the sweep, inside its withWrite transaction: it reads the rows in force of `plan` again and, when the
 * file at its working_path gives a sweep cause, marks each gone at `now` with its event and entry line. Returns the lines.
 */
function sweepPlan(db, plan, now) {
  const rows = db.prepare('SELECT entry_id, key, original_key FROM entry WHERE plan_id = ? AND retired_at_launch_id IS NULL AND gone_at IS NULL ORDER BY entry_id')
    .all(plan.plan_id);
  const cause = rows.length === 0 ? null : sweepCause(plan.working_path);
  const ctx = { db, now };

  if (cause === null) return [];
  for (const row of rows) markGone(ctx, row.entry_id);
  return rows.map((row) => entryIdLine(plan.working_path, headingIdOf(row), `${cause}, so its row of key ${row.key} is marked gone`));
}

/**
 * The plan rows the sweep visits, in the order of plan_id: each that holds a row in force and whose working_path is not
 * in `loaded`.
 */
const sweptPlans = (db, loaded) => db.prepare(`SELECT p.plan_id, p.working_path FROM plan p WHERE p.working_path IS NOT NULL
  AND EXISTS (SELECT 1 FROM entry e WHERE e.plan_id = p.plan_id AND e.retired_at_launch_id IS NULL AND e.gone_at IS NULL) ORDER BY p.plan_id`).all()
  .filter((plan) => !loaded.has(plan.working_path));

/**
 * The entry pass over the store root `root`, in three steps, each write in its own withWrite transaction checked against
 * `schema.version`. The first check returns one root line and writes nothing when a plan row's working_path lies outside
 * the root, since a moved root would read as every file gone, or when its read of the plan rows fails. The walk brings
 * the plan, revision, block and entry rows of each entry file in line with the file: it lists and reads every candidate
 * first, then loads each entry file in the order of its path below the root. `projectsOf(conn, file)` gives the project
 * ids of an entry file the store holds no plan row for, with file { path, rel, family, folder, run }. The sweep then
 * visits, in the order of plan_id, each plan that holds a row in force and whose working_path the walk loaded no entry
 * file at, and marks those rows gone when sweepCause gives a cause, so a moved run folder makes the entries of its issue
 * files gone. A failed read of the plans it visits gives one root line after the walk's lines. Returns { lines }, each
 * starting `entry `. An error in one transaction rolls it back and gives its file line, and a busy store throws its
 * StoreError, whose `lines` hold the lines given before it.
 */
export function loadEntryFiles(db, { root, now = Date.now(), schema = STORE_SCHEMA, projectsOf }) {
  const lines = [];
  const listFailure = (err) => ({ lines: [entryFileLine(folderShown(root), `the load listed no entry file, and the next pass tries again: ${err.message}`)] });
  let rootPath = null;
  let rootLine = null;
  let walk = null;
  let swept = [];

  try {
    rootPath = canonicalPathOf(root);
  } catch (err) {
    return listFailure(err);
  }
  try {
    rootLine = outsideRootLine(db, rootPath);
  } catch (err) {
    rootLine = entryFileLine(rootPath, `the pass read no plan row, so it wrote nothing, and the next pass tries again: ${throwIfBusy(err, lines).message}`);
  }
  if (rootLine !== null) return { lines: [rootLine] };
  try {
    walk = { ...entryCandidates(rootPath), now, projectsOf, loaded: new Set() };
  } catch (err) {
    return listFailure(err);
  }
  const read = walk.candidates.map((candidate) => ({ candidate, before: readCandidate(walk.rootPath, candidate) }));
  for (const { candidate, before } of read) {
    if (before.line !== null) lines.push(before.line);
    if (before.line !== null || !isEntryFile(candidate.family, before.parsed)) continue;
    try {
      lines.push(...withWrite(db, (conn) => loadEntryFile(conn, walk, candidate, before), { schemaVersion: schema.version }));
    } catch (err) {
      lines.push(entryFileLine(candidate.path, `the load wrote nothing for the file, and the next pass tries again: ${throwIfBusy(err, lines).message}`));
    }
  }
  try {
    swept = sweptPlans(db, walk.loaded);
  } catch (err) {
    lines.push(entryFileLine(rootPath, `the sweep read no plan row, and the next pass tries again: ${throwIfBusy(err, lines).message}`));
  }
  for (const plan of swept) {
    try {
      lines.push(...withWrite(db, (conn) => sweepPlan(conn, plan, now), { schemaVersion: schema.version }));
    } catch (err) {
      lines.push(entryFileLine(plan.working_path, `the sweep wrote nothing for the file, and the next pass tries again: ${throwIfBusy(err, lines).message}`));
    }
  }
  return { lines };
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

// The project and the run of the row an id expression names, as SQL. Each is null when that row is missing, so a
// count skips the row, as a pair trigger stays silent. A kind with no run has no `run`.
const ENDS = Object.freeze({
  entry: (id) => ({ project: `(SELECT project_id FROM entry WHERE entry_id = ${id})` }),
  plan: (id) => ({ project: `(SELECT project_id FROM plan WHERE plan_id = ${id})` }),
  block: (id) => ({ project: `(SELECT p.project_id FROM block b JOIN plan p ON p.plan_id = b.plan_id WHERE b.block_id = ${id})` }),
  planRevision: (id) => ({
    project: `(SELECT p.project_id FROM plan_revision v JOIN plan p ON p.plan_id = v.plan_id WHERE v.plan_revision_id = ${id})`,
  }),
  entryRevision: (id) => ({
    project: `(SELECT e.project_id FROM entry_revision v JOIN entry e ON e.entry_id = v.entry_id WHERE v.entry_revision_id = ${id})`,
  }),
  run: (id) => ({ project: `(SELECT project_id FROM run WHERE run_id = ${id})`, run: id }),
  launch: (id) => ({
    project: `(SELECT r.project_id FROM launch l JOIN run r ON r.run_id = l.run_id WHERE l.launch_id = ${id})`,
    run: `(SELECT run_id FROM launch WHERE launch_id = ${id})`,
  }),
  unit: (id) => ({
    project: `(SELECT r.project_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id JOIN run r ON r.run_id = l.run_id WHERE u.unit_id = ${id})`,
    run: `(SELECT l.run_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id WHERE u.unit_id = ${id})`,
  }),
  round: (id) => ({
    project: `(SELECT r.project_id FROM round o JOIN unit u ON u.unit_id = o.unit_id JOIN launch l ON l.launch_id = u.launch_id
      JOIN run r ON r.run_id = l.run_id WHERE o.round_id = ${id})`,
    run: `(SELECT l.run_id FROM round o JOIN unit u ON u.unit_id = o.unit_id JOIN launch l ON l.launch_id = u.launch_id WHERE o.round_id = ${id})`,
  }),
  document: (id) => ({
    project: `(SELECT project_id FROM document WHERE document_id = ${id})`,
    run: `(SELECT coalesce(d.run_id, l.run_id) FROM document d LEFT JOIN launch l ON l.launch_id = d.launch_id WHERE d.document_id = ${id})`,
  }),
  dismissal: (id) => ({
    project: `(SELECT r.project_id FROM dismissal d JOIN run r ON r.run_id = d.run_id WHERE d.dismissal_id = ${id})`,
    run: `(SELECT run_id FROM dismissal WHERE dismissal_id = ${id})`,
  }),
  question: (id) => ({
    project: `(SELECT r.project_id FROM question q JOIN run r ON r.run_id = q.run_id WHERE q.question_id = ${id})`,
    run: `(SELECT run_id FROM question WHERE question_id = ${id})`,
  }),
});
// The links between rows of a project or a run that no project or run rule of the schema checks, each as [table, link
// column, kind of the end it names, kind and column of the row's own end, the rows it covers]. A ledger row with a unit
// has its block checked by a trigger. A link to an agent call is left out, since the ledger phase, the load and
// writeRunDocument fill it only from a call of the row's own run. The cause run of a status_event and the subject of a
// status_edit are left out, since the fold of store-fold.mjs applies a run's edit to a plan of another project than
// the run's.
const UNCHECKED_LINKS = [
  ['unit_entry', 'entry_id', 'entry', 'unit', 'unit_id'], ['round_entry', 'entry_id', 'entry', 'round', 'round_id'],
  ['launch_input', 'document_id', 'document', 'launch', 'launch_id'], ['entry_link', 'to_entry_id', 'entry', 'entry', 'from_entry_id'],
  ['entry_origin', 'block_id', 'block', 'entry', 'entry_id'], ['entry_origin', 'parked_unit_id', 'unit', 'entry', 'entry_id'],
  ['entry', 'writer_unit_id', 'unit', 'entry', 'entry_id'], ['entry', 'held_for_block_id', 'block', 'entry', 'entry_id'],
  ['entry', 'closed_by_round_id', 'round', 'entry', 'entry_id'],
  ['plan', 'writer_unit_id', 'unit', 'plan', 'plan_id'], ['plan', 'writer_block_id', 'block', 'plan', 'plan_id'],
  ...['dismissal', 'decision', 'amendment', 'question'].map((table) => [table, 'block_id', 'block', 'run', 'run_id', 't.unit_id IS NULL']),
  ['decision', 'entry_id', 'entry', 'run', 'run_id'], ['question', 'entry_id', 'entry', 'run', 'run_id'],
  ['decision', 'dismissal_id', 'dismissal', 'run', 'run_id'], ['dismissal', 'question_id', 'question', 'run', 'run_id'],
  ['amendment', 'folded_revision_id', 'planRevision', 'run', 'run_id'], ['amendment', 'folded_entry_revision_id', 'entryRevision', 'run', 'run_id'],
  ['workflow_run', 'raw_record_document_id', 'document', 'launch', 'launch_id'], ['workflow_run', 'journal_document_id', 'document', 'launch', 'launch_id'],
  ['entry', 'retired_at_launch_id', 'launch', 'entry', 'entry_id'],
  ...['dismissal', 'decision', 'amendment'].map((table) => [table, 'retired_at_launch_id', 'launch', 'run', 'run_id']),
  ['document', 'replaces_document_id', 'document', 'document', 'document_id'],
];
const notMember = (unit, block) => `(EXISTS (SELECT 1 FROM unit u, block b WHERE u.unit_id = ${unit} AND b.block_id = ${block})
  AND NOT EXISTS (SELECT 1 FROM unit_block ub WHERE ub.unit_id = ${unit} AND ub.block_id = ${block}))`;
const ledgerPair = (table) => ({
  section: SECTIONS.pair, label: `${table}_run_insert`,
  sql: `SELECT count(*) AS n FROM ${table} t WHERE (t.unit_id IS NOT NULL AND ${ENDS.unit('t.unit_id').run} <> t.run_id) OR ${notMember('t.unit_id', 't.block_id')}`,
});
// The mode of a block is the mode of the newest plan revision that holds it.
const BLOCK_MODE = `(SELECT br.mode FROM block_revision br JOIN plan_revision v ON v.plan_revision_id = br.plan_revision_id
  WHERE br.block_id = b.block_id ORDER BY v.rev DESC LIMIT 1)`;

/** The link rows of one unchecked link: the projects count, and the runs count when both its ends sit in runs. */
function linkRules([table, column, farKind, ownKind, ownColumn, where = null]) {
  const own = ENDS[ownKind](`t.${ownColumn}`);
  const far = ENDS[farKind](`t.${column}`);
  const from = `FROM ${table} t${where ? ` WHERE ${where}` : ''}`;
  const rule = (scope, left, right) => ({
    section: SECTIONS.link, label: `${table}.${column}: ${scope}`, link: `${table}.${column}`, scope,
    sql: `SELECT count(*) FILTER (WHERE t.${column} IS NOT NULL) AS filled, count(*) FILTER (WHERE ${left} <> ${right}) AS n ${from}`,
  });
  return [rule('projects', own.project, far.project), ...(own.run && far.run ? [rule('runs', own.run, far.run)] : [])];
}

/**
 * The rules the import report counts, each as { section, label, sql }, in the order the report prints them: per pair
 * trigger of tools/store-schema.sql the rows that break its condition, per rule over the columns of one row or of joined
 * rows that may become a CHECK or a trigger the rows that break it, and per link of UNCHECKED_LINKS the rows whose two
 * ends lie in two projects or runs. A link rule also holds its `link`, `<table>.<column>`, and its `scope`, `projects` or
 * `runs`, which `store-admin check` prints. A query returns one row with the count `n`, and a link's query also the count
 * `filled` of rows that fill the link. A query whose rows hold a `label` prints one line per row under that label.
 */
export const REPORT_RULES = Object.freeze([
  {
    section: SECTIONS.pair, label: 'block_revision_plan_insert',
    sql: `SELECT count(*) AS n FROM block_revision t WHERE (SELECT plan_id FROM block WHERE block_id = t.block_id)
      <> (SELECT plan_id FROM plan_revision WHERE plan_revision_id = t.plan_revision_id)`,
  },
  { section: SECTIONS.pair, label: 'plan_writer_insert', sql: `SELECT count(*) AS n FROM plan t WHERE ${notMember('t.writer_unit_id', 't.writer_block_id')}` },
  // The block half alone, since a move of an entry breaks the entry half of a stored row, which the update trigger allows.
  {
    section: SECTIONS.pair, label: 'revision_entry_plan_insert',
    sql: `SELECT count(*) AS n FROM revision_entry t
      WHERE (SELECT plan_id FROM block WHERE block_id = t.block_id) <> (SELECT plan_id FROM plan_revision WHERE plan_revision_id = t.plan_revision_id)`,
  },
  // Only a row after the first of its entry counts, the row the trigger refuses, so two rows of one entry count once.
  {
    section: SECTIONS.pair, label: 'revision_entry_once_insert',
    sql: `SELECT count(*) AS n FROM revision_entry t WHERE EXISTS (SELECT 1 FROM revision_entry re
      JOIN entry_revision held ON held.entry_revision_id = re.entry_revision_id JOIN entry_revision added ON added.entry_revision_id = t.entry_revision_id
      WHERE re.plan_revision_id = t.plan_revision_id AND held.entry_id = added.entry_id AND re.entry_revision_id < t.entry_revision_id)`,
  },
  {
    section: SECTIONS.pair, label: 'launch_plan_project_insert',
    sql: `SELECT count(*) AS n FROM launch_plan t WHERE ${ENDS.launch('t.launch_id').project} <> ${ENDS.plan('t.plan_id').project}`,
  },
  {
    section: SECTIONS.pair, label: 'unit_block_project_insert',
    sql: `SELECT count(*) AS n FROM unit_block t WHERE ${ENDS.unit('t.unit_id').project} <> ${ENDS.block('t.block_id').project}`,
  },
  {
    section: SECTIONS.pair, label: 'agent_execution_launch_insert',
    sql: `SELECT count(*) AS n FROM agent_execution t WHERE (SELECT launch_id FROM agent_call WHERE agent_call_id = t.agent_call_id)
      <> (SELECT launch_id FROM workflow_run WHERE workflow_run_id = t.workflow_run_id)`,
  },
  {
    section: SECTIONS.pair, label: 'document_project_insert',
    sql: `SELECT count(*) AS n FROM document t WHERE t.launch_id IS NOT NULL AND ${ENDS.launch('t.launch_id').project} <> t.project_id`,
  },
  {
    section: SECTIONS.pair, label: 'document_run_insert',
    sql: `SELECT count(*) AS n FROM document t WHERE t.run_id IS NOT NULL AND ${ENDS.run('t.run_id').project} <> t.project_id`,
  },
  ...['dismissal', 'decision', 'amendment', 'question'].map(ledgerPair),
  { section: SECTIONS.rule, label: 'entry: severity on a set kind other than defect', sql: "SELECT count(*) AS n FROM entry WHERE severity IS NOT NULL AND kind <> 'defect'" },
  { section: SECTIONS.rule, label: 'entry: severity nit or critical', sql: "SELECT count(*) AS n FROM entry WHERE severity IN ('nit', 'critical')" },
  {
    section: SECTIONS.rule, label: 'entry: impact on a null kind or a kind other than enhancement or feature',
    sql: "SELECT count(*) AS n FROM entry WHERE impact IS NOT NULL AND (kind IS NULL OR kind NOT IN ('enhancement', 'feature'))",
  },
  {
    section: SECTIONS.rule, label: 'entry: decision SKIP with a status other than dropped, fixed or stale',
    sql: "SELECT count(*) AS n FROM entry WHERE decision = 'SKIP' AND status NOT IN ('dropped', 'fixed', 'stale')",
  },
  { section: SECTIONS.rule, label: 'entry: status dropped with a decision other than SKIP', sql: "SELECT count(*) AS n FROM entry WHERE status = 'dropped' AND decision <> 'SKIP'" },
  {
    section: SECTIONS.rule, label: 'entry: rows of each status and decision',
    sql: "SELECT 'entry: rows of status ' || status || ' and decision ' || decision AS label, count(*) AS n FROM entry GROUP BY status, decision ORDER BY status, decision",
  },
  {
    section: SECTIONS.rule, label: 'block: done fix block with an open or needs-attention entry',
    sql: `SELECT count(*) AS n FROM block b WHERE b.status = 'done' AND ${BLOCK_MODE} = 'fix'
      AND EXISTS (SELECT 1 FROM entry e WHERE e.block_id = b.block_id AND e.status IN ('open', 'needs-attention'))`,
  },
  { section: SECTIONS.rule, label: 'dismissal: kind later and a set later_case disagree', sql: "SELECT count(*) AS n FROM dismissal WHERE (kind = 'later') <> (later_case IS NOT NULL)" },
  // The entry half of the trigger revision_entry_plan_insert, which a moved entry breaks and the pair line leaves out.
  {
    section: SECTIONS.rule, label: 'revision_entry: entry of another plan',
    sql: `SELECT count(*) AS n FROM revision_entry re JOIN entry_revision er ON er.entry_revision_id = re.entry_revision_id
      JOIN entry e ON e.entry_id = er.entry_id JOIN plan_revision v ON v.plan_revision_id = re.plan_revision_id WHERE e.plan_id <> v.plan_id`,
  },
  // substr and not LIKE, since LIKE folds case and reads `_` in a block id as a wildcard.
  {
    section: SECTIONS.rule, label: 'entry: moved from another file',
    sql: `SELECT count(*) AS n FROM entry e JOIN plan p ON p.plan_id = e.plan_id JOIN block b ON b.block_id = e.block_id
      WHERE p.kind = 'backlog' AND substr(e.key, 1, length(b.key) + 1) <> b.key || '-'`,
  },
  ...UNCHECKED_LINKS.flatMap(linkRules),
]);
const EMPTY_LINK = 'empty';

/**
 * The lines of REPORT_RULES over the store `db` as { section, label, value }. A pair line's value also counts the rows
 * the phases left out for its trigger, from `leftOut`. A query that fails gives one line with its error, so one broken
 * rule hides no other.
 */
export function ruleReport(db, leftOut) {
  const lines = [];

  for (const rule of REPORT_RULES) {
    const isPair = rule.section === SECTIONS.pair;
    const prefix = isPair ? `${leftOut[rule.label] ?? 0} left out, ` : '';
    let rows = [];
    try {
      rows = db.prepare(rule.sql).all();
    } catch (err) {
      lines.push({ section: rule.section, label: rule.label, value: `${prefix}query failed: ${err.message}` });
      continue;
    }
    for (const row of rows) {
      const count = row.filled === 0 ? EMPTY_LINK : row.n;
      lines.push({ section: rule.section, label: row.label ?? rule.label, value: isPair ? `${prefix}${count} in the store` : `${count}` });
    }
  }
  return lines;
}

/**
 * The one error of a failure after the plan bus phase committed: the phase that failed and the phases that committed.
 * It carries the failed phase as `phase`, which store-admin.mjs preview and move name in a message of their own.
 */
function phaseFailure(phase, committed, storePath, err) {
  const phases = `${joinNames(committed)} ${committed.length === 1 ? 'phase' : 'phases'}`;
  return Object.assign(new Error(`The import failed in the ${phase} phase after the ${phases} committed, so the store holds part of the import. ${recreateStep(storePath)} Cause: ${err.message}`, { cause: err }), { phase });
}

/**
 * Imports the state root `root` into its store, which must hold no plan, no run and no import_source row, and returns
 * the report as { read, written, leftOut, unfit, pair, listed, rules, ingest, notesFolders }, where `notesFolders` are
 * the names of the folders under runs/ it read as notes folders. `configDir` and `mapFile` are those of
 * ingestStore. It reads the map, projects.json, the record index, every plan bus file and every file of the run folder
 * phase before the plan bus phase, which writes nothing on a refusal, and throws one error that names the failed phase
 * once a phase has committed. After the last commit it reads the lines of ruleReport from the filled store.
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
    pair: Object.fromEntries(Object.values(PAIR_TRIGGERS).map((trigger) => [trigger, 0])),
    listed: [],
    rules: [],
    ingest: [],
    notesFolders: [],
  };
  const storePath = storePathOf(root);
  const committed = [];
  let phase = PHASES.planBus;
  const db = openCheckedStore(root, schema);

  try {
    const map = readImportMap(mapPath, { named: mapFile !== null });
    const projects = readProjects(projectsPath);
    const index = recordIndex(hostConfigDir(configDir), slashed(rootFolder), projects, map);
    // The root as the command names it and not its real path, so each stored path keeps the spelling the command gives. A
    // record's spelling of a plan path matches it by canonical form, through heldPlanOf and planPathKey.
    const work = planBusWork(slashed(rootFolder), index, projects, map, report);
    const folderWork = { ...runFolderWork(slashed(rootFolder), index, report), rootPath: slashed(rootFolder), index, map, projects };
    const ledgerFiles = ledgerWork(folderWork.states);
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
    phase = PHASES.runFolder;
    withWrite(db, (conn) => writeRunFolders(conn, folderWork, report, now), { schemaVersion: schema.version });
    committed.push(phase);
    phase = PHASES.ledger;
    const ledgerEvents = withWrite(db, (conn) => writeLedgers(conn, { ...folderWork, ledgerFiles }, report, now), { schemaVersion: schema.version });
    committed.push(phase);
    phase = PHASES.history;
    // The unlinked count reads inside the history transaction, so no step after the last commit can fail. The entry
    // events read each entry after the ledger phase linked it, so each event holds the value the row keeps.
    const history = withWrite(db, (conn) => ({
      events: writeHistory(conn, [...planBus.events, ...entryEvents(conn, planBus.entries), ...ledgerEvents], now),
      unlinked: unlinkedDevelopUnits(conn),
    }), { schemaVersion: schema.version });
    report.written.status_event = history.events;
    report.written[UNLINKED_UNITS] = history.unlinked;
    report.rules = ruleReport(db, report.pair);
  } catch (err) {
    if (committed.length === 0) throw err;
    throw phaseFailure(phase, committed, storePath, err);
  } finally {
    db.close();
  }
  return report;
}

/**
 * The lines of an import report: per section `<section>: <label>: <count>`, then `<section>: <path>: <reason>`, the
 * lines of ruleReport in the sections `pair`, `rule` and `link` as `<section>: <label>: <value>`, and last the lines
 * ingestStore returned, each after `ingest: `.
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
    ...report.rules.map(({ section, label, value }) => `${section}: ${label}: ${value}`),
    ...report.ingest.map((line) => `${SECTIONS.ingest}: ${line}`),
  ];
}
