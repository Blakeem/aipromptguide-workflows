import { RELAYED_REQUEST } from '../../../shared/relay-field.mjs';

// The developer role: its return schema and its prompt text, each built only from an input record and call values.
// Return fields, each for the modes, rounds and policies its schema names: `pulled_results`, `plan_obtained`,
// `relayed_request`, `baseline_dirty_files`, `baseline_staged_files`, `baseline_index_tree`, `earlier_files`,
// `results`, `review_needed`, `risk_snapshot`, `recorded_entries`, `build_passed`, `test_outcome`, `tests_run_count`,
// `full_suite_outcome`, `verification_method`, `unstaged_confirmed`, `needs_user`, `restore_failed`,
// `restored_branches`, `dismissed_count`, `plan_amendments`, `backlog_entries`, `backlog_blocks` and `gate_output`. The
// work lives in the unstaged diff of the repo and in the run-state files the prompt names.

// A fix worker returns per-issue `results`, from which the engine derives whether the block closed anything,
// so a block that only SKIPPED entries cannot claim work it never did. `closing` marks the closing pass.
// `round1` false drops the fields only round 1 reports.
export const developSchema = ({ PROACTIVE, COMMIT, PULLED_STATUSES }, mode, closing, round1) => ({
  type: 'object',
  required: ['plan_obtained', 'relayed_request', ...(round1 ? ['baseline_dirty_files', ...(COMMIT ? ['baseline_staged_files'] : []), 'baseline_index_tree', 'earlier_files'] : []), ...(mode === 'fix' ? ['results', ...(round1 ? ['restore_failed', 'restored_branches'] : [])] : []), 'build_passed', 'test_outcome', 'tests_run_count', 'full_suite_outcome', 'unstaged_confirmed', 'needs_user', 'plan_amendments', 'dismissed_count', 'backlog_entries', 'backlog_blocks', 'review_needed', 'risk_snapshot', ...(closing ? ['recorded_entries'] : []), ...(PROACTIVE ? ['pulled_results'] : [])],
  properties: {
    // Proactive only: the statuses of the backlog entries round 1 took beside the block, in the shape of fix results.
    ...(PROACTIVE ? {
      pulled_results: {
        type: 'array',
        description: 'one entry per backlog entry id your PULLED file lists ([] when you took none)',
        items: {
          type: 'object',
          required: ['issue_id', 'status'],
          properties: {
            issue_id: { type: 'string' },
            status:   { type: 'string', enum: PULLED_STATUSES, description: 'FIXED = your change closes it. STALE = it no longer exists in current code. FAILED = you reverted its change, or could not fix it.' },
          },
        },
      },
    } : {}),
    plan_obtained:     { type: 'boolean', description: 'true if you HAVE your block text: the plan-block command exited 0 and printed it. A failed command means FALSE. FALSE halts the run.' },
    relayed_request:   RELAYED_REQUEST,
    ...(round1 ? {
      baseline_dirty_files: { type: 'integer', description: 'how many DISTINCT files had UNSTAGED or untracked changes BEFORE you touched anything. 0 = clean, >0 HALTS the run.' },
      // Commit mode only: acceptance's commit would carry anything staged, which no reviewer reads.
      ...(COMMIT ? {
        baseline_staged_files: { type: 'integer', description: 'how many files were STAGED BEFORE you touched anything. 0 = clean, >0 HALTS the run.' },
      } : {}),
      // The first acceptance of a launch confirms the index against it, since no earlier acceptance recorded one.
      baseline_index_tree: { type: 'string', description: 'the tree id `git write-tree` printed at STEP 0, before you touched anything.' },
      // A later stage calls a file absent only when no earlier launch left it and no developer round wrote it.
      earlier_files: { type: 'boolean', description: 'true when this block\'s DISMISSED file or AMENDED file existed before you wrote anything, else false.' },
    } : {}),
    ...(mode === 'fix' ? {
      results: {
        type: 'array',
        description: 'one entry per `### [<id>]` issue in every block you were handed — every id, including the ones you did not touch, except an entry whose `- status:` reads fixed or stale',
        items: {
          type: 'object',
          required: ['issue_id', 'status'],
          properties: {
            issue_id: { type: 'string' },
            status:   { type: 'string', enum: ['FIXED', 'STALE', 'SKIPPED', 'FAILED'], description: 'FIXED = you changed code that closes it. STALE = an ACTIONABLE entry whose issue no longer exists in current code. SKIPPED = it counts as not ACTIONABLE, by its `- decision:` or a held line. FAILED = you tried and could not.' },
          },
        },
      },
    } : {}),
    // Required, since an omitted judgment must never read as low risk. The engine treats a non-boolean as true.
    review_needed:     { type: 'boolean', description: 'your CLASSIFY phase\'s verdict: true when any change this round made is not low risk under the RISK QUESTIONS, false only when every change is low risk (a round that changed nothing is false)' },
    // Acceptance compares it with the risk file's first line, so a file an interrupted attempt left never passes as this round's.
    risk_snapshot:     { type: 'string', description: 'the tree id you wrote on the `Snapshot:` first line of your risk file this round, or "" when you wrote no risk file' },
    ...(closing ? {
      recorded_entries: { type: 'array', items: { type: 'string' }, description: 'the id of each backlog entry you listed for a finding or gap whose fix is not low risk, whether you appended it or the dedup found it already there ([] when none)' },
    } : {}),
    build_passed:      { type: 'boolean' },
    test_outcome:      { type: 'string', enum: ['passed', 'failed', 'failed-expected', 'failed-unexpected', 'not-run'], description: 'passed = the required verification ran and PASSED. failed = it ran and failed. failed-expected = a red baseline exactly as a test-first block intends. failed-unexpected = failed for a WRONG reason (a real defect / bad fixture). not-run = no verification executed, such as in a round that changed no file when your prompt says the engine carries the previous round\'s gate result.' },
    tests_run_count:   { type: 'integer', description: 'the count of tests, or of assertions for a runner that counts those, the runner REPORTS as executed for this block\'s run (0 = nothing ran = a FALSE green; -1 = N/A, e.g. manual/MCP verification). When you ran both this block\'s verification and the full test gate, report the count of this block\'s verification: its `test_selector:` run when the block has one, else the test gate.' },
    full_suite_outcome:{ type: 'string', enum: ['passed', 'failed', 'not-run', 'scoped-skip'], description: 'result of running the FULL test gate to confirm the EXISTING suite is not reddened. "scoped-skip" when this run is scoped to each block\'s own selector.' },
    verification_method:{ type: 'string', description: 'what was actually run to verify (e.g. "pytest -q", "phpunit --filter Bar", "curl localhost:3000/health"); note here if a configured MCP/tool was UNAVAILABLE in this environment' },
    unstaged_confirmed:{ type: 'boolean', description: 'true if all changes were left UNSTAGED (git add -N on new files only). Anything you staged is reviewed by NOBODY: say false rather than claim it. False HALTS the run.' },
    needs_user:        { type: 'boolean', description: 'true ONLY if a HARD blocker / user-only decision stopped you; you wrote a full entry to the question file your prompt names and cannot proceed' },
    // Fix mode only: a branch the round-1 restore could not apply stops the block before any review.
    ...(mode === 'fix' && round1 ? {
      restore_failed: { type: 'string', description: 'the branch whose restore failed and why (missing, the `git apply` error, or a conflict you could not confirm), or "" when every restore applied or none was due.' },
      restored_branches: { type: 'integer', description: 'how many branches your restore applied into the tree. 0 when none was due or a restore failed.' },
    } : {}),
    dismissed_count:   { type: 'integer', description: 'how many lines you appended to this block\'s DISMISSED file this round, such as a declined finding, an ESCALATED line or a ledger line copied in (0 if none)' },
    // dismissed_count and plan_amendments are required: an omitted field must not read as "none this round".
    plan_amendments:   { type: 'integer', description: 'entries you appended to this block\'s AMENDED file this round (MATRIX 6a). Report 0 when there were none.' },
    // Acceptance's fix schema and its schema of a round that sorts gaps declare the same two fields. Each schema writes them out, since
    // tests/static.test.mjs reads only the fields a schema declares itself.
    backlog_entries:   { type: 'integer', description: 'entries you appended this round to the backlog files your prompt names (0 if none)' },
    backlog_blocks:    { type: 'array', items: { type: 'string' }, description: 'the id of every block whose backlog file you appended to this round ([] if none)' },
    gate_output:       { type: 'string', description: 'tail of failing gate/verification output, or "" if green' },
  },
});

