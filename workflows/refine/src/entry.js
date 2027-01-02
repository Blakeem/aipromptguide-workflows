export const meta = {
  name: 'refine-cycle',
  description: 'Converging plan review, file-bus design: a read-only CRITIC judges every todo block of ONE plan file against the REAL repo under a fixed DEFECT BAR (it judges only whether the plan\'s text is correct, and what the plan does not say is never a gap - improvements, alternatives and style are excluded unconditionally), grades each gap against a severity FLOOR, names whether each gap is in requirement text or method text, and writes its findings verbatim to plan-critique-<round>.md; a minimal-fold EDITOR then checks each gap against the plan and the repo first, folds each gap that passes into the plan file with the smallest edit that closes it (a gap in method text closes by removing text, never by a corrected method, a gap in requirement text is corrected in place, and in both a limit with no source gets its source or is taken out) and changes NOTHING a gap does not name, declining to DISMISSED-PLAN.md and re-validating the file through the plan-block tool. The loop ends on ONE clean round. maxRounds counts one launch\'s critic rounds, and its last is a confirm round that no editor follows, so a launch that spends its budget ends on a critic. Each launch counts its rounds from 1 and writes its critique files in its own launch folder, the required launchDir arg that tools/launch.mjs reserves in the stateDir, so no launch overwrites an earlier critique file. The harness routes only counts, paths and an explicit halt kind.',
  whenToUse: 'Converge a plan file BEFORE develop-cycle builds from it: the plan is authored, and you want its gaps closed until a critic finds none. It is built to converge: a refine loop without its defect bar, floor, dismissal ledger and minimal-fold editor, run five times on one plan, keeps adding code and detail and never stops. Questions (a dependency-ordering error whose fix splits, merges, adds or reorders blocks, a gap in a closed block, which is a block with any status but todo, a defect in a file key at or above the floor, or a gap in requirement text at or above the floor whose corrections differ in user-visible behavior, stored data or a public contract) END the run needs-answers for the operator to settle with the user, because none of them is the editor\'s to fold. Nothing here builds, stages or commits.',
  phases: [
    { title: 'Critique', detail: 'A read-only critic reads the plan file verbatim, greps the target repo, and judges every todo block against the defect bar and the severity floor. Writes plan-critique-<round>.md every round (gaps with file:line evidence and the kind of text each is in, questions, and an FYI section only in a round with no gaps and no questions, or "No gaps." in a round with nothing) and returns counts plus a wrote_file attestation and a relayed_request flag, nothing else.' },
    { title: 'Fold', detail: 'Runs only when the round returned at-or-above-floor gaps and no questions, and never in the launch\'s confirm round, its last. The editor checks each gap against the plan and the repo first, folds each gap that passes into the plan file with the smallest edit that closes it, removing wrong method text rather than correcting it, apart from a limit with no source, changes nothing a gap does not name, declines to DISMISSED-PLAN.md, sends a requirement gap that is the user\'s choice to NEEDS-USER.md, and re-runs the plan-block tool to prove the file still parses.' },
  ],
};

import { parseArgs, requireRoot, numWith, refuseRetiredArgs, checkArg, checkTarget, checkConventions, STRING } from '../../shared/args.mjs';
import { roleSettingsOf, formatRoles } from '../../shared/role-maps.mjs';
import { norm, absUnder, insideRepo } from '../../shared/paths.mjs';
import { notesArg, makeCallAgent } from '../../shared/exit-survey.mjs';
import { conventionFilesOf } from '../../shared/convention-files.mjs';
import { launchDirOf } from '../../shared/launch-dir.mjs';
import { toolFormOf, toolCall, shq } from '../../shared/tool-form.mjs';
import { formatReserveStep, formatReplayStep, RELAY_CAUSE, NOTIFICATION_TURN_RULE } from '../../shared/launch-text.mjs';
import { formatAddress } from '../../shared/bus/file-transport.mjs';
import { isAttested } from '../../shared/bus/attest.mjs';
import { CRITIC_SCHEMA, criticPrompt as criticPromptOf } from './roles/critic.mjs';
import { EDITOR_SCHEMA, editorPrompt as editorPromptOf } from './roles/editor.mjs';

