// tools/plan-entry.mjs: the backlog entry tool a develop agent runs at run time, and the only copy of a backlog
// file's header and entry shape. It reads and checks each file by plan-block's grammar.
//
//   node tools/plan-entry.mjs new --file <backlog.md> --block <id> --run <runId> --file-ref <path:line> --category <c>
//        --size <s> --decision <d> [--severity <s>] [--branch <b>] [--origin <o>] [--ledger <path>] [--amended <paths>]
//        [--parked-with <block id>]
//   node tools/plan-entry.mjs check <backlog.md>
//   node tools/plan-entry.mjs list --dir <backlog dir> --path <path>
//   node tools/plan-entry.mjs closed-by --dir <backlog dir> --entry <entry id> --block <id> --round <n> --run <runId>
//
// It is a separate file from plan-edit.mjs because the run-time allowlist rule covers every subcommand of the
// tool it names, by its path or by its bin/ launcher, and plan-edit.mjs rewrites approved plans. This file
// writes only into a backlog file: `new` appends an entry, and `closed-by` inserts one fixed line into an entry.
// tools/CLAUDE.md holds the contract.

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fenceState, KEBAB_RE, listObject, parseBlocks, parseFileKeys, RUN_KEYS, utf8Text, validate } from './plan-block.mjs';
import { backlogFilePaths, dominantEol, entryPath, isOneRepoPath, isPlaceholderLine, keyOf, PLACEHOLDER, repoPath, withoutLine } from './plan-edit.mjs';

// The backlog writers set only these, a narrower set than the issue grammar's, which debug's files also use.
const SIZES = ['trivial', 'small', 'medium', 'large'];
const DECISIONS = ['ACTIONABLE', 'NEEDS_USER'];
// Each entry flag of `new`, in the order its issue key line sits in the entry.
const ENTRY_FLAGS = [
  { flag: '--file-ref', key: 'file', required: true },
  { flag: '--severity', key: 'severity', legal: RUN_KEYS.issue.keys.severity },
  { flag: '--category', key: 'category', required: true },
  { flag: '--size', key: 'size', required: true, legal: SIZES },
  { flag: '--decision', key: 'decision', required: true, legal: DECISIONS },
  { flag: '--branch', key: 'branch' },
  { flag: '--origin', key: 'origin' },
  { flag: '--ledger', key: 'ledger' },
  { flag: '--amended', key: 'amended' },
];
const FILE_FLAGS = ['--file', '--block', '--run'];
const NEW_FLAGS = [...FILE_FLAGS, ...ENTRY_FLAGS.map((f) => f.flag), '--parked-with'];
const NEW_REQUIRED = [...FILE_FLAGS, ...ENTRY_FLAGS.filter((f) => f.required).map((f) => f.flag)];
const LIST_FLAGS = ['--dir', '--path'];
const CLOSED_BY_FLAGS = ['--dir', '--entry', '--block', '--round', '--run'];

// A park entry records a parked block's own work, so it is never an earlier record of what an agent finds.
const UNFINISHED = 'unfinished';
// The statuses list puts first. args --backlog reads a missing status as open.
const OPEN_STATUSES = ['open', 'needs-attention'];
const LIST_RULE = 'rule: write no new entry when an entry above whose status is open or needs-attention already holds what you record. '
  + 'When only a fixed or stale entry above holds it, write the entry and name that entry\'s id in its **What:**, since what it held is back in the code.';

/** The line that holds an entry until block `blockId` is done or skip. plan-edit.mjs reads it by PARKED_WITH, which a test pins. */
export const parkedWithLine = (blockId) => `**Parked with:** block ${blockId}. Hold this entry until that block is done or skip.`;
/** The line that marks an entry fixed by a round of a block. The develop guide's backlog steps read it, so a test pins its wording. */
export const closedByLine = (blockId, round, runId) => `**Closed by:** block ${blockId} r${round} of run ${runId}. Confirm before the entry is built that the accepted baseline holds the fix.`;

