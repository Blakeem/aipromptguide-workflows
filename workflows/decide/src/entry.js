export const meta = {
  name: 'decide-cycle',
  description: 'Convergent decision, lean/file-bus design, as a bounded chain with no loop back. An OPENING INVESTIGATOR searches for every option worth weighing and writes investigations/i1.md. Then up to maxInvestigators - 1 CHALLENGERS run one at a time: each reads the rubric and every earlier investigation file, tries to replace the leading option by rejecting one assumption it rests on, tries to improve any option, a combination of options included, and writes its own file of contributions. Every investigator records each defect it finds in an option as it goes, and a recorded defect counts as a contribution with or without a fix. The chain stops at the first challenger that shows it can add nothing, or at maxInvestigators. ONE DECIDER then scores the options the investigation files hold and the do-nothing option in one weighted matrix, builds no option of its own, and writes decision.md, a ranked list. ONE FINAL REVIEWER first opens review.md, the log of its defects, its edits and its flags, and logs each defect and edit there before it edits decision.md. It hunts defects in what would be built under the three top-ranked options and in the contributions no later investigator read, then verifies decision.md against the sources, reruns the saved scripts, recomputes the totals, records each defect it shows as a con or a ruled-out entry and corrects each error it can prove in place. The run starts at most maxInvestigators + 2 agents. Each launch writes every file, the investigation files, scripts/, decision.md and review.md, in its own launch folder, the required launchDir arg that tools/launch.mjs reserves in the stateDir, so no launch replaces a file an earlier launch wrote. The harness only routes paths + counts; rich content lives in files.',
  whenToUse: 'Have the AI reach a JUSTIFIED, RANKED answer among approaches, weighing real trade-offs. Rank 1 is the top answer, and the user may combine the entries marked as combinable. The main agent authors the REQUIREMENTS (non-negotiable constraints + weighted criteria, the rubric every agent judges against) in PLAN MODE and approves them with the user, then runs this engine. To explore open-ended creative variations for a HUMAN to pick (no AI verdict) use brainstorm-cycle; to find an answer that already exists against pass/fail criteria use investigate-cycle; to BUILD a pick, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle.',
  phases: [
    { title: 'Investigate', detail: 'A serial chain of at most maxInvestigators agents. The opening investigator reads the requirements (verbatim), searches the web, and the codebase when target.repo is passed, for every option worth weighing and writes investigations/i1.md: the options with their pros and cons, each defect it finds and does not fix written as a con, the assumptions the leader rests on, the standing and the directions searched. Each challenger k reads the requirements and every earlier investigation file in order, tries to replace the leader and to improve any option, a combination of options included, records each defect it comes across, and writes investigations/i<k>.md with its contributions. The chain stops at the first challenger that returns contributed false (dry) or after maxInvestigators agents (cap).' },
    { title: 'Decide', detail: 'One decider reads the requirements and every investigation file, scores the options the files hold and the do-nothing option in one weighted matrix, every cell citing its source or marked own judgment, with each recorded defect no file fixes as a con, and writes decision.md: the ranking, the options, the matrix, the flip check, the options ruled out, the investigation facts its own research changed and the checks for the user, each combination the files do not hold among them as an untested combination. It builds no option and no combination. Returns the ranking index, the flip grade and the count of checks for the user.' },
    { title: 'Review', detail: 'One final reviewer reads the requirements, every investigation file and decision.md. It first opens review.md, the log of its defects, its edits and its flags, and logs each defect and edit there before it edits decision.md. Then it hunts defects: it tests what would be built under each of the three top-ranked options, checks that the parts of a combination fit together, and checks each contribution of the last investigation file (each option when that file is i1.md), since no later investigator read it. Each defect it shows with a concrete failure becomes a con or a ruled-out entry in decision.md and an entry under ## Defects in review.md, with the fix it would take but never written into the option. Then it opens the source behind every cell of the three top-ranked options, every must judgment and every ruled-out entry, reruns each saved script and testbed command they rest on, and recomputes every total. It corrects in decision.md each error a source, a rerun or the arithmetic proves, and redoes the flip check when an edit moves rank 1 or rank 2. Returns the counts, the ranking index and the flip grade after its edits.' },
  ],
};

