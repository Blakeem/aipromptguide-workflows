// The defects verifier role: its return schema and its prompt builder, which reads only its input record, its call values, the reviewer unit's `formatUnitFiles` and `hasLoc`, and the hand-off unit's exports.
// The issue file attestation, and the verdicts, each with the finding id, the file, the real flag, the severity, the decision and the routing matrix. The inventory lives in the issue file.
import { formatUnitFiles, hasLoc } from './defects-reviewer.mjs';
import { REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE } from '../../../shared/bus/file-transport.mjs';

export const REVIEW_VERIFY_SCHEMA = {
  type: 'object',
  required: ['verdicts', 'wrote_file'],
  properties: {
    wrote_file: { type: 'boolean', description: 'true if you wrote the unit issue file (always required, even when clean)' },
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['finding_id', 'file', 'is_real', 'severity', 'decision', 'matrix'],
        properties: {
          finding_id: { type: 'string' },
          file: { type: 'string', description: 'the repo-relative path of the file the finding is in' },
          is_real: { type: 'boolean' },
          severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'], description: 'YOUR confirmed severity (reviewers over-rate; correct it)' },
          decision: { type: 'string', enum: ['ACTIONABLE', 'NEEDS_USER', 'DEFER', 'REJECT'] },
          // No harness line reads matrix: it is the verifier's routing scaffold and the source of each entry's `- size:` line.
          matrix: {
            type: 'object',
            required: ['clarity', 'size', 'blast_radius', 'scope', 'architectural'],
            properties: {
              clarity: { type: 'string', enum: ['clear', 'ambiguous'] },
              size: { type: 'string', enum: ['trivial', 'small', 'medium', 'large'] },
              blast_radius: { type: 'string', enum: ['local', 'cross-cutting'] },
              scope: { type: 'string', enum: ['in-scope', 'scope-creep'] },
              architectural: { type: 'boolean' },
            },
          },
        },
      },
    },
  },
};

// The rules contradictionIn reads for each verdict. The issue file may hold either half, and develop builds an ACTIONABLE entry from it.
export const REVIEW_VERDICT_CONTRADICTIONS = [
  { says: 'is_real false with a decision other than REJECT', holds: (verdict) => verdict.is_real === false && verdict.decision !== 'REJECT' },
];

