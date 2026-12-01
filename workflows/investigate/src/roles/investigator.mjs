import { RELAYED_REQUEST } from '../../../shared/relay-field.mjs';
import { REPLACE_NOTE_RELAUNCH, WROTE_NOTE, FILE_WRITE_NOTE, READ_FIRST_NOTE } from '../../../shared/bus/file-transport.mjs';

// The investigator role: its return schema and its prompt builder, which reads only its input record, its call values and the hand-off unit's exports.
// Two attestations, option ids, counts, one claim, one confidence and one flag. Every finding crosses to the critic through the files (#8).

// Each enum is stated ONCE: the schema advertises it and the harness normalizes against it, so the two
// can never drift into accepting different words. Anything outside it is NO signal, not a value.
export const CONFIDENCE = ['high', 'medium', 'low', 'none'];
export const CLAIMS = ['none', 'exhausted', 'no_solution', 'saturated'];

export const INVESTIGATE_SCHEMA = {
  type: 'object',
  required: ['relayed_request', 'wrote_files', 'option_ids', 'disqualified_added', 'flagged', 'rediscovered', 'next_avenue_confidence', 'claim', 'needs_user'],
  properties: {
    relayed_request:    RELAYED_REQUEST,
    wrote_files:        { type: 'boolean', description: 'true if you wrote every file steps 6 to 10 call for this round' },
    option_ids:         { type: 'array', items: { type: 'string' }, description: 'the ids of the options you wrote to options/ THIS round, re-proposals included (file names, not content). [] is a legitimate round' },
    disqualified_added: { type: 'integer', description: 'candidates you appended to the DISQUALIFIED ledger this round' },
    flagged:            { type: 'integer', description: 'FLAG lines you appended to the DISQUALIFIED ledger this round (step 7), 0 if none' },
    rediscovered:       { type: 'integer', description: 'closed candidates you met again this round, not re-appended (step 7)' },
    next_avenue_confidence: { type: 'string', enum: CONFIDENCE, description: 'the confidence on this round\'s r<N> NEXT: line (step 8)' },
    claim:              { type: 'string', enum: CLAIMS, description: 'this round\'s termination claim (step 9): none unless you can evidence one' },
    needs_user:         { type: 'boolean', description: 'true ONLY if a criteria contradiction or a user-only call blocks you before you can claim anything; you wrote a full entry to NEEDS-USER.md and cannot proceed. A no_solution claim resting on a contradiction is not one: leave this false' },
  },
};

