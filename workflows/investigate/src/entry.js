export const meta = {
  name: 'investigate-cycle',
  description: 'Bounded exhaustive search, lean/file-bus design: ONE investigator per round hunts for an EXISTING answer that meets fixed PASS/FAIL criteria — writing each qualifier to options/<id>.md and every reject to an append-only DISQUALIFIED.md ledger it re-reads at the top of every round, so each round diverges from what already failed instead of circling — and an adversarial NON-BLIND critic verifies each new option against every criterion (and every citation against its source) before it counts. The loop ends when the investigator can EVIDENCE that no avenues remain and the critic agrees, not when the first answer works. Running out of rounds, running out of tokens, proving that nothing can qualify, stopping on critic-verified SATURATION (diminishing returns — the search stays OPEN, not closed) and STALLING on a round that added nothing at all are DIFFERENT terminal states and are never folded together. Each run-phase launch writes its round reviews and DETERMINATION.md in its own launch folder, the required launchDir arg that tools/launch.mjs reserves in the stateDir, so no launch replaces a review or a determination an earlier launch wrote. The harness only routes ids, paths + verdicts; every finding lives in files.',
  whenToUse: 'Find an answer that likely ALREADY EXISTS and qualify it against fixed pass/fail criteria — a library, tool, API, config, technique or precedent that must satisfy every constraint, plus the evidence that nothing better was left unsearched. The main agent authors the CRITERIA (the question, the pass/fail criteria, the evidence standard, the search space) in PLAN MODE, approves them with the user, runs MANDATORY phase:"refine" (an independent criteria critic returns gaps + blocking questions + criteria no evidence could settle), folds the answers back into the criteria file, then runs phase:"run" with the same runId. Use decide-cycle instead when no established answer exists and the real work is WEIGHING trade-offs among approaches the AI generates; brainstorm-cycle for creative variations a human picks between; to BUILD what the determination names, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle.',
  phases: [
    { title: 'Refine', detail: 'MANDATORY first pass (refine phase only): an independent criteria critic reads the criteria and returns gaps, each quoting the criteria line it rests on or naming the section the criteria lack, blocking questions, and any criterion no evidence could settle either way. Writes nothing.' },
    { title: 'Investigate', detail: 'ONE investigator per round (sequential, which is what makes a single shared ledger safe): reads the criteria verbatim + the whole DISQUALIFIED.md ledger + the last critique, searches, self-checks every candidate against every criterion, writes options/<id>.md per qualifier, appends each reject to the ledger tagged with its round and carrying its source and locator (marking NEAR-MISS: the ones that failed exactly one criterion), flags a ledger line it can contradict with a citation, and writes DETERMINATION.md — the options, a comparison over the axes they DIFFER on, which to pick when, the near misses and the coverage evidence — on a terminating round AND on the last round the budget allows, where it is labelled a partial result.' },
    { title: 'Critique', detail: 'Adversarial non-blind critic — skipped only in a round that adds no option, flags no ledger line, claims no termination, owes no determination and is not this run\'s first round: verifies each new option and every unverified option file against every criterion and each citation against its source, writes its verdict as the first line of each file it judges, disqualifies what fails (appending to the same ledger), checks every ledger line added since the last critique against its source and locator and rules on each FLAG among them, re-checks every NEAR-MISS marker among those lines, attacks any exhaustion / no-solution / saturation claim, and, when a determination was written, corrects its ANSWER, COMPARISON, WHICH TO PICK WHEN and NEAR MISSES to match its verdicts and reports any other defect. Agreement on a claim ends the loop; a contested claim buys another round.' },
  ],
};

import { parseArgs, requireRoot, numWith, checkArg, checkTarget, focusEntryOf, STRING } from '../../shared/args.mjs';
import { roleSettingsOf, formatRoles } from '../../shared/role-maps.mjs';
import { norm, absUnder } from '../../shared/paths.mjs';
import { notesArg, makeCallAgent } from '../../shared/exit-survey.mjs';
import { launchDirOf } from '../../shared/launch-dir.mjs';
import { shq } from '../../shared/tool-form.mjs';
import { LAUNCH_STEP, formatReserveStep, formatReplayStep, formatNewLaunchDir, NOTIFICATION_TURN_RULE, refuseRelayedRequest } from '../../shared/launch-text.mjs';
import { formatAddress } from '../../shared/bus/file-transport.mjs';
import { isAttested } from '../../shared/bus/attest.mjs';
import { CRITERIA_SCHEMA, criteriaPrompt as criteriaPromptOf } from './roles/criteria-critic.mjs';
import { CONFIDENCE, CLAIMS, INVESTIGATE_SCHEMA, investigatePrompt as investigatePromptOf } from './roles/investigator.mjs';
import { CRITIQUE_SCHEMA, critiquePrompt as critiquePromptOf } from './roles/acceptance-critic.mjs';

// =============================================================================
// Config: everything investigation-specific arrives via args so the engine stays general.
// One investigator per round, then the critic, never in parallel: that alone keeps the shared ledger safe.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, planPath }; got typeof=' + (typeof args));
}
requireRoot(A, '');
checkTarget(A.target);