import { parseArgs, requireRoot, numWith, refuseRetiredArgs, checkArg, checkTarget, STRING } from '../../shared/args.mjs';
import { roleSettingsOf, formatRoles } from '../../shared/role-maps.mjs';
import { norm, absUnder } from '../../shared/paths.mjs';
import { notesArg, makeCallAgent } from '../../shared/exit-survey.mjs';
import { launchDirOf } from '../../shared/launch-dir.mjs';
import { shq } from '../../shared/tool-form.mjs';
import { formatReserveStep, formatReplayStep, formatNewLaunchDir, NOTIFICATION_TURN_RULE, refuseRelayedRequest } from '../../shared/launch-text.mjs';
import { OPEN_SCHEMA, openPrompt as openPromptOf } from './roles/opening-investigator.mjs';
import { CHALLENGE_SCHEMA, challengePrompt as challengePromptOf } from './roles/challenger.mjs';
import { DECIDE_SCHEMA, FLIP_GRADES, decidePrompt as decidePromptOf } from './roles/decider.mjs';
import { REVIEW_SCHEMA, reviewPrompt as reviewPromptOf } from './roles/reviewer.mjs';
import { formatAddress } from '../../shared/bus/file-transport.mjs';
import { isAttested } from '../../shared/bus/attest.mjs';

// =============================================================================
// Config — everything decision-specific arrives via args so the engine stays general.
// Decide is a CONVERGENCE workflow: it produces a ranked conclusion, not code, so nothing is staged or
// committed. No stage loops back. A decision has no clean convergence point, so maxInvestigators bounds
// the run instead of agreement, and the most agents it starts is known at launch. The main agent authors the
// requirements with the user BEFOREHAND, so the engine spawns no setup agent.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, planPath, launchDir }; got typeof=' + (typeof args));
}
requireRoot(A, '');
checkTarget(A.target);

const RETIRED_ARGS = {
  lenses: 'the investigator chain finds the options, so no lens list is passed',
  checkTool: 'the final reviewer verifies decision.md directly, so no check tool runs',
  selection: 'every run returns a ranked list, and rank 1 is the top answer',
  shortlist: 'the decider ranks every option that passes every must',
  maxRounds: 'no stage loops back, so maxInvestigators bounds the run',
  maxResearchRounds: 'each investigator researches as it goes, so maxInvestigators bounds the research',
  maxResearchers: 'the investigators run one at a time, so maxInvestigators bounds them',
};
refuseRetiredArgs(A, RETIRED_ARGS);

const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework } — OPTIONAL read-only context
const CONTEXT     = checkArg('context', A.context, STRING) ?? '';                       // short extra framing (domain facts the agents won't know)
const TESTBED     = checkArg('testbed', A.testbed, STRING) ?? '';                       // OPTIONAL: how agents may empirically test claims (e.g. a read-only sqlite db + how to query it)
// The upper bound stops a fat-fingered maxInvestigators from spawning agents until something dies.
const num = numWith('It is not coerced — a bound that absorbs garbage produces a zero-round run and reports it as an ordinary result.');
const MAX_INVESTIGATORS = num(A.maxInvestigators, 'maxInvestigators', 1, 4, 10);

// Per-role model tiers + OPTIONAL custom subagent types. Every role reads and judges the rubric, so every role is opus.
const ROLE_KEYS = ['investigate', 'decide', 'review'];
const { M, EF, roleOpts } = roleSettingsOf(A, ROLE_KEYS, { investigate: 'opus', decide: 'opus', review: 'opus' });
const MAX_AGENTS = MAX_INVESTIGATORS + 2;
log(`decide: roles ${formatRoles(ROLE_KEYS, M, EF)}, at most ${MAX_AGENTS} agents (${MAX_INVESTIGATORS} investigator(s), the decider and the reviewer)`);

const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);