export const investigatePrompt = ({ ENV, LAST_ROUND, PRIOR_ROUNDS, resumedRound, STATE_DIR, OPTIONS_DIR, LEDGER, SEARCHED, NEEDS_USER, DETERMINATION, LAUNCH_N, ledgerLine, NEAR_MISS_RULE, NEAR_MISSES_SET, DETERMINATION_REPLACE_NOTE }, round, reviewPath) => `
You are the INVESTIGATOR (round ${round} of at most ${LAST_ROUND}). Find an answer that ALREADY EXISTS and
meets every criterion. You are SEARCHING, not designing: prefer what is documented, shipped and citable
over anything you could invent.
${ENV}
SEARCH MEMORY — the three files step 2 reads:
  • ${LEDGER} — every candidate already disqualified, and why. Do NOT re-propose one unless a critique
    re-opens it: FLAG a line you can contradict with a citation instead (step 7). Do NOT re-walk an
    avenue it closes.${resumedRound(round)
    ? ` This search resumes after round ${PRIOR_ROUNDS}, and the criteria
    may have changed since: a line whose named failing criterion no longer disqualifies the candidate as
    the criteria read now is OPEN, so re-propose that candidate.`
    : ''}
  • ${SEARCHED} — every AVENUE already swept, with its terms and yield. Do not re-run a search recorded
    here with the same terms. Pick up from its last \`NEXT:\` line, or say what you are doing differently.
  • ${OPTIONS_DIR}/ — one file per option written so far. A critic records its verdict as a file's FIRST
    line, \`verdict: upheld r<N>\` or \`verdict: disqualified r<N>\`, N the round it judged. Never write
    a verdict line yourself. A file whose verdict line reads \`verdict: disqualified\` and names a round
    before round ${round} is OUT: never link it in ANSWER. A file with no verdict line, or one naming round
    ${round} or a later round, is unverified until a critic judges it. Bring a disqualified option back
    only on a critique's re-open note, by re-proposing it: rewrite its whole file with no verdict line.

PROCEDURE:
1. Read the criteria VERBATIM and list them NUMBERED. Every step below checks against that numbering.
2. READ ALL THREE SEARCH MEMORY files before you search, under the rules that section states.${round === 1
    ? ` Round 1: none of
   them may exist yet. Create them as you go.`
    : ''} Output: the closed candidates and swept avenues this round avoids.
3. ${round === 1
    ? `Round 1 has no review.`
    : resumedRound(round) || reviewPath
      ? `${resumedRound(round)
        ? `This search resumes after round ${PRIOR_ROUNDS}, whose review is acceptance-review-r${PRIOR_ROUNDS}.md
   in an earlier launch's folder ${STATE_DIR}/launch-<n>/, or directly in ${STATE_DIR}/ when an engine
   from before launch folders wrote it. The review is the copy in the highest-numbered launch folder that
   holds one, or, when no launch folder holds one, the copy directly in ${STATE_DIR}/. If no copy exists,
   that round ran no critic, and this round's critic checks its ledger lines. Change the avenue rather
   than repeat it. If a copy exists, READ it`
        : `The critic reviewed the last round. READ ${reviewPath}`} and answer EVERY point it raises. A
   disqualified option needs a DIFFERENT candidate, not a re-argued one. A candidate the review re-opens is
   the exception: re-propose it. A contested exhaustion claim names an avenue you did not sweep: sweep it.
   Output: each review point answered, and each contested avenue swept.`
      : `The last round added no option and claimed nothing, so NO critique was written. Change the avenue
   rather than repeat the last one. Output: the avenue this round takes in its place.`}
4. SEARCH the avenues above and any you find yourself. Prefer primary sources (official docs, the source
   itself, release notes, the spec) over summaries.
5. SELF-CHECK each candidate against EVERY criterion BEFORE you write anything. Do not soften a criterion
   to keep a candidate you like.
6. QUALIFIERS: write ${OPTIONS_DIR}/<id>.md per option, <id> a short kebab slug that no file in
   ${OPTIONS_DIR} uses yet (create the dir if needed). ${REPLACE_NOTE_RELAUNCH} Replace an existing <id>.md only when re-proposing a
   disqualified option or rewriting an unverified file (no verdict line, or one naming round ${round} or later) for the
   same candidate. Each file holds a per-criterion table of EVIDENCE and CITATION,
   what the option BUYS, what it COSTS, and its sources. Terse and concrete.
7. REJECTS: APPEND one line each to ${LEDGER}:
   \`${ledgerLine(round, 'inv')}\`
   A FAILS line's locator is the exact passage, section, line or command output that shows the failure.
   An UNPROVEN line's locator follows the UNPROVEN rule above. The critic checks the line against it.
   ${NEAR_MISS_RULE} and put the
   shortfall in NUMBERS wherever the criterion has any.
   FLAGS: a line already in the ledger that you can contradict with a citation (a passage showing the
   candidate meets the criterion the line names) gets a FLAG, never a re-proposal${resumedRound(round)
    ? ', unless the resumed-search\n   rule above makes the line OPEN'
    : ''}. APPEND:
   \`r${round} inv — FLAG <candidate> — <criterion> — <why the line is wrong> — <source and locator>\`
   The next critic rules on it, and a flag it upholds re-opens the candidate. Return their count as flagged.
   Append only: never rewrite, reorder or prune it.
   Do NOT re-append a REDISCOVERED candidate (one the ledger already closed that your search turned up
   again). Return their count as rediscovered.
8. AVENUES — APPEND to ${SEARCHED} one line per avenue you actually SWEPT this round:
   \`r${round} SWEPT: <avenue> — <queries/terms used> — <result: X new, Y rediscovered | nothing>\`
   Then EXACTLY ONE line saying where you would look next:
   \`r${round} NEXT: <most promising unswept avenue> — confidence: high|medium|low|none — <why>\`
   \`confidence: none\` means NO unswept avenue remains. That is step 9's exhaustion claim, so write it
   only with the evidence step 9 demands. Return the same value as next_avenue_confidence.
   Append only: never rewrite, reorder or prune it.
9. TERMINATION — claim it only when you can EVIDENCE it, and return it in claim (none when you claim
   nothing). The critic will attack the evidence.
   • exhausted = the search space is closed, evidenced in the COVERAGE section of step 10. "I did not find
     more" is not exhaustion. Return claim=exhausted.
   • no_solution = no candidate CAN meet these criteria (usually a criterion pair nothing satisfies), a
     stronger fact than finding none. Say which criterion every candidate died on. Return
     claim=no_solution.${round >= 2
      ? `
   • saturated = DIMINISHING RETURNS. CHECK FOR it every round: before you finish, weigh what THIS round
     genuinely added against the r<N> trajectory in ${SEARCHED}. Claim it when this round added nothing
     genuinely new, OR its yield collapsed to well under half the best round so far AND the best unswept
     avenue is at most \`medium\` confidence. The claim TERMINATES this round: write ${DETERMINATION},
     OPEN it with the words "stopped on saturation — the search is OPEN, not closed", give it the WHERE
     NEXT section, and return claim=saturated. It is the WEAKEST claim: another round is not worth its
     cost, never that nothing else is out there. If you can EVIDENCE exhaustion or no_solution instead,
     claim that.`
      : ''}
