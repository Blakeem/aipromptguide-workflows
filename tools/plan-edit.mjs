// tools/plan-edit.mjs — the ONE tool that REWRITES a plan file, apart from the status lines of a store plan
// that store-plan.mjs writes back: upsert one metadata line, move one issue entry between blocks, or fold
// finished develop runs into the plans and print the next launch's args, or check a plan and print the args of a
// refine launch. Under a state root in store mode it also loads a plan file into the store, writes a store plan's
// missing working file, and sets a store plan's status in the store, and `args` folds the root's runs into the
// store and prints a store plan from the store, the holds of its --backlog read a store plan from the store, and
// its --reserve approves the revision a launch reads and writes the launch into the store. `refine` there folds
// the root's runs, loads the plan, and with --reserve writes the launch into the store with the revision it reads.
// plan-entry.mjs writes only into a backlog file: it appends an entry, and closed-by inserts one fixed line into an entry.
//
// Why this is a separate file from plan-block.mjs rather than two more subcommands of it. The run-time
// permission rule allowlists every subcommand of the tool it names, by its path or by its bin/ launcher, so a
// write subcommand sharing that file would hand every agent in a run the ability to rewrite the approved plan it
// is building against. This tool is operator-invoked BETWEEN runs and is never given to an agent.
//
//   node tools/plan-edit.mjs set <plan.md|plan-name> <id> <key>=<value>
//   node tools/plan-edit.mjs move <src.md|src-name> <issue-id> <dest.md|dest-name> <block-id>
//   node tools/plan-edit.mjs args [<plan.md|plan-name> ...] [--expect <wf-run-id>] [--backlog <dir>] [--pack <repo> [--loc-cap <n>] | --fold-only] [--reserve <stateDir>] [--repo <repo>]
//   node tools/plan-edit.mjs load <plan.md|plan-name> [--amended] [--repo <repo>]
//   node tools/plan-edit.mjs write <plan.md|plan-name>
//   node tools/plan-edit.mjs refine <plan.md|plan-name> [--reserve <stateDir>] [--repo <repo>]
//
// run is synchronous and takes the store modules as its last parameter. main loads them, only for an args, set, load,
// write or refine under a state root in store mode, since store-plan.mjs imports this module back, and calls run.
//
// It parses nothing of its own. plan-block.mjs locates the metadata runs and reports their positions in the
// RAW bytes, so a BOM'd or CRLF file splices without corruption, and the edited text goes back through that
// same validator before anything reaches disk: an unknown key, an illegal enum value, a gate the block's
// mode forbids and a colliding id all throw with the file untouched.
//
// Everything outside the edited span stays byte-identical — a BOM, the line endings, and the presence or
// absence of a trailing newline. A newly appended line inherits the file's dominant line ending.
//
// Exit 0 on success; exit 1 with the reason on stderr and NOTHING written — every failure the grammar can
// see is caught before the first byte reaches disk, and each one names the id, key or value at fault: an
// approved plan is what agents build against, so a half-applied or silently coerced edit is worse than no
// edit at all. The one fault validation cannot pre-empt is an I/O error BETWEEN a cross-file move's two
// writes: the write order leaves the entry duplicated rather than deleted, and the error names the manual
// cut, since a single-file parse never sees a duplicate across two plans. `args` builds and validates every
// file's edited text before writing any, and the `synced:` file key keeps a run from applying twice. Under a
// state root in store mode a set of a key other than status runs its two loads and its file write in one
// transaction, so a failure leaves the store as it was and puts the file's text back. The write-back of each
// command commits in a transaction of its own after that, so a failed write-back prints a line at exit 0. `args`
// there first folds the root's runs into the store and writes back the working files of its store plans, and loads the
// entry files after its file writes, and a later refusal keeps each of these. A refusal of a store plan that the holds
// of --backlog read also keeps the loads of `args`.
// --reserve there writes its launch in one transaction after the file writes, and removes its launch folder when
// that transaction fails, so the file writes stay. `refine` there loads, checks and refuses in one transaction, so a
// refusal loads nothing, and a missing working file it wrote before a refusal stays, which its next load records.
//
// Ordinary Node, not an engine: no harness globals, no deps, `node --check` applies.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reserve } from './launch.mjs';
import { PLUGIN_ROOT, blockToolPath, defaultConfigDir, orphanRefusal, toolForm } from './plugin-access.mjs';
import { RUN_KEYS, TITLE_SPLIT_RE, listObject, parseBlocks, parseFileKeys, resolveRoadmap, validate } from './plan-block.mjs';
import { canonicalPath, checkMarker, oneRootOf, rootOf, storeModules } from './store-mode.mjs';

const USAGE = `usage:
  node tools/plan-edit.mjs set <plan.md|plan-name> <id> <key>=<value>
      upsert ONE metadata line. A plan id targets the block preamble (mode, gate, status,
      test_selector, depends_on, model, effort); an issue id targets that entry's "- key:" run.
      On a store plan under a state root in store mode, status sets the store status, and any
      other key loads the file, edits it and loads it again, each load as a draft revision, which
      returns an approved plan to draft. Both then write the store statuses into the file. A plan
      file the store does not hold yet is refused until it is loaded.
  node tools/plan-edit.mjs load <plan.md|plan-name> [--amended] [--repo <repo>]
      load a plan file under a state root in store mode into the store. A store plan's edits
      become a draft revision, which returns an approved plan to draft, or with --amended an
      amended one, which makes the plan approved. It prints the plan state when the load changed
      it. A plan file under <root>/plans/ that the store does not hold yet becomes a store plan
      of the project of --repo, which projects.json or the import map names. It then writes the
      store statuses into the file.
  node tools/plan-edit.mjs write <plan.md|plan-name>
      write the missing working file of a store plan from the store's newest revision.
  node tools/plan-edit.mjs move <src.md|src-name> <issue-id> <dest.md|dest-name> <block-id>
      cut one "### [<id>]" entry and append it, verbatim, to the end of a fix-mode block.
  node tools/plan-edit.mjs args [<plan.md|plan-name> ...] [--expect <wf-run-id>] [--backlog <dir>]
                            [--pack <repo> [--loc-cap <lines>] | --fold-only] [--reserve <stateDir>]
                            [--repo <repo>]
      fold every finished develop run's status edits into the plan files, then print develop's
      args { goal, ordered, suite, sweep, plans, blockTool, toolForm }, where blockTool is the
      plan-block.mjs beside this tool, and toolForm is command when the path of this process runs
      the plugin's bin/ launchers as bare commands, else path. --expect fails unless that run's
      record exists.
      --backlog adds each backlog file in <dir> whose status is todo or done and that holds an open
      ACTIONABLE entry with no "- pulled:" or "**Parked with:**" line and no needs-attention
      ACTIONABLE entry or open ACTIONABLE entry that still holds a plan-entry.mjs placeholder,
      and sets a done one to todo. It leaves out a file while the block that wrote
      it, which the run records name, is not done, skip or backlogged in its plan file. It also
      leaves out a file whose ready entry names, in its "- file:" line, a file that the text of a
      blocked or parked block names, in a given plan or in a plan a develop run on <dir> built. It cuts the
      "**Parked with:** block <id>" line of an open ACTIONABLE entry once that block, in the run
      the file's header names, is done or skip in its plan file. It writes the folded statuses and
      cuts of every todo or done backlog file with an ACTIONABLE entry. It needs a plan set with
      ordered: false, and it lets the plan list be empty.
      --pack groups todo fix blocks into passes of at most --loc-cap lines (default 5000) of the
      files their open ACTIONABLE issues name, so one set of agents builds several small blocks.
      A pass runs on the strongest model and the highest effort among its members.
      --fold-only writes the same folds and cuts, sets no done file to todo, and prints nothing.
      --reserve reserves the next launch-<n> folder in the absolute <stateDir> once the args are
      built and written, and adds it to the printed object as launchDir. It reserves nothing when
      the command fails or finds nothing to build, and it refuses --fold-only.
      All-or-nothing: one bad edit in any file writes no file at all.
      Under a state root in store mode it first ingests and folds the root's runs into the store
      as store-admin.mjs fold does. That fold step also loads the ledger files of each develop and
      refine run with a launch the import did not write, with its lines on stderr. That fold step,
      in args and in refine, then loads the round files of each such launch and the notes folders
      their runs name, with their lines on stderr. After its file
      writes, and before --fold-only returns and --reserve reserves, args loads every entry file
      of the root, each backlog file, audit issue file and plan file under <root>/plans/ with a
      fix block, into the store, with its lines on stderr, and refine loads them in its fold step.
      A later refusal of args keeps that fold, its write-back and the load of the entry files, so
      All-or-nothing holds for the steps after them.
      --expect then needs that run folded in the store. It loads each store plan's file as a
      draft revision, and a plan file the store does not hold yet into the project of --repo,
      else of --pack, and prints a store plan's rows from its newest revision, each with its rev.
      --fold-only loads no plan. The holds of --backlog read the statuses and block text of a
      store plan from its newest revision, and a store plan they read that a fold holds is
      refused after the loads, which the refusal keeps.
      --reserve there refuses a block id that two rows of the args hold, and a launch of no
      project or of two: the project is that of --repo, else of the named store plans, else of
      --pack, and the store's run of the stateDir's name must belong to it. After the file
      writes it runs the daily store backup, reserves launch-<n> one past the highest launch of
      the run's rows and folders, and in one transaction approves the newest draft or refined
      revision of each named store plan as an approved one and writes the run, the launch,
      a unit per todo row and the revision each plan is read at. The transaction fails when a
      store plan has a newer revision than its rows were read at, and a failed transaction
      removes the folder. Each store plan row then carries the rev the launch reads. A reserved
      launch that never runs blocks a rebuild migration until store-admin.mjs migrate --dead
      names it.
      --repo has no effect under no such root.
  node tools/plan-edit.mjs refine <plan.md|plan-name> [--reserve <stateDir>] [--repo <repo>]
      check the plan as plan-block.mjs --list checks it, and print refine's args { planPath,
      blockTool, toolForm }. --reserve then also reserves the next launch-<n> folder in the
      absolute <stateDir> with a copy of the plan in its kept/ folder, and adds it as launchDir.
      Under a state root in store mode it first folds the root's runs into the store as args
      does, refuses a store plan a fold holds, and loads a store plan's file as a draft revision,
      or a plan file the store does not hold yet into the project of --repo. It writes a store
      plan's missing working file, checks the render of its newest revision, and prints rev, the
      number of that revision. --reserve there refuses a run of the stateDir's name in another
      project than the launch's, which is that of --repo, else the store plan's. After the daily
      store backup and the folder, it writes in one transaction the run, the launch, its one unit
      main and, for a store plan, the revision the launch reads, and approves nothing. A plan that
      no load reads, such as one outside <root>/plans/, keeps its copy in kept/ and needs --repo.
      A failed transaction removes the folder. It then writes the store statuses into the file.

a bare plan-name resolves to <CLAUDE_CONFIG_DIR | ~/.claude>/plans/<name>.md`;

// =============================================================================
// Bytes — everything here works on the raw text, never on a re-serialized parse
// =============================================================================

const splice = (text, from, to, insert) => text.slice(0, from) + insert + text.slice(to);

/** The file's dominant line ending, which a newly appended line inherits. A file with none takes LF. */
export function dominantEol(text) {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length;
  return crlf > lf - crlf ? '\r\n' : '\n';
}

/**
 * Two `<file>` arguments can spell ONE file (a link, a junction, a different case on Windows). Writing it
 * twice would clobber the cut with the pre-cut bytes, so identity is resolved rather than compared as text.
 */
function sameFile(a, b) {
  if (a === b) return true;
  try {
    return realpathSync.native(a) === realpathSync.native(b);
  } catch { return false; }   // one of them does not exist yet — the read below is what reports that
}

/** The text of a plan file's bytes, refused when they are no UTF-8, since a write of the decoded text would put U+FFFD in place of each byte that is not. */
export function utf8Text(bytes, path) {
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error(`the plan file ${path} is no UTF-8 text, so it is left as it was. Save it as UTF-8, then run this again`);
  return text;
}

function readPlanFile(path) {
  let bytes = null;
  try {
    bytes = readFileSync(path);
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`no such plan file: ${path}`);
    throw new Error(`cannot read ${path}: ${err.message}`);
  }
  return utf8Text(bytes, path);
}

/** A plan file read and fully validated — a file with a structural fault is never edited, only reported. */
function loadPlan(arg) {
  const path = resolveRoadmap(arg);
  const text = readPlanFile(path);
  return { path, text, blocks: validate(parseBlocks(text), path) };
}

// =============================================================================
// Addressing — block ids and issue ids are ONE namespace, which validate() enforces
// =============================================================================

const everyId = (blocks) => blocks.flatMap((b) => [b.id, ...b.issues.map((e) => e.id)]);

/** The block, or the block and the issue entry, an id addresses. */
function findTarget(plan, id) {
  const owner = plan.blocks.find((b) => b.id === id);
  if (owner) return { block: owner, entry: null };

  for (const block of plan.blocks) {
    const entry = block.issues.find((e) => e.id === id);
    if (entry) return { block, entry };
  }
  throw new Error(`no id "${id}" in ${plan.path} — it has: ${everyId(plan.blocks).join(', ')}`);
}

/**
 * Why an edit that expects no open entry leaves block `id` as it is, or '' when that block is todo and holds no open
 * entry. develop names the block after its backlog file, so a hand-written file with another block id skips the edit.
 */
function openBlockReason(plan, id) {
  const block = plan.blocks.find((b) => b.id === id);
  if (!block) {
    if (plan.blocks.some((b) => b.issues.some((e) => e.id === id))) throw new Error(`"${id}" in ${plan.path} is an issue entry, not a block`);
    return `the file holds no block "${id}"`;
  }
  const status = blockStatus(block);
  if (status !== 'todo') return `block ${id} is ${status}, not todo`;
  const open = block.issues.filter((e) => (keyOf(e, 'status') ?? 'open') === 'open').map((e) => e.id);
  return open.length ? `block ${id} still holds the open entr${open.length === 1 ? 'y' : 'ies'} ${open.join(', ')}` : '';
}

/** The issue entry an id addresses. A BLOCK id lands here too, and is refused: only an entry can move. */
function findIssue(plan, id) {
  for (const block of plan.blocks) {
    const entry = block.issues.find((e) => e.id === id);
    if (entry) return entry;
  }
  const entries = plan.blocks.flatMap((b) => b.issues.map((e) => e.id));
  throw new Error(`no issue "${id}" in ${plan.path} — its entries are: ${entries.join(', ') || '(none)'}`);
}

