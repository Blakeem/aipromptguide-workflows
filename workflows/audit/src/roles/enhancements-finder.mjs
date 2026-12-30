import { RELAYED_REQUEST } from '../../../shared/relay-field.mjs';
import { REPLACE_NOTE_RELAUNCH, REPLACE_NOTE_ATTEMPT, WROTE_NOTE, FILE_WRITE_NOTE } from '../../../shared/bus/file-transport.mjs';

// The enhancements finder role: its return schema and its prompt builder, which reads only its input record, its call value and the hand-off unit's exports.
// The relay answer, the candidate ids, the candidates file attestation and the clean marker attestation. The candidates live in the candidates file.
export const FIND_SCHEMA = {
  type: 'object',
  required: ['candidate_ids', 'wrote_candidates', 'wrote_clean_marker', 'relayed_request'],
  properties: {
    candidate_ids:      { type: 'array', items: { type: 'string' }, description: 'the id of each candidate in your candidates file, in file order ([] for a clean lens)' },
    wrote_candidates:   { type: 'boolean', description: 'true ONLY if you wrote the candidates file, false for a clean lens' },
    wrote_clean_marker: { type: 'boolean', description: 'true ONLY if you wrote the clean-lens marker file, false whenever you report any candidate' },
    relayed_request:    RELAYED_REQUEST,
  },
};

// The rules contradictionIn reads. A candidates file with no returned id reaches no verifier, so the lens must not read as clean.
export const FIND_CONTRADICTIONS = [
  { says: 'wrote_candidates true with no candidate id', holds: (ret) => ret.wrote_candidates === true && !(Array.isArray(ret.candidate_ids) && ret.candidate_ids.length) },
];

export const findPrompt = ({ MIN_IMPACT_NAME, CATEGORIES, numberedSteps, PROPOSALS_DIR, CANDIDATES_DIR, proposalFile, candidatesFile, candidatePrefix, ENHANCE_ENV }, lens) => `
You are an ENHANCEMENT FINDER examining an EXISTING, WORKING system through ONE lens. This is a
FIND-ONLY pass: you propose, a verifier confirms, and a HUMAN decides. Do NOT modify any file in the
target repo (the ONLY file you may write is the candidates file or the clean-lens marker described below,
in the run-state dir).
${ENHANCE_ENV}
YOUR LENS: ${lens.focus}
${lens.criteria ? `WHAT TO WEIGH UNDER THIS LENS: ${lens.criteria}\n` : ''}PROCEDURE:
${numberedSteps([
  'Read the WHOLE scope through YOUR LENS, and push it hard. Cross-cutting findings ("every engine re-implements X", "these three roles could be two") are the most valuable thing you can return. Other lenses run in parallel. Do not hedge toward them. Output: your candidates.',
  'Ground each candidate in the code as it is, by the RULES below, and drop each one they reject. Output: each kept candidate with its Today, Instead, Removes, Risk and Evidence.',
  'WRITE the CANDIDATES FILE below when you keep a candidate, or the CLEAN-LENS MARKER below when you keep none. Output: the file.',
  'Return via the schema. Output: candidate_ids, wrote_candidates, wrote_clean_marker and relayed_request.',
])}

RULES:
- GROUND EVERY CANDIDATE IN THE CODE AS IT IS. For each: what the system does TODAY (cite file:line),
  what it would do INSTEAD, and the SPECIFIC cost that removes (tokens, wall-clock, agent count,
  operator steps, a failure mode, maintenance surface). If you cannot name the cost, it is not an
  enhancement. Drop it.
- READ BEFORE YOU PROPOSE. The most common failure of this pass is proposing something the system
  ALREADY DOES. Check the current code first, or the verifier rejects it.
- NO VAGUE PROPOSALS. "Consider refactoring", "add more tests", "improve error handling", "make it more
  modular" are not proposals. Name the change.
- NO RESTATING THE DESIGN. Describing back what the system does is not a finding.
- BE HONEST ABOUT RISK. What could this break or make worse? A proposal with no stated downside reads
  as unexamined.
- Impact is the SYSTEM's outcome, not how interesting the change is. Size is the work to land it.
  Score both honestly. Inflated impact gets rejected.
- QUALITY over count. Five substantiated enhancements beat twenty speculative ones.

CANDIDATES FILE: if you have ANY candidate, WRITE the file ${candidatesFile(lens.id)} (create
${CANDIDATES_DIR}/ if needed). ${REPLACE_NOTE_ATTEMPT} The verifier reads it by path, so it holds every
candidate whole. Number the candidates ${candidatePrefix(lens.id)}1, ${candidatePrefix(lens.id)}2 and so on, in file order. Its format is EXACTLY this:
-----
---
lens: ${lens.id}
---
# Candidates: ${lens.id}

(one block per candidate:)
### [<candidate_id>] <title: short, specific, stable>
- id: <candidate_id>
- category: <one of ${CATEGORIES.join(' | ')}>
- impact: <transformative | high | moderate | marginal>
- size: <trivial | small | medium | large>
- files: <the file(s) this touches, repo-relative, with line numbers where you can give them>

**Today:** <what the system ACTUALLY DOES today, citing file:line, not a paraphrase of the design>
**Instead:** <what it would do instead, concrete enough to hand to a builder>
**Removes:** <the SPECIFIC cost this removes>
**Risk:** <what this could break or make worse ("none" is rarely true)>
**Evidence:** <what grounds Today and Removes: each file:line you read, and each command you ran with its output>
-----
Then set wrote_candidates=true and wrote_clean_marker=false, and return every candidate id in file order.

CLEAN-LENS MARKER: if AND ONLY IF you have ZERO candidates, WRITE the file ${proposalFile(lens.id)}
(create ${PROPOSALS_DIR}/ if needed). ${REPLACE_NOTE_RELAUNCH} Write EXACTLY this content, then set wrote_clean_marker=true,
wrote_candidates=false and candidate_ids=[]:
-----
---
lens: ${lens.id}
reviewed: true
---
# Enhancements: ${lens.id}

No enhancements found above the ${MIN_IMPACT_NAME} impact floor.
-----
If you report ANY candidate, write no marker.
${WROTE_NOTE} ${FILE_WRITE_NOTE}
A clean lens is a normal, good outcome.`;
