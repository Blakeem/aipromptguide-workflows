// tools/store-admin.mjs: the operator's command for the care of the state store <root>/aipg-store.db. It creates the
// store, checks it, backs it up, restores a backup, dumps the store to JSON Lines and loads a dump into a new store,
// applies the migrations the store lacks, ingests the runtime runs of its root that store-runtime.mjs reads, runs the
// import of store-import.mjs and the fold of store-fold.mjs, previews what an import of a root would hold, moves a
// root to store mode in one command, and switches a root to store mode.
//
//   node tools/store-admin.mjs <verb> ... --root <root>     the verbs and exit codes are in USAGE below
//   import { initStore, checkStore, backupStore, restoreStore, dumpStore, loadStore, migrateStore, ingestStore, previewStore, moveStore, adoptStore } from './store-admin.mjs'
//
// An operator runs it and no agent does. Every write of the store goes through store-db.mjs, and every removal of a
// file the operator owns goes through trash.mjs, apart from the preview store with its side files, the report file, the
// proposed map, a store that the same run of preview or move made and the backup that the same run of move wrote, which
// preview and move remove by plain removal since each is its own output. An expected failure throws a StoreError, a
// TrashError or an Error whose message names its cause, and the CLI prints it as one line. Each verb takes the schema
// store-db.mjs names STORE_SCHEMA, and a test passes its own schema and migrations in its place.

import { randomUUID } from 'node:crypto';
import {
  chmodSync, closeSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  readSync, readdirSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultConfigDir } from './plugin-access.mjs';
import { STORE_FILE as PROJECTS_FILE, projectName, readStore as readProjects, savedKey } from './project-settings.mjs';
import {
  STORE_ERRORS, STORE_SCHEMA, StoreError, applyMigration, appliedMigrations, asBusyError, brokenForeignKeys,
  createStore, migrateCloses, migrationDifferences, migrationLabel, migrationRefusal, openStore, placeNewStore,
  prepareStoreCopy, quickCheck, quoteName, refuseBrokenForeignKeys, refuseOpenLaunches, removeOwnTempFiles,
  requireSameMigrations, sideFiles, storeBody, storeMigrationDifferences, validateSchema, withWrite,
} from './store-db.mjs';
import {
  DEVELOP_ENGINE, REFINE_ENGINE, callsOfLabels, developUnit, findRuntimeRuns, isObject, isText, mainUnit,
  readRuntimeRecord, readRuntimeRun, runIdArgOf, runIdOfKey, SCOPES, slashed, USAGE_SOURCES,
} from './store-runtime.mjs';
import { MODE_FILE, PLANS_ON_STORE_KEY, canonicalPath, readMarker, samePath, schemaHash, writeMarker } from './store-mode.mjs';
import { foldsCase, trash } from './trash.mjs';
// store-import.mjs, store-fold.mjs and store-plan.mjs import this module back, so no top-level line here reads their
// bindings apart from the entry call, which runs only after all have loaded.
import { clearHolds, foldRoot } from './store-fold.mjs';
import {
  BACKLOG_FOLDER, FILE_PLAN_SOURCE, LAUNCH_FOLDER_RE, LEFT_OUT, PLAN_EXTENSION, PLAN_KINDS, PLANS_FOLDER,
  RUNS_FOLDER, SECTIONS, compareText, importStore, importReport, joinNames, planFiles, REPORT_RULES, servedFolderOf,
} from './store-import.mjs';
import { WRITER_TITLE } from './plan-edit.mjs';
import {
  FILE_PLACE_CODES, PLACES, STORE_PLAN_ERRORS, STORE_SOURCE, StorePlanError, canonicalPathOf, firstLoadIn, placeOf,
} from './store-plan.mjs';