// =============================================================================
// Config - everything plan-specific arrives via args so the engine stays general.
// Refine is a CONVERGENCE workflow over a PLAN FILE: it produces an edited plan, not code - nothing is
// built, staged or committed, and there are no gates args. It is a member of the non-blind review-loop
// family with investigate-cycle: the critic MUST see the plan and the repo to judge them, so
// blindness does not apply here.
// What makes THIS loop converge is four things together: the
// DEFECT BAR (the critic judges only whether the plan's text is correct, and what the plan does not say
// is never a gap), the severity FLOOR (below-floor findings are recorded, not folded), the DISMISSAL
// ledger (a declined gap stays declined), and the minimal-fold EDITOR (it may change only what a gap
// names). Remove any one and the plan grows every round instead of settling.
// =============================================================================
// args arrives from the Workflow tool VERBATIM and unvalidated, so each guard names the payload and the fix.
const A = parseArgs(args);
if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, planPath, blockTool, launchDir, target:{repo} }; got typeof=' + (typeof args));
}
// `root` is REQUIRED setup the main agent supplies (no in-engine "find my cwd" agent). It is the
// absolute path the run-state dir hangs off, the checkout or an installed plugin's data dir.
requireRoot(A, ' The engine no longer spawns an agent to auto-detect it.');
// The plan file is the whole subject of this loop - the critic reads it and the editor rewrites it - so
// there is no inline plan and no default. An omitted path would spawn an opus critic against nothing and
// return a plausible clean round for a plan it never saw.
if (typeof A.planPath !== 'string' || !A.planPath.trim()) {
  throw new Error('args.planPath is required: pass the ABSOLUTE path to the plan FILE this loop converges. There is no inline plan and no default - both roles read that one file and the editor rewrites it, so an omitted path would critique nothing and report a clean plan.');
}
// `target.repo` is REQUIRED and has NO default. `abs()` resolves a relative path against ROOT, the run-state
// base, so a fallback would have the critic grep that folder and clear a plan it never checked against the
// code it is about.
if (typeof A.target?.repo !== 'string' || !A.target.repo.trim()) {
  throw new Error('args.target.repo is required: pass the ABSOLUTE path to the TARGET git repo the plan builds in. There is no default - the critic verifies every block against real code, and an omitted repo would resolve under root, so the critic would clear a plan it never checked.');
}
checkTarget(A.target);

const RUN_ID      = A.runId;
const TARGET      = A.target ?? {};                         // { repo, lang, framework }
const REFERENCE   = checkArg('reference', A.reference, STRING) ?? '';                      // optional: a completed example the plan should mirror
const CONVENTIONS = checkConventions(A.conventions) ?? '(none supplied - infer from the surrounding code)';

// The upper bound stops a fat-fingered maxRounds from spawning agents until something dies.
const num = numWith('It is not coerced - an arg that absorbs garbage runs zero rounds, and the run reports that as an ordinary exit.');
const MAX_ROUNDS  = num(A.maxRounds, 'maxRounds', 1, 4, 50);    // this launch's critic rounds, the last a confirm round no editor follows

const RETIRED_ARGS = {
  priorRounds: 'each launch counts its rounds from 1 and writes its critique files in its own launch folder, so pass args.launchDir, the folder that `node <launch.mjs> reserve <stateDir> --keep <planPath>` prints',
};
refuseRetiredArgs(A, RETIRED_ARGS);

