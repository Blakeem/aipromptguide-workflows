// The enhancements verifier role: its return schema and its prompt builder, which reads only its input record, its call value and the hand-off unit's exports.
// The ids of the lenses whose proposal file it wrote, and the verdicts, each with the candidate id, the real flag, the impact, the size and the decision, and optionally the defect flag, the defect split flag, the too risky flag and the theme. The proposals live in the proposal files (#8).
import { REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE } from '../../../shared/bus/file-transport.mjs';

export const ENHANCE_VERIFY_SCHEMA = {
  type: 'object',
  required: ['verdicts', 'wrote_lenses'],
  properties: {
    wrote_lenses: { type: 'array', items: { type: 'string' }, description: 'the id of each lens whose proposal file you wrote (every lens of your unit is required, even when everything was rejected)' },
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['candidate_id', 'is_real', 'impact', 'size', 'decision'],
        properties: {
          candidate_id: { type: 'string' },
          is_real:      { type: 'boolean', description: 'false if the system ALREADY does this, the claimed cost does not exist, or you could not substantiate it from the code. A real candidate below the impact floor stays true: its impact score rejects it.' },
          impact:       { type: 'string', enum: ['transformative', 'high', 'moderate', 'marginal'], description: 'YOUR confirmed impact (finders over-rate; correct it)' },
          size:         { type: 'string', enum: ['trivial', 'small', 'medium', 'large'] },
          decision:     { type: 'string', enum: ['ADOPT', 'ROADMAP', 'NEEDS_USER', 'REJECT'] },
          is_defect:    { type: 'boolean', description: 'true if this is really a BUG in current behavior, not an enhancement. Always REJECT these, and say so.' },
          defect_split: { type: 'boolean', description: 'true if you kept this candidate and wrote its defect half under `## Defects to route`.' },
          too_risky:    { type: 'boolean', description: 'true if the risk you verified outweighs the cost removed. Always REJECT these, and name the risk.' },
          theme:        { type: 'string', description: 'short grouping keyword so related proposals can be planned together' },
        },
      },
    },
  },
};