export const STORE_FILE = 'aipg-store.db';
export const BACKUP_FOLDER = 'store-backups';
export const MANIFEST_FILE = 'manifest.json';
export const IMPORT_MAP_FILE = 'import-map.json';
export const PREVIEW_FILE = 'aipg-store.preview.db';
export const REPORT_FILE = 'aipg-store.report.txt';
export const PROPOSED_MAP_FILE = 'import-map.proposed.json';
// The tables whose row counts open the summary of preview, in its order.
const PREVIEW_TABLES = Object.freeze(['project', 'plan', 'entry', 'run', 'launch', 'document']);
const RELEASE_LINE = 'Until the release, move only a root that can be lost, since a change of the schema file stops a root in store mode on dev.';
// What a shell reads inside double quotes: $ and the backtick in PowerShell and sh, % in cmd, ! in bash, and " itself.
const SHELL_EXPANDED_RE = /[$`"%!]/;
// The guard of move counts a folder changed within this time as one a run may write, about three times the longest run measured.
const IN_FLIGHT_HOURS = 48;
const IN_FLIGHT_MS = IN_FLIGHT_HOURS * 60 * 60 * 1000;
// The guard of move takes a folder whose newest workflow run ended with this status as one no run writes.
const ENDED_STATUS = 'completed';
export const DAILY_KEEP = 7;
export const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const EXIT = Object.freeze({ ok: 0, failed: 1, problems: 2, busy: 3 });
const BACKUP_NAME_RE = /^aipg-store-(daily|manual|migrate)-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z(?:-(\d+))?\.db$/;
// Dump writes and load reads a table file in chunks of about this many characters or bytes, so a table is never one
// string, which Node caps at about 512 MiB.
const TABLE_CHUNK_SIZE = 1 << 20;
const VERB_POSITIONALS = Object.freeze({ init: 0, check: 0, backup: 0, restore: 1, dump: 1, load: 1, migrate: 0, ingest: 0, import: 0, preview: 0, move: 0, adopt: 0, fold: 0 });
const RUNTIME_VERBS = Object.freeze(['ingest', 'import', 'adopt', 'fold']);
// preview and move read the runtime records through import, and the map at its one default place.
const CONFIG_DIR_VERBS = Object.freeze([...RUNTIME_VERBS, 'preview', 'move']);

export const USAGE = `usage: node tools/store-admin.mjs <verb> ... --root <root>
  init --root <root>                    create <root>/${STORE_FILE} and print its path
  check --root <root>                   print one line per problem, and exit 0 only when there is none. A row that
                                        breaks a pair a trigger keeps, and a row whose link ties two projects or
                                        two runs, is a problem
  backup --root <root> [--daily]        copy the store into <root>/${BACKUP_FOLDER}/. With --daily, only when the
                                        newest daily backup is older than 24 hours, then keep the ${DAILY_KEEP} newest and
                                        move each empty backup file older than 24 hours, which a backup that never
                                        finished left, to the trash
  restore <backup file> --root <root>   move the store to the trash and put the backup in its place. Stop every
                                        run and tool that has the store open first
  dump <folder> --root <root>           write every table as JSON Lines and ${MANIFEST_FILE} into an empty folder
  load <folder> --root <root>           build a new store from a dump. It writes no marker, so run adopt after
                                        a load of a dump of a root in store mode
  migrate --root <root> [--dead <launch id>]...
                                        when the store lacks a migration, back it up into <root>/${BACKUP_FOLDER}/
                                        and apply each one it lacks. A rebuild refuses while a reserved launch has no
                                        workflow run or a newest one that has not ended, unless --dead names that
                                        launch
  ingest --root <root> [--config-dir <dir>] [--map <file>]
                                        load each runtime run whose record names <root> from Claude Code's records
                                        under <dir>, by default $CLAUDE_CONFIG_DIR or else ~/.claude. A folder that
                                        --config-dir or $CLAUDE_CONFIG_DIR names must exist. --map names the project
                                        map, by default <root>/${IMPORT_MAP_FILE}. The map is the JSON object
                                        {"runs": {text: project key}, "repos": {text: project key},
                                        "plans": {text: project key}}. A text of runs matches the run key, which is
                                        the name of the run's state folder, a text of repos matches the repo path, a
                                        text of plans matches a plan name, which import reads and ingest does not,
                                        and a text that ends in * matches as a prefix. A run the store holds keeps
                                        its project. A run whose record has a fault is not written, and a run with
                                        a fault in a transcript, the journal or a meta file is written with its
                                        fault and without its calls. Print one line per run of <root> that has a
                                        fault or whose project no rule resolves, and the count of each state of a
                                        run. A record that cannot be read or parsed counts as no root named
  import --root <root> [--config-dir <dir>] [--map <file>]
                                        fill a store that holds no plan, no run and no import_source row: first
                                        each plan file under <root>/plans/ outside a scratch folder, with the kept
                                        copies of its launches, each backlog file under <root>/backlog/<folder>/
                                        and each audit issue file under <root>/runs/<run>/issues/, with their
                                        entries, then the runtime runs as ingest loads them, then the files of
                                        each folder under <root>/runs/ outside a scratch folder as documents of
                                        their run, launch, unit and round, then the writer, closing round and
                                        held block of each entry, the entries each unit pulled, and the declined
                                        findings, decisions, amendments and questions of each state folder. A
                                        state folder no record names takes the map's runs text for its name.
                                        A plan name is the file's path below <root> without .md, such as
                                        plans/<run>/plan, and the map's plans section maps it to a project key,
                                        else a plan under plans/ takes the one project of the records that name
                                        it, a backlog file the key whose folder name is <folder>, and an audit
                                        issue file the project of the records of <run>, else the map's runs text
                                        for <run>. Print the report of what was read, written, left out, unfit
                                        and left out for a pair rule, then per pair trigger, cross-column or
                                        cross-table rule and unchecked link of the schema the rows of the store
                                        that break it
  preview --root <root> [--config-dir <dir>] [--rest <project key>]
                                        show what import would put in the store of a root in file mode, and
                                        change no mode. It refuses a root that holds the marker ${MODE_FILE}, the
                                        store or a side file of it, naming adopt for a store that holds the
                                        store_meta key ${PLANS_ON_STORE_KEY}, and a --rest key that is no key of
                                        ${PROJECTS_FILE}. It removes an earlier <root>/${PREVIEW_FILE}, makes the
                                        store, runs import with the map <root>/${IMPORT_MAP_FILE} and check,
                                        writes the report of import to <root>/${REPORT_FILE}, the proposed map
                                        <root>/${PROPOSED_MAP_FILE} and a copy of the store to
                                        <root>/${PREVIEW_FILE}, and removes the store. The proposed map is the map
                                        with an exact text added for each state or notes folder no run names whose
                                        runId the backlog block titles of one project name as their writer run
                                        (the writer rule), for each plan file under plans/<folder>/ of no project,
                                        by the project of the run <folder>, else of the runId <folder> (the plan
                                        folder rule), and with --rest for each that both rules leave. When the
                                        rules add no text, it removes an earlier proposed map. A text takes effect
                                        only once the file is copied over ${IMPORT_MAP_FILE}, and a runs text binds
                                        each later launch of the same run key. A failure after it made the store
                                        removes the store and the three files. Its removals skip the trash, since
                                        each file is its own output. Print the rows of project, plan, entry, run,
                                        launch and document, each left out and unfit count above 0, the state and
                                        notes folders no run names, which stay outside the store for good, and the
                                        plan, backlog and audit issue files of no project or of two projects, each
                                        with how it loads after the switch, then the count of texts by each rule,
                                        of those folders whose runId two or more projects name and of those
                                        folders and files left with no text, and the path of the proposed map.
                                        When check passes, a line next: names the next step, the copy of a written
                                        proposed map over ${IMPORT_MAP_FILE} and a second preview, else the command
                                        of move with no gap that stays, else move --with-gaps or preview --rest,
                                        and a line says to move only a root that can be lost until the release,
                                        then one line for each path of the command that holds $, ", %, ! or a
                                        backtick, which a shell may expand inside double quotes.
                                        Else it prints the lines of check
  move --root <root> [--config-dir <dir>] [--with-gaps] [--idle]
                                        switch a root in file mode to store mode in one command. It refuses a root
                                        as preview does and removes no earlier preview, makes the store, runs
                                        import with the map <root>/${IMPORT_MAP_FILE}, writes its report to
                                        <root>/${REPORT_FILE}, runs check and prints the summary of preview up to
                                        its gap lines. It refuses a gap that stays unless --with-gaps, and unless
                                        --idle a folder a run may be writing: a launch folder
                                        runs/<run>/launch-<n>, or a state folder with no launch folder, that has no
                                        workflow run or whose newest one has not completed, and whose newest change,
                                        its own included, is less than ${IN_FLIGHT_HOURS} hours old. It judges no notes folder. It
                                        then runs the steps of adopt with the default map, and after the marker
                                        removes <root>/${PREVIEW_FILE} with its side files and
                                        <root>/${PROPOSED_MAP_FILE}, with a line for each it cannot remove. A check
                                        problem, a refusal and a failure before the transaction of adopt commits
                                        remove the store it made and the backup adopt wrote, and a failure before
                                        the report was written removes the report file. A failure after that commit
                                        keeps both and names adopt, which writes the marker. Its removals skip the
                                        trash. It exits 0 once the marker is written
  adopt --root <root> [--config-dir <dir>] [--map <file>]
                                        switch a root whose store import filled to store mode: back the store up,
                                        run ingest, then in one transaction put the path of each plan in canonical
                                        form, make a store plan of each plan file under <root>/plans/ that the store
                                        holds and that a first load reads, and set the store_meta key
                                        ${PLANS_ON_STORE_KEY}, then write the marker ${MODE_FILE}. It refuses
                                        a root that holds the marker and a store whose check finds a problem other
                                        than that key with no marker. Print the backup,
                                        the lines of ingest that start with a runtime id, one line per plan under
                                        <root>/plans/ that stays a file plan, with its cause, and per plan file there
                                        that the store holds no row for and that a first load would read, then the
                                        counts of store plans, file plans and those files with no row. Run it while
                                        no run of the root is in flight
  fold --root <root> [--config-dir <dir>] [--map <file>]
                                        on a root whose marker matches this tool's schema, run ingest, then apply
                                        the status edits of each ended run the store has not folded to the plans
                                        in the store, in the order the runs ended, then run the ledger pass, which
                                        loads the ledger files of each develop and refine run with a launch
                                        the import did not write, then the round pass, which loads the round
                                        files of each such launch and the notes folders their runs name, then
                                        the entry pass, which loads every backlog file, audit issue file and
                                        plan file under <root>/plans/ with a fix block, and write the statuses
                                        of each store plan into its file when the file holds the text the
                                        store last read or wrote. The fold
                                        applies no edit of a record that ingest prints with a fault of the record
                                        file itself. Print the lines of ingest that start with a runtime id, then
                                        one line per edit that the fold leaves out or that replaces a status set by
                                        hand, per hold or held earlier run, and per run whose record it cannot
                                        read, each starting with the runtime id of its run, then the ledger pass's
                                        lines, each "ledger " and a line of a load, one per problem a load finds
                                        and per row that a change of its file retires, keeps or returns, then the
                                        round pass's lines, each "round " and a line of a load, one per problem a
                                        load finds, then the entry pass's lines, each "entry " and a line of the
                                        pass, one per problem it finds, such as a file of no project, and per
                                        entry it marks gone, then one line per plan whose statuses the fold
                                        changed and whose file keeps its old status lines, and one line when a
                                        busy store stops the write-back
  fold --root <root> --clear <wf id> <plan path>
                                        clear the open hold of the run <wf id> on that plan path, which a fold
                                        sets on a plan that a status line of the run names and that it cannot
                                        read, and on a plan file the store lacks that does not parse or is no
                                        UTF-8 text. Set those statuses by hand first, apart from each block that
                                        a line of fold says a later run set
  --help                                print this text
An operator runs store-admin, and no agent does.
Every verb but migrate and restore refuses a store whose applied migrations differ from this tool's own. migrate
takes one only when each migration that differs is one it lacks above its schema number, and restore takes any.
exit: ${EXIT.ok} done, ${EXIT.failed} refused or failed, ${EXIT.problems} check found problems, ${EXIT.busy} the store was busy, so run the same command again`;

const isFile = (file) => existsSync(file) && statSync(file).isFile();
const isFolder = (folder) => existsSync(folder) && statSync(folder).isDirectory();
function sameFile(a, b) {
  const [statA, statB] = [statSync(a, { bigint: true }), statSync(b, { bigint: true })];
  return statA.dev === statB.dev && statA.ino === statB.ino;
}
export const storePathOf = (root) => path.join(path.resolve(root), STORE_FILE);

/** The tool version a store records: the schema number and the start of the schema source's SHA-256. */
export function storeToolVersion(schema = STORE_SCHEMA) {
  return `schema-${schema.version}-${schemaHash(schema.path).slice(0, 12)}`;
}

/** Opens the store under `root` and refuses it when its applied migrations differ from those of `schema`. */
export function openCheckedStore(root, schema, { readOnly = false } = {}) {
  const db = openStore(storePathOf(root), { readOnly });
  try {
    requireSameMigrations(db, schema.migrations);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

/** The store's tables in the order the schema creates them, which dump writes and load inserts in. */
function tableNames(db) {
  return db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid")
    .all().map((row) => row.name);
}

export function initStore(root, { schema = STORE_SCHEMA } = {}) {
  return createStore(storePathOf(root), { toolVersion: storeToolVersion(schema), schema });
}

// ---- check

function schemaObjects(db) {
  const objects = new Map();
  const rows = db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").all();
  for (const row of rows) objects.set(`${row.type} ${row.name}`, row.sql);
  return objects;
}

/** The schema objects of a store the current tool creates new, made in a temporary folder that is removed after. */
function newStoreSchema(schema) {
  const folder = mkdtempSync(path.join(tmpdir(), 'aipg-store-reference-'));
  let db = null;
  try {
    db = openStore(createStore(path.join(folder, STORE_FILE), { toolVersion: storeToolVersion(schema), schema }), { readOnly: true });
    return schemaObjects(db);
  } finally {
    if (db?.isOpen) db.close();
    rmSync(folder, { recursive: true, force: true });
  }
}

function schemaProblems(db, schema) {
  const actual = schemaObjects(db);
  const expected = newStoreSchema(schema);
  const problems = [];
  for (const [object, sql] of expected) {
    if (!actual.has(object)) problems.push(`schema: the store lacks the ${object}`);
    else if (actual.get(object) !== sql) problems.push(`schema: the ${object} differs from that of a new store`);
  }
  for (const object of actual.keys()) {
    if (!expected.has(object)) problems.push(`schema: the store holds the ${object}, which a new store lacks`);
  }
  return problems;
}

const quickCheckProblems = (db) => quickCheck(db).map((line) => `quick_check: ${line}`);

const foreignKeyProblems = (db) => brokenForeignKeys(db).map((line) => `foreign key: ${line}`);

/** Each covered column whose value differs from the new_value of its newest status_event, newest by effective_at, then by id. */
function historyProblems(db) {
  const problems = [];
  for (const { subject_table: table, field } of db.prepare('SELECT subject_table, field FROM covered_field ORDER BY 1, 2').all()) {
    const columns = new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((column) => column.name));
    const keyColumn = `${table}_id`;
    if (!columns.has(field) || !columns.has(keyColumn)) {
      problems.push(`history: the covered field ${table}.${field} names no column of the store`);
      continue;
    }
    const value = `CAST(t.${quoteName(field)} AS TEXT)`;
    const stale = db.prepare(`SELECT e.status_event_id AS eventId, e.subject_id AS subjectId, e.new_value AS expected, ${value} AS actual
      FROM status_event e JOIN ${quoteName(table)} t ON t.${quoteName(keyColumn)} = e.subject_id
      WHERE e.subject_table = ? AND e.field = ? AND ${value} IS NOT e.new_value
        AND NOT EXISTS (SELECT 1 FROM status_event n WHERE n.subject_table = e.subject_table AND n.subject_id = e.subject_id
          AND n.field = e.field AND (n.effective_at > e.effective_at
            OR (n.effective_at = e.effective_at AND n.status_event_id > e.status_event_id)))
      ORDER BY e.subject_id`).all(table, field);
    for (const row of stale) {
      problems.push(`history: ${table} ${row.subjectId} holds ${field} ${JSON.stringify(row.actual)}, and its newest status_event ${row.eventId} sets ${JSON.stringify(row.expected)}`);
    }
  }
  return problems;
}

const rowsText = (n, one, many) => (n === 1 ? `1 row ${one}` : `${n} rows ${many}`);

/**
 * One line from `lineOf(rule, n)` per query of REPORT_RULES in `section` whose count `n` of stored rows is above 0. A
 * trigger checks only the row it writes, so a later change of a row it read can break a pair, and no trigger guards a link.
 */
function ruleProblems(db, section, lineOf) {
  const problems = [];
  for (const rule of REPORT_RULES.filter((held) => held.section === section)) {
    const { n } = db.prepare(rule.sql).get();
    if (n > 0) problems.push(lineOf(rule, n));
  }
  return problems;
}

const pairLine = (rule, n) => `pair: ${rule.label}: ${rowsText(n, 'breaks', 'break')} the pair`;
const linkLine = (rule, n) => `link: ${rule.link}: ${rowsText(n, 'ties', 'tie')} two ${rule.scope}`;

// The one check line of an adopt that stopped after its transaction and before the marker, which adopt takes.
const KEY_WITHOUT_MARKER_LINE = `mode: the store holds the store_meta key ${PLANS_ON_STORE_KEY} and the root holds no marker, so run store-admin.mjs adopt, which writes the marker`;

/** One line when the root's marker and the store's plans_on_store key disagree on whether the plans live in the store. */
function modeProblems(db, root) {
  const marked = readMarker(root) !== null;
  const keyed = db.prepare('SELECT 1 FROM store_meta WHERE key = ?').get(PLANS_ON_STORE_KEY) !== undefined;

  if (marked && !keyed) return [`mode: the root holds the marker and the store holds no store_meta key ${PLANS_ON_STORE_KEY}`];
  if (keyed && !marked) return [KEY_WITHOUT_MARKER_LINE];
  return [];
}

/**
 * The problems one part of check finds, or one problem line when a damaged store makes that part throw. Exported so
 * a test reaches its busy rethrow, which the busy store's open stops before any part runs.
 */
export function checkPart(label, findProblems) {
  try {
    return findProblems();
  } catch (err) {
    const failure = asBusyError(err);
    if (failure.code === STORE_ERRORS.busy) throw failure;
    return [`${label}: the check could not run: ${err.message}`];
  }
}

/** Every problem `check` finds in the store under `root`, one line each, or [] when it finds none. */
export function checkStore(root, { schema = STORE_SCHEMA } = {}) {
  const db = openStore(storePathOf(root), { readOnly: true });
  try {
    try {
      requireSameMigrations(db, schema.migrations);
    } catch (err) {
      // The quick check and schema parts below report a migration table the store cannot read.
      if (err.code !== STORE_ERRORS.notStore) throw err;
    }
    return [
      ...checkPart('quick_check', () => quickCheckProblems(db)),
      ...checkPart('foreign key', () => foreignKeyProblems(db)),
      ...checkPart('schema', () => schemaProblems(db, schema)),
      ...checkPart('history', () => historyProblems(db)),
      ...checkPart('pair', () => ruleProblems(db, 'pair', pairLine)),
      ...checkPart('link', () => ruleProblems(db, 'link', linkLine)),
      ...checkPart('mode', () => modeProblems(db, root)),
    ];
  } finally {
    db.close();
  }
}

// ---- backup

const backupStamp = (now) => new Date(now).toISOString().replace(/[-:.]/g, '');

/**
 * The files under a backup name of any kind in `folder`, oldest first. An `empty` one is a name that a running backup,
 * or one that never finished, reserved.
 */
function backupFiles(folder) {
  const backups = [];
  if (!existsSync(folder)) return backups;
  for (const name of readdirSync(folder)) {
    const match = BACKUP_NAME_RE.exec(name);
    const file = path.join(folder, name);
    if (!match || !isFile(file)) continue;
    const [year, month, day, hour, minute, second, ms] = match.slice(2, 9).map(Number);
    const time = Date.UTC(year, month - 1, day, hour, minute, second, ms);
    backups.push({ file, kind: match[1], time, n: Number(match[9] ?? 0), empty: statSync(file).size === 0 });
  }
  return backups.sort((a, b) => a.time - b.time || a.n - b.n);
}

const completeDailyBackups = (backups) => backups.filter((backup) => backup.kind === 'daily' && !backup.empty);

/**
 * The backup files the --daily rule moves to the trash: all complete daily backups but the DAILY_KEEP newest, and each
 * empty file of any kind older than DAILY_INTERVAL_MS.
 */
function prunableBackups(folder, now) {
  const backups = backupFiles(folder);
  const staleEmpty = backups.filter((backup) => backup.empty && now - backup.time > DAILY_INTERVAL_MS);
  return [...completeDailyBackups(backups).slice(0, -DAILY_KEEP), ...staleEmpty];
}

/** Creates an empty file under a backup name that holds the time, with a counter when the name is taken, and returns it. */
function reserveBackupName(folder, kind, now) {
  const stem = `aipg-store-${kind}-${backupStamp(now)}`;
  for (let n = 0; ; n++) {
    const file = path.join(folder, `${stem}${n === 0 ? '' : `-${n}`}.db`);
    try {
      closeSync(openSync(file, 'wx'));
      return file;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

/** Writes a consistent copy of the store open on `db` with VACUUM INTO under a new name of `kind`, and returns its path. */
function writeBackup(db, folder, kind, now) {
  let written = null;

  mkdirSync(folder, { recursive: true });
  written = reserveBackupName(folder, kind, now);
  try {
    db.prepare('VACUUM INTO ?').run(written);
  } catch (err) {
    removeOwnTempFiles(written);
    throw err;
  }
  return written;
}

/**
 * Writes a consistent copy of the store with VACUUM INTO and returns { written, skippedFor, trashed }. With `daily`
 * it writes one only when the newest daily backup is older than DAILY_INTERVAL_MS, and then moves every daily backup
 * but the DAILY_KEEP newest, and each empty backup file of any kind older than DAILY_INTERVAL_MS, to the trash.
 */
export function backupStore(root, { daily = false, now = Date.now(), schema = STORE_SCHEMA } = {}) {
  const folder = path.join(path.resolve(root), BACKUP_FOLDER);
  const db = openCheckedStore(root, schema, { readOnly: true });
  const trashed = [];
  let written = null;

  try {
    const newest = daily ? completeDailyBackups(backupFiles(folder)).at(-1) : null;
    if (newest && now - newest.time <= DAILY_INTERVAL_MS) return { written, skippedFor: newest.file, trashed };
    written = writeBackup(db, folder, daily ? 'daily' : 'manual', now);
  } finally {
    db.close();
  }
  if (!daily) return { written, skippedFor: null, trashed };
  for (const old of prunableBackups(folder, now)) {
    try {
      trash(old.file);
    } catch (err) {
      const what = old.empty ? `the empty ${old.kind} backup file` : 'the old daily backup';
      throw new Error(`The backup ${written} was written, and ${what} ${old.file} could not be moved to the trash: ${err.message}`, { cause: err });
    }
    trashed.push(old.file);
  }
  return { written, skippedFor: null, trashed };
}

// ---- restore

/**
 * Replaces the store under `root` with a copy of `backupFile`: it readies the copy under a temporary name, moves the
 * live store and its side files to the trash, and renames the copy into place, so no reader opens a half-written store.
 * It places a copy whatever migrations it holds, and returns { target, differences }, where `differences` are the
 * entries prepareStoreCopy returns for the copy and `schema`.
 */
export function restoreStore(root, backupFile, { schema = STORE_SCHEMA } = {}) {
  const target = storePathOf(root);
  const source = path.resolve(String(backupFile ?? ''));
  const tempPath = `${target}.restoring-${process.pid}-${randomUUID()}`;
  let differences = [];

  if (!isFile(target)) throw new StoreError(STORE_ERRORS.missing, `No state store exists at ${target}.`);
  if (!isFile(source)) throw new StoreError(STORE_ERRORS.missing, `The backup ${source} does not exist or is no file.`);
  if (sameFile(source, target)) {
    throw new StoreError(STORE_ERRORS.badInput, `The backup ${source} is the live store itself, so there is nothing to restore.`);
  }
  // A copy of the file alone would lack the writes its WAL still holds.
  if (isFile(`${source}-wal`) && statSync(`${source}-wal`).size > 0) {
    throw new StoreError(STORE_ERRORS.badInput, `The backup ${source} has a non-empty ${source}-wal beside it. Close every connection to it, or take a copy with store-admin backup, and restore that.`);
  }

  try {
    copyFileSync(source, tempPath, constants.COPYFILE_EXCL);
    // The copy keeps a read-only backup's mode, and SQLite cannot set WAL mode on a read-only file.
    chmodSync(tempPath, 0o600);
    differences = prepareStoreCopy(tempPath, schema.migrations);
  } catch (err) {
    removeOwnTempFiles(tempPath);
    const code = err instanceof StoreError ? err.code : STORE_ERRORS.openFailed;
    throw new StoreError(code, `The backup ${source} was not restored: ${err.message}`, { cause: err });
  }
  swapInStore(tempPath, target, source);
  return { target, differences };
}

/**
 * The line restore prints after the store path when the restored store's migrations differ from the tool's own or its
 * migration table cannot be read.
 */
function restoreNote(differences) {
  if (differences[0].kind === 'unreadable') return `${differences[0].text}. check reports it as a problem, and every verb but check and restore refuses it.`;
  if (migrateCloses(differences)) return `${differences[0].text}. It passes check only after store-admin migrate.`;
  return `${differences[0].text}. Every verb but restore refuses it.`;
}

/**
 * restoreStore's last step, exported so a test reaches its failures: moves the live store at `target` and its side
 * files to the trash and renames the readied copy at `tempPath` into place. On a failure it removes `tempPath` and
 * throws a message that names each file already in the trash and how to recover.
 */
export function swapInStore(tempPath, target, source) {
  const moved = [];

  try {
    for (const file of [target, ...sideFiles(target)].filter((side) => existsSync(side))) {
      trash(file);
      moved.push(file);
    }
    placeNewStore(tempPath, target);
  } catch (err) {
    removeOwnTempFiles(tempPath);
    const movedText = moved.length > 0 ? `${moved.join(' and ')} ${moved.length === 1 ? 'is' : 'are'} already in the trash` : 'nothing was moved';
    const recovery = moved.length > 0 ? ` ${source} is unchanged. Move ${moved.length === 1 ? 'that file' : 'those files'} back from the trash, then run the same restore again.` : '';
    throw new Error(`The restore stopped before it placed ${source}, and ${movedText}: ${err.message}${recovery}`, { cause: err });
  }
}

// ---- dump and load

function writeTableLines(db, table, file) {
  const fd = openSync(file, 'wx');
  let chunk = '';
  let count = 0;
  try {
    for (const row of db.prepare(`SELECT * FROM ${quoteName(table)}`).iterate()) {
      chunk += `${JSON.stringify(row)}\n`;
      count += 1;
      if (chunk.length >= TABLE_CHUNK_SIZE) {
        // writeFileSync on a descriptor loops until every byte is written, and writeSync may write part of a chunk.
        writeFileSync(fd, chunk);
        chunk = '';
      }
    }
    if (chunk) writeFileSync(fd, chunk);
  } finally {
    closeSync(fd);
  }
  return count;
}

/** Writes each table of the store as `<table>.jsonl` into `folder`, then the manifest, and returns the manifest. */
export function dumpStore(root, folder, { schema = STORE_SCHEMA } = {}) {
  const target = path.resolve(String(folder ?? ''));
  const db = openCheckedStore(root, schema, { readOnly: true });
  const manifest = { schemaVersion: null, tables: {} };

  try {
    if (existsSync(target) && !statSync(target).isDirectory()) {
      throw new StoreError(STORE_ERRORS.badInput, `The dump folder ${target} is a file.`);
    }
    if (existsSync(target) && readdirSync(target).length > 0) {
      throw new StoreError(STORE_ERRORS.badInput, `The dump folder ${target} already holds files, and a dump goes only into an empty folder.`);
    }
    mkdirSync(target, { recursive: true });
    // One read transaction, so every table comes from the same moment of the store.
    db.exec('BEGIN');
    manifest.schemaVersion = db.prepare('PRAGMA user_version').get().user_version;
    for (const table of tableNames(db)) manifest.tables[table] = writeTableLines(db, table, path.join(target, `${table}.jsonl`));
    db.exec('COMMIT');
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    db.close();
  }
  // Written last, so a dump that stopped part way has no manifest and load refuses it.
  writeFileSync(path.join(target, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  return manifest;
}

function readManifest(folder, schema) {
  const file = path.join(folder, MANIFEST_FILE);
  let manifest = null;

  if (!isFile(file)) throw new StoreError(STORE_ERRORS.badInput, `${folder} holds no ${MANIFEST_FILE}, so it is no complete dump.`);
  try {
    manifest = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new StoreError(STORE_ERRORS.badInput, `${file} is no JSON: ${err.message}`, { cause: err });
  }
  const counts = Object.values(manifest?.tables ?? {});
  if (typeof manifest?.tables !== 'object' || manifest.tables === null || Array.isArray(manifest.tables)
    || !counts.every((count) => Number.isInteger(count) && count >= 0)) {
    throw new StoreError(STORE_ERRORS.badInput, `${file} holds no "tables" object that maps each table to its row count.`);
  }
  if (manifest.schemaVersion !== schema.version) {
    throw new StoreError(STORE_ERRORS.badInput, `The dump in ${folder} is of schema number ${JSON.stringify(manifest.schemaVersion)}, and this tool loads schema number ${schema.version}.`);
  }
  return manifest;
}

/**
 * Calls `onLine(line, number)` for each line of `file`, read in chunks so the file is never one string, and returns
 * the line count. A last line with no line break counts, and an empty text after the last line break does not.
 */
function forEachLine(file, onLine) {
  const fd = openSync(file, 'r');
  const buffer = Buffer.alloc(TABLE_CHUNK_SIZE);
  // Joins a character whose UTF-8 bytes two chunks split.
  const decoder = new StringDecoder('utf8');
  let parts = [];
  let count = 0;

  try {
    for (let bytes = readSync(fd, buffer); bytes > 0; bytes = readSync(fd, buffer)) {
      const text = decoder.write(buffer.subarray(0, bytes));
      let start = 0;
      for (let end = text.indexOf('\n'); end !== -1; end = text.indexOf('\n', start)) {
        parts.push(text.slice(start, end));
        count += 1;
        onLine(parts.join(''), count);
        parts = [];
        start = end + 1;
      }
      parts.push(text.slice(start));
    }
    parts.push(decoder.end());
  } finally {
    closeSync(fd);
  }
  const last = parts.join('');
  if (last === '') return count;
  count += 1;
  onLine(last, count);
  return count;
}

/** Inserts the rows of the dump file of `table`, and refuses a row the store refuses or a count the manifest lacks. */
function insertTableRows(db, folder, table, expectedCount) {
  const file = path.join(folder, `${table}.jsonl`);
  const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((column) => column.name);
  const expectedKeys = [...columns].sort().join(',');
  const insert = db.prepare(`INSERT INTO ${quoteName(table)}(${columns.map(quoteName).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);

  const count = forEachLine(file, (line, number) => {
    let row = null;
    try {
      row = JSON.parse(line);
    } catch (err) {
      throw new StoreError(STORE_ERRORS.badInput, `${file} line ${number} is no JSON: ${err.message}`, { cause: err });
    }
    if (typeof row !== 'object' || row === null || Object.keys(row).sort().join(',') !== expectedKeys) {
      throw new StoreError(STORE_ERRORS.badInput, `${file} line ${number} is no row with the columns ${columns.join(', ')}.`);
    }
    try {
      insert.run(...columns.map((column) => row[column]));
    } catch (err) {
      throw new StoreError(STORE_ERRORS.badInput, `${file} line ${number} was refused: ${err.message}`, { cause: err });
    }
  });
  if (count !== expectedCount) {
    throw new StoreError(STORE_ERRORS.badInput, `${file} holds ${count} rows, and ${MANIFEST_FILE} says ${expectedCount}.`);
  }
}

/**
 * Fires each pair trigger of the schema once on the loaded rows, since an insert trigger that reads a table load has
 * not filled yet is silent. Each `<name>_update` trigger with an `<name>_insert` twin repeats the twin's check, so an
 * UPDATE that sets each column the update trigger names to itself runs that check on every row. revision_entry_plan_update
 * checks its entry half only on a changed value, so a row whose entry moved to another plan loads.
 */
function checkTriggerPairs(db, folder) {
  const triggers = db.prepare("SELECT name, tbl_name AS tableName, sql FROM sqlite_schema WHERE type = 'trigger'").all();
  const names = new Set(triggers.map((trigger) => trigger.name));
  const columnsByTable = new Map();

  for (const { name, tableName, sql } of triggers) {
    const columnList = /\bBEFORE\s+UPDATE\s+OF\s+(\w+(?:\s*,\s*\w+)*)\s+ON\b/i.exec(sql)?.[1];
    if (!name.endsWith('_update') || !names.has(name.replace(/_update$/, '_insert')) || !columnList) continue;
    const columns = columnsByTable.get(tableName) ?? new Set();
    for (const column of columnList.split(',')) columns.add(column.trim());
    columnsByTable.set(tableName, columns);
  }
  for (const [table, columns] of columnsByTable) {
    try {
      db.exec(`UPDATE ${quoteName(table)} SET ${[...columns].map((column) => `${quoteName(column)} = ${quoteName(column)}`).join(', ')}`);
    } catch (err) {
      throw new StoreError(STORE_ERRORS.badInput, `The dump in ${folder} holds a ${table} row that the store refuses: ${err.message}`, { cause: err });
    }
  }
}

/** Replaces every row of the new store `db` with the dump's rows, and refuses migration rows that differ from `migrations`. Runs inside withWrite. */
function fillFromDump(db, folder, manifest, migrations) {
  const tables = tableNames(db);
  const missing = tables.filter((table) => !Object.hasOwn(manifest.tables, table));
  const extra = Object.keys(manifest.tables).filter((table) => !tables.includes(table));
  const absentFile = tables.find((table) => !isFile(path.join(folder, `${table}.jsonl`)));
  let difference = null;

  if (missing.length > 0 || extra.length > 0) {
    throw new StoreError(STORE_ERRORS.badInput, `The tables of ${MANIFEST_FILE} differ from those of a new store: missing ${missing.join(', ') || 'none'}, extra ${extra.join(', ') || 'none'}.`);
  }
  if (absentFile) throw new StoreError(STORE_ERRORS.badInput, `The dump in ${folder} has no ${absentFile}.jsonl.`);
  // The tables reference each other in a cycle, so foreign keys are checked once, at the commit.
  db.exec('PRAGMA defer_foreign_keys = ON');
  for (const table of tables) db.exec(`DELETE FROM ${quoteName(table)}`);
  for (const table of tables) insertTableRows(db, folder, table, manifest.tables[table]);
  difference = migrationDifferences(appliedMigrations(db), migrations)[0];
  if (difference) throw new StoreError(STORE_ERRORS.badInput, `The dump in ${folder} was not loaded: ${difference.text}.`);
  checkTriggerPairs(db, folder);
}

/** Builds a new store under `root` from the dump in `folder`, under a temporary name it renames into place. */
export function loadStore(root, folder, { schema = STORE_SCHEMA } = {}) {
  const target = storePathOf(root);
  const source = path.resolve(String(folder ?? ''));
  const loadPath = `${target}.loading-${process.pid}-${randomUUID()}`;
  const occupied = [target, ...sideFiles(target)].filter((file) => existsSync(file));
  let db = null;

  if (occupied.length > 0) {
    throw new StoreError(STORE_ERRORS.exists, `The dump was not loaded, since ${occupied.join(' and ')} already ${occupied.length === 1 ? 'exists' : 'exist'}.`);
  }
  const manifest = readManifest(source, schema);
  createStore(loadPath, { toolVersion: storeToolVersion(schema), schema });
  try {
    db = openStore(loadPath);
    withWrite(db, (conn) => fillFromDump(conn, source, manifest, schema.migrations), { schemaVersion: schema.version });
    db.close();
  } catch (err) {
    if (db?.isOpen) db.close();
    removeOwnTempFiles(loadPath);
    if (err instanceof StoreError) throw err;
    throw new StoreError(STORE_ERRORS.badInput, `The dump in ${source} was not loaded: ${err.message}`, { cause: err });
  }
  placeNewStore(loadPath, target);
  return target;
}

// ---- migrate

/**
 * Applies each migration of `schema` that the store lacks, in order, after a backup of kind migrate, and returns
 * { backup, applied, present }: the backup's path, or null when the store lacks none, the migrations this call applied,
 * and those another process applied first. It refuses an applied migration the list lacks or holds with another hash,
 * a missing one at or below the store's schema number, a rebuild while a reserved launch has no workflow run or a
 * newest one that has not ended, unless `dead` names that launch, and a rebuild while a row's foreign key names no row.
 * A failure after the backup names the backup and the migrations this call applied first.
 */
export function migrateStore(root, { dead = [], schema = STORE_SCHEMA, now = Date.now() } = {}) {
  const folder = path.join(path.resolve(root), BACKUP_FOLDER);
  const result = { backup: null, applied: [], present: [] };
  let toolVersion = null;
  let db = null;

  validateSchema(schema);
  toolVersion = storeToolVersion(schema);
  db = openStore(storePathOf(root));
  try {
    const differences = storeMigrationDifferences(db, schema.migrations);
    const foreign = differences.find((difference) => difference.kind !== 'missing');
    if (foreign) throw migrationRefusal([foreign]);
    const missingVersions = new Set(differences.map((difference) => difference.version));
    const pending = schema.migrations.filter((migration) => missingVersions.has(migration.version));
    if (pending.length === 0) return result;
    // Refused here too, so a refused rebuild leaves no backup behind. applyMigration checks again inside its transaction.
    if (pending.some((migration) => migration.kind === 'rebuild')) refuseOpenLaunches(db, dead);
    // Only before a rebuild that comes first, since an additive migration ahead of a rebuild may repair the rows.
    if (pending[0].kind === 'rebuild') refuseBrokenForeignKeys(db, pending[0]);
    result.backup = writeBackup(db, folder, 'migrate', now);
    for (const migration of pending) {
      const appliedHere = applyMigration(db, migration, { toolVersion, deadLaunches: dead });
      (appliedHere ? result.applied : result.present).push(migration);
    }
  } catch (err) {
    if (!result.backup) throw err;
    const message = err.message.endsWith('.') ? err.message : `${err.message}.`;
    const kept = result.applied.length > 0 ? ` The store keeps ${result.applied.map(migrationLabel).join(', ')}, which migrate applied before the failure.` : '';
    throw new StoreError(err.code ?? STORE_ERRORS.migrationFailed, `${message}${kept} The backup migrate took first is ${result.backup}.`, { cause: err });
  } finally {
    db.close();
  }
  return result;
}

// ---- ingest

// Raised whenever the rows that ingest derives from the same host files change, so each row names the loader that made it
// and a row of another version is written again.
export const INGEST_VERSION = 'ingest-3';
export const INGEST_STATES = Object.freeze({
  noRecord: 'no record', noRoot: 'no root named', otherRoot: 'other root', fault: 'fault', noProject: 'no project',
  written: 'written', unchanged: 'unchanged', updated: 'updated', faultRecorded: 'fault recorded',
});
const MAP_SECTIONS = ['runs', 'repos', 'plans'];
const MAP_PREFIX_MARK = '*';
const LAUNCH_PATH_RE = /\/launch-(\d+)$/;
const RECORD_KIND = 'run-record';
const JOURNAL_KIND = 'journal';
export const FOLDS_CASE = foldsCase(process.platform);
// The columns an update keeps where a later read gives null, such as the start of a cached execution whose transcript
// is gone.
const KEPT_EXECUTION_COLUMNS = [
  'progress_index', 'phase', 'model_requested', 'error', 'queued_at', 'started_at', 'ended_at', 'tool_calls',
  'context_tokens', 'return_json',
];
// The columns a transcript gives, kept only when the later read has no transcript, since a null that a transcript
// gives is unknown, such as a thinking sum over a message that lacks its count.
const TRANSCRIPT_COLUMNS = [
  'model_resolved', 'effort', 'speed', 'service_tier', 'input_tokens', 'output_tokens', 'cache_read_tokens',
  'cache_write_5m_tokens', 'cache_write_1h_tokens', 'thinking_tokens', 'web_search_requests', 'web_fetch_requests',
  'turns', 'partial_messages',
];
// The outcome token of a status that starts with each phrase, for a record of an engine version that returned no
// `outcome`. The longest phrase a status starts with wins, so a `done-unstaged` row is no `done` row.
const RUN_OUTCOME_PHRASES = new Map([
  [DEVELOP_ENGINE, [['done', 'done'], ['run complete', 'run-complete'], ['partial slice complete', 'partial-slice'],
    ['nothing to run', 'nothing-to-run'], ['BLOCKED', 'blocked'], ['halted', 'halted'], ['stopped on', 'stopped']]],
  [REFINE_ENGINE, [['converged', 'converged'], ['needs-answers', 'needs-answers'], ['dismissal-contested', 'dismissal-contested'],
    ['rounds-exhausted', 'rounds-exhausted'], ['BLOCKED', 'blocked'], ['halted', 'halted']]],
]);
// Only a record of an older develop engine holds a `parked` row.
const LEDGER_OUTCOME_PHRASES = [['done', 'done'], ['done-unstaged', 'done-unstaged'], ['no-changes', 'no-changes'],
  ['BLOCKED', 'blocked'], ['blocked', 'blocked'], ['backlogged', 'backlogged'], ['parked', 'parked']];
const UNIT_OUTCOME_COLUMNS = ['model', 'effort', 'outcome', 'halt_kind', 'reported_rounds', 'reported_closing_pass',
  'reported_regression', 'reported_json'];

export const folded = (text) => (FOLDS_CASE ? text.toLowerCase() : text);
export const lastSegment = (text) => text.slice(text.lastIndexOf('/') + 1);
// A key of projects.json as repoKey of tools/project-settings.mjs forms it, so a map value names the same project row.
export const keyForm = (key) => key.replace(/\\/g, '/').replace(/([^/:])\/+$/, '$1');
const jsonOrNull = (value) => (value === undefined || value === null ? null : JSON.stringify(value));

/**
 * The host config folder that `configDir`, else $CLAUDE_CONFIG_DIR, names, else the default one. A named folder must
 * exist, and a missing ~/.claude holds no run.
 */
export function hostConfigDir(configDir) {
  const named = configDir ?? (process.env.CLAUDE_CONFIG_DIR || null);
  if (named !== null && !isFolder(named)) {
    const source = configDir === null ? ', which $CLAUDE_CONFIG_DIR names,' : '';
    throw new StoreError(STORE_ERRORS.missing, `The host config folder ${named}${source} does not exist or is no folder.`);
  }
  return named ?? defaultConfigDir();
}

/**
 * The project map at `file` as { runs, repos, plans }, each a list of [text, project key]. A missing file is an empty
 * map unless the operator named it.
 */
export function readImportMap(file, { named = false } = {}) {
  const shape = 'It must be a JSON object whose "runs", "repos" and "plans" are each an object from a text to a project key.';
  let data = null;
  let text = null;

  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' && !named) return { runs: [], repos: [], plans: [] };
    throw new StoreError(STORE_ERRORS.badInput, `The import map ${file} cannot be read: ${err.message}`, { cause: err });
  }
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new StoreError(STORE_ERRORS.badInput, `The import map ${file} is no JSON: ${err.message}`, { cause: err });
  }
  const isMap = isObject(data) && Object.keys(data).every((key) => MAP_SECTIONS.includes(key))
    && MAP_SECTIONS.every((key) => data[key] === undefined
      || (isObject(data[key]) && Object.values(data[key]).every(isText)));
  if (!isMap) throw new StoreError(STORE_ERRORS.badInput, `The import map ${file} holds another shape. ${shape}`);
  return { runs: Object.entries(data.runs ?? {}), repos: Object.entries(data.repos ?? {}), plans: Object.entries(data.plans ?? {}) };
}

