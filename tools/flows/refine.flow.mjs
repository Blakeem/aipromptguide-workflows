// Flow-map scenarios for refine-cycle — the CONVERGING PLAN-REVIEW loop, over ONE plan file.
// Contract + every derivation rule: the header of ../gen-flows.mjs. Regenerate with
// `node tools/gen-flows.mjs refine`; `--check` fails the gate while FLOW.md is stale.
//
// READ THIS BESIDE tools/flows/investigate.flow.mjs — the same non-blind bounded-round shape, and the same
// rule that every terminal is its OWN fact. Nothing here builds, stages, parks or commits, so there is no
// park scenario and no PARK_* script to fill in: refine's whole exit surface is the nine HALT_STATUS
// values plus the dead-critic throw.
//
// TWO scenarios reach `converged` and both are load-bearing. The round-1 clean round is the only path that
// never spawns the editor at all; the multi-round one is the only path that draws the
// plan-editor -> plan-critic back edge, and the loop is invisible in the map without it.
//
// The two DEAD-AGENT policies are deliberately different, and neither is visible to any other assertion —
// no new role, and the throw adds no HALT_STATUS value — so each needs its own scenario. A dead CRITIC
// throws, because zero gaps from an agent that died is byte-identical to convergence. A dead EDITOR halts
// `agent-dead`, because the round's critique file is already on disk and a resumeFromRunId relaunch
// replays the cached critic and redoes the fold.

const TARGET = { repo: 'E:/repo', lang: 'JavaScript', framework: 'none' };

// planPath resolves against `root`, i.e. OUTSIDE the target repo — which is what keeps the plan and the
// critique files away from develop-cycle's blind reviewer. A path inside the repo only warns, so it would
// draw the identical map and prove nothing.
const base = { runId: 'flow', root: 'E:/flow', target: TARGET, planPath: 'plans/bus.md', blockTool: 'E:/flow/tools/plan-block.mjs', conventionFiles: ['CLAUDE.md'], launchDir: 'E:/flow/runs/flow-refine/launch-1' };

// Critic returns. Counts, one attestation and the relay flag are the ENTIRE control plane: every gap, grade
// and citation crosses to the editor through the critique file, which the harness never sees.
// A clean round writes "No gaps.", so every healthy critic return confirms a file.
const CLEAN     = { wrote_file: true, gap_count: 0, question_count: 0, fyi_count: 0, relayed_request: false };
const GAPS      = { wrote_file: true, gap_count: 2, question_count: 0, fyi_count: 0, relayed_request: false };
const QUESTIONS = { wrote_file: true, gap_count: 0, question_count: 1, fyi_count: 0, relayed_request: false };
// A round with no file confirmed has no record, whatever its counts.
const UNWRITTEN = { wrote_file: false, gap_count: 2, question_count: 0, fyi_count: 0, relayed_request: false };

const FOLD_OK = { wrote_file: true, folded: 2, declined: 1, plan_parses: true, save_line: 'saved: file', needs_user: false, questions: 0 };
// A store plan's launch reads revision 5, so its fold is saved only by a newer revision.
const REV_BASE = { ...base, rev: 5 };
const REV_FOLD_OK = { ...FOLD_OK, save_line: 'saved: rev 6' };

const firstRound = (a, b) => (label) => (/r1$/.test(label) ? a : b);

