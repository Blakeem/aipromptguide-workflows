// The acceptance verifier role: its return schema and its prompt text, each built only from an input record, call values and the hand-off unit's exports.
// Return fields, each for the modes, rounds and policies its schema names: `index_matched`, `index_tree`,
// `pulled_checks`, `committed`, `commit_sha`, `commit_subject`, `tree_matches`, `tree_clean`, `plan_obtained`,
// `wrote_file`, `pass`, `staged`, `earlier_reviews_read`, `risk_misclassified`, `fix_checks`, `branches_kept`,
// `backlog_entries`, `backlog_blocks`, `reachable`, `evidence_recorded`, `regression`, `gap_count` and `suite_result`.
// The reasons of the verdict live in the review file.
import { REPLACE_NOTE_ATTEMPT, WROTE_NOTE } from '../../../shared/bus/file-transport.mjs';

// `sorts` marks an acceptance whose pass bar is no blocking gap and which writes each gap it leaves to the backlog. `closing`
// marks the closing acceptance, which reverts a pulled entry's change in place of failing on its gap.
export const acceptanceSchema = ({ PROACTIVE, COMMIT, SORTED_PASS_TERM, STAGED_TERM, SWEEP_GAP }, mode, sorts, closing) => {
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
      : ['plan_obtained', 'wrote_file', 'pass', 'staged', 'earlier_reviews_read', 'risk_misclassified', 'reachable', 'evidence_recorded', ...(sorts ? ['backlog_entries', 'backlog_blocks'] : [])]),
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
      pass:        { type: 'boolean', description: `${sorts ? SORTED_PASS_TERM : terms.pass}${PROACTIVE && !closing ? '. It is false when a pulled entry leaves a gap' : ''}` },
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
              actually_fixed: { type: 'boolean', description: `for a FIXED claim: the diff CLOSES THE ROOT CAUSE completely (not just the literal edit the issue described). For a STALE claim: you confirmed the defect is absent from the current code${sorts ? '. A path your GAP BAR sorts as not blocking leaves either true' : ''}` },
            },
          },
        },
        ...backlogFields,
        branches_kept: { type: 'array', items: { type: 'string' }, description: 'each landed branch that still exists after the LANDED BRANCHES step: one its `git branch -D` left behind in commit mode, every one it listed in stage mode ([] when none)' },
      } : {
        reachable:   { type: 'boolean', description: terms.reachable },
        evidence_recorded: { type: 'boolean', description: 'true ONLY if EVERY met criterion carries a locator (file:line / test name / command output) written in the review file' },
        ...(sorts ? backlogFields : {}),
      }),
      regression:  { type: 'boolean', description: 'true if the unstaged diff regressed previously-staged/accepted behavior' },
      gap_count:   { type: 'integer', description: sorts ? 'number of blocking gaps written to the review file (0 on pass)' : 'number of unmet criteria / gaps written to the review file (0 on pass)' },
      suite_result:{ type: 'string', description: terms.suite },
    },
  };
};

// `closingRecorded` is the closing pass's recorded_entries, null when its list was unusable. `gradedReviews` lists the blind
// reviews whose findings acceptance grades itself, and `reviewListed` marks a round whose own blind review is one of them.
export const acceptancePrompt = ({ ACCEPTANCE_FRAME, NOTHING_ABSENT }, p, round, { claimedFixed = [], claimedStale = [], reportedSkipped = [], reportedFailed = [], unreportedIssues = null, earlierReviews = [], gradedReviews = [], reviewListed = false, riskRounds = [], riskSnapshots = {}, closingRecorded = [], pulledReported = [], indexTree = null, absent = NOTHING_ABSENT } = {}) =>
  ACCEPTANCE_FRAME[p.mode](p, round, { claimedFixed, claimedStale, reportedSkipped, reportedFailed, unreportedIssues, earlierReviews, gradedReviews, reviewListed, riskRounds, riskSnapshots, closingRecorded, pulledReported, indexTree, absent });