const PHASE       = A.phase ?? 'run';                       // 'refine' (critique the criteria, stop) | 'run' (search)
if (A.phase != null && A.phase !== 'refine' && A.phase !== 'run') {
  throw new Error(`Invalid phase: args.phase must be refine | run; got ${JSON.stringify(A.phase)}. It is not coerced, because any other value would skip the mandatory criteria refine and run the full search.`);
}
const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework } — OPTIONAL read-only context
const CONTEXT     = checkArg('context', A.context, STRING) ?? '';                        // short extra framing (domain facts the agents won't know)
const TESTBED     = checkArg('testbed', A.testbed, STRING) ?? '';                        // OPTIONAL: how agents may empirically test a candidate
// The upper bound stops a fat-fingered maxRounds from spawning agents until something dies.
const num = numWith('It is not coerced — an arg that absorbs garbage produces a zero-round run, misnumbered rounds that misorder the verdict lines and ledger tags, or a disabled budget stop, and the run reports each as an ordinary exit.');
const MAX_ROUNDS  = num(A.maxRounds, 'maxRounds', 1, 5, 50);    // this invocation's investigator ⇄ critic rounds before "not exhaustive"
// Token floor to START another round. A round that begins with too little budget dies mid-search and
// leaves the ledger half-written; stopping cleanly between rounds keeps the memory consistent and makes
// the resume free (mirrors develop-cycle's minPlanBudget).
const MIN_ROUND_BUDGET = num(A.minRoundBudget, 'minRoundBudget', 0, 100_000);

// Per-role model tiers + OPTIONAL custom subagent types. All three roles are opus: the search is the
// hard part, the critic must re-verify citations against their sources, and there are few agents per
// run — this is not a fan-out where a fast tier pays.
const ROLE_KEYS = ['criteria', 'investigate', 'critique'];
const { M, EF, roleOpts } = roleSettingsOf(A, ROLE_KEYS, { criteria: 'opus', investigate: 'opus', critique: 'opus' });
log(`investigate: roles ${formatRoles(ROLE_KEYS, M, EF)}`);

const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);

const REPO        = TARGET.repo ? abs(TARGET.repo) : '';
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}`);
// The search's memory stays in the stateDir across launches. Each run-phase launch writes its reviews and its
// determination in its own launch folder, defined with the run phase below.
const OPTIONS_DIR = formatAddress(STATE_DIR, 'options');                // one file per option written (a disqualified one's file stays)
const LEDGER      = formatAddress(STATE_DIR, 'DISQUALIFIED.md');        // append-only search memory (both roles write it)
const SEARCHED    = formatAddress(STATE_DIR, 'SEARCHED.md');            // append-only avenue log: swept ground + what is next
const NEEDS_USER  = formatAddress(STATE_DIR, 'NEEDS-USER.md');          // user-only escalations (may halt the run)

// Criteria: the FIXED pass/fail rubric, read verbatim by the investigator AND the critic. The
// single source of truth that makes qualification decidable. It lives in a file (planPath).
// This guard is UNCONDITIONAL — it fires for every phase, refine included, so there is no second
// refine-only "with neither" branch to drift out of sync (or to sit unreachable behind this one).
if (typeof A.planPath !== 'string' || !A.planPath.trim()) {
  throw new Error('args.planPath is required: pass the ABSOLUTE path to the criteria FILE (the pass/fail rubric the search qualifies candidates against). There is no inline `criteria` arg. A rubric written without plan mode goes to plans/<runId>/ under root first.');
}
const PLAN_PATH   = abs(A.planPath);
const CRITERIA_REF = `the criteria at ${PLAN_PATH} (read them verbatim: the fixed pass/fail rubric)`;

// A resumed search continues the round numbers that order the verdict lines, the ledger tags and SEARCHED.md's
// r<N> lines across launches. The engine reads no files, so the operator passes the count, and a default would
// let a forgotten one restart them under the earlier rounds' numbers.
const PRIOR_ROUNDS_RULE = `0 for a new search, or, to continue an earlier search, the value its last run's nextStep names, the value its last run took when it threw, or with neither at hand the highest <N> among the acceptance-review-r<N>.md files in the stateDir and in its launch folders, 0 when there are none`;
if (PHASE === 'run' && A.priorRounds == null) {
  throw new Error(`args.priorRounds is required for phase:"run": pass ${PRIOR_ROUNDS_RULE}.`);
}
const PRIOR_ROUNDS = num(A.priorRounds, 'priorRounds', 0, 0);
const LAST_ROUND   = PRIOR_ROUNDS + MAX_ROUNDS;
const firstRound   = (r) => r === PRIOR_ROUNDS + 1;
const resumedRound = (r) => PRIOR_ROUNDS > 0 && firstRound(r);

// Sources — an OPTIONAL starting set of avenues (strings, or { id, focus }). Deliberately not a fan-out
// key: one investigator per round sweeps them all, because the ledger only stays consistent with a
// single writer at a time.
const SOURCES = (Array.isArray(A.sources) ? A.sources : A.sources ? [A.sources] : [])
  .map((s, i) => focusEntryOf(`sources[${i}]`, s, ['id', 'focus']).focus);

// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// A new run-phase launch reserves its launch folder and keeps the option files as they were before it.
const RUN_LAUNCH = formatReserveStep(`node <launch.mjs> reserve ${shq(STATE_DIR)} --keep options`);
// A replay keeps its launch's folder, so its pre-launch command is the refine phase's, which reserves none.
const REPLAY = formatReplayStep(REPO ? `git -C ${shq(REPO)} status --short` : 'node --version');
// A run launched inside a user turn relays that message to every agent, so the first agent of the launch stops it.
const haltIfRelayed = (role, relayed, relaunch) => {
  if (relayed === true) {
    refuseRelayedRequest(role, `Relaunch ${NOTIFICATION_TURN_RULE}: ${relaunch}.`);
  }
};

// The option files in the stateDir take the relaunch note of the hand-off unit. A launch folder holds no
// earlier launch's file, so only a replay, or for the determination an earlier round of the same launch, meets
// one there. The review takes the replay note of the hand-off unit.
const DETERMINATION_REPLACE_NOTE = 'The file exists before you write it only when an earlier round of this launch or an interrupted attempt of this launch left it, so Read it first, if it exists, and then replace its entire content.';

