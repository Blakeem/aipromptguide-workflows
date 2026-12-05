// tools/plan-block.mjs: print ONE unit's block out of a multi-unit plan file, byte-exact.
//
//   node tools/plan-block.mjs <plan.md|plan-name> [--rev <n>] <id>      # that block, verbatim, on stdout
//   node tools/plan-block.mjs <plan.md|plan-name> [--rev <n>] --list    # the file's control OBJECT as JSON
//   node tools/plan-block.mjs <plan.md|plan-name> [--rev <n>] --all     # the entire plan
//
// A plan the store holds as a store plan, under a state root in store mode, is read from the store, the newest revision
// or revision <n>, and every other plan from its file. tools/CLAUDE.md holds the metadata grammar, bare plan-name
// resolution and the loud-failure list.

import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultConfigDir } from './plugin-access.mjs';
import { checkMarker, readMarker, rootOf, storeModules } from './store-mode.mjs';

// `id — title`: the separator needs surrounding space, so a kebab id keeps its own hyphens.
export const TITLE_SPLIT_RE = /[ \t]+[—–-][ \t]+/;
export const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// =============================================================================
// Parsing — pure functions over the file's text. Exported for the test suite.
// =============================================================================

const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;

/** Is this line inside a fenced code block? Threaded through a line scan as `fence` state. */
export function fenceState(line, fence) {
  const hit = line.match(FENCE_RE);
  if (!hit) return fence;
  if (!fence) return hit[1];                                    // opened
  return hit[1][0] === fence[0] && hit[1].length >= fence.length ? '' : fence;   // closed, or noise
}

// =============================================================================
// The metadata grammar — file keys, block preamble, issue entries
// =============================================================================

// One table per run, so an unrecognized key can name the run it was found in. `null` is free text, an
// array is the key's legal enum, and a RegExp is the shape its value must match.
const FILE_KEYS = {
  goal: null,
  ordered: ['true', 'false'],
  suite: ['green', 'scoped'],
  sweep: ['goal-coverage', 'none'],
  synced: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/,   // the newest run record plan-edit applied
};
const PREAMBLE_KEYS = {
  mode: ['feature', 'section', 'fix'],
  gate: null,                                  // the legal set is the block's own mode's (MODE_GATES)
  // `backlogged` is a park, whose work waits in a backlog entry. `parked` is what an older engine wrote for one.
  status: ['todo', 'done', 'skip', 'backlogged', 'parked', 'blocked'],
  test_selector: null,
  depends_on: null,
  model: ['opus', 'sonnet', 'haiku', 'fable'], // the block's developer model, else the run's models.develop
  effort: ['low', 'medium', 'high', 'xhigh', 'max'], // the block's developer reasoning level, else the run's efforts.develop
};
// An issue key renamed to another, so an old plan or backlog file fails with the new name instead of a bare unknown key.
const RENAMED_ISSUE_KEYS = { effort: 'size' };
const ISSUE_KEYS = {
  id: null,                                    // kebab, and equal to its heading's id (checked in validate)
  status: ['open', 'fixed', 'stale', 'needs-attention'],
  file: null,
  loc: null,
  severity: ['critical', 'high', 'medium', 'low'],
  category: null,
  lens: null,
  size: null,
  decision: ['ACTIONABLE', 'NEEDS_USER', 'DEFER', 'SKIP'],
  theme: null,
  branch: null,                                // a park entry's branch, which holds the parked block's work
  origin: null,                                // a park entry's <planPath>#<block id>, the block that work was built for
  ledger: null,                                // a park entry's absolute path to its parked block's DISMISSED ledger
  amended: null,                               // a park entry's absolute paths to the plan amendments of the blocks its origin names
  pulled: null,                                // <runId>#<block id> of the developer that took the entry beside its block
};

// The two runs a write tool upserts into, each with the noun its failures name. Exported because a key
// must be checked against its table BEFORE a line is spliced in: a key outside `[a-z_]+` builds a line
// that ENDS the run instead of joining it, so a round-trip parse afterwards never sees it and the edit is
// written as junk prose at exit 0. One copy of the grammar, read here, by tools/plan-edit.mjs, and for
// the role model and effort sets by tools/project-settings.mjs.
export const RUN_KEYS = {
  file: { keys: FILE_KEYS, what: 'file key' },
  preamble: { keys: PREAMBLE_KEYS, what: 'preamble key' },
  issue: { keys: ISSUE_KEYS, what: 'issue key', renamed: RENAMED_ISSUE_KEYS },
};