/**
 * The project key of the map text that `text` matches with the longest stem, or null, with forward slashes and no
 * trailing slash but a root's. A text that ends in `*` matches as a prefix, its stem is the text without the `*`, and
 * an exact text wins over a prefix text of the same stem.
 */
export function mapMatch(entries, text) {
  const target = folded(slashed(text));
  let best = null;

  for (const [pattern, key] of entries) {
    const isPrefix = pattern.endsWith(MAP_PREFIX_MARK);
    // A prefix stem keeps its trailing slash, so `E:/app/*` matches below E:/app and not E:/app-tools.
    const stemText = isPrefix ? pattern.slice(0, -MAP_PREFIX_MARK.length).replace(/\\/g, '/') : slashed(pattern);
    const stem = folded(stemText);
    const matches = isPrefix ? target.startsWith(stem) : target === stem;
    const beatsBest = best === null || stem.length > best.stem.length || (stem.length === best.stem.length && best.isPrefix && !isPrefix);
    if (matches && beatsBest) best = { stem, isPrefix, key };
  }
  return best === null ? null : keyForm(best.key);
}

/**
 * The project key of a run, or null: the map's for its run key or repo path, else the key whose folder name is the
 * last folder of `args.backlogDir`, else the longest key that `args.target.repo` is or lies below, else the key whose
 * folder name is the folder that holds that repo path, as a work tree of tools/wt.mjs. A key that `projects` holds
 * in another case on a platform that folds case takes the spelling of `projects`.
 */
