// The decider role: its return schema and its prompt builder, which reads only its input record, its call value, this module's names and the hand-off unit's exports.
// The ranking index, the flip grade and one count. The matrix crosses to the reviewer through decision.md (#8).
import { formatWriteStep, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../../../shared/bus/file-transport.mjs';

// The final reviewer's schema reads the ranking index and the flip grades too, and the entry reads the flip grades.
export const RANKING = {
  type: 'array',
  description: 'the ranking, best first, as an INDEX only: the reasoning and the matrix live in the decision file',
  items: {
    type: 'object',
    required: ['rank', 'title'],
    properties: {
      rank:          { type: 'integer', description: '1 = the top answer' },
      title:         { type: 'string' },
      combines_with: { type: 'array', items: { type: 'integer' }, description: 'ranks of the other ranked options this one genuinely composes with' },
      excludes:      { type: 'array', items: { type: 'integer' }, description: 'ranks of the ranked options that are MUTUALLY EXCLUSIVE with this one' },
    },
  },
};
export const FLIP_GRADES = ['dominant', 'robust', 'fragile'];

const NO_AGENT_CHECK = "such as one that needs a testbed the run lacks, a source no agent can open or the user's own hardware";

export const DECIDE_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'ranking', 'flip', 'user_checks'],
  properties: {
    wrote_file:  { type: 'boolean', description: 'true if you wrote the decision file' },
    ranking:     RANKING,
    flip:        { type: 'string', enum: FLIP_GRADES, description: 'your flip-check grade from the decision file: dominant = rank 1 and rank 2 lie in different tie groups and rank 1 is at least as good as rank 2 on every criterion, better on at least one and the simpler of the two, robust = the smallest swap is larger than the uncertainty of the input it moves, fragile = it is not, or the tie rule sets no order between them' },
    user_checks: { type: 'integer', description: 'count of entries under `## Checks for the user` in the decision file (0 if none)' },
  },
};

export const decidePrompt = ({ ENV, REPO, list, CONTRIBUTION_DEFECT, TIE_RULE, FLIP_RULE, DECISION_FILE }, files) => `
You are the DECIDER. Rank every option the investigation files hold in one weighted decision matrix. You
rank only those options: the investigation chain builds every option and every combination.
${ENV}
INVESTIGATION FILES (read each VERBATIM, in this order):
${list(files)}
You MAY search the web${REPO ? ' and the codebase' : ''} to fill a gap the files leave.

PROCEDURE:
1. Collect every option of the investigation files under its id, with the contributions it carries. A
   contribution counts in the option it targets and in each option under its \`also fits\`. Each
   defect you find, or that an investigation file records and no file fixes, is a con of that option and
   bears on its cells. ${CONTRIBUTION_DEFECT} The option without that contribution goes under
   \`## Checks for the user\`, with the check that would rank it. A combination the files do not hold goes
   under \`## Checks for the user\` as an untested combination, with the option ids it would join, the
   check that would test it and the result that would change the ranking, and is not ranked. A
   \`combines with\` mark says only that two ranked options compose, and adds no check.
2. Build ONE decision matrix under the rubric: every option and, when not acting is possible, the
   do-nothing option, judged pass or fail on every non-negotiable and scored on every weighted criterion,
   with its weighted total. Each cell cites its source (the investigation file and the
   claim, with the original source it cites) or is marked "own judgment". Never fabricate a citation.
3. RANK every option that passes every non-negotiable by weighted total under the TIE RULE: ${TIE_RULE}
   The file says where a tie group puts a simpler option above a higher total. When the do-nothing
   option ranks first, the answer is not to act.
4. FLIP CHECK: ${FLIP_RULE}
${formatWriteStep(DECISION_FILE)} ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
It holds these sections, in this order:
- \`## Ranking\`: every option that passes every non-negotiable, best first, one line each with its rank,
  title, total, \`combines with\` (the ranks it genuinely composes with) and \`excludes\` (the ranks it is
  mutually exclusive with).
- \`## Options\`: per ranked option, what would be built or done, its pros, its cons and the contributions
  it carries, by id.
- \`## Matrix\`: the matrix table, every option scored.
- \`## Flip check\`: the swap, the grade and any check step 4 names.
- \`## Ruled out\`: each option that fails a non-negotiable, with the non-negotiable, the evidence that
  rules it out (a cited locator, or a complete search of a named scope that found no support) and the
  one observation that would reverse that.
- \`## Changes to investigation facts\`: each fact of an investigation file your own research changed,
  with the old fact, the new fact and the source, or \`None.\`
- \`## Checks for the user\`: each question no agent can settle, ${NO_AGENT_CHECK}, with
  the check and the result that would change the ranking, each option step 1 sends here and each untested
  combination of step 1, or \`None.\` When the decision is about what to test, these checks are part of
  the deliverable.
Every option an investigation file gives an option id, under \`## Options\`, \`## Contributions\` or
\`## Searched\`, appears under \`## Ranking\` or \`## Ruled out\`. A candidate named without an option id is
not an option. Each entry under the rubric's \`## Given options\` that no investigation file gives an
option id goes under \`## Checks for the user\` as a given option no agent weighed, with the check that
would weigh it.
Do NOT modify any repo, stage, or commit.
Return via the schema.`;
