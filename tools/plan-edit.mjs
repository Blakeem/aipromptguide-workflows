// tools/plan-edit.mjs — the ONE tool that REWRITES a plan file: upsert one metadata line, move one issue
// entry between blocks, or fold finished develop runs into the plans and print the next launch's args.
// `set` and `move` fold the files they touch first too, so a run's older status edit never lands on top of theirs.
// plan-entry.mjs writes only into a backlog file: it appends an entry, and closed-by inserts one fixed line into an entry.
//
// Why this is a separate file from plan-block.mjs rather than two more subcommands of it. The run-time
// permission rule allowlists every subcommand of the tool it names, by its path or by its bin/ launcher, so a
// write subcommand sharing that file would hand every agent in a run the ability to rewrite the approved plan it
// is building against. This tool is operator-invoked BETWEEN runs and is never given to an agent.
//
//   node tools/plan-edit.mjs set <plan.md|plan-name> <id> <key>=<value>
//   node tools/plan-edit.mjs move <src.md|src-name> <issue-id> <dest.md|dest-name> <block-id>
//   node tools/plan-edit.mjs args [<plan.md|plan-name> ...] [--expect <wf-run-id>] [--backlog <dir>] [--pack <repo> [--loc-cap <n>] | --fold-only] [--reserve <stateDir>]
//
// It parses nothing of its own. plan-block.mjs locates the metadata runs and reports their positions in the
// RAW bytes, so a BOM'd or CRLF file splices without corruption, and the edited text goes back through that
// same validator before anything reaches disk: an unknown key, an illegal enum value, a gate the block's
// mode forbids and a colliding id all throw with the file untouched.
//
// Everything outside the edited span and the folded lines stays byte-identical — a BOM, the line endings, and the
// presence or absence of a trailing newline. A newly appended line inherits the file's dominant line ending.
//
// Exit 0 on success; exit 1 with the reason on stderr and NOTHING written — every failure the grammar can
// see is caught before the first byte reaches disk, and each one names the id, key or value at fault: an
// approved plan is what agents build against, so a half-applied or silently coerced edit is worse than no
// edit at all. The one fault validation cannot pre-empt is an I/O error BETWEEN a cross-file move's two
// writes: the write order leaves the entry duplicated rather than deleted, and the error names the manual
// cut, since a single-file parse never sees a duplicate across two plans. `args` builds and validates every
// file's edited text before writing any, and the `synced:` file key keeps a run from applying twice.
//
// Ordinary Node, not an engine: no harness globals, no deps, `node --check` applies.

import { readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reserve } from './launch.mjs';
import { PLUGIN_ROOT, blockToolPath, orphanRefusal, toolForm } from './plugin-access.mjs';
import { RUN_KEYS, TITLE_SPLIT_RE, listObject, parseBlocks, parseFileKeys, readPlanFile, resolveRoadmap, validate } from './plan-block.mjs';