export function runProject(runKey, args, projects, map) {
  const keys = Object.keys(projects);
  const repo = isText(args?.target?.repo) ? slashed(args.target.repo) : null;
  const backlogDir = isText(args?.backlogDir) ? slashed(args.backlogDir) : null;
  const keyNamed = (name) => keys.find((key) => folded(projectName(key, FOLDS_CASE)) === folded(name)) ?? null;
  const keyAbove = (repoPath) => keys.filter((key) => {
    const keyPath = folded(slashed(key));
    return folded(repoPath) === keyPath || folded(repoPath).startsWith(`${keyPath}/`);
  }).reduce((longest, key) => (longest === null || key.length > longest.length ? key : longest), null);

  const mapped = mapMatch(map.runs, runKey) ?? (repo === null ? null : mapMatch(map.repos, repo));
  if (mapped !== null) return savedKey(projects, mapped, FOLDS_CASE) ?? mapped;
  return (backlogDir === null ? null : keyNamed(lastSegment(backlogDir)))
    ?? (repo === null ? null : keyAbove(repo) ?? keyNamed(lastSegment(repo.slice(0, repo.lastIndexOf('/')))));
}

/**
 * The state of a run that ingest skips before it reads the run folder and the store, from the readRuntimeRecord of the
 * run: no record, no root named or another root. The root of the record's tie and `rootPath` compare in canonical form,
 * so a record that names the root through a link, a junction or a substituted drive is a run of the root. A caller that
 * tests many runs passes `canonicalRoot`, the canonicalOrResolved form of `rootPath`, so the root is read from disk once.
 */
export function skippedState(head, rootPath, canonicalRoot = canonicalOrResolved(rootPath)) {
  if (head.record === null && head.faults.length === 0) return INGEST_STATES.noRecord;
  if (head.tie === null) return INGEST_STATES.noRoot;
  if (!namesRoot(head.tie.root, canonicalRoot)) return INGEST_STATES.otherRoot;
  return null;
}

// A relative root would resolve against the working folder of the command, which the record's run never saw.
const namesRoot = (tieRoot, canonicalRoot) => tieRoot !== null && path.isAbsolute(tieRoot)
  && samePath(canonicalOrResolved(tieRoot), canonicalRoot);

/** The first fault of a run as one line, and how many more it has. */
function faultLine(faults) {
  const [first] = faults;
  const place = [first.file, first.field, first.line === null ? null : `line ${first.line}`].filter((part) => part !== null).join(' ');
  return `${place}: ${first.reason}${faults.length > 1 ? ` (and ${faults.length - 1} more)` : ''}`;
}

/** The token of the longest phrase of `phrases` that `status` starts with, or null. */
function phraseToken(phrases, status) {
  let best = null;
  for (const [phrase, token] of phrases) {
    if (status.startsWith(phrase) && (best === null || phrase.length > best.phrase.length)) best = { phrase, token };
  }
  return best === null ? null : best.token;
}

/**
 * A run's outcome and halt kind as { outcome, haltKind }. A develop or refine result gives its `outcome` and `haltKind`,
 * and one with no `outcome` gives the token of its status by its engine's phrases and no halt kind. The result of
 * another engine gives its status as the outcome.
 */
export function runOutcomeOf(engine, result) {
  const status = isText(result?.status) ? result.status : null;
  const phrases = RUN_OUTCOME_PHRASES.get(engine);
  if (phrases === undefined) return { outcome: status, haltKind: null };
  if (isText(result?.outcome)) return { outcome: result.outcome, haltKind: isText(result.haltKind) ? result.haltKind : null };
  return { outcome: status === null ? null : phraseToken(phrases, status), haltKind: null };
}

/** A develop ledger row's outcome: its `outcome`, else the token of its status, else null. */
export function ledgerOutcomeOf(row) {
  if (isText(row?.outcome)) return row.outcome;
  return isText(row?.status) ? phraseToken(LEDGER_OUTCOME_PHRASES, row.status) : null;
}

const integerOrNull = (value) => (Number.isSafeInteger(value) ? value : null);
const flagOrNull = (value) => (typeof value === 'boolean' ? Number(value) : null);

/**
 * The units one workflow run reports on, as [{ call, values }] with `values` keyed by UNIT_OUTCOME_COLUMNS: one per
 * row of a develop ledger, the last row of an id winning, and the main unit of a refine result. A field a row lacks
 * gives null.
 */
function unitReports(engine, args, result) {
  if (!isObject(result)) return [];
  if (engine === REFINE_ENGINE) {
    const { outcome, haltKind } = runOutcomeOf(engine, result);
    // nextStep is the operator's instruction text, which no outcome query reads.
    const reported = Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'nextStep'));
    return [{ call: mainUnit(), values: {
      model: null, effort: null, outcome, halt_kind: haltKind, reported_rounds: integerOrNull(result.rounds),
      reported_closing_pass: null, reported_regression: null, reported_json: JSON.stringify(reported),
    } }];
  }
  if (engine !== DEVELOP_ENGINE || !Array.isArray(result.ledger)) return [];
  const rows = new Map(result.ledger.filter((row) => isObject(row) && isText(row.id)).map((row) => [row.id, row]));
  return [...rows.values()].map((row) => ({ call: developUnit(args, row.id), values: {
    model: isText(row.model) ? row.model : null, effort: isText(row.effort) ? row.effort : null,
    outcome: ledgerOutcomeOf(row), halt_kind: isText(row.haltKind) ? row.haltKind : null,
    reported_rounds: integerOrNull(row.rounds), reported_closing_pass: flagOrNull(row.closingPass),
    reported_regression: flagOrNull(row.regression), reported_json: JSON.stringify(row),
  } }));
}

/**
 * The launch number `n` that ingest ties a run of the slashed launch folder `launchDir`, `.../launch-<n>`, to, or 0 for
 * null or another folder. launch.n is a STRICT INTEGER column, which refuses a number past int64, so such a number is 0.
 */
export function launchNumberOf(launchDir) {
  const match = launchDir === null ? null : LAUNCH_PATH_RE.exec(launchDir);
  const n = match === null ? 0 : Number(match[1]);
  return Number.isSafeInteger(n) ? n : 0;
}

/**
 * Every input of the rows that ingest writes for one runtime run, read before its transaction opens. `projectKey` is null
 * when no rule resolves the run's project, and `projects` is the content of projects.json, from which newPlace takes a
 * new project row's settings through projectIdOf, which takes its name from the key.
 */
function runJob(run, runKey, projectKey, projects) {
  const { record } = run;
  const args = isObject(record.args) ? record.args : null;
  const result = isObject(record.result) ? record.result : null;
  const { outcome, haltKind } = runOutcomeOf(record.workflowName, result);
  return {
    wfId: run.id,
    projectKey,
    projects,
    runKey,
    runIdArg: runIdArgOf(record, runKey),
    launchN: launchNumberOf(run.tie.launchDir),
    workflowRun: {
      session_id: run.sessionId,
      engine: record.workflowName,
      target_repo: isText(args?.target?.repo) ? args.target.repo : null,
      was_resumed: run.wasResumed ? 1 : 0,
      change_policy: isText(args?.changePolicy) ? args.changePolicy : null,
      args_json: jsonOrNull(record.args),
      status: record.status,
      outcome,
      halt_kind: haltKind,
      halt_reason: isText(result?.haltReason) ? result.haltReason : null,
      started_at: run.startedAt,
      ended_at: Date.parse(record.timestamp),
      result_json: jsonOrNull(record.result),
      record_sha256: run.recordSha256,
    },
    recordText: JSON.stringify(record),
    journalText: run.journal.length === 0 ? null : `${run.journal.map((line) => JSON.stringify(line)).join('\n')}\n`,
    args: record.args,
    executions: run.executions,
  };
}

/** The `idColumn` of the row that `select` finds, else of the row that `insert` adds. */
function idOf(db, idColumn, [select, ...selectArgs], [insert, ...insertArgs]) {
  const found = db.prepare(select).get(...selectArgs);
  return (found ?? db.prepare(`${insert} RETURNING ${idColumn}`).get(...insertArgs))[idColumn];
}

/** The current document of `kind` for the workflow run, a new version of it when its text changed. */
function writeDocument(db, { projectId, launchId, wfId, now }, kind, format, text, previousId) {
  if (text === null) return previousId;
  const body = storeBody(db, text);
  const previous = previousId === null ? null : db.prepare('SELECT document_id, body_id FROM document WHERE document_id = ?').get(previousId);
  if (previous?.body_id === body.body_id) return previousId;
  if (previous) db.prepare('UPDATE document SET is_current = 0 WHERE document_id = ?').run(previousId);
  return db.prepare(`INSERT INTO document(project_id, launch_id, part, kind, seq, format, body_id, replaces_document_id,
      is_current, scope_case, created_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, 1, ?, ?) RETURNING document_id`)
    .get(projectId, launchId, wfId, kind, format, body.body_id, previousId, SCOPES.launch, now).document_id;
}

// The canonical form of each path text per connection, since an import asks heldPlanOf thousands of times over hundreds
// of plans, and each canonicalPath reads the disk.
const canonicalForms = new WeakMap();

// A path whose real path cannot be read, such as one on an unreachable share, compares by its resolved text, so one
// such path fails no lookup and no import.
export function canonicalOrResolved(text) {
  try {
    return canonicalPath(text);
  } catch {
    return path.resolve(text).split(path.sep).join('/');
  }
}

function canonicalOf(db, text) {
  let forms = canonicalForms.get(db);
  if (forms === undefined) {
    forms = new Map();
    canonicalForms.set(db, forms);
  }
  if (!forms.has(text)) forms.set(text, canonicalOrResolved(text));
  return forms.get(text);
}

/**
 * The text under which two spellings of one plan path are equal by the rule heldPlanOf compares them with: the folded
 * canonical form of an absolute path. A relative path keys as its folded text, since heldPlanOf finds no plan for it.
 */
export const planPathKey = (text) => folded(path.isAbsolute(text) ? canonicalOrResolved(text) : text);

/**
 * The plan the store holds for `planPath` as { plan_id, project_id }: the one whose working_path names one file with
 * it once canonicalPath has put both in canonical form, else null. When two match, the one whose stored text is the
 * canonical form of the path wins, else none is given. A record may spell a path with backslashes, a `..` segment or a
 * link, and in another case where the platform folds case. A relative path gives none, and a stored working_path that
 * is empty or relative matches none, since the working directory would decide what it names.
 */
export function heldPlanOf(db, planPath) {
  if (!isText(planPath) || !path.isAbsolute(planPath)) return null;
  const target = canonicalOf(db, planPath);
  const matches = db.prepare('SELECT plan_id, project_id, working_path FROM plan WHERE working_path IS NOT NULL').all()
    .filter((plan) => path.isAbsolute(plan.working_path) && samePath(canonicalOf(db, plan.working_path), target));
  const plan = matches.length === 1 ? matches[0] : (matches.find((match) => match.working_path === target) ?? null);
  return plan === null ? null : { plan_id: plan.plan_id, project_id: plan.project_id };
}