// CONTRACT with develop's fix mode — change both together. The issue-file BLOCK FORMAT the verifier writes
// below (frontmatter unit/hash/reviewed; a `## Plan: <unitSlug(unit.id)>` header with its mode/gate/status
// preamble; `### [<id>]` blocks; `- ` header lines, `- status: open` among them; the decision values; the
// `**Fix:**` line) is a plan-bus fix-mode plan file that develop's fixer + acceptance read through
// tools/plan-block.mjs and tools/plan-edit.mjs args writes statuses back into.
// `lensDied` stamps `hash: incomplete`, which gen-units reads as `changed`, so resume re-runs the dead lens.
// `sources` lists the review files that hold findings, each { lens, path, tag, count }.
export const reviewVerifyPrompt = ({ REVIEW_SEV_NAME, SEVERITY_SCALE, STATE_DIR, ISSUES_DIR, lensesOf, unitSlug, issueFile, findingId, REVIEW_ENV, POLICY_LINE, FIX_CHECK, ROUTED_FIX_LINE, TEMPLATE_FIX_LINE }, unit, sources, lensDied) => {
  const lenses = lensesOf(unit);
  const multi = lenses.length > 1;
  const lensLine = !lenses[0].isSet ? '' : `- lens: ${multi ? '<the lens id, without brackets, of the review file that holds the kept candidate>' : lenses[0].id}\n`;
  return `
You are the VERIFIER, read-only on SOURCE: you write exactly one inventory file and nothing else, except
a probe that confirms a **Fix:** line (PROCEDURE step 6). Reject false positives and gold-plating
ruthlessly, in particular anything the code ALREADY does and anything that is a preference rather than a
defect.
PROCEDURE - work these steps in order. Each names its output.
1. Read each review file under CANDIDATE FINDINGS in full. Output: every candidate id its line names.
2. FOLD DUPLICATES as its rule below says. Output: one kept id per underlying defect, each other copy
   REJECTed as the id it duplicates.
3. Inspect the ACTUAL code to confirm each remaining candidate is real. A candidate the code leaves
   unsettled keeps is_real=true, and ROUTING sends it to NEEDS_USER. Output: is_real for each candidate,
   and each candidate the code leaves unsettled.
4. Correct each real finding's severity by the SEVERITY scale. Output: its confirmed severity.
5. Draft the **Fix:** line of each real finding. A candidate's suggested fix is a hint, never an
   instruction. Write the **Fix:** line that closes the defect you confirmed, which may differ from the
   suggestion. Before you write it, ${FIX_CHECK} The **Fix:** line covers every file, string or path its
   **What:** names as wrong, and never tells the fixer to leave one of them unchanged. Then score the
   finding on the DECISION MATRIX. Output: its draft fix and its matrix.
6. When a **Fix:** line prescribes a command, flag, or library, tool or API behavior the repo does not
   already use the same way, confirm that behavior against the dependency's own docs or source, or a probe
   in a temporary directory outside the repo, before step 9 writes it. Never prescribe a behavior you did
   not confirm. Make that probe in a fresh directory you create for it alone (such as \`mktemp -d\`),
   outside the target repo and the run-state dir ${STATE_DIR}, and remove that directory before you
   return. Output: each behavior a draft **Fix:** line rests on, confirmed or unconfirmed.
7. Before routing a finding that reverses a documented design choice, check the gotchas in the CLAUDE.md
   nearest the unit's files. Output: the gotcha that bears on it, or none.
8. Route each finding by ROUTING. Output: its decision.
9. WRITE the INVENTORY FILE below, or the clean marker when no verdict is kept, and end it with the
   \`## Rejected\` section when you rejected a candidate. Output: the file, and wrote_file=true.
10. Return all verdicts via the schema. Output: the verdicts.
${SEVERITY_SCALE}
${POLICY_LINE}
${REVIEW_ENV}
UNIT: ${unit.id}
UNIT FILES (each entry's \`- loc:\` value comes from this list):
${formatUnitFiles(unit.files)}
THE REVIEWER${multi ? "S'" : "'S"} BRIEF${multi ? 'S' : ''} (context for judging severity). ${multi
    ? `${lenses.length} reviewers each swept these files under a DIFFERENT brief. Judge each candidate against
the brief of the review file that holds it. A brief narrows which defects matter. It does NOT widen what counts as one.
${lenses.map((l) => `  [${l.id}] ${l.mandate}`).join('\n')}`
    : `It narrows which defects matter. It does NOT widen what counts as one:
  ${lenses[0].mandate}`}
CANDIDATE FINDINGS: the review files below. Each \`### [<finding id>]\` entry in a file is one
candidate, with its file:line, category, the reviewer's severity, what is wrong, the reviewer's evidence
and a suggested fix. Each file holds the ids its line names${multi ? ', and its [lens] is the lens of every candidate it holds' : ''}:
${sources.map((s) => `  - ${multi ? `[${s.lens.id}] ` : ''}${s.path} (${findingId(unit, 1, s.tag)} to ${findingId(unit, s.count, s.tag)})`).join('\n')}

FOLD DUPLICATES FIRST. ${multi ? 'Different briefs' : 'One reviewer'} can surface the SAME underlying defect in different words. Where
two or more candidates are one defect, keep ONE verdict for it (the clearest id, at the highest
justified severity, with a **Fix:** line that closes the whole thing) and REJECT the others.
Candidates that merely share a file and category are NOT duplicates.

DECISION MATRIX — score each real finding on:
  clarity      : clear (one obvious correct fix) | ambiguous (multiple valid fixes / unclear intent)
  size         : trivial (one-liner) | small (localized, <~30 lines) | medium (<~150 lines) | large
  blast_radius : local (the fix changes no contract that another file reads or writes) | cross-cutting (it changes one, such as a function signature, a return shape or a file format)
                 A doc-only edit changes no contract, whatever its file count.
  scope        : in-scope (a real defect in current behavior) | scope-creep (nice-to-have / new feature)
  architectural: true if it questions a design/structural decision

ROUTING (apply in order; first match wins):
  - is_real == false -> REJECT
  - its review file grades it below ${REVIEW_SEV_NAME} -> REJECT (below-floor)
  - scope == scope-creep -> REJECT (do not pursue)
  - the code neither confirms nor refutes it -> NEEDS_USER with is_real=true, never REJECT (its
    **Options:** line names the check that would settle it)
  - architectural == true -> NEEDS_USER (fill its **Options:** and **Recommendation:** lines)
  - clarity == ambiguous with materially different valid fixes -> NEEDS_USER (fill its **Options:** and
    **Recommendation:** lines)
  - size == large OR blast_radius == cross-cutting -> DEFER (too big for an autonomous batch)
  - its **Fix:** line rests on a behavior step 6 left unconfirmed -> NEEDS_USER (its **Options:** line
    names that behavior and the check that would settle it)
  - otherwise -> ACTIONABLE (write ${ROUTED_FIX_LINE})
An alternative that another fix clearly dominates is not a materially different valid fix.

INVENTORY FILE: write ${issueFile(unit.id)} (create ${ISSUES_DIR}/ if needed). ${REPLACE_NOTE_RELAUNCH} ${WROTE_NOTE} ${FILE_WRITE_NOTE} Its format is EXACTLY this:
-----
---
unit: ${unit.id}
hash: ${lensDied ? 'incomplete' : unit.hash}
reviewed: true
---

## Plan: ${unitSlug(unit.id)} - review findings

mode: fix
gate: green
status: todo

(for EACH kept verdict — ACTIONABLE, NEEDS_USER, or DEFER, in that order — one entry:)
### [<finding_id>] <title>

- id: <finding_id>
- status: open
- file: <file>:<line>
- loc: <that file's LOC from UNIT FILES>
- severity: <your confirmed severity>
- category: <category>
${lensLine}- size: <matrix size>
- decision: <ACTIONABLE | NEEDS_USER | DEFER>

**What:** <detail — what's wrong and why it matters${multi ? '' : lenses[0].matters}>
**Evidence:** <what you confirmed: the triggering input, the probe command and its output, or the cited document>
**Fix:** <${TEMPLATE_FIX_LINE}>  (ACTIONABLE; for NEEDS_USER leave the chosen option for the user)
**Options:** <the distinct choices and their tradeoffs>  (NEEDS_USER only)
**Recommendation:** <your suggested direction>           (NEEDS_USER only)
-----
The \`## Plan:\` line, the three preamble lines under it, and every entry's \`- status: open\` are
REQUIRED: without them the file is not a plan the fixer can build. Write the header id exactly as shown. It is
the slug of the unit id, not the unit id.
The \`- file:\` line takes ONE line number. For a range or a list ("840-842, 880"), write its first line (840).
${unit.files.every(hasLoc) ? '' : 'Leave the `- loc:` line out of an entry whose file UNIT FILES lists with no LOC.\n'}${multi ? "A fold across lenses lists each folded candidate's lens id on its `- lens:` line, comma-separated.\n" : ''}If there are NO kept verdicts, write NO \`## Plan:\` header at all — the file is the clean marker instead:
the frontmatter above, then \`# Review: ${unit.id}\`, then the single line "No issues found."
When you reject at least one candidate, end the file with a \`## Rejected\` heading and one line per
rejection, in the inventory and in the clean marker alike:
\`<finding_id> [<its file:line>] <its title>: <the file:line that refutes it, the id it duplicates, scope-creep, or below-floor>\`.
When you reject none, write no \`## Rejected\` heading.`; };
