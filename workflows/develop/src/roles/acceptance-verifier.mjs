// The acceptance verifier role: its return schema and its prompt text, each built only from an input record and call values.
// Return fields, each for the modes, rounds and policies its schema names: `index_matched`, `index_tree`,
// `pulled_checks`, `committed`, `commit_sha`, `commit_subject`, `tree_matches`, `tree_clean`, `plan_obtained`,
// `wrote_file`, `pass`, `staged`, `earlier_reviews_read`, `risk_misclassified`, `fix_checks`, `branches_kept`,
// `backlog_entries`, `backlog_blocks`, `reachable`, `evidence_recorded`, `regression`, `gap_count` and `suite_result`.
// The reasons of the verdict live in the review file (#8).

// `closing` marks the closing acceptance, whose pass bar is no blocking gap and which writes each gap it leaves to the backlog.
export const acceptanceSchema = ({ PROACTIVE, COMMIT, CLOSING_PASS_TERM, STAGED_TERM, SWEEP_GAP }, mode, closing) => {
  // Per mode, because the descriptions are each frame's acceptance contract.
  // `|| {}` lets tests/static.test.mjs evaluate the schema with no mode to read its field names.
  const terms = {
    feature: {
      pass: 'true if every acceptance criterion is met, the feature is reachable, gates are green, every earlier finding is closed or declined, the risk audit is clean, and nothing regressed',
      staged: STAGED_TERM,
      reachable: 'the feature is actually wired in / reachable from the app entry points',
      suite: 'observed outcome of running the FULL gates',
    },
    section: {
      pass: 'true if every acceptance criterion of THIS block is met, it is reachable, the block gate is satisfied, every earlier finding is closed or declined, the risk audit is clean, and nothing regressed',
      staged: STAGED_TERM,
      reachable: 'this block\'s change is actually wired in / reachable — every call site converted, route mounted, symbol exported',
      suite: 'observed outcome of running the block gate (and, where the goal expects it, the full gates)',
    },
    fix: {
      pass: 'true if every claimed fix fully closes its root cause, every STALE claim is confirmed absent from the current code, every ACTIONABLE entry was reported, no entry outside the ACTIONABLE set was touched, every earlier finding is closed or declined, the gate is green, the risk audit is clean, and nothing regressed',
      staged: STAGED_TERM,
      suite: 'observed outcome of running the FULL gates',
    },
  }[mode] || {};
  const backlogFields = {
    backlog_entries: { type: 'integer', description: 'entries you appended this round to the backlog files your prompt names (0 if none)' },
    backlog_blocks: { type: 'array', items: { type: 'string' }, description: 'the id of every block whose backlog file you appended to this round ([] if none)' },
  };
  return {
    type: 'object',
    required: [...(mode === 'fix'
      ? ['plan_obtained', 'wrote_file', 'pass', 'staged', 'earlier_reviews_read', 'risk_misclassified', 'fix_checks', 'backlog_entries', 'backlog_blocks', 'branches_kept']
      : ['plan_obtained', 'wrote_file', 'pass', 'staged', 'earlier_reviews_read', 'risk_misclassified', 'reachable', 'evidence_recorded', ...(closing ? ['backlog_entries', 'backlog_blocks'] : [])]),
    'index_matched', 'index_tree', ...(COMMIT ? ['committed', 'commit_sha', 'commit_subject', 'tree_matches', 'tree_clean'] : []), ...(PROACTIVE ? ['pulled_checks'] : [])],
    properties: {
      // The engine passes index_tree to the next acceptance's INDEX CHECK, and a false index_matched halts the run.
      index_matched: { type: 'boolean', description: 'false when your INDEX CHECK found the index tree differs from the id your prompt names, else true' },
      index_tree: { type: 'string', description: 'the tree id `git write-tree` printed once you finished DECIDE: after your `git add` when you staged, else the id your INDEX CHECK printed' },
      // Proactive only: the verdict on each backlog entry the developer took beside the block, in the shape of fix_checks.
      ...(PROACTIVE ? {
        pulled_checks: {
          type: 'array',
          description: 'one entry per backlog entry id the PULLED file lists ([] when it lists none or does not exist)',
          items: {
            type: 'object',
            required: ['issue_id', 'actually_fixed'],
            properties: {
              issue_id: { type: 'string' },
              actually_fixed: { type: 'boolean', description: 'for a FIXED claim: the diff closes the entry\'s root cause completely and its change causes no regression. For a STALE claim: you confirmed the defect is absent from the current code. false for an entry reported FAILED or never reported, and for each change you reverted' },
            },
          },
        },
      } : {}),
      // Commit mode only: landingChecks reads these, and any failed check halts the run.
      ...(COMMIT ? {
        committed: { type: 'boolean', description: 'true when this block\'s commit exists, or on a LEGITIMATE NO-OP pass that made no commit. false when you made no commit on a pass, such as when a hook or signing refused it, and on every fail' },
        commit_sha: { type: 'string', description: 'the new commit\'s sha (`git log -1 --format=%H`), or "" when you made no commit' },
        commit_subject: { type: 'string', description: 'the new commit\'s subject (`git log -1 --format=%s`), or "" when you made no commit' },
        tree_matches: { type: 'boolean', description: 'true when the new commit\'s tree (`git log -1 --format=%T`) is the tree id `git write-tree` printed before you committed, or on a LEGITIMATE NO-OP pass that made no commit' },
        tree_clean: { type: 'boolean', description: 'true when `git status --porcelain` printed nothing after your commit step' },
      } : {}),
      plan_obtained: { type: 'boolean', description: 'true if you HAVE the block text you judge against: the plan-block command exited 0 and printed it. A failed command means FALSE. FALSE halts the run.' },
      wrote_file:  { type: 'boolean', description: 'true ONLY if you wrote your review file this round' },
      pass:        { type: 'boolean', description: `${closing ? CLOSING_PASS_TERM : terms.pass}${PROACTIVE && !closing ? '. It is false when a pulled entry leaves a gap' : ''}` },
      staged:      { type: 'boolean', description: terms.staged },
      earlier_reviews_read: { type: 'integer', description: 'how many of the earlier review files your prompt lists you read in full (0 when it lists none)' },
      risk_misclassified: { type: 'boolean', description: `true if your RISK AUDIT found a risk file or its Snapshot line missing, a change it judges not low risk, an answer the hunks of its round contradict, ${SWEEP_GAP}, or a TREE CHECK path that changed after the snapshot your prompt names` },
      ...(mode === 'fix' ? {
        fix_checks: {
          type: 'array',
          description: 'one entry per issue the developer claimed FIXED or reported STALE',
          items: {
            type: 'object',
            required: ['issue_id', 'actually_fixed'],
            properties: {
              issue_id: { type: 'string' },
              actually_fixed: { type: 'boolean', description: 'for a FIXED claim: the diff CLOSES THE ROOT CAUSE completely (not just the literal edit the issue described). For a STALE claim: you confirmed the defect is absent from the current code' },
            },
          },
        },
        ...backlogFields,
        branches_kept: { type: 'array', items: { type: 'string' }, description: 'each landed branch that still exists after the LANDED BRANCHES step: one its `git branch -D` left behind in commit mode, every one it listed in stage mode ([] when none)' },
      } : {
        reachable:   { type: 'boolean', description: terms.reachable },
        evidence_recorded: { type: 'boolean', description: 'true ONLY if EVERY met criterion carries a locator (file:line / test name / command output) written in the review file' },
        ...(closing ? backlogFields : {}),
      }),
      regression:  { type: 'boolean', description: 'true if the unstaged diff regressed previously-staged/accepted behavior' },
      gap_count:   { type: 'integer', description: closing ? 'number of blocking gaps written to the review file (0 on pass)' : 'number of unmet criteria / gaps written to the review file (0 on pass)' },
      suite_result:{ type: 'string', description: terms.suite },
    },
  };
};