// =============================================================================
// set — one metadata line, replaced in place or appended to its own run
// =============================================================================

/** The only text this tool takes apart itself. Split at the FIRST "=", so a value may contain one. */
function splitAssignment(arg) {
  const at = arg.indexOf('=');
  if (at < 1) throw new Error(`"${arg}" is not <key>=<value> — the key is everything before the first "="`);

  const key = arg.slice(0, at);
  const value = arg.slice(at + 1);
  checkOneLine(key, value);
  return { key, value };
}

/**
 * A metadata run ends at the first line that misses its shape, so a second line would land in the body as
 * prose and the key would silently keep only its first line.
 */
function checkOneLine(key, value) {
  if (/[\r\n]/.test(value)) {
    throw new Error(`the value of "${key}" contains a line break — a metadata value is one line`);
  }
}

/**
 * The file's bytes with ONE metadata line upserted. A key already in the run has its VALUE span overwritten,
 * so the line's own spacing survives; an absent one is appended after the run's last line, or directly under
 * the header when the run is empty.
 */
export function withKeySet(plan, id, key, value) {
  const { block, entry, keys } = findKeyRun(plan, id, key);

  const present = keys.find((k) => k.key === key);
  if (present) return splice(plan.text, present.valueStart, present.valueEnd, value);

  const eol = dominantEol(plan.text);
  const line = entry ? `- ${key}: ${value}` : `${key}: ${value}`;
  if (keys.length) {
    const last = keys[keys.length - 1];
    return splice(plan.text, last.end, last.end, `${eol}${line}`);   // last.end excludes the terminator
  }
  // Both run starts CLAMP to end of file, so on a file whose last line is the heading itself the insertion
  // point is mid-line: appending there welds the metadata onto the heading, which still parses as the same
  // entry, so nothing throws and the key is simply never set. Only the entry twin is reachable — a block
  // whose header is the last line has an empty body, which validate() already refuses.
  const at = entry ? entry.runFrom : block.preambleStart;
  const welds = at === plan.text.length && at > 0 && !plan.text.endsWith('\n');
  return splice(plan.text, at, at, welds ? `${eol}${line}` : `${line}${eol}`);
}

/**
 * The file's bytes with ONE metadata line removed, with its own line terminator, or with the one before it
 * when it ends the file. An absent key leaves the bytes as they are, so a repeated removal is a no-op.
 */
export function withKeyRemoved(plan, id, key) {
  const { keys } = findKeyRun(plan, id, key);
  const present = keys.find((k) => k.key === key);
  if (!present) return plan.text;

  const own = plan.text.startsWith('\r\n', present.end) ? 2 : plan.text.startsWith('\n', present.end) ? 1 : 0;
  if (own) return splice(plan.text, present.start, present.end + own, '');
  const before = plan.text.slice(0, present.start).endsWith('\r\n') ? 2 : Math.min(present.start, 1);
  return splice(plan.text, present.start - before, present.end, '');
}

/** The block or entry an id addresses, with the metadata run a known `key` belongs to. */
function findKeyRun(plan, id, key) {
  const { block, entry } = findTarget(plan, id);
  const { keys: schema, what, renamed } = entry ? RUN_KEYS.issue : RUN_KEYS.preamble;
  const keys = entry ? entry.keys : block.preamble.keys;

  // Checked HERE rather than by the caller's round-trip parse, which structurally cannot see it: a key
  // outside `[a-z_]+` — `test-selector` for `test_selector`, a capitalized `Status`, a leading space —
  // builds a line that ENDS the run instead of joining it, so the reparse finds nothing to reject and the
  // file gains a junk line while the setting the operator asked for is silently dropped, at exit 0. A
  // removal of such a key would match no line and exit 0 as a silent no-op.
  // OWN property, never `in`: `in` walks Object.prototype, so `valueOf` and eleven other inherited names
  // passed this guard and were spliced in as exactly that junk line.
  if (renamed && Object.hasOwn(renamed, key)) {
    throw new Error(`the ${what} "${key}" was renamed to "${renamed[key]}", so use ${renamed[key]} in its place`);
  }
  if (!Object.hasOwn(schema, key)) {
    throw new Error(`unknown ${what} "${key}" — the ${what}s are: ${Object.keys(schema).join(', ')}`);
  }
  return { block, entry, keys };
}

/** The plan path, id, key and value of a `set` command's arguments. */
function parseSet(argv) {
  if (argv.length !== 3) throw new Error(USAGE);
  const [rawPath, id, assignment] = argv;
  return { path: resolveRoadmap(rawPath), id, ...splitAssignment(assignment) };
}

/** The plan file at `path` and its text with ONE metadata line upserted, as { plan, next }. */
function keySetText({ path, id, key, value }) {
  const plan = loadPlan(path);
  const next = withKeySet(plan, id, key, value);
  // The grammar decides what is legal, not a second copy of it here: the edited text goes back through the
  // parser that reported the positions, so an unknown key, an illegal enum and a gate the block's mode
  // forbids each throw before the write rather than being discovered by the next run.
  validate(parseBlocks(next), plan.path);
  return { plan, next };
}

const setLine = ({ key, id }, path) => `set ${key} on ${id} in ${path}\n`;

/** `set` on a plan read and written as a file. */
function runSet(request) {
  const { plan, next } = keySetText(request);

  writeFileSync(plan.path, next);
  return setLine(request, plan.path);
}

// =============================================================================
// move — one issue entry, cut from its source and appended to a fix-mode block
// =============================================================================

/** The destination block, which must exist and must be the one mode an entry is legal under. */
function findDestBlock(dest, blockId) {
  const block = dest.blocks.find((b) => b.id === blockId);
  if (!block) {
    throw new Error(`no plan "${blockId}" in ${dest.path} — it has: ${dest.blocks.map((b) => b.id).join(', ')}`);
  }
  if (block.mode !== 'fix') {
    throw new Error(`plan "${blockId}" in ${dest.path} is mode ${block.mode} — a "### [<id>]" entry is legal only under a fix-mode plan`);
  }
  return block;
}

/** The destination's id space must be free, or the two units would share one review file and one ledger. */
function checkIdFree(dest, issueId, oneFile) {
  // Regrouping inside one file is not a collision: the entry already holds its own id there.
  const taken = everyId(dest.blocks).filter((x) => !(oneFile && x === issueId));
  if (taken.includes(issueId)) {
    throw new Error(`id "${issueId}" is already claimed in ${dest.path} — plan ids and issue ids are one namespace`);
  }
}

/**
 * The entry's bytes spliced in verbatim. A line terminator is added only where the join would otherwise weld
 * two lines together — a source file with no trailing newline glues its last entry onto the destination's
 * next header, and that parses as ONE merged block at exit 0.
 */
function insertEntry(text, at, bytes, eol) {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before && !before.endsWith('\n') ? eol : '';
  const tail = after && !bytes.endsWith('\n') ? eol : '';
  return `${before}${lead}${bytes}${tail}${after}`;
}

function runMove(argv) {
  // Input
  if (argv.length !== 4) throw new Error(USAGE);
  const [srcArg, issueId, destArg, blockId] = argv;

  // Process
  const src = loadPlan(srcArg);
  const oneFile = sameFile(src.path, resolveRoadmap(destArg));
  const dest = oneFile ? src : loadPlan(destArg);
  const entry = findIssue(src, issueId);
  const block = findDestBlock(dest, blockId);
  checkIdFree(dest, issueId, oneFile);

  const bytes = src.text.slice(entry.start, entry.end);
  const cut = splice(src.text, entry.start, entry.end, '');
  // A block boundary never falls INSIDE an entry, so within one file the insertion point is either wholly
  // before the cut (unmoved) or wholly after it (back by the entry's length).
  const at = oneFile && block.end >= entry.end ? block.end - bytes.length : block.end;
  const nextDest = insertEntry(oneFile ? cut : dest.text, at, bytes, dominantEol(dest.text));
  const nextSrc = oneFile ? nextDest : cut;

  validate(parseBlocks(nextSrc), src.path);
  if (!oneFile) validate(parseBlocks(nextDest), dest.path);

  // Output — both texts are built and validated first, so a grammar fault leaves both files alone. The
  // DESTINATION is written first so an I/O fault between the two writes duplicates the entry instead of
  // deleting it. No parse catches a duplicate across two files, so the error names the manual cut.
  if (!oneFile) writeFileSync(dest.path, nextDest);
  try {
    writeFileSync(src.path, nextSrc);
  } catch (err) {
    if (oneFile) throw err;
    throw new Error(`${dest.path} already holds ${issueId}, but cutting it from ${src.path} failed (${err.message}) — delete the "### [${issueId}]" entry from ${src.path} by hand, or the issue exists in both plans`);
  }
  return `moved ${issueId} to ${blockId} in ${dest.path}\n`;
}

// =============================================================================
// Run records — what the Claude Code runtime writes when a Workflow run ends
// =============================================================================

// The line prefix develop-cycle.mjs logs each finished block's status edits under (its STATUS_LOG).
const STATUS_LOG = 'status-sync ';
const RECORD_STATUSES = ['completed', 'failed', 'killed'];
const FORMAT_CHANGED = 'the Claude Code run-record format changed: update readRunRecord in tools/plan-edit.mjs';

/** Every run record on this machine: <config>/projects/<project>/<session>/workflows/wf_*.json. */
export function findRunRecords(configDir) {
  const found = [];
  const subdirs = (path) => {
    try {
      return readdirSync(path, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(path, d.name));
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  };
  for (const session of subdirs(join(configDir, 'projects')).flatMap(subdirs)) {
    for (const dir of subdirs(session).filter((d) => d === join(session, 'workflows'))) {
      for (const name of readdirSync(dir)) if (/^wf_.*\.json$/.test(name)) found.push(join(dir, name));
    }
  }
  return found;
}

/**
 * The runtime fields the fold depends on, as the names of those that are missing or malformed. Exported so
 * the suite can check every real record on the machine and flag a Claude Code format change early.
 */
export function envelopeFaults(data) {
  return [
    typeof data?.workflowName !== 'string' && 'workflowName',
    typeof data?.runId !== 'string' && 'runId',
    !RECORD_STATUSES.includes(data?.status) && 'status',
    Number.isNaN(Date.parse(data?.timestamp)) && 'timestamp',
    !(Array.isArray(data?.logs) && data.logs.every((l) => typeof l === 'string')) && 'logs',
  ].filter(Boolean);
}

// The runtime keeps a long log line's head and tail and replaces its middle with this marker.
const CUT_MARK = /\n\n\.\.\. \[\d+ characters truncated\] \.\.\.\n\n/;
const EDIT_SHAPE = '{ planPath (absolute), id, key, value (a string, or null to remove the line), expectPulled (absent, or the pulled value the entry must carry), expectNoOpen (absent, or true) }';
// Each kind of status item a record keeps unread, as a note counts it.
const UNREAD_KINDS = {
  cut: 'status line(s) the runtime cut short',
  line: 'status line(s) that are not JSON',
  edit: 'status edit(s) that fail the type check',
};

/**
 * A develop run's record as { path, runId, developRunId, backlogDir, rows, status, time, edits, unread }, or null for
 * any other workflow. `runId` is the runtime's wf_ id, `developRunId` the runId arg develop names its backlog files with
 * (null when the record keeps neither its args nor its result), `backlogDir` its backlogDir arg (null when the record
 * keeps none), and `rows` its `plans` arg. `unread` holds each status item that cannot be applied, as { kind, text,
 * reason }: a line the runtime cut short (reason null), a line that is not JSON, or an edit that fails the type check,
 * which a develop engine of another aipg version may write. Only a plan an item names fails its fold.
 */
export function readRunRecord(path) {
  let data = null;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`cannot read run record ${path}: ${err.message}`);
  }
  return runRecordOf(data, path);
}

/** What readRunRecord gives for the parsed record `data`, with `path` naming where it was read from. */
export function runRecordOf(data, path) {
  if (typeof data?.workflowName !== 'string') throw new Error(`${path} has no workflowName — ${FORMAT_CHANGED}`);
  if (data.workflowName !== 'develop-cycle') return null;
  const faults = envelopeFaults(data);
  if (faults.length) throw new Error(`${path} has no valid ${faults.join(', ')} — ${FORMAT_CHANGED}`);

  // A completed run returns every edit uncut. A failed or stopped run has no result, so its edits come from
  // the per-block log lines, which the runtime may cut.
  const fromResult = Array.isArray(data.result?.statusSync);
  const logged = fromResult ? [...data.result.statusSync] : [];
  const unread = [];
  const lines = fromResult ? [] : data.logs.filter((l) => l.startsWith(STATUS_LOG));
  for (const line of lines) {
    if (CUT_MARK.test(line)) {
      unread.push({ kind: 'cut', text: line, reason: null });
      continue;
    }
    let parsed = null;
    try {
      parsed = JSON.parse(line.slice(STATUS_LOG.length));
    } catch {
      unread.push({ kind: 'line', text: line, reason: 'it is not JSON' });
      continue;
    }
    logged.push(...[].concat(parsed));
  }
  const edits = [];
  for (const e of logged) {
    const typed = e && ['planPath', 'id', 'key'].every((k) => typeof e[k] === 'string') && (typeof e.value === 'string' || e.value === null)
      && (e.expectPulled === undefined || typeof e.expectPulled === 'string')
      && (e.expectNoOpen === undefined || e.expectNoOpen === true);
    if (typed && isAbsolute(e.planPath)) edits.push(e);
    else unread.push({ kind: 'edit', text: JSON.stringify(e), reason: `it is not ${EDIT_SHAPE}` });
  }
  // Older records keep no args, so the result's echo of the runId arg stands in for it. develop takes a numeric
  // runId too and writes it into a backlog file's header as text.
  const runIdArg = [data.args?.runId, data.result?.runId].find((v) => typeof v === 'string' || Number.isFinite(v));
  const developRunId = runIdArg === undefined ? null : String(runIdArg);
  const backlogDir = typeof data.args?.backlogDir === 'string' ? data.args.backlogDir : null;
  const rows = Array.isArray(data.args?.plans) ? data.args.plans : [];
  return { path, runId: data.runId, developRunId, backlogDir, rows, status: data.status, time: Date.parse(data.timestamp), edits, unread };
}

/**
 * Whether the text of an unread status item, which may be cut short, names *planPath*: a whole `planPath` value that
 * resolves to the same file, or the path's text in any slash direction or case, as the log escapes it.
 */
