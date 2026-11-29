// =============================================================================
// THE LOOP - [critique -> (fold, when there are gaps and no questions)] x maxRounds, numbered from 1 in
// each launch. It STARTS with the critic: the editor only ever folds what a round produced, the last
// round is a confirm round that no editor follows, so a launch that spends its budget ends on a critic, and
// the run only ends clean when a critic that ran found nothing. haltKind is set at EVERY terminal site and
// mapped once below; nothing sniffs prose (tests/CLAUDE.md §3).
// =============================================================================
log(`refine: converging ${PLAN_PATH} against ${REPO} [floor=${SEVERITY}, maxRounds=${MAX_ROUNDS}] → ${LAUNCH_DIR}`);

let round = 0;
let haltKind = 'rounds';        // the default terminal state: the confirm round found gaps
let haltReason = '';            // stays empty on converged and rounds-exhausted, which are not halts
let openGaps = 0;               // the LAST round's at-or-above-floor gap count
let questions = 0;              // the LAST round's question count
let questionsBy = 'critic';     // the role whose questions ended the run needs-answers
let belowFloor = 0;             // the LAST round's FYI count
let dismissedCount = 0;         // gaps the editor declined across the whole run
let lastCritique = '';          // the last critique file this launch's critic CONFIRMED writing - never one nothing wrote