/**
 * The unit of a call in the launch, with a unit_block row for each member block the store holds in the run's project.
 * plan-edit.mjs writes the units of a launch it reserves through it, so ingest finds each of them.
 */
export function unitIdOf(db, { launchId, projectId, now }, call) {
  const unitId = idOf(db, 'unit_id', ['SELECT unit_id FROM unit WHERE launch_id = ? AND key = ?', launchId, call.unitKey],
    ['INSERT INTO unit(launch_id, key, kind, created_at) VALUES (?, ?, ?, ?)', launchId, call.unitKey, call.unitKind, now]);
  for (const block of call.blocks) {
    const plan = heldPlanOf(db, block.planPath);
    const held = plan?.project_id === projectId
      ? db.prepare('SELECT block_id FROM block WHERE plan_id = ? AND key = ?').get(plan.plan_id, block.id) : undefined;
    if (held) db.prepare('INSERT OR IGNORE INTO unit_block(unit_id, block_id) VALUES (?, ?)').run(unitId, held.block_id);
  }
  return unitId;
}

/**
 * Writes the columns of UNIT_OUTCOME_COLUMNS of every unit of the launch from the results of its workflow runs, and
 * adds a unit a report names that the launch lacks. The run with the later ended_at, then the higher workflow_run_id,
 * gives a unit's values, so the order of ingests does not change them, and a unit no run reports on holds null.
 */
function writeUnitOutcomes(db, place) {
  const runs = db.prepare(`SELECT engine, args_json, result_json FROM workflow_run WHERE launch_id = ?
    ORDER BY ended_at, workflow_run_id`).all(place.launchId);
  const latest = new Map();
  for (const run of runs) {
    const args = run.args_json === null ? null : JSON.parse(run.args_json);
    const result = run.result_json === null ? null : JSON.parse(run.result_json);
    for (const report of unitReports(run.engine, args, result)) latest.set(report.call.unitKey, report);
  }
  db.prepare(`UPDATE unit SET ${UNIT_OUTCOME_COLUMNS.map((column) => `${column} = NULL`).join(', ')} WHERE launch_id = ?`).run(place.launchId);
  const update = db.prepare(`UPDATE unit SET ${UNIT_OUTCOME_COLUMNS.map((column) => `${column} = ?`).join(', ')} WHERE unit_id = ?`);
  for (const { call, values } of latest.values()) {
    update.run(...UNIT_OUTCOME_COLUMNS.map((column) => values[column]), unitIdOf(db, place, call));
  }
}

/**
 * Sets the launch's target_repo to the one of its workflow run with the later ended_at, then the higher id, among those
 * that hold one, so the order of ingests does not change it, and a launch whose runs hold none keeps its value.
 */
function writeLaunchRepo(db, launchId) {
  const later = db.prepare(`SELECT target_repo FROM workflow_run WHERE launch_id = ? AND target_repo IS NOT NULL
    ORDER BY ended_at DESC, workflow_run_id DESC LIMIT 1`).get(launchId);
  if (later) db.prepare('UPDATE launch SET target_repo = ? WHERE launch_id = ?').run(later.target_repo, launchId);
}

/**
 * The agent call of a parsed label, with its unit and round, each added when the store lacks it. A held round that a
 * closing call names takes is_closing 1.
 */
function callIdOf(db, place, call, unitIds) {
  const unitKey = call.unitKey;
  let unitId = null;
  let roundId = null;
  if (unitKey !== null) {
    if (!unitIds.has(unitKey)) unitIds.set(unitKey, unitIdOf(db, place, call));
    unitId = unitIds.get(unitKey);
  }
  if (unitId !== null && call.round !== null) {
    roundId = idOf(db, 'round_id', ['SELECT round_id FROM round WHERE unit_id = ? AND n = ?', unitId, call.round],
      ['INSERT INTO round(unit_id, n, is_closing, created_at) VALUES (?, ?, ?, ?)', unitId, call.round, call.isClosing ? 1 : 0, place.now]);
    // loadRoundFiles of store-import.mjs adds a round with is_closing 0 when it reads a round file before the record.
    if (call.isClosing) db.prepare('UPDATE round SET is_closing = 1 WHERE round_id = ? AND is_closing = 0').run(roundId);
  }
  return idOf(db, 'agent_call_id', [
    'SELECT agent_call_id FROM agent_call WHERE launch_id = ? AND unit_id IS ? AND round_id IS ? AND role = ? AND part = ?',
    place.launchId, unitId, roundId, call.role, call.part,
  ], [
    'INSERT INTO agent_call(launch_id, unit_id, round_id, role, part, scope_case, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    place.launchId, unitId, roundId, call.role, call.part, call.scope, place.now,
  ]);
}

/** The agent_execution row of an execution of the reader, as column values. */
function executionRow(execution) {
  return {
    runtime_agent_id: execution.agentId, progress_index: execution.index, label: execution.label, phase: execution.phase,
    model_requested: execution.modelRequested, model_resolved: execution.modelResolved, effort: execution.effort,
    speed: execution.speed, service_tier: execution.serviceTier, state: execution.state, is_cached: execution.cached ? 1 : 0,
    error: execution.error, queued_at: execution.queuedAt, started_at: execution.startedAt, ended_at: execution.endedAt,
    tool_calls: execution.toolCalls, context_tokens: execution.contextTokens, usage_source: execution.usageSource,
    input_tokens: execution.inputTokens, output_tokens: execution.outputTokens, cache_read_tokens: execution.cacheReadTokens,
    cache_write_5m_tokens: execution.cacheWrite5mTokens, cache_write_1h_tokens: execution.cacheWrite1hTokens,
    thinking_tokens: execution.thinkingTokens, web_search_requests: execution.webSearchRequests,
    web_fetch_requests: execution.webFetchRequests, turns: execution.turns, partial_messages: execution.partialMessages,
    return_json: jsonOrNull(execution.result),
  };
}

/** The agent_execution row of the workflow run that holds the execution's key, or undefined. */
const heldExecution = (db, workflowRunId, execution) => (execution.agentId === null
  ? db.prepare('SELECT * FROM agent_execution WHERE workflow_run_id = ? AND runtime_agent_id IS NULL AND progress_index = ?').get(workflowRunId, execution.index)
  : db.prepare('SELECT * FROM agent_execution WHERE workflow_run_id = ? AND runtime_agent_id = ?').get(workflowRunId, execution.agentId));

/**
 * Adds an execution row, or updates `held`, the row of its key. An update keeps each value the store holds where the
 * new read gives null, a value of a transcript only when the new read has none, and a usage_source of transcript, so an
 * execution keeps its spend once its transcript is gone.
 */