const MODE_GATES = {
  feature: ['green', 'build-only'],
  section: ['green', 'red-baseline', 'build-only'],
  fix: ['green'],
};
const FILE_DEFAULTS = Object.freeze({ goal: '', ordered: false, suite: 'green', sweep: 'none' });
// A file carrying a section-mode block is a migration: its units run in order, the goal is swept at the
// end, and a test-first unit may leave the rest of the suite red. Only the DEFAULTS flip — an explicit
// file key still wins.
const SECTION_FILE_DEFAULTS = Object.freeze({ ordered: true, suite: 'scoped', sweep: 'goal-coverage' });

const KEY_LINE_RE = /^([a-z_]+):[ \t]/;
const ISSUE_KEY_LINE_RE = /^- ([a-z_]+):[ \t]/;
const ISSUE_HEADING_RE = /^###[ \t]+\[([^\]]*)\][ \t]*(.*)$/;
const ENTRY_END_RE = /^#{2,3}[ \t]/;
const BOM = '\uFEFF';   // escaped: the character itself is invisible in an editor

/** The BOM stripped, plus the shift a position measured on the stripped text needs to point at raw bytes. */
function stripBom(rawText) {
  const has = rawText.startsWith(BOM);
  return { text: has ? rawText.slice(BOM.length) : rawText, shift: has ? BOM.length : 0 };
}

export const withoutBom = (rawText) => stripBom(rawText).text;

/**
 * Lines of `text` from `from`, as `{ text, start, end }`. `end` excludes CR and LF, so a slice of the
 * span is the line's own bytes and a write tool splicing there cannot eat a CRLF terminator.
 */
function* eachLine(text, from = 0) {
  let i = Math.max(0, from);
  while (i <= text.length) {
    const nl = text.indexOf('\n', i);
    const stop = nl === -1 ? text.length : nl;
    const end = stop > i && text[stop - 1] === '\r' ? stop - 1 : stop;
    yield { text: text.slice(i, end), start: i, end };
    if (nl === -1) return;
    i = nl + 1;
  }
}

/** The index just past the line terminator at or after `i` — where the next line starts. */
function nextLineStart(text, i) {
  const nl = text.indexOf('\n', i);
  return nl === -1 ? text.length : nl + 1;
}

/**
 * Where a run begins: the first NON-BLANK line at or after `i`. Markdown puts a blank line under a
 * heading and under a `---` frontmatter fence, and a blank misses the run shape — so without this skip
 * the run is EMPTY rather than read, and every key the author declared is silently replaced by its
 * default at exit 0. A blank INSIDE the run still ends it; only the gap above the run is crossed.
 */
function runStart(text, i) {
  for (const line of eachLine(text, i)) {
    if (line.text.trim() !== '') return line.start;
  }
  return text.length;
}

/** The value of a metadata line: everything after the first colon and its whitespace, to end of line. */
function valueSpan(line, colonAt) {
  const ws = (ch) => ch === ' ' || ch === '\t';
  let s = colonAt + 1;
  let e = line.text.length;
  while (s < e && ws(line.text[s])) s++;
  while (e > s && ws(line.text[e - 1])) e--;
  return { value: line.text.slice(s, e), valueStart: line.start + s, valueEnd: line.start + e };
}

/**
 * The contiguous run of metadata lines starting at `from`. A line that misses the run's shape ENDS the
 * run — that is what keeps prose and body bullets out of the metadata — while a line that matches it
 * must carry a known key, because a typo'd key that read as prose would silently take the default.
 *
 * The enum guard lives here rather than in validate(): this is the only place that sees all three runs,
 * and validate() never receives the file keys at all.
 *
 * `renamed` is `{ owner, keys: { oldKey: newKey } }` for a run whose key was renamed: the old key fails
 * naming the `owner` entry and the line to rewrite.
 *
 * @returns {{values:object, keys:Array, start:number, end:number}} positions are into `text` itself.
 */