const USAGE = `usage:
  node tools/plan-entry.mjs new --file <backlog.md> --block <id> --run <runId> --file-ref <path:line>
      --category <category> --size <${SIZES.join('|')}> --decision <${DECISIONS.join('|')}>
      [--severity <${RUN_KEYS.issue.keys.severity.join('|')}>] [--branch <b>] [--origin <o>] [--ledger <path>] [--amended <paths>]
      [--parked-with <block id>]
      append an entry with the next free id "<file name>-<n>" to the backlog file, writing the file's header
      first when the file is missing or blank. Print the id on the first line and what to do next on the
      second. The title, **What:** and **Fix:** hold "${PLACEHOLDER}" for the agent to replace. With
      --parked-with, this line follows the **Fix:** line:
      ${parkedWithLine('<block id>')}
      --file-ref and list's --path take one path relative to the repo root, with at most one line suffix,
      such as src/a.js:12 or src/a.js:12-20. A --file-ref of category ${UNFINISHED} may be any path.
  node tools/plan-entry.mjs check <backlog.md>
      report the file's first grammar error and each placeholder left in place, or print "ok: <file>".
      A file that is no UTF-8 text is refused.
  node tools/plan-entry.mjs list --dir <backlog dir> --path <path>
      write nothing, and print one line "<id> (<status>) <file value> <title>" for each entry of the folder's
      backlog files whose file is <path>, a line suffix ignored on both sides: open and needs-attention entries
      first, then fixed and stale ones, then the rule for a new entry. With no such entry, or no folder, print
      "no entry names <path>". An entry of category ${UNFINISHED} is never listed, and a "note:" line names each
      file that is no backlog file.
  node tools/plan-entry.mjs closed-by --dir <backlog dir> --entry <entry id> --block <id> --round <n> --run <runId>
      insert this line after the last line of the entry's **Fix:** text and change no other byte:
      ${closedByLine('<id>', '<n>', '<runId>')}
      Print "closed-by: <entry id> in <file>". An entry that already holds that line is left as it is.
  Exit 0 on success. Exit 1 with the reason on stderr and nothing written.`;

// =============================================================================
// Text: pure functions over a file's content.
// =============================================================================

const fileIdOf = (path) => basename(path).replace(/\.md$/i, '');

/** The file's header, as develop's backlog writers name a block and a run. */
const headerOf = (fileId, blockId, runId, eol) => [
  `## Plan: ${fileId} - backlog from block ${blockId} of run ${runId}`, 'mode: fix', 'gate: green', 'status: todo', '', '',
].join(eol);

/** The entry skeleton: the heading, the key lines in grammar order, the two placeholder body lines and an optional hold line. */
const entryOf = (id, values, parkedWith, eol) => [
  `### [${id}] ${PLACEHOLDER}`,
  `- id: ${id}`,
  '- status: open',
  ...ENTRY_FLAGS.filter((f) => values[f.key] !== undefined).map((f) => `- ${f.key}: ${values[f.key]}`),
  `**What:** ${PLACEHOLDER}`,
  `**Fix:** ${PLACEHOLDER}`,
  ...(parkedWith ? [parkedWithLine(parkedWith)] : []),
  '',
].join(eol);

/** What goes between the file's last byte and a new entry, so the entry starts after one blank line. */
function separatorOf(text, eol) {
  if (!text.endsWith('\n')) return eol + eol;
  return /(?:^|\n)[ \t]*\r?\n$/.test(text) ? '' : eol;
}

/**
 * The file's one block, parsed and validated, or an error that says why the file is no backlog file. A header
 * with no entry yet skips the control-object check, which refuses a todo fix block with no entry.
 */
function backlogBlock(text, path, fileId, { complete = true } = {}) {
  parseFileKeys(text);
  const blocks = validate(parseBlocks(text), path);
  if (complete) listObject(blocks, path);
  const [block] = blocks;
  if (blocks.length !== 1 || block.mode !== 'fix' || block.id !== fileId) {
    throw new Error(`${path} is not a backlog file: one fix-mode block "## Plan: ${fileId}" is what a backlog file holds, and it holds ${blocks.map((b) => `"${b.id}" (mode ${b.mode})`).join(', ')}`);
  }
  return block;
}