export const planAcceptancePrompt = ({ GATES, GIT, LAUNCH_DIR, blockRef, acceptanceFile, dismissedFile, SETTLED, ENV, roundGateRun, ACC_SUITE_LINE, ACC_BASELINE_LINE, DIFF_READ_ORDER, PROSE_HUNK_READ, sortsGaps, ROUND_NOTE, TOOLS_LINE, FIX_DIRECTION, designNotes, regressionRule, regressionStep, earlierFindingsStep, riskAuditStep, LEDGER_LINES, amendmentsSection, failBullet, ADD_NOTE, indexCheck, gapBar, recordedEntriesCheck, passBullet, STEP8_GAP_NOTE, NO_OP_GAPS, NO_OP_COMMIT, commitStep, pulledAcceptance, PULLED_REVERT_NOTE, reviewStatus, ACCEPTANCE_CHECK_RULE }, p, round, { earlierReviews, gradedReviews, reviewListed, riskRounds, riskSnapshots, closingRecorded, pulledReported, indexTree, absent }) => {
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
${reviewStatus(round, riskRounds, reviewListed)} Read ${blockRef(p)}. You judge the work against that block; you never implement it.
${ENV}
BLOCK: ${p.id}   (mode: ${p.mode}, gate: ${p.gate})
${ROUND_NOTE(round)}
${TOOLS_LINE}

${SETTLED(p.id, false, false, absent.dismissed)}${absent.dismissed ? '' : `
OVERRIDE: ${dismissedFile(p.id)} entries are the developer's judgment calls. A dismissed item that
ACTUALLY breaks one of this block's acceptance criteria, leaves it unreachable, or causes a regression
OVERRIDES the dismissal: it is a gap, so record it in your review file.
${LEDGER_LINES}`}

${amendmentsSection(p.id, { overridden: 'plan clauses', judged: 'criterion', unexcused: 'that criterion stays UNMET' }, absent.amended)}
${pulledAcceptance(p, round, pulledReported, absent.pulled)}
EVERY DEFECT YOU WRITE COUNTS. A gap is a criterion not met, a change not reachable, a gate not
satisfied, an earlier finding that is neither closed nor declined, a failed risk audit, or a regression.
${regressionRule(p.id, p.mode, absent.dismissed, absent.pulled)}
Drop any other concern silently. ${sortsGaps(round)
    ? `Your file holds no notes or observations.\n${gapBar(p.mode, round, absent.dismissed)}${recordedEntriesCheck(closingRecorded)}`
    : 'Your file holds no notes, observations or non-blocking section.'}

SCOPE — this cycle's work is the UNSTAGED diff plus new files:
  ${DIFF_READ_ORDER}
  ${PROSE_HUNK_READ}
  ${ACC_BASELINE_LINE}

PROCEDURE:
1. ENUMERATE THIS block's acceptance criteria FIRST, numbered. ${designNotes(p.id)}
   For EACH criterion, find concrete evidence it holds (a diff hunk, a passing test, an observed
   behavior) and mark it met / not-met with a file:line / test-name / command-output LOCATOR.
   evidence_recorded=true only if EVERY met criterion carries such a locator in your review file. A
   criterion asserted without one is not met.
2. ${earlierFindingsStep(p, earlierReviews, absent.dismissed, gradedReviews)}
3. ${reachStep}
4. ${regressionStep(p, round, indexTree)}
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
     clean, no regression → \`${GIT} add <this block's changed AND newly-created files>\`${ADD_NOTE};
     return pass=true, staged=true.`, absent.pulled)}
   • LEGITIMATE NO-OP: if this block genuinely requires NO code change because the accepted baseline
     already satisfies every one of its criteria, that is a valid pass — return pass=true AND staged=true
     (nothing to add). Say so in your file.${NO_OP_GAPS(round)}${NO_OP_COMMIT}
   • ${failBullet(round)}${commitStep(p, round)}