const REPO        = TARGET.repo ? abs(TARGET.repo) : '';
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}`);
// Each launch reruns the chain from the opening investigator and carries no state, so every file it writes lies here.
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const INV_DIR     = formatAddress(LAUNCH_DIR, 'investigations');
const invFile     = (k) => formatAddress(INV_DIR, `i${k}.md`);
const SCRIPTS_DIR = formatAddress(LAUNCH_DIR, 'scripts');
const DECISION_FILE = formatAddress(LAUNCH_DIR, 'decision.md');
const REVIEW_FILE = formatAddress(LAUNCH_DIR, 'review.md');

// Requirements: the FIXED rubric of non-negotiable constraints and weighted criteria, read verbatim
// by every agent. It lives in a file (planPath).
if (typeof A.planPath !== 'string' || !A.planPath.trim()) {
  throw new Error('args.planPath is required: pass the ABSOLUTE path to the requirements FILE (the rubric every agent judges against). There is no inline `requirements` arg. A rubric written without plan mode goes to plans/<runId>/ under root first.');
}
const PLAN_PATH   = abs(A.planPath);
const REQ_REF     = `the requirements at ${PLAN_PATH} (read them verbatim: the fixed rubric)`;

// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// A relaunch reserves a new launch folder. A replay keeps its launch's folder, so its pre-launch command reserves none.
const LAUNCH = formatReserveStep(`node <launch.mjs> reserve ${shq(STATE_DIR)}`);
const REPLAY = formatReplayStep(REPO ? `git -C ${shq(REPO)} status --short` : 'node --version');
const NEW_LAUNCH_DIR = formatNewLaunchDir(LAUNCH_DIR);

// =============================================================================
// Shared prompt fragments
// =============================================================================
const CITE = 'Cite each factual claim to its original source: a file:line, a measurement (the exact command and its result), a source URL, or "own judgment" where you have none.';
const HOSTILE_INPUTS = 'a failure, a concurrent edit, a human-set value, state saved before the change (a legacy row, a migration, a value an older version stored), and an edit by another program that no scan has seen yet';
// Simplicity counts the parts left to run, since a rubric that cares about build effort weights it as a criterion.
const SIMPLEST = 'The simplest option has the fewest parts to run and maintain once it is in place (components, steps and rules), and the smaller build breaks a tie that remains.';
// The decider and the reviewer both score options that share a defective contribution, so the rule is stated once.
const CONTRIBUTION_DEFECT = 'A defect in a contribution is a con of every option that carries it and bears on the cells of each. A defect that breaks a non-negotiable in a contribution an option carries rules out the option as stated.';
// The decider and the reviewer apply the same tie rule and flip rule, so each is stated once.
// The weights have no fixed scale, so the margin is a share of their sum. A pairwise margin has no order
// for a chain of near totals (12, 11.4, 10.8 with a margin of 1), so the rule forms groups down one list.
const TIE_RULE = `sort the ranked options by total, best first. The options whose totals lie at most M below
   the highest total, where M is 5% of the sum of every criterion's weight, form a tie group, ranked
   simplest first. ${SIMPLEST} Form each next group the same way from the options left.`;
const FLIP_RULE = `the smallest single change to one cell, one weight, or one option's part count or build
   size that puts rank 2 above rank 1 under the TIE RULE. Grade it ROBUST when that change is larger than
   the uncertainty of the input it moves, FRAGILE when it is not. When rank 1 and rank 2 lie in one tie
   group and are equal in both tie-breakers, the TIE RULE sets no order between them, so grade it FRAGILE
   and name the check that would separate them. When one option ranks alone or no single change puts rank 2
   above rank 1, no swap exists, so say so and grade it ROBUST.`;

const DEFAULT_PATH = `Normal use, an edit by another program or tool, and a failure such as an outage, a timeout or a
locked file are all on the default path. Operator action means only a deliberate configuration change or
command by the user that the requirements neither list as a scenario nor require the decision to provide.
A path they list or require, such as a human commit, a revert or a manual apply path, is on the default
path. A breach reachable only through operator action is a con, never a must failure.`;

const ENV = `THE DECISION + RUBRIC: ${REQ_REF}
${REPO ? `CODEBASE (read-only context — pattern-fit / feasibility only; do NOT modify): ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})\n` : ''}${CONTEXT ? `EXTRA CONTEXT: ${CONTEXT}\n` : ''}${TESTBED ? `TESTBED — ground claims EMPIRICALLY where you can: ${TESTBED}\nPrefer MEASURED evidence over reasoning: run the check and cite the exact command + result in your file,
so a later agent can rerun it. Treat the testbed as READ-ONLY unless it says otherwise. Leave no artifacts in it.
A measured difference smaller than the spread across repeated runs decides nothing: score it own judgment,
low-confidence, and state the spread.\n` : ''}NON-NEGOTIABLES (musts) are pass/fail: an option that fails one is ruled out and never ranked.
Judge each non-negotiable at the depth the requirements state. Where they state none, judge it on the
DEFAULT PATH: the default configuration and the paths the design runs with no operator action.
${DEFAULT_PATH}
WEIGHTED CRITERIA (wants) are scored per option as MET, PARTLY MET or MISSED, each with its cited evidence.
The weighted total counts met as the criterion's full weight, partly met as half its weight and missed as
zero. A want scores met only on a cited source or a measurement, and own judgment scores at most partly met.
Score each weighted criterion on what the option achieves against it, never on its change from the current
state. When not acting is possible, a DO-NOTHING option is scored on the same rubric.
Prefer the SIMPLEST option that meets all requirements. ${SIMPLEST} If a more complex option ranks above it, the
evidence must show why the simpler one is inadequate.
${CITE}
A MEASUREMENT cites its exact command and its result. Save any script it ran under ${SCRIPTS_DIR}/ (create it
if needed) with a file name that no file there holds yet, and never change a script already there, so a later
agent can rerun it and get the result its citer got.
DEFECT RULE: a defect is a concrete failure of an option as stated: the input or path that triggers it, the
step that fails and the wrong result, with its source or a trace through the option's text. Record each
defect you find in an option you read, verify or build on at the moment you find it, where your procedure
says. An investigator also fixes the defect when a fix is within its reach. For an option that is a design
of software or a process, the defect test is each of five hostile inputs: ${HOSTILE_INPUTS}. For an option
that states a rule or a pattern, such as a naming rule, the defect test also applies the rule to each case it
covers today and to one case of each kind it would cover later, and a case the rule names wrongly, twice or
not at all is a defect. A recorded
defect holds until a file fixes it, the file that records it included, so never treat the defective part
as working or build on it.`;

const list = (paths) => paths.map((p) => `  - ${p}`).join('\n');

// =============================================================================
// Role inputs - a role unit reads no name of the entry, so each wrapper builds its role's input record at each call.
// =============================================================================
const openPrompt = () => openPromptOf({
  ENV, REPO, invFile,
});

const challengePrompt = (k) => challengePromptOf({
  ENV, list, invFile,
}, k);

const decidePrompt = (files) => decidePromptOf({
  ENV, REPO, list, CONTRIBUTION_DEFECT, TIE_RULE, FLIP_RULE, DECISION_FILE,
}, files);

const reviewPrompt = (files) => reviewPromptOf({
  ENV, TESTBED, list, CONTRIBUTION_DEFECT, TIE_RULE, FLIP_RULE, DECISION_FILE, REVIEW_FILE, SCRIPTS_DIR,
}, files);

// =============================================================================
// Run state
// =============================================================================
const RESUME = `Replay with the same args and runId, launchDir ${LAUNCH_DIR} included, plus the Workflow tool's resumeFromRunId, so the finished agents return from cache and the dead agent runs again. To replay, ${REPLAY}.`;
const agents = { investigate: 0, decide: 0, review: 0 };   // agents started per phase
const investigationFiles = [];  // every attested investigation file, in chain order
let stop = '';                  // why the chain ended: '' (halted inside it) | dry | cap
let haltKind = '';              // '' (not halted) | 'write-unattested'
let haltReason = '';
let decisionFile = '';          // named only once its writer attested, since an interrupted attempt of this launch can leave a file there
let reviewFile = '';
let ranking = [];
let flip = '';
let userChecks = 0;
let defects = 0;
let edits = 0;
let flags = 0;
const unattested = (who, file) => { haltKind = 'write-unattested'; haltReason = `The ${who} did not confirm writing ${file}.`; log(`  ✋ the ${who} did NOT confirm writing ${file} → halting before any later agent`); };
// The ranking is an index, so an entry with no title cannot be relayed, and an unranked one sorts last.
const rankingOf = (value) => (Array.isArray(value) ? value : [])
  .filter((item) => item !== null && typeof item === 'object' && typeof item.title === 'string' && item.title.trim())
  .sort((a, b) => (Number.isFinite(a.rank) ? a.rank : Infinity) - (Number.isFinite(b.rank) ? b.rank : Infinity));