function scanRun(text, from, schema, lineRe, what, renamed = null) {
  const values = {};
  const keys = [];
  let end = from;

  for (const line of eachLine(text, from)) {
    const hit = line.text.match(lineRe);
    if (!hit) break;
    const key = hit[1];
    const quoted = line.text.trim();

    // OWN properties on both, never `in`: `in` walks Object.prototype, so `constructor` and `__proto__`
    // would pass the unknown-key guard and then read as set twice, a key nobody set.
    if (renamed && Object.hasOwn(renamed.keys, key)) {
      throw new Error(`${renamed.owner} holds "${quoted}" — the ${what} "${key}" was renamed to "${renamed.keys[key]}", so rename the key on that line and keep its value`);
    }
    if (!Object.hasOwn(schema, key)) {
      throw new Error(`unknown ${what} "${key}" in "${quoted}" — the ${what}s are: ${Object.keys(schema).join(', ')}`);
    }
    if (Object.hasOwn(values, key)) {
      throw new Error(`${what} "${key}" is set twice in one run ("${quoted}") — two values for one key have no defined winner`);
    }
    const { value, valueStart, valueEnd } = valueSpan(line, line.text.indexOf(':'));
    const allowed = schema[key];
    const legal = !allowed || (allowed instanceof RegExp ? allowed.test(value) : allowed.includes(value));
    if (!legal) {
      const takes = allowed instanceof RegExp ? `a value matching ${allowed}` : allowed.join(' | ');
      throw new Error(`illegal ${what} "${key}: ${value}" — ${key} takes ${takes}`);
    }
    values[key] = value;
    keys.push({ key, value, start: line.start, end: line.end, valueStart, valueEnd });
    end = line.end;
  }
  return { values, keys, start: from, end };
}

/** Every position in a scanned run moved by `shift`, so they point into the raw text as read from disk. */
function shiftRun(run, shift) {
  if (!shift) return run;
  const move = (k) => ({
    ...k, start: k.start + shift, end: k.end + shift, valueStart: k.valueStart + shift, valueEnd: k.valueEnd + shift,
  });
  return { values: run.values, keys: run.keys.map(move), start: run.start + shift, end: run.end + shift };
}

/**
 * The `--- ... ---` frontmatter fence that opens `text`, a text with no BOM, as { lines, end }: the lines inside it and
 * where the text after it starts. Null when `text` has none.
 */
export function frontmatterFence(text) {
  const it = eachLine(text, 0);
  const first = it.next().value;
  const lines = [];
  if (!first || first.text !== '---') return null;

  for (const line of it) {
    if (line.text === '---') return { lines, end: nextLineStart(text, line.end) };
    lines.push(line.text);
  }
  return null;   // never closed, so it is not frontmatter
}

/** Where the file keys begin: after a frontmatter fence, which is skipped without reading, else at the top. */
const afterFrontmatter = (text) => frontmatterFence(text)?.end ?? 0;

// The one block-header prefix. `parseBlocks` builds `headerRe` and `emptyIdRe` from it, so the stray-key scan
// stops at the line `parseBlocks` treats as the first block.
const PLAN_HEADER_RE = /^##[ \t]+Plan:/;

/**
 * Fails on a file key written above the first `## Plan:` header but outside the opening run, such as one
 * under a `# <title>` heading or inside the frontmatter. The run scan skips the frontmatter and stops at
 * that heading, so the line would read as prose and the key would silently take its default. Fenced
 * lines are examples and are skipped.
 */
function assertNoStrayFileKey(text, runFrom, runEnd) {
  let fence = '';
  let lineNo = 0;

  for (const line of eachLine(text, 0)) {
    lineNo++;
    const was = fence;
    fence = fenceState(line.text, fence);
    if (was || fence) continue;
    if (PLAN_HEADER_RE.test(line.text)) return;
    if (line.start >= runFrom && line.start < runEnd) continue;

    const hit = line.text.match(KEY_LINE_RE);
    if (!hit || !Object.hasOwn(FILE_KEYS, hit[1])) continue;
    throw new Error(`file key "${hit[1]}" on line ${lineNo} ("${line.text.trim()}") sits outside the file-key run, where the parser would read it as prose and take the default, so the file is refused — move it into the file-key run at the top of the file (after any frontmatter, before any heading, with no blank line between file keys)`);
  }
}

/**
 * The file-level keys — the run that opens the file, the blank line markdown puts under a `---` fence
 * crossed. Positions are into `rawText` as read from disk: the BOM is skipped for matching but still
 * counted, so a write tool splicing here cannot corrupt it.
 */
export function parseFileKeys(rawText) {
  const { text, shift } = stripBom(rawText);
  const from = runStart(text, afterFrontmatter(text));
  const run = scanRun(text, from, FILE_KEYS, KEY_LINE_RE, 'file key');
  assertNoStrayFileKey(text, run.start, run.end);
  return shiftRun(run, shift);
}