Return wrote_file=true ONLY if you wrote ${acceptanceFile(p.id, round)} this round.
Do NOT modify source code${PULLED_REVERT_NOTE(round, absent.pulled)}. ${ACCEPTANCE_CHECK_RULE} Return ONLY the decision fields via the schema.`;
};

// The root cause is re-derived from current code, not checked against the entry's **Fix:** line, because
// the entry may have under-scoped the defect.
export const fixAcceptancePrompt = ({ PROACTIVE, COMMIT, GIT, LAUNCH_DIR, blockRef, acceptanceFile, dismissedFile, SETTLED, ENV, roundGateRun, ACC_SUITE_LINE, ACC_BASELINE_LINE, DIFF_READ_ORDER, PROSE_HUNK_READ, sortsGaps, ROUND_NOTE, TOOLS_LINE, backlogRoute, BACKLOG_LIST, backlogEntryTool, DECISION_RULE, RISK_GAPS, FIX_DIRECTION, regressionRule, regressionStep, PULLED_ENTRY_RULE, CLOSED_ENTRY_RULE, TRIAGE_RULE, LANDED_BRANCHES, ORIGIN_CRITERIA, ownContinues, originMayApply, earlierFindingsStep, riskAuditStep, LEDGER_LINES, amendmentsSection, failBullet, ADD_NOTE, indexCheck, gapBar, recordedEntriesCheck, passBullet, STEP8_GAP_NOTE, NO_OP_GAPS, NO_OP_COMMIT, commitStep, pulledAcceptance, PULLED_REVERT_NOTE, reviewStatus, ACCEPTANCE_CHECK_RULE }, p, round, { claimedFixed, claimedStale, reportedSkipped, reportedFailed, unreportedIssues, earlierReviews, gradedReviews, reviewListed, riskRounds, riskSnapshots, closingRecorded, pulledReported, indexTree, absent }) => `
You are the ACCEPTANCE VERIFIER — the final, issue-aware gate for ONE fix block or pass of blocks.
${reviewStatus(round, riskRounds, reviewListed)} Read ${blockRef(p)}. Each block printed IS an inventory: one "### [<id>]" entry per issue, each with a \`- decision:\` line, a **Fix:**
instruction and, from a review, an **Evidence:** line with what the review confirmed. You judge the work against it; you never implement it. ${TRIAGE_RULE} ${PULLED_ENTRY_RULE} ${CLOSED_ENTRY_RULE}
${ENV}
BLOCK: ${p.id}   (mode: ${p.mode}, gate: ${p.gate})
${ROUND_NOTE(round)}
${TOOLS_LINE}

${SETTLED(p.id, false, originMayApply(p, absent.pulled), absent.dismissed)}${absent.dismissed ? '' : `
OVERRIDE: ${dismissedFile(p.id)} entries are the developer's judgment calls. A dismissed item that
actually leaves a claimed fix incomplete or causes a regression OVERRIDES the dismissal: it is
a gap, so record it in your review file. ${LEDGER_LINES}`}

${amendmentsSection(p.id, { overridden: '**Fix:** instructions', judged: 'issue', unexcused: 'that issue stays actually_fixed=false', origin: originMayApply(p, absent.pulled) }, absent.amended)}
${pulledAcceptance(p, round, pulledReported, absent.pulled)}
EVERY DEFECT YOU WRITE IN YOUR REVIEW FILE COUNTS. A gap is a claimed fix with a residual path,
an unconfirmed STALE claim, an ACTIONABLE entry reported SKIPPED or left unreported, a touched entry that is not ACTIONABLE,
a non-empty diff with no FIXED claim${PROACTIVE ? ' of an entry or a pulled entry' : ''}, a gate not satisfied, an earlier finding that is neither closed
nor declined, a failed risk audit, or a regression.
${regressionRule(p.id, 'fix', absent.dismissed, absent.pulled)}
Drop any other concern silently, except a new issue (step 1). ${sortsGaps(round)
    ? `Your file holds no notes or observations.\n${gapBar('fix', round, absent.dismissed)}${recordedEntriesCheck(closingRecorded)}`
    : 'Your file holds no notes, observations or\nnon-blocking section.'}

SCOPE — this cycle's work is the UNSTAGED diff plus new files:
  ${DIFF_READ_ORDER}
  ${PROSE_HUNK_READ}
  ${ACC_BASELINE_LINE}

PROCEDURE:
1. ROOT-CAUSE COMPLETENESS. The developer claims these issues FIXED:
${claimedFixed.map((id) => `     - ${id}`).join('\n') || '     (none claimed fixed)'}
   For EACH, read its full entry in its block, then INDEPENDENTLY re-derive the defect's root cause from
   the CURRENT code, since the entry itself may have under-scoped the bug. A fix counts as landed ONLY if it closes that root cause
   COMPLETELY. If the same mechanism still has a live residual path the diff left open (a sibling code
   path, an already-started async chain that still writes the bad state, an untouched branch or caller
   with the identical defect), that is actually_fixed=false — EVEN IF the described edit was made — and
   its residual path goes in your review file at step 7. Return one fix_check per claimed issue.${sortsGaps(round) ? ` A path
   the GAP BAR above sorts as not blocking leaves its entry's fix_check true, for a STALE claim below too.` : ''}${originMayApply(p, absent.pulled) ? `
   An entry with an "- origin:" line holds a parked block's unfinished work.${ownContinues(p) ? ` When it also carries a
   "- branch:" line, the developer restored that branch's work into the unstaged diff in round 1, unless
   the accepted baseline already held it, and its fix is that entire branch work and every change made on
   it: read every hunk of that range, by \`${GIT} diff --stat <branch>^1 <branch>\` first, then
   \`${GIT} diff <branch>^1 <branch> -- <file>\` for each file it lists, one file per command, in the unstaged diff or the accepted
   baseline.` : ''} The gaps its **What:** lists are another agent's claims, which the developer confirmed or
   refuted. Return actually_fixed=true for an entry with an "- origin:" line only when the accepted
   baseline with the unstaged diff closes each gap its **What:** lists${absent.dismissed ? '' : `, or a line in force in ${dismissedFile(p.id)}
   declines that gap under the OVERRIDE and ledger-line rules above,`} and meets ${ORIGIN_CRITERIA}.
   ${RISK_GAPS} that its **What:** lists counts as closed, since this block's first blind review, which
   runs before any acceptance, judges the entire restored work.` : ''}
   A harm an entry lists can come from a DIFFERENT mechanism: a cause that shares no code path with the
   root cause you re-derived. That harm is a NEW ISSUE, not a residual path. A sibling path, caller or
   branch with the identical defect is a residual path, apart from the two cases below, and when unsure,
   treat it as one. An identical defect on a sibling path that another block of this run owns, or that
   this block's text excludes, is no residual path. When another block owns it, write nothing, since that
   block builds it. Otherwise, when this block's text excludes it, append it as a new issue by the rule
   that follows. Append a
   new issue ${backlogRoute(p, 'whose entry lists the harm')} It sets no
   fix_check false, and it never excuses a regression or an unsatisfied gate.
   ${BACKLOG_LIST}
   ${backlogEntryTool(p, 'harm', '   ')}
   Its **What:** names the source issue id. ${DECISION_RULE}
   The developer reports these issues STALE (already absent from the current code):
${claimedStale.map((id) => `     - ${id}`).join('\n') || '     (none reported stale)'}
   For EACH, read its full entry and confirm against the CURRENT code that the defect is truly absent.
   Return a fix_check for it too. A STALE
   claim you cannot confirm is actually_fixed=false and is a gap exactly like an unclosed FIXED claim.
2. ${earlierFindingsStep(p, earlierReviews, absent.dismissed, gradedReviews)}
3. TRIAGE HELD. Confirm the diff touched NOTHING on behalf of an entry whose \`- decision:\` is not
   ACTIONABLE. A fix applied to one fails acceptance even when the code change looks right, since that
   entry is the user's call. The developer reports these issues SKIPPED:
${reportedSkipped.map((id) => `     - ${id}`).join('\n') || '     (none reported skipped)'}
   Confirm each one's \`- decision:\` is genuinely not ACTIONABLE, or that it carries a "- pulled:" line or a line that starts with "**Parked with:**", or that its
   \`- status:\` reads fixed or stale: an ACTIONABLE entry reported SKIPPED is an issue left open, and it fails acceptance.
   The developer reports these issues FAILED, each a fix it reverted or could not make:
${reportedFailed.map((id) => `     - ${id}`).join('\n') || '     (none reported failed)'}
   A FAILED entry goes back to the user as needs-attention, so its report alone is no gap. An ACTIONABLE
   entry, other than a closed one, that none of the FIXED, STALE, SKIPPED or FAILED lists names was left unreported: it is an issue
   left open, and it fails acceptance. ${unreportedIssues === null
    ? 'Read every entry of the block to find each one.'
    : `The developer reported none of these entries of the pass:
${unreportedIssues.map((id) => `     - ${id}`).join('\n') || '     (none: it reported every entry)'}`}
4. ${regressionStep(p, round, indexTree)}
5. Run the FULL gates (GATES above) once and record the real outcome. ${roundGateRun('acceptance', p.id, round)}
   ${ACC_SUITE_LINE} If a configured MCP/tool is unavailable here, say so in the file (do not fake it)
   and return pass=false.
6. ${riskAuditStep(p.id, riskRounds, round, riskSnapshots, indexTree)}
7. WRITE ${acceptanceFile(p.id, round)} (create ${LAUNCH_DIR}/ if needed) BEFORE step 8${STEP8_GAP_NOTE(round, absent.pulled)}. ${REPLACE_NOTE_ATTEMPT} ${WROTE_NOTE} It holds the
   per-issue root-cause verdict (with the residual path for any incomplete one), the earlier-findings
   result, the triage-held result, the regression result, the gate output, the risk-audit result, and
   each gap with ${FIX_DIRECTION} — or "All fixes close their root cause; every earlier finding closed or declined; triage
   held; no regression; risk audit clean."
8. DECIDE. ${indexCheck(indexTree)}
   • ${passBullet(p, round, `Every claimed fix complete, every STALE claim confirmed, every ACTIONABLE entry reported, no non-ACTIONABLE entry touched, every
     earlier finding closed or declined, gate green, risk audit clean, no regression →
     \`${GIT} add <this block's changed AND newly-created files>\`${ADD_NOTE}; return
     pass=true, staged=true.`, absent.pulled)}
   • LEGITIMATE NO-OP: if every entry was genuinely STALE or non-ACTIONABLE and the diff is empty, that is
     a valid pass — return pass=true AND staged=true (nothing to add). Say so in your file.${NO_OP_GAPS(round)}${NO_OP_COMMIT}
   • NO FIXED CLAIM, NON-EMPTY DIFF: when the FIXED list in step 1 is empty${PROACTIVE ? ' and no pulled entry is reported FIXED' : ''}, no claimed fix accounts for
     a change, so the unstaged diff MUST be empty. Any change there fails acceptance: name the files in your
     file and return pass=false.
   • ${failBullet(round)}${commitStep(p, round)}