// Both ledger writers share one line shape. The round tag lets a critic find the lines no critic has
// checked yet, and the locator is what it checks each one against.
const ledgerLine = (round, writer) => `r${round} ${writer} — <candidate> — FAILS|UNPROVEN <criterion> — <≤15-word why> — <source and locator>`;
const newLines = (round, since) => (since >= round ? `\`r${round} inv\`` : `\`r<K> inv\` for K from ${since} to ${round}`);
const NEAR_MISS_RULE = 'Write `NEAR-MISS: ` in front of the <candidate> of a NEAR MISS';
// The investigator writes NEAR MISSES and the critic corrects it, so both read one rule. A FLAG line and a
// re-proposal leave a candidate's latest FAILS or UNPROVEN line as the one that decides.
const NEAR_MISSES_SET = 'every candidate whose latest FAILS or UNPROVEN ledger line carries `NEAR-MISS:` and that ANSWER does not link';

// =============================================================================
// Shared prompt fragment
// =============================================================================
const ENV = `THE QUESTION + CRITERIA: ${CRITERIA_REF}
${REPO ? `CODEBASE (read-only context — fit / feasibility only; do NOT modify): ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})\n` : ''}${CONTEXT ? `EXTRA CONTEXT: ${CONTEXT}\n` : ''}${SOURCES.length ? `WHERE TO LOOK (a starting set, NOT a closed list: an avenue you find yourself counts equally, and one you rule out is logged in ${SEARCHED}, never in ${LEDGER}):\n${SOURCES.map((s) => `  - ${s}`).join('\n')}\n` : ''}${TESTBED ? `TESTBED — ground claims EMPIRICALLY where you can: ${TESTBED}\nPrefer MEASURED evidence over reasoning: run the check and cite the exact command + result, so the
other role can re-run it. Treat the testbed as READ-ONLY unless it says otherwise. Leave no artifacts.
A measured difference smaller than the spread across repeated runs settles nothing: the criterion it bears
on is UNPROVEN.\n` : ''}EVERY criterion is PASS/FAIL. A candidate that misses ONE is DISQUALIFIED: no weighted total, no
"close enough". Every claim that a criterion is met carries a CITATION: the source plus the exact
passage/locator that supports it. An uncited claim is not evidence. A criterion no checked source settles
either way is UNPROVEN, not failed: its ledger line reads \`UNPROVEN\` in place of \`FAILS\`, and its locator
names the sources checked that leave it unsettled and the source that would settle it. A NEAR MISS is a candidate that fails exactly one criterion. For the NEAR-MISS marker, an UNPROVEN criterion counts as a failed one.`;

// =============================================================================
// Role inputs - a role unit reads no name of the entry, so each wrapper builds its role's input record at each call.
// =============================================================================
const investigatePrompt = (round, reviewPath) => investigatePromptOf({
  ENV, LAST_ROUND, PRIOR_ROUNDS, resumedRound, STATE_DIR, OPTIONS_DIR, LEDGER, SEARCHED, NEEDS_USER, DETERMINATION,
  LAUNCH_N, ledgerLine, NEAR_MISS_RULE, NEAR_MISSES_SET, DETERMINATION_REPLACE_NOTE,
}, round, reviewPath);

const critiquePrompt = (round, ids, claimKind, det, since, invClaim) => critiquePromptOf({
  ENV, PRIOR_ROUNDS, resumedRound, OPTIONS_DIR, LEDGER, SEARCHED, NEEDS_USER, DETERMINATION, LAUNCH_N, reviewFile,
  ledgerLine, newLines, NEAR_MISS_RULE, NEAR_MISSES_SET,
}, round, ids, claimKind, det, since, invClaim);

const criteriaPrompt = () => criteriaPromptOf({ ENV });

// =============================================================================
// PHASE: refine — critique the criteria; return the findings to the orchestrator. STOP.
// (Writes nothing — the orchestrator reads the return value and relays to the user.)
// A dead critic THROWS rather than defaulting to a clean verdict: "no gaps" and "no critic" must never
// look the same to the caller, since the whole point of this phase is to catch what is missing.
// =============================================================================
if (PHASE === 'refine') {
  phase('Refine');
  log(`refine: critiquing the criteria at ${PLAN_PATH}`);
  const critique = await callAgent(criteriaPrompt(), roleOpts('criteria', {
    schema: CRITERIA_SCHEMA, phase: 'Refine', label: 'criteria-critic',
  }));
  if (!critique) throw new Error(`Criteria critic returned nothing (agent skipped or died) — that is NOT a clean bill of health for the criteria. Re-invoke with the same args (same runId); pass the Workflow tool's resumeFromRunId to replay completed agents from cache. To re-invoke, ${LAUNCH_STEP}.`);
  haltIfRelayed('criteria critic', critique.relayed_request, LAUNCH_STEP);
  const gaps = Array.isArray(critique.gaps) ? critique.gaps : [];
  const questions = Array.isArray(critique.questions) ? critique.questions : [];
  const unfalsifiable = Array.isArray(critique.unfalsifiable) ? critique.unfalsifiable : [];
  log(`refine: ${gaps.length} gap(s), ${questions.length} question(s), ${unfalsifiable.length} unfalsifiable criterion/criteria`);
  const gapCheck = gaps.length
    ? 'Check each gap against the criteria file before you fold it: confirm its quoted evidence line is there and says what the gap claims, or, for an `absent:` gap, that the section is missing, and treat its suggestion as a hint, never as text to paste. '
    : '';
  // A new session continuing an earlier search runs this phase first, and a bare 0 would restart its round numbers.
  const runLaunch = `launch phase:"run" with this SAME runId, a newly reserved launchDir and priorRounds: ${PRIOR_ROUNDS_RULE}. To launch, ${RUN_LAUNCH}.`;
  return {
    phase: 'refine',
    runId: RUN_ID,
    gaps,
    questions,
    unfalsifiable,
    notes: critique.notes || '',
    failed: [],
    nextStep: questions.length
      ? `Relay the questions to the user (AskUserQuestion). ${gapCheck}Fold the answers${gaps.length ? ' + the confirmed gap fixes' : ''}${unfalsifiable.length ? ' + the unfalsifiable fixes' : ''} into the criteria (planPath)${unfalsifiable.length ? ', REPLACING every unfalsifiable criterion with one that evidence can settle' : ''}, then ${runLaunch}${unfalsifiable.length ? ' A criterion nothing can decide never converges.' : ''}`
      : (gaps.length || unfalsifiable.length)
        ? `${gaps.length
          ? `${gapCheck}Fold the confirmed gap fixes into the criteria (planPath)${unfalsifiable.length ? ' and REPLACE every unfalsifiable criterion with one that evidence can settle' : ''}`
          : 'REPLACE every unfalsifiable criterion in the criteria (planPath) with one that evidence can settle'}, then ${runLaunch}${unfalsifiable.length ? ' A criterion nothing can decide never converges.' : ''}`
        : `Criteria are sound — ${runLaunch}`,
  };
}