/**
 * The block preamble — the first run of `key: value` lines under a `## Plan:` header, the blank line the
 * template puts between the two crossed. `from` indexes `text` directly. The skip lives here rather than
 * at the two call sites so `parseBlocks` and `readGate` cannot disagree about where one block's run is.
 */
export function parsePreamble(text, from) {
  const { keys, what } = RUN_KEYS.preamble;
  return scanRun(text, runStart(text, from), keys, KEY_LINE_RE, what);
}

/**
 * The `### [<id>] <title>` issue entries between `from` and `to`, each with its own `- key:` run.
 * Fenced regions are skipped, so an entry shown as an example is not an entry. An entry runs to the next
 * `##`/`###` header or to `to`; positions index `text` directly. `runFrom` is the line under the heading —
 * where a write tool appends the first `- key:` line when the run is empty, the twin of a block's
 * `preambleStart`.
 */
export function parseIssues(text, from, to) {
  const headings = [];
  const bounds = [];                 // every header that can close an entry, the entry headings included
  let fence = '';

  for (const line of eachLine(text, from)) {
    if (line.start >= to) break;
    const was = fence;
    fence = fenceState(line.text, fence);
    if (was || fence || !ENTRY_END_RE.test(line.text)) continue;

    bounds.push(line.start);
    const hit = line.text.match(ISSUE_HEADING_RE);
    if (hit) headings.push({ id: hit[1].trim(), title: hit[2].trim(), start: line.start, headingEnd: line.end });
  }

  const { keys: schema, what } = RUN_KEYS.issue;
  return headings.map(({ id, title, start, headingEnd }) => {
    const runFrom = nextLineStart(text, headingEnd);
    const renamed = { owner: `issue entry [${id}]`, keys: RENAMED_ISSUE_KEYS };
    const run = scanRun(text, runStart(text, runFrom), schema, ISSUE_KEY_LINE_RE, what, renamed);
    return { id, title, values: run.values, keys: run.keys, runFrom, start, end: bounds.find((b) => b > start) ?? to };
  });
}

/** A block body starts at the END of its header line, so its preamble run starts one line down. */
function bodyRunStart(body) {
  if (body.startsWith('\r\n')) return 2;
  return body.startsWith('\n') ? 1 : 0;
}