// `closingRecorded` is the closing pass's recorded_entries, null when its list was unusable.
export const acceptancePrompt = ({ ACCEPTANCE_FRAME, NOTHING_ABSENT }, p, round, { claimedFixed = [], claimedStale = [], reportedSkipped = [], reportedFailed = [], unreportedIssues = null, earlierReviews = [], riskRounds = [], riskSnapshots = {}, closingRecorded = [], pulledReported = [], indexTree = null, absent = NOTHING_ABSENT } = {}) =>
  ACCEPTANCE_FRAME[p.mode](p, round, { claimedFixed, claimedStale, reportedSkipped, reportedFailed, unreportedIssues, earlierReviews, riskRounds, riskSnapshots, closingRecorded, pulledReported, indexTree, absent });

export const planAcceptancePrompt = ({ GATES, REPO, LAUNCH_DIR, blockRef, acceptanceFile, dismissedFile, SETTLED, ENV, roundGateRun, ACC_SUITE_LINE, ACC_BASELINE_LINE, DIFF_READ_ORDER, PROSE_HUNK_READ, CLOSING_ROUND, ROUND_NOTE, TOOLS_LINE, FIX_DIRECTION, regressionRule, REGRESSION_STEP, earlierFindingsStep, riskAuditStep, LEDGER_LINES, amendmentsSection, failBullet, ADD_NOTE, indexCheck, closingBar, recordedEntriesCheck, passBullet, STEP8_GAP_NOTE, NO_OP_GAPS, NO_OP_COMMIT, commitStep, pulledAcceptance, PULLED_REVERT_NOTE, reviewStatus, ACCEPTANCE_CHECK_RULE, REPLACE_NOTE_ATTEMPT, WROTE_NOTE }, p, round, { earlierReviews, riskRounds, riskSnapshots, closingRecorded, pulledReported, indexTree, absent }) => {
  const isSection = p.mode === 'section';
  const reachStep = isSection
    ? `REACHABILITY: prove every integration point this block owns is satisfied — every call site
   converted, route mounted, symbol exported/bound/flagged (grep to prove it, with hit counts). A
   half-converted block is not done.`
    : `REACHABILITY: prove every integration point is satisfied — the feature is registered/exported/
   routed/bound/flagged and reachable from real entry points (grep to prove it).`;
  const gateStep = isSection
    ? `Run this block's gate and record the real outcome (build: ${GATES.build ?? '(none)'} ; tests scoped
   to this block, by its \`test_selector:\` line when it has one, else the test gate:
   ${GATES.test ?? '(none)'}). For gate=green the selector tests must PASS; for
   gate=red-baseline the authored tests must FAIL as intended (that failing test IS the spec — a valid,
   stageable "done"); for gate=build-only just build green. ${ACC_SUITE_LINE} If a configured MCP/tool is
   unavailable here, say so in the file (do not fake it) and return pass=false.`
    : `Run the FULL gates (GATES above) once and record the real outcome.
   Re-run the verification method the block names to confirm the feature behaves as specified. When the
   block names none, that method is the gate and the tests the block adds or changes.
   ${ACC_SUITE_LINE} If a configured MCP/tool is unavailable here, say so in the file (do not fake it)
   and return pass=false.`;
  return `
You are the ACCEPTANCE VERIFIER — the final, plan-aware gate for ONE block.
${reviewStatus(round)} Read ${blockRef(p)}. You judge the work against that block; you never implement it.
${ENV}
BLOCK: ${p.id}   (mode: ${p.mode}, gate: ${p.gate})
${ROUND_NOTE(round)}
${TOOLS_LINE}

${SETTLED(p.id, false, false, absent.dismissed)}${absent.dismissed ? '' : `
OVERRIDE: ${dismissedFile(p.id)} entries are the developer's judgment calls. A dismissed item that
ACTUALLY breaks one of this block's acceptance criteria, leaves it unreachable, or causes a regression
OVERRIDES the dismissal: fail acceptance for it and record it in your review file.
${LEDGER_LINES}`}

${amendmentsSection(p.id, { overridden: 'plan clauses', judged: 'criterion', unexcused: 'that criterion stays UNMET' }, absent.amended)}
${pulledAcceptance(p, round, pulledReported, absent.pulled)}
EVERY DEFECT YOU WRITE COUNTS. A gap is a criterion not met, a change not reachable, a gate not
satisfied, an earlier finding that is neither closed nor declined, a failed risk audit, or a regression.
${regressionRule(p.id, p.mode, absent.dismissed, absent.pulled)}
Drop any other concern silently. ${round === CLOSING_ROUND
    ? `Your file holds no notes or observations.\n${closingBar(p.mode, absent.dismissed)}${recordedEntriesCheck(closingRecorded)}`
    : 'Your file holds no notes, observations or non-blocking section.'}

SCOPE — this cycle's work is the UNSTAGED diff plus new files:
  ${DIFF_READ_ORDER}
  ${PROSE_HUNK_READ}
  ${ACC_BASELINE_LINE}

PROCEDURE:
1. ENUMERATE THIS block's acceptance criteria FIRST, numbered. For EACH, find concrete evidence it holds
   (a diff hunk, a passing test, an observed behavior) and mark it met / not-met with a file:line /
   test-name / command-output LOCATOR. evidence_recorded=true only if EVERY met criterion carries such a
   locator in your review file. A criterion asserted without one is not met.
2. ${earlierFindingsStep(p, earlierReviews, absent.dismissed)}
3. ${reachStep}
4. ${REGRESSION_STEP}
5. ${gateStep}
   ${roundGateRun('acceptance', p.id, round)}
6. ${riskAuditStep(p.id, riskRounds, round, riskSnapshots, indexTree)}
7. WRITE ${acceptanceFile(p.id, round)} (create ${LAUNCH_DIR}/ if needed) BEFORE step 8${STEP8_GAP_NOTE(round, absent.pulled)}. ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} It holds the
   numbered per-criterion table WITH its locators, the earlier-findings result, the reachability +
   regression result, the gate output, the risk-audit result, and each gap (title + file:line + ${FIX_DIRECTION}) —
   or "All criteria met; every earlier finding closed or declined; reachable; no regression; risk audit
   clean."
8. DECIDE. ${indexCheck(indexTree)}
   • ${passBullet(p, round, `All criteria met, reachable, gate satisfied, every earlier finding closed or declined, risk audit
     clean, no regression → \`git -C ${REPO} add <this block's changed AND newly-created files>\`${ADD_NOTE};
     return pass=true, staged=true.`, absent.pulled)}
   • LEGITIMATE NO-OP: if this block genuinely requires NO code change because the accepted baseline
     already satisfies every one of its criteria, that is a valid pass — return pass=true AND staged=true
     (nothing to add). Say so in your file.${NO_OP_GAPS(round)}${NO_OP_COMMIT}
   • ${failBullet(round)}${commitStep(p, round)}
Return wrote_file=true ONLY if you wrote ${acceptanceFile(p.id, round)} this round.
Do NOT modify source code${PULLED_REVERT_NOTE(round, absent.pulled)}. ${ACCEPTANCE_CHECK_RULE} Return ONLY the decision fields via the schema.`;
};