// =============================================================================
// PHASE: run
// =============================================================================
// Only the run phase writes files, so only it takes a launch folder: a relaunch that runs a halted round
// again writes that round's review beside, never over, the review an earlier launch wrote.
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const LAUNCH_N    = Number(LAUNCH_DIR.slice(LAUNCH_DIR.lastIndexOf('-') + 1));   // names the launch in each NEEDS-USER.md heading
const DETERMINATION = formatAddress(LAUNCH_DIR, 'DETERMINATION.md');    // the cross-option comparison + coverage evidence
const reviewFile  = (r) => formatAddress(LAUNCH_DIR, `acceptance-review-r${r}.md`);
const NEW_LAUNCH_DIR = formatNewLaunchDir(LAUNCH_DIR);
log(`investigate: searching for an answer that meets the criteria → ${OPTIONS_DIR}, records in ${LAUNCH_DIR} [maxRounds=${MAX_ROUNDS}${PRIOR_ROUNDS ? `, resuming after r${PRIOR_ROUNDS}` : ''}]`);

let round = PRIOR_ROUNDS;
let haltKind = 'rounds';        // the default terminal state: the loop fell through its round budget
let escalatedBy = '';           // 'investigator' when it escalated: its round may have answered no review yet
let entryHeadings = '';         // when haltKind is 'needs-user': the quoted headings of the NEEDS-USER.md entries the halting round added
let haltReason = '';
let reviewPath = '';            // set only from a critic's attested write, so it can never name a file no
                                // critic wrote. The return names it as the latest review.
let rejectedDetRound = 0;       // the latest round of this launch whose claim the run did not accept, and
let rejectedDetClaim = '';      // that claim's kind. Its DETERMINATION.md stays on disk (0 and '' = none)
let rejectedDetRefusal = '';    // what beside a contest refused that claim ('' = nothing), since that review may name no open avenue
let critRound = 0;              // the round reviewPath's critic ran in: after a critic-less round that
                                // review is already answered, so the next investigator must not get it.
let determinationDefects = null; // the critic's count for the determination it last checked. null when no critic has checked one
// One entry per investigator round, counts and the confidence enum only. A round with 0 new options
// looks the same opening ground or grinding over closed ground. Only the shape across rounds differs.
const trajectory = [];
// The latest critic's verified_ids. null means unknown: a resumed run's files may hold upheld options
// before any critic of this run has read them, and a critic that returned no list leaves the set unread.
let verifiedIds = PRIOR_ROUNDS === 0 ? [] : null;
// The latest applied list, plus ids upheld since by critics that returned none, so each omission is named once.
let lastKnownUpheld = [];
const knockedEver = new Set();  // every id any critic has disqualified. Kept for the WHOLE run: an option
                                // that died must not walk back into the answer set on a later critic's say-so.
const upheldEver = new Set();   // every id any critic listed or upheld. Kept for the WHOLE run: an option critics
                                // stop listing still refutes a no-solution claim until one disqualifies it.
// An agent may return an option's file name or path where the schema asks for its id, and two spellings of one option never match.
const optionId = (text) => text.trim().split(/[\\/]/).pop().replace(/\.md$/i, '').trim();
const idList = (v) => [...new Set((Array.isArray(v) ? v : []).filter((id) => typeof id === 'string').map(optionId).filter(Boolean))];
// Floored: a negative count is not a count, and these feed the stall guard and the trajectory.
const toCount = (v) => Math.max(0, Number(v) || 0);
const optionCount = () => (verifiedIds === null ? 'an unknown number of' : String(verifiedIds.length));
const setPhrase = () => (verifiedIds === null
  ? '`options` is null: the verified set is unknown'
  : `\`options\` holds the verified set of ${verifiedIds.length} option(s)`);
let stallCritic = '';           // the stalled round's critic verdict, worded once for its log line and nextStep
let stallUnchecked = '';        // the ledger tags of the critic-less rounds before a stall, which no critic checked