export default {
  engine: 'workflows/refine/refine-cycle.mjs',
  out: 'workflows/refine/FLOW.md',
  title: 'refine-cycle',
  scenarios: [
    // ---- arg validation, in the order the engine checks it ---------------------------------------
    // `args` reaches an engine verbatim from the Workflow tool, so a hand-built payload with a missing `}`
    // arrives as an unparseable STRING rather than an object.
    { name: 'malformed args JSON', when: 'args is a string that is not valid JSON', args: '{broken' },
    { name: 'no runId', when: 'args.runId is missing', args: { root: 'E:/flow', target: TARGET, planPath: 'plans/bus.md' } },
    { name: 'no root', when: 'args.root is missing', args: { runId: 'flow', target: TARGET, planPath: 'plans/bus.md' } },
    // The plan file is the whole subject of the loop. Without it an opus critic would be spawned against
    // nothing and would return a plausible clean round for a plan it never saw.
    { name: 'no plan file', when: 'args.planPath is missing', args: { runId: 'flow', root: 'E:/flow', target: TARGET } },
    { name: 'no target repo', when: 'args.target.repo is missing', args: { runId: 'flow', root: 'E:/flow', planPath: 'plans/bus.md' } },
    // One throw site serves every numeric bound. Without it `round < NaN` is false on the first test, the
    // loop never runs, and the engine reports `rounds-exhausted` after zero rounds.
    { name: 'non-numeric bound', when: 'maxRounds is not a number', args: { ...base, maxRounds: 'three' } },
    // An old payload's round count is no longer read, so it throws rather than run a launch nobody chose.
    { name: 'priorRounds passed', when: 'args.priorRounds is set', args: { ...base, priorRounds: 0 } },
    // The floor decides which gaps COUNT and which are demoted to the critique file's FYI section, so a
    // coerced value silently changes what "clean" means.
    { name: 'severity floor is not a known grade', when: 'critiqueSeverity is outside blocking | major | minor', args: { ...base, critiqueSeverity: 'nit' } },
    // A role map that coerced would send an agent to an unintended model or effort without a word in any log line.
    { name: 'models is not an object', when: 'models is an array in place of an object', args: { ...base, models: ['opus'] } },
    { name: 'models names an unknown role', when: 'models carries a key outside critic | editor', args: { ...base, models: { planner: 'opus' } } },
    { name: 'models names an unknown model', when: 'models maps a role to a model outside opus | sonnet | haiku | fable', args: { ...base, models: { critic: 'gpt' } } },
    { name: 'efforts names an unknown level', when: 'efforts maps a role to a level outside low | medium | high | xhigh | max', args: { ...base, efforts: { critic: 'ultra' } } },
    { name: 'agentTypes names an unknown role', when: 'agentTypes is not an object, carries a key outside critic | editor, or maps one to a blank name', args: { ...base, agentTypes: { planner: 'my-planner' } } },
    { name: 'notes missing a path', when: 'notes lacks dir or survey, or names a relative path', args: { ...base, notes: { dir: 'E:/flow/notes' } } },
    // A coerced path list would hand both roles a file that is not there, or none of the target's rules.
    { name: 'conventionFiles is not a path list', when: 'args.conventionFiles is not an array of non-empty paths', args: { ...base, conventionFiles: 'CLAUDE.md' } },
    // Each launch writes its critique files in its own launch folder, so a launch without one, or with a
    // folder outside the stateDir, would write where another launch did.
    { name: 'no launch folder', when: 'args.launchDir is missing or blank', args: { ...base, launchDir: undefined } },
    { name: 'launch folder outside the stateDir', when: 'args.launchDir is not a launch-<n> folder directly inside the stateDir', args: { ...base, launchDir: 'E:/flow/runs/flow/launch-1' } },
    // The critic reads the plan through the plan-block tool, the editor saves through the tool beside it, and an
    // installed plugin keeps both apart from root.
    { name: 'no block tool', when: 'blockTool is missing or blank', args: { ...base, blockTool: '' } },
    // A coerced form would hand the editor a tool call its shell cannot run or its allow rules do not cover.
    { name: 'unknown tool form', when: 'toolForm is outside path | command', args: { ...base, toolForm: 'bare' } },
    // A coerced rev would have the critic read a revision the launch never reserved.
    { name: 'rev is not a revision', when: 'args.rev is not an integer of 1 or more', args: { ...base, rev: 0 } },
    { name: 'notes folder inside the repo', when: 'notes.dir lies inside target.repo', args: { ...base, notes: { dir: 'E:/repo/notes', survey: 'E:/aipg/tools/EXIT-SURVEY.md' } } },

    // ---- the terminal states, one scenario per distinct fact -------------------------------------
    {
      // The success state, and the only path that spawns no editor: a critic that ran, read the ledger,
      // and found nothing at or above the floor.
      name: 'a clean first round',
      when: 'the first critic finds nothing',
      args: base,
      respond: { 'plan-critic': CLEAN },
    },
    {
      // The loop as it is meant to run, and the ONLY scenario that draws the back edge.
      name: 'gaps folded, then a clean round',
      when: 'a fold, then a clean round',
      args: base,
      respond: { 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': FOLD_OK },
    },
    {
      // A store plan's fold reaches the next critic as the revision the save wrote.
      name: 'a store plan\'s fold saved, then a clean round',
      when: 'a rev launch saves a fold, then a clean round',
      args: REV_BASE,
      respond: { 'plan-critic': firstRound(GAPS, CLEAN), 'plan-editor': REV_FOLD_OK },
    },
    {
      // No question is the minimal-fold editor's to fold, so the run ends for the operator to settle it
      // with the user.
      name: 'questions for the operator',
      when: 'the critic raises a question',
      args: base,
      respond: { 'plan-critic': QUESTIONS },
    },
    {
      // The editor's own question is a second route into the same terminal, which no coverage check sees.
      name: 'the editor leaves a gap to the user',
      when: 'the editor finds a requirement gap is the user\'s choice',
      args: base,
      respond: { 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, questions: 1 } },
    },
    {
      // Its own terminal: the ruling is recorded in DISMISSED-PLAN.md, not by restructuring the plan.
      name: 'the editor escalates a contested dismissal',
      when: 'the editor escalates a contested dismissal',
      args: base,
      respond: { 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, needs_user: true } },
    },
    {
      // No maxRounds override, so the back edge's measured repeat shows the engine's real default budget.
      // Its `when` is kept short for the same arrow: an UNMARKED back edge carries its conditions nowhere
      // else, so a condition the label budget drops is a condition the map loses entirely.
      name: 'the round budget runs out',
      when: 'the confirm round finds gaps',
      args: base,
      respond: { 'plan-critic': GAPS, 'plan-editor': FOLD_OK },
    },
    {
      name: 'the critique file was never written',
      when: 'the critic reports findings it did not write',
      args: base,
      respond: { 'plan-critic': UNWRITTEN },
    },
    {
      // A second route into the same terminal: a clean round's "No gaps." is the record that a critic looked.
      name: 'a clean round was never written',
      when: 'the critic reports a clean round it did not write',
      args: base,
      respond: { 'plan-critic': { ...CLEAN, wrote_file: false } },
    },
    {
      name: 'the fold is unattested',
      when: 'the editor reports folds it did not write',
      args: base,
      respond: { 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, wrote_file: false } },
    },
    {
      // A store plan's fold exists for the next critic only once a save wrote it as a newer revision.
      name: 'a store plan\'s fold is not saved',
      when: 'a rev launch\'s save wrote no revision above the read one',
      args: REV_BASE,
      respond: { 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, save_line: 'unchanged: rev 5' } },
    },
    {
      name: 'a plan file\'s fold is not saved',
      when: 'a launch with no rev returns no "saved: file" line',
      args: base,
      respond: { 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, save_line: '' } },
    },
    {
      // The plan-bus grammar is strict and every later consumer reads this file, so a broken parse is
      // repaired by hand rather than by another round.
      name: 'the folded plan no longer parses',
      when: 'the plan file stops parsing after the fold',
      args: base,
      respond: { 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, plan_parses: false } },
    },
    {
      // A refusal other than a parse failure is the operator's, so the editor changes nothing more.
      name: 'the save is refused',
      when: 'the save exits with a refusal and prints no save line',
      args: REV_BASE,
      respond: { 'plan-critic': GAPS, 'plan-editor': { ...FOLD_OK, plan_parses: false, save_line: '' } },
    },

    // ---- the two death policies ------------------------------------------------------------------
    {
      name: 'the editor dies',
      when: 'the plan editor dies',
      args: base,
      respond: { 'plan-critic': GAPS, 'plan-editor': null },
    },
    {
      name: 'the critic dies',
      when: 'the plan critic dies',
      args: base,
      respond: { 'plan-critic': null },
    },
    // A run launched inside a user turn relays that message to every agent, and the first agent says so.
    {
      name: 'a user request is relayed',
      when: 'the plan critic reports a user request relayed into its context',
      args: base,
      respond: { 'plan-critic': { ...GAPS, relayed_request: true } },
    },
  ],
};