const USAGE = `usage:
  node tools/plan-edit.mjs set <plan.md|plan-name> <id> <key>=<value>
      upsert ONE metadata line. A plan id targets the block preamble (mode, gate, status,
      test_selector, depends_on, model, effort); an issue id targets that entry's "- key:" run.
      To clear a key, delete its line, since an empty value is refused.
  node tools/plan-edit.mjs move <src.md|src-name> <issue-id> <dest.md|dest-name> <block-id>
      cut one "### [<id>]" entry and append it, verbatim, to the end of a fix-mode block.
      set and move first fold every finished develop run's status edits into the files they touch, as
      args does, then write that fold and their own edit together, so their edit wins.
  node tools/plan-edit.mjs args [<plan.md|plan-name> ...] [--expect <wf-run-id>] [--backlog <dir>]
                            [--pack <repo> [--loc-cap <lines>] | --fold-only] [--reserve <stateDir>]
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
      <repo> is the folder those files are read from, and a path that is no folder is refused.
      A pass runs on the strongest model and the highest effort among its members.
      --fold-only writes the same folds and cuts, sets no done file to todo, and prints nothing.
      --reserve reserves the next launch-<n> folder in the absolute <stateDir> once the args are
      built and written, and adds it to the printed object as launchDir. It reserves nothing when
      the command fails or finds nothing to build, and it refuses --fold-only.
      All-or-nothing: one bad edit in any file writes no file at all.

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

/** A plan file read and fully validated — a file with a structural fault is never edited, only reported. */
function loadPlan(arg) {
  const path = resolveRoadmap(arg);
  const text = readPlanFile(path);
  return { path, text, blocks: validate(parseBlocks(text), path) };
}

const FOLDS_FIRST = '"set" and "move" fold every finished run before their own edit, so nothing was written, and they refuse';

/** The run records `set` and `move` fold. One that cannot be read fails them for every plan, since it may name any. */
function recordsToFold() {
  try {
    return readRunRecords().records;
  } catch (err) {
    throw new Error(`${err.message}. ${FOLDS_FIRST} every plan until each run record can be read, since an unread one may name the plan. Make the edit in a text editor. The next "args" that passes still applies each finished run not folded yet over it`);
  }
}

/**
 * The plan `arg` names with every finished run folded in, as { plan, isFolded }, for a verb whose own edit must land on
 * top of the runs' older ones. `isFolded` is whether the fold changed the text, which is not written here.
 */
function loadFolded(arg, records, note) {
  const read = loadPlan(arg);
  let plan = null;
  try {
    plan = foldRecords(read, records, note);
  } catch (err) {
    throw new Error(`${err.message}. ${FOLDS_FIRST} ${read.path} until that is done. Make those changes in a text editor`);
  }
  return { plan, isFolded: plan.text !== read.text };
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
  // Here and not in checkOneLine, which also checks a run record's edits: an editor that strips trailing white
  // space would turn the written "<key>: " into a line the parser refuses.
  if (!value.trim()) throw new Error(`the value of "${key}" is empty. To clear a key, delete its line from the file`);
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
function withKeySet(plan, id, key, value) {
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
function withKeyRemoved(plan, id, key) {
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

function runSet(argv, note) {
  // Input
  if (argv.length !== 3) throw new Error(USAGE);
  const [rawPath, id, assignment] = argv;
  const { key, value } = splitAssignment(assignment);
  const records = recordsToFold();
  const notes = [];

  // Process
  const { plan } = loadFolded(rawPath, records, (line) => notes.push(line));
  const next = withKeySet(plan, id, key, value);
  // The grammar decides what is legal, not a second copy of it here: the edited text goes back through the
  // parser that reported the positions, so an unknown key, an illegal enum and a gate the block's mode
  // forbids each throw before the write rather than being discovered by the next run.
  validate(parseBlocks(next), plan.path);

  // Output: the fold's notes say "applied", so they print only once nothing but the write can fail.
  for (const line of notes) note(line);
  writeFileSync(plan.path, next);
  return `set ${key} on ${id} in ${plan.path}\n`;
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

function runMove(argv, note) {
  // Input
  if (argv.length !== 4) throw new Error(USAGE);
  const [srcArg, issueId, destArg, blockId] = argv;
  const records = recordsToFold();
  const notes = [];
  const hold = (line) => notes.push(line);

  // Process
  const { plan: src, isFolded } = loadFolded(srcArg, records, hold);
  const oneFile = sameFile(src.path, resolveRoadmap(destArg));
  const dest = oneFile ? src : loadFolded(destArg, records, hold).plan;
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
  // deleting it. No parse catches a duplicate across two files, so the error names the manual cut. A source whose
  // fold was not written yet takes it first, since a later fold fails on an edit of an entry that is gone.
  const foldFirst = isFolded ? `run "args ${src.path} --fold-only", which writes the finished runs' statuses into it, then ` : '';
  for (const line of notes) note(line);
  if (!oneFile) writeFileSync(dest.path, nextDest);
  try {
    writeFileSync(src.path, nextSrc);
  } catch (err) {
    if (oneFile) throw err;
    throw new Error(`${dest.path} already holds ${issueId}, but cutting it from ${src.path} failed (${err.message}) — ${foldFirst}delete the "### [${issueId}]" entry from ${src.path} by hand, or the issue exists in both plans`);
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

/** The Claude Code config folder and every develop run record under it, as { configDir, records }. */
function readRunRecords() {
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  return { configDir, records: findRunRecords(configDir).map(readRunRecord).filter(Boolean) };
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
function namesPlan(text, planPath) {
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
 * `expectPulled`, so a run never edits an entry its block did not mark, and an agent's wrong id, which the engine cannot
 * check against the file, fails no fold. An edit that carries `expectNoOpen` applies only to a `todo` block that holds no
 * open entry, since the run that wrote it could not see the file's other entries.
 * Returns the plan and the count of edits applied.
 */
function applyEdits(plan, edits, source, note) {
  let next = plan;
  let applied = 0;
  for (const { id, key, value, expectPulled, expectNoOpen } of edits) {
    const removes = value === null;
    try {
      if (!removes) checkOneLine(key, value);
      if (expectPulled !== undefined && !everyId(next.blocks).includes(id)) {
        note(`${source} leaves the ${key} line of ${id} in ${plan.path} as it is, since the file holds no entry "${id}"\n`);
        continue;
      }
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
function foldRecords(plan, records, note) {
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
 */
function mergeArgs(plans, backlog = []) {
  const headOf = (p) => {
    const head = listObject(p.blocks, p.path, parseFileKeys(p.text));
    const blocks = head.blocks.map((row, i) => (row.mode === 'fix' ? { ...row, issues: p.blocks[i].issues.map((e) => e.id), continues: continuesPark(p.blocks[i]) } : row));
    return { path: p.path, ...head, blocks };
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
  const plansRows = [...heads, ...added].flatMap((h) => h.blocks.map((b) => ({ ...b, planPath: h.path })));
  return { goal: first.goal, ordered: first.ordered, suite: first.suite, sweep: first.sweep, plans: plansRows };
}

// =============================================================================
// --backlog — the project's ready backlog files join the plan set
// =============================================================================

export const keyOf = (entry, key) => entry.keys.find((k) => k.key === key)?.value;
const blockStatus = (block) => block.preamble.values.status ?? 'todo';
const BACKLOG_STATUSES = ['todo', 'done'];
/** A `- file:` value without its line suffix: a `:<line>` or `:<first>-<last>`, or a comma-separated list of them, such as `:10, 40-52`. */
export const withoutLine = (fileRef) => fileRef.replace(/:\d+(?:-\d+)?(?:,[ \t]*:?\d+(?:-\d+)?)*$/, '');
/** The repo path an entry's `- file:` line names, without its line suffix, or '' when it names none. */
export const entryPath = (entry) => withoutLine(keyOf(entry, 'file') ?? '');
/** A repo path as an entry's "- file:" line spells it: forward slashes, no leading "./". */
export const repoPath = (path) => path.trim().replace(/\\/g, '/').replace(/^\.\//, '');
/**
 * Whether `path`, a `repoPath` with its line suffix dropped, can match an entry's file, which is one path relative to the
 * repo root. A line number left in it marks a second place in the value. A comma marks none, since a file name may hold one.
 */
export const isOneRepoPath = (path) => path !== '' && !/^(?:[A-Za-z]:)?\//.test(path) && !/:\d/.test(path);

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
const WRITER_TITLE = /^backlog from block ([a-z0-9]+(?:-[a-z0-9]+)*) of run (.+)$/;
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

/**
 * The block's status with every record folded into its plan in memory, or null when its plan file or its block is
 * gone. A plan that exists but fails to load or to fold its records throws, since its status is unknown and releasing
 * what it holds could build that early.
 */
function heldStatus({ planPath, id }, records, note, { role, held, unknown }) {
  let plan = null;
  try {
    plan = loadPlan(planPath);
  } catch (err) {
    if (!err.message.startsWith('no such plan file:')) {
      throw new Error(`cannot load ${planPath}, which holds ${id}, ${role} (${err.message}). Its status decides whether ${held} is held back, so fix the plan file and run again`);
    }
    note(`cannot read ${planPath}, which holds ${id} (${err.message}), so ${unknown}\n`);
    return null;
  }
  let block = null;
  try {
    block = foldRecords(plan, records, () => {}).blocks.find((b) => b.id === id);
  } catch (err) {
    throw new Error(`cannot fold the run records into ${planPath}, which holds ${id}, ${role} (${err.message}). Its status decides whether ${held} is held back, so fix the plan file or the record and run again`);
  }
  if (!block) note(`${planPath} no longer holds ${id}, so ${unknown}\n`);
  return block ? blockStatus(block) : null;
}

/** The first writer block of `plan`'s blocks, a file of `backlogDir`, that is not finished, as { planPath, id, status }, or null. */
function unfinishedWriter(plan, backlogDir, records, note) {
  for (const block of plan.blocks) {
    const [, blockId, developRunId] = block.title.match(WRITER_TITLE) ?? [];
    if (!blockId) continue;
    for (const writer of writerBlocks(records, backlogDir, developRunId, blockId)) {
      const status = heldStatus(writer, records, note, WRITER_HOLD);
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
function releaseParked(plan, backlogDir, records, note) {
  const cuts = [];
  const statusOf = new Map();
  const released = (holder) => {
    const key = `${holder.planPath}\u0000${holder.id}`;
    if (!statusOf.has(key)) statusOf.set(key, heldStatus(holder, records, note, PARKED_HOLD));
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
 * holds none. One that exists but fails to read, validate or fold throws, since its blocked blocks are unknown.
 */
function blockedBlocks(backlogDir, given, records) {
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
      plan = foldRecords(loadPlan(planPath), records, () => {});
    } catch (err) {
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
 * not looked up.
 */
export function foldBacklog(dir, given, records, note, { choose = true } = {}) {
  const taken = new Set(given.map((p) => fileKey(p.path)));
  const judged = [];
  for (const path of backlogPaths(dir, note)) {
    if (taken.has(fileKey(path))) continue;
    const plan = loadPlan(path);
    const holdsActionable = plan.blocks.some((b) => BACKLOG_STATUSES.includes(blockStatus(b)) && b.issues.some((e) => keyOf(e, 'decision') === 'ACTIONABLE'));
    if (!holdsActionable) continue;
    const folded = releaseParked(foldRecords(plan, records, note), dir, records, note);
    for (const block of choose ? folded.blocks.filter((b) => BACKLOG_STATUSES.includes(blockStatus(b))) : []) {
      for (const entry of block.issues.filter((e) => isUnfilledActionable(e, block))) {
        note(`left out ${path}: entry ${entry.id} still holds the placeholder "${PLACEHOLDER}" that plan-entry.mjs wrote, so its writer stopped before it filled the entry or is still filling it. Once the block that wrote the file is done, skip or backlogged, fill its title, **What:** and **Fix:**, or delete the entry\n`);
      }
    }
    const buildable = choose && folded.blocks.some(isBacklogBlock);
    const writer = buildable ? unfinishedWriter(folded, dir, records, note) : null;
    if (writer) note(heldBackNote(path, writer));
    judged.push({ path, plan, folded, open: buildable && !writer });
  }
  // Looked up once every file's own holds are read, and only when a file may still build.
  const blocked = judged.some((j) => j.open) ? blockedBlocks(dir, given, records) : [];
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

function runArgs(argv, note, invokedScript, env) {
  // Input — each flag takes the argument after it
  const flags = {};
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { paths.push(argv[i]); continue; }
    if (argv[i] === '--fold-only') { flags[argv[i]] = true; continue; }
    const isKnown = ['--expect', '--backlog', '--pack', '--loc-cap', '--reserve'].includes(argv[i]);
    if (!isKnown || !argv[i + 1] || argv[i + 1].startsWith('--') || Object.hasOwn(flags, argv[i])) throw new Error(USAGE);
    flags[argv[i]] = argv[++i];
  }
  const cap = flags['--loc-cap'] === undefined ? DEFAULT_LOC_CAP : Number(flags['--loc-cap']);
  const foldOnly = flags['--fold-only'] === true;
  const stateDir = flags['--reserve'] ?? null;
  const packRepo = flags['--pack'] ?? null;
  if ((!paths.length && !flags['--backlog']) || !Number.isInteger(cap) || cap < 1 || (flags['--loc-cap'] && packRepo === null)) throw new Error(USAGE);
  if (foldOnly && (packRepo !== null || stateDir !== null)) throw new Error(USAGE);
  // Checked before any write, so a bad flag value leaves every plan file and the stateDir untouched.
  if (stateDir !== null && !isAbsolute(stateDir)) {
    throw new Error(`--reserve needs an absolute stateDir, since develop compares launchDir with its own absolute stateDir. Got ${JSON.stringify(stateDir)}.`);
  }
  if (packRepo !== null && !statSync(packRepo, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`--pack needs the folder of the repo its blocks change, since it reads each file's line count there. Got ${JSON.stringify(packRepo)}, which is no existing folder.`);
  }
  const expect = flags['--expect'] ?? null;
  const { configDir, records } = readRunRecords();
  const plans = paths.map(loadPlan);
  const toolArgs = { blockTool: blockToolPath(invokedScript), toolForm: toolForm(PLUGIN_ROOT, env) };

  // Process — every file is folded in memory first, so a fault in the LAST file still writes none.
  if (expect && !records.some((r) => r.runId === expect)) {
    throw new Error(`no develop run record for ${expect} under ${join(configDir, 'projects')} — the run is still going, or Claude Code moved its run records (update findRunRecords in tools/plan-edit.mjs)`);
  }
  const backlog = flags['--backlog'] ? foldBacklog(flags['--backlog'], plans, records, note, { choose: !foldOnly }) : [];
  const known = [...plans, ...backlog];
  for (const r of records) {
    const unnamed = r.unread.filter((item) => !known.some((p) => namesPlan(item.text, p.path)));
    for (const [kind, label] of Object.entries(UNREAD_KINDS)) {
      const items = unnamed.filter((item) => item.kind === kind);
      const texts = kind === 'edit' ? `: ${items.map((item) => item.text).join(', ')}` : '';
      if (items.length) note(`skipped ${items.length} ${label} in run ${r.runId} (${r.path}), since their text names no plan given here${texts}\n`);
    }
  }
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
    throw new Error(`no backlog file in ${flags['--backlog']} is todo or done and holds an entry with decision ACTIONABLE, status open and no pulled line or held Parked with line, and no ACTIONABLE entry with status needs-attention or an unfilled placeholder, with the block that wrote it done, skip or backlogged, and no ready entry whose file a blocked or parked block names, so there is nothing to build`);
  }
  const merged = mergeArgs(folded, added);
  if (flags['--backlog'] && merged.ordered) throw new Error('--backlog adds fix files that build unordered, so it needs a plan set with ordered: false');
  const args = packRepo === null ? merged : packPasses(merged, [...folded, ...added], packRepo, cap, note);

  // Output
  flush();
  // Reserved last, so a run that prints no args leaves no launch folder behind.
  const launch = stateDir === null ? {} : { launchDir: reserve(stateDir).launchDir };
  return `${JSON.stringify({ ...args, ...toolArgs, ...launch }, null, 2)}\n`;
}

// =============================================================================
// CLI
// =============================================================================

const toStderr = (line) => process.stderr.write(line);

/**
 * `invokedScript` is the path this tool ran as. The CLI passes argv[1], since Node realpaths the main module, so
 * `blockTool` keeps the spelling of the permission rules the caller wrote (plugin-access.mjs grants both spellings).
 * `env` is the environment whose path decides `toolForm`.
 */
export function run(argv, note = toStderr, invokedScript = fileURLToPath(import.meta.url), env = process.env) {
  const [command, ...rest] = argv;
  if (command === 'set') return runSet(rest, note);
  if (command === 'move') return runMove(rest, note);
  if (command === 'args') return runArgs(rest, note, invokedScript, env);
  throw new Error(USAGE);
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
if (invokedDirectly) {
  try {
    const refusal = orphanRefusal(PLUGIN_ROOT);
    if (refusal) throw new Error(refusal);
    process.stdout.write(run(process.argv.slice(2), toStderr, process.argv[1]));
  } catch (err) {
    process.stderr.write(`plan-edit: ${err.message}\n`);
    process.exit(1);
  }
}