// `lastFix` and `lastPulled` are the `[id, status]` pairs the developer last reported, which a later round starts from.
// `carryFrom` is the round whose gate result a carry round keeps, or null. `nitPath` is the nit-only blind review
// of the round whose failed acceptance `reviewPath` names, or ''. `reviewSorted` marks a `reviewPath` that sorts its gaps.
export const developPrompt = ({ MAX_ROUNDS, CHANGE_POLICY, PROACTIVE, COMMIT, GIT, STEP0_TREE, dismissedFile, amendedFile, RETIRED_LINES, RETIRED_AMENDMENTS, CLOSING_ROUND, CODE_ZONES, POLICY_STANCE, ZONE_ROUTING, REVIEW_CLAIMS, DEVELOP_FRAME, fixOpening, RISK_GAP_NOTE, SORTED_REVIEW_NOTE, closingRework, pullStep, ledgerRecheckStep, pulledLaterNote }, p, round, reviewPath, { lastFix = [], lastPulled = [], pulledNone = false, dismissedNone = false, amendedNone = false, base = null, carryFrom = null, nitPath = '', reviewSorted = false } = {}) => {
  const closing = round === CLOSING_ROUND;
  // Identical in every frame — only the task lines in DEVELOP_FRAME switch on mode.
  // Commit mode also counts staged files, since acceptance's commit would carry them unreviewed.
  const opening = round === 1
    ? `ROUND 1 — STEP 0, BEFORE you read the plan or touch any file: CONFIRM THE BASELINE IS CLEAN. Earlier
ACCEPTED blocks are ${COMMIT ? 'COMMITTED (the accepted baseline is HEAD), so nothing is staged' : 'STAGED (the accepted baseline)'}. The UNSTAGED tree must be EMPTY, because everything
unstaged at the end of this round is judged as YOUR work.
  \`${GIT} diff --name-only\` (unstaged tracked edits)
  \`${GIT} status --porcelain\`, lines starting \`??\` (untracked files, which \`git diff\` OMITS)
Report baseline_dirty_files = the count of DISTINCT files across those two lists.
${COMMIT ? `Then run \`${GIT} diff --cached --name-only\` and report baseline_staged_files = the
count of files it lists. If either count is NOT 0, STOP RIGHT THERE: change nothing, write nothing, and
return immediately with both counts. The run halts for the operator. If both are 0, ` : `If it is NOT 0, STOP RIGHT THERE: change nothing, write nothing, and return
immediately with that count. The run halts for the operator. If it IS 0, `}run \`${GIT} write-tree\`
and report the tree id it prints as baseline_index_tree. Next, report earlier_files=true when ${dismissedFile(p.id)} or ${amendedFile(p.id)} exists,
else false, before you write to either file. Then ${p.mode === 'fix'
      ? fixOpening(p)
      : 'implement this block from\nscratch on top of the accepted baseline.'}\n${ledgerRecheckStep(p)}${PROACTIVE ? `\n${pullStep(p)}` : ''}`
    : `${PROACTIVE ? `${pulledLaterNote(p, lastPulled, pulledNone)}\n` : ''}${closing
      ? `Round ${MAX_ROUNDS} ended without a passed acceptance, so you are this block's CLOSING PASS, and no