while (round < LAST_ROUND) {
  // Budget floor: stop CLEANLY between rounds rather than letting a round die mid-search with the ledger
  // half-written. The ledger IS the resume state, so a clean stop costs nothing to continue from.
  if (budget.total && budget.remaining() < MIN_ROUND_BUDGET) {
    haltKind = 'budget';
    haltReason = `Stopped before round ${round + 1}: ~${Math.round(budget.remaining() / 1000)}k tokens remain (< minRoundBudget). Re-invoke phase:"run" with the same args, ${NEW_LAUNCH_DIR} and priorRounds: ${round} — ${LEDGER} carries the search's memory, so the next round resumes where this one stopped instead of re-walking closed avenues. To re-invoke, ${RUN_LAUNCH}.`;
    log(`⏸ ${haltReason}`);
    break;
  }
  round++;

  // ---- INVESTIGATE ---------------------------------------------------------
  phase('Investigate');
  // A resumed first round's prompt says where the last launch's review lies, since no critic of this launch wrote it.
  const lastReview = critRound === round - 1 ? reviewPath : '';
  const inv = await callAgent(investigatePrompt(round, lastReview), roleOpts('investigate', {
    schema: INVESTIGATE_SCHEMA, phase: 'Investigate', label: `investigate r${round}`,
  }));
  // A dead investigator must NEVER read as "found nothing, swept everything" — that is exactly the shape
  // of an exhausted search, and it would be reported as a proof of absence.
  if (!inv) throw new Error(`Investigator returned nothing in round ${round} (agent skipped or died) — that is NOT an exhausted search. Replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the cached agents return and the investigator of round ${round} runs again. To replay, ${REPLAY}.`);
  haltIfRelayed('investigator', inv.relayed_request, `${RUN_LAUNCH}. Pass that newly reserved launchDir in place of ${LAUNCH_DIR}`);
  const ids = idList(inv.option_ids);
  const added = ids.length;
  const invDisq = toCount(inv.disqualified_added);
  const invFlags = toCount(inv.flagged);
  const invClaim = CLAIMS.includes(inv.claim) ? inv.claim : 'none';
  const claimKind = invClaim === 'saturated' ? 'saturation' : invClaim === 'none' ? '' : 'coverage';
  const claim = claimKind !== '';
  const det = claim || round >= LAST_ROUND;
  // The critic and the return would name these files, and on a same-runId re-run a stale file can sit there.
  if (!isAttested(inv, 'wrote_files') && inv.needs_user !== true) {
    haltKind = 'write-unattested';
    haltReason = `The investigator did not confirm writing its files in round ${round}: ${OPTIONS_DIR}/, ${LEDGER}, ${SEARCHED}${det ? ` and ${DETERMINATION}` : ''}.`;
    log(`  ✋ r${round}: investigator did NOT confirm writing its files → halting before the critic (check ${OPTIONS_DIR}/, ${LEDGER}, ${SEARCHED}${det ? `, ${DETERMINATION}` : ''})`);
    break;
  }

  // ---- CRITIQUE (adversarial, non-blind) -----------------------------------
  // Gated: a round that added no option or FLAG and owes no determination has nothing to check now, since
  // its ledger lines wait for the next critic's range, and a stall before that critic names them unchecked.
  // A FLAG cannot wait: a stall would leave it unruled, and only a ruling re-opens its candidate. A critic
  // spawned over nothing would return a meaningless verdict. It DOES run when the investigator escalated
  // alongside new options — nothing unvetted may reach the user, so the halt waits for the verdict — and
  // whenever a determination is due, since that file IS what reaches the user. A run's first round always
  // runs it, since an interrupted earlier attempt may have left option files no critic judged.
  let crit = null;
  if (added > 0 || invFlags > 0 || det || firstRound(round)) {
    phase('Critique');
    // critRound is 0 until a critic of this run attests, so a run's first critic checks every tagged line.
    crit = await callAgent(critiquePrompt(round, ids, claimKind, det, critRound + 1, invClaim), roleOpts('critique', {
      schema: CRITIQUE_SCHEMA, phase: 'Critique', label: `critique r${round}`,
    }));
    if (!crit) throw new Error(`Acceptance critic returned nothing in round ${round} (agent skipped or died) — its options and any termination claim are therefore UNVERIFIED. Replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the cached agents return and the critic of round ${round} runs again. To replay, ${REPLAY}.`);
    // The next investigator, and a contest's cited avenue, live only in that file.
    if (!isAttested(crit, 'wrote_file')) {
      haltKind = 'write-unattested';
      haltReason = `The critic did not confirm writing ${reviewFile(round)} in round ${round}, so its verdict has no review file behind it.`;
      log(`  ✋ r${round}: critic did NOT confirm writing ${reviewFile(round)} → halting before its verdict is applied`);
      break;
    }
    reviewPath = reviewFile(round);
    critRound = round;
    // A missing count is unknown, never zero, so it must not read as a clean determination.
    if (det) determinationDefects = Number.isInteger(crit.determination_defects) && crit.determination_defects >= 0 ? crit.determination_defects : null;
    // The answer set is the critic's verified_ids, read from the option files' verdict lines. Disqualified
    // beats upheld within one verdict: an id in both lists is a critic contradicting itself, and "broken"
    // is the only safe reading.
    const knocked = new Set(idList(crit.disqualified));
    const verified = Array.isArray(crit.verified_ids) ? idList(crit.verified_ids) : null;
    const nextSet = verified === null ? null : [];
    if (verified === null) log(`  ⚠ r${round}: critic returned no verified_ids — the verified set is unknown, so \`options\` is null until a later critic lists it`);
    const bothWays = [...new Set([...idList(crit.upheld), ...(verified ?? [])])].filter((id) => knocked.has(id));
    if (bothWays.length) log(`  ⚠ r${round}: critic listed ${bothWays.join(', ')} as BOTH upheld and disqualified — taken as disqualified`);
    // A dead option stays dead unless THIS round re-proposed it as a fresh options/<id>.md and this critic
    // upheld it. Re-opening a wrong disqualification is the investigator's channel, never a later critic's say-so.
    for (const id of ids) {
      if (!knocked.has(id) && (idList(crit.upheld).includes(id) || verified?.includes(id))) knockedEver.delete(id);
    }
    for (const id of (verified ?? [])) {
      if (knocked.has(id)) continue;
      if (knockedEver.has(id)) {
        log(`  ⚠ r${round}: critic upheld "${id}", which an earlier round DISQUALIFIED and this round did not re-propose — IGNORED (it stays out; see ${LEDGER})`);
        continue;
      }
      nextSet.push(id);
    }
    // An id this critic upheld, or an earlier critic listed or upheld, still reads `verdict: upheld` unless this
    // critic disqualified it. Missing from verified_ids, it is a listing slip or an unreported verdict, so it stays out.
    const unlisted = verified === null ? []
      : [...new Set([...idList(crit.upheld), ...lastKnownUpheld])].filter((id) => !knocked.has(id) && !verified.includes(id));
    if (unlisted.length) log(`  ⚠ r${round}: critic left ${unlisted.join(', ')} out of verified_ids without disqualifying it — kept out of options; check its verdict line`);
    for (const id of [...idList(crit.upheld), ...(verified ?? [])]) upheldEver.add(id);
    for (const id of knocked) {
      knockedEver.add(id);
      if (lastKnownUpheld.includes(id)) log(`  ⚠ r${round}: "${id}" was upheld in an earlier round and is now DISQUALIFIED — dropped from the answer set`);
    }
    verifiedIds = nextSet;
    lastKnownUpheld = nextSet ?? [...new Set([...lastKnownUpheld, ...idList(crit.upheld)])].filter((id) => !knockedEver.has(id));
  }
  // `crit` is null ONLY when the gate above skipped it — a critic that died threw. So these reads cannot
  // launder a dead agent into a zero.
  const critDisq = idList(crit?.disqualified).length;
  const knockedOut = invDisq + critDisq;
  const rediscovered = toCount(inv.rediscovered);
  // Anything outside the enum is NO signal rather than a value. A scripted or garbage return must not put
  // an invented word into the operator's round log or into the trajectory — the two places a reader would
  // take it for a measurement.
  const confidence = CONFIDENCE.includes(inv.next_avenue_confidence) ? inv.next_avenue_confidence : '';
  // The ledger's growth is the operator's only signal that the search is LEARNING rather than circling,
  // so it is logged every round — including the quiet ones.
  log(`  r${round}: +${added} option(s), ${knockedOut} disqualified${invFlags ? `, ${invFlags} flagged` : ''}${rediscovered ? `, ${rediscovered} rediscovered` : ''}${confidence ? `, next: ${confidence}` : ''}${crit ? ` (critic upheld ${idList(crit.upheld).length})` : ` — no critic this round: ${invDisq ? 'its ledger lines wait for the next critic' : 'nothing new to check'}`}`);
  trajectory.push({ round, options: added, disqualified: knockedOut, rediscovered, confidence });

  // ---- HALTS + TERMINATION -------------------------------------------------
  if (inv.needs_user === true) {
    haltKind = 'needs-user';
    escalatedBy = 'investigator';
    entryHeadings = `"## launch ${LAUNCH_N} r${round} investigator"${crit?.needs_user === true ? ` and "## launch ${LAUNCH_N} r${round} critic"` : ''}`;
    haltReason = `Investigator escalated a user-only call in round ${round} (see ${NEEDS_USER}).`;
    log(`  ✋ r${round}: investigator escalated → halting (see ${NEEDS_USER})`);
    break;
  }
  if (crit?.needs_user === true) {
    haltKind = 'needs-user';
    entryHeadings = `"## launch ${LAUNCH_N} r${round} critic"${invClaim === 'no_solution' ? ` and "## launch ${LAUNCH_N} r${round} investigator"` : ''}`;
    haltReason = `Critic surfaced a criteria contradiction only the user can resolve in round ${round} (see ${NEEDS_USER}).`;
    log(`  ✋ r${round}: critic escalated → halting (see ${NEEDS_USER})`);
    break;
  }
  // A re-open, or a missing count, means a disqualified candidate may still qualify, so it buys a round in
  // which the next investigator reads the review.
  const reopened = Number.isInteger(crit?.reopened) && crit.reopened >= 0 ? crit.reopened : null;
  const reopenedText = reopened === null ? 'returned no re-open count' : `re-opened ${reopened} disqualified candidate(s)`;
  // BACKSTOP — the investigator produced literally nothing: no option, no ledger line (a FLAG is one), no
  // claim (checked below, via `det`) and no escalation (checked above). There is nothing for the next round
  // to diverge FROM, so buying one gets the same empty round at full price. Round 1 counts too: nothing at
  // the start just means we exit. Only a run's first round reaches it with a critic. That critic judged files
  // an earlier attempt left, so its disqualifications close old ground, not new, and the round still stalls.
  // The exception is a critic that re-opened a candidate or gave no count, since its review is something to diverge from.
  // The `!det` guard is load-bearing. A claiming round and the FINAL round have each been ORDERED to write
  // a DETERMINATION.md and have had it verified, so each keeps its own terminal state; with maxRounds: 1
  // every quiet run is a final round, and relabelling it 'stalled' would hide the partial determination it
  // just wrote behind a status that says nothing was produced.
  const quiet = !det && added === 0 && invDisq === 0 && invFlags === 0;
  if (quiet && (!crit || reopened === 0)) {
    haltKind = 'stalled';
    stallCritic = crit
      ? `the critic judged the files in ${OPTIONS_DIR}/${critDisq ? `, disqualified ${critDisq} of them (see ${LEDGER})` : ''}, and ${setPhrase()}`
      : '';
    stallUnchecked = critRound < round - 1 ? newLines(round - 1, critRound + 1) : '';
    log(`  ⏹ r${round}: the investigator added NOTHING — no option, no ledger line, no claim — so another round buys the same; stopping ${stallCritic ? `after ${stallCritic}` : 'unverified'} (see ${SEARCHED})${stallUnchecked ? `. No critic checked the ledger lines tagged ${stallUnchecked}` : ''}`);
    break;
  }
  if (quiet) log(`  ↻ r${round}: the investigator added nothing, but the critic ${reopenedText} → another investigator round (addresses ${reviewPath})`);
  if (claim) {
    // A termination claim ends the run ONLY when the critic accepted it, re-opened nothing, and no upheld option
    // refutes it. Contested — or simply not agreed — it buys another round, which is the whole mechanic: a stop
    // has to survive an attack.
    const contested = crit?.contests_claim === true;
    const agreed = crit?.agree === true && !contested;
    // An upheld option refutes a no-solution claim, and an unknown verified set cannot rule one out.
    const standing = [...upheldEver].filter((id) => !knockedEver.has(id));
    const refusal = [
      reopened !== 0 && reopenedText,
      invClaim === 'no_solution' && verifiedIds === null && 'returned no verified set, so an upheld option may exist',
      invClaim === 'no_solution' && verifiedIds !== null && standing.length > 0 && `left upheld ${standing.join(', ')}, which refutes the claim`,
    ].filter(Boolean).join(' and ');
    if (agreed && !refusal) {
      haltKind = invClaim === 'saturated' ? 'saturated' : invClaim === 'no_solution' ? 'no-solution' : 'exhausted';
      log(`  ✓ r${round}: critic AGREES — ${haltKind === 'no-solution' ? 'no candidate can qualify'
        : haltKind === 'saturated' ? 'the search has run dry; STOPPING with it OPEN, not closed (see its WHERE NEXT)'
          : 'the search is closed'} (see ${DETERMINATION})`);
      break;
    }
    const kind = claimKind === 'saturation' ? 'saturation' : 'termination';
    const why = contested ? 'CONTESTED' : agreed ? `not accepted (the critic ${refusal})` : 'not agreed';
    rejectedDetRound = round;
    rejectedDetClaim = invClaim === 'saturated' ? 'saturation' : invClaim === 'no_solution' ? 'no-solution' : 'exhaustion';
    rejectedDetRefusal = contested || !refusal ? '' : `${agreed ? 'agreed but' : 'did not agree and'} ${refusal}`;
    if (round < LAST_ROUND) log(`  ↻ r${round}: ${kind} claim ${why} → another investigator round (addresses ${reviewPath})`);
    else log(`  ✗ r${round}: ${kind} claim ${why} on the LAST round — the search ends unproven (see ${reviewPath})`);
  }
  if (round >= LAST_ROUND) {
    log(`  ⚠ r${round}: round budget spent with the search still OPEN — ${optionCount()} option(s) qualified, nothing proved exhaustive (partial ${DETERMINATION}; see ${LEDGER})`);
    break;                       // haltKind stays 'rounds'
  }
  if (!claim && !quiet) log(`  ↻ r${round}: search continues → next investigator reads ${critRound === round ? reviewPath : LEDGER}`);
}

