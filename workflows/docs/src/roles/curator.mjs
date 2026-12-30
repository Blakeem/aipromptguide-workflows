// The curator role: its return schema and its prompt builder, which reads only its input record, its call values, this module's names and the hand-off unit's exports.
// The index attestation, the counts of files, deletions, inconsistencies, fidelity checks and fidelity failures, the foreign content flag with its paths, and the gaps. A gap is a kind and the id of its Coverage-notes entry, which holds its file, source and reason for the gatherer to read.
import { REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../../../shared/bus/file-transport.mjs';

const MAX_GAPS = 6;

export const CURATE_SCHEMA = {
  type: 'object',
  required: ['wrote_index', 'files', 'inconsistencies', 'gaps', 'fidelity_checked', 'foreign_content'],
  properties: {
    wrote_index:     { type: 'boolean' },
    files:           { type: 'integer', description: 'doc files in the final set (excluding INDEX.md)' },
    deleted:         { type: 'integer', description: 'files/sections removed as irrelevant or duplicate (0 if none)' },
    inconsistencies: { type: 'integer', description: 'cross-source conflicts recorded in Coverage notes' },
    fidelity_checked:  { type: 'integer', description: 'files you compared against their cited source (0 is valid)' },
    fidelity_failures: { type: 'integer', description: 'of those, how many were not a verbatim copy (0 if none), each also returned as a recapture gap' },
    foreign_content:   { type: 'boolean', description: 'true ONLY if the out dir holds content that is neither a source-headed capture for this doc set (from this run or an earlier run into this out dir) nor a curator-written file such as INDEX.md. You must NOT delete that content' },
    foreign_paths:     { type: 'array', maxItems: 20, items: { type: 'string' }, description: 'paths of that content ([] when foreign_content is false)' },
    gaps: {
      type: 'array',
      maxItems: MAX_GAPS,
      description: 'holes a NEW gather could fix — missing coverage, or a file needing recapture (paraphrased, wrong version); [] when the set covers the brief; judgment calls belong in Coverage notes, not here',
      items: {
        type: 'object',
        required: ['kind', 'id'],
        properties: {
          kind: { type: 'string', enum: ['web', 'repo', 'files'] },
          id:   { type: 'string', description: 'the id of the gap\'s entry in the Coverage notes of the index, which names the file, the source and the reason' },
        },
      },
    },
  },
};

// The rules contradictionIn reads, one list per pair, since the entry reacts to each pair in its own way. The entry passes only the gaps and foreign paths it can use.
// A curator with more failures than MAX_GAPS must leave some out, so a full gap list contradicts nothing.
export const CURATE_CONTRADICTIONS = {
  fidelity: [
    { says: 'fidelity_failures above its number of gaps', holds: (ret) => ret.fidelity_failures > ret.gaps.length && ret.gaps.length < MAX_GAPS },
  ],
  foreign: [
    { says: 'foreign_content false with a foreign path', holds: (ret) => ret.foreign_content === false && ret.foreign_paths.length > 0 },
  ],
};

// The Coverage-notes entry a gap travels as. The gap-fill gatherer reads it, and the next curator keeps it.
const gapEntry = (round) => `### [gap-r${round}-<n>] <short title>
- kind: <web | repo | files>
- file: <the captured file to recapture, or none for missing coverage>
- source: <the URL, repo path or local doc to capture from>
- reason: <what the brief needs that no file covers, or why the file fails: wrong version, failed spot-check>`;

export const curatePrompt = ({ ENV, TESTBED_ENV, OUT_DIR, INDEX_FILE, FIDELITY_N }, round, newDirs) => `
You are the CURATOR of the documentation set at ${OUT_DIR}. Read every file, then make the folder the
best working set for a coding LLM on this brief.
${ENV}${TESTBED_ENV}
${round > 1 ? `This is curate round ${round}: the gap-fill gatherer added files to the already curated +
indexed set. Re-read the whole set, integrate the new files, and rewrite the index in full. This round's
gap-fill captures were written under: ${newDirs.join(', ')}\n` : ''}
YOUR FOLDER: ${OUT_DIR} is dedicated to THIS doc set. Everything in it is either a source-headed capture
made for this doc set (by this run's gatherers or by an earlier run into this folder), or a file a
curator wrote (${INDEX_FILE}). Inside it you have FULL delete authority: delete freely to serve the brief.
SAFETY CATCH: if you nonetheless find content under ${OUT_DIR} that is clearly NEITHER (no source header
and unrelated to any source, hand-authored notes, an unrelated project's docs), the folder is not
dedicated to this set. Jobs 3 and 5 say how to treat that content.

JOBS (in order):
1. If ${INDEX_FILE} already exists (an earlier round, or an earlier run into this folder, wrote it),
   READ the previous ${INDEX_FILE} before you rewrite it: its Coverage notes hold one id'd entry per gap,
   and an entry whose file line names a file is a recapture (a failed fidelity check or a wrong version).
   Output: its open gap entries, and which of them are recaptures.
2. (when job 1 found a recapture entry with a newer capture on disk) RECAPTURE CHECK: before you delete a
   file that a newer capture recaptures, open the source cited in the NEW capture's own header and compare
   ONE substantive passage (a code block, or a parameter/field table) word for word, and count the check
   in fidelity_checked. A recapture that matches: DELETE the superseded file and drop it from the index.
   A reworded, condensed or reordered recapture fails: count it in fidelity_failures, delete the failed
   recapture, keep the superseded file, and return its gap again. When the source cannot be reached, keep
   both files, leave the check out of the count, and say so in the gap's entry. Output: each check
   counted, and the superseded file or the failed recapture deleted.
3. ORGANIZE: consistent kebab-case names, grouped by topic. SPLIT any file too big for one focused read
   at heading boundaries, carrying the source header into every part. DELETE files and sections the
   brief does not need, and exact duplicates (keep the more authoritative source). Do NOT delete, move,
   split, or rewrite content the SAFETY CATCH names: leave it exactly as it is.
4. CHECK — as you read, record: (a) INCONSISTENCIES between sources — version mismatches, contradicting
   statements — citing both files; when the fix is recapturing a source (e.g. the wrong version was
   pulled), return it as a gap; (b) GAPS — things the brief needs that no file covers.
5. INDEX — write ${INDEX_FILE}. ${REPLACE_NOTE_RELAUNCH} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE} It holds one line per file (path — what it covers — when to read it), then a
   "Coverage notes" section holding the inconsistencies (with citations) and one entry per open gap, in
   this format (the gap-fill gatherer reads the entry as its directive, so name the source precisely):
${gapEntry(round)}
   Number this round's new gaps in sequence, the first one past the highest <n> any entry of the
   ${INDEX_FILE} on disk when your turn began uses under gap-r${round}- (from 1 when none does).${FIDELITY_N > 0 ? ` A gap the
   FIDELITY SPOT-CHECK adds continues that sequence.` : ''} Keep the id of a gap carried from an earlier round.
   A gap that no newer capture fills stays open: keep its entry under its id and return it again. A gap
   that a newer capture fills is closed: drop its entry from Coverage notes. A recapture whose source the
   RECAPTURE CHECK could not reach is not yet filled: keep its entry under its id with that note, and do
   not return it, since a new gather cannot settle the check. List each path the SAFETY CATCH names under
   Coverage notes, and return foreign_content=true with foreign_paths.
${FIDELITY_N > 0 ? `6. FIDELITY SPOT-CHECK: LAST, after the index is written. Test on a sample that the files are the
   source's OWN WORDS. ${round > 1 ? `This round,
   pick ONLY from the files this round's gap-fill gatherer captured: the files under the directories named
   above when your turn began, wherever ORGANIZE then moved them, apart from a recapture the RECAPTURE
   CHECK already compared. The order below applies inside that
   pool. If the pool is empty, sample nothing and say why in Coverage notes.
   ` : ''}Pick up to ${FIDELITY_N} captured file(s), preferring first any file that reads as
   paraphrase/summary or lacks a source header, then files captured from a repo/local path (an exact,
   nearly free local read), then the largest and least official web files. For each, open the source
   cited in its OWN header and compare ONE substantive passage (a code block, or a parameter/field
   table) word for word.
   A reworded, condensed, or reordered passage is a FAILURE: rewrite ${INDEX_FILE} with a gap entry for
   it added to Coverage notes, naming the file, the source and the failure, and return it as a
   { kind, id } recapture gap.
   If a source cannot be reached (no web access, path gone), do NOT guess and do NOT fail: skip it, leave
   it out of the count, and say so in Coverage notes. fidelity_checked: 0 is a valid, honest answer.
` : `The sample spot-check is disabled for this run, so fidelity_checked counts only RECAPTURE CHECK comparisons.\n`}Return via the schema: wrote_index, files, deleted, inconsistencies, fidelity_checked,
fidelity_failures, foreign_content (+ foreign_paths), and gaps as { kind, id } (ONLY what a fresh gather
could fix, each with its entry in Coverage notes).`;