function writeExecution(db, row, held, now) {
  if (!held) {
    const columns = [...Object.keys(row), 'created_at'];
    db.prepare(`INSERT INTO agent_execution(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row), now);
    return;
  }
  const keptColumns = row.usage_source === USAGE_SOURCES.transcript ? KEPT_EXECUTION_COLUMNS : [...KEPT_EXECUTION_COLUMNS, ...TRANSCRIPT_COLUMNS];
  for (const column of keptColumns) row[column] ??= held[column];
  if (held.usage_source === USAGE_SOURCES.transcript) row.usage_source = USAGE_SOURCES.transcript;
  db.prepare(`UPDATE agent_execution SET ${Object.keys(row).map((column) => `${column} = ?`).join(', ')} WHERE agent_execution_id = ?`)
    .run(...Object.values(row), held.agent_execution_id);
}

/** The workflow_run row of a runtime id that decides a run's state, or undefined. */
const workflowRunOf = (db, wfId) => db.prepare(`SELECT workflow_run_id, launch_id, record_sha256, started_at,
  raw_record_document_id, journal_document_id, ingest_version, ingest_fault FROM workflow_run WHERE wf_id = ?`).get(wfId);

/** The place of a workflow run the store already holds: its launch and its run's project. */
const heldPlace = (db, launchId) => ({
  launchId,
  projectId: db.prepare('SELECT r.project_id FROM launch l JOIN run r ON r.run_id = l.run_id WHERE l.launch_id = ?').get(launchId).project_id,
});

/**
 * The row of `table` whose key is `key`, or undefined. On a platform that folds case a key that differs only in case
 * names the same folder, so it matches too.
 */
export function rowOfKey(db, table, columns, key) {
  const exact = db.prepare(`SELECT ${columns} FROM ${table} WHERE key = ?`).get(key);
  if (exact || !FOLDS_CASE) return exact;
  return db.prepare(`SELECT ${columns}, key FROM ${table}`).all().find((row) => folded(row.key) === folded(key));
}

/**
 * The project_id of the project row of `projectKey`, compared as rowOfKey compares a key, which it adds when the store
 * lacks it, with the folder name of the key as its name and the settings `projects`, the content of projects.json,
 * holds for the key.
 */
export function projectIdOf(db, projectKey, projects, now) {
  const held = rowOfKey(db, 'project', 'project_id', projectKey);
  if (held) return held.project_id;
  const savedProject = savedKey(projects, projectKey, FOLDS_CASE);
  const settings = savedProject === null ? {} : projects[savedProject];

  return db.prepare('INSERT INTO project(key, name, settings_json, created_at) VALUES (?, ?, ?, ?) RETURNING project_id')
    .get(projectKey, projectName(projectKey, FOLDS_CASE), JSON.stringify(settings), now).project_id;
}

/**
 * The content of the root's projects.json and its import map as { projects, map }, the map from `mapFile` when it is
 * not null, else from <root>/import-map.json, where a missing file is an empty map.
 */
export function rootProjects(root, mapFile = null) {
  return {
    projects: readProjects(path.join(path.resolve(root), PROJECTS_FILE)),
    map: readImportMap(mapFile ?? path.join(path.resolve(root), IMPORT_MAP_FILE), { named: mapFile !== null }),
  };
}

/**
 * Adds the run of a new workflow run with its project, and its launch, when the store lacks them, and returns its
 * place. A run the store holds keeps its project, so the place is null only when the store lacks the run and the job
 * has no project.
 */
function newPlace(db, job, now) {
  const run = rowOfKey(db, 'run', 'run_id, project_id', job.runKey);
  if (!run && job.projectKey === null) return null;
  const projectId = run?.project_id ?? projectIdOf(db, job.projectKey, job.projects, now);
  const runId = run?.run_id ?? db.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (?, ?, ?, ?) RETURNING run_id')
    .get(projectId, job.runKey, job.runIdArg, now).run_id;
  const launchId = idOf(db, 'launch_id', ['SELECT launch_id FROM launch WHERE run_id = ? AND n = ?', runId, job.launchN],
    ["INSERT INTO launch(run_id, n, engine, reserve_case, created_at) VALUES (?, ?, ?, 'unreserved', ?)", runId, job.launchN, job.workflowRun.engine, now]);
  return { projectId, launchId };
}

/** The earlier of two times, either of which may be null. */
const earliest = (a, b) => (a === null ? b : b === null ? a : Math.min(a, b));

/**
 * Writes one runtime run inside the transaction that read `existing`, its workflow_run row or undefined, and returns
 * its state of INGEST_STATES. `fault` is the run's fault line or null, and `job` is null for a run whose record has a
 * fault of its own, whose fault line goes only on the row the store holds, when it holds one. A run with a fault only
 * in a transcript, the journal or a meta file writes its row, with the fault, and its launch's target_repo, and no call,
 * execution, round, unit or unit value. A row whose ingest_fault differs is updated even with an unchanged record hash, since the record hash
 * does not cover those files. A row whose ingest_version is not INGEST_VERSION is updated too, since that version
 * derived other values from the same files. A changed record hash clears folded_at, so the fold reads the new record.
 * A job with no project is `no project` only when the store holds neither its workflow run nor its run.
 */
function writeRun(db, existing, { wfId, fault, job }, now) {
  const doneState = fault === null ? INGEST_STATES.unchanged : INGEST_STATES.faultRecorded;

  if (job === null) {
    if (!existing) return INGEST_STATES.fault;
    db.prepare('UPDATE workflow_run SET ingest_fault = ? WHERE workflow_run_id = ?').run(fault, existing.workflow_run_id);
    return INGEST_STATES.faultRecorded;
  }
  if (existing && existing.record_sha256 === job.workflowRun.record_sha256 && existing.ingest_fault === fault
    && existing.ingest_version === INGEST_VERSION) {
    return doneState;
  }

  const place = existing ? heldPlace(db, existing.launch_id) : newPlace(db, job, now);
  if (place === null) return INGEST_STATES.noProject;
  const docPlace = { ...place, wfId, now };
  const row = {
    ...job.workflowRun,
    // A resume moves the record's start time, so the earliest time any ingest saw stays.
    started_at: earliest(existing?.started_at ?? null, job.workflowRun.started_at),
    raw_record_document_id: writeDocument(db, docPlace, RECORD_KIND, 'json', job.recordText, existing?.raw_record_document_id ?? null),
    journal_document_id: writeDocument(db, docPlace, JOURNAL_KIND, 'jsonl', job.journalText, existing?.journal_document_id ?? null),
    ingested_at: now, ingest_version: INGEST_VERSION, ingest_fault: fault,
    ...(existing && existing.record_sha256 !== job.workflowRun.record_sha256 ? { folded_at: null } : {}),
  };
  let workflowRunId = existing?.workflow_run_id ?? null;
  if (existing) {
    db.prepare(`UPDATE workflow_run SET ${Object.keys(row).map((column) => `${column} = ?`).join(', ')} WHERE workflow_run_id = ?`)
      .run(...Object.values(row), workflowRunId);
  } else {
    const columns = ['launch_id', 'wf_id', ...Object.keys(row), 'created_at'];
    workflowRunId = db.prepare(`INSERT INTO workflow_run(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) RETURNING workflow_run_id`)
      .get(place.launchId, wfId, ...Object.values(row), now).workflow_run_id;
  }
  writeLaunchRepo(db, place.launchId);
  if (fault !== null) return INGEST_STATES.faultRecorded;
  // An empty label keeps the stored one, and the calls are parsed from the labels as kept, so the row keeps its call.
  const held = job.executions.map((execution) => heldExecution(db, workflowRunId, execution));
  const labels = job.executions.map((execution, i) => (execution.label === '' ? held[i]?.label ?? '' : execution.label));
  const calls = callsOfLabels(job.workflowRun.engine, job.args, labels);
  const unitIds = new Map();
  job.executions.forEach((execution, i) => {
    const callId = callIdOf(db, { ...place, now }, calls[i], unitIds);
    writeExecution(db, { agent_call_id: callId, workflow_run_id: workflowRunId, ...executionRow(execution), label: labels[i] }, held[i], now);
  });
  writeUnitOutcomes(db, { ...place, now });
  return existing ? INGEST_STATES.updated : INGEST_STATES.written;
}

/**
 * Loads each runtime run under `configDir` whose tie names `root` into the store, one transaction per run, and
 * returns { counts, runLines, lines }: `runLines` holds one line per run of `root` that has a fault, or whose project no
 * rule resolves and whose run the store lacks, each starting with its runtime id, and `lines` holds those and then
 * the count of each state of INGEST_STATES. A record that cannot be read or parsed names no root, so its run is
 * counted as `no root named`. A run it skips as `no record`, `no root named` or `other root` is read no further than
 * its record. Every host file of another run is read before its transaction, and the reads of the store that decide
 * its state are inside it. `configDir` is null for the default host config folder. A folder that `configDir` or
 * $CLAUDE_CONFIG_DIR names must exist, and a missing ~/.claude holds no run. `mapFile` is null for the default map
 * <root>/import-map.json.
 */
export function ingestStore(root, { configDir = null, mapFile = null, schema = STORE_SCHEMA, now = Date.now() } = {}) {
  const rootPath = slashed(path.resolve(root));
  const canonicalRoot = canonicalOrResolved(rootPath);
  const counts = Object.fromEntries(Object.values(INGEST_STATES).map((state) => [state, 0]));
  const lines = [];
  const db = openCheckedStore(root, schema);

  try {
    const { projects, map } = rootProjects(root, mapFile);
    for (const entry of findRuntimeRuns(hostConfigDir(configDir))) {
      const head = readRuntimeRecord(entry);
      const skipped = skippedState(head, rootPath, canonicalRoot);
      if (skipped !== null) {
        counts[skipped] += 1;
        continue;
      }
      const run = readRuntimeRun(entry, head);
      const fault = run.faults.length > 0 ? faultLine(run.faults) : null;
      const recordFault = head.faults.length > 0;
      const runKey = lastSegment(run.tie.stateDir);
      const projectKey = recordFault ? null : runProject(runKey, run.record.args, projects, map);
      const work = { wfId: run.id, fault, job: recordFault ? null : runJob(run, runKey, projectKey, projects) };
      let state = null;
      try {
        state = withWrite(db, (conn) => writeRun(conn, workflowRunOf(conn, run.id), work, now), { schemaVersion: schema.version });
      } catch (err) {
        if (err.code === STORE_ERRORS.busy) throw err;
        const code = err instanceof StoreError ? err.code : STORE_ERRORS.badInput;
        throw new StoreError(code, `The runtime run ${run.id} (${entry.recordPath}) was not ingested, and the runs before it were. Cause: ${err.message}`, { cause: err });
      }
      counts[state] += 1;
      if (state === INGEST_STATES.noProject) lines.push(`${run.id} ${state}: run ${runKey}`);
      else if (fault !== null) lines.push(`${run.id} ${state}: ${fault}`);
    }
  } finally {
    db.close();
  }
  return { counts, runLines: lines, lines: [...lines, ...Object.entries(counts).map(([state, count]) => `${state}: ${count}`)] };
}

// ---- adopt

/**
 * Each plan row whose working_path is absolute, with its project key and the canonical form of that path as
 * `canonical`. It refuses two rows whose paths have one canonical form, since the unique index on working_path would
 * refuse the second rewrite with a bare constraint error. A relative path is left out, since the working folder would
 * decide what it names.
 */
function canonicalPlanRows(db) {
  const plans = [];
  const rows = db.prepare(`SELECT p.plan_id, p.working_path, p.source, j.key AS project_key FROM plan p JOIN project j USING (project_id)
    WHERE p.working_path IS NOT NULL ORDER BY p.plan_id`).all();

  for (const plan of rows.filter((row) => path.isAbsolute(row.working_path))) {
    let canonical = null;
    try {
      canonical = canonicalPath(plan.working_path);
    } catch (err) {
      throw new StoreError(STORE_ERRORS.badInput, `The real path of plan ${plan.plan_id} at ${plan.working_path} cannot be read, so adopt changed no plan row and wrote no marker: ${err.message}`, { cause: err });
    }
    const twin = plans.find((held) => samePath(held.canonical, canonical));
    if (twin !== undefined) {
      throw new StoreError(STORE_ERRORS.badInput, `The plan ${twin.plan_id} at ${twin.working_path} and the plan ${plan.plan_id} at ${plan.working_path} name one file, ${canonical}, so adopt changed no plan row and wrote no marker. Keep one plan file at that path and import the root into a new store`);
    }
    plans.push({ ...plan, canonical });
  }
  return plans;
}

/** Each plan file under `<root>/plans/` that the store holds no row for and that a first load would read, in canonical form. */
function unloadedPlanFiles(db, root) {
  const rootPath = canonicalPathOf(root);
  // planFiles walks through a plans/ link, and the line names the canonical path that a load writes.
  return planFiles(rootPath).files.map((rel) => canonicalPathOf(`${rootPath}/${rel}`))
    .filter((file) => heldPlanOf(db, file) === null && placeOf(db, root, file).place === PLACES.unloaded);
}

/**
 * The transaction of adopt: each plan row's working_path put in canonical form, the first load of each file plan under
 * `<root>/plans/` with its row's project, and the store_meta key plans_on_store. Returns the lines adopt prints for it.
 */
function adoptIn(db, root, now) {
  const plans = canonicalPlanRows(db);
  const lines = [];
  let unloaded = [];
  const countOf = (source) => db.prepare('SELECT count(*) AS n FROM plan WHERE source = ?').get(source).n;

  for (const plan of plans.filter((held) => held.canonical !== held.working_path)) {
    db.prepare('UPDATE plan SET working_path = ? WHERE plan_id = ?').run(plan.canonical, plan.plan_id);
  }
  for (const plan of plans.filter((held) => held.source === FILE_PLAN_SOURCE)) {
    try {
      firstLoadIn(db, root, plan.canonical, plan.project_key, { now, adopting: true });
    } catch (err) {
      if (!(err instanceof StorePlanError)) throw err;
      if (!FILE_PLACE_CODES.has(err.code)) {
        throw new StorePlanError(err.code, `The first load of the plan ${plan.plan_id} at ${plan.canonical} failed, so adopt changed no plan row and wrote no marker: ${err.message}`, { cause: err });
      }
      // A row outside <root>/plans/, such as a backlog file's, stays a file plan with no line.
      if (err.code !== STORE_PLAN_ERRORS.outside) lines.push(`${plan.canonical} stays a file plan, since ${err.message}`);
    }
  }
  unloaded = unloadedPlanFiles(db, root);
  for (const file of unloaded) {
    lines.push(`${file} has no plan row. Load it with node tools/plan-edit.mjs load "${file}" --repo <repo>, where <repo> is a repo of its project`);
  }
  db.prepare('INSERT OR IGNORE INTO store_meta(key, value) VALUES (?, ?)').run(PLANS_ON_STORE_KEY, '1');
  lines.push(`store plans: ${countOf(STORE_SOURCE)}`, `file plans: ${countOf(FILE_PLAN_SOURCE)}`, `files with no row: ${unloaded.length}`);
  return lines;
}

/**
 * The verb `adopt`: switches a root whose store the import filled to store mode. It refuses a root that holds the
 * marker, a missing store and a store whose check finds a problem other than KEY_WITHOUT_MARKER_LINE, then writes a
 * backup, runs ingest, runs adoptIn in one transaction and writes the marker last, so a stop before the marker leaves
 * the root in file mode with the key, which a second adopt takes. Returns the backup's line, the lines of ingest that
 * start with a runtime id, and the lines of adoptIn. A failure after the backup throws with the lines of the work that
 * committed before it in its `lines`, which main prints, the backup's path in its `backup`, and in its `committed`
 * whether the transaction of adoptIn committed, which move reads to keep or remove the store and the backup.
 */
export function adoptStore(root, { configDir = null, mapFile = null, schema = STORE_SCHEMA, now = Date.now() } = {}) {
  let problems = [];
  let lines = [];
  let backup = null;
  let adopted = [];
  let committed = false;
  let db = null;

  if (readMarker(root) !== null) {
    throw new StoreError(STORE_ERRORS.badInput, `The state root ${root} holds the marker ${MODE_FILE}, so its plans live in the store already, and adopt changed nothing.`);
  }
  problems = checkStore(root, { schema }).filter((line) => line !== KEY_WITHOUT_MARKER_LINE);
  if (problems.length > 0) {
    throw new StoreError(STORE_ERRORS.badInput, `The state store at ${storePathOf(root)} holds problems that check reports, so adopt changed nothing. Repair each, then run adopt again: ${problems.join(' | ')}`);
  }
  backup = backupStore(root, { schema, now }).written;
  lines = [`backup ${backup}`];
  try {
    lines.push(...ingestStore(root, { configDir, mapFile, schema, now }).runLines);
    db = openCheckedStore(root, schema);
    adopted = withWrite(db, (conn) => adoptIn(conn, root, now), { schemaVersion: schema.version });
    committed = true;
    lines.push(...adopted);
  } catch (err) {
    throw Object.assign(err, { lines: [...lines, ...(err.lines ?? [])], backup, committed });
  } finally {
    db?.close();
  }
  try {
    writeMarker(root, { schemaPath: schema.path });
  } catch (err) {
    const failure = new Error(`adopt committed its transaction, so the store holds its store plans and the store_meta key ${PLANS_ON_STORE_KEY}, and the root holds no marker, which it cannot write: ${err.message}. Repair that cause, then run adopt again, which writes the marker`, { cause: err });
    throw Object.assign(failure, { lines, backup, committed });
  }
  return lines;
}

// ---- preview

/** Removes each of `files` that exists by plain removal, with no move to the trash, and returns each it could not remove with its cause. */
function removeFiles(files) {
  const left = [];

  for (const file of files) {
    try {
      unlinkSync(file);
    } catch (err) {
      if (err.code !== 'ENOENT') left.push(`${file} (${err.message})`);
    }
  }
  return left;
}

/** Whether the store at `storePath` holds the store_meta key plans_on_store, or null when it cannot be read as a store. */
function storeKeyOf(storePath) {
  let db = null;

  try {
    db = openStore(storePath, { readOnly: true });
    return db.prepare('SELECT 1 FROM store_meta WHERE key = ?').get(PLANS_ON_STORE_KEY) !== undefined;
  } catch (err) {
    const failure = asBusyError(err);
    if (failure.code === STORE_ERRORS.busy) throw failure;
    return null;
  } finally {
    if (db?.isOpen) db.close();
  }
}

/**
 * Refuses a root that holds the marker, the store or a side file of it, before `verb`, preview or move, writes. A read of
 * the store's key may leave the -wal and -shm of a read-only connection, which the refusal names.
 */
function refusePreviewRoot(root, verb) {
  const rootPath = path.resolve(root);
  const storePath = storePathOf(root);
  const marked = readMarker(root) !== null;
  const hasStore = existsSync(storePath);
  let held = [];

  if (marked && hasStore) {
    throw new StoreError(STORE_ERRORS.badInput, `The state root ${rootPath} holds the marker ${MODE_FILE} and the store ${storePath}, so it is in store mode, and ${verb} changed nothing.`);
  }
  if (marked) {
    throw new StoreError(STORE_ERRORS.badInput, `The state root ${rootPath} holds the marker ${MODE_FILE} and no store ${storePath}, so ${verb} changed nothing. The backups of its store lie in ${path.join(rootPath, BACKUP_FOLDER)}${path.sep}.`);
  }
  if (!hasStore && sideFiles(storePath).every((file) => !existsSync(file))) return;
  if (hasStore && storeKeyOf(storePath) === true) {
    throw new StoreError(STORE_ERRORS.badInput, `The state store ${storePath} holds the store_meta key ${PLANS_ON_STORE_KEY} and the root holds no marker ${MODE_FILE}, so an adopt stopped before its marker, and ${verb} changed nothing. Run store-admin.mjs adopt, which writes the marker.`);
  }
  held = [storePath, ...sideFiles(storePath)].filter((file) => existsSync(file));
  throw new StoreError(STORE_ERRORS.badInput, `The state root ${rootPath} holds ${held.join(' and ')}, and ${verb} makes a store of its own there, so it changed nothing. Move ${held.length === 1 ? 'that file' : 'those files'} to the trash, then run ${verb} again.`);
}

/** The summary's row count lines of the store open on `db`. */
const rowCountLines = (db) => PREVIEW_TABLES.map((table) => `rows: ${table}: ${db.prepare(`SELECT count(*) AS n FROM ${quoteName(table)}`).get().n}`);

/** Writes a VACUUM INTO copy of the store at `storePath` to `target`, and returns the summary's row count lines. */
function copyStore(storePath, target) {
  const db = openStore(storePath, { readOnly: true });

  try {
    const counts = rowCountLines(db);
    db.prepare('VACUUM INTO ?').run(target);
    return counts;
  } finally {
    db.close();
  }
}

/** The count of the gaps that stay among the listed lines of an import report, the state folders and the notes folders no run names, as [{ label, n }]. */
function stayingGapCounts(listed) {
  const leftOut = listed.filter((line) => line.section === SECTIONS.leftOut);
  return [
    { reason: LEFT_OUT.noRunFolder, label: 'state folders with no run and no project' },
    { reason: LEFT_OUT.noRunNotes, label: 'notes folders with no run and no project' },
  ].map(({ reason, label }) => ({ label, n: leftOut.filter((line) => line.reason.startsWith(reason)).length }));
}

/**
 * The gap lines of the summary from the left-out lines of an import report whose paths lie below `rootPath`: the state
 * and notes folders no run names, which stay outside the store, and the plan, backlog and audit issue files of no
 * project or of two projects, which load after the switch, each kind with one line on what follows.
 */
export function gapLines(rootPath, listed) {
  const stays = stayingGapCounts(listed);
  const closes = [
    { folder: PLANS_FOLDER, label: 'plan files under plans/', n: 0, note: 'A plan file under plans/ loads at the first plan-edit.mjs args or refine that names it with --repo, and one that holds no fix block also loads with plan-edit.mjs load <file> --repo <repo>.' },
    { folder: BACKLOG_FOLDER, label: 'backlog files', n: 0, note: 'A backlog file loads at the first fold after projects.json holds a key whose backlog folder name is its folder.' },
    { folder: RUNS_FOLDER, label: 'audit issue files', n: 0, note: 'An audit issue file loads at the first fold after the store holds a run whose key is its run folder name.' },
  ];
  const lines = [];

  for (const { path: file, reason } of listed.filter((line) => line.section === SECTIONS.leftOut)) {
    const closesLater = reason === LEFT_OUT.noProject || reason.startsWith(LEFT_OUT.manyProjects);
    // path.resolve keeps the trailing separator of a drive root, so a slice of the root text's length cannot find the folder.
    const topFolder = folded(path.relative(rootPath, file).split(path.sep)[0]);
    const close = closesLater ? closes.find((kind) => folded(kind.folder) === topFolder) : undefined;
    if (close) close.n += 1;
  }
  for (const kind of stays.filter((held) => held.n > 0)) lines.push(`gap that stays: ${kind.label}: ${kind.n}`);
  if (lines.length > 0) lines.push('A state folder or notes folder that the store lacks at the switch to store mode stays outside the store for good, with its documents and ledger rows.');
  for (const kind of closes.filter((held) => held.n > 0)) lines.push(`gap that closes later: ${kind.label}: ${kind.n}`, kind.note);
  return lines;
}

/** The spelling in projects.json of the project key `rest`, which keyForm gives and savedKey compares, or a refusal that names it. */
function restKeyOf(rootPath, rest) {
  const projectsPath = path.join(rootPath, PROJECTS_FILE);
  const saved = savedKey(readProjects(projectsPath), keyForm(rest), FOLDS_CASE);

  if (saved === null) throw new StoreError(STORE_ERRORS.badInput, `The --rest key ${rest} is no key of ${projectsPath}, so preview changed nothing. Name a key that file holds.`);
  return saved;
}

/**
 * What the rules of the proposed map read from the store at `storePath`: `writers`, the keys of the projects whose
 * backlog plans name each writer run in a block title of their newest revision, by the folded run id, and `runs`, the
 * key and project key of each run in key order, as heldRunOf of store-import.mjs reads them.
 */
function proposalTies(storePath) {
  const db = openStore(storePath, { readOnly: true });
  const writers = new Map();
  let titles = [];
  let runs = [];

  try {
    titles = db.prepare(`SELECT p.key AS project, br.title FROM plan pl JOIN project p ON p.project_id = pl.project_id
      JOIN plan_revision pr ON pr.plan_id = pl.plan_id JOIN block_revision br ON br.plan_revision_id = pr.plan_revision_id
      WHERE pl.kind = ? AND pr.rev = (SELECT max(rev) FROM plan_revision WHERE plan_id = pl.plan_id)`).all(PLAN_KINDS.backlog);
    runs = db.prepare('SELECT r.key, p.key AS project FROM run r JOIN project p ON p.project_id = r.project_id ORDER BY r.key').all();
  } finally {
    db.close();
  }
  for (const { project, title } of titles) {
    const runId = WRITER_TITLE.exec(title)?.[2];
    if (runId !== undefined) writers.set(folded(runId), new Set([...(writers.get(folded(runId)) ?? []), project]));
  }
  return { writers, runs };
}

/**
 * The texts of the proposed map for the left-out lines of an import report whose paths lie below `rootPath`, as
 * { runs, plans, counts }, each section a list of [text, project key] in text order. A state or notes folder no run
 * names takes a runs text of its name for the one project whose writers hold its runId (the writer rule). A plan file
 * under plans/ of no project takes a plans text of its plan name for the project of the run whose key is its plan
 * folder, else of the runId equal to that folder (the plan folder rule). With `restKey`, each that both rules leave
 * takes that key. A text that would end in the prefix mark takes none, since mapMatch would read it as a prefix.
 */
export function proposalTexts(rootPath, listed, { writers, runs }, restKey = null) {
  const texts = { runs: [], plans: [] };
  const counts = { writer: 0, planFolder: 0, rest: 0, twoProjects: 0, none: 0 };
  const holders = (runId) => (runId === null ? new Set() : writers.get(folded(runId)) ?? new Set());
  const writerProject = (runId) => {
    const keys = holders(runId);
    return keys.size === 1 ? [...keys][0] : null;
  };
  // The key of a develop run may itself end in -refine, so a state folder name that a writer holds is its own runId.
  const runIdOfState = (name) => (holders(name).size > 0 ? name : runIdOfKey(REFINE_ENGINE, name));
  const candidates = [];

  for (const { path: file, reason } of listed.filter((line) => line.section === SECTIONS.leftOut)) {
    const parts = path.relative(rootPath, file).split(path.sep);
    const isState = reason.startsWith(LEFT_OUT.noRunFolder);
    if (isState || reason.startsWith(LEFT_OUT.noRunNotes)) {
      const served = isState ? parts.at(-1) : servedFolderOf(parts.at(-1));
      const runId = served === null ? null : runIdOfState(served);
      if (holders(runId).size > 1) counts.twoProjects += 1;
      candidates.push({ section: 'runs', text: parts.at(-1), key: writerProject(runId), rule: 'writer' });
    } else if (reason === LEFT_OUT.noProject && folded(parts[0]) === folded(PLANS_FOLDER)) {
      const folder = parts.length > 2 ? parts[1] : null;
      const run = folder === null ? undefined : runs.find((held) => folded(held.key) === folded(folder));
      const text = parts.join('/').slice(0, -PLAN_EXTENSION.length);
      candidates.push({ section: 'plans', text, key: run?.project ?? writerProject(folder), rule: 'planFolder' });
    }
  }
  for (const { section, text, key, rule } of candidates) {
    const given = key ?? restKey;
    if (given === null || text.endsWith(MAP_PREFIX_MARK)) {
      counts.none += 1;
      continue;
    }
    texts[section].push([text, given]);
    counts[key === null ? 'rest' : rule] += 1;
  }
  for (const entries of Object.values(texts)) entries.sort(([a], [b]) => compareText(a, b));
  return { ...texts, counts };
}

/**
 * The texts of each section of `mapText`, a map that readImportMap accepted, in file order, each once. JSON.parse puts
 * a text of digits first, so the order comes from a scan of its string and brace tokens.
 */
function mapTextOrder(mapText) {
  const order = {};
  let depth = 0;
  let section = null;
  let isKey = true;

  for (const [token] of mapText.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (token === '{' || token === '}') {
      depth += token === '{' ? 1 : -1;
    } else if (depth === 1) {
      // JSON.parse keeps a repeated section in its first place with the texts of its last.
      section = JSON.parse(token);
      order[section] = new Set();
      isKey = true;
    } else if (depth === 2) {
      if (isKey) order[section].add(JSON.parse(token));
      isKey = !isKey;
    }
  }
  return order;
}

/**
 * The JSON text of the proposed map: each section the map at `mapPath` holds, with its own texts, both in file order,
 * and the added texts after them, then each section it lacks that gains a text. It is written by hand, since an object
 * would put a text of digits first.
 */
function proposedMapText(mapPath, added) {
  const own = readImportMap(mapPath);
  const order = existsSync(mapPath) ? mapTextOrder(readFileSync(mapPath, 'utf8')) : {};
  const held = Object.keys(order);
  const sections = [...held, ...MAP_SECTIONS.filter((name) => !held.includes(name) && (added[name] ?? []).length > 0)];
  const ownEntries = (name) => {
    const values = new Map(own[name]);
    return [...(order[name] ?? [])].map((text) => [text, values.get(text)]);
  };
  const sectionText = (entries) => (entries.length === 0 ? '{}'
    : `{\n${entries.map(([text, key]) => `    ${JSON.stringify(text)}: ${JSON.stringify(key)}`).join(',\n')}\n  }`);

  return `{\n${sections.map((name) => `  ${JSON.stringify(name)}: ${sectionText([...ownEntries(name), ...(added[name] ?? [])])}`).join(',\n')}\n}\n`;
}

/** The proposal lines that close the summary of preview: the count of texts by each rule, of folders of two projects and of those left with no text, and the proposed map. */
function proposalLines({ counts }, proposedPath, written) {
  return [
    `proposal: runs texts by the writer rule: ${counts.writer}`,
    `proposal: plans texts by the plan folder rule: ${counts.planFolder}`,
    `proposal: texts by --rest: ${counts.rest}`,
    `proposal: folders whose runId two or more projects name: ${counts.twoProjects}`,
    `proposal: folders and files left with no text: ${counts.none}`,
    written ? `proposed map: ${proposedPath}` : 'proposed map: none, since the proposal adds no text',
  ];
}

/**
 * The error of `verb` that failed at `step` after it made its store and removed the files `removed` names, which keeps
 * the code of a StoreError cause.
 */
function stepFailure(verb, err, step, removed, left) {
  const inPhase = typeof err.phase === 'string';
  // An import phase failure tells the user to run init and import again, so its cause stands in its place.
  const cause = asBusyError(inPhase ? err.cause : err);
  const where = inPhase ? `the ${err.phase} phase of the import` : `the ${step}`;
  const message = `The ${verb} failed in ${where}, so it removed ${removed}${leftText(left)}. Cause: ${cause.message}`;

  return cause instanceof StoreError ? new StoreError(cause.code, message, { cause: err }) : new Error(message, { cause: err });
}

const leftText = (left) => (left.length > 0 ? `, apart from ${left.join(' and ')}, which the root still holds` : '');

/** The summary lines 1 to 4 of preview and move: the row counts, the left-out and unfit counts above 0 and the gap lines. */
function summaryLines(rows, report, rootPath) {
  return [
    ...rows,
    ...Object.entries(report.leftOut).filter(([, n]) => n > 0).map(([reason, n]) => `${SECTIONS.leftOut}: ${reason}: ${n}`),
    ...Object.entries(report.unfit).filter(([, n]) => n > 0).map(([reason, n]) => `${SECTIONS.unfit}: ${reason}: ${n}`),
    ...gapLines(rootPath, report.listed),
  ];
}

/**
 * Summary line 6 of a preview whose check passed, `next: <step>`, and the line on the release after it. The step is the
 * copy of a written proposed map over the map and a second preview, else the command of move with no gap that stays,
 * else move --with-gaps or preview --rest. A proposed map comes first, since its plans texts tie plan files that are no
 * gap that stays, and move reads only the map. Each command names this tool, the root and the host config folder by
 * their absolute paths, so it runs from any folder. No one quoting holds a path for cmd, PowerShell and sh alike, so a
 * path that one of them expands inside double quotes gets a line that says to quote it.
 */
function nextLines(rootPath, configDir, staying, proposedPath, proposalWritten) {
  const toolPath = fileURLToPath(import.meta.url);
  const configPath = configDir === null ? null : path.resolve(configDir);
  const configText = configPath === null ? '' : ` --config-dir "${configPath}"`;
  const command = (verb, flags = '') => `node "${toolPath}" ${verb} --root "${rootPath}"${configText}${flags}`;
  let next = '';

  if (proposalWritten) next = `copy ${proposedPath} over ${path.join(rootPath, IMPORT_MAP_FILE)}, then run ${command('preview')}`;
  else if (staying === 0) next = command('move');
  else next = `${command('move', ' --with-gaps')}, or ${command('preview', ' --rest <project key>')}`;
  const quoteLines = [toolPath, rootPath, configPath].filter((p) => p !== null && SHELL_EXPANDED_RE.test(p))
    .map((p) => `quote: the path ${p} holds $, ", %, ! or a backtick, which a shell may expand inside double quotes, so quote it for your shell before you run the command`);
  return [`next: ${next}`, RELEASE_LINE, ...quoteLines];
}

/**
 * The verb `preview`: on a root in file mode with no store, it removes an earlier preview store, makes the store, fills
 * it through `importRoot` with the map <root>/import-map.json, checks it, writes the report file and a VACUUM INTO copy
 * as the preview store, and removes the store, so the root keeps its mode. It writes the proposed map when the rules
 * of proposalTexts add a text, with `rest` the project key of their last rule, and else removes an earlier one. Returns
 * { summary, problems }, where `problems` are the lines of check, and the summary ends with the lines of nextLines
 * when check passed. A failure after the store was made removes the store,
 * its side files, the report file, the proposed map and the preview store by plain removal. `importRoot` is a test's
 * seam in the place of importStore.
 */
export function previewStore(root, { configDir = null, rest = null, schema = STORE_SCHEMA, now = Date.now(), importRoot = importStore } = {}) {
  const rootPath = path.resolve(root);
  const storePath = storePathOf(root);
  const previewPath = path.join(rootPath, PREVIEW_FILE);
  const reportPath = path.join(rootPath, REPORT_FILE);
  const mapPath = path.join(rootPath, IMPORT_MAP_FILE);
  const proposedPath = path.join(rootPath, PROPOSED_MAP_FILE);
  let step = 'import';
  let report = null;
  let problems = [];
  let rows = [];
  let left = [];
  let restKey = null;
  let proposal = null;
  let proposalWritten = false;
  let staying = 0;

  refusePreviewRoot(root, 'preview');
  // A root folder that does not exist fails at initStore below with the message of createStore, before any key check.
  if (rest !== null && isFolder(rootPath)) restKey = restKeyOf(rootPath, rest);
  left = removeFiles([previewPath, ...sideFiles(previewPath)]);
  if (left.length > 0) {
    throw new Error(`preview made no store, since it cannot remove the earlier preview file ${left.join(' and ')}. Close each program that holds it open, then run preview again.`);
  }
  initStore(root, { schema });
  try {
    report = importRoot(root, { configDir, schema, now });
    step = 'check';
    problems = checkStore(root, { schema });
    step = 'read of the store for the proposed map';
    proposal = proposalTexts(rootPath, report.listed, proposalTies(storePath), restKey);
    proposalWritten = proposal.runs.length + proposal.plans.length > 0;
    step = `write of ${reportPath}`;
    writeFileSync(reportPath, importReport(report).map((line) => `${line}\n`).join(''));
    step = `${proposalWritten ? 'write' : 'removal'} of ${proposedPath}`;
    if (proposalWritten) writeFileSync(proposedPath, proposedMapText(mapPath, proposal));
    else left = removeFiles([proposedPath]);
    if (left.length > 0) throw new Error(`the earlier proposed map could not be removed: ${left.join(' and ')}`);
    step = `copy into ${previewPath}`;
    rows = copyStore(storePath, previewPath);
    step = `removal of ${storePath}`;
    left = removeFiles([storePath, ...sideFiles(storePath)]);
    if (left.length > 0) throw new Error(`the store or a side file of it could not be removed after the copy: ${left.join(' and ')}`);
  } catch (err) {
    left = removeFiles([storePath, ...sideFiles(storePath), reportPath, proposedPath, previewPath, ...sideFiles(previewPath)]);
    throw stepFailure('preview', err, step, 'the store it made, the report file, the proposed map and the preview store', left);
  }
  staying = stayingGapCounts(report.listed).reduce((sum, kind) => sum + kind.n, 0);
  return {
    summary: [
      ...summaryLines(rows, report, rootPath),
      ...proposalLines(proposal, proposedPath, proposalWritten),
      ...(problems.length === 0 ? nextLines(rootPath, configDir, staying, proposedPath, proposalWritten) : []),
    ],
    problems,
  };
}

// ---- move

// The refusal of the run guard names this many folders, then their count.
const IN_FLIGHT_NAMED = 20;
const ADOPT_STEP = 'steps of adopt';

/** The newest modification time of `folder` and of each file and folder below it, read with no link followed, or Infinity when the time of an entry cannot be read. */
function newestTime(folder) {
  let newest = 0;

  try {
    newest = lstatSync(folder).mtimeMs;
    for (const dirent of readdirSync(folder, { withFileTypes: true })) {
      const child = path.join(folder, dirent.name);
      newest = Math.max(newest, dirent.isDirectory() ? newestTime(child) : lstatSync(child).mtimeMs);
    }
  } catch {
    // The guard errs toward a refusal, which --idle lifts.
    return Number.POSITIVE_INFINITY;
  }
  return newest;
}

/** The launch folders directly in the state folder `statePath`, no link, as { name, n }, or none when it cannot be listed, which leaves the state folder itself to judge. */
function launchFoldersOf(statePath) {
  let dirents = [];

  try {
    dirents = readdirSync(statePath, { withFileTypes: true });
  } catch {
    return [];
  }
  return dirents.filter((dirent) => dirent.isDirectory() && LAUNCH_FOLDER_RE.test(dirent.name))
    .map((dirent) => ({ name: dirent.name, n: Number(LAUNCH_FOLDER_RE.exec(dirent.name)[1]) }));
}

/** Whether the workflow run `a` is newer than `b`: a later ended_at, a null below every time, then a higher id. */
function isNewerRun(a, b) {
  const endA = a.ended_at ?? Number.NEGATIVE_INFINITY;
  const endB = b.ended_at ?? Number.NEGATIVE_INFINITY;
  return endA === endB ? a.workflow_run_id > b.workflow_run_id : endA > endB;
}

/** Whether a folder whose workflow runs are `runs` is open: it has none, or its newest one has another status than completed. */
function isOpenFolder(runs) {
  const newest = runs.reduce((best, row) => (best === null || isNewerRun(row, best) ? row : best), null);
  return newest === null || newest.status !== ENDED_STATUS;
}

/**
 * The folders a run may be writing, as paths below the root in text order: each launch folder of a state folder, and
 * each state folder with no launch folder, that is open and young. A state folder is a folder directly in
 * `<root>/runs/`, no link, that is none of `notesFolders`. The workflow runs of a folder are those of `workflowRuns`
 * whose run key equals the state folder's name once folded, and for a launch folder whose launch number is its number.
 * A launch folder whose number is no safe integer has none, since ingest ties such a run to launch 0. A folder is young
 * when its newest time is less than IN_FLIGHT_MS before `now`.
 */
function foldersInFlight(rootPath, notesFolders, workflowRuns, now) {
  const runsPath = path.join(rootPath, RUNS_FOLDER);
  const notes = new Set(notesFolders);
  const judged = [];

  if (!isFolder(runsPath)) return [];
  for (const state of readdirSync(runsPath, { withFileTypes: true })) {
    if (!state.isDirectory() || notes.has(state.name)) continue;
    const statePath = path.join(runsPath, state.name);
    const stateRuns = workflowRuns.filter((row) => folded(row.key) === folded(state.name));
    const launches = launchFoldersOf(statePath);
    if (launches.length === 0) judged.push({ rel: `${RUNS_FOLDER}/${state.name}`, folder: statePath, runs: stateRuns });
    for (const { name, n } of launches) {
      judged.push({ rel: `${RUNS_FOLDER}/${state.name}/${name}`, folder: path.join(statePath, name), runs: stateRuns.filter((row) => row.n === n) });
    }
  }
  return judged.filter(({ folder, runs }) => isOpenFolder(runs) && now - newestTime(folder) < IN_FLIGHT_MS)
    .map(({ rel }) => rel).sort(compareText);
}

/** The summary's row count lines of the store at `storePath`, and each workflow run with the key of its run and the number of its launch, which the run guard reads. */
function moveFacts(storePath) {
  const db = openStore(storePath, { readOnly: true });

  try {
    return {
      rows: rowCountLines(db),
      workflowRuns: db.prepare(`SELECT r.key, l.n, w.workflow_run_id, w.ended_at, w.status FROM workflow_run w
        JOIN launch l ON l.launch_id = w.launch_id JOIN run r ON r.run_id = l.run_id`).all(),
    };
  } finally {
    db.close();
  }
}

/** The refusal of move by its gap check, unless `withGaps`, and by its run guard, unless `idle`, or null. */
function moveRefusal(rootPath, report, workflowRuns, { withGaps, idle, now }) {
  const [states, notes] = stayingGapCounts(report.listed).map((kind) => kind.n);
  let inFlight = [];

  if (!withGaps && states + notes > 0) {
    return `The state root ${rootPath} holds ${states} state ${states === 1 ? 'folder' : 'folders'} and ${notes} notes ${notes === 1 ? 'folder' : 'folders'} that no run names, which would stay outside the store for good, so move switched nothing. Tie each to a project with the proposed map of preview or with preview --rest <project key>, or run move --with-gaps to leave them out.`;
  }
  if (!idle) inFlight = foldersInFlight(rootPath, report.notesFolders, workflowRuns, now);
  if (inFlight.length === 0) return null;
  return `The state root ${rootPath} holds folders that changed in the last ${IN_FLIGHT_HOURS} hours and that have no workflow run or whose newest workflow run has not completed, so a run may be writing them: ${inFlight.slice(0, IN_FLIGHT_NAMED).join(', ')} (${inFlight.length} in all), and move switched nothing. Wait for the run to end, or pass --idle when no run of the root is in flight and none will be resumed.`;
}

/** The text that names the files a failed move removed: the store, the backup adopt wrote when it wrote one, and the report file when this run wrote none. */
function moveRemovedText(backup, reportWritten) {
  return joinNames(['the store it made', ...(backup === null ? [] : [`the backup ${backup}`]), ...(reportWritten ? [] : ['the report file'])]);
}

const notRemovedLine = (file) => `move could not remove ${file}, so remove it by hand`;

/**
 * The verb `move`: on a root in file mode with no store, it makes the store, fills it through `importRoot` with the map
 * <root>/import-map.json, writes the report file, checks the store, refuses a gap that stays unless `withGaps` and a
 * folder of foldersInFlight unless `idle`, runs adoptStore, and after the marker removes the preview store with its side
 * files and the proposed map. Returns { summary, problems, lines }: summary lines 1 to 4 of preview, the lines of
 * check, and the lines of adopt or of the removal after a check problem, with one line per file it could not remove. A
 * check problem, a refusal and a failure before the commit of adopt remove the store this run made with its side files
 * and the backup adopt wrote, and a failure before the report file was written removes an earlier one. A failure after
 * that commit keeps both. A thrown error carries the summary in `lines`. `importRoot` is a test's seam in the place of
 * importStore.
 */
export function moveStore(root, { configDir = null, withGaps = false, idle = false, schema = STORE_SCHEMA, now = Date.now(), importRoot = importStore } = {}) {
  const rootPath = path.resolve(root);
  const storePath = storePathOf(root);
  const reportPath = path.join(rootPath, REPORT_FILE);
  const previewPath = path.join(rootPath, PREVIEW_FILE);
  let step = 'import';
  let report = null;
  let reportWritten = false;
  let facts = null;
  let summary = [];
  let problems = [];
  let refusal = null;
  let adopted = [];
  let backup = null;
  let left = [];

  refusePreviewRoot(root, 'move');
  initStore(root, { schema });
  try {
    report = importRoot(root, { configDir, schema, now });
    step = `write of ${reportPath}`;
    writeFileSync(reportPath, importReport(report).map((line) => `${line}\n`).join(''));
    reportWritten = true;
    step = 'read of the store';
    facts = moveFacts(storePath);
    summary = summaryLines(facts.rows, report, rootPath);
    step = 'check';
    problems = checkStore(root, { schema });
    if (problems.length === 0) {
      step = 'gap check and run guard';
      refusal = moveRefusal(rootPath, report, facts.workflowRuns, { withGaps, idle, now });
    }
    if (problems.length === 0 && refusal === null) {
      step = ADOPT_STEP;
      adopted = adoptStore(root, { configDir, schema, now });
    }
  } catch (err) {
    if (err.committed === true) throw Object.assign(err, { lines: [...summary, ...err.lines] });
    backup = step === ADOPT_STEP ? err.backup ?? null : null;
    left = removeFiles([storePath, ...sideFiles(storePath), ...(backup === null ? [] : [backup]), ...(reportWritten ? [] : [reportPath])]);
    throw Object.assign(stepFailure('move', err, step, moveRemovedText(backup, reportWritten), left), { lines: summary });
  }
  if (problems.length > 0 || refusal !== null) {
    left = removeFiles([storePath, ...sideFiles(storePath)]);
    if (refusal !== null) throw Object.assign(new StoreError(STORE_ERRORS.badInput, `${refusal} It removed the store it made${leftText(left)}.`), { lines: summary });
    return { summary, problems, lines: left.map(notRemovedLine) };
  }
  left = removeFiles([previewPath, ...sideFiles(previewPath), path.join(rootPath, PROPOSED_MAP_FILE)]);
  return { summary, problems, lines: [...adopted, ...left.map(notRemovedLine)] };
}

// ---- CLI

class UsageError extends Error {}

/**
 * Reads argv into { help } or { verb, root, positional, daily, dead, configDir, mapFile, clear, rest, withGaps, idle },
 * or throws a UsageError. `clear` is null, or the { wfId, planPath } of `fold --clear`, `rest` is null, or the project
 * key of `preview --rest`, and `withGaps` and `idle` are the flags of `move`.
 */
export function parseArgs(argv) {
  const [verb, ...args] = argv;
  const positional = [];
  const dead = [];
  let root = null;
  let daily = false;
  let configDir = null;
  let mapFile = null;
  let clear = null;
  let rest = null;
  let withGaps = false;
  let idle = false;

  if (argv.includes('--help')) return { help: true };
  if (!Object.hasOwn(VERB_POSITIONALS, verb ?? '')) throw new UsageError(verb ? `unknown verb ${verb}` : 'no verb given');
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--root') {
      root = args[++i] ?? null;
      if (!root || root.startsWith('--')) throw new UsageError('--root needs a folder');
    } else if (arg === '--daily' && verb === 'backup') {
      daily = true;
    } else if (arg === '--with-gaps' && verb === 'move') {
      withGaps = true;
    } else if (arg === '--idle' && verb === 'move') {
      idle = true;
    } else if (arg === '--dead' && verb === 'migrate') {
      const id = args[++i] ?? '';
      if (!/^[1-9]\d*$/.test(id)) throw new UsageError(`--dead needs a launch id, a whole number above 0, and got ${JSON.stringify(id)}`);
      dead.push(Number(id));
    } else if (arg === '--config-dir' && CONFIG_DIR_VERBS.includes(verb)) {
      configDir = args[++i] ?? null;
      if (!configDir || configDir.startsWith('--')) throw new UsageError('--config-dir needs a folder');
    } else if (arg === '--map' && RUNTIME_VERBS.includes(verb)) {
      mapFile = args[++i] ?? null;
      if (!mapFile || mapFile.startsWith('--')) throw new UsageError('--map needs a file');
    } else if (arg === '--rest' && verb === 'preview') {
      if (rest !== null) throw new UsageError('--rest takes one project key, and was given twice');
      rest = args[++i] ?? null;
      if (!rest || rest.startsWith('--')) throw new UsageError('--rest needs a project key');
    } else if (arg === '--clear' && verb === 'fold') {
      const [wfId = '', planPath = ''] = [args[++i], args[++i]];
      if (!wfId || !planPath || wfId.startsWith('--') || planPath.startsWith('--')) throw new UsageError('--clear needs a runtime id and a plan path');
      clear = { wfId, planPath };
    } else if (arg.startsWith('--')) {
      throw new UsageError(`unknown argument ${arg} for ${verb}`);
    } else {
      positional.push(arg);
    }
  }
  if (!root) throw new UsageError(`${verb} needs --root <root>`);
  if (positional.length !== VERB_POSITIONALS[verb]) {
    throw new UsageError(`${verb} takes ${VERB_POSITIONALS[verb]} argument${VERB_POSITIONALS[verb] === 1 ? '' : 's'} besides --root, and got ${positional.length}`);
  }
  // A clear runs no ingest, so a host config folder or a map has nothing to apply to.
  if (clear !== null && (configDir !== null || mapFile !== null)) throw new UsageError('fold --clear takes no --config-dir or --map');
  return { help: false, verb, root, positional, daily, dead, configDir, mapFile, clear, rest, withGaps, idle };
}