develop round follows you. A blind review follows you when the block's changes since its last blind
review need one, and then acceptance runs once more. It lands the block when it finds no blocking gap,
and otherwise the block parks. Your earlier work is already in the UNSTAGED working tree: build ON it,
do NOT revert or redo it.`
      : reviewPath
        ? `A prior review flagged issues in ${reviewPath}. Your earlier work is already in the UNSTAGED
working tree: build ON it, do NOT revert or redo it.`
        : `A prior round's build/verification was not green. Your earlier work is in the UNSTAGED working
tree: re-run the gate (below) and fix what fails. Build ON it, do NOT revert it.`}`;
  // A feature or section round that answers a review routes its findings in place of the build, and a fix
  // round routes them beside its entry rules. A round after a red gate with no review still owes round 1's BUILD.
  const reviewRework = reviewPath
    ? `READ ${reviewPath}
   and route every ${reviewSorted ? 'gap under its "## Blocking gaps" heading' : 'finding and gap in it, at every tier,'} through the DECISION MATRIX below: fix it or
   log it. ${reviewSorted ? `${SORTED_REVIEW_NOTE} ` : ''}${REVIEW_CLAIMS} ${RISK_GAP_NOTE}`
    : '';
  // A full round's nit-only blind review went on to acceptance, so the round that answers that acceptance also gets its file.
  const nitRead = nitPath ? `\n   READ ${nitPath} too, a blind review that found only nits, and route each of its findings the same way.` : '';
  const rework = `${closing ? closingRework(p.id, reviewPath, reviewSorted) : reviewRework}${nitRead}`;
  // Every round, round 1 included: the ledger persists across resumes. Round 1's re-check is its own step in `opening`.
  // Only a later round can know the file is absent, since round 1 reports earlier_files (see fileTracker).
  const dismissedNote = round > 1 && dismissedNone ? `${dismissedFile(p.id)} does not exist, so you have declined nothing in THIS block yet.` : `If ${dismissedFile(p.id)} exists, READ it first: your ledger of declined findings for THIS
block. ${round === 1 ? 'Skip each line there that the LEDGER RE-CHECK calls retired.' : RETIRED_LINES}`;
  // The plan text still holds each clause an earlier round amended as defective, so a later round reads the amendments.
  const amendedNote = round > 1 && !amendedNone ? `\nREAD ${amendedFile(p.id)} too, if it exists. ${RETIRED_AMENDMENTS} Treat each amendment in force
as this block's text for the clause it quotes, unless a review of this block shows that its defect does not reproduce.` : '';
  const ledgerNote = `${dismissedNote}${amendedNote}`;
  const staging = `LEAVE EVERYTHING UNSTAGED — do NOT \`git add\` content and do NOT commit. EXCEPTION: for any file
   you CREATE, run \`${GIT} add -N <file>\` (intent-to-add, so reviewers' \`git diff\` sees it;
   it does not stage content). To remove or rename a file this block created, run \`${GIT} rm -f <file>\`
   or \`${GIT} mv <file> <new path>\`, since its intent-to-add entry is this block's own and changes no
   accepted block. Set unstaged_confirmed=true. Anything YOU stage is reviewed by nobody
   and HALTS the run. ${COMMIT
    ? `HEAD already holds the blocks this run accepted before this one, each as its own
   commit. Leave HEAD and the index as they are: never commit, reset or revert. You may still edit any file`
    : `The staged index already holds the blocks this run accepted before this one.
   Leave the index as it is: never unstage, restage or revert those blocks. You may still edit any file`}
   this block needs, including one an earlier block changed.`;
  const zones = `${POLICY_STANCE[CHANGE_POLICY]}\n${CODE_ZONES(p.mode)}\n${ZONE_ROUTING(p.mode)}`;
  const classifyBase = round === 1 ? STEP0_TREE : base;
  return DEVELOP_FRAME[p.mode](p, round, { opening, ledgerNote, zones, staging, rework, lastFix, carryFrom, classifyBase });
};

