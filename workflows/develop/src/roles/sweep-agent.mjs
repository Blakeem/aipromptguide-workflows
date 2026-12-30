// The sweep agent role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Its return holds wrote_file, complete, gap_count and suite_result. The gaps live in the sweep file.
import { REPLACE_NOTE_ATTEMPT, WROTE_NOTE } from '../../../shared/bus/file-transport.mjs';

export const SWEEP_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'complete', 'gap_count', 'suite_result'],
  properties: {
    wrote_file: { type: 'boolean', description: 'true ONLY if you wrote the sweep file' },
    complete: { type: 'boolean', description: 'true if no goal-coverage gaps were found' },
    gap_count: { type: 'integer', description: 'the number of gaps you wrote to the sweep file, 0 when none' },
    suite_result: { type: 'string', description: 'observed outcome of running the FULL gates (or why they were not run)' },
  },
};

// The rules contradictionIn reads. A complete sweep beside a gap would leave the gaps in its file unread.
export const SWEEP_CONTRADICTIONS = [
  { says: 'complete true with a gap_count above 0', holds: (ret) => ret.complete === true && Number(ret.gap_count) > 0 },
];

export const sweepPrompt = ({ COMMIT, STATE_DIR, LAUNCH_DIR, PLAN_FILES, DECISIONS, SWEEP_FILE, RETIRED_LINES, RETIRED_AMENDMENTS, ENV, GATE_RUN, FIX_DIRECTION, spotCheckStep }, doneIds, commits) => `
You are the FINAL COMPLETENESS SWEEP. Every block is done and its work is ${COMMIT ? 'COMMITTED' : 'STAGED'}. Verify, against the
repo itself, that the GOAL is fully achieved. Find what the plan MISSED.
Read the approved plan file(s) VERBATIM and IN FULL (ENV's rule to read only the SPECIFIC plan text you need does not apply to
this role, and for this role "the files this block touches" means the files the goal or the plan names,
every file in ${COMMIT ? "this launch's commits" : 'the staged diff'}, and every file a step-1 grep hits): ${PLAN_FILES.join(' , ')}.
${ENV}
COMPLETED BLOCKS: ${doneIds.join(', ')}
Before step 1, READ ${DECISIONS} and every ${STATE_DIR}/AMENDED-<id>.md (list ${STATE_DIR}/ to find them), each
only if it exists. ${RETIRED_LINES} ${RETIRED_AMENDMENTS}
An escalated default in ${DECISIONS} records a choice routed to the user and the default the
developer took, and you hold it as acceptance holds it. Unless the reason it gives is false, a goal hit it
covers is no gap. Every other line and amendment records a developer's claim, which excuses a goal hit only
once you confirm it against the code.
Where a block's text explicitly excludes something the goal line covers, the block's text decides. A goal
hit that no block's text names or excludes is still a gap.

PROCEDURE (read-only except step 4):
1. RE-DERIVE the change surface from the GOAL: grep the target repo for every pattern/API/symbol the goal
   replaces or touches. Any hit that should have been converted but wasn't = a gap. Record hit counts.
   Also grep every guide and README in the repo, including those of other components, for each file name,
   phrase or behavior the goal moves or renames.
2. Run the gates and record the real outcome. ${GATE_RUN('sweep')} If the GOAL implies whole-suite green at the end, a red suite is a gap. If a red tail is
   expected, say which failures look expected vs surprising.
3. ${spotCheckStep(commits)} Look for suspiciously-untouched areas the GOAL names.
4. WRITE ${SWEEP_FILE} (create ${LAUNCH_DIR}/ if needed). ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} It holds the suite result, then each gap (title + file:line evidence + a suggested
   follow-up block that gives ${FIX_DIRECTION}) — or "No gaps found." Do NOT modify source code, stage, or commit.
Report ONLY material, in-GOAL gaps — not improvements, not pre-existing issues. Return via the schema,
with wrote_file=true ONLY if you wrote ${SWEEP_FILE}, and gap_count = the number of gaps you wrote to it
(0 when none). Each gap's detail goes only in ${SWEEP_FILE}.`;