/** The next free entry id: one past the highest <n> of the file's "<file name>-<n>" ids. */
function nextId(block, fileId) {
  const prefix = `${fileId}-`;
  const numbers = block.issues
    .map((entry) => entry.id)
    .filter((id) => id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length)))
    .map((id) => Number(id.slice(prefix.length)));
  return `${prefix}${Math.max(0, ...numbers) + 1}`;
}

/** The file's text with the entry appended, and a skip status set to todo, since a backlog build takes only todo and done files. */
export function appendEntry(text, path, { blockId, runId, values, parkedWith = '' }) {
  // Input
  const fileId = fileIdOf(path);
  const eol = dominantEol(text);
  const blank = !text.trim();
  const base = blank ? headerOf(fileId, blockId, runId, eol) : text;
  const block = backlogBlock(base, path, fileId, { complete: false });
  const status = block.preamble.keys.find((k) => k.key === 'status');
  const id = nextId(block, fileId);

  // Process
  const reopened = status?.value === 'skip' ? base.slice(0, status.valueStart) + 'todo' + base.slice(status.valueEnd) : base;
  const next = reopened + separatorOf(reopened, eol) + entryOf(id, values, parkedWith, eol);
  // The appended text goes back through the parser, so a value the grammar refuses never reaches disk.
  const entry = backlogBlock(next, path, fileId).issues.find((e) => e.id === id);
  const lost = ENTRY_FLAGS.filter((f) => values[f.key] !== undefined && entry?.values[f.key] !== values[f.key]);
  if (!entry || lost.length) {
    throw new Error(`the entry ${id} would not read back from ${path}${lost.length ? ` (${lost.map((f) => f.flag).join(', ')})` : ''}, so nothing was written`);
  }

  // Output
  return { id, text: next };
}