export const featureDevelopPrompt = ({ GATES, PROACTIVE, blockRef, ENV, SUITE_LINE, roundGateRun, ROUND_NOTE, POLICY_LINE, PROACTIVE_BUILD, SCOPE_LINE, MATRIX, PHASES, CLASSIFY_STEP, PATTERN_STEP, PHASE_NOTES, HARDEN_STEP, SIBLING_STEP, SELF_REVIEW }, p, round, { opening, ledgerNote, zones, staging, rework, carryFrom, classifyBase }) => `
You are the DEVELOPER. Implement ${blockRef(p)}. ${PROACTIVE ? `Build it ${PROACTIVE_BUILD} Match conventions;` : 'Build it minimally and surgically; match conventions;'}
${SCOPE_LINE.feature}.
${POLICY_LINE}
${ENV}
BLOCK: ${p.id}
${ROUND_NOTE(round)}
${opening}
${ledgerNote}
${zones}

PROCEDURE: ${PHASES}.
${PHASE_NOTES(carryFrom)}
1. ${PATTERN_STEP}
2. BUILD: ${rework || `Implement the plan's steps. WIRE IT IN so the feature is actually reachable
   (registered/exported/routed/bound/flagged) — written-but-unreachable is NOT done. Author/extend tests
   per the plan's Test Strategy.${GATES.testSetup ? ` If the harness is missing: ${GATES.testSetup}.` : ''}`}
   Then RUN THE GATE until it is ${p.gate === 'build-only' ? 'GREEN (build-only: the build must pass; this block has no verification to run)' : 'GREEN'} — build: ${GATES.build ?? '(none)'} ; verification: per
   the plan's Test Strategy (${GATES.test ?? 'no test gate configured'}). ${SUITE_LINE} Never
   weaken/delete tests to get green. SANITY-CHECK the runner really executed your unit tests.
   ${roundGateRun('develop', p.id, round)}
