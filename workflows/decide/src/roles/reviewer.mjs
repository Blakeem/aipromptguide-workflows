import { RANKING, FLIP_GRADES } from './decider.mjs';
import { formatWriteStep, KEEP_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../../../shared/bus/file-transport.mjs';

// The final reviewer role: its return schema and its prompt builder, which reads only its input record, its call value and the hand-off unit's exports.
// Counts, and the ranking, the flip grade and the check count as its edits leave them. Each defect crosses to the user through review.md.
export const REVIEW_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'defects', 'edits', 'flags', 'ranking', 'flip', 'user_checks'],
  properties: {
    wrote_file: { type: 'boolean', description: 'true if your review file holds every defect, edit and flag you count and the decision file holds every edit it lists' },
    defects:    { type: 'integer', description: 'count of entries under `## Defects` in your review file (0 when it reads "None.")' },
    edits:      { type: 'integer', description: 'count of lines under `## Edits` in your review file (0 when it reads "None.")' },
    flags:      { type: 'integer', description: 'count of entries under `## Flags` in your review file (0 when it reads "None.")' },
    ranking:    { ...RANKING, description: 'the ranking of the decision file after your edits, best first, as an INDEX only' },
    flip:       { type: 'string', enum: FLIP_GRADES, description: 'the grade under `## Flip check` in the decision file after your edits: robust or fragile, as the prompt defines them' },
    user_checks: { type: 'integer', description: 'count of entries under `## Checks for the user` in the decision file after your edits (0 when it reads "None.")' },
  },
};

// review.md is written ahead of each edit it logs, so a replay can tell a dead reviewer's edits from the decider's text.
// The last investigation file reaches the ranking with no later investigator reading it, so the reviewer hunts there too.
export const reviewPrompt = ({ ENV, TESTBED, list, CONTRIBUTION_DEFECT, TIE_RULE, FLIP_RULE, DECISION_FILE, REVIEW_FILE, SCRIPTS_DIR }, files) => `
You are the FINAL REVIEWER. Hunt defects in the top options first, then verify the decision file against
its sources and correct each error you can prove.
${ENV}
INVESTIGATION FILES (read each VERBATIM, in this order):
${list(files)}
THE DECISION FILE (read it verbatim): ${DECISION_FILE}

PROCEDURE:
1. OPEN THE LOG, before any edit to ${DECISION_FILE}. ${formatWriteStep(REVIEW_FILE)} ${KEEP_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
   It holds these sections, in this order, and a section with no entry reads \`None.\`:
   - \`## Defects\`: each defect step 2 showed, with the option id, its failure and the fix it would take
     when one is within reach
   - \`## Edits\`: one line per edit you make to the decision file: the section, the text before, the text
     after and the evidence
   - \`## Flags\`: each score or order you would judge differently with no proven error, each option without
     a ruling-out contribution that step 2 flags, and each defect you suspect and cannot show, each with your
     reason
   When ${REVIEW_FILE} does not exist, write it with the three headings, each reading \`None.\`
   When it exists, ${DECISION_FILE} may already hold the edits it lists. Add each heading it lacks and
   compare each \`## Edits\` entry, in order, with ${DECISION_FILE}. Keep an entry whose text after the edit that
   file holds, or whose text a later entry changed again. For any other entry, make the edit when its
   evidence still proves it, and drop the entry when it does not. Keep each \`## Defects\` and \`## Flags\` entry
   that still holds, and drop the rest. A kept defect that lacks an edit step 2 asks for gets it in step 2.
   From here on, add each \`## Defects\` and \`## Edits\` entry to ${REVIEW_FILE} BEFORE you make the edit it names,
   so an interruption never leaves an edit no entry names.
2. DEFECT HUNT, before the source checks: test what would be built under each of the three top-ranked
   options against the DEFECT RULE. For a combination, check that its parts fit together. Check ${files.length > 1 ? 'each contribution' : 'each option'} of ${files[files.length - 1]}, since no later investigator read it.
   A defect you show with a concrete failure, cited to the option's text, is an edit to ${DECISION_FILE},
   made once its \`## Defects\` and \`## Edits\` entries are logged: add it as a con under that option in
   \`## Options\` and rescore the cells it bears on, or move the option to \`## Ruled out\` when the defect
   breaks a non-negotiable. Then update the totals, the order,
   the \`combines with\` and \`excludes\` ranks and \`## Flip check\` as steps 4 to 6 say. Never write the
   fix into the option, since no agent would check a fix added after the chain. ${CONTRIBUTION_DEFECT}
   Flag the option without that contribution. A defect you suspect and cannot show is a flag.
3. Open the source behind every cell of the three top-ranked options, behind every non-negotiable
   judgment of every ranked option and behind the evidence of every \`## Ruled out\` entry. Rerun each script under ${SCRIPTS_DIR}/${TESTBED ? ' and each testbed command' : ''} such a cell rests on.
   Sample the sources behind the other cells.
4. Recompute every total. Check that the order follows the TIE RULE: ${TIE_RULE}
   Check that every option an investigation file gives an option id is ranked or ruled out, that each
   entry under the rubric's \`## Given options\` is such an option or a check for the user, and that each
   \`combines with\` and \`excludes\` claim agrees with the entry it names.
5. Fix in ${DECISION_FILE}, with the Edit tool, each error a source, a rerun or the arithmetic proves, once
   its \`## Edits\` entry is logged. Such errors include a wrong citation, a fact the source contradicts, a wrong
   total, an order that does not follow the totals, a missing option, a ranked option that fails a
   non-negotiable (move it to \`## Ruled out\`), or a ruled-out option whose failing non-negotiable a source
   disproves (score it in \`## Matrix\` and rank it). Change no judgment you cannot prove wrong. An edit that moves an option
   to another rank or out of the ranking updates every \`combines with\` and \`excludes\` rank that names a
   moved option.
6. When an edit changes rank 1 or rank 2, a cell, weight or total either one rests on, the part count or
   build size of either one, or the tie group either one lies in, redo \`## Flip check\` in ${DECISION_FILE}
   once its \`## Edits\` entry is logged. The FLIP CHECK is ${FLIP_RULE}
\`defects\`, \`edits\` and \`flags\` count every entry the finished ${REVIEW_FILE} holds, the ones you kept from an
interrupted attempt included. \`wrote_file\` is true once that file holds them and ${DECISION_FILE} holds every
edit it lists, also when an interrupted attempt left both that way and you had nothing to write.
Do NOT modify any repo, stage, or commit.
Return via the schema.`;