export function namesPlan(text, planPath) {
  const key = fileKey(planPath);
  const resolved = [...text.matchAll(/"planPath":("(?:[^"\\]|\\.)*")/g)].some((m) => {
    try {
      return fileKey(JSON.parse(m[1])) === key;
    } catch { return false; }
  });
  const spellings = [planPath, key].flatMap((p) => [p, p.replace(/\\/g, '/'), p.replace(/\//g, '\\')]);
  const haystack = text.toLowerCase();
  return resolved || spellings.some((p) => haystack.includes(JSON.stringify(p).slice(1, -1).toLowerCase()));
}

// =============================================================================
// args — fold finished runs into the plan files, then print develop's args
// =============================================================================

/** Two spellings of one file must compare equal, or a record's edits would miss the plan they name. */
function fileKey(path) {
  try {
    return realpathSync.native(path);
  } catch { return path; }   // a missing file — loadPlan reports that
}

/**
 * The plan with each edit applied in order, re-validated after each so every splice reads fresh positions. A null
 * value removes the key's line. An edit that carries `expectPulled` is skipped unless the entry's `- pulled:` value is
 * `expectPulled`, so a run never edits an entry its block did not mark. An edit that carries `expectNoOpen` applies only
 * to a `todo` block that holds no open entry, since the run that wrote it could not see the file's other entries.
 * Returns the plan and the count of edits applied.
 */
function applyEdits(plan, edits, source, note) {
  let next = plan;
  let applied = 0;
  for (const { id, key, value, expectPulled, expectNoOpen } of edits) {
    const removes = value === null;
    try {
      if (!removes) checkOneLine(key, value);
      const mark = expectPulled === undefined ? null : findIssue(next, id).values.pulled ?? null;
      if (expectPulled !== undefined && mark !== expectPulled) {
        note(`${source} leaves the ${key} line of ${id} in ${plan.path} as it is, since its pulled line is ${mark === null ? 'absent' : `"${mark}"`}, not "${expectPulled}"\n`);
        continue;
      }
      const openWhy = expectNoOpen ? openBlockReason(next, id) : '';
      if (openWhy) {
        note(`${source} leaves the ${key} line of ${id} in ${plan.path} as it is, since ${openWhy}\n`);
        continue;
      }
      const text = removes ? withKeyRemoved(next, id, key) : withKeySet(next, id, key, value);
      next = { path: next.path, text, blocks: validate(parseBlocks(text), next.path) };
      applied++;
    } catch (err) {
      const what = removes ? `removes the ${key} line of ${id}` : `sets ${id} ${key}=${value}`;
      throw new Error(`${source} ${what} in ${plan.path}, which fails: ${err.message}. Fix the plan, or set its "synced:" file key to that run's timestamp to skip the run`);
    }
  }
  return { plan: next, applied };
}

/** The file's bytes with its `synced:` file key upserted. */
function withSyncedSet(plan, iso) {
  const { keys, start } = parseFileKeys(plan.text);
  const present = keys.find((k) => k.key === 'synced');
  if (present) return splice(plan.text, present.valueStart, present.valueEnd, iso);

  const eol = dominantEol(plan.text);
  const last = keys[keys.length - 1];
  if (last) return splice(plan.text, last.end, last.end, `${eol}synced: ${iso}`);
  // No file keys yet: the new run needs a blank line under it, or the heading below reads as its prose.
  const gap = plan.text.startsWith(eol, start) ? '' : eol;
  return splice(plan.text, start, start, `synced: ${iso}${eol}${gap}`);
}

/** One plan with every run record newer than its `synced:` key applied, oldest first. */
export function foldRecords(plan, records, note) {
  const marker = Date.parse(parseFileKeys(plan.text).values.synced ?? '') || 0;
  const key = fileKey(plan.path);
  const [lost] = records
    .filter((r) => r.time > marker && r.unread.some((item) => namesPlan(item.text, plan.path)))
    .sort((a, b) => a.time - b.time);
  if (lost) {
    const item = lost.unread.find((x) => namesPlan(x.text, plan.path));
    const iso = new Date(lost.time).toISOString();
    const older = records.filter((r) => r.time > marker && r.time < lost.time && r.edits.some((e) => fileKey(e.planPath) === key));
    const skipped = older.length ? ` after applying by hand the edits of the older run(s) ${older.map((r) => r.runId).join(', ')}, which that key also skips` : '';
    const byHand = `applying an edit that carries "expectPulled" only to an entry whose "- pulled:" value equals it and one that carries "expectNoOpen" only to a todo block that holds no open entry, then set the plan's "synced:" file key to ${iso}${skipped}`;
    if (item.kind === 'cut') {
      throw new Error(`run ${lost.runId} (${lost.path}, ${iso}) logged a status line the runtime cut short, and it names ${plan.path}, so its status edits cannot be applied. The record's logs hold what survived. Set those statuses by hand, ${byHand}`);
    }
    // develop-cycle.mjs logs every status line as JSON, so a line that is not JSON may also mean a new runtime cut marker.
    const cause = item.kind === 'edit'
      ? 'The develop engine that wrote the record may be a different aipg version from this plan-edit.mjs'
      : 'A develop engine of another aipg version may have written it, or Claude Code may have changed how it logs, such as the marker it cuts a long line with, which needs an update to readRunRecord in tools/plan-edit.mjs. The record\'s logs hold the line';
    throw new Error(`run ${lost.runId} (${lost.path}, ${iso}) holds a status ${item.kind} that names ${plan.path}, and ${item.reason}${item.kind === 'edit' ? `: ${item.text}` : ''}, so its status edits cannot be applied. ${cause}. Run "args" with the plan-edit.mjs of the aipg copy that launched that run, or set those statuses by hand, ${byHand}`);
  }
  const fresh = records
    .filter((r) => r.time > marker)
    .map((r) => ({ ...r, edits: r.edits.filter((e) => fileKey(e.planPath) === key) }))
    .filter((r) => r.edits.length)
    .sort((a, b) => a.time - b.time);

  let next = plan;
  for (const r of fresh) {
    const result = applyEdits(next, r.edits, `run ${r.runId} (${r.path})`, note);
    next = result.plan;
    note(`applied ${result.applied} status edit(s) from run ${r.runId} (${r.status}) to ${plan.path}\n`);
  }
  if (!fresh.length) return next;
  const text = withSyncedSet(next, new Date(fresh[fresh.length - 1].time).toISOString());
  return { path: plan.path, text, blocks: validate(parseBlocks(text), plan.path) };
}

/**
 * develop's args: one set of file keys, which every plan must agree on, and every block as a row. A backlog
 * file carries no file keys of its own, so it takes the given plans' keys, and the defaults when none is given.
 * The row of a plan that carries `rev`, the store revision it was rendered from, holds that `rev` after `planPath`.
 */
function mergeArgs(plans, backlog = []) {
  const headOf = (p) => {
    const head = listObject(p.blocks, p.path, parseFileKeys(p.text));
    const blocks = head.blocks.map((row, i) => (row.mode === 'fix' ? { ...row, continues: continuesPark(p.blocks[i]) } : row));
    return { path: p.path, rev: p.rev, ...head, blocks };
  };
  const heads = plans.map(headOf);
  const added = backlog.map(headOf);
  const [first] = heads.length ? heads : added;
  for (const h of heads) {
    for (const k of ['goal', 'ordered', 'suite', 'sweep']) {
      if (h[k] !== first[k]) {
        throw new Error(`${first.path} and ${h.path} disagree on ${k} (${JSON.stringify(first[k])} vs ${JSON.stringify(h[k])}) — one run takes one value`);
      }
    }
  }
  const plansRows = [...heads, ...added].flatMap((h) => h.blocks.map((b) => ({ ...b, planPath: h.path, ...(h.rev === undefined ? {} : { rev: h.rev }) })));
  return { goal: first.goal, ordered: first.ordered, suite: first.suite, sweep: first.sweep, plans: plansRows };
}

// =============================================================================
// --backlog — the project's ready backlog files join the plan set
// =============================================================================

export const keyOf = (entry, key) => entry.keys.find((k) => k.key === key)?.value;
export const blockStatus = (block) => block.preamble.values.status ?? 'todo';
const BACKLOG_STATUSES = ['todo', 'done'];
/** A `- file:` value without its `:<line>` or `:<first>-<last>` suffix. */
export const withoutLine = (fileRef) => fileRef.replace(/:\d+(?:-\d+)?$/, '');
/** The repo path an entry's `- file:` line names, without its line suffix, or '' when it names none. */
export const entryPath = (entry) => withoutLine(keyOf(entry, 'file') ?? '');
/** A repo path as an entry's "- file:" line spells it: forward slashes, no leading "./". */
export const repoPath = (path) => path.trim().replace(/\\/g, '/').replace(/^\.\//, '');

const isOpenActionable = (entry) => keyOf(entry, 'decision') === 'ACTIONABLE' && (keyOf(entry, 'status') ?? 'open') === 'open';

// The keys a park entry carries. develop leaves its park-continuation text out of a block whose entries hold none.
const PARK_KEYS = ['branch', 'origin', 'ledger', 'amended'];
/** Whether an ACTIONABLE entry of a fix block that is open or needs attention continues a parked block's work. */
const continuesPark = (block) => block.issues.some((e) => keyOf(e, 'decision') === 'ACTIONABLE'
  && ['open', 'needs-attention'].includes(keyOf(e, 'status') ?? 'open') && PARK_KEYS.some((key) => keyOf(e, key)));

// The hold develop puts on an entry whose code sits on its block's branch or is not built yet. Only a line at column 0
// counts, since an entry's **What:** indents every line it copies from a file. A line that names no block as
// `block <id>` still holds, since the developer prompts count every such line as a hold.
export const PARKED_WITH = /^\*\*Parked with:\*\*(?: block ([a-z0-9]+(?:-[a-z0-9]+)*)\b)?[^\n]*(?:\n|$)/m;
// A landed block, or one the user dropped, no longer holds the code its parked-with entries name.
const PARK_RELEASED = ['done', 'skip'];
// The way out of a hold whose block `args` cannot look up.
const PARKED_WAY_OUT = 'Once that block is done or skip, release each entry it holds by deleting that entry\'s **Parked with:** line';

/**
 * An entry's `**Parked with:**` line as { blockId, start, end } in raw file positions, or null. `blockId` is undefined
 * for a line that names no block. `text` starts at raw position `base`.
 */
function parkedLine(text, entry, base = 0) {
  const hit = text.slice(entry.start - base, entry.end - base).match(PARKED_WITH);
  return hit ? { blockId: hit[1], start: entry.start + hit.index, end: entry.start + hit.index + hit[0].length } : null;
}
const isHeld = (entry, block) => Boolean(parkedLine(block.text, entry, block.start));

/**
 * An entry of `block` a run can build without the user: ACTIONABLE, neither closed nor waiting on the user, not taken by
 * a developer beside its own block, whose run syncs that entry or whose park entry carries its work, and not held by a
 * `**Parked with:**` line.
 */
export const isReady = (entry, block) => isOpenActionable(entry) && !keyOf(entry, 'pulled') && !isHeld(entry, block);

// plan-entry.mjs writes this into a new entry's title, **What:** and **Fix:** for its writer to replace.
export const PLACEHOLDER = 'TODO: replace this text.';
// An entry's title or a **What:** or **Fix:** line at column 0, since a filled **What:** indents what it quotes.
const PLACEHOLDER_FIELD = /^(?:###[ \t]+\[[^\]]*\]|\*\*(?:What|Fix):\*\*)[ \t]*/;

/** Whether `line` still opens an entry's title, **What:** or **Fix:** with the placeholder. */
export function isPlaceholderLine(line) {
  const field = line.match(PLACEHOLDER_FIELD);
  return Boolean(field) && line.slice(field[0].length).startsWith(PLACEHOLDER);
}
const isUnfilled = (entry, block) => block.text.slice(entry.start - block.start, entry.end - block.start).split('\n').some(isPlaceholderLine);
// An open ACTIONABLE entry whose writer stopped, or has not yet replaced every placeholder: its **What:** and **Fix:** say nothing to build.
const isUnfilledActionable = (entry, block) => isOpenActionable(entry) && isUnfilled(entry, block);

/**
 * An ACTIONABLE entry whose fix failed, or one its writer left unfilled. A fix-mode developer builds every ACTIONABLE
 * entry of its file, so its file waits for the user.
 */
const waitsOnUser = (entry, block) => (keyOf(entry, 'decision') === 'ACTIONABLE' && keyOf(entry, 'status') === 'needs-attention')
  || isUnfilledActionable(entry, block);

/** A block a --backlog launch builds: a todo block, or a done one that took a new ready entry, with no entry waiting on the user. */
export const isBacklogBlock = (block) => BACKLOG_STATUSES.includes(blockStatus(block))
  && block.issues.some((e) => isReady(e, block)) && !block.issues.some((e) => waitsOnUser(e, block));

/** The `.md` files of the backlog folder, sorted, or null when the folder does not exist, as before a run writes its first entry. */
export function backlogFilePaths(dir) {
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.md')).sort().map((name) => join(dir, name));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new Error(`cannot read the backlog folder ${dir}: ${err.message}`);
  }
}

function backlogPaths(dir, note) {
  const paths = backlogFilePaths(dir);
  if (!paths) note(`no backlog folder at ${dir}, so --backlog adds nothing\n`);
  return paths ?? [];
}

/** The plan with each done block that holds a ready entry set back to todo. */
function reopenDone(plan) {
  let next = plan;
  for (const block of plan.blocks.filter((b) => blockStatus(b) === 'done' && isBacklogBlock(b))) {
    const text = withKeySet(next, block.id, 'status', 'todo');
    next = { path: next.path, text, blocks: validate(parseBlocks(text), next.path) };
  }
  return next;
}

// The title plan-entry.mjs writes into a backlog file's header. A block id is a kebab slug, so the first
// " of run " ends it. develop-cycle.mjs holds a copy, which a test pins equal.
export const WRITER_TITLE = /^backlog from block ([a-z0-9]+(?:-[a-z0-9]+)*) of run (.+)$/;
// A relaunch of the writing block may still append to its file, so develop works the file only after these.
const WRITER_FINISHED = ['done', 'skip', 'backlogged'];
// A block status edit, as against an issue's: the two status sets share no value.
const BLOCK_STATUSES = RUN_KEYS.preamble.keys.status;

/** A runId as a parsed header title holds it, since the title parser splits at a spaced dash and rejoins with " - ". */
const titleRunId = (runId) => runId.split(TITLE_SPLIT_RE).join(' - ').trim();

/** A folder's comparable form, so a trailing slash or another separator still names the same folder. */
const dirKey = (path) => fileKey(resolve(path));

/**
 * The { planPath, id } of each plan block a run's block id stood for: the block itself, or each member of a pass.
 * Only the runs that wrote to `backlogDir`, or that keep no backlogDir arg, count, since another project's run may
 * share the runId and block id.
 */
function writerBlocks(records, backlogDir, developRunId, blockId) {
  const found = new Map();
  const add = (planPath, id) => {
    if (typeof planPath === 'string' && isAbsolute(planPath) && typeof id === 'string') found.set(`${fileKey(planPath)}\u0000${id}`, { planPath, id });
  };
  const folder = dirKey(backlogDir);
  const runId = titleRunId(developRunId);
  const wrote = (r) => r.developRunId !== null && titleRunId(r.developRunId) === runId && (r.backlogDir === null || dirKey(r.backlogDir) === folder);
  for (const r of records.filter(wrote)) {
    for (const e of r.edits.filter((x) => x.id === blockId && x.key === 'status' && BLOCK_STATUSES.includes(x.value))) add(e.planPath, e.id);
    for (const row of r.rows) {
      const members = Array.isArray(row?.blocks) ? row.blocks : [];
      if (row?.id === blockId && members.length === 0) add(row.planPath, row.id);
      // A pass's park file names the pass, and a member's own backlog file names the member.
      for (const m of members.filter((x) => row.id === blockId || x?.id === blockId)) add(m?.planPath, m?.id);
    }
  }
  return [...found.values()];
}

// What a looked-up block's status decides, for the messages of `heldStatus`.
const WRITER_HOLD = { role: 'the block that wrote a backlog file', held: 'that file', unknown: 'its status does not hold back its backlog file' };
const PARKED_HOLD = {
  role: 'the block a backlog entry is parked with',
  held: 'that entry',
  unknown: `the entries parked with it stay held. ${PARKED_WAY_OUT}`,
};

/** No plan is a store plan, the read of a holder plan under no state root in store mode. */
const NO_STORE_PLAN = () => null;

// STORE_ERRORS.busy of store-db.mjs, which loads node:sqlite, so this module never imports it statically.
const STORE_BUSY = 'STORE_BUSY';

/** Whether `err` is the busy StoreError, which a hold passes on unchanged, since its cause is a lock and no plan. */
const isStoreBusy = (err) => err?.code === STORE_BUSY;

/**
 * The block's status with every record folded into its plan in memory, or null when its plan file or its block is
 * gone. A plan that exists but fails to load or to fold its records throws, since its status is unknown and releasing
 * what it holds could build that early. A store plan, which `readStorePlan` gives, is read as the store holds it.
 */
function heldStatus({ planPath, id }, records, readStorePlan, note, { role, held, unknown }) {
  let stored = null;
  let plan = null;
  try {
    stored = readStorePlan(planPath);
    plan = stored ?? loadPlan(planPath);
  } catch (err) {
    if (isStoreBusy(err)) throw err;
    if (!err.message.startsWith('no such plan file:')) {
      throw new Error(`cannot load ${planPath}, which holds ${id}, ${role} (${err.message}). Its status decides whether ${held} is held back, so fix the plan file and run again`);
    }
    note(`cannot read ${planPath}, which holds ${id} (${err.message}), so ${unknown}\n`);
    return null;
  }
  let block = null;
  try {
    block = (stored ?? foldRecords(plan, records, () => {})).blocks.find((b) => b.id === id);
  } catch (err) {
    throw new Error(`cannot fold the run records into ${planPath}, which holds ${id}, ${role} (${err.message}). Its status decides whether ${held} is held back, so fix the plan file or the record and run again`);
  }
  if (!block) note(`${planPath} no longer holds ${id}, so ${unknown}\n`);
  return block ? blockStatus(block) : null;
}

/** The first writer block of `plan`'s blocks, a file of `backlogDir`, that is not finished, as { planPath, id, status }, or null. */
function unfinishedWriter(plan, backlogDir, records, readStorePlan, note) {
  for (const block of plan.blocks) {
    const [, blockId, developRunId] = block.title.match(WRITER_TITLE) ?? [];
    if (!blockId) continue;
    for (const writer of writerBlocks(records, backlogDir, developRunId, blockId)) {
      const status = heldStatus(writer, records, readStorePlan, note, WRITER_HOLD);
      if (status && !WRITER_FINISHED.includes(status)) return { ...writer, status };
    }
  }
  return null;
}

/**
 * The plan with the `**Parked with:**` line cut from each open ACTIONABLE entry of a todo or done block when the block
 * the line names is done or skip in its plan file, so the entry builds like any other. The line names a block of the run
 * its file's header names. An entry whose block no record names keeps its hold, since its code may still sit on that
 * block's branch.
 */
function releaseParked(plan, backlogDir, records, readStorePlan, note) {
  const cuts = [];
  const statusOf = new Map();
  const released = (holder) => {
    const key = `${holder.planPath}\u0000${holder.id}`;
    if (!statusOf.has(key)) statusOf.set(key, heldStatus(holder, records, readStorePlan, note, PARKED_HOLD));
    return PARK_RELEASED.includes(statusOf.get(key));
  };
  for (const block of plan.blocks.filter((b) => BACKLOG_STATUSES.includes(blockStatus(b)))) {
    const [, , developRunId] = block.title.match(WRITER_TITLE) ?? [];
    for (const entry of block.issues.filter(isOpenActionable)) {
      const line = parkedLine(plan.text, entry);
      if (!line) continue;
      const holders = developRunId && line.blockId ? writerBlocks(records, backlogDir, developRunId, line.blockId) : [];
      if (!holders.length) {
        const why = line.blockId ? `no run record names block ${line.blockId}${developRunId ? ` of run ${developRunId}` : ''}` : 'its **Parked with:** line names no block as "block <id>"';
        note(`kept the hold on ${entry.id} in ${plan.path}: ${why}. ${PARKED_WAY_OUT}\n`);
        continue;
      }
      if (holders.every(released)) cuts.push(line);
    }
  }
  if (!cuts.length) return plan;
  const text = cuts.sort((a, b) => b.start - a.start).reduce((t, c) => splice(t, c.start, c.end, ''), plan.text);
  return { path: plan.path, text, blocks: validate(parseBlocks(text), plan.path) };
}

/** The way out of a hold by a `parked` block, an older engine's park, which develop never selects, so only the user releases it. */
function parkedWayOut(id, status) {
  return status === 'parked'
    ? ` A parked block is never relaunched, so set ${id} in its plan file to skip to drop it, to todo to rebuild it, or to backlogged only when a backlog entry carries its work.`
    : '';
}

/** The note for a backlog file its unfinished writer holds back. */
function heldBackNote(path, { planPath, id, status }) {
  return `left out ${path}: the block that wrote it, ${id} (${status}) in ${planPath}, is not done, skip or backlogged.${parkedWayOut(id, status)}\n`;
}

// A block a relaunch may still build: `blocked`, or an older engine's `parked` once the user sets it todo.
const RELAUNCHABLE = ['blocked', 'parked'];

/**
 * Each `blocked` or `parked` block, with the run records folded in memory, of the plans `given` names and of every
 * plan whose block a develop run on `backlogDir` built, as { planPath, id, status, text }. A plan file that is gone
 * holds none. One that exists but fails to read, validate or fold throws, since its blocked blocks are unknown. A
 * store plan, which `readStorePlan` gives, is read as the store holds it.
 */
function blockedBlocks(backlogDir, given, records, readStorePlan) {
  const folder = dirKey(backlogDir);
  const paths = new Map();
  const add = (path) => {
    if (typeof path === 'string' && isAbsolute(path) && !paths.has(fileKey(path))) paths.set(fileKey(path), path);
  };
  for (const p of given) add(resolve(p.path));
  for (const r of records.filter((x) => x.backlogDir !== null && dirKey(x.backlogDir) === folder)) {
    for (const row of r.rows) {
      add(row?.planPath);
      for (const m of Array.isArray(row?.blocks) ? row.blocks : []) add(m?.planPath);
    }
  }
  const found = [];
  for (const planPath of paths.values()) {
    let plan = null;
    try {
      plan = readStorePlan(planPath) ?? foldRecords(loadPlan(planPath), records, () => {});
    } catch (err) {
      if (isStoreBusy(err)) throw err;
      if (err.message.startsWith('no such plan file:')) continue;
      throw new Error(`cannot read the blocked blocks of ${planPath}, a plan a develop run on ${backlogDir} built or one named here (${err.message}). A blocked or parked block holds back each ready backlog entry whose file its text names, so fix the plan file or the record and run again`);
    }
    for (const block of plan.blocks.filter((b) => RELAUNCHABLE.includes(blockStatus(b)))) found.push({ planPath, id: block.id, status: blockStatus(block), text: block.text });
  }
  return found;
}

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `text` names the repo path `path` as an entire path, with or without a leading "./", in either slash direction. */
function namesRepoFile(text, path) {
  const edge = '[\\w./-]';
  return new RegExp(`(?:(?<!${edge})|(?<=(?<!${edge})\\./))${escapeRe(path)}(?!\\.?[\\w/-])`).test(text.replace(/\\/g, '/'));
}

/**
 * Each ready entry of `plan`'s todo or done blocks whose `- file:` path a blocked or parked block's text names, as
 * { entry, file, holder }, since a relaunch of that block may change that file.
 */
function blockedHolds(plan, blocked) {
  const holds = [];
  for (const block of plan.blocks.filter((b) => BACKLOG_STATUSES.includes(blockStatus(b)))) {
    for (const entry of block.issues.filter((e) => isReady(e, block))) {
      const file = repoPath(entryPath(entry));
      const holder = file ? blocked.find((b) => namesRepoFile(b.text, file)) : null;
      if (holder) holds.push({ entry: entry.id, file, holder });
    }
  }
  return holds;
}

/**
 * The todo or done backlog files of `dir` that hold an ACTIONABLE entry, each with its run records folded in and the
 * line of each released parked-with entry cut, as plans with their `original` text. A `chosen` file also has its done
 * blocks set to todo. A file whose writing block, which the
 * records of runs on `dir` name through the file's header, is not done, skip or backlogged is never chosen. A file whose writing block no
 * record names is chosen when it meets the other rules. A file with a ready entry whose file a blocked or parked block's text names
 * is never chosen, since develop builds every ACTIONABLE entry of a file it builds. Every folded file is returned, so
 * the caller writes the fold of a file no launch builds, such as one whose fix failed. A fold never changes an
 * entry's decision, so a file with no ACTIONABLE entry is skipped before it is folded, which keeps its records
 * from blocking the launch. With `choose` false, no file is chosen, and the writer hold and the blocked-block hold are
 * not looked up. `readStorePlan(planPath)` gives a holder plan that is a store plan as a plan read from the store, or
 * null for every other path, which is read from its file with the records folded in.
 */
export function foldBacklog(dir, given, records, note, { choose = true, readStorePlan = NO_STORE_PLAN } = {}) {
  const taken = new Set(given.map((p) => fileKey(p.path)));
  const judged = [];
  for (const path of backlogPaths(dir, note)) {
    if (taken.has(fileKey(path))) continue;
    const plan = loadPlan(path);
    const holdsActionable = plan.blocks.some((b) => BACKLOG_STATUSES.includes(blockStatus(b)) && b.issues.some((e) => keyOf(e, 'decision') === 'ACTIONABLE'));
    if (!holdsActionable) continue;
    const folded = releaseParked(foldRecords(plan, records, note), dir, records, readStorePlan, note);
    for (const block of choose ? folded.blocks.filter((b) => BACKLOG_STATUSES.includes(blockStatus(b))) : []) {
      for (const entry of block.issues.filter((e) => isUnfilledActionable(e, block))) {
        note(`left out ${path}: entry ${entry.id} still holds the placeholder "${PLACEHOLDER}" that plan-entry.mjs wrote, so its writer stopped before it filled the entry or is still filling it. Once the block that wrote the file is done, skip or backlogged, fill its title, **What:** and **Fix:**, or delete the entry\n`);
      }
    }
    const buildable = choose && folded.blocks.some(isBacklogBlock);
    const writer = buildable ? unfinishedWriter(folded, dir, records, readStorePlan, note) : null;
    if (writer) note(heldBackNote(path, writer));
    judged.push({ path, plan, folded, open: buildable && !writer });
  }
  // Looked up once every file's own holds are read, and only when a file may still build.
  const blocked = judged.some((j) => j.open) ? blockedBlocks(dir, given, records, readStorePlan) : [];
  return judged.map(({ path, plan, folded, open }) => {
    const holds = open ? blockedHolds(folded, blocked) : [];
    for (const { entry, file, holder } of holds) {
      note(`held ${entry} in ${path}: block ${holder.id} (${holder.status}) in ${holder.planPath} names ${file}, and a relaunch of it may change that file, so the file is left out.${parkedWayOut(holder.id, holder.status)}\n`);
    }
    const chosen = open && !holds.length;
    return { ...(chosen ? reopenDone(folded) : folded), original: plan.text, chosen };
  });
}

// =============================================================================
// --pack — several small fix blocks into one develop pass
// =============================================================================

// Scaled from resolve's old 3000-line batches, which ran each agent at about 150-200k tokens, to the
// ~350k-token ceiling past which token cost climbs. Recalibrate against real runs' token counts.
const DEFAULT_LOC_CAP = 5000;
const UNKNOWN_FILE_LOC = 200;   // a file the entry names that no longer exists still costs a read
// Strongest first. A member with no line runs on the run's default, which --pack cannot see, so only the
// first value of each list is at least as strong as every default.
export const STRENGTH = { model: ['fable', 'opus', 'sonnet', 'haiku'], effort: ['max', 'xhigh', 'high', 'medium', 'low'] };

/**
 * The entries a developer will actually work: ACTIONABLE, not already closed by an earlier run, not taken by another
 * block's developer, and not held by a `**Parked with:**` line.
 */
const openActionable = (block) => block.issues.filter((e) => keyOf(e, 'decision') === 'ACTIONABLE'
  && !['fixed', 'stale'].includes(keyOf(e, 'status')) && !keyOf(e, 'pulled') && !isHeld(e, block));

/** The line count of every distinct file a block's open entries name: its `- loc:` line, else the file itself. */
function blockFiles(block, repo) {
  const files = new Map();
  for (const entry of openActionable(block)) {
    const path = entryPath(entry);
    if (!path || files.has(path)) continue;
    const stated = Number(keyOf(entry, 'loc'));
    if (Number.isInteger(stated) && stated > 0) { files.set(path, stated); continue; }
    try {
      files.set(path, readFileSync(join(repo, path), 'utf8').split('\n').length);
    } catch { files.set(path, UNKNOWN_FILE_LOC); }
  }
  return files;
}

/**
 * The `key` value one developer runs a pass on: the strongest of its members' values, '' when no member sets
 * one, and null when they cannot share a developer, since a member with no line joins only the top rank (fable or max).
 */
function passSetting(key, values) {
  const order = STRENGTH[key];
  const stated = values.filter(Boolean);
  const unranked = stated.find((v) => !order.includes(v));
  if (unranked) throw new Error(`--pack has no strength rank for ${key} ${unranked}: add it to STRENGTH in tools/plan-edit.mjs`);
  if (!stated.length) return '';
  const strongest = order.find((v) => stated.includes(v));
  if (stated.length < values.length && strongest !== order[0]) return null;
  return strongest;
}

/** 0 for a stated value other than the top rank (fable or max), 1 for the top rank, 2 for no line. */
const shareRank = (key, value) => (!value ? 2 : value === STRENGTH[key][0] ? 1 : 0);

/**
 * The args with every todo fix block that has open ACTIONABLE work packed into passes of at most `cap`
 * lines. Blocks are sorted by the `shareRank` of their developer model, then of their effort, then by the
 * first file they touch, so neighbouring code packs together. Each block joins the first pass it fits, one
 * under the cap whose members it can share a developer with and whose issues it does not repeat, and opens a
 * new pass only when none fits. A block over the cap alone, one with nothing ACTIONABLE, or one whose open
 * ACTIONABLE entry carries a `- branch:` line or has `- size: large` stays its own row. A pass sits where its
 * first member did.
 */
function packPasses(args, folded, repo, cap, note) {
  if (args.ordered) throw new Error('--pack regroups fix blocks, so it needs a plan set with ordered: false');
  const blockOf = new Map(folded.flatMap((p) => p.blocks.map((b) => [`${p.path}\u0000${b.id}`, b])));
  const candidates = [];
  for (const [index, row] of args.plans.entries()) {
    if (row.mode !== 'fix' || row.status !== 'todo') continue;
    const block = blockOf.get(`${row.planPath}\u0000${row.id}`);
    const files = blockFiles(block, repo);
    const open = openActionable(block);
    if (!files.size) { note(`not packed: ${row.id} has no open ACTIONABLE entry without a "- pulled:" or "**Parked with:**" line, so it is not a plan to build\n`); continue; }
    // Two parked branches cut from one baseline tend to touch the same lines, so a second restore in one round 1 may not apply.
    if (open.some((e) => keyOf(e, 'branch'))) { note(`not packed: ${row.id} restores an unfinished branch, so it builds alone\n`); continue; }
    // A pass parks as one block, so a blocking gap in a large entry would park every member's work with it.
    if (open.some((e) => keyOf(e, 'size') === 'large')) { note(`not packed: ${row.id} has a large open entry, so it builds alone\n`); continue; }
    candidates.push({ index, row, files, issues: open.map((e) => e.id), first: [...files.keys()].sort()[0], model: row.model ?? '', effort: row.effort ?? '' });
  }
  candidates.sort((a, b) => shareRank('model', a.model) - shareRank('model', b.model)
    || shareRank('effort', a.effort) - shareRank('effort', b.effort) || a.first.localeCompare(b.first) || a.index - b.index);

  const passes = [];
  const fits = (pass, c) => {
    const added = [...c.files].filter(([f]) => !pass.files.has(f)).reduce((sum, [, loc]) => sum + loc, 0);
    const clash = c.issues.some((id) => pass.issues.has(id));
    const joined = [...pass.members, c];
    const shared = passSetting('model', joined.map((m) => m.model)) !== null && passSetting('effort', joined.map((m) => m.effort)) !== null;
    return !clash && shared && pass.loc + added <= cap;
  };
  for (const c of candidates) {
    let open = passes.find((pass) => fits(pass, c));
    if (!open) {
      open = { members: [], files: new Map(), issues: new Set(), loc: 0 };
      passes.push(open);
    }
    open.members.push(c);
    for (const [f, loc] of c.files) if (!open.files.has(f)) { open.files.set(f, loc); open.loc += loc; }
    for (const id of c.issues) open.issues.add(id);
  }

  const taken = new Set(args.plans.map((r) => r.id));
  const replaced = new Map();
  for (const pass of passes.filter((x) => x.members.length > 1)) {
    const [head] = [...pass.members].sort((a, b) => a.index - b.index);
    const id = `${head.row.id}-plus-${pass.members.length - 1}`;
    if (taken.has(id)) throw new Error(`pass id ${id} collides with a block id — rename that block`);
    const members = pass.members.map((m) => ({ id: m.row.id, title: m.row.title, planPath: m.row.planPath, issues: m.issues, continues: m.row.continues }));
    const settings = Object.fromEntries(['model', 'effort'].map((key) => [key, passSetting(key, pass.members.map((m) => m[key]))]).filter(([, v]) => v));
    // The approval summary must name each member a pass runs above its own line, and only this note carries that.
    const raises = Object.entries(settings).flatMap(([key, to]) => pass.members.filter((m) => m[key] !== to).map((m) => `${m.row.id} ${key} ${m[key] || 'default'} -> ${to}`));
    replaced.set(head.index, { id, title: `pass of ${members.map((m) => m.id).join(', ')}`, mode: 'fix', gate: 'green', status: 'todo', ...settings, blocks: members });
    for (const m of pass.members) if (m !== head) replaced.set(m.index, null);
    note(`packed ${members.map((m) => m.id).join(', ')} into ${id} (${pass.loc} lines)${raises.length ? `, raising ${raises.join(', ')}` : ''}\n`);
  }
  const plans = args.plans.flatMap((row, i) => (replaced.has(i) ? (replaced.get(i) ? [replaced.get(i)] : []) : [row]));
  return { ...args, plans };
}

/** The plan paths and flags of an `args` command's arguments, each flag taking the argument after it. */
function parseArgs(argv) {
  const flags = {};
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { paths.push(argv[i]); continue; }
    if (argv[i] === '--fold-only') { flags[argv[i]] = true; continue; }
    if (!['--expect', '--backlog', '--pack', '--loc-cap', '--reserve', '--repo'].includes(argv[i]) || !argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(USAGE);
    flags[argv[i]] = argv[++i];
  }
  const cap = flags['--loc-cap'] === undefined ? DEFAULT_LOC_CAP : Number(flags['--loc-cap']);
  const foldOnly = flags['--fold-only'] === true;
  const stateDir = flags['--reserve'] ?? null;
  if ((!paths.length && !flags['--backlog']) || !Number.isInteger(cap) || cap < 1 || (flags['--loc-cap'] && !flags['--pack'])) throw new Error(USAGE);
  if (foldOnly && (flags['--pack'] || stateDir !== null)) throw new Error(USAGE);
  // Checked before any write, so a bad flag value leaves every plan file and the stateDir untouched.
  if (stateDir !== null && !isAbsolute(stateDir)) {
    throw new Error(`--reserve needs an absolute stateDir, since develop compares launchDir with its own absolute stateDir. Got ${JSON.stringify(stateDir)}.`);
  }
  return { paths, flags, cap, foldOnly, stateDir };
}

/** The state root in store mode that the plan paths, the --backlog folder and the --reserve folder of `args` lie under, else null. */
const argsRootOf = ({ paths, flags, stateDir }) => oneRootOf([
  ...paths.map(resolveRoadmap), ...(flags['--backlog'] ? [flags['--backlog']] : []), ...(stateDir === null ? [] : [stateDir]),
]);

/** One note per kind of unread status item of each record whose text names none of the plan paths `known`. */
function noteUnnamed(records, known, note) {
  for (const r of records) {
    const unnamed = r.unread.filter((item) => !known.some((path) => namesPlan(item.text, path)));
    for (const [kind, label] of Object.entries(UNREAD_KINDS)) {
      const items = unnamed.filter((item) => item.kind === kind);
      const texts = kind === 'edit' ? `: ${items.map((item) => item.text).join(', ')}` : '';
      if (items.length) note(`skipped ${items.length} ${label} in run ${r.runId} (${r.path}), since their text names no plan given here${texts}\n`);
    }
  }
}

/** The develop record of every finished run on this machine, which the file fold reads. */
const developRecords = (configDir) => findRunRecords(configDir).map(readRunRecord).filter(Boolean);

/** The rows of `plans` as develop's args, each `--pack` pass among them. */
const argsOf = (plans, added, { flags, cap }, note) => {
  const merged = mergeArgs(plans, added);
  if (flags['--backlog'] && merged.ordered) throw new Error('--backlog adds fix files that build unordered, so it needs a plan set with ordered: false');
  return flags['--pack'] ? packPasses(merged, [...plans, ...added], flags['--pack'], cap, note) : merged;
};

const toolArgsOf = (invokedScript, env) => ({ blockTool: blockToolPath(invokedScript), toolForm: toolForm(PLUGIN_ROOT, env) });

/** The failure of `args` given no plan whose --backlog folder `dir` adds no file. */
const nothingToBuild = (dir) => new Error(`no backlog file in ${dir} is todo or done and holds an entry with decision ACTIONABLE, status open and no pulled line or held Parked with line, and no ACTIONABLE entry with status needs-attention or an unfilled placeholder, with the block that wrote it done, skip or backlogged, and no ready entry whose file a blocked or parked block names, so there is nothing to build`);

/** `args` on plan files and a --backlog folder that lie under no state root in store mode. */
function runFileArgs(request, note, invokedScript, env) {
  // Input
  const { paths, flags, foldOnly, stateDir } = request;
  const expect = flags['--expect'] ?? null;
  const configDir = defaultConfigDir();
  const records = developRecords(configDir);
  const plans = paths.map(loadPlan);
  const toolArgs = toolArgsOf(invokedScript, env);

  // Process — every file is folded in memory first, so a fault in the LAST file still writes none.
  if (expect && !records.some((r) => r.runId === expect)) {
    throw new Error(`no develop run record for ${expect} under ${join(configDir, 'projects')} — the run is still going, or Claude Code moved its run records (update findRunRecords in tools/plan-edit.mjs)`);
  }
  const backlog = flags['--backlog'] ? foldBacklog(flags['--backlog'], plans, records, note, { choose: !foldOnly }) : [];
  noteUnnamed(records, [...plans, ...backlog].map((p) => p.path), note);
  const folded = plans.map((p) => foldRecords(p, records, note));
  const added = backlog.filter((f) => f.chosen);
  const writes = [...folded.map((f, i) => ({ f, was: plans[i].text })), ...backlog.map((f) => ({ f, was: f.original }))];
  const flush = () => { for (const { f, was } of writes) if (f.text !== was) writeFileSync(f.path, f.text); };
  if (foldOnly) {
    flush();
    return '';
  }
  if (!folded.length && !added.length) {
    flush();
    throw nothingToBuild(flags['--backlog']);
  }
  const args = argsOf(folded, added, request, note);

  // Output
  flush();
  // Reserved last, so a run that prints no args leaves no launch folder behind.
  const launch = stateDir === null ? {} : { launchDir: reserve(stateDir).launchDir };
  return `${JSON.stringify({ ...args, ...toolArgs, ...launch }, null, 2)}\n`;
}

function runArgs(argv, note, invokedScript, env, store) {
  const request = parseArgs(argv);
  const root = argsRootOf(request);
  // With no plan path the --backlog folder names the root.
  const firstPath = request.paths.length > 0 ? resolveRoadmap(request.paths[0]) : resolve(request.flags['--backlog']);

  if (root === null) return runFileArgs(request, note, invokedScript, env);
  if (!store) throw noStoreModules(firstPath, root);
  return runStoreArgs(request, { root, store, now: store.now ?? Date.now() }, note, invokedScript, env);
}

// =============================================================================
// Store mode — args, load, write and set of a plan under a state root in store mode
// =============================================================================

const STORE_COMMANDS = ['set', 'load', 'write'];
const STATUS_KEY = 'status';
// OPERATOR_ACTOR of store-import.mjs, which this module loads only under a state root in store mode.
const STORE_OPERATOR = 'operator';

/** The plan path and flags of a `load` command's arguments. */
function parseLoad(argv) {
  const [rawPath, ...flags] = argv;
  let amended = false;
  let repo = null;

  if (!rawPath || rawPath.startsWith('--')) throw new Error(USAGE);
  for (let i = 0; i < flags.length; i++) {
    const value = flags[i + 1];
    if (flags[i] === '--amended' && !amended) {
      amended = true;
    } else if (flags[i] === '--repo' && repo === null && value && !value.startsWith('--')) {
      repo = resolve(value);
      i++;
    } else {
      throw new Error(USAGE);
    }
  }
  return { path: resolveRoadmap(rawPath), amended, repo };
}

/** The plan path of a `write` command's arguments. */
function parseWrite(argv) {
  if (argv.length !== 1 || argv[0].startsWith('--')) throw new Error(USAGE);
  return { path: resolveRoadmap(argv[0]) };
}

const STORE_PARSERS = { set: parseSet, load: parseLoad, write: parseWrite };

/** Runs `work(db)` on the store of the root, opened for writes, and closes the store. */
function withStore({ root, store }, work) {
  const db = store.admin.openCheckedStore(root, store.db.STORE_SCHEMA);
  try {
    return work(db);
  } finally {
    db.close();
  }
}

/** The command that sets a block's store status to `status`, which a refusal names. */
export const statusCommandOf = (path, status = '<file status>') => `node tools/plan-edit.mjs set "${path}" <block id> status=${status}`;
/** The way on for a store plan whose working file is missing. */
const writeHintOf = (path) => `Run node tools/plan-edit.mjs write "${path}" to write it from the store`;

/**
 * Throws the recovery the fold's hold line names when the fold holds the plan at `path` for a workflow run. `role`
 * follows the path in the message, as `, <what the plan is to the command>,`, and `tail` ends it, such as a sentence
 * that names who runs the commands it names.
 */
export function refuseHeld(ctx, db, path, command, role = '', tail = '') {
  const recoveries = ctx.store.fold.holdRecoveries(db, ctx.root, path);

  if (recoveries.length === 0) return;
  throw new Error(`the fold holds ${path}${role} for a workflow run whose status edits it could not read, so ${command} leaves the plan as it is. `
    + `${statusCommandOf(path, '<status>')} sets a status by hand. ${recoveries.join('. ')}${tail}`);
}

/**
 * The project key of `--repo <repo>` by the rules of ingest, with the content of projects.json, as { key, projects }.
 * `runKey` is the run key of a launch that --reserve writes, whose run rules of the import map ingest reads first, else null.
 */
function repoProjectOf(ctx, repo, runKey = null) {
  const found = repoKeyOf(ctx, repo, runKey);

  if (found.key === null) {
    throw new Error(`no key of ${join(ctx.root, 'projects.json')} and no rule of its import map names the project of the repo ${repo}. Add the repo to projects.json, then run this again`);
  }
  return found;
}

/** repoProjectOf with a `key` of null in the place of its refusal. */
function repoKeyOf(ctx, repo, runKey) {
  const { projects, map } = ctx.store.admin.rootProjects(ctx.root);
  // A load has no run, and a catch-all run rule such as "*" matches the empty run key, so no run rule decides it.
  const key = runKey === null ? ctx.store.admin.runProject('', { target: { repo } }, projects, { ...map, runs: [] })
    : ctx.store.admin.runProject(runKey, { target: { repo } }, projects, map);

  return { key, projects };
}

/**
 * The hint project of the entry pass, the project of the resolved `repo` as repoProjectOf gives it, as { key, projects },
 * or null when `repo` is null or no rule names its project, since the pass refuses no command.
 */
function hintProjectOf(ctx, repo) {
  const found = repo === null ? null : repoKeyOf(ctx, repo, null);
  return found?.key === null ? null : found;
}

/** Runs `work`, a store step that returns its lines, and notes each line, those of a failed step before it throws. */
function noteStoreLines(note, work) {
  let lines = [];

  try {
    lines = work();
  } catch (err) {
    for (const line of err.lines ?? []) note(`${line}\n`);
    throw err;
  }
  for (const line of lines) note(`${line}\n`);
}

/**
 * The write-back of the store plan at `path` in a transaction of its own, as the line that says why its file keeps its
 * old status lines, or null when the file took the store statuses.
 */
export function writeBackNote(ctx, db, path) {
  let result = null;

  try {
    result = ctx.store.db.withWrite(db, (conn) => ctx.store.plan.writeBackIn(conn, ctx.root, path));
  } catch (err) {
    result = { failed: `cannot write back the plan file ${path}: ${err.message}` };
  }
  if (result === ctx.store.plan.WRITE_BACK.missing) return `the plan file ${path} does not exist. ${writeHintOf(path)}`;
  return ctx.store.fold.writeBackLine(path, result);
}

/** The first load of a plan file the store does not hold yet, as a store plan of the project of `--repo`. */
function firstLoadOf(ctx, db, { path, amended }, repoProject) {
  let first = null;

  if (amended) throw new Error(`the store holds no store plan for ${path}, and its first load writes no amended revision. Load the file without --amended`);
  if (repoProject === null) throw new Error(`the store holds no store plan for ${path}, so its first load needs --repo <repo>, a repo of the project the plan belongs to`);
  ctx.store.admin.projectIdOf(db, repoProject.key, repoProject.projects, ctx.now);
  first = ctx.store.plan.firstLoadIn(db, ctx.root, path, repoProject.key, { now: ctx.now });
  return { ...first, loaded: first.revision === null ? ctx.store.plan.LOADED.recorded : ctx.store.plan.LOADED.revision, missing: false };
}

/** The load of the working file of a store plan of the project `project`, which a missing file skips. */
function storeLoadOf(ctx, db, { path, amended, repo }, repoProject, project) {
  const kind = amended ? 'amended' : 'draft';

  if (repoProject !== null && ctx.store.admin.rowOfKey(db, 'project', 'project_id', repoProject.key)?.project_id !== project.project_id) {
    throw new Error(`the store holds ${path} in the project ${project.key}, and --repo ${repo} names the project ${repoProject.key}. Leave out --repo, or name a repo of the project ${project.key}`);
  }
  if (!existsSync(path)) return { loaded: ctx.store.plan.LOADED.none, revision: null, statuses: [], missing: true };
  return { ...ctx.store.plan.loadIn(db, ctx.root, path, kind, { now: ctx.now, statusCommand: statusCommandOf(path) }), missing: false };
}

/** The load of a store plan's working file, or of a plan file the store does not hold yet, inside a transaction. */
function loadPlace(ctx, db, request, repoProject) {
  const { place, reason, project } = ctx.store.plan.placeOf(db, ctx.root, request.path);
  const before = ctx.store.plan.planStateOf(db, request.path);
  let result = null;
  let after = null;

  if (place === ctx.store.plan.PLACES.file) throw new Error(`load refuses ${request.path}, since ${reason}`);
  if (place === ctx.store.plan.PLACES.store) refuseHeld(ctx, db, request.path, 'load');
  result = place === ctx.store.plan.PLACES.unloaded ? firstLoadOf(ctx, db, request, repoProject) : storeLoadOf(ctx, db, request, repoProject, project);
  after = ctx.store.plan.planStateOf(db, request.path);
  return { ...result, newest: after.rev, state: before === null || before.state === after.state ? null : { from: before.state, to: after.state } };
}

const statusLineOf = (set) => `status of ${set.blockId}: ${set.from ?? 'none'} -> ${set.to}`;

/** The lines `load` prints for the result of loadPlace and the write-back's line. */
function loadLines(ctx, path, loaded, kept) {
  const { LOADED } = ctx.store.plan;
  const outcomes = {
    [LOADED.revision]: `wrote revision ${loaded.revision}`,
    [LOADED.recorded]: 'recorded the text of the file and wrote no revision, since the newest revision holds its plan text',
    [LOADED.none]: 'found nothing to load, since the file holds the text the store last read or wrote',
  };
  const outcome = loaded.missing ? `found no working file to load. ${writeHintOf(path)}` : outcomes[loaded.loaded];
  const state = loaded.state === null ? [] : [`state of the plan: ${loaded.state.from} -> ${loaded.state.to}`];
  const statuses = loaded.statuses.map(statusLineOf);

  return `${[`load ${path}: ${outcome}. Its newest revision is ${loaded.newest}`, ...state, ...statuses, ...(kept === null ? [] : [kept])].join('\n')}\n`;
}

function runLoad(request, ctx) {
  const repoProject = request.repo === null ? null : repoProjectOf(ctx, request.repo);

  return withStore(ctx, (db) => {
    const loaded = ctx.store.db.withWrite(db, (conn) => loadPlace(ctx, conn, request, repoProject));
    const kept = loaded.missing ? null : writeBackNote(ctx, db, request.path);
    return loadLines(ctx, request.path, loaded, kept);
  });
}

function runWrite({ path }, ctx) {
  return withStore(ctx, (db) => {
    const rev = ctx.store.db.withWrite(db, (conn) => ctx.store.plan.writeMissingIn(conn, ctx.root, path));
    return `wrote revision ${rev} of the store plan to ${path}\n`;
  });
}

/** A load of a store plan's working file as a draft revision, inside the caller's transaction. */
const loadDraft = (ctx, conn, path) => ctx.store.plan.loadIn(conn, ctx.root, path, 'draft', { now: ctx.now, statusCommand: statusCommandOf(path) });

/**
 * `set` of a key other than status on a store plan: a load of the working file, so a refused load leaves the file as
 * it was, the edit of the file, and a load of the edited file. A failure after the edit puts the file's text back.
 * Returns a line for the draft revisions the loads wrote and one for each status they set.
 */
function setStoreKey(ctx, db, request) {
  const { path } = request;
  let loads = [];
  let edit = null;
  let edited = false;

  try {
    // One transaction, so a fold's write-back of the file cannot land between the read of the file and its write.
    loads = ctx.store.db.withWrite(db, (conn) => {
      refuseHeld(ctx, conn, path, 'set');
      if (!existsSync(path)) throw new Error(`the store plan ${path} has no working file to set ${request.key} in. ${writeHintOf(path)}, then run this again`);
      // A refused key or value throws here, before the first load reads the file's edits as a revision.
      edit = keySetText(request);
      const first = loadDraft(ctx, conn, path);
      writeFileSync(edit.plan.path, edit.next);
      edited = true;
      return [first, loadDraft(ctx, conn, path)];
    });
  } catch (err) {
    if (!edited) throw err;
    writeFileSync(edit.plan.path, edit.plan.text);
    throw new Error(`the store did not load ${path} with ${request.key} set, so the file holds its text from before the set again: ${err.message}`, { cause: err });
  }

  const revs = loads.map((loaded) => loaded.revision).filter((rev) => rev !== null);
  const drafts = revs.length === 0 ? [] : [`wrote the draft revision(s) ${revs.join(', ')}, so the plan's state is draft`];
  return [...drafts, ...loads.flatMap((loaded) => loaded.statuses).map(statusLineOf)];
}

/** `set` under a state root in store mode, on a store plan, a plan file the store does not hold yet or a file plan. */
function runStoreSet(request, ctx) {
  const { PLACES } = ctx.store.plan;
  const { path } = request;

  return withStore(ctx, (db) => {
    const { place } = ctx.store.plan.placeOf(db, ctx.root, path);
    let keyLines = [];
    if (place === PLACES.file) return runSet(request);
    if (place === PLACES.unloaded) {
      throw new Error(`the store holds no store plan for ${path}, whose statuses the store would hold. Load it first with node tools/plan-edit.mjs load "${path}" --repo <repo>, then run this again`);
    }
    if (request.key === STATUS_KEY) {
      ctx.store.db.withWrite(db, (conn) => ctx.store.plan.setStatusIn(conn, ctx.root, path, request.id, request.value, { now: ctx.now }));
    } else {
      keyLines = setStoreKey(ctx, db, request);
    }
    const kept = writeBackNote(ctx, db, path);
    return `${setLine(request, path)}${[...keyLines, ...(kept === null ? [] : [kept])].map((line) => `${line}\n`).join('')}`;
  });
}

/**
 * The store steps of `args` and `refine`: ingest, the fold of the root, its ledger pass and its round pass, with
 * `entries` the entry pass as foldRoot takes it, then the write-back of each store plan, each line to `note`.
 */
function foldArgsRoot(ctx, note, entries = null) {
  // configDir null, so the store steps read the host config folder that the file fold reads.
  noteStoreLines(note, () => ctx.store.fold.foldRoot(ctx.root, { configDir: null, now: ctx.now, entries }));
}

/** Throws unless the store holds the workflow run `wfId` folded, which its end and the fold of `args` give it. */
function checkExpected(ctx, db, wfId) {
  const run = db.prepare('SELECT folded_at FROM workflow_run WHERE wf_id = ?').get(wfId);

  if (run === undefined) {
    throw new Error(`the store of the state root ${ctx.root} holds no workflow run ${wfId}, so --expect fails. The run has not written its record yet, its record names another root or none, or ingest skipped it for a fault or a project no rule resolves, which a line above names`);
  }
  if (run.folded_at === null) throw new Error(`the store of the state root ${ctx.root} holds the workflow run ${wfId} unfolded, since the run has not ended, so --expect fails`);
}

/**
 * The render of the newest revision of the store plan at `path` as a plan, with `rev`, the number of that revision,
 * `planRevisionId`, its revision row, and `planId`, its plan row, or null when `path` names no store plan. `ctx.store`
 * holds the store modules. A busy store throws the busy StoreError, which a backlog hold passes on unchanged.
 */
export function renderedPlan(ctx, conn, path) {
  let render = null;

  try {
    render = ctx.store.plan.renderAt(conn, path);
  } catch (err) {
    throw ctx.store.db.asBusyError(err);
  }
  if (render === null) return null;
  return {
    path, text: render.text, blocks: validate(parseBlocks(render.text), path), rev: render.rev, planRevisionId: render.planRevisionId, planId: render.planId,
  };
}

// What a store plan that a --backlog hold reads is to `args` and plan-pull.mjs, for the message on one a fold holds.
export const HOLDER_ROLE = ', a plan whose block statuses the holds of --backlog read,';

/**
 * The plans of `args` under a store root, refused, loaded and read in the caller's transaction, so a refusal of one
 * path loads none. A store plan with an open hold is refused. Without --fold-only each store plan and each plan file
 * the store does not hold yet is loaded and rendered from its newest revision. Each path that is no store plan and
 * is not loaded is read as a file, which the file fold takes. Returns one { path, file, render, loaded } per path, in order.
 */
function loadArgsPlans(ctx, conn, { flags, foldOnly }, paths) {
  const { PLACES } = ctx.store.plan;
  const placed = paths.map((path) => ({ path, ...ctx.store.plan.placeOf(conn, ctx.root, path) }));
  // --fold-only loads no plan, so a plan file the store does not hold yet takes the file fold there.
  const isLoaded = (p) => !foldOnly && p.place !== PLACES.file;
  const loads = placed.filter(isLoaded);
  const repoOf = (repo) => (repo === undefined ? null : repoProjectOf(ctx, resolve(repo)));
  const explicit = loads.length === 0 ? null : repoOf(flags['--repo']);
  const forFirstLoad = explicit ?? (loads.some((p) => p.place === PLACES.unloaded) ? repoOf(flags['--pack']) : null);

  for (const p of placed.filter((x) => x.place === PLACES.store)) refuseHeld(ctx, conn, p.path, 'args');
  for (const p of loads) {
    if (p.place === PLACES.unloaded) firstLoadOf(ctx, conn, { path: p.path, amended: false }, forFirstLoad);
    else storeLoadOf(ctx, conn, { path: p.path, amended: false, repo: explicit === null ? null : resolve(flags['--repo']) }, explicit, p.project);
  }
  return placed.map((p) => ({
    path: p.path,
    file: isLoaded(p) || p.place === PLACES.store ? null : loadPlan(p.path),
    render: isLoaded(p) ? renderedPlan(ctx, conn, p.path) : null,
    loaded: isLoaded(p),
  }));
}

/**
 * The plans of `args` loaded, the file fold of each file plan, the fold of the --backlog files and the args, null for
 * --fold-only and when there is nothing to build, as { named, folded, backlog, args, holders }, all in the caller's
 * transaction, so a refusal of the file fold, the merge or the pack also loads no plan. The holds of --backlog read a
 * store plan from the store, and `holders` holds the path of each store plan they read.
 */
function storeArgsIn(ctx, conn, request, paths, records, note) {
  const { flags, foldOnly } = request;
  const named = loadArgsPlans(ctx, conn, request, paths);
  const holders = new Set();
  const readStorePlan = (path) => {
    const plan = renderedPlan(ctx, conn, path);
    if (plan !== null) holders.add(path);
    return plan;
  };
  let backlog = [];
  let folded = [];
  let plans = [];
  let added = [];
  let args = null;

  backlog = flags['--backlog'] ? foldBacklog(flags['--backlog'], named, records, note, { choose: !foldOnly, readStorePlan }) : [];
  noteUnnamed(records, [...paths, ...backlog.map((f) => f.path)], note);
  folded = named.map((entry) => (entry.file === null ? null : foldRecords(entry.file, records, note)));
  plans = named.map((entry, i) => folded[i] ?? entry.render);
  added = backlog.filter((f) => f.chosen);
  if (!foldOnly && (plans.length > 0 || added.length > 0)) args = argsOf(plans, added, request, note);
  return { named, folded, backlog, args, holders };
}

/**
 * One note per develop run whose record edits a store plan of `paths` after the plan's file_synced_at, the time the
 * file fold had reached at its first load, and whose workflow run the store lacks, since ingest skipped the run, such
 * as one whose record names another root, so no fold applies its edits. Plan paths compare as heldPlanOf compares them,
 * and a plan that `paths` names twice gets its notes once, under the first path that names it.
 * A block status edit gives no note once the block holds its value or an operator status event after the record's
 * time, such as one the `set` the note names writes, as the fold lets only a later operator event win.
 */
function noteUnfoldedRuns(ctx, db, records, paths, note) {
  const noted = new Set();
  const planIds = new Map();
  const planIdOf = (path) => {
    if (!planIds.has(path)) planIds.set(path, ctx.store.admin.heldPlanOf(db, path)?.plan_id ?? null);
    return planIds.get(path);
  };
  const runHeld = db.prepare('SELECT 1 FROM workflow_run WHERE wf_id = ?');
  const syncedOf = db.prepare('SELECT file_synced_at FROM plan WHERE plan_id = ?');
  const blockOf = db.prepare('SELECT block_id, status FROM block WHERE plan_id = ? AND key = ?');
  const operatorSetSince = db.prepare(`SELECT 1 FROM status_event WHERE subject_table = 'block' AND subject_id = ? AND field = ?
    AND actor = ? AND effective_at > ?`);
  const isSettled = (planId, e, time) => {
    const block = e.key === STATUS_KEY ? blockOf.get(planId, e.id) : undefined;
    if (block === undefined) return false;
    return block.status === e.value || operatorSetSince.get(block.block_id, STATUS_KEY, STORE_OPERATOR, time) !== undefined;
  };

  for (const path of paths) {
    const planId = planIdOf(path);
    if (planId !== null && noted.has(planId)) continue;
    noted.add(planId);
    const synced = planId === null ? null : syncedOf.get(planId).file_synced_at;
    for (const r of records) {
      const edits = planId === null ? [] : r.edits.filter((e) => planIdOf(e.planPath) === planId && !isSettled(planId, e, r.time));
      if (edits.length === 0 || r.time <= (synced ?? 0) || runHeld.get(r.runId) !== undefined) continue;
      note(`run ${r.runId} (${r.path}) holds ${edits.length} status edit(s) of ${path}, which no fold applies, since the store holds no workflow run ${r.runId}. Ingest skips a run whose record names another root or none, and a run with a fault or a project no rule resolves, which a line above names. ${statusCommandOf(path, '<status>')} sets a status by hand\n`);
    }
  }
}

// The reserve_case of a launch that --reserve writes before its run starts.
const RESERVED_CASE = 'reserved';
// The bytes of a reserved launch's key_secret, which the store holds as hex.
const KEY_SECRET_BYTES = 32;
const LAUNCH_NUMBER_RE = /launch-(\d+)$/;
// A full object id of a SHA-1 or a SHA-256 repo.
const COMMIT_ID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

/**
 * The run key of the state folder `stateDir`: the last segment of its resolved path, the folder reserve makes the launch
 * in, since ingest drops a launch parent whose last segment is `.` or `..` and takes the folder of the runId instead.
 */
function runKeyOf(stateDir) {
  return basename(resolve(stateDir));
}

/**
 * Throws for a block id that two rows of `args`, a pass row's member blocks included, hold, since a launch keeps one
 * unit per block id and develop refuses such args.
 */
function refuseSharedIds(args) {
  const firstPath = new Map();

  for (const { id, planPath } of args.plans.flatMap((row) => row.blocks ?? [row])) {
    if (firstPath.has(id)) {
      throw new Error(`the block id ${id} is in ${firstPath.get(id)} and in ${planPath}, and a launch holds one unit per block id, so --reserve reserves nothing. Rename one of the two blocks, or leave one of the two files out`);
    }
    firstPath.set(id, planPath);
  }
}

/**
 * What --reserve under a store root writes, read and refused before any file write: the run key, the command's project
 * key with the content of projects.json, each named store plan with the revision its rows were rendered at, and the
 * resolved repo of --repo, else of --pack, else null, whose HEAD reserveLaunch records, as
 * { runKey, projectKey, projects, storePlans: [{ path, rev }], baseRepo }. The command's project is that of --repo,
 * else the one project of the named store plans, else that of --pack, each repo resolved with the run key as ingest
 * resolves a run's project.
 */
function reservationOf(ctx, db, { flags, stateDir }, named, args) {
  const runKey = runKeyOf(stateDir);
  const storePlans = named.filter((entry) => entry.render !== null)
    .map((entry) => ({ path: entry.path, rev: entry.render.rev, project: ctx.store.plan.placeOf(db, ctx.root, entry.path).project }));
  const planProjects = storePlans.filter((p, i) => storePlans.findIndex((q) => q.project.project_id === p.project.project_id) === i);
  const repoOf = (flag) => (flags[flag] === undefined ? null : repoProjectOf(ctx, resolve(flags[flag]), runKey));
  const baseRepo = flags['--repo'] ?? flags['--pack'];
  let repo = null;
  let projectKey = null;

  refuseSharedIds(args);
  repo = repoOf('--repo') ?? (planProjects.length === 0 ? repoOf('--pack') : null);
  if (repo === null && planProjects.length > 1) {
    const [a, b] = planProjects;
    throw new Error(`the store plans ${a.path} and ${b.path} belong to the projects ${a.project.key} and ${b.project.key}, and one launch reads the plans of one project, so --reserve reserves nothing. Name the plans of one project`);
  }
  projectKey = repo?.key ?? planProjects[0]?.project.key ?? null;
  if (projectKey === null) {
    throw new Error('--reserve writes the launch into the store under a project, and no --repo, no named store plan and no --pack names one. Name the target repo with --repo <repo>');
  }
  refuseOtherProjects(ctx, db, { runKey, projectKey, repo: flags['--repo'], storePlans });
  return {
    runKey, projectKey, projects: repo?.projects ?? {}, storePlans: storePlans.map(({ path, rev }) => ({ path, rev })),
    baseRepo: baseRepo === undefined ? null : resolve(baseRepo),
  };
}

/**
 * Throws when a store plan of `storePlans` ({ path, project }) belongs to another project than `projectKey`, the project
 * of a reserve, or when the store holds the run `runKey` in another project. `repo` is the --repo text or its resolved
 * path, for the message, else undefined or null.
 */
function refuseOtherProjects(ctx, db, { runKey, projectKey, repo, storePlans }) {
  const { folded } = ctx.store.admin;
  const stranger = storePlans.find((p) => folded(p.project.key) !== folded(projectKey));
  let run = undefined;
  let runProjectKey = null;

  // The load of a named store plan refuses a --repo of another project, so only a run rule of the run key, which a load
  // leaves out, gives --repo another project here.
  if (stranger !== undefined) {
    throw new Error(`the run rule of ${join(ctx.root, ctx.store.admin.IMPORT_MAP_FILE)} for the run ${runKey}, which ingest reads before --repo ${repo}, names the project ${projectKey}, and the store plan ${stranger.path} belongs to the project ${stranger.project.key}, so --reserve reserves nothing. Leave --repo out, or change that run rule`);
  }
  run = ctx.store.admin.rowOfKey(db, 'run', 'run_id, project_id', runKey);
  runProjectKey = run === undefined ? null : db.prepare('SELECT key FROM project WHERE project_id = ?').get(run.project_id).key;
  if (runProjectKey !== null && folded(runProjectKey) !== folded(projectKey)) {
    throw new Error(`the store holds the run ${runKey} in the project ${runProjectKey}, and this launch builds the plans of the project ${projectKey}, so --reserve reserves nothing. Reserve in the state folder of a run of the project ${projectKey}`);
  }
}

/**
 * The first store plan of `storePlans` ({ path, rev }) whose newest revision is no longer the one it was read at, since
 * another command wrote one after the read, as { path, rev, newest }, else undefined.
 */
function movedPlanOf(ctx, conn, storePlans) {
  return storePlans.map(({ path, rev }) => ({ path, rev, newest: ctx.store.plan.planStateOf(conn, path)?.rev ?? null }))
    .find((p) => p.newest !== p.rev);
}

/**
 * In the caller's transaction: the run of the reservation's run key when the store lacks it, with `launch.runIdArg`, the
 * launch of `launch.engine` with `launch.baseCommit`, a unit per entry of `launch.units` ({ unitKey, unitKind, blocks })
 * with the unit_block rows ingest writes, and a launch_plan row per entry of `reads` ({ planRevisionId }), the revisions
 * the launch reads.
 */
function writeLaunch(ctx, conn, { runKey, projectKey, projects }, launchDir, { engine, runIdArg, units, baseCommit }, reads) {
  const { now } = ctx;
  const n = Number(LAUNCH_NUMBER_RE.exec(launchDir)[1]);
  const projectId = ctx.store.admin.projectIdOf(conn, projectKey, projects, now);
  const runId = ctx.store.admin.rowOfKey(conn, 'run', 'run_id', runKey)?.run_id
    ?? conn.prepare('INSERT INTO run(project_id, key, run_id_arg, created_at) VALUES (?, ?, ?, ?) RETURNING run_id').get(projectId, runKey, runIdArg, now).run_id;
  const launchId = conn.prepare(`INSERT INTO launch(run_id, n, engine, reserve_case, base_commit, key_secret, reserved_at, launch_dir, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING launch_id`)
    .get(runId, n, engine, RESERVED_CASE, baseCommit, randomBytes(KEY_SECRET_BYTES).toString('hex'), now, canonicalPath(launchDir), now).launch_id;
  const linkRead = conn.prepare(`INSERT INTO launch_plan(launch_id, plan_id, read_revision_id)
    SELECT ?, plan_id, plan_revision_id FROM plan_revision WHERE plan_revision_id = ?`);

  for (const unit of units) ctx.store.admin.unitIdOf(conn, { launchId, projectId, now }, unit);
  for (const read of reads) linkRead.run(launchId, read.planRevisionId);
}

/** The folder reserve made and the kept copies in it, removed after a failed transaction, else a line that says why not. */
function removalOf({ launchDir, kept }) {
  try {
    for (const copy of kept) unlinkSync(copy);
    if (kept.length > 0) rmdirSync(dirname(kept[0]));
    rmdirSync(launchDir);
  } catch (err) {
    return `could not remove the folder (${err.message}), so move it to the trash`;
  }
  return 'removed the folder';
}

/**
 * The commit id that `git rev-parse --verify HEAD` prints for the repo that holds `repo`, else null: for a null `repo`,
 * and when git cannot start, exits non-zero or prints no full object id, since a launch with no base commit still runs.
 */
function baseCommitOf(repo) {
  if (repo === null) return null;
  const r = spawnSync('git', ['-C', repo, 'rev-parse', '--verify', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const printed = r.status === 0 ? r.stdout.trim() : '';
  return COMMIT_ID_RE.test(printed) ? printed : null;
}

/**
 * A reserve under a store root, after the command's file writes: the daily backup, the base commit of
 * `reservation.baseRepo`, the launch folder one past the highest launch of the run's rows and of its folders with a copy
 * of each `launch.keep` path in its kept/ folder, and in one transaction the revisions `readsIn(conn)` gives, as a Map of
 * { planRevisionId, rev } by plan path, and the rows writeLaunch writes for `launch` ({ engine, runIdArg, units, keep }).
 * A failed transaction removes the folder. Returns { launchDir, reads }.
 */
function reserveLaunch(ctx, db, stateDir, reservation, launch, readsIn) {
  let run = undefined;
  let highest = 0;
  let baseCommit = null;
  let reserved = null;
  let reads = null;

  try {
    ctx.store.admin.backupStore(ctx.root, { daily: true, now: ctx.now });
  } catch (err) {
    throw new Error(`the daily backup step of the store, which writes a backup and moves old ones to the trash, failed, so --reserve made no launch folder and wrote no launch: ${err.message}`, { cause: err });
  }
  // Outside the transaction, so the write lock is not held while git runs.
  baseCommit = baseCommitOf(reservation.baseRepo);
  run = ctx.store.admin.rowOfKey(db, 'run', 'run_id', reservation.runKey);
  highest = run === undefined ? 0 : db.prepare('SELECT coalesce(max(n), 0) AS n FROM launch WHERE run_id = ?').get(run.run_id).n;
  reserved = reserve(stateDir, launch.keep, { lowest: highest + 1 });
  try {
    reads = ctx.store.db.withWrite(db, (conn) => {
      const read = readsIn(conn);
      writeLaunch(ctx, conn, reservation, reserved.launchDir, { ...launch, baseCommit }, [...read.values()]);
      return read;
    });
  } catch (err) {
    throw new Error(`the store did not take the launch of the folder ${reserved.launchDir}, so --reserve ${removalOf(reserved)}: ${err.message}`, { cause: err });
  }
  return { launchDir: reserved.launchDir, reads };
}

/**
 * The launch of develop's --reserve: one unit per todo row of `args`, through developUnit, and, as readsIn of
 * reserveLaunch, the approval of each store plan the launch reads, which throws when a store plan's newest revision is
 * no longer the one its rows were rendered at. Returns { args, launchDir }, each store plan row of `args` with the `rev`
 * of the revision its launch reads.
 */
function reserveDevelop(ctx, db, stateDir, args, reservation) {
  const unitArgs = { root: ctx.root, plans: args.plans };
  const launch = {
    engine: ctx.store.runtime.DEVELOP_ENGINE, runIdArg: reservation.runKey, keep: [],
    units: args.plans.filter((row) => row.status === 'todo').map((row) => ctx.store.runtime.developUnit(unitArgs, row.id)),
  };
  const approve = (conn) => {
    const moved = movedPlanOf(ctx, conn, reservation.storePlans);
    if (moved !== undefined) {
      throw new Error(`the store plan ${moved.path} holds the revision ${moved.newest}, and the args were read at its revision ${moved.rev}, since another command wrote a revision after the read. Run args again`);
    }
    return new Map(reservation.storePlans.map(({ path }) => [path, ctx.store.plan.approveIn(conn, ctx.root, path, { now: ctx.now })]));
  };
  const { launchDir, reads } = reserveLaunch(ctx, db, stateDir, reservation, launch, approve);

  const plans = args.plans.map((row) => (row.rev !== undefined && reads.has(row.planPath) ? { ...row, rev: reads.get(row.planPath).rev } : row));
  return { args: { ...args, plans }, launchDir };
}

/**
 * `args` under a state root in store mode: the store steps, the check of --expect, the load of each plan the store
 * holds or takes, the file fold of every other plan and of the --backlog files, the refusals of --reserve, then the
 * write of each changed file plan and backlog file, the entry pass, the launch of --reserve and the write-back of each
 * loaded store plan. A store plan's rows come from the store, each with its `rev`.
 */
function runStoreArgs(request, ctx, note, invokedScript, env) {
  // Input
  const paths = request.paths.map(resolveRoadmap);
  const expect = request.flags['--expect'] ?? null;
  const hintRepo = request.flags['--repo'] ?? request.flags['--pack'] ?? null;
  const toolArgs = toolArgsOf(invokedScript, env);
  let records = [];

  // Process
  foldArgsRoot(ctx, note);
  records = developRecords(defaultConfigDir());
  return withStore(ctx, (db) => {
    let printed = null;
    let launch = {};
    let hint = null;
    if (expect !== null) checkExpected(ctx, db, expect);
    // The refusals of --reserve run in the transaction of the loads, so each one loads none.
    const { named, folded, backlog, args, holders, reservation } = ctx.store.db.withWrite(db, (conn) => {
      const built = storeArgsIn(ctx, conn, request, paths, records, note);
      return { ...built, reservation: request.stateDir === null || built.args === null ? null : reservationOf(ctx, conn, request, built.named, built.args) };
    });
    // After the loads commit and before any file write, since a held plan's store statuses may lack a run's edits.
    for (const path of holders) refuseHeld(ctx, db, path, 'args', HOLDER_ROLE);
    noteUnfoldedRuns(ctx, db, records, [...named.filter((entry) => entry.file === null).map((entry) => entry.path), ...holders], note);

    // Output
    named.forEach((entry, i) => { if (folded[i] !== null && folded[i].text !== entry.file.text) writeFileSync(entry.file.path, folded[i].text); });
    for (const f of backlog) if (f.text !== f.original) writeFileSync(f.path, f.text);
    // After the file writes, so the store holds what this fold wrote, and before the reserve reads the backlog blocks.
    hint = hintProjectOf(ctx, hintRepo === null ? null : resolve(hintRepo));
    noteStoreLines(note, () => ctx.store.fold.entryPass(db, ctx.root, { now: ctx.now, named: paths, hint }));
    if (request.foldOnly) return '';
    if (args === null) throw nothingToBuild(request.flags['--backlog']);
    printed = args;
    if (reservation !== null) {
      const reserved = reserveDevelop(ctx, db, request.stateDir, args, reservation);
      printed = reserved.args;
      launch = { launchDir: reserved.launchDir };
    }
    for (const entry of named.filter((e) => e.loaded)) {
      const kept = writeBackNote(ctx, db, entry.path);
      if (kept !== null) note(`${kept}\n`);
    }
    return `${JSON.stringify({ ...printed, ...toolArgs, ...launch }, null, 2)}\n`;
  });
}

// =============================================================================
// Refine — a pre-launch command of refine, under no state root in store mode and under one
// =============================================================================

const REFINE_FLAGS = ['--reserve', '--repo'];

/** The plan path, the --reserve folder (null for none) and the resolved --repo (null for none) of a `refine` command's arguments. */
function parseRefine(argv) {
  const paths = [];
  const flags = {};
  let stateDir = null;

  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { paths.push(argv[i]); continue; }
    if (!REFINE_FLAGS.includes(argv[i]) || !argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(USAGE);
    flags[argv[i]] = argv[++i];
  }
  if (paths.length !== 1) throw new Error(USAGE);
  stateDir = flags['--reserve'] ?? null;
  if (stateDir !== null && !isAbsolute(stateDir)) {
    throw new Error(`--reserve needs an absolute stateDir, since refine compares launchDir with its own absolute stateDir. Got ${JSON.stringify(stateDir)}.`);
  }
  return { path: resolveRoadmap(paths[0]), stateDir, repo: flags['--repo'] === undefined ? null : resolve(flags['--repo']) };
}

/** The state root in store mode that the plan path and the --reserve folder of `refine` lie under, else null. */
const refineRootOf = ({ path, stateDir }) => oneRootOf([path, ...(stateDir === null ? [] : [stateDir])]);

/** Throws as `plan-block.mjs <plan> --list` fails on `plan` ({ text, blocks }), whose messages name `source`. */
const checkList = (plan, source) => listObject(plan.blocks, source, parseFileKeys(plan.text));

/** refine's args as JSON text: the plan path, the tool args, `launch` ({ launchDir } or {}) and `rev` unless it is null. */
const refineArgsText = (path, toolArgs, launch, rev) => `${JSON.stringify({ planPath: path, ...toolArgs, ...launch, ...(rev === null ? {} : { rev }) }, null, 2)}\n`;

/** `refine` on a plan under no state root in store mode: the checks of `--list`, then with --reserve the launch folder with a copy of the plan. */
function runFileRefine({ path, stateDir }, invokedScript, env) {
  checkList(loadPlan(path), path);
  const launch = stateDir === null ? {} : { launchDir: reserve(stateDir, [path]).launchDir };
  return refineArgsText(path, toolArgsOf(invokedScript, env), launch, null);
}

/**
 * The steps of `refine` under a store root before its reserve, in the caller's transaction: the refusal of a store plan
 * a fold holds, the load of the plan by its place, the write of a store plan's missing working file, and the checks of
 * `--list` on what the launch reads. Returns the store plan as { path, rev, planRevisionId, project } of its newest
 * revision, or null for a plan that no load reads, whose file the checks read.
 */
function refinePlanIn(ctx, conn, { path, repo }) {
  const { PLACES } = ctx.store.plan;
  const { place, project } = ctx.store.plan.placeOf(conn, ctx.root, path);
  let repoProject = null;
  let loaded = null;
  let render = null;

  if (place === PLACES.file) {
    checkList(loadPlan(path), path);
    return null;
  }
  if (place === PLACES.store) refuseHeld(ctx, conn, path, 'refine');
  repoProject = repo === null ? null : repoProjectOf(ctx, repo);
  loaded = place === PLACES.unloaded ? firstLoadOf(ctx, conn, { path, amended: false }, repoProject)
    : storeLoadOf(ctx, conn, { path, amended: false, repo }, repoProject, project);
  // The editor edits the working file, so the launch needs it.
  if (loaded.missing) ctx.store.plan.writeMissingIn(conn, ctx.root, path);
  render = renderedPlan(ctx, conn, path);
  checkList(render, `revision ${render.rev} of ${path}`);
  return { path, rev: render.rev, planRevisionId: render.planRevisionId, project: ctx.store.plan.placeOf(conn, ctx.root, path).project };
}

/**
 * What refine's --reserve under a store root writes, read and refused before the folder is made, as reservationOf gives
 * it, with the resolved --repo or null as its baseRepo. The launch's project is that of --repo, resolved with the run
 * key, else the store plan's, and a plan that no load reads needs --repo.
 */
function refineReservationOf(ctx, db, { path, stateDir, repo }, storePlan) {
  const runKey = runKeyOf(stateDir);
  const repoProject = repo === null ? null : repoProjectOf(ctx, repo, runKey);
  const projectKey = repoProject?.key ?? storePlan?.project.key ?? null;
  const storePlans = storePlan === null ? [] : [storePlan];

  if (projectKey === null) {
    throw new Error(`the store holds no store plan for ${path}, and --reserve writes the launch into the store under the project of --repo, which the command does not name, so --reserve reserves nothing. Name the target repo with --repo <repo>`);
  }
  refuseOtherProjects(ctx, db, { runKey, projectKey, repo, storePlans });
  return { runKey, projectKey, projects: repoProject?.projects ?? {}, storePlans, baseRepo: repo };
}

/**
 * The launch of refine's --reserve: the one unit main, a copy of a plan that no load reads in kept/, and, as readsIn of
 * reserveLaunch, the newest revision of a store plan, which throws when it is no longer the one the checks read.
 * Returns the launch folder.
 */
function reserveRefine(ctx, db, { path, stateDir }, reservation) {
  const { runtime } = ctx.store;
  const launch = {
    engine: runtime.REFINE_ENGINE, runIdArg: runtime.runIdOfKey(runtime.REFINE_ENGINE, reservation.runKey), units: [runtime.mainUnit()],
    keep: reservation.storePlans.length === 0 ? [path] : [],
  };
  const newest = (conn) => {
    const moved = movedPlanOf(ctx, conn, reservation.storePlans);
    if (moved !== undefined) {
      throw new Error(`the store plan ${moved.path} holds the revision ${moved.newest}, and refine read it at its revision ${moved.rev}, since another command wrote a revision after the read. Run refine again`);
    }
    return new Map(reservation.storePlans.map((p) => [p.path, { planRevisionId: p.planRevisionId, rev: p.rev }]));
  };
  return reserveLaunch(ctx, db, stateDir, reservation, launch, newest).launchDir;
}

/**
 * `refine` under a state root in store mode: the store steps, then in one transaction, so a refusal loads nothing, the
 * steps of refinePlanIn and the refusals of --reserve, then the launch of --reserve and the write-back of a store plan.
 */
function runStoreRefine(request, ctx, note, invokedScript, env) {
  // Input
  const { path, stateDir } = request;
  const toolArgs = toolArgsOf(invokedScript, env);

  // Process
  foldArgsRoot(ctx, note, { named: [path], hint: hintProjectOf(ctx, request.repo) });
  return withStore(ctx, (db) => {
    let launch = {};
    const { storePlan, reservation } = ctx.store.db.withWrite(db, (conn) => {
      const plan = refinePlanIn(ctx, conn, request);
      return { storePlan: plan, reservation: stateDir === null ? null : refineReservationOf(ctx, conn, request, plan) };
    });

    // Output
    if (reservation !== null) launch = { launchDir: reserveRefine(ctx, db, request, reservation) };
    if (storePlan !== null) {
      const kept = writeBackNote(ctx, db, path);
      if (kept !== null) note(`${kept}\n`);
    }
    return refineArgsText(path, toolArgs, launch, storePlan?.rev ?? null);
  });
}

function runRefine(argv, note, invokedScript, env, store) {
  const request = parseRefine(argv);
  const root = refineRootOf(request);

  if (root === null) return runFileRefine(request, invokedScript, env);
  if (!store) throw noStoreModules(request.path, root);
  return runStoreRefine(request, { root, store, now: store.now ?? Date.now() }, note, invokedScript, env);
}

const STORE_RUNNERS = { set: runStoreSet, load: runLoad, write: runWrite };

/** The state root in store mode that the paths of an `args`, `set`, `load`, `write` or `refine` command lie under, else null. */
function storeRootOf([command, ...rest]) {
  const [rawPath] = rest;

  if (command === 'args') return argsRootOf(parseArgs(rest));
  if (command === 'refine') return refineRootOf(parseRefine(rest));
  return STORE_COMMANDS.includes(command) && rawPath && !rawPath.startsWith('--') ? rootOf(resolveRoadmap(rawPath)) : null;
}

/** The refusal of `run` called with no store modules for a command under the state root `root`. */
const noStoreModules = (path, root) => new Error(`${path} lies under the state root ${root}, whose plans are in the store, and run got no store modules. Call main(argv), which loads them`);

// =============================================================================
// CLI
// =============================================================================

const toStderr = (line) => process.stderr.write(line);

/**
 * `invokedScript` is the path this tool ran as. The CLI passes argv[1], since Node realpaths the main module, so
 * `blockTool` keeps the spelling of the permission rules the caller wrote (plugin-access.mjs grants both spellings).
 * `env` is the environment whose path decides `toolForm`. `store` is what storeModules() of store-mode.mjs resolved
 * to, which an args, set, load, write or refine under a state root in store mode needs, so a caller without it calls main. A `now`
 * it holds dates every row the command writes apart from a document_body row, which keeps the store's own clock.
 */
export function run(argv, note = toStderr, invokedScript = fileURLToPath(import.meta.url), env = process.env, store = null) {
  const [command, ...rest] = argv;
  if (command === 'move') return runMove(rest);
  if (command === 'args') return runArgs(rest, note, invokedScript, env, store);
  if (command === 'refine') return runRefine(rest, note, invokedScript, env, store);
  if (!STORE_COMMANDS.includes(command)) throw new Error(USAGE);
  const request = STORE_PARSERS[command](rest);
  const root = rootOf(request.path);

  if (root === null) {
    if (command === 'set') return runSet(request);
    throw new Error(`${command} serves a plan of a state root in store mode, and ${request.path} lies under no state root in store mode`);
  }
  if (!store) throw noStoreModules(request.path, root);
  checkMarker(root);
  return STORE_RUNNERS[command](request, { root, store, now: store.now ?? Date.now() });
}

/** What run returns for `argv`, with the store modules loaded only for an args, set, load, write or refine under a state root in store mode. */
export async function main(argv, note = toStderr, invokedScript = fileURLToPath(import.meta.url), env = process.env) {
  const store = storeRootOf(argv) === null ? null : await storeModules();
  return run(argv, note, invokedScript, env, store);
}

// Node resolves the MAIN module through realpath by default, so `import.meta.url` is canonical while argv[1]
// is whatever the caller typed. A raw comparison of the two is false through any link or junction, and the
// process then writes nothing at exit 0, the plausible-looking default this tool forbids. Realpath BOTH
// sides, so it holds under `--preserve-symlinks-main` too.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

// An orphaned plugin copy refuses before any verb, so a stale copy writes no plan. An import runs no check.
// A promise chain, not a top-level await: store-plan.mjs imports this module back, so an await here would never settle.
if (invokedDirectly) {
  Promise.resolve()
    .then(() => {
      const refusal = orphanRefusal(PLUGIN_ROOT);
      if (refusal) throw new Error(refusal);
      return main(process.argv.slice(2), toStderr, process.argv[1]);
    })
    .then(
      (out) => { process.stdout.write(out); },
      (err) => {
        process.stderr.write(`plan-edit: ${err.message}\n`);
        process.exitCode = 1;
      },
    );
}
