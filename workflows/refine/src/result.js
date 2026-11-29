// Each terminal state gets its OWN string. "The plan converged", "the user must answer questions" and
// "the confirm round found gaps still open" are three different facts, and folding any pair of them
// together is how an unconverged plan gets handed to a build engine as a finished one.
const HALT_STATUS = {
  'converged':          'converged (one clean round: no gaps at or above the floor, no questions)',
  'needs-answers':      'needs-answers (the critic or the editor raised questions only the operator can settle)',
  'dismissal-contested': 'dismissal-contested (the editor escalated a contested dismissal to NEEDS-USER.md)',
  'rounds':             'rounds-exhausted (the confirm round at the round budget found gaps, left open in the plan - the plan is NOT converged)',
  'agent-dead':         'BLOCKED (the plan editor returned nothing - it was skipped or died and may have partly edited the plan file)',
  'critique-unwritten': 'BLOCKED (the critic did not confirm writing its critique file, which every round writes - the round has no record)',
  'fold-unattested':    'BLOCKED (the editor reported folded gaps but did not confirm writing the plan file - the fold exists nowhere)',
  'plan-broken':        'BLOCKED (the folded plan file no longer parses - every later consumer reads it)',
  'relayed-request':    'BLOCKED (the run was launched inside a user turn, so the harness relayed that message to every agent)',
};
// No silent fallback string: an unmapped haltKind is an engine bug, and reporting it as a plausible
// terminal state is precisely the collapse this table exists to prevent.
const status = HALT_STATUS[haltKind] || `halted (unmapped terminal state "${haltKind}" - engine bug)`;
const halted = haltKind !== 'converged' && haltKind !== 'rounds';
log(`refine: ${status} after ${round} round(s) in ${LAUNCH_DIR} - ${openGaps} open gap(s), ${questions} question(s), ${dismissedCount} declined`);

// Every terminal but agent-dead relaunches, since a replay would return the same cached agents and halt the
// same way. agent-dead replays because its editor never returned, so only the fold runs again.
// A relaunch writes in a new launch folder, since this launch's critic may have written a file unconfirmed.
const relaunch = `A relaunch takes the same args and runId with a newly reserved launchDir in place of ${LAUNCH_DIR}, and no resumeFromRunId, which keeps the stateDir and its ledger ${DISMISSED}. To relaunch, ${LAUNCH}.`;
// A launch with maxRounds 1 runs only its confirm round, so the same args would never reach an editor.
const foldingRelaunch = MAX_ROUNDS > 1 ? 'a relaunch folds it' : 'a relaunch with maxRounds 2 or more in place of 1 folds it';
// An editor runs only after a critic with no questions, so its questions live only in NEEDS-USER.md.
const critiqueQuestions = questionsBy === 'critic' ? `the QUESTIONS section of ${lastCritique} and ` : '';
const NEXT_STEP = {
  'converged': `Audit ${DISMISSED} before trusting the converge, since each declined gap is a judgment call.`
    + (belowFloor > 0 ? ` Show the user the FYI section of ${lastCritique} with the plan, since no editor folded its ${belowFloor} item(s). The user can add an item to a block before approving.` : '')
    + ` Then build the plan through the develop guide's §0, which takes the user's approval of ${PLAN_PATH} at its step 12, once its steps 10 and 11 give the approval summary's values: continue at develop §0 step 9 when develop §0 step 8 started this refine run, or else work develop §0 from its step 1.`,
  'rounds': `The confirm round's critic found ${openGaps} gap(s), and no editor folded them, so they are open in ${PLAN_PATH}. Show the user ${lastCritique} and relaunch only on the user's ruling. The user rules each gap one of three ways: ${foldingRelaunch}, a "<block id> - <gap gist> - USER-RULED: <reason>" line appended to ${DISMISSED} declines it, or the user edits the plan. ${relaunch}`,
  'needs-answers': `Read ${critiqueQuestions}the new entries headed "## launch ${LAUNCH_N} r${round} ${questionsBy}" at the end of ${NEEDS_USER}, settle the questions with the user and restructure or correct ${PLAN_PATH} by the answers, where new blocks take fresh kebab ids. Record an answer that keeps the plan text by appending "<block id> - <gap gist> - USER-RULED: <reason>" to ${DISMISSED}. Then relaunch. ${relaunch} A replay returns the cached agents and halts the same way.`,
  'dismissal-contested': `Read the new entries headed "## launch ${LAUNCH_N} r${round} editor" at the end of ${NEEDS_USER} and record the user's ruling, by folding the gap into ${PLAN_PATH} or by appending "<block id> - <gap gist> - USER-RULED: <reason>" to ${DISMISSED}. Then relaunch. ${relaunch}`,
  'agent-dead': `Run ${LIST_CMD} first, since the editor may have partly edited the plan. Then replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the cached critic returns and only the fold of ${critiqueFile(round)} runs again. To replay, ${REPLAY}. A relaunch without resumeFromRunId takes a newly reserved launchDir instead and runs a critic before any fold.`,
  'critique-unwritten': `Relaunch to redo the round. ${relaunch}`,
  'fold-unattested': `Inspect ${PLAN_PATH}, then relaunch. ${relaunch}`,
  'relayed-request': relaunch,
  'plan-broken': `Repair ${PLAN_PATH} by hand until ${LIST_CMD} exits 0, then relaunch. ${relaunch}`,
};
const nextStep = (halted ? `Run halted - ${haltReason} ` : '')
  + (NEXT_STEP[haltKind] ?? `No next step is mapped for terminal state "${haltKind}" - engine bug.`);