function migrateLines(root, result) {
  if (!result.backup) return [`The state store at ${storePathOf(root)} lacks no migration of this tool's list.`];
  return [
    `backup ${result.backup}`,
    ...result.applied.map((migration) => `applied ${migrationLabel(migration)}`),
    ...result.present.map((migration) => `${migrationLabel(migration)} was applied by another process first`),
  ];
}

/** Runs one verb with `schema` and returns { lines, exit }. */
function runVerb({ verb, root, positional, daily, dead, configDir, mapFile, clear, rest, withGaps, idle }, schema) {
  if (verb === 'init') return { lines: [initStore(root, { schema })], exit: EXIT.ok };
  if (verb === 'ingest') return { lines: ingestStore(root, { configDir, mapFile, schema }).lines, exit: EXIT.ok };
  if (verb === 'fold' && clear !== null) return { lines: clearHolds(root, clear.wfId, clear.planPath, { schema }), exit: EXIT.ok };
  if (verb === 'fold') return { lines: foldRoot(root, { configDir, mapFile, schema, entries: { named: [], hint: null } }), exit: EXIT.ok };
  if (verb === 'import') return { lines: importReport(importStore(root, { configDir, mapFile, schema })), exit: EXIT.ok };
  if (verb === 'preview') {
    const { summary, problems } = previewStore(root, { configDir, rest, schema });
    return { lines: [...summary, ...problems], exit: problems.length > 0 ? EXIT.problems : EXIT.ok };
  }
  if (verb === 'move') {
    const { summary, problems, lines } = moveStore(root, { configDir, withGaps, idle, schema });
    return { lines: [...summary, ...problems, ...lines], exit: problems.length > 0 ? EXIT.problems : EXIT.ok };
  }
  if (verb === 'adopt') return { lines: adoptStore(root, { configDir, mapFile, schema }), exit: EXIT.ok };
  if (verb === 'check') {
    const problems = checkStore(root, { schema });
    if (problems.length > 0) return { lines: problems, exit: EXIT.problems };
    return { lines: [`The state store at ${storePathOf(root)} passed check.`], exit: EXIT.ok };
  }
  if (verb === 'backup') {
    const result = backupStore(root, { daily, schema });
    if (!result.written) return { lines: [`No daily backup was written, since ${result.skippedFor} is not older than 24 hours.`], exit: EXIT.ok };
    return { lines: [result.written, ...result.trashed.map((file) => `trashed ${file}`)], exit: EXIT.ok };
  }
  if (verb === 'restore') {
    const { target, differences } = restoreStore(root, positional[0], { schema });
    return { lines: differences.length > 0 ? [target, restoreNote(differences)] : [target], exit: EXIT.ok };
  }
  if (verb === 'dump') {
    const manifest = dumpStore(root, positional[0], { schema });
    return { lines: [`${path.resolve(positional[0])} holds ${Object.keys(manifest.tables).length} tables.`], exit: EXIT.ok };
  }
  if (verb === 'migrate') return { lines: migrateLines(root, migrateStore(root, { dead, schema })), exit: EXIT.ok };
  return { lines: [loadStore(root, positional[0], { schema })], exit: EXIT.ok };
}