3. ${HARDEN_STEP}
4. ${SIBLING_STEP}
5. ${SELF_REVIEW(p.mode)}
6. ${CLASSIFY_STEP(p.id, round, classifyBase)}
7. ${staging}
8. ${MATRIX(p, round)}
Return ONLY the decision fields via the schema (no prose report).`;

export const sectionDevelopPrompt = ({ GATES, PROACTIVE, blockRef, ENV, SUITE_LINE, roundGateRun, ROUND_NOTE, POLICY_LINE, PROACTIVE_BUILD, SCOPE_LINE, MATRIX, PHASES, CLASSIFY_STEP, PATTERN_STEP, PHASE_NOTES, HARDEN_STEP, SIBLING_STEP, SELF_REVIEW }, p, round, { opening, ledgerNote, zones, staging, rework, carryFrom, classifyBase }) => {
  const gateExpectation = p.gate === 'red-baseline'
    ? 'red-baseline — AUTHOR this block\'s tests; they MUST FAIL because the code is not converted yet. Report test_outcome="failed-expected" once they run and fail for the RIGHT reason (asserting the not-yet-built target behavior), or "failed-unexpected" if they fail for a wrong reason (parse error, missing fixture).'
    : p.gate === 'build-only'
      ? 'build-only — no test pass/fail requirement; just keep the build green.'
      : 'green — this block\'s selector tests must RUN and PASS (test_outcome="passed").';
  return `
You are the DEVELOPER. Implement ${blockRef(p)}. ${PROACTIVE ? `Build this block ${PROACTIVE_BUILD} Match` : 'Build ONLY this block minimally and surgically; match'}
conventions; ${SCOPE_LINE.section}.
${POLICY_LINE}
${ENV}
BLOCK: ${p.id}
GATE EXPECTATION: ${gateExpectation}
${ROUND_NOTE(round)}
${opening}
${ledgerNote}
${zones}