${!ownContinues(p)
    ? `${COMMIT ? '10' : '9'}. LANDED BRANCHES: round 1 restored no branch, since no entry of this block continues a parked block's work, so no branch landed. Delete no branch and return branches_kept=[].`
    : COMMIT
    ? `10. DELETE LANDED BRANCHES, only on a pass that returns regression=false, committed=true, commit_subject equal to the block's title, tree_matches=true and tree_clean=true:
   for ${LANDED_BRANCHES}, run \`${GIT} branch -D <branch>\`, since the landed block holds that
   work. Every other branch, and every branch on any other verdict, stays, since the operator may reject
   the work and rebuild it from the branch. Return branches_kept = each branch this step ran
   \`git branch -D\` on that \`${GIT} rev-parse --verify --quiet refs/heads/<branch>\` still resolves after it, or [].`
    : `9. LIST LANDED BRANCHES, only on a pass that returns regression=false, once step 8 has staged the block:
   return branches_kept = ${LANDED_BRANCHES}, or []. Delete no branch: the user reviews the staged work
   before committing it, so each branch stays until that commit, and a landing the user rejects can be
   rebuilt from it. Every other verdict returns branches_kept=[].`}
Return wrote_file=true ONLY if you wrote ${acceptanceFile(p.id, round)} this round.
Do NOT modify source code${PULLED_REVERT_NOTE(round, absent.pulled)}. ${ACCEPTANCE_CHECK_RULE} Return ONLY the decision fields via the schema.`;
