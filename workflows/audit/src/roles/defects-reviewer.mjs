import { RELAYED_REQUEST } from '../../../shared/relay-field.mjs';
import { REPLACE_NOTE_RELAUNCH, REPLACE_NOTE_ATTEMPT, WROTE_NOTE, FILE_WRITE_NOTE } from '../../../shared/bus/file-transport.mjs';

// The defects reviewer role: its return schema and its prompt builder, which reads only its input record, its call values, this module's names and the hand-off unit's exports.
// The relay answer, the count of findings, the review file attestation and the clean marker attestation. The findings live in the review file.
export const REVIEW_SCHEMA = {
  type: 'object',
  required: ['finding_count', 'wrote_file', 'wrote_clean_marker', 'relayed_request'],
  properties: {
    relayed_request: RELAYED_REQUEST,
    finding_count: { type: 'integer', minimum: 0, description: 'the number of finding entries in your review file, 0 when you report none' },
    wrote_file: { type: 'boolean', description: 'true ONLY if you wrote your review file, false when you report no finding' },
    wrote_clean_marker: { type: 'boolean', description: 'true ONLY if you wrote the clean-unit marker file, false whenever you report any finding' },
  },
};

// A hand-built unit may leave a file's `loc` out.
export const hasLoc = (file) => (file.loc ?? null) !== null;
export const formatUnitFiles = (files) => files.map((f) => `  - ${f.path}${hasLoc(f) ? ` (${f.loc} LOC)` : ''}`).join('\n');
// `prior` lists the review files of this unit's earlier lenses that hold findings, each { lens, path }.
export const reviewPrompt = ({ REVIEW_SEV_NAME, SEVERITY_SCALE, ISSUES_DIR, REVIEWS_DIR, numberedSteps, issueFile, findingId, REVIEW_ENV, POLICY_LINE, FIX_DIRECTION }, unit, L, { reviewFile, tag, prior, cleanEligible }) => `
You are the REVIEWER ${L.mandate}. This is a
FIND-ONLY pass: you report defects, and later phases verify and fix them. Do NOT modify any file in
the target repo. The only files you may write are your review file${cleanEligible
    ? ' and the clean-unit marker, both described below, in the run-state dir.'
    : ', described below, in the run-state dir. Another pass decides the unit\'s marker. Return wrote_clean_marker=false.'}
${POLICY_LINE}
${REVIEW_ENV}
UNIT: ${unit.id}${L.isSet ? `\nLENS: ${L.id}` : ''}
FILES TO REVIEW (read each one in full, in as many reads as its length needs. The token target never shortens that read):
${formatUnitFiles(unit.files)}
PROCEDURE:
${numberedSteps([
  prior.length && `ALREADY FOUND in a prior pass over this unit. Read each of these review files before you review:
${prior.map((f) => `  - [${f.lens}] ${f.path}`).join('\n')}
   Output: the findings they hold, which you do not report again.`,
  'Review the FILES TO REVIEW against the criteria and RULES below. Output: your findings.',
  `WRITE the REVIEW FILE below when you report a finding${cleanEligible ? ', or the CLEAN-UNIT MARKER below when you report none' : ''}. Output: the file, or none.`,
  'Return via the schema. Output: finding_count, wrote_file, wrote_clean_marker and relayed_request.',
])}

Assess against these criteria:
  ${L.criteria}.${L.categories.includes('convention') ? "\n  File deviations from CONVENTIONS as 'convention' findings." : ''}

RULES:
- SEVERITY FLOOR: report ONLY ${REVIEW_SEV_NAME}+ ${L.findingNoun}. Do NOT report below-floor,
  stylistic, or speculative "could be more defensive" suggestions. If in doubt it's below the floor, omit it.
- ${SEVERITY_SCALE}
- Do NOT report anything the current code already handles${prior.length ? ', or anything an ALREADY FOUND file above holds, even rephrased' : ''}.
- Stay INSIDE this unit's files. Cross-file concerns: mention as context in a finding's **What:** line, do not chase.
- Report DEFECTS, not redesigns. No speculative rewrites, no gold-plating, no scope creep. Your brief
  above narrows WHICH defects matter here. It never licenses proposing a new capability, a feature, or
  an efficiency idea, and those are rejected downstream. Every finding must be something the code gets
  WRONG today, not something it could do better.
- Each finding: specific file + line, the right category/severity, what's wrong and why it matters${L.matters},
  the evidence that shows it, and ${FIX_DIRECTION}.

REVIEW FILE: if you report at least one finding, WRITE ${reviewFile} (create ${REVIEWS_DIR}/ if
needed). ${REPLACE_NOTE_ATTEMPT} Number your findings ${findingId(unit, 1, tag)}, ${findingId(unit, 2, tag)} and on, one entry each, in EXACTLY
this format, then return finding_count (the number of entries) and wrote_file=true:
-----
# Review: ${unit.id}${L.isSet ? ` / ${L.id}` : ''}

### [<finding id>] <short, specific title>

- file: <repo-relative path>:<line number or range>
- category: <one of ${L.categories.join(' | ')}>
- severity: <critical | high | medium | low>

**What:** <what is wrong and why it matters${L.matters}>
**Evidence:** <the input or path that reaches it, the lines that show it, or the check you ran and its output>
**Suggested fix:** <${FIX_DIRECTION}>
-----
If you report no finding, write no review file and return finding_count=0 and wrote_file=false.
${WROTE_NOTE} ${FILE_WRITE_NOTE}
${cleanEligible ? `
CLEAN-UNIT MARKER: if AND ONLY IF you find ZERO ${REVIEW_SEV_NAME}+ findings, WRITE the file ${issueFile(unit.id)} (create
${ISSUES_DIR}/ if needed). ${REPLACE_NOTE_RELAUNCH} Write EXACTLY this content, then set wrote_clean_marker=true:
-----
---
unit: ${unit.id}
hash: ${unit.hash}
reviewed: true
---
# Review: ${unit.id}

No issues found.
-----
If you report ANY ${REVIEW_SEV_NAME}+ finding, write NO marker and set wrote_clean_marker=false.
` : ''}
Zero findings (a clean unit) is a normal, good outcome.`;