// One string per terminal state: collapsing any pair reports a stopped search as a finished one.
const HALT_STATUS = {
  'exhausted':   'exhaustive (search closed, critic agreed)',
  'rounds':      'not exhaustive (round budget spent)',
  'no-solution': 'no qualifying option exists (verified)',
  // Deliberately spells out "the search is open": this is the one terminal a reader is most likely to
  // mistake for a finished search, since a critic agreed to it just as one agrees to exhaustion.
  'saturated':   'stopped on saturation (diminishing returns, critic agreed — the search is open, not closed)',
  'stalled':     'stalled (a round added nothing new and claimed nothing)',
  'budget':      'stopped on token budget (rounds remain, and the ledgers carry the search)',
  'needs-user':  'BLOCKED (needs user input)',
  'write-unattested': 'BLOCKED (an agent did not confirm writing its files)',
};
// No silent fallback string: an unmapped haltKind is an engine bug, and reporting it as a plausible
// terminal state is precisely the collapse this table exists to prevent.
const status = HALT_STATUS[haltKind] || `halted (unmapped terminal state "${haltKind}" — engine bug)`;
const halted = haltKind === 'needs-user' || haltKind === 'budget' || haltKind === 'write-unattested';
const concluded = haltKind === 'exhausted' || haltKind === 'no-solution';
// Owed on a terminating round and on the last round: a search that ran out of rounds still owes its
// comparison and near misses. The halts and 'stalled' name none, never a file nothing attested writing.
// `round > PRIOR_ROUNDS` proves an investigator ran, since 'rounds' is haltKind's initial value.
const determined = concluded || haltKind === 'saturated' || (haltKind === 'rounds' && round > PRIOR_ROUNDS);
const determinationNote = determinationDefects > 0
  ? `The critic found ${determinationDefects} defect(s) in the determination. Read them in ${reviewPath} and correct them before you relay it.`
  : determinationDefects === 0
    ? 'The critic found no defect in the determination.'
    : `The critic gave no defect count: read ${reviewPath || 'the latest round review'} and correct any defect it notes in the determination before you relay it.`;