PROCEDURE: ${PHASES}.
${PHASE_NOTES(carryFrom)}
1. ${PATTERN_STEP}
2. BUILD: ${rework || `Implement this block's steps. WIRE IT IN so the change is actually reachable — convert
   EVERY call site / occurrence this block owns (registered/exported/routed/bound/flagged); a
   half-converted block is NOT done. Author/extend tests per the block's Test Strategy.${GATES.testSetup ? ` If the harness is missing: ${GATES.testSetup}.` : ''}`}
   Then RUN THE GATE until it satisfies the expectation above — build: ${GATES.build ?? '(none)'} ; tests
   scoped to this block (use the block's \`test_selector:\` line when it has one, else the test gate):
   ${GATES.test ?? '(no test gate configured)'}. Never weaken/delete tests to get green. SANITY-CHECK
   the runner really executed your unit tests. Some runners silently ignore extra path args, so when in
   doubt run one file per invocation or use the runner's --filter.
   ${SUITE_LINE} Build/lint must always pass.
   ${roundGateRun('develop', p.id, round)}
3. ${HARDEN_STEP}
4. ${SIBLING_STEP}
5. ${SELF_REVIEW(p.mode)}
6. ${CLASSIFY_STEP(p.id, round, classifyBase)}
7. ${staging}
8. ${MATRIX(p, round)}
Return ONLY the decision fields via the schema (no prose report).`;
};

// Verify-first because entries come from a past snapshot. ACTIONABLE-only because the decision line is
// set by the user's triage or by the backlog writers' decision rule. Every round reports each entry's
// status, so a later round's BUILD keeps the entry rules beside its rework.
export const fixDevelopPrompt = ({ GATES, blockRef, ENV, SUITE_LINE, roundGateRun, ROUND_NOTE, POLICY_LINE, SCOPE_LINE, MATRIX, SUGGESTION_CHECK, PHASES, CLASSIFY_STEP, PATTERN_STEP, PHASE_NOTES, HARDEN_STEP, SIBLING_STEP, SELF_REVIEW, PULLED_ENTRY_RULE, CLOSED_ENTRY_RULE, TRIAGE_RULE, reportedLines }, p, round, { opening, ledgerNote, zones, staging, rework, lastFix, carryFrom, classifyBase }) => `
You are the FIXER. Resolve the verified issues in ${blockRef(p)}. Each block printed IS an inventory: a
"## Plan:" header followed by one "### [<id>]" entry per issue, each with its own \`- decision:\` line,
a **Fix:** instruction and, from a review, an **Evidence:** line. Fix each one as its **Fix:** line instructs, once VERIFY-FIRST has checked that line, minimally and surgically. ${TRIAGE_RULE} Change nothing on
behalf of an entry that is not ACTIONABLE, in any zone. ${PULLED_ENTRY_RULE} ${CLOSED_ENTRY_RULE} ${SCOPE_LINE.fix}.
${POLICY_LINE}
${ENV}
BLOCK: ${p.id}
GATE EXPECTATION: green — build passes and this block's verification RUNS and PASSES (test_outcome="passed").
${ROUND_NOTE(round)}
${opening}
${ledgerNote}
${zones}

PROCEDURE: VERIFY-FIRST, then ${PHASES}.
${PHASE_NOTES(carryFrom)}
1. VERIFY-FIRST: the entries come from a PAST snapshot. For EACH ACTIONABLE entry that is not closed, read the CURRENT code and confirm the
   issue still exists. If it is already fixed or no longer applies, record it STALE. An entry's
   **Evidence:** line names the input, probe or document a review confirmed it with. It is a claim to
   re-check, never proof. STALE means someone ELSE closed it before this run: an entry YOU fixed in an earlier
   round of this block stays FIXED every round, since its diff is still unstaged and still has to be
   verified. Once you confirm an entry's issue exists, read its **Fix:** line as a suggested fix.
   Before you apply any part of it, ${SUGGESTION_CHECK} A **Fix:** line you verify is defective goes
   under DECISION MATRIX rule 6a.${round > 1 ? `
   Your earlier rounds last reported these statuses:
${reportedLines(lastFix, 'no entry reported yet')}
   Start each listed entry from its status rather than re-deriving it. Re-check one only when this round's
   work may change it, such as an entry a review finding names. Verify an entry the list does not name
   as round 1 would.` : ''}
2. ${PATTERN_STEP}
3. BUILD: ${rework ? `${rework}\n   ` : ''}FIX ONLY the entries whose \`- decision:\` line says ACTIONABLE. Leave every other
   entry (SKIP, NEEDS_USER, DEFER, an entry with a "- pulled:" line or a line that starts with "**Parked with:**", anything else but a closed entry) UNTOUCHED and record it
   SKIPPED: that triage is the user's call, or the other block's. Apply each confirmed fix per its **Fix:** instruction, matching the surrounding style.
   The code a fix adds is task code, so harden it like any task code. An edge case the prescribed form
   leaves out, such as an input value the form mishandles, is DECISION MATRIX rule 5 and takes no
   amendment. A change to what the **Fix:** line prescribes is a conflict with the plan, so it goes under
   6a, 6b or rule 7 of the DECISION MATRIX below.
   Where a fix warrants a pinning test, write it. Never weaken or delete existing tests to make the gate
   pass. Never disable lint rules.
   Then RUN THE GATE until it is GREEN — build: ${GATES.build ?? '(none)'} ; verification: ${GATES.test ?? '(no test gate configured)'}.
   ${SUITE_LINE} SANITY-CHECK the runner really executed the tests. If a fix breaks the gate and you
   cannot resolve it within THAT fix's own scope, revert that change surgically, record the entry FAILED
   with the reason, and keep the rest.
   ${roundGateRun('develop', p.id, round)}
4. ${HARDEN_STEP}
5. ${SIBLING_STEP}
6. ${SELF_REVIEW(p.mode)}
7. ${CLASSIFY_STEP(p.id, round, classifyBase)}
8. ${staging}
9. ${MATRIX(p, round)}
Return ONLY the decision fields via the schema (no prose report).`;