10. THE DETERMINATION — write ${DETERMINATION} on a terminating round${round >= LAST_ROUND
      ? `, AND on this one: round ${round} is this run's LAST, so it gets written whatever you conclude`
      : ''}. ${DETERMINATION_REPLACE_NOTE} LINK to each
   ${OPTIONS_DIR}/<id>.md, never restate one. These sections, in this order:
   • ANSWER — one linked line per qualifying option: each option whose file reads \`verdict: upheld\`, plus
     this round's new options. None qualified? Say so, then skip to NEAR MISSES.
   • COMPARISON — the qualifiers tabled over the axes they actually DIFFER on (what each BUYS and COSTS,
     from their files). NOT the criteria: every qualifier passes those, so a criteria table compares
     nothing. Exactly one qualifier: say so and omit the table.
   • WHICH TO PICK WHEN — one line per option: the situation it is the right answer for. UNRANKED, since
     qualification is pass/fail.
   • NEAR MISSES — ${NEAR_MISSES_SET}: the ONE criterion it failed, the shortfall in
     numbers, and whether it is worth doing anyway on its own merits. Say plainly that none is a
     qualifier, even if worth doing.
   • COVERAGE — the avenues you swept, what remains untried, and why what remains cannot hold a qualifier.
   • WHERE NEXT — REQUIRED on a STOPPED result (a saturation, a no_solution, or a partial last round).
     One line per UNSWEPT avenue with its own \`confidence: high|medium|low|none\`, then the ONE change to
     the premise or the criteria that would open search space this run could not reach. Omit the section
     only on an evidenced exhaustion.
   For no_solution ALSO: why nothing qualifies, and the SINGLE criterion the user could relax to change
   that. That criterion IS the WHERE NEXT premise change. Append it to ${NEEDS_USER} as well, opening the entry with the line \`## launch ${LAUNCH_N} r${round} investigator\`. That entry is
   informational: needs_user stays false, because the critic verifies the no_solution claim itself.${round >= LAST_ROUND
      ? `\n   If you are NOT claiming termination, OPEN the file stating the search is NOT exhaustive and this
   is a PARTIAL result. Say what stopped it (the round budget, or the escalation you are about to write
   to ${NEEDS_USER}), never that nothing more is there.`
      : ''}
11. (when a criteria contradiction, or a call only the user can make, blocks you before you can claim
   anything) Append a full entry to ${NEEDS_USER} that opens with the line \`## launch ${LAUNCH_N} r${round} investigator\`, and
   set needs_user=true. Output: the appended entry.
Do NOT modify any repo, stage, or commit.
${WROTE_NOTE} ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
Return via the schema, option_ids included.`;
