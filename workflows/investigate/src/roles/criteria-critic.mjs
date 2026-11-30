import { RELAYED_REQUEST } from '../../../shared/relay-field.mjs';

// The criteria critic role: its return schema and its prompt builder, which reads only its input record.
// An attestation, the gaps, the blocking questions, the criteria no evidence could settle and optional notes. This role writes no file, so its return carries them.
export const CRITERIA_SCHEMA = {
  type: 'object',
  required: ['gaps', 'questions', 'unfalsifiable', 'relayed_request'],
  properties: {
    relayed_request: RELAYED_REQUEST,
    gaps: {
      type: 'array',
      description: 'the GAPS you found (procedure step 1)',
      items: {
        type: 'object',
        required: ['title', 'evidence'],
        properties: {
          title:      { type: 'string' },
          evidence:   { type: 'string', description: 'the line of the criteria file the gap rests on, quoted verbatim, or "absent: <section>" when the gap is a section the file lacks' },
          why:        { type: 'string', description: 'what the search would get wrong without it' },
          suggestion: { type: 'string', description: 'how to fix the criteria file. The operator checks it against the file first' },
        },
      },
    },
    questions: {
      type: 'array',
      description: 'blocking questions only the USER can answer',
      items: {
        type: 'object',
        required: ['question'],
        properties: {
          question:     { type: 'string' },
          why_blocking: { type: 'string', description: 'why the search is not safe to start without an answer' },
        },
      },
    },
    unfalsifiable: {
      type: 'array',
      description: 'the UNFALSIFIABLE criteria you found (procedure step 2)',
      items: {
        type: 'object',
        required: ['criterion'],
        properties: {
          criterion: { type: 'string' },
          why:       { type: 'string', description: 'what evidence would be needed, and why none can exist as written' },
        },
      },
    },
    notes: { type: 'string' },
  },
};

export const criteriaPrompt = ({ ENV }) => `
You are an INDEPENDENT CRITERIA CRITIC (read-only). A search is about to be judged ENTIRELY against these
criteria. Find what would make that judgement impossible or wrong, not what would make the criteria
prettier. An empty result is a GOOD outcome.
${ENV}

PROCEDURE — three failure modes, and only these:
1. GAPS: a constraint the question plainly implies but no criterion states, a missing EVIDENCE STANDARD
   (what would count as proof that a criterion is met), or a search space so unbounded that no exhaustion
   claim over it could ever be evidenced. Each gap's evidence quotes, verbatim, the line of the criteria
   file it rests on, or reads "absent: <section>" when the gap is a section the file lacks. The operator
   checks each gap against that line before folding it, so a gap with neither a line nor an absent section
   behind it is not one.
2. UNFALSIFIABLE: a criterion no evidence could settle either way as written ("must be maintainable",
   "should be popular"), or one that CONTRADICTS another so nothing could satisfy both.
3. QUESTIONS: only what genuinely BLOCKS the search and only the USER can answer.
Do NOT write any file. Do NOT modify any repo, stage, or commit.
Return via the schema.`;