// THE SEVERITY FLOOR - which grades COUNT as gaps. Below-floor findings are written only in the converged
// round (an FYI section of the critique file) and are excluded from gap_count, so they neither drive a fold
// nor keep the loop alive. A typed illegal value must THROW: a floor that coerces silently changes what "clean" means.
const VALID_SEVERITY = ['blocking', 'major', 'minor'];
if (A.critiqueSeverity != null && !VALID_SEVERITY.includes(A.critiqueSeverity)) {
  throw new Error(`Invalid severity floor: args.critiqueSeverity must be blocking | major | minor; got ${JSON.stringify(A.critiqueSeverity)}. It decides which gaps COUNT and which are demoted to the critique file's FYI section, so it must never coerce.`);
}
const SEVERITY      = A.critiqueSeverity ?? 'major';

// Per-role model tiers + OPTIONAL custom subagent types. Both roles are opus: the critic judges a spec
// against a whole repo, and the editor rewrites the file every later agent builds from.
const ROLE_KEYS = ['critic', 'editor'];
const { M, EF, roleOpts } = roleSettingsOf(A, ROLE_KEYS, { critic: 'opus', editor: 'opus' });
log(`refine: roles ${formatRoles(ROLE_KEYS, M, EF)}`);

const ROOT        = norm(A.root);
const abs         = (p) => absUnder(ROOT, p);
const NOTES = notesArg(A.notes);
// Every agent call goes through callAgent, so a notes run reaches each prompt and a run without notes changes none.
const callAgent = makeCallAgent(NOTES);

const REPO        = abs(TARGET.repo);
// `conventions` is a distilled index, so both roles also read the target's own instruction files in full.
const CONVENTION_FILES = conventionFilesOf(A.conventionFiles, REPO);
const PLAN_PATH   = abs(A.planPath);
const REFERENCE_P = REFERENCE ? abs(REFERENCE) : '';
// The `-refine` suffix is the MECHANISM that keeps this loop's state out of develop-cycle's. The house
// convention reuses ONE runId across a plan's runs, and the sibling default is `runs/<runId>` - so both
// engines would compute the IDENTICAL directory, putting plan-critique files (which quote plan content
// verbatim) one `ls` away from develop's BLIND quality reviewer, whose blindness is a property of
// placement and nothing else. args.stateDir still overrides: an operator who merges them is choosing
// that, rather than inheriting it from a shared runId.
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}-refine`);
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const LAUNCH_N    = Number(LAUNCH_DIR.slice(LAUNCH_DIR.lastIndexOf('-') + 1));   // names the launch beside each round in NEEDS-USER.md
// An INSTALLED plugin keeps run-state (ROOT) in its data dir and tools/ in its versioned cache, so no path
// derived from ROOT names the tool. The editor re-validates through it, and the parse-halt log line and nextStep name
// its call in the form args.toolForm picks.
if (typeof A.blockTool !== 'string' || !A.blockTool.trim()) {
  throw new Error(`Missing args.blockTool: pass the path of the plan-block.mjs that the check \`node <plan-block.mjs> <planPath> --list\` runs before the pre-launch command (refine guide §0 step 5). Got ${JSON.stringify(A.blockTool)}.`);
}
const BLOCK_TOOL  = abs(A.blockTool);
// launch.mjs sits beside plan-block.mjs in tools/, in a checkout and in an installed plugin alike.
const LAUNCH_TOOL = `${BLOCK_TOOL.slice(0, BLOCK_TOOL.lastIndexOf('/'))}/launch.mjs`;
const TOOL_FORM   = toolFormOf(A.toolForm, '`node <launch.mjs> tools`');

const critiqueFile = (r) => formatAddress(LAUNCH_DIR, `plan-critique-${r}.md`);  // one per round of this launch, the critic's full findings
const DISMISSED    = formatAddress(STATE_DIR, 'DISMISSED-PLAN.md');              // the editor's declined gaps, left-out parts and cut limits, one line each, kept across launches
const NEEDS_USER   = formatAddress(STATE_DIR, 'NEEDS-USER.md');                  // questions in full, kept across launches; ends the run needs-answers

