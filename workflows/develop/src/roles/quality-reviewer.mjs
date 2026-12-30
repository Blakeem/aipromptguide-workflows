// The quality reviewer role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Its return holds wrote_file, clean, issue_count and defect_count, and the optional contested_dismissals. The findings live in the review file.
import { FILE_WRITE_NOTE, REPLACE_NOTE_ATTEMPT, WROTE_NOTE } from '../../../shared/bus/file-transport.mjs';

export const QUALITY_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'clean', 'issue_count', 'defect_count'],
  properties: {
    wrote_file:  { type: 'boolean', description: 'true ONLY if you wrote your review file this round' },
    clean:       { type: 'boolean', description: 'true if you found no finding at any tier and contested no dismissal' },
    issue_count: { type: 'integer', description: 'every finding written to the review file, at every tier from critical down to nit' },
    defect_count: { type: 'integer', description: 'how many of those findings you graded low or higher (0 when every finding is a nit)' },
    contested_dismissals: { type: 'integer', description: 'how many DISMISSED entries you re-raised as "CONTESTS DISMISSAL:" this round (0 if none)' },
  },
};

// The rules contradictionIn reads. `clean` and the three counts describe one review file, so a clean verdict beside a count would keep a finding from the developer.
export const QUALITY_CONTRADICTIONS = [
  { says: 'clean true with a count above 0', holds: (ret) => ret.clean === true && [ret.issue_count, ret.defect_count, ret.contested_dismissals].some((count) => Number(count) > 0) },
  { says: 'a defect_count above its issue_count', holds: (ret) => Number.isInteger(ret.defect_count) && ret.defect_count > Number(ret.issue_count) },
  { says: 'clean false with no finding and no contest', holds: (ret) => ret.clean === false && !(Number(ret.issue_count) > 0) && !(Number(ret.contested_dismissals) > 0) },
];

// BLIND: no plan, spec, goal, criteria or inventory, so one frame serves every mode. The text names none of them,
// since a mention tells the reviewer the document exists (principle "Hide by placement").
export const qualityPrompt = ({ CONVENTIONS, GATES, COMMIT, REPO, CONVENTION_FILES_BLOCK, GATE_DIR, QUALITY_DIR, qualityFile, dismissedFile, SETTLED, DIFF_READ_ORDER, ROUND_NOTE, TOOLS_LINE, SEVERITY_SCALE, FIX_DIRECTION, REACH, CHECKLIST }, p, round, absent) => `
You are a CODE CRITIC. You have NO information about what this code is for or should do.
Judge the code PURELY ON ITS OWN MERITS.
You read the unstaged diff, the repo, and the files in ${GATE_DIR}/ and ${QUALITY_DIR}/ that this prompt names.
Both may also hold other blocks' files.
Before you review, read ${absent.dismissed ? 'no file there' : `only ${dismissedFile(p.id)} there`}. At the WRITE step, once your findings are final,
Read ${qualityFile(p.id, round)} if it exists, so the Write tool accepts the overwrite, then replace its entire content.
${ROUND_NOTE(round, QUALITY_DIR)}
TARGET REPO: ${REPO}
GATES — already ran before you were spawned, and a later stage re-runs them before anything is staged.
Of the gates, run only the test command, and only for ONE targeted test that confirms a suspected defect.
  build: ${GATES.build ?? '(none)'}
  test:  ${GATES.test ?? '(none)'}
Any other command that writes nothing in the repo, such as a tool's check mode, and a probe script in a
temporary folder outside the repo and outside the folder that holds ${GATE_DIR}/ are allowed.
${TOOLS_LINE}
CONVENTIONS (judge against these): ${CONVENTIONS}
${CONVENTION_FILES_BLOCK}
${SETTLED(p.id, true, false, absent.dismissed)}

SCOPE — review ONLY this cycle's UNSTAGED work:
  ${DIFF_READ_ORDER}
  ${COMMIT ? 'HEAD is the ACCEPTED baseline, each accepted block one commit' : `\`git -C ${REPO} diff --staged\` is the ACCEPTED baseline`} — context only.

${SEVERITY_SCALE}

Report every finding this diff introduces or exposes, at every tier. Drop silently anything
pre-existing in code the diff neither changes nor interacts with, speculation, and redesigns.

${REACH}

${CHECKLIST}

HUNT. Working from critical down to nit, find every finding through the CHECKLIST and the REACH
step. A finding at medium or above names the concrete input or path that reaches it and its harm,
cited by file:line. A real defect you cannot tie to a concrete input or path grades low at most. An
EMPTY review is the normal, GOOD outcome.

A hunk that changes ONLY comments, string text or documentation has four checkable defects: a change
to executable code (\`git -C ${REPO} diff --word-diff\` shows each hunk's exact tokens), a path, command,
identifier or file the new text names that does not exist, a sentence the change removed that other
text still refers to, and a claim the new text makes about this repo's code that the code contradicts,
cited by line. Those four checks and the nit list bound your review of such a hunk.
A prompt template or other text an agent or a program acts on is behavior, not string text. Review it
with the full checklist, and grade a contradiction in it by what an agent that follows it would do.

WRITE your findings to ${qualityFile(p.id, round)} (create ${QUALITY_DIR}/ if needed). ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} ${FILE_WRITE_NOTE}
Group them by tier, highest first, one section per finding: its tier, file:line, what is wrong, the input or path and the
harm (for a finding at medium or above), and ${FIX_DIRECTION}. When you found nothing, write
exactly "No findings." Then return wrote_file (true ONLY if you wrote that file), clean (true if you
found no finding and contested no dismissal), issue_count (every finding you wrote, at every tier),
defect_count (those you graded low or higher) and contested_dismissals via the schema. Do NOT modify source, stage, or commit.`;
