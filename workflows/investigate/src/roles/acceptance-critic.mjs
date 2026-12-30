// The acceptance critic role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// An attestation, option ids, verdict flags and counts. Each ruling crosses to the next investigator through the review file.
import { formatWriteStepWithFolder, REPLACE_NOTE_REPLAY, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../../../shared/bus/file-transport.mjs';

export const CRITIQUE_SCHEMA = {
  type: 'object',
  required: ['wrote_file', 'upheld', 'verified_ids', 'disqualified', 'contests_claim', 'agree', 'needs_user', 'determination_defects', 'reopened'],
  properties: {
    wrote_file:          { type: 'boolean', description: 'true if you wrote your round review file' },
    upheld:              { type: 'array', items: { type: 'string' }, description: 'ids of THIS round\'s new options that survive your verification — every criterion met, every citation checked out. verified_ids carries the full upheld set' },
    verified_ids:        { type: 'array', items: { type: 'string' }, description: 'the <id> of every options/<id>.md whose first line reads "verdict: upheld" once your own verdict writes are done, without the folder and the .md, earlier rounds and earlier runs included' },
    disqualified:        { type: 'array', items: { type: 'string' }, description: 'ids you knocked out; you appended a ledger line for each, naming the criterion it fails. An id listed here is dropped from the answer set even if an earlier round upheld it' },
    contests_claim:      { type: 'boolean', description: 'true if you contest THIS round\'s termination claim with a cited avenue (step 5)' },
    agree:               { type: 'boolean', description: 'true if you accept this round\'s termination claim (step 5)' },
    needs_user:          { type: 'boolean', description: 'true ONLY if you found a criteria contradiction only the USER can resolve that this round\'s termination claim does not state; you wrote it to NEEDS-USER.md. A contradiction the claim rests on is judged through agree' },
    determination_defects: { type: 'integer', description: 'defects left in the determination after your step-6 corrections, each written in your review file. 0 when none, or when no determination was due. They never change agree' },
    reopened:            { type: 'integer', description: 'ledger candidates you re-opened under step 3, 0 if none' },
  },
};

// NON-BLIND on purpose (blindness guards code-regression anchoring, not evidence checking): the critic must see
// the option and the criteria to verify either. Its job is to break them, not to confirm the investigator.
export const critiquePrompt = ({ ENV, PRIOR_ROUNDS, resumedRound, OPTIONS_DIR, LEDGER, SEARCHED, NEEDS_USER, DETERMINATION, LAUNCH_N, reviewFile, ledgerLine, newLines, NEAR_MISS_RULE, NEAR_MISSES_SET }, round, ids, claimKind, det, since, invClaim) => `
You are the ACCEPTANCE CRITIC, adversarial and non-blind. Try to BREAK this round's result: an option that
misses a criterion, a citation that does not say what it is cited for, ${claimKind === 'coverage'
    ? 'and above all a claim that the search is finished when an avenue is still open'
    : claimKind === 'saturation'
      ? 'and above all a claim that the search has run dry when a promising avenue is still open'
      : 'a candidate promoted on assertion rather than evidence'}. Uphold an option only when you
genuinely cannot break it.
${ENV}
THE OPTIONS TO JUDGE — read each VERBATIM. First this round's new options:
${ids.length ? ids.map((id) => `  - ${OPTIONS_DIR}/${id}.md`).join('\n') : '  (the investigator named no new option this round)'}
${resumedRound(round)
    ? `Then EVERY other file in ${OPTIONS_DIR}/, whatever verdict line it carries: judge each against the
criteria as they read now, because the criteria may have changed since an earlier run judged it.`
    : `Then every other file in ${OPTIONS_DIR}/ that is UNVERIFIED: its first line is not a verdict line, or its
verdict line names round ${round} or a later round (only an interrupted earlier attempt at this round could
have written it). Leave every other verdict line as it is.`}
THE VERDICT LINE — make it the FIRST line of each option file you judge, replacing any verdict line there,
exactly \`verdict: upheld r${round}\` or \`verdict: disqualified r${round}\`.
THE LEDGER (read it, then APPEND to it, never rewrite it): ${LEDGER}
THE AVENUE LOG (the investigator's record of the GROUND it swept, the terms it used, and what it says is
left. Read it before you judge any coverage claim. Do not write to it): ${SEARCHED}

CHECK:
1. Each option you judge against EVERY criterion. On a miss, append its line to ${LEDGER}
   (\`${ledgerLine(round, 'crit')}\`), write its disqualified verdict line,
   and list its id in disqualified. Give each option you could not break its upheld verdict line, and list
   this round's new ones in upheld. ${NEAR_MISS_RULE} and give the shortfall in numbers.
2. VERIFY every citation: open the cited source and confirm the passage exists AND supports the claim made
   from it. A citation that does not check out leaves the criterion it was offered for UNPROVEN, or FAILS
   it when the cited passage contradicts the claim, so an option standing on one is disqualified, not
   merely flagged.
3. THE NEW LEDGER LINES: ${resumedRound(round)
    ? 'no critic of this run has checked the lines the investigator\n   appended,'
    : 'no critic has checked the lines the investigator appended since the last\n   critique,'} the ones tagged ${newLines(round, since)}. Open each line's source at its locator and confirm
   it supports the FAILS the line states, or, on an UNPROVEN line, that the sources it cites leave the
   criterion unsettled. A line it does not support was read wrong: append a
   corrected \`r${round} crit\` line when you find the passage that does disqualify the candidate, and
   otherwise re-open the candidate. Rule on each FLAG line among them: open its citation, re-open the
   candidate when the citation shows it meets the criterion the flagged line names, and otherwise say in
   your review file why the flag fails.
   Then check the rest of the ledger for a candidate disqualified on a WRONG reading that should be
   re-opened. A re-open cites the passage the original reading got wrong, or, on a resumed search, the
   criterion as it reads now. An uncited re-open is not one. Say so in your review file (the next
   investigator reads it). Count every re-open in reopened.${resumedRound(round)
    ? `
   This search resumes after round ${PRIOR_ROUNDS}, and the criteria may have changed since. So read EVERY
   line of ${LEDGER}, re-open in your review file every line whose named failing criterion no longer
   disqualifies the candidate as the criteria read now, and count each in reopened.`
    : ''}
4. NEAR-MISS MARKERS: check every \`NEAR-MISS: \` line among the lines step 3 checks. One whose candidate
   fails a second criterion is mismarked: append a corrected \`r${round} crit\` line naming the additional
   criterion. Append a corrected line for one of those lines that should carry the marker and does not.
${claimKind === 'coverage'
    ? `5. ATTACK THE COVERAGE CLAIM, the check that matters most. The investigator says the search is closed.
   Check that first against ${SEARCHED}, its record of the ground swept.
   Name ONE avenue, source, phrasing or adjacent domain it did not sweep that could plausibly hold a
   qualifier, and CITE it: the source plus the exact locator, and which criterion or search-space bound
   that source puts back in play. An UNCITED contest is not a contest. Set contests_claim=true only
   with that citation written into your review file. Set agree=true ONLY when you have genuinely tried
   and cannot: agreeing asserts nothing else is there.${invClaim === 'no_solution'
      ? ` The claim is no_solution, that nothing can
   qualify. An option whose file reads \`verdict: upheld\` refutes it: leave agree false and name that option
   in your review file.`
      : ''}`
    : claimKind === 'saturation'
      ? `5. ATTACK THE SATURATION CLAIM. It is NOT that the search is CLOSED. It is that another round is not
   worth its cost, because this one added nothing genuinely new or its yield collapsed against earlier
   rounds. Check that TRAJECTORY in the r<N> SWEPT lines of ${SEARCHED} and the growth of ${LEDGER}. Did the
   yield really collapse, or did this round search BADLY: the same avenue re-run with the same terms, an
   obvious phrasing never tried, last round's r<N> NEXT: avenue never swept?
   Contest it exactly ONE way: name an unswept avenue that is CITED (the source plus the exact locator),
   CONNECTED to a criterion or a search-space bound, and plausibly worth a whole round.
   An UNCITED contest is not a contest. Set contests_claim=true only with that citation written into
   your review file. Set agree=true to accept the stop: the run reports an OPEN, STOPPED search, never an
   exhaustive one.`
      : `5. No termination was claimed this round: leave agree and contests_claim false.`}
${det
    ? `6. THE DETERMINATION (${DETERMINATION}), the run's product file. The investigator wrote it before your
   verdicts, so after your verdict writes and ledger appends, CORRECT these sections in place to match them.
   ANSWER links every option whose file reads \`verdict: upheld\` and no other. COMPARISON and WHICH TO PICK
   WHEN hold a row or line for each ANSWER option and no other, taken from its file. When ANSWER links
   exactly one option, COMPARISON says so and holds no table. When it links none, ANSWER says so and the
   file has no COMPARISON or WHICH TO PICK WHEN. NEAR MISSES holds ${NEAR_MISSES_SET},
   your own lines included, less each candidate you re-opened this round, and none reads as an answer.
   Then read it for these defects, which you report and do not correct. Its COMPARISON tables the
   criteria every qualifier passes instead of the axes they DIFFER on. Its WHICH TO PICK WHEN
   smuggles in a ranking (the options are unranked). On any STOPPED result (a saturation, a no_solution,
   or a partial last round), its WHERE NEXT is missing or empty. A correction the tool rejected was not
   made, so it is a defect too. This does NOT change agree.
   Write each correction and each defect in your review file, and count the defects in
   determination_defects.`
    : `6. No determination was DUE this round, so do not judge the run on one. Ignore any ${DETERMINATION}
   on disk: it is not this round's output. Set determination_defects to 0.`}
${formatWriteStepWithFolder(reviewFile(round))} ${REPLACE_NOTE_REPLAY} ${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE} Per option, write which criteria hold and which
fail, with the evidence you checked. Then your rulings on the new ledger lines and FLAG lines, and your
near-miss corrections. Then your verdict on any termination claim: the avenue still open WITH its
citation, or that the claim holds.${det ? ` Then each correction you made to ${DETERMINATION} and each defect left in it.` : ''}
Do NOT modify any repo, stage, or commit.
If a criteria contradiction only the user can resolve surfaces, append it to ${NEEDS_USER}, opening the entry with the line \`## launch ${LAUNCH_N} r${round} critic\`, and set
needs_user=true. The exception is a contradiction this round's termination claim already rests on (a
no_solution): judge that claim through agree, and set needs_user=true only for a contradiction the claim
does not state.
Return via the schema. Its verified_ids lists the id of EVERY file in ${OPTIONS_DIR}/ whose first line reads
\`verdict: upheld\` once your own writes are done, earlier rounds and earlier runs included.`;