/** The file's problems: its first grammar error, then each placeholder left in place, by line and entry. */
function checkText(text, path) {
  const problems = [];
  try {
    backlogBlock(text, path, fileIdOf(path));
  } catch (err) {
    problems.push(`grammar: ${err.message}`);
  }
  let entryId = '';
  text.split('\n').forEach((line, i) => {
    const heading = line.match(/^###[ \t]+\[([^\]]*)\]/);
    if (heading) entryId = heading[1].trim();
    if (isPlaceholderLine(line)) problems.push(`placeholder on line ${i + 1}${entryId ? ` of entry ${entryId}` : ''}: "${line.trim().slice(0, 80)}"`);
  });
  return problems;
}

/**
 * The listed lines for each entry of `files` ({ path, bytes }) whose `- file:` path is `path`, open ones first, and a
 * note for each file that is no backlog file. Both paths drop a line suffix and read as `args --backlog` reads them.
 */
function entriesNaming(files, path) {
  // Input
  const wanted = repoPath(withoutLine(path));
  const found = [];
  const notes = [];

  // Process
  for (const file of files) {
    let block = null;
    try {
      block = backlogBlock(utf8Text(file.bytes, file.path), file.path, fileIdOf(file.path), { complete: false });
    } catch (err) {
      notes.push(`note: skipped ${file.path}: ${err.message.split('\n')[0]}`);
      continue;
    }
    for (const entry of block.issues) {
      if (keyOf(entry, 'category') === UNFINISHED || repoPath(entryPath(entry)) !== wanted) continue;
      found.push({ entry, status: keyOf(entry, 'status') ?? 'open' });
    }
  }
  const isOpen = ({ status }) => OPEN_STATUSES.includes(status);
  const ordered = [...found.filter(isOpen), ...found.filter((f) => !isOpen(f))];

  // Output
  return { lines: ordered.map(({ entry, status }) => `${entry.id} (${status}) ${keyOf(entry, 'file')} ${entry.title}`.trimEnd()), notes };
}

/** The position in `text` where the line that holds `from` ends, before its line ending. */
function lineEnd(text, from) {
  const newline = text.indexOf('\n', from);
  const stop = newline === -1 ? text.length : newline;
  return stop > from && text[stop - 1] === '\r' ? stop - 1 : stop;
}

const endsFixText = (line) => !line.trim() || line.startsWith('#') || line.startsWith('**');

/**
 * The position in `span` where its **Fix:** text ends, or -1 when no **Fix:** line sits at column 0 outside a fenced
 * code block. The text is the **Fix:** line and each line after it before the first blank line, heading or line that
 * starts with `**`, and a fenced code block in it counts whole, as plan-block reads a fence.
 */
function fixTextEnd(span) {
  let end = -1;
  let fence = '';
  for (let start = 0; start < span.length;) {
    const stop = lineEnd(span, start);
    const line = span.slice(start, stop);
    const was = fence;
    fence = fenceState(line, fence);
    const fenced = Boolean(was || fence);
    if (end === -1) {
      if (!fenced && line.startsWith('**Fix:**')) end = stop;
    } else if (fenced || !endsFixText(line)) {
      end = stop;
    } else {
      break;
    }
    start = span.indexOf('\n', stop) + 1 || span.length;
  }
  return end;
}

/**
 * The file's text with `line` inserted after the last line of the entry's **Fix:** text in the file's dominant line
 * ending, or null when the entry already holds that line.
 */
function insertClosedBy(text, path, entryId, line) {
  // Input
  const block = backlogBlock(text, path, fileIdOf(path), { complete: false });
  const entry = block.issues.find((e) => e.id === entryId);
  const span = text.slice(entry.start, entry.end);
  const fixEnd = fixTextEnd(span);

  // Process
  if (span.split(/\r?\n/).includes(line)) return null;
  if (fixEnd === -1) throw new Error(`the entry ${entryId} in ${path} holds no **Fix:** line at column 0 outside a fenced code block, so the closed-by line has no place`);
  const at = entry.start + fixEnd;

  // Output
  return text.slice(0, at) + dominantEol(text) + line + text.slice(at);
}

// =============================================================================
// CLI: every read and write happens here.
// =============================================================================

/** Each flag's value, refused when a flag is not `known`, repeated, valueless, followed by a flag, blank or more than one line, or a `required` flag is missing. */
function flagValues(argv, known, required) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (!known.includes(flag) || value === undefined || value.startsWith('--') || Object.hasOwn(flags, flag)) throw new Error(USAGE);
    if (!value.trim() || /[\r\n]/.test(value)) throw new Error(`${flag} takes one non-blank line, got ${JSON.stringify(value)}`);
    flags[flag] = value.trim();
  }
  const missing = required.filter((f) => !Object.hasOwn(flags, f));
  if (missing.length) throw new Error(`missing ${missing.join(', ')}\n${USAGE}`);
  return flags;
}

/** The block id `flag` gives, refused unless it is a kebab slug, since plan-edit.mjs reads a block id from a header or a hold line only as one. */
function blockIdOf(flags, flag) {
  if (!KEBAB_RE.test(flags[flag])) throw new Error(`${flag} takes a block id, a kebab slug (a-z, 0-9, single hyphens), got "${flags[flag]}"`);
  return flags[flag];
}

/** Refuses the `value` of `flag` unless the backlog's readers can match it, since another form would be stored or searched and never found. */
function checkRepoPath(flag, value) {
  if (!isOneRepoPath(repoPath(withoutLine(value)))) {
    throw new Error(`${flag} takes a repo path, got "${value}". Give one path relative to the repo root with at most one line suffix, such as src/a.js:12 or src/a.js:12-20`);
  }
}

/** The files args --backlog reads, as { path, bytes, text }, or null when the folder does not exist. */
const readBacklogFolder = (dir) => backlogFilePaths(dir)?.map((path) => {
  const bytes = readFileSync(path);
  return { path, bytes, text: bytes.toString('utf8') };
}) ?? null;

