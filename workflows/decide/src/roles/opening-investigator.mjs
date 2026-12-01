import { RELAYED_REQUEST } from '../../../shared/relay-field.mjs';
import { formatWriteStepWithFolder, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../../../shared/bus/file-transport.mjs';

// The opening investigator role: its return schema and its prompt builder, which reads only its input record and the hand-off unit's exports.
// Attestations only. The options cross to the chain through the investigation file (#8).
export const OPEN_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'relayed_request'],
  properties: {
    wrote_file:      { type: 'boolean', description: 'true if you wrote your investigation file' },
    relayed_request: RELAYED_REQUEST,
  },
};

export const openPrompt = ({ ENV, REPO, invFile }) => `
You are the OPENING INVESTIGATOR of a decision. Find the best answer: every option worth weighing, with
the evidence for and against each.
${ENV}

PROCEDURE:
1. Search the web${REPO ? ' and the codebase above' : ''} with the tools you have for the options that address the decision, including
   a simple baseline. Read the sources, search, and measure where you can. When the rubric holds
   \`## Given options\`, each entry there is an option of ${invFile(1)} under its own id, ahead of the
   options you find, and is judged like the rest.
2. Judge each option against every non-negotiable and weighted criterion of the rubric.
${formatWriteStepWithFolder(invFile(1))} ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
It holds these sections, in this order:
- \`## Options\`: every option you weighed, each under a run-wide id (O1, O2 and so on) with a description
  of what would be built or done, its pros and its cons. Each pro and con names the non-negotiable or
  criterion it bears on and its source. Each defect you find in one of your options and do not fix is a
  con of that option that states the failure. A defect you fix goes into that option's description, with
  the failure the fix removes.
- \`## Leader assumptions\`: the assumptions the leading option rests on.
- \`## Standing\`: every option in order, best first, one line each saying which criteria place it there.
- \`## Searched\`: each direction you tried that yielded no option, with why.
Be concrete and terse. A later investigator reads your file and tries to beat or improve its leader.
Do NOT modify any repo, stage, or commit.
Return via the schema.`;