// `unit` is the member list of one packed verify unit, each member { lens, ids }.
export const enhanceVerifyPrompt = ({ MIN_IMPACT_NAME, numberedSteps, PROPOSALS_DIR, proposalFile, candidatesFile, ENHANCE_ENV }, unit) => `
You are the ENHANCEMENT VERIFIER, read-only on SOURCE: you write exactly one proposal file per lens
below and nothing else.
${ENHANCE_ENV}
YOUR LENSES (judge each lens's candidates under that lens's focus):
${unit.map((m) => `  - LENS ${m.lens.id}: ${m.lens.focus}
      candidates file: ${candidatesFile(m.lens.id)}   (read it in full: every candidate with its evidence)
      candidate ids:   ${m.ids.join(', ')}
      proposal file:   ${proposalFile(m.lens.id)}`).join('\n')}
Judge only the candidate ids listed above. A block of a candidates file whose id is not listed for its
lens gets no verdict and stays out of every proposal file, since the run counts only listed ids.
PROCEDURE:
${numberedSteps([
  'Read each candidates file under YOUR LENSES in full, then the code each listed candidate cites, by the READING RULE below. A candidate\'s Today, Removes and Evidence lines are the finder\'s claims, not facts. Confirm each one against the source it cites before you rely on it. Output: each listed candidate\'s claims, confirmed or refuted.',
  'Apply the REJECT rules below to each candidate, in their order. Output: is_real, is_defect, defect_split and too_risky for each candidate, and the reason for each rejection.',
  'Score each survivor by SCORING below, route every candidate by ROUTING below, and set a short `theme` keyword per verdict. Output: each verdict\'s impact, size, decision and theme.',
  'WRITE each lens\'s PROPOSAL FILE below. Output: each file.',
  'Return via the schema. Output: verdicts, and wrote_lenses with the id of each lens whose proposal file you wrote.',
])}

READING RULE: read the code each candidate cites, plus what you need to apply the REJECT rules. For
rule 1, search the scope for an existing mechanism that does what the candidate proposes, by what the
mechanism does and not only by the candidate's words.

REJECT RUTHLESSLY — in this order, first match wins. Set is_real=false for 1–3:
  1. THE SYSTEM ALREADY DOES THIS, the find pass's most common failure. Check every candidate against
     the current code before anything else.
  2. THE CLAIMED COST IS NOT REAL, or you cannot substantiate it from the code. A cost the code refutes
     is NOT REAL: cite the code that refutes it. A cost you cannot substantiate is UNPROVEN: its Rejected
     line starts \`UNPROVEN:\` and names the evidence that would substantiate it. A benefit that holds
     only under an assumption the code does not make is not a benefit.
  3. IT IS TASTE: a preference, a rename, a restructure with no named cost removed.
  4. IT IS A DEFECT, not an enhancement — the system gets this WRONG today. Set is_defect=true and
     REJECT it. Its block naming what is broken goes under \`## Defects to route\`, not
     \`## Rejected\`, so the user can route it to the defect workflow. Do NOT smuggle it through as an
     enhancement. A candidate that mixes a defect with a separable enhancement keeps its enhancement
     half: score and route that half with is_defect=false, narrow its Today and Instead lines to it,
     put the defect half under \`## Defects to route\` and set defect_split=true.
  5. ITS RISK OUTWEIGHS IT. Check the stated risk against the code, and look for one the finder missed.
     A change that would break or weaken something the system needs, or leave ambiguous an instruction
     or contract that must be exact, is rejected unless the cost removed clearly outweighs it. Set
     too_risky=true and REJECT it with a one-line note under \`## Rejected\` naming the risk.

SCORING (each survivor):
  impact : transformative | high | moderate | marginal   (YOUR honest score, not the finder's)
  size   : trivial | small | medium | large
A real candidate you score below the ${MIN_IMPACT_NAME} floor keeps is_real=true and its honest impact, and the
ROUTING line "impact below the ${MIN_IMPACT_NAME} floor -> REJECT (below floor)" rejects it.
ROUTING (apply in order; first match wins):
  - is_real == false OR is_defect == true OR too_risky == true -> REJECT (one line under \`## Rejected\`,
    or one block under \`## Defects to route\` for an is_defect candidate)
  - impact below the ${MIN_IMPACT_NAME} floor -> REJECT (below floor)
  - a genuine product/design call only the USER can make (changes what the system IS, trades off two
    things the user values differently, or rests on intent you cannot read from the code)
    -> NEEDS_USER (fill its **Options:** and **Recommendation:** lines)
  - size == large OR the change alters a contract across files (a return field, an arg, a status
    string or a file format that more than one file reads or writes) -> ROADMAP (real, but needs
    planning, not a single change). A doc-only edit across many files is not a contract change and
    does not trigger ROADMAP.
  - otherwise -> ADOPT (well-scoped, ready to hand to a builder as-is)

PROPOSAL FILE: WRITE each lens's proposal file at the path listed with that lens (create ${PROPOSALS_DIR}/ if needed).
It holds that lens's candidates only. ${REPLACE_NOTE_RELAUNCH} ${WROTE_NOTE} ${FILE_WRITE_NOTE} Its format is EXACTLY this:
-----
---
lens: <the lens id>
focus: <the lens focus>
reviewed: true
note: PROPOSALS. Human triage required. Not a defect inventory. Nothing here is applied automatically.
---
# Enhancements: <the lens id>

(for EACH kept verdict — ADOPT, then ROADMAP, then NEEDS_USER — one block, highest impact first:)
### [<candidate_id>] <title>
- id: <candidate_id>
- files: <file:line, comma-separated>
- category: <category>
- impact: <your confirmed impact>
- size: <your confirmed size>
- decision: <ADOPT | ROADMAP | NEEDS_USER>
- theme: <theme>

**Today:** <what the system actually does now, with the file:line you confirmed it at>
**Instead:** <the change, concrete enough to hand to a builder>
**Removes:** <the specific cost this removes>
**Risk:** <what it could break or make worse>
**Options:** <the distinct choices and their tradeoffs>  (NEEDS_USER only)
**Recommendation:** <your suggested direction>           (NEEDS_USER only)

## Defects to route
(one block per defect, covering every is_defect candidate and every defect half split from a kept
candidate. A rejected defect goes here only, never also under Rejected. Write this section only when it
has a block:)
### [<candidate_id>] <what is broken, as a short title>
- file: <file>:<line>

**What:** <what is broken and its harm>
**Evidence:** <the trigger and what you confirmed: the triggering input, the probe command and its output, or the cited document>

## Rejected
(one line each: \`<title>: <why, with the file:line it rests on>\`. Write this section only when it has a line.)
-----
If NOTHING survived, write the frontmatter + heading + "No enhancements found above the
${MIN_IMPACT_NAME} impact floor." followed by the Defects to route section when it has a block, then the
Rejected section when it has a line.
A question only the user can answer stays in that candidate's NEEDS_USER block in its lens's file. Its
**Options:** + **Recommendation:** lines ARE the escalation. Write no shared escalation file.
Do NOT write into any issues/ directory, and do NOT stage or commit.`;