// Placement guard, ported from the build engines. Run-state and the plan file must both live OUTSIDE
// the target repo: develop-cycle's blind quality reviewer runs against that repo's tree later, and either
// one inside it is a route to the spec. WARN rather than throw, matching the build engines' precedent - a
// mid-flight throw strands a run the operator may still want, and the loud line names the correction.
if (insideRepo(REPO, STATE_DIR)) {
  log(`⚠ run-state (${STATE_DIR}) is INSIDE the target repo - the critique files quote plan content, and develop-cycle's blind quality reviewer could reach them through the repo tree. Point args.root back at your run-state base - the checkout, or the plugin data dir the skill resolved - never the plugin install dir (see CLAUDE.md).`);
}
if (insideRepo(REPO, PLAN_PATH)) {
  log(`⚠ plan file (${PLAN_PATH}) resolves inside the target repo - that puts the SPEC where a blind reviewer can read it straight out of the repo tree, and where the diff/park machinery could sweep it. Move the plan under ${ROOT}/plans/ (any path outside ${REPO}) and pass THAT absolute path.`);
}
if (NOTES && insideRepo(REPO, NOTES.dir)) {
  throw new Error(`args.notes.dir is inside the target repo. Every agent appends its survey answers there, so the critic could read those files as part of the repo it checks the plan against, and a later develop run would see them in its unstaged diff. Got ${NOTES.dir}, inside ${REPO}. Pass a folder outside the target repo, such as <root>/runs/<runId>-notes.`);
}