const oneLine = (text) => String(text).replace(/\r?\n/g, ' ');

/** Runs the CLI on `argv` and returns its exit code. A test passes `schema` in the place of STORE_SCHEMA. */
export function main(argv, { schema = STORE_SCHEMA } = {}) {
  let args = null;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    process.stderr.write(`store-admin: ${err.message}\n${USAGE}\n`);
    return EXIT.failed;
  }
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return EXIT.ok;
  }
  try {
    const { lines, exit } = runVerb(args, schema);
    process.stdout.write(lines.map((line) => `${oneLine(line)}\n`).join(''));
    return exit;
  } catch (err) {
    const failure = asBusyError(err);
    // A fold or an adopt that stops part way carries the lines of the work that committed before the stop, and a move its summary too.
    if (Array.isArray(err.lines)) process.stdout.write(err.lines.map((line) => `${oneLine(line)}\n`).join(''));
    process.stderr.write(`store-admin: ${oneLine(failure.message)}\n`);
    return failure.code === STORE_ERRORS.busy ? EXIT.busy : EXIT.failed;
  }
}

// Realpath BOTH sides: a symlink or junction in the script path makes argv[1] differ from import.meta.url,
// and a false `invokedDirectly` prints nothing at exit 0. Holds under `--preserve-symlinks-main` too.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

if (invokedDirectly) process.exitCode = main(process.argv.slice(2));