const countOf = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

run: {
  // ===========================================================================
  // INVESTIGATE: a serial chain, since each agent reads every earlier file.
  // ===========================================================================
  phase('Investigate');
  log(`decide: investigator chain of at most ${MAX_INVESTIGATORS} → ${INV_DIR}`);
  agents.investigate++;
  const opened = await callAgent(openPrompt(), roleOpts('investigate', { schema: OPEN_SCHEMA, phase: 'Investigate', label: 'investigate i1' }));
  if (!opened) throw new Error(`Opening investigator returned nothing (investigate i1: agent skipped or died). ${RESUME}`);
  // A run launched inside a user turn relays that message to every agent, so the first agent stops it before any later one.
  if (opened.relayed_request === true) {
    refuseRelayedRequest('opening investigator', `Relaunch with the same args and runId and ${NEW_LAUNCH_DIR}, ${NOTIFICATION_TURN_RULE}: ${LAUNCH}.`);
  }
  if (!isAttested(opened, 'wrote_file')) { unattested('opening investigator', invFile(1)); break run; }
  investigationFiles.push(invFile(1));
  log(`  ✓ i1 wrote ${invFile(1)}`);

  for (let k = 2; k <= MAX_INVESTIGATORS; k++) {
    agents.investigate++;
    const challenge = await callAgent(challengePrompt(k), roleOpts('investigate', { schema: CHALLENGE_SCHEMA, phase: 'Investigate', label: `investigate i${k}` }));
    if (!challenge) throw new Error(`Challenger returned nothing (investigate i${k}: agent skipped or died). ${RESUME}`);
    if (!isAttested(challenge, 'wrote_file')) { unattested(`challenger i${k}`, invFile(k)); break run; }
    investigationFiles.push(invFile(k));
    if (challenge.contributed === false) {
      stop = 'dry';
      log(`  ✓ i${k} contributed nothing → the chain stops dry after ${k} investigator(s)`);
      break;
    }
    log(`  ✓ i${k} contributed → ${invFile(k)}`);
  }
  if (!stop) {
    stop = 'cap';
    log(`  → the chain stops at the cap: maxInvestigators (${MAX_INVESTIGATORS}) ran`);
  }

  // ===========================================================================
  // DECIDE: one decider ranks every option of every investigation file.
  // ===========================================================================
  phase('Decide');
  agents.decide++;
  const dec = await callAgent(decidePrompt(investigationFiles), roleOpts('decide', { schema: DECIDE_SCHEMA, phase: 'Decide', label: 'decide' }));
  if (!dec) throw new Error(`Decider returned nothing (decide: agent skipped or died). ${RESUME}`);
  if (!isAttested(dec, 'wrote_file')) { unattested('decider', DECISION_FILE); break run; }
  decisionFile = DECISION_FILE;
  ranking = rankingOf(dec.ranking);
  flip = FLIP_GRADES.includes(dec.flip) ? dec.flip : '';
  userChecks = countOf(dec.user_checks);
  log(`  decision ranks ${ranking.length} option(s), rank 1 = "${ranking[0]?.title ?? '?'}" (flip=${flip || '?'}, checks=${userChecks})`);

  // ===========================================================================
  // REVIEW: one final reviewer verifies decision.md and corrects what it can prove.
  // ===========================================================================
  phase('Review');
  agents.review++;
  const rev = await callAgent(reviewPrompt(investigationFiles), roleOpts('review', { schema: REVIEW_SCHEMA, phase: 'Review', label: 'review' }));
  if (!rev) throw new Error(`Reviewer returned nothing (review: agent skipped or died). ${RESUME}`);
  if (!isAttested(rev, 'wrote_file')) { unattested('final reviewer', REVIEW_FILE); break run; }
  reviewFile = REVIEW_FILE;
  defects = countOf(rev.defects);
  edits = countOf(rev.edits);
  flags = countOf(rev.flags);
  const reviewedRanking = rankingOf(rev.ranking);
  // With no edit, decision.md still holds the decider's ranking, so an empty index is a slip and never "no option passes".
  if (!reviewedRanking.length && edits === 0 && ranking.length) {
    log(`  ⚠ the final reviewer returned no ranking and no edit, so the return keeps the decider's ranking, flip grade and check count, which ${DECISION_FILE} still holds`);
  } else {
    ranking = reviewedRanking;
    flip = FLIP_GRADES.includes(rev.flip) ? rev.flip : '';
    userChecks = countOf(rev.user_checks);
  }
  log(`  ✓ the final reviewer showed ${defects} defect(s), made ${edits} edit(s) and raised ${flags} flag(s), rank 1 = "${ranking[0]?.title ?? '?'}" (flip=${flip || '?'}, checks=${userChecks})`);
}