const rejectedDetText = `the ${rejectedDetClaim} claim the run did NOT accept${rejectedDetRefusal ? `, since the critic ${rejectedDetRefusal}` : ''} (see ${reviewFile(rejectedDetRound)})`;
// Round 1 was handed no review and its critic always runs, so resuming after it loses nothing and
// gives the relaunch a resumed round, which re-judges under edited criteria.
const rerunEscalated = escalatedBy === 'investigator' && round > 1;
log(`investigate: ${status} after ${round} round(s) — ${optionCount()} qualifying option(s)`);

return {
  phase: 'run',
  runId: RUN_ID,
  status,
  halted,
  exhaustive: haltKind === 'exhausted',
  noSolution: haltKind === 'no-solution',
  saturated: haltKind === 'saturated',
  haltReason: halted ? haltReason : '',
  rounds: round,
  stateDir: STATE_DIR,
  options: verifiedIds,
  optionFiles: verifiedIds === null ? null : verifiedIds.map((id) => `${OPTIONS_DIR}/${id}.md`),
  ledgerFile: LEDGER,
  determination: determined ? DETERMINATION : '',
  trajectory,
  reviewFile: reviewPath,
  determinationDefects,
  needsUserFile: haltKind === 'needs-user' ? NEEDS_USER : '',
  failed: [], // every agent runs solo, and one that returns nothing throws instead
  searchTrail: `${LEDGER} is the full list of what was ruled out and why (lines marked NEAR-MISS: failed exactly one criterion); ${SEARCHED} is the avenue log — which ground each round swept, with the terms used, and the most promising avenue it left unswept; options/<id>.md hold each option the investigator qualified, with its evidence (a critic-disqualified option's file stays on disk, so \`optionFiles\` lists the verified ones); acceptance-review-rN.md in ${LAUNCH_DIR}/ shows each round this launch's critic judged, and the launch-<n> folders of ${STATE_DIR}/ hold each earlier launch's reviews.`,
  nextStep: halted
    ? (haltKind === 'needs-user'
      ? `Run halted — ${haltReason} Read the new entries headed ${entryHeadings} at the end of ${NEEDS_USER}, resolve them with the user (usually by editing the criteria), then re-invoke phase:"run" with the same runId, ${NEW_LAUNCH_DIR} and priorRounds: ${rerunEscalated ? round - 1 : round} — the ledger means the search resumes rather than restarts.${rerunEscalated ? ` Round ${round} re-runs from its start, so its investigator re-reads any review it was handed.` : ''} To re-invoke, ${RUN_LAUNCH}.`
      : haltKind === 'write-unattested'
        ? `Run halted — ${haltReason} Check those files, then relaunch phase:"run" as a FRESH run with the same runId, ${NEW_LAUNCH_DIR}, priorRounds: ${round - 1} and no resumeFromRunId: a resume replays the cached return and halts the same way. No determination is named, since no file behind it was attested. To relaunch, ${RUN_LAUNCH}.`
        : `Run stopped on budget — ${haltReason}`)
    : haltKind === 'exhausted'
      ? `The search is CLOSED: the critic agreed it is exhaustive. Present the determination: relay ${DETERMINATION} (the options, the comparison, which to pick when, the near misses, the coverage evidence) and let the user read each options/<id>.md for the per-criterion evidence, plus ${LEDGER} for what was ruled out. The return's ${setPhrase()}. The options are UNRANKED by design — present the trade-offs and let the user choose; to rank them, run decide-cycle over this option set, not a re-run here. ${determinationNote} To build what it names, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle.`
      : haltKind === 'saturated'
        ? `The search STOPPED on diminishing returns and the critic agreed the collapse is real — it is OPEN, not closed, so never present it as exhaustive or complete. Relay ${DETERMINATION} and lead with its WHERE NEXT section. ${verifiedIds === null ? `The return's \`options\` is null: the verified set is unknown, so read the verdict line atop each file in ${OPTIONS_DIR}/.` : `The return's \`options\` is the verified set of ${verifiedIds.length} option(s), and each is a valid answer, but nothing was proved to be all of them.`} ${determinationNote} Include the determination's NEAR MISSES section when it lists any — each failed exactly one criterion. Offer ${LEDGER} for what was ruled out and why. To continue, pick an avenue WHERE NEXT names and re-invoke phase:"run" with the same runId, ${NEW_LAUNCH_DIR} and priorRounds: ${round} — ${SEARCHED} and ${LEDGER} carry the memory, so the next round starts from swept ground rather than re-walking it — or make the premise/criteria change it proposes. To re-invoke, ${RUN_LAUNCH}. Re-running unchanged buys another round over the same worked-out ground, which is what this stop is telling you.`
        : haltKind === 'stalled'
          ? `Round ${round}'s investigator added NOTHING — no option, no ledger line, no claim — so the run stopped rather than buy another round of the same. ${stallCritic
            ? `In that round ${stallCritic}.`
            : `No critic ran in round ${round}, and the return's ${setPhrase()}.`} Round ${round} wrote no determination${rejectedDetRound
            ? `. ${DETERMINATION} is round ${rejectedDetRound}'s determination for ${rejectedDetText}: it is an unaccepted determination, so do not relay it as a result`
            : ', so there is no product file to relay'}. Read the \`r<N> NEXT:\` lines in ${SEARCHED} (the avenues the search itself named as unswept) and ${LEDGER} (what is already closed${stallUnchecked ? `, apart from the lines tagged ${stallUnchecked}, which no critic checked and a re-invoke's first critic checks` : ''}), and say plainly that round ${round} found nothing new. Then either re-invoke phase:"run" with the same runId, ${NEW_LAUNCH_DIR} and priorRounds: ${round} to continue from that memory, or change the criteria/premise — an unchanged re-run starts from the same empty round. To re-invoke, ${RUN_LAUNCH}.`
          : haltKind === 'no-solution'
            ? `NOTHING qualifies, and the critic verified that: this is a real answer, not a failure. Relay ${DETERMINATION} + ${LEDGER} and take the criterion it names to the user: relaxing one criterion is the only thing that changes this answer. ${determinationNote} Lead with the determination's NEAR MISSES section when it lists any — each failed exactly one criterion, so they are what relaxing a criterion would make available, and some may be worth doing on their own merits even though they do not qualify. Do NOT re-run unchanged — the same criteria produce the same dead end.`
            : `The round budget ran out with the search still open — ${optionCount()} option(s) qualified so far but NOTHING was proved exhaustive, so do not present this as a complete answer. ${rejectedDetRound === LAST_ROUND
              ? `${DETERMINATION} asserts ${rejectedDetText}: it is NOT labelled partial and may lack WHERE NEXT, so label it a PARTIAL result and add ${rejectedDetRefusal ? 'that reason' : "that review's open avenue"} before relaying it`
              : `${DETERMINATION} was written as a PARTIAL result (it says so at the top)`} — relay it with that caveat and its NEAR MISSES section, alongside ${LEDGER} and the latest ${reviewPath || 'round review'}. ${determinationNote} Then either re-invoke with the same runId, ${NEW_LAUNCH_DIR} and priorRounds: ${round} to continue from the ledger, or accept the partial result. To re-invoke, ${RUN_LAUNCH}.`,
};