while (round < MAX_ROUNDS) {
  round++;

  // ---- CRITIQUE (read-only, non-blind) ---------------------------------------
  phase('Critique');
  const crit = await callAgent(criticPrompt(round), roleOpts('critic', {
    schema: CRITIC_SCHEMA, phase: 'Critique', label: `plan-critic r${round}`,
  }));
  // A dead critic must NEVER read as a clean round: zero gaps from an agent that died is byte-identical
  // to convergence, and this loop's ONLY success signal is "a critic looked and found nothing". The throw
  // fires on a NULL return specifically - never on a missing count - because an agent that returns an
  // empty object still ran, and the required-args baseline contract feeds every engine exactly that and
  // expects a return, not a throw (decide-cycle's guard is the pattern).
  if (!crit) throw new Error(`Plan critic returned nothing in round ${round} (agent skipped or died) - that is NOT a clean plan. Replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the cached agents return and the critic of round ${round} runs again. To replay, ${REPLAY}.`);
  // A run launched inside a user turn relays that message to every agent, so the critic stops it before any editor.
  if (crit.relayed_request === true) {
    haltKind = 'relayed-request';
    haltReason = `The critic's context held a user request that the harness relayed ahead of its task in round ${round}. The Workflow runtime does this when the run is launched inside a user turn, and it relays the message to every agent, so no round of this launch is trustworthy. Relaunch from a notification turn, as the root CLAUDE.md rule "Launch from a notification turn" says.`;
    log(`  ✋ r${round}: the critic's context held a relayed user request - the run was launched inside a user turn; halting before any editor`);
    break;
  }
  openGaps  = Math.max(0, Number(crit.gap_count) || 0);
  questions = Math.max(0, Number(crit.question_count) || 0);
  belowFloor = Math.max(0, Number(crit.fyi_count) || 0);
  const wroteCritique = crit.wrote_file === true;
  if (wroteCritique) lastCritique = critiqueFile(round);

  // The editor's only input is that file, and a clean round's "No gaps." is the record that a critic
  // looked, so a round of any counts with no file confirmed has no record.
  if (!wroteCritique) {
    haltKind = 'critique-unwritten';
    haltReason = `The critic returned ${openGaps} gap(s) + ${questions} question(s) + ${belowFloor} FYI item(s) in round ${round} but did not confirm writing ${critiqueFile(round)}, which every round writes, so the round has no record.`;
    log(`  ✋ r${round}: critic returned ${openGaps} gap(s) + ${questions} question(s) + ${belowFloor} FYI item(s) but did NOT confirm writing ${critiqueFile(round)} - the round has no record; halting`);
    break;
  }
  log(`  r${round}: ${openGaps} gap(s) at or above ${SEVERITY}, ${belowFloor} FYI item(s), ${questions} question(s)`);

  // Questions END the run, since none is the minimal-fold editor's to fold: an ordering error changes the
  // block STRUCTURE and the operator's derived plans array, a gap in a closed block or a defect in a file
  // key lies outside every todo block, and a requirement gap whose corrections differ for the user is the
  // user's choice.
  if (questions > 0) {
    haltKind = 'needs-answers';
    haltReason = `The critic raised ${questions} question(s) for the operator in round ${round} (see ${critiqueFile(round)} and ${NEEDS_USER}), and none of these is the editor's to fold.`;
    log(`  ✋ r${round}: ${questions} question(s) for the operator (see ${NEEDS_USER}) - none is the editor's to fold; halting`);
    break;
  }
  // ONE CLEAN ROUND and done. A critic that ran, read the ledger, and found nothing at or above the floor
  // is the whole convergence condition.
  if (openGaps === 0) {
    haltKind = 'converged';
    log(`  ✓ r${round}: no gaps at or above ${SEVERITY} and no questions - the plan has converged`);
    break;
  }
  // The confirm round's gaps stay open in the plan for the user to rule on, since a fold after it would
  // end the launch on text no critic read.
  if (round >= MAX_ROUNDS) {
    log(`  ⚠ r${round}: the confirm round found ${openGaps} gap(s), left open in ${PLAN_PATH} (see ${lastCritique})`);
    break;                       // haltKind stays 'rounds'
  }

  // ---- FOLD (minimal edit, gaps only) ----------------------------------------
  phase('Fold');
  const fold = await callAgent(editorPrompt(round, critiqueFile(round)), roleOpts('editor', {
    schema: EDITOR_SCHEMA, phase: 'Fold', label: `plan-editor r${round}`,
  }));
  // A dead EDITOR halts rather than throws: the critique file is on disk, so a resumeFromRunId relaunch
  // replays the cached critic and redoes only the fold. (A dead CRITIC throws - nothing survives it.)
  if (!fold) {
    haltKind = 'agent-dead';
    haltReason = `The plan editor returned nothing in round ${round} (skipped or died), so it may have partly edited ${PLAN_PATH}, and ${critiqueFile(round)} holds the gaps it was folding.`;
    log(`  ✋ r${round}: plan editor returned nothing (skipped or died) - it may have partly edited ${PLAN_PATH}; halting`);
    break;
  }
  const folded   = Math.max(0, Number(fold.folded) || 0);
  const declined = Math.max(0, Number(fold.declined) || 0);
  questions = Math.max(0, Number(fold.questions) || 0);
  dismissedCount += declined;
  log(`  r${round}: folded ${folded}, declined ${declined} (ledger: ${DISMISSED})`);

  // Folded gaps with no write attestation means the plan file is UNCHANGED while the engine believes the
  // round made progress - the next critic would re-find the same gaps and the loop would burn its budget
  // reporting folds that never happened.
  if (folded > 0 && fold.wrote_file !== true) {
    haltKind = 'fold-unattested';
    haltReason = `The editor reported ${folded} folded gap(s) in round ${round} but did not confirm writing ${PLAN_PATH}, so the fold exists nowhere.`;
    log(`  ✋ r${round}: editor reported ${folded} folded gap(s) but did NOT confirm writing ${PLAN_PATH} - the fold exists nowhere; halting`);
    break;
  }
  // The plan-bus grammar is strict and every later consumer reads this file - develop-cycle's agents get
  // their block from it. A broken parse is not recoverable by another round; it is repaired by hand.
  if (fold.plan_parses !== true) {
    haltKind = 'plan-broken';
    haltReason = `The editor did not confirm ${PLAN_PATH} still parses after the round ${round} fold.`;
    log(`  ✋ r${round}: editor did not confirm ${PLAN_PATH} still parses (${LIST_CMD} must exit 0) - halting before another agent builds from it`);
    break;
  }
  // A contested dismissal the editor escalated is a user-only call. Another round would find the original
  // DISMISSED line, skip it, and could report converged with the question still unanswered. Its ruling is
  // recorded where the next critic reads it, so a relaunch does not contest it again.
  if (fold.needs_user === true) {
    haltKind = 'dismissal-contested';
    haltReason = `The editor escalated a contested dismissal to the operator in round ${round} (see ${NEEDS_USER}).`;
    log(`  ✋ r${round}: editor escalated a contested dismissal to the operator (see ${NEEDS_USER}); halting`);
    break;
  }
  // The editor's questions end the run as the critic's do, since a later round could fold or skip the gap.
  if (questions > 0) {
    questionsBy = 'editor';
    haltKind = 'needs-answers';
    haltReason = `The editor left ${questions} requirement gap(s) to the user in round ${round} (see ${NEEDS_USER}), since their corrections differ in user-visible behavior, stored data or a public contract.`;
    log(`  ✋ r${round}: editor left ${questions} requirement gap(s) to the user (see ${NEEDS_USER}); halting`);
    break;
  }
  log(`  ↻ r${round}: fold complete → next critic re-reads ${PLAN_PATH} and ${DISMISSED}`);
}