const halted = haltKind !== '';
const HALT_STATUS = {
  'write-unattested': 'BLOCKED (an agent did not confirm writing its file)',
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Flags take precedence: a flag is a judgment the user settles, an edit one the reviewer already proved.
const status = halted ? HALT_STATUS[haltKind]
  : flags > 0 ? `decided with flags (the final reviewer flags ${plural(flags, 'judgment call')} for the user)`
  : edits > 0 ? `decided with corrections (the final reviewer made ${plural(edits, 'edit')})`
  : 'decided (the final reviewer made no edit and raised no flag)';
log(`decide: ${status}, ${agents.investigate + agents.decide + agents.review} of at most ${MAX_AGENTS} agents started`);

const reviewNote = `the edits under \`## Edits\` and every flag under \`## Flags\` in ${REVIEW_FILE}`;
const flipNote = flip === 'fragile'
  ? `The flip check is graded FRAGILE. Present \`## Flip check\` in ${DECISION_FILE}, since rank 1 turns on the input it names, or the tie rule sets no order between rank 1 and rank 2 and it names the check that would separate them, and let the user settle it. `
  : '';
const checksNote = userChecks
  ? `Present the ${userChecks} check(s) under \`## Checks for the user\` in ${DECISION_FILE}: each names the check to run and what its result would change. `
  : '';
// The reviewer never writes a defect's fix into decision.md, so the fix reaches a build only through the plan file.
const defectsNote = defects
  ? ` Carry each defect under \`## Defects\` in ${REVIEW_FILE}, with its fix when it names one, into the plan file of any pick it names.`
  : '';
// With nothing ranked there is no rank 1 to present or build, so that hand-back names only the ruled-out options.
const decidedStep = ranking.length
  ? `Present the ranking under \`## Ranking\` in ${DECISION_FILE}, with ${reviewNote}. ${flipNote}${checksNote}Rank 1 is the top answer, and the user may combine the entries marked as combinable. When rank 1 is the do-nothing option, the answer is not to act. To build a pick, author it as a plan file, refine it with refine-cycle, then build it with develop-cycle (several picks become several blocks of one plan file).${defectsNote}`
  : `No option passes every non-negotiable: present \`## Ruled out\` in ${DECISION_FILE}, with ${reviewNote}. ${checksNote}Refine the requirements with the user, then relaunch with the same runId and ${NEW_LAUNCH_DIR}. To relaunch, ${LAUNCH}.`;

return {
  runId: RUN_ID,
  status,
  halted,
  haltReason: halted ? haltReason : '',
  chosen: ranking[0]?.title ?? '',
  ranking,
  flip,
  // Every path where a started investigator does not return throws, so the started count is the count that ran.
  investigators: { ran: agents.investigate, stop },
  agents,
  userChecks,
  defects,
  edits,
  flags,
  stateDir: STATE_DIR,
  decisionFile,
  reviewFile,
  investigationFiles,
  failed: [],
  nextStep: halted
    ? `Run halted — ${haltReason} Check that file, then relaunch with the same args and runId, ${NEW_LAUNCH_DIR} and no resumeFromRunId: a resume replays the cached return and halts the same way. The relaunch reruns the chain from the opening investigator in its own launch folder. To relaunch, ${LAUNCH}.`
    : decidedStep,
};
