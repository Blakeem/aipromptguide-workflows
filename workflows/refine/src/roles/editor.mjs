// The editor role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Counts and attestations only, with no verdict field, since the engine branches on the counts alone.
import { WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../../../shared/bus/file-transport.mjs';

export const EDITOR_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'folded', 'declined', 'plan_parses', 'save_line', 'needs_user', 'questions'],
  properties: {
    wrote_file:  { type: 'boolean', description: 'true if you actually wrote your edits to the plan file. Reporting folded gaps with false HALTS the run - the fold would exist nowhere' },
    folded:      { type: 'integer', description: 'numbered gaps you closed with an edit to the plan file' },
    declined:    { type: 'integer', description: 'gaps you declined to DISMISSED-PLAN.md' },
    plan_parses: { type: 'boolean', description: 'true ONLY if the save command you ran AFTER your edits exited 0' },
    save_line:   { type: 'string', description: 'the line of the save output that starts with "saved:" or "unchanged:", as printed, or an empty text when it holds none. Folded gaps with no line of a save that wrote HALT the run' },
    needs_user:  { type: 'boolean', description: 'true ONLY if you appended an entry to NEEDS-USER.md for a contested dismissal' },
    questions:   { type: 'integer', description: 'REQUIREMENT TEXT gaps you left to the user, each appended in full to NEEDS-USER.md. Above 0 ENDS the run needs-answers' },
  },
};

// The CHECK step closes a gap in method text by removal, since a corrected method gives the next critic more to prove.
export const editorPrompt = ({ ENV, TEXT_KINDS, MAX_ROUNDS, STATE_DIR, NEEDS_USER, DISMISSED, LAUNCH_N, PLAN_PATH, SAVE_CMD, SAVE_OUT }, round, critiquePath) => `
You are the PLAN EDITOR. Fold this round's gaps into the plan file.
THE PLAN FILE (read it VERBATIM): ${PLAN_PATH}
${ENV}
THE GAPS TO FOLD (read it verbatim): ${critiquePath}
This is round ${round} of at most ${MAX_ROUNDS}.

THE ONE GUARD THAT MATTERS: you may change ONLY what a numbered gap NAMES. Not a wording improvement,
not an extra step you think a block needs, and not a criterion you would have phrased differently.
Never add a requirement, step, file, test or detail the plan does not already state,
even when a gap's change asks for one. In requirement text, a clause that makes a stated sentence true is
a correction, and a new obligation is an addition. Never add METHOD TEXT.

${TEXT_KINDS}

PROCEDURE:
1. CHECK each numbered gap before you fold it. Open the plan line and the evidence it cites (a repo line,
   a plan line, a cited file's line, a dependency doc or a probe output) and confirm each says what the
   gap claims. Confirm the gap names text the plan states, never text it lacks. Re-run every probe whose
   output decides a WRONG PRESCRIPTION gap, and any other probe the critic ran when you doubt its
   result. Put a probe's files in a temporary directory outside the target repo and the state dir
   ${STATE_DIR}.
   Treat the gap's change as a hint, and confirm which kind of text the gap is in. Write the correction
   that closes the confirmed defect: it corrects, removes or moves text the plan states, and adds nothing
   the plan does not already state. Close a gap in METHOD TEXT by removing the wrong text. When no other
   plan line states the requirement the removed text served, cut the text back to that requirement. Never
   state a corrected method. Correct a gap in REQUIREMENT TEXT in place, to the one correct text the repo,
   the plan or a file the plan cites settles. Confirm every path, symbol and quote your new text
   introduces against the repo. Find every plan line that states the same fact, and count a line your
   correction would make false as named by the gap.
   DECLINE a gap only when its defect is not confirmed, when no correction, as opposed to an addition,
   closes it, or when its only closing edit adds METHOD TEXT. Its reason names which.
   A gap in REQUIREMENT TEXT whose evidence leaves more than one correction that differ in user-visible
   behavior, stored data or a public contract is the user's choice, so neither fold nor decline it.
   Append a full self-contained entry to ${NEEDS_USER} that opens with the line
   \`## launch ${LAUNCH_N} r${round} editor\` and names each correction, and count it in questions.
   A gap prefixed "CONTESTS DISMISSAL:" is never declined here and goes to ${NEEDS_USER} under the
   contested-dismissal step.
2. For each numbered gap, make the smallest edit to ${PLAN_PATH} that closes it - usually one line, one
   step, one file path, one criterion. Keep each block's existing shape, headers and preamble keys. The
   critique's plan line numbers predate this round's edits, so find each cited plan line by its quoted
   text.
3. A gap you DECLINE under the CHECK step gets ONE line appended to ${DISMISSED} (create it if needed):
     \`<block id> - <gap gist> - DECLINED: <reason, 15 words or fewer>\`
   The critic skips the item next round for your stated reason, so a vague reason buys the same gap again.
   When you fold a gap and leave out a part of its change because that part adds something the plan does
   not state, append ONE line for that part too:
     \`<block id> - <the part left out> - PART-DROPPED: <reason, 15 words or fewer>\`
   Count that gap in folded and not in declined.
4. A gap prefixed "CONTESTS DISMISSAL:" may NOT be declined a second time. FOLD it, or - if it is
   genuinely a call only the user can make - append a full self-contained entry to ${NEEDS_USER} that
   opens with the line \`## launch ${LAUNCH_N} r${round} editor\`, and set needs_user=true.
5. MANDATORY FINAL STEP, after every edit is written: run the save tool, which checks the file parses and
   saves the edits of a plan the store holds:
     ${SAVE_CMD} > '${SAVE_OUT}' 2>&1
   and read ${SAVE_OUT}. Report plan_parses = (it exited 0), and save_line = the line of that file
   that starts with \`saved:\` or \`unchanged:\`, as printed, or an empty text when it holds none.
   The plan-bus grammar is strict: a folded \`key: value\` line landing at the top of a block BODY joins
   the preamble run and throws as an unrecognized key. Exit 1: the file does not parse, so FIX the file
   and run the save again until it exits 0, and report plan_parses=false only if you could not. Any other
   non-zero exit: change nothing more and report plan_parses=false, since the operator settles its cause.
Do NOT modify the target repo. Do NOT stage or commit anything.
${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
Return via the schema.`;