/** Scanned line by line, not by one /gm regex: a fenced header is an example, not a unit. */
export function parseBlocks(rawText) {
  // A BOM sits before the first `^`, so header 1 would not match and its whole block would be swallowed
  // as "text before the first block" — one unit silently missing, exit 0. Stripped here rather than at
  // the file read, so every caller of the parser is covered. `shift` puts the reported positions back on
  // the raw bytes the caller read, which is what a write tool splices against.
  const { text, shift } = stripBom(rawText);
  const headerRe = new RegExp(`${PLAN_HEADER_RE.source}[ \\t]*(.+?)[ \\t]*$`);
  // 1-3 leading spaces still renders as a heading in most markdown, but is not a block boundary here.
  // Silently dropping it would delete a whole unit the human can see, so it is a hard error.
  const indentedRe = /^[ \t]{1,3}##[ \t]+Plan:/;
  // A header that misses the shape any OTHER way (colon forgotten, a colon with no id, a space before the
  // colon, or written as `###`) is a hard error. Read as body text, its block would merge into the
  // previous one at exit 0.
  // The kebab-token requirement in `noColonRe` is load-bearing: it is what keeps a prose heading such as
  // "## Plan Rationale" from throwing. The other three need no such guard — `## Plan :` and a bare
  // `## Plan:` have no legitimate reading as prose, and a `#{3,6}` header is the same class as the 1-3
  // space indent below: a heading the human reads as a boundary that the parser does not. All three were
  // scanned against every `.md`/`.mjs` in the repo: zero matches.
  const emptyIdRe = new RegExp(`${PLAN_HEADER_RE.source}[ \\t]*$`);
  const noColonRe = /^##[ \t]+Plan[ \t]+[a-z0-9]+(?:-[a-z0-9]+)*[ \t]*(?:$|[—–-][ \t])/;
  const spacedColonRe = /^##[ \t]+Plan[ \t]+:/;
  const deepHeaderRe = /^#{3,6}[ \t]+Plan:/;
  const nearMissRes = [emptyIdRe, noColonRe, spacedColonRe, deepHeaderRe];
  const headers = [];
  const indented = [];
  const malformed = [];
  let offset = 0;
  let fence = '';

  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const wasFenced = fence;
    fence = fenceState(line, fence);

    if (!wasFenced && !fence) {
      const hit = line.match(headerRe);
      if (hit) {
        headers.push({
          start: offset,
          bodyStart: offset + line.length,
          nextLine: Math.min(text.length, offset + raw.length + 1),
          label: hit[1],
        });
      }
      else if (indentedRe.test(line)) indented.push(line.trim());
      else if (nearMissRes.some((re) => re.test(line))) malformed.push(line.trim());
    }
    offset += raw.length + 1;
  }

  // One unbalanced fence marker leaves `fence` open to EOF, and every later header is read as an example —
  // every remaining unit silently deleted from the control array at exit 0. An open fence at end of file is
  // always malformed markdown, so there is no false-positive surface here.
  if (fence) {
    throw new Error(`unclosed "${fence}" code fence in this file — it swallows every plan header after it; close the fence`);
  }

  if (indented.length) {
    throw new Error(`indented "## Plan:" header(s) in this file: ${indented.join(' | ')} — a plan header must start at column 0 to be a block boundary; un-indent it, or fence it if it is an example`);
  }

  if (malformed.length) {
    throw new Error(`malformed "## Plan:" header(s) in this file: ${malformed.join(' | ')} — a plan header must be "## Plan: <id>"; fix the header, or fence it if it is an example`);
  }

  return headers.map((header, i) => {
    const end = i + 1 < headers.length ? headers[i + 1].start : text.length;
    const [rawId, ...titleParts] = header.label.split(TITLE_SPLIT_RE);
    const block = {
      id: rawId.trim(),
      title: titleParts.join(' - ').trim(),
      text: text.slice(header.start, end),        // header + body, what the agent is given
      body: text.slice(header.bodyStart, end),    // body alone, what gate/emptiness checks read
      start: header.start + shift,                // raw positions: `rawText.slice(start, end)` is `text`
      end: end + shift,
      preambleStart: header.nextLine + shift,     // where this block's metadata run begins
    };
    const preamble = parsePreamble(rawText, block.preambleStart);
    return {
      ...block,
      preamble,
      mode: preamble.values.mode ?? 'feature',
      // Found for every mode; validate() is what refuses them outside a fix-mode block.
      issues: parseIssues(rawText, block.preambleStart, block.end),
    };
  });
}

/** Gate from the preamble only: a prose build-only would skip every test. */
export function readGate(body) {
  return parsePreamble(body, bodyRunStart(body)).values.gate ?? null;
}

/** Structural faults that must stop the run rather than reach an agent. */
export function validate(blocks, source) {
  const seen = new Map();   // id -> what claimed it, so a collision names both sides

  if (!blocks.length) {
    throw new Error(`no "## Plan: <id>" blocks in ${source} — it needs one block per plan`);
  }
  for (const block of blocks) {
    if (!KEBAB_RE.test(block.id)) {
      throw new Error(`plan id "${block.id}" in ${source} is not a kebab slug (a-z, 0-9, single hyphens) — it routes file names, so it cannot contain spaces or punctuation`);
    }
    if (seen.has(block.id)) {
      throw new Error(`plan id "${block.id}" appears twice in ${source} — two plans would share one DISMISSED-${block.id}.md and one review file`);
    }
    if (!block.body.trim()) {
      throw new Error(`plan "${block.id}" in ${source} has an empty body — the developer would be handed a header and nothing else`);
    }
    seen.set(block.id, `plan "${block.id}"`);
    validateMetadata(block, source, seen);
  }
  return blocks;
}

/**
 * The per-block metadata rules: the gate against the block's OWN mode, and the issue entries a fix-mode
 * block may carry. Block ids and issue ids share `seen`, because both route file names.
 */
