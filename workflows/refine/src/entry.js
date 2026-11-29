export const meta = {
  name: 'refine-cycle',
  description: 'Converging plan review, file-bus design: a read-only CRITIC judges every todo block of ONE plan file against the REAL repo under a fixed DEFECT BAR (it judges only whether the plan\'s text is correct, and what the plan does not say is never a gap - improvements, alternatives and style are excluded unconditionally), grades each gap against a severity FLOOR, names whether each gap is in requirement text or method text, and writes its findings verbatim to plan-critique-<round>.md; a minimal-fold EDITOR then checks each gap against the plan and the repo first, folds each gap that passes into the plan file with the smallest edit that closes it (a gap in method text closes by removing text, never by a corrected method, and a gap in requirement text is corrected in place) and changes NOTHING a gap does not name, declining to DISMISSED-PLAN.md and re-validating the file through the plan-block tool. The loop ends on ONE clean round. maxRounds counts one launch\'s critic rounds, and its last is a confirm round that no editor follows, so a launch that spends its budget ends on a critic. Each launch counts its rounds from 1 and writes its critique files in its own launch folder, the required launchDir arg that tools/launch.mjs reserves in the stateDir, so no launch overwrites an earlier critique file. The harness routes only counts, paths and an explicit halt kind.',
  whenToUse: 'Converge a plan file BEFORE develop-cycle builds from it: the plan is authored, and you want its gaps closed until a critic finds none. It is built to converge: a refine loop without its defect bar, floor, dismissal ledger and minimal-fold editor, run five times on one plan, keeps adding code and detail and never stops. Questions (a dependency-ordering error whose fix splits, merges, adds or reorders blocks, a gap in a closed block, which is a block with any status but todo, a defect in a file key at or above the floor, or a gap in requirement text at or above the floor whose corrections differ in user-visible behavior, stored data or a public contract) END the run needs-answers for the operator to settle with the user, because none of them is the editor\'s to fold. Nothing here builds, stages or commits.',
  phases: [
    { title: 'Critique', detail: 'A read-only critic reads the plan file verbatim, greps the target repo, and judges every todo block against the defect bar and the severity floor. Writes plan-critique-<round>.md every round (gaps with file:line evidence and the kind of text each is in, questions, and an FYI section only in a round with no gaps and no questions, or "No gaps." in a round with nothing) and returns counts plus a wrote_file attestation and a relayed_request flag, nothing else.' },
    { title: 'Fold', detail: 'Runs only when the round returned at-or-above-floor gaps and no questions, and never in the launch\'s confirm round, its last. The editor checks each gap against the plan and the repo first, folds each gap that passes into the plan file with the smallest edit that closes it, removing wrong method text rather than correcting it, changes nothing a gap does not name, declines to DISMISSED-PLAN.md, sends a requirement gap that is the user\'s choice to NEEDS-USER.md, and re-runs the plan-block tool to prove the file still parses.' },
  ],
};

// =============================================================================
// Config - everything plan-specific arrives via args so the engine stays general.
// Refine is a CONVERGENCE workflow over a PLAN FILE: it produces an edited plan, not code - nothing is
// built, staged or committed, and there are no gates args. It is a member of the non-blind review-loop
// family with investigate-cycle: the critic MUST see the plan and the repo to judge them, so #3's
// blindness does not apply here.
// What makes THIS loop converge is four things together: the
// DEFECT BAR (the critic judges only whether the plan's text is correct, and what the plan does not say
// is never a gap), the severity FLOOR (below-floor findings are recorded, not folded), the DISMISSAL
// ledger (a declined gap stays declined), and the minimal-fold EDITOR (it may change only what a gap
// names). Remove any one and the plan grows every round instead of settling.
// =============================================================================
// @include ../../shared/args-parse.js
// @include ./required-args.js

// @include ./run-args.js

// Retired args throw, never ignored: an old payload would otherwise run a launch its operator never chose.
const RETIRED_ARGS = {
  priorRounds: 'each launch counts its rounds from 1 and writes its critique files in its own launch folder, so pass args.launchDir, the folder that `node <launch.mjs> reserve <stateDir> --keep <planPath>` prints',
};
// @include ../../shared/retired-args.js

// @include ./severity-floor.js

// Per-role model tiers + OPTIONAL custom subagent types. Both roles are opus: the critic judges a spec
// against a whole repo, and the editor rewrites the file every later agent builds from.
const ROLE_KEYS = ['critic', 'editor'];
// @include ../../shared/role-map.js
const M  = { critic: 'opus', editor: 'opus', ...roleMap('models', A.models, VALID_MODELS) };
const EF = { critic: DEFAULT_EFFORT, editor: DEFAULT_EFFORT, ...roleMap('efforts', A.efforts, VALID_EFFORTS) };
// @include ../../shared/agent-type-map.js
const AT = agentTypeMap(A.agentTypes, ROLE_KEYS);
// @include ../../shared/role-opts.js
log(`refine: roles ${ROLE_KEYS.map((r) => `${r}=${M[r]}/${EF[r]}`).join(', ')}`);

// @include ../../shared/paths.js
// @include ../../shared/exit-survey.js

const REPO        = abs(TARGET.repo);
// @include ../../shared/convention-files.js
const PLAN_PATH   = abs(A.planPath);
const REFERENCE_P = REFERENCE ? abs(REFERENCE) : '';
// The `-refine` suffix is the MECHANISM that keeps this loop's state out of develop-cycle's. The house
// convention reuses ONE runId across a plan's runs, and the sibling default is `runs/<runId>` - so both
// engines would compute the IDENTICAL directory, putting plan-critique files (which quote plan content
// verbatim) one `ls` away from develop's BLIND quality reviewer, whose blindness is a property of
// placement and nothing else (#3). args.stateDir still overrides: an operator who merges them is choosing
// that, rather than inheriting it from a shared runId.
const STATE_DIR   = abs(A.stateDir ?? `runs/${RUN_ID}-refine`);
// @include ../../shared/launch-dir.js
const LAUNCH_DIR  = launchDirOf(A.launchDir, STATE_DIR);
const LAUNCH_N    = Number(LAUNCH_DIR.slice(LAUNCH_DIR.lastIndexOf('-') + 1));   // names the launch beside each round in NEEDS-USER.md
// @include ./state-paths.js

// @include ../../shared/inside-repo.js

// @include ./placement-guards.js

// @include ./schemas.js

// @include ./prompt-fragments.js

// @include ./prompts/critic.js

// @include ./prompts/editor.js

// @include ./loop.js

// @include ./result.js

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
  // Set only on a write this launch's critic confirmed, since a critique-unwritten round leaves the previous
  // round's file as the last one written.
  lastCritique,
  planPath: PLAN_PATH,
  stateDir: STATE_DIR,
  // Both roles are solo: a dead critic throws and a dead editor halts agent-dead, so nothing auxiliary fails.
  failed: [],
  nextStep,
};
