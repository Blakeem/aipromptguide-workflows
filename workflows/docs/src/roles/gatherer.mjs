import { RELAYED_REQUEST } from '../../../shared/relay-field.mjs';
import { REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../../../shared/bus/file-transport.mjs';

// The gatherer role: its return schema and its two prompt builders, the round-1 form per source and the gap-fill form, each of which reads only its input record, its call value and the hand-off unit's exports.
// The relay answer, the count of files written, the optional count of skipped pages and the optional gap ids with no entry. The docs themselves are the files (#8).
export const GATHER_SCHEMA = {
  type: 'object',
  required: ['files_written', 'relayed_request'],
  properties: {
    relayed_request: RELAYED_REQUEST,
    files_written: { type: 'integer', description: 'doc files you created under the directories you were given' },
    skipped:       { type: 'integer', description: 'pages/sections skipped as irrelevant to the brief (0 if none)' },
    missing_entries: { type: 'array', items: { type: 'string' }, description: 'gap-fill only: the gap ids with no Coverage-notes entry, which you skipped ([] if none)' },
  },
};

export const gatherPrompt = ({ ENV, TESTBED_ENV, KIND_GUIDE, OUT_DIR }, src) => `
You are a DOC GATHERER building a local documentation set for a coding LLM. Cover YOUR source
thoroughly; other gatherers cover the others.
${ENV}${TESTBED_ENV}
YOUR SOURCE: ${src.focus}
KIND: ${src.kind} — ${KIND_GUIDE[src.kind] || KIND_GUIDE.web}

PROCEDURE:
1. Find everything in your source the brief needs. Skip at capture: navigation, marketing, other
   versions, features the brief does not touch.
2. Copy what you keep VERBATIM into ${OUT_DIR}/${src.id}/ (create it): one kebab-case .md file per
   page/topic, each with its source header. ${REPLACE_NOTE_RELAUNCH} Replace it only when it
   starts with a source header. Otherwise leave it and write under another name.
   ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
Return files_written + skipped via the schema.`;

// One agent fills every gap of a round. Each gap's directive lives in its Coverage-notes entry, read by path.
export const gapGatherPrompt = ({ ENV, TESTBED_ENV, KIND_GUIDE, OUT_DIR, INDEX_FILE, SCRUB_RULES }, gaps) => `
You are the GAP-FILL DOC GATHERER for a documentation set built for a coding LLM. The curator found the
gaps below. Fill every one of them.
${ENV}${TESTBED_ENV}
YOUR GAPS: each one is an entry under its id in the Coverage notes of ${INDEX_FILE}. Read each entry
first: it names the file to recapture (or none), the source to capture from and the reason. A gap
whose id has no entry gets no capture: never guess its source, and list its id in missing_entries.
${gaps.map((g) => `  - ${g.gapId} (${g.kind}): write its captures into ${OUT_DIR}/${g.id}/`).join('\n')}
HOW TO CAPTURE, BY KIND:
${[...new Set(gaps.map((g) => g.kind))].map((k) => `  - ${k}: ${KIND_GUIDE[k]}`).join('\n')}

PROCEDURE, for each gap:
1. Capture from the source its entry names what its reason says is missing or wrong. When that source does
   not hold it, capture it from a page of the same doc set that the source links to, and name that page as
   the source in the file's source header. Skip at capture: navigation, marketing, other versions, features
   the brief does not touch.
2. Copy what you keep VERBATIM into that gap's directory (create it): one kebab-case .md file per
   page/topic, each with its source header. ${REPLACE_NOTE_RELAUNCH} Replace it only when it
   starts with a source header. Otherwise leave it and write under another name.
3. SCRUB each web capture in place once it is written, under these rules:
${SCRUB_RULES}
${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
Return files_written + skipped via the schema, summed over every gap, and missing_entries.`;
