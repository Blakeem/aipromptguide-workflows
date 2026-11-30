import { RELAYED_REQUEST } from '../../../shared/relay-field.mjs';

// The developer role: its return schema and its prompt text, each built only from an input record and call values.
// Return fields, each for the modes, rounds and policies its schema names: `pulled_results`, `plan_obtained`,
// `relayed_request`, `baseline_dirty_files`, `baseline_staged_files`, `baseline_index_tree`, `earlier_files`,
// `results`, `review_needed`, `risk_snapshot`, `recorded_entries`, `build_passed`, `test_outcome`, `tests_run_count`,
// `full_suite_outcome`, `verification_method`, `unstaged_confirmed`, `needs_user`, `restore_failed`,
// `restored_branches`, `dismissed_count`, `plan_amendments`, `backlog_entries`, `backlog_blocks` and `gate_output`. The
// work lives in the unstaged diff of the repo and in the run-state files the prompt names (#8).

// A fix worker returns per-issue `results`, from which the engine derives whether a round closed anything,
// so a round that only SKIPPED entries cannot claim work it never did. `closing` marks the closing pass.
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
    test_outcome:      { type: 'string', enum: ['passed', 'failed', 'failed-expected', 'failed-unexpected', 'not-run'], description: 'passed = the required verification ran and PASSED. failed = it ran and failed. failed-expected = a red baseline exactly as a test-first block intends. failed-unexpected = failed for a WRONG reason (a real defect / bad fixture). not-run = no verification executed.' },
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
    // Acceptance's fix and closing schemas declare the same two fields. Each schema writes them out, since
    // tests/static.test.mjs reads only the fields a schema declares itself.
    backlog_entries:   { type: 'integer', description: 'entries you appended this round to the backlog files your prompt names (0 if none)' },
    backlog_blocks:    { type: 'array', items: { type: 'string' }, description: 'the id of every block whose backlog file you appended to this round ([] if none)' },
    gate_output:       { type: 'string', description: 'tail of failing gate/verification output, or "" if green' },
  },
});

// `lastFix` and `lastPulled` are the `[id, status]` pairs the developer last reported, which a later round starts from.
export const developPrompt = ({ MAX_ROUNDS, CHANGE_POLICY, PROACTIVE, COMMIT, REPO, STEP0_TREE, dismissedFile, amendedFile, RETIRED_LINES, CLOSING_ROUND, CODE_ZONES, POLICY_STANCE, ZONE_ROUTING, REVIEW_CLAIMS, DEVELOP_FRAME, fixOpening, RISK_GAP_NOTE, closingRework, pullStep, ledgerRecheckStep, pulledLaterNote }, p, round, reviewPath, { lastFix = [], lastPulled = [], pulledNone = false, dismissedNone = false, base = null } = {}) => {
  const closing = round === CLOSING_ROUND;
  // Identical in every frame — only the task lines in DEVELOP_FRAME switch on mode.
  // Commit mode also counts staged files, since acceptance's commit would carry them unreviewed.
  const opening = round === 1
    ? `ROUND 1 — STEP 0, BEFORE you read the plan or touch any file: CONFIRM THE BASELINE IS CLEAN. Earlier
ACCEPTED blocks are ${COMMIT ? 'COMMITTED (the accepted baseline is HEAD), so nothing is staged' : 'STAGED (the accepted baseline)'}. The UNSTAGED tree must be EMPTY, because everything
unstaged at the end of this round is judged as YOUR work.
  \`git -C ${REPO} diff --name-only\` (unstaged tracked edits)
  \`git -C ${REPO} status --porcelain\`, lines starting \`??\` (untracked files, which \`git diff\` OMITS)
Report baseline_dirty_files = the count of DISTINCT files across those two lists.
${COMMIT ? `Then run \`git -C ${REPO} diff --cached --name-only\` and report baseline_staged_files = the
count of files it lists. If either count is NOT 0, STOP RIGHT THERE: change nothing, write nothing, and
return immediately with both counts. The run halts for the operator. If both are 0, ` : `If it is NOT 0, STOP RIGHT THERE: change nothing, write nothing, and return
immediately with that count. The run halts for the operator. If it IS 0, `}run \`git -C ${REPO} write-tree\`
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
   and route every finding and gap in it, at every tier, through the DECISION MATRIX below: fix it or
   log it. ${REVIEW_CLAIMS} ${RISK_GAP_NOTE}`
    : '';
  const rework = closing ? closingRework(p.id, reviewPath) : reviewRework;
  // Every round, round 1 included: the ledger persists across resumes. Round 1's re-check is its own step in `opening`.
  // Only a later round can know the file is absent, since round 1 reports earlier_files (see fileTracker).
  const ledgerNote = round > 1 && dismissedNone ? `${dismissedFile(p.id)} does not exist, so you have declined nothing in THIS block yet.` : `If ${dismissedFile(p.id)} exists, READ it first: your ledger of declined findings for THIS
block. ${round === 1 ? 'Skip each line there that the LEDGER RE-CHECK calls retired.' : RETIRED_LINES}`;
  const staging = `LEAVE EVERYTHING UNSTAGED — do NOT \`git add\` content and do NOT commit. EXCEPTION: for any file
   you CREATE, run \`git -C ${REPO} add -N <file>\` (intent-to-add, so reviewers' \`git diff\` sees it;
   it does not stage content). Set unstaged_confirmed=true. Anything YOU stage is reviewed by nobody
   and HALTS the run. ${COMMIT
    ? `HEAD already holds the blocks this run accepted before this one, each as its own
   commit. Leave HEAD and the index as they are: never commit, reset or revert. You may still edit any file`
    : `The staged index already holds the blocks this run accepted before this one.
   Leave the index as it is: never unstage, restage or revert those blocks. You may still edit any file`}
   this block needs, including one an earlier block changed.`;
  const zones = `${POLICY_STANCE[CHANGE_POLICY]}\n${CODE_ZONES(p.mode)}\n${ZONE_ROUTING(p.mode)}`;
  const classifyBase = round === 1 ? STEP0_TREE : base;
  return DEVELOP_FRAME[p.mode](p, round, { opening, ledgerNote, zones, staging, rework, lastFix, classifyBase });
};