// =============================================================================
// Shared prompt fragment
// =============================================================================
const ENV = `THE PLAN FILE (read it VERBATIM): ${PLAN_PATH}
THE TARGET REPO (read-only - grep it): ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})
CONVENTIONS the plan must fit: ${CONVENTIONS}
${CONVENTION_FILES.length ? `CONVENTION FILES (the target's own rules, which the CONVENTIONS line above indexes. Read each one in full):
${CONVENTION_FILES.map((p) => `  - ${p}`).join('\n')}
` : ''}${REFERENCE_P ? `REFERENCE - a completed example the plan should mirror: ${REFERENCE_P}\n` : ''}`;

// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// A relaunch reserves a new launch folder. A replay keeps its launch's folder, so its pre-launch command reserves none.
// A relaunch parses the plan first, as guide §0 step 5 does, so a plan that fails the parse costs no agent.
const LIST_CMD = `${toolCall(TOOL_FORM, 'plan-block.mjs', BLOCK_TOOL)} ${shq(PLAN_PATH)} --list`;
// Only the operator runs launch.mjs, and the plugin ships no launcher for it.
const LAUNCH = `run ${LIST_CMD} in the foreground, and once it exits 0, ${formatReserveStep(`${toolCall('path', 'launch.mjs', LAUNCH_TOOL)} reserve ${shq(STATE_DIR)} --keep ${shq(PLAN_PATH)}`)}`;
const REPLAY = formatReplayStep(LIST_CMD);
// A run launched from another project loads no guide, so each role's prompt carries the two kinds of plan text and the limit rule.
const TEXT_KINDS = `THE TWO KINDS OF PLAN TEXT. A plan block states the end goal, the requirements and the user's
decisions, and leaves the method to the developer. Every plan sentence is one of two kinds:
  - REQUIREMENT TEXT: the goal, a user decision, an acceptance criterion, the tables and notes of the
    \`### Design\` section, text the block gives the developer to write word for word, a choice that must
    agree across blocks or with the repo and that a developer working one block cannot see (a name, a data
    shape, a file location, which existing pattern to follow), and a tool, dependency, command or API that
    the user chose or that research for the plan chose.
  - METHOD TEXT: every other statement of how the developer builds the block, such as a step order, an
    internal structure, an algorithm or code.
A sentence the REQUIREMENT TEXT list does not plainly name is REQUIREMENT TEXT when, without it, a
developer who reads only this block and the repo would build something the user or another block
rejects, since it then carries a user decision or a choice that developer cannot see. Any other such
sentence is METHOD TEXT.
A block's preamble \`key: value\` lines, such as \`gate\` and \`test_selector\`, are REQUIREMENT TEXT.`;
const LIMITS = `A LIMIT THAT NAMES NO SOURCE. A limit is a number, value or threshold that a requirement, a test or a
criterion fails on. An expected output that follows from its input is no limit. A source is the user's
words, such as a number the plan marks as the user's, a hardware or platform bound, a standard, a value of
the repo that covers this behavior, such as a shared constant the new code reuses, or a measured value
that must not get worse. What a prototype did is no source, and neither is a number that the repo holds
for another thing, such as the time limit of a similar test.
The gap has one correction, in either kind of plan text:
  - A source that is found goes beside the number.
  - With no source, the text states the behavior without the number and keeps the number only as a value
    to report. A value the code needs in order to run stays as a start value that nothing fails on.`;

// =============================================================================
// Role inputs - a role unit reads no name of the entry, so each wrapper builds its role's input record at each call.
// =============================================================================
const criticPrompt = (round) => criticPromptOf({
  ENV, TEXT_KINDS, LIMITS, SEVERITY, VALID_SEVERITY, STATE_DIR, NEEDS_USER, DISMISSED, LAUNCH_N, critiqueFile,
}, round);

const editorPrompt = (round, critiquePath) => editorPromptOf({
  ENV, TEXT_KINDS, LIMITS, MAX_ROUNDS, STATE_DIR, NEEDS_USER, DISMISSED, LAUNCH_N, PLAN_PATH, LIST_CMD,
}, round, critiquePath);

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
let dismissedCount = 0;         // gaps this launch's editors declined
let limitsCut = 0;              // limits this launch's editors took out of the plan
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
    haltReason = `The critic's context held a user request that the harness relayed ahead of its task in round ${round}. ${RELAY_CAUSE}, so no round of this launch is trustworthy. Relaunch ${NOTIFICATION_TURN_RULE}.`;
    log(`  ✋ r${round}: the critic's context held a relayed user request - the run was launched inside a user turn; halting before any editor`);
    break;
  }
  openGaps  = Math.max(0, Number(crit.gap_count) || 0);
  questions = Math.max(0, Number(crit.question_count) || 0);
  belowFloor = Math.max(0, Number(crit.fyi_count) || 0);
  const wroteCritique = isAttested(crit, 'wrote_file');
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
  const cut      = Math.max(0, Number(fold.limits_cut) || 0);
  questions = Math.max(0, Number(fold.questions) || 0);
  dismissedCount += declined;
  limitsCut += cut;
  log(`  r${round}: folded ${folded}, declined ${declined}, took out ${cut} limit(s) (ledger: ${DISMISSED})`);

  // Folded gaps with no write attestation means the plan file is UNCHANGED while the engine believes the
  // round made progress - the next critic would re-find the same gaps and the loop would burn its budget
  // reporting folds that never happened.
  if (folded > 0 && !isAttested(fold, 'wrote_file')) {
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
  'converged': `Audit ${DISMISSED} before trusting the converge, since each declined gap and each part of a folded gap the editor left out is a judgment call.`
    + ` Show the user each LIMIT-CUT line of that file with the plan, since it names a limit an editor took out because no source was found. This launch's editors counted ${limitsCut}, and each of their lines ends with "LIMIT-CUT: launch ${LAUNCH_N} r<round>", so tell the user when fewer are there. The file also keeps the lines of earlier launches. The user can put a limit back, marked as the user's.`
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

return {
  status,
  halted,
  haltReason: halted ? haltReason : '',
  runId: RUN_ID,
  rounds: round,
  // The LAST round's counts. On rounds-exhausted these are the confirm round's gaps, which no editor folded.
  openGaps,
  questions,
  belowFloor,
  dismissedCount,
  limitsCut,
  // Set only on a write this launch's critic confirmed, since a critique-unwritten round leaves the previous
  // round's file as the last one written.
  lastCritique,
  planPath: PLAN_PATH,
  stateDir: STATE_DIR,
  // Both roles are solo: a dead critic throws and a dead editor halts agent-dead, so nothing auxiliary fails.
  failed: [],
  nextStep,
};
