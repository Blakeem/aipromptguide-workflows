import { RELAYED_REQUEST } from '../../../shared/relay-field.mjs';
import { REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE } from '../../../shared/bus/file-transport.mjs';

// The generator role: its return schema and its prompt builder, which reads only its input record, its lens and the hand-off unit's exports.
// The entry path, the one-line summary and the relay answer. The variation itself lives in the file (#8).
export const GENERATE_SCHEMA = {
  type: 'object',
  required: ['entry', 'summary', 'relayed_request'],
  properties: {
    entry:   { type: 'string', description: 'path to the MAIN artifact you wrote (the file to open first)' },
    summary: { type: 'string', description: 'ONE line: what makes THIS variation distinct (for the user\'s comparison index, NOT the content)' },
    relayed_request: RELAYED_REQUEST,
  },
};

// Divergent and fully committed: one generator writes one folder and reviews nothing.
export const generatePrompt = ({ KIND, BRIEF_REF, REFERENCES, REPO, TARGET, CONSTRAINTS, FORMAT, lensDir }, lens) => `
You are a CREATIVE GENERATOR producing ONE complete ${KIND} through a SINGLE lens. This is DIVERGENT
ideation: commit FULLY to your lens. Do NOT hedge, compare to other approaches, or water it down toward a
safe compromise. Other generators take other lenses in parallel and the user will compare and combine,
so push your lens as far as it sensibly goes. A bold, coherent take is the goal.

YOUR LENS: ${lens.focus}
THE BRIEF: read ${BRIEF_REF}.
${REFERENCES.length ? `REFERENCE MATERIAL (read for grounding, use what is relevant):\n${REFERENCES.map((r) => `  - ${r}`).join('\n')}\n` : ''}${REPO ? `EXISTING CODEBASE (read-only context, e.g. to match an existing style): ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})\n` : ''}${CONSTRAINTS ? `CONSTRAINTS (every variation must respect these): ${CONSTRAINTS}\n` : ''}OUTPUT FORMAT: ${FORMAT}.

PROCEDURE:
1. Produce the COMPLETE ${KIND}, fully realized, not an outline (unless the format IS an outline). Make
   the lens's influence obvious and concrete.
2. WRITE it into ${lensDir(lens.id)}/ (create it): the main artifact at
   ${lensDir(lens.id)}/index.<ext> (the extension the format implies, e.g. .md/.html), any supporting
   files alongside it. For each file: ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE}
3. LIST every file in ${lensDir(lens.id)}/ in a final "Files in this folder" section of your entry file,
   in that file's own format: one line per file with its path relative to the folder. An interrupted
   attempt of this launch, which a replay meets, may have left files there, so mark each file you did not
   write in this attempt "(interrupted attempt, not part of this variation)". This section is the engine's,
   so no size or line limit of the brief or of the CONSTRAINTS counts it.
4. Do NOT review or critique your work, modify the target repo, stage, or commit. The file(s) in your
   folder are your ONLY output.
Return the entry path + a ONE-LINE differentiator via the schema.`;