function validateMetadata(block, source, seen) {
  const gates = MODE_GATES[block.mode];
  const gate = block.preamble.values.gate;

  if (gate !== undefined && !gates.includes(gate)) {
    throw new Error(`plan "${block.id}" in ${source} declares "gate: ${gate}", which mode ${block.mode} does not allow — a ${block.mode}-mode plan takes ${gates.join(' | ')}`);
  }
  if (block.mode !== 'fix' && block.issues.length) {
    throw new Error(`plan "${block.id}" in ${source} is mode ${block.mode} but carries issue entries (${block.issues.map((e) => `[${e.id}]`).join(', ')}) — a "### [<id>]" entry is legal only under a fix-mode plan`);
  }
  for (const entry of block.issues) {
    if (!KEBAB_RE.test(entry.id)) {
      throw new Error(`issue id "${entry.id}" in plan "${block.id}" of ${source} is not a kebab slug (a-z, 0-9, single hyphens) — it routes file names, so it cannot contain spaces or punctuation`);
    }
    if (entry.values.id !== undefined && entry.values.id !== entry.id) {
      throw new Error(`issue "${entry.id}" in ${source} carries "- id: ${entry.values.id}" — the heading id and the id key disagree, and there is no rule for which one wins`);
    }
    if (seen.has(entry.id)) {
      throw new Error(`id "${entry.id}" in ${source} is claimed twice (${seen.get(entry.id)} and an issue entry) — plan ids and issue ids are one namespace, so the two would share one file name`);
    }
    seen.set(entry.id, `issue "${entry.id}"`);
  }
}

// =============================================================================
// Input resolution
// =============================================================================

/** A path stays a path; a bare name resolves against the plan-mode directory. */
export function resolveRoadmap(arg) {
  if (/[\\/]/.test(arg) || arg.endsWith('.md')) return isAbsolute(arg) ? arg : resolve(arg);

  return join(defaultConfigDir(), 'plans', `${arg}.md`);
}

function readPlanFile(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`no such plan file: ${path}`);
    throw new Error(`cannot read ${path}: ${err.message}`);
  }
}

// =============================================================================
// Output — one block verbatim, or the plan's control object
// =============================================================================

export function emitBlock(blocks, id, source) {
  const block = blocks.find((b) => b.id === id);

  if (!block) {
    throw new Error(`no plan "${id}" in ${source} — it has: ${blocks.map((b) => b.id).join(', ')}`);
  }
  return block.text;
}

/** A block's title, its id when its header has none. */
export const blockTitle = (block) => block.title || block.id;

/**
 * The file head `{ goal, ordered, suite, sweep }`: the file keys with their defaults applied. `fileKeys` is optional,
 * so a caller with only the blocks (the test suite) gets the documented defaults.
 */
export function fileHead(blocks, fileKeys = null) {
  // A section-mode block anywhere in the file moves the DEFAULTS only; an explicit file key still wins.
  const defaults = blocks.some((b) => b.mode === 'section') ? { ...FILE_DEFAULTS, ...SECTION_FILE_DEFAULTS } : FILE_DEFAULTS;
  const values = fileKeys?.values ?? {};
  return {
    goal: values.goal ?? defaults.goal,
    ordered: values.ordered === undefined ? defaults.ordered : values.ordered === 'true',
    suite: values.suite ?? defaults.suite,
    sweep: values.sweep ?? defaults.sweep,
  };
}

/** The message `--list` refuses a file head of `source` with, or null when the head is fit. */
export function headRefusal(head, source) {
  // The sweep re-derives the surface from the goal, so a goalless sweep would audit nothing it can name.
  if (head.sweep === 'goal-coverage' && !head.goal.trim()) {
    return `sweep is goal-coverage but no goal is set in ${source} — add a "goal:" file key, or "sweep: none" to skip the sweep`;
  }
  return null;
}

/**
 * The plan file's control object: the file head, then one row per block.
 * `fileKeys` is optional — a caller with only the blocks (the test suite) gets the documented defaults.
 */