function runNew(argv) {
  // Input
  const flags = flagValues(argv, NEW_FLAGS, NEW_REQUIRED);
  for (const { flag, legal } of ENTRY_FLAGS) {
    if (legal && Object.hasOwn(flags, flag) && !legal.includes(flags[flag])) throw new Error(`${flag} takes ${legal.join(' | ')}, got "${flags[flag]}"`);
  }
  const path = flags['--file'];
  if (!/\.md$/i.test(path)) throw new Error(`--file names a backlog file, which ends .md, got "${path}"`);
  const blockId = blockIdOf(flags, '--block');
  const parkedWith = Object.hasOwn(flags, '--parked-with') ? blockIdOf(flags, '--parked-with') : '';
  // A park with no commit names its plan file, which sits outside the repo, and list leaves that category out.
  if (flags['--category'] !== UNFINISHED) checkRepoPath('--file-ref', flags['--file-ref']);
  const text = existsSync(path) ? utf8Text(readFileSync(path), path) : '';
  const values = Object.fromEntries(ENTRY_FLAGS.filter((f) => Object.hasOwn(flags, f.flag)).map((f) => [f.key, flags[f.flag]]));

  // Process
  const { id, text: next } = appendEntry(text, path, { blockId, runId: flags['--run'], values, parkedWith });

  // Output
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, next);
  return `${id}\nAppended the entry ${id} to ${path}. Read the file, replace the entry's title and each "${PLACEHOLDER}" in it with the Edit tool, then run this tool's check verb on the file.\n`;
}

function runCheck(argv) {
  const [path, ...rest] = argv;
  if (!path || rest.length) throw new Error(USAGE);
  if (!existsSync(path)) throw new Error(`no backlog file at ${path}`);
  const problems = checkText(utf8Text(readFileSync(path), path), path);
  if (problems.length) throw new Error(`${path} has ${problems.length} problem(s):\n${problems.join('\n')}`);
  return `ok: ${path}\n`;
}

function runList(argv) {
  // Input
  const flags = flagValues(argv, LIST_FLAGS, LIST_FLAGS);
  const path = flags['--path'];
  checkRepoPath('--path', path);
  const files = readBacklogFolder(flags['--dir']) ?? [];

  // Process
  const { lines, notes } = entriesNaming(files, path);

  // Output
  const listed = lines.length ? [...lines, LIST_RULE] : [`no entry names ${path}`];
  return `${[...listed, ...notes].join('\n')}\n`;
}

function runClosedBy(argv) {
  // Input
  const flags = flagValues(argv, CLOSED_BY_FLAGS, CLOSED_BY_FLAGS);
  const blockId = blockIdOf(flags, '--block');
  const round = flags['--round'];
  if (!/^[1-9]\d*$/.test(round)) throw new Error(`--round takes a round number, a positive integer, got "${round}"`);
  const [dir, entryId] = [flags['--dir'], flags['--entry']];
  const files = readBacklogFolder(dir);

  // Process
  const unread = [];
  const holders = (files ?? []).filter((file) => {
    try {
      return parseBlocks(file.text).some((block) => block.issues.some((e) => e.id === entryId));
    } catch {
      unread.push(file.path);
      return false;
    }
  });
  if (!holders.length) {
    const why = files ? (unread.length ? `, and cannot parse ${unread.join(', ')}` : '') : ', which does not exist';
    throw new Error(`no entry ${entryId} in the backlog files of ${dir}${why}`);
  }
  if (holders.length > 1) throw new Error(`the entry id ${entryId} is in ${holders.length} files, ${holders.map((f) => f.path).join(', ')}, so closed-by cannot tell which to change`);
  const [file] = holders;
  const next = insertClosedBy(utf8Text(file.bytes, file.path), file.path, entryId, closedByLine(blockId, round, flags['--run']));

  // Output
  if (next === null) return `closed-by: ${entryId} in ${file.path}, which already held the line, so the file is left as it was\n`;
  writeFileSync(file.path, next);
  return `closed-by: ${entryId} in ${file.path}\n`;
}

export function run(argv) {
  const [command, ...rest] = argv;
  if (command === 'new') return runNew(rest);
  if (command === 'check') return runCheck(rest);
  if (command === 'list') return runList(rest);
  if (command === 'closed-by') return runClosedBy(rest);
  throw new Error(USAGE);
}

// Node resolves the main module through realpath, so both sides are realpathed, as in plan-block.mjs.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

if (invokedDirectly) {
  try {
    process.stdout.write(run(process.argv.slice(2)));
  } catch (err) {
    process.stderr.write(`plan-entry: ${err.message}\n`);
    process.exit(1);
  }
}