export function listObject(blocks, source, fileKeys = null) {
  const sets = Object.entries(MODE_GATES).map(([mode, legal]) => `${mode}: ${legal.join(' | ')}`).join(', ');
  const missing = [];
  const bad = [];

  const rows = blocks.map((block) => {
    const gates = MODE_GATES[block.mode];
    const gate = readGate(block.body);
    if (!gate) missing.push(`${block.id} (mode ${block.mode})`);
    else if (!gates.includes(gate)) bad.push(`${block.id} (${gate}, mode ${block.mode})`);
    const { status = 'todo', model, effort } = block.preamble.values;
    return { id: block.id, title: blockTitle(block), mode: block.mode, gate, status, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  });

  if (missing.length) {
    throw new Error(`no gate for: ${missing.join(', ')} in ${source} — add a "gate:" line to the plan's preamble (${sets}); there is deliberately no default`);
  }
  if (bad.length) {
    throw new Error(`invalid gate for: ${bad.join(', ')} in ${source} — a plan takes the set its own mode allows (${sets})`);
  }
  // Here, not in validate(): a plan-edit move may empty a block, and the next --list or args names it.
  const emptyFix = rows.filter((r, i) => r.mode === 'fix' && r.status === 'todo' && !blocks[i].issues.length);
  if (emptyFix.length) {
    throw new Error(`no issue entry in todo fix block(s): ${emptyFix.map((r) => r.id).join(', ')} in ${source} — a todo fix block needs at least one "### [<id>]" entry: add one, delete the block, or set its "status:" to skip`);
  }

  const head = fileHead(blocks, fileKeys);
  const refusal = headRefusal(head, source);
  if (refusal !== null) throw new Error(refusal);
  return { ...head, blocks: rows };
}

/** The control object as JSON text, with a `rev` line after the head when `rev`, the revision of a store plan, is set. */
export function emitList(blocks, source, fileKeys = null, rev = null) {
  const { blocks: rows, ...head } = listObject(blocks, source, fileKeys);
  const model = (r) => (r.model ? `, "model": ${JSON.stringify(r.model)}` : '');
  const effort = (r) => (r.effort ? `, "effort": ${JSON.stringify(r.effort)}` : '');
  const row = (r) => `    { "id": ${JSON.stringify(r.id)}, "title": ${JSON.stringify(r.title)}`
    + `, "mode": ${JSON.stringify(r.mode)}, "gate": ${JSON.stringify(r.gate)}, "status": ${JSON.stringify(r.status)}${model(r)}${effort(r)} }`;
  return `{\n  "goal": ${JSON.stringify(head.goal)}, "ordered": ${head.ordered}`
    + `, "suite": ${JSON.stringify(head.suite)}, "sweep": ${JSON.stringify(head.sweep)},\n`
    + (rev === null ? '' : `  "rev": ${rev},\n`)
    + `  "blocks": [\n${rows.map(row).join(',\n')}\n  ]\n}\n`;
}

// =============================================================================
// CLI
// =============================================================================

const USAGE = `usage:
  node tools/plan-block.mjs <plan.md|plan-name> [--rev <n>] <id>       print that block, verbatim
  node tools/plan-block.mjs <plan.md|plan-name> [--rev <n>] --list     print the control object as JSON
  node tools/plan-block.mjs <plan.md|plan-name> [--rev <n>] --all      print the entire plan

  Blocks are "## Plan: <id>", with file keys (goal, ordered, suite, sweep, synced), a block preamble
  (mode, gate, status, test_selector, depends_on, model, effort) and, under a fix-mode block, "### [<id>]"
  issue entries. --list emits { goal, ordered, suite, sweep, blocks: [...] }.

  A plan the store holds as a store plan, under a state root in store mode, is read from the store: its
  newest revision, or with --rev <n> its revision n, with each block's status from the store, and --list
  then also emits "rev". Every other plan is read from its file and takes no --rev.

a bare plan-name resolves to <CLAUDE_CONFIG_DIR | ~/.claude>/plans/<name>.md`;

// Refused rather than ignored, so a caller still passing it learns the aliases are gone.
const RETIRED_KIND = '--kind is retired: the section and component aliases are gone, and every block is now "## Plan: <id>" with a preamble "gate:" line';
const REV_FLAG = '--rev';
const REV_RE = /^\d+$/;
const LIST_SELECTOR = '--list';
const ALL_SELECTOR = '--all';

/**
 * The plan path, the revision number (null for none) and the selector of `argv`. It throws RETIRED_KIND for any
 * `--kind`, and the usage text for a missing path or selector, a `--rev` in another place, a `--rev=<n>` anywhere or a
 * `--rev` value that is no integer of 1 or more. It ignores an argument after the selector that is no form of `--rev`.
 */
function parseArgv(argv) {
  if (argv.some((a) => a === '--kind' || a.startsWith('--kind='))) throw new Error(RETIRED_KIND);
  if (argv.some((a) => a.startsWith(`${REV_FLAG}=`))) throw new Error(USAGE);
  const [rawPath, ...rest] = argv;
  const hasRev = rest[0] === REV_FLAG;
  const revText = hasRev ? rest[1] ?? '' : null;
  const selector = hasRev ? rest[2] : rest[0];
  const after = rest.slice(hasRev ? 3 : 1);
  const rev = hasRev && REV_RE.test(revText) ? Number(revText) : null;

  if (!rawPath || rawPath === REV_FLAG || !selector || selector === REV_FLAG || after.includes(REV_FLAG)) throw new Error(USAGE);
  if (hasRev && !(Number.isSafeInteger(rev) && rev >= 1)) throw new Error(USAGE);
  return { path: resolveRoadmap(rawPath), rev, selector };
}

/** The folder `realPath` names, or its nearest ancestor, that holds the marker, in forward slashes, else null. */
function markedAncestorOf(realPath) {
  let folder = realPath;
  for (;;) {
    if (readMarker(folder) !== null) return folder.split(sep).join('/');
    const parent = dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
}

/**
 * The state root in store mode that `path` lies under, or null. Where `rootOf` fails, such as on a drive whose native
 * realpath fails, the root is sought from Node's own realpath of the file, which a readable file has. When that fails
 * too, such as below a folder the user may not read, a read of the file fails first with the message a path under no
 * root gets.
 */
function rootOfPlan(path) {
  try {
    return rootOf(path);
  } catch (err) {
    readPlanFile(path);
    try {
      return markedAncestorOf(realpathSync(path));
    } catch {
      throw new Error(`cannot tell whether ${path} lies under a state root in store mode: ${err.message}`, { cause: err });
    }
  }
}

const revRefusal = (path) => new Error(`--rev names a revision of a plan in the store, and ${path} is read from its file, so it takes no --rev`);

/** A plan read from its file, as { text, source, rev }. */
function fromFile(path, rev) {
  if (rev !== null) throw revRefusal(path);
  return { text: readPlanFile(path), source: path, rev: null };
}

/**
 * A plan under the store root `root`: a store plan from the read-only store, else the file. A fault of the marker or the
 * store throws before any file is read, for a file plan too.
 */
function fromStoreRoot(store, root, path, rev) {
  let db = null;
  let render = null;

  checkMarker(root);
  db = store.admin.openCheckedStore(root, store.db.STORE_SCHEMA, { readOnly: true });
  try {
    render = store.plan.renderAt(db, path, rev);
  } catch (err) {
    throw store.db.asBusyError(err);
  } finally {
    db.close();
  }
  if (render === null) return fromFile(path, rev);
  return { text: render.text, source: `revision ${render.rev} of ${path}`, rev: render.rev };
}

/** The text to print for the parsed argv, the state root its path lies under (null for none) and the store modules. */
function textOf({ path, rev, selector }, root, store) {
  // Input
  const plan = root === null ? fromFile(path, rev) : fromStoreRoot(store, root, path, rev);

  // Process
  const blocks = validate(parseBlocks(plan.text), plan.source);
  // Parsed on every selector, not just --list: an unknown file key is a fault in the plan file itself,
  // and a developer fetching one block must not be the only caller that never sees it.
  const fileKeys = parseFileKeys(plan.text);

  // Output
  if (selector === LIST_SELECTOR) return emitList(blocks, plan.source, fileKeys, plan.rev);
  if (selector === ALL_SELECTOR) return plan.text;
  return emitBlock(blocks, selector, plan.source);
}

/**
 * The text to print for `argv`. `store` is what storeModules() of store-mode.mjs resolves to, which a path under a state
 * root in store mode needs, so a caller without it calls main(argv).
 */
export function run(argv, store = null) {
  const parsed = parseArgv(argv);
  const root = rootOfPlan(parsed.path);

  if (root !== null && !store) {
    throw new Error(`${parsed.path} lies under the state root ${root}, whose plans are read from the store, and run got no store modules. Call main(argv), which loads them`);
  }
  return textOf(parsed, root, store);
}

/** What run returns for `argv`, with the store modules loaded only for a path under a state root in store mode. */
export async function main(argv) {
  const parsed = parseArgv(argv);
  const root = rootOfPlan(parsed.path);
  const store = root === null ? null : await storeModules();
  return textOf(parsed, root, store);
}

// Realpath BOTH sides: a symlink or junction in the script path makes argv[1] differ from import.meta.url,
// and a false `invokedDirectly` prints nothing at exit 0. Holds under `--preserve-symlinks-main` too.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

// A promise chain, not a top-level await: store-plan.mjs imports this module back, so an await here would never settle.
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (out) => { process.stdout.write(out); },
    (err) => {
      process.stderr.write(`plan-block: ${err.message}\n`);
      process.exitCode = 1;
    },
  );
}
