// Flow-map scenarios for develop-cycle — the PLAN-FILE BUS shape, one block at a time.
// Contract + every derivation rule: the header of ../gen-flows.mjs. Regenerate with
// `node tools/gen-flows.mjs develop`; `--check` fails the gate while FLOW.md is stale.
//
// The park exit has TWO shapes: a BOUNDARY edge back into develop (the run carries on) and a TERMINAL
// (block N+1 depends on N). The `ordered` file key picks between them at run time, so each needs its own
// scenario: 'a parked block, and the run carries on' (ordered omitted) and 'an ordered run stops at a
// parked block' (ordered true). Nothing else in the map tells them apart.
//
// The tail is a `final-sweep` that re-greps the whole surface from the goal, and it runs only when
// the plan file asked for it AND every non-skip block is done. Three of the four end-of-run shapes are
// invisible to `out.status` — the dead sweep and the switched-off sweep both still say
// `done (all blocks staged)`, and a partial slice says
// `partial slice complete (every selected block staged)` whether a sweep was wanted or not — so only
// these scenarios can draw them.
//
// The develop SELF-LOOP ('the gate never goes green') is the only develop -> develop edge.
//
// Four halts collapse into ONE `park-unsafe` status, so HALT_STATUS coverage cannot tell them apart: a
// self-contradictory park report, a tree park could not clear, red gates after clearing, and a park agent
// that died. Each needs its own scenario or three of the four go untested behind a green count.
//
// An UNSCRIPTED `park:` label returns `{}` from the harness, and `pk?.cleared !== true` then rewrites the
// halt to `park-unsafe` — so a scenario that reaches park without a PARK_* script silently tests a
// different branch than its name claims.

const TARGET = { repo: 'E:/repo', lang: 'JavaScript', framework: 'none' };
const GATES = { build: 'npm run build', test: 'npm test' };

// `plan-edit.mjs args` prints a planPath on every row, and the engine has no default for a row without one.
const BUS = 'plans/bus.md';

// Two blocks, because the block loop and its boundary edge are invisible with one — and ONE OF EACH MODE,
// because the developer and acceptance frames switch on it (feature = wired in and reachable; section =
// every call site converted) and a single-mode table would never build the section frame.
const BLOCKS = [
  { id: 'block-a', planPath: BUS, mode: 'feature', gate: 'green' },
  { id: 'block-b', planPath: BUS, mode: 'section', gate: 'green' },
];
// The THIRD frame, kept out of BLOCKS so every scenario above stays a two-block run: a fix block's worker
// returns per-issue results instead of `produced`, and its two fix terminals are reachable from no
// other mode. Gate green is the only gate a fix block takes.
const FIX_BLOCK = { id: 'block-c', planPath: BUS, mode: 'fix', gate: 'green' };
// The folder `project-settings.mjs backlog` prints, as every launch passes it.
const BACKLOG = 'E:/flow/backlog/repo-0a1b2c3d';
const base = {
  runId: 'flow', root: 'E:/flow', target: TARGET, gates: GATES, backlogDir: BACKLOG, blockTool: 'E:/flow/tools/plan-block.mjs',
  launchDir: 'E:/flow/runs/flow/launch-1',
  goal: 'move every caller onto the new client', sweep: 'goal-coverage', plans: BLOCKS,
};

// Agent returns carrying every attestation the engine reads. `review_needed` gates a later round's blind
// review, and `unstaged_confirmed` is a HALT here rather than a warning — hence its own scenario below.
// `earlier_files: false` with both counts 0 makes the traced prompts show the absent-file wording.
// The runtime rejects a return that lacks a key its schema requires, and no schema forbids an extra key, so a
// key that only one mode, round or policy requires can sit on a constant that other scenarios spread too.
const INDEX_TREE = 'c0ffee0000000000000000000000000000000001';
const DEV_OK   = { plan_obtained: true, relayed_request: false, pulled_results: [], baseline_dirty_files: 0, build_passed: true, test_outcome: 'passed', tests_run_count: 5, full_suite_outcome: 'passed', unstaged_confirmed: true, needs_user: false, plan_amendments: 0, dismissed_count: 0, backlog_entries: 0, backlog_blocks: [], review_needed: true, risk_snapshot: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', baseline_index_tree: INDEX_TREE, earlier_files: false };
const CLEAN    = { wrote_file: true, clean: true, issue_count: 0, defect_count: 0, contested_dismissals: 0 };
const FLAGGED  = { wrote_file: true, clean: false, issue_count: 2, defect_count: 2, contested_dismissals: 0 };
const NITS_ONLY = { ...FLAGGED, defect_count: 0 };
const ACC_PASS = { plan_obtained: true, wrote_file: true, pass: true, staged: true, index_matched: true, index_tree: INDEX_TREE, earlier_reviews_read: 0, risk_misclassified: false, reachable: true, regression: false, evidence_recorded: true, gap_count: 0, backlog_entries: 0, backlog_blocks: [], pulled_checks: [] };
const ACC_FAIL = { plan_obtained: true, wrote_file: true, pass: false, staged: false, index_matched: true, index_tree: INDEX_TREE, earlier_reviews_read: 0, risk_misclassified: false, reachable: false, regression: false, evidence_recorded: true, gap_count: 2, backlog_entries: 0, backlog_blocks: [], pulled_checks: [] };
const PARK_OK  = { saved: true, cleared: true, gates_green: true, commit_sha: 'd1e2f3a4b5c60718293a4b5c6d7e8f9012345678', entry_written: true };
const SWEEP_OK = { wrote_file: true, complete: true, gap_count: 0, suite_result: 'green' };
// A round whose snapshot equals the round before's changed no file, and acceptance audits no such round.
const CHANGED_SNAPSHOT = 'b2c3d4e5f60718293a4b5c6d7e8f9012345678a1';
// A closing pass that made only low-risk fixes and recorded nothing.
const CLOSING_OK = { ...DEV_OK, review_needed: false, risk_snapshot: CHANGED_SNAPSHOT, recorded_entries: [] };

// The fix frame's returns. Whether a round changed anything is DERIVED from results here, so the status
// values below decide, with the snapshot, whether the no-changes terminal fires.
const devFix = (results, extra) => ({ ...DEV_OK, restore_failed: '', restored_branches: 0, results, ...extra });
const FIX_DONE   = devFix([{ issue_id: 'i-1', status: 'FIXED' }]);
const FIX_STALE  = devFix([{ issue_id: 'i-1', status: 'STALE' }]);
// A round that changed no file returns the index's own tree as its snapshot.
const FIX_SKIP   = devFix([{ issue_id: 'i-1', status: 'SKIPPED' }], { risk_snapshot: INDEX_TREE });
// develop ignores a pulled id outside the backlog id shape or in a plan file the run builds, so this file is neither.
const PULLED_FILE_ID = 'old-run-blk-0a1b2c3d';
const ACC_FIX    = { plan_obtained: true, wrote_file: true, pass: true, staged: true, index_matched: true, index_tree: INDEX_TREE, earlier_reviews_read: 0, risk_misclassified: false, regression: false, fix_checks: [{ issue_id: 'i-1', actually_fixed: true }], backlog_entries: 0, backlog_blocks: [], branches_kept: [], gap_count: 0, suite_result: 'green', pulled_checks: [] };

// The clean full run every "what changes" scenario is a one-key edit of. Its closing pass returns a usable
// list, so a scenario that parks keeps the unusable-list line out of its park entry.
const GREEN_RUN = { develop: DEV_OK, 'develop-closing': CLOSING_OK, quality: CLEAN, acceptance: ACC_PASS, 'final-sweep': SWEEP_OK };

const firstRound = (a, b) => (label) => (/r1$/.test(label) ? a : b);
// Rounds 1 and 2 are the full rounds of a block, and round 3 is its first late round.
const lateRound = (full, late) => (label) => (/r[12]$/.test(label) ? full : late(label));
const blockOf = (label) => label.split(' ')[1];

// Commit mode: the round-1 developer also counts staged files, and acceptance reports the commit it made. A
// row with no title takes its id as the title, so a landed commit's subject is the block id.
const COMMIT_BASE = { ...base, commit: true };
const DEV_COMMIT = { ...DEV_OK, baseline_staged_files: 0 };
const SHAS = { 'block-a': 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', 'block-b': 'b1c2d3e4f5061728394a5b6c7d8e9f0123456789', 'block-c': 'c1d2e3f405162738495a6b7c8d9e0f1234567890' };
const committedAs = (acc) => (label) => {
  const id = label.split(' ')[1];
  return { ...acc, committed: true, commit_sha: SHAS[id], commit_subject: id, tree_matches: true, tree_clean: true };
};
const COMMIT_RUN = { ...GREEN_RUN, develop: DEV_COMMIT, acceptance: committedAs(ACC_PASS) };

// The floor has to stop BETWEEN blocks, not before the first one: "block-a landed, block-b waits for a
// resume" is the branch, and a constant `remaining` only ever draws "nothing ran". The one per-run state a
// budget can see is the live `calls` array a respond function is handed, and a reference to it goes STALE
// the moment the run ends: read at the next run's FIRST check, it would stop that run before block-a and
// draw a different graph on the second pass. So the stop CONSUMES it, and every run starts clean. The
// engine reads the floor twice at the stop (the check, then the halt reason), so the low value is held for
// that one extra read. tests/flows.test.mjs generates this spec twice and compares bytes, which is what
// holds both invariants.
let live = null;
let stopReadsLeft = 0;
const budgetFloor = {
  total: 400_000,
  spent: () => 0,
  remaining: () => {
    if (stopReadsLeft > 0) { stopReadsLeft -= 1; return 40_000; }
    if (!live?.length) return 400_000;   // nothing has run yet in THIS run: block-a always starts
    live = null;
    stopReadsLeft = 1;
    return 40_000;
  },
};
const watch = (resp) => (label, prompt, calls) => { live = calls; return resp; };

export default {
  engine: 'workflows/develop/develop-cycle.mjs',
  out: 'workflows/develop/FLOW.md',
  title: 'develop-cycle',
  allowUncovered: {
    throws: [{
      prefix: 'Missing args.launchDir: pass the launchDir',
      reason: "launchDirOf's missing-arg branch, in workflows/shared/launch-dir.mjs, which every launch-folder engine imports; develop's own check before it throws first, naming plan-edit.mjs's --reserve flag",
    }],
  },
  scenarios: [
    // ---- arg validation, in the order the engine checks it ---------------------------------------
    // The guard on the parse itself. `args` reaches an engine verbatim from the Workflow tool, so a
    // hand-built payload with a missing `}` arrives as an unparseable STRING rather than an object.
    { name: 'malformed args JSON', when: 'args is a string that is not valid JSON', args: '{broken' },
    // Checked FIRST, before the general guard: `plan-edit.mjs args` prints an OBJECT to spread, so nesting
    // it under plans is the live typo. There is no back-compat path to fall through to here.
    { name: 'malformed plans', when: 'the plan-edit.mjs args object is nested under plans', args: { ...base, plans: { plans: BLOCKS } } },
    { name: 'no runId', when: 'a plans array arrives with no runId', args: { plans: BLOCKS } },
    { name: 'no root', when: 'args.root is missing', args: { runId: 'flow', plans: BLOCKS } },
    { name: 'no target repo', when: 'args.target.repo is missing', args: { runId: 'flow', root: 'E:/flow', plans: BLOCKS } },
    // Every arg value check shares one throw site, so one scenario covers it. A relative repo would resolve under root.
    { name: 'a relative target repo', when: 'args.root, target, gates, conventions or reference is not of the form the engine reads, such as a relative target.repo', args: { ...base, target: { repo: 'my-app' } } },
    // One throw site serves every numeric bound. Without it a non-numeric maxRounds coerces to NaN, the
    // per-block round loop never runs, and every block parks having never spawned a developer.
    { name: 'non-numeric bound', when: 'maxRounds is not an integer', args: { ...base, maxRounds: 'three' } },
    // A coerced path list would hand every agent a file that is not there, or none of the target's rules.
    { name: 'conventionFiles is not a path list', when: 'args.conventionFiles is not an array of non-empty paths', args: { ...base, conventionFiles: 'CLAUDE.md' } },
    // A coerced policy would silently widen or narrow every developer's diff.
    { name: 'unknown change policy', when: 'changePolicy is outside focused | proactive', args: { ...base, changePolicy: 'lenient' } },
    // The string "true" is truthy, so a coerced commit arg could commit what the operator meant to stage.
    { name: 'commit is not a boolean', when: 'commit is the string "true"', args: { ...base, commit: 'true' } },
    // The developer's risk judgment decides when a blind review runs, so an ignored reviewSeverity would claim a bar the run never used.
    { name: 'reviewSeverity is retired', when: 'args carry reviewSeverity, any value', args: { ...base, reviewSeverity: 'medium' } },
    // Retired args throw rather than being ignored: each served only a hand-built payload.
    { name: 'startAt is retired', when: 'args carry a top-level startAt', args: { ...base, startAt: 'block-b' } },
    { name: 'top-level planPath is retired', when: 'args carry a top-level planPath', args: { ...base, planPath: BUS } },
    { name: 'planContext is retired', when: 'a plans row carries planContext', args: { ...base, plans: [{ ...BLOCKS[0], planContext: 'full' }] } },
    // A park's backlog entry carries its block's work, so an ignored continueParked would redo the block from scratch.
    { name: 'continueParked is retired', when: 'args carry continueParked, any value', args: { ...base, continueParked: ['block-a'] } },
    // A role map that coerced would send an agent to an unintended model or effort without a word in any log line.
    { name: 'models is not an object', when: 'models is an array in place of an object', args: { ...base, models: ['opus'] } },
    { name: 'models names an unknown role', when: 'models carries a key outside the five role keys', args: { ...base, models: { planner: 'opus' } } },
    { name: 'models names an unknown model', when: 'models maps a role to a model outside opus | sonnet | haiku | fable', args: { ...base, models: { develop: 'gpt' } } },
    { name: 'efforts names an unknown level', when: 'efforts maps a role to a level outside low | medium | high | xhigh | max', args: { ...base, efforts: { develop: 'ultra' } } },
    { name: 'agentTypes names an unknown role', when: 'agentTypes is not an object, carries park or another key outside develop | quality | acceptance | sweep, or maps one to a blank name', args: { ...base, agentTypes: { park: 'my-parker' } } },
    { name: 'notes missing a path', when: 'notes lacks dir or survey, or names a relative path', args: { ...base, notes: { dir: 'E:/flow/notes' } } },
    // Every agent reads its block through the plan-block tool, and an installed plugin keeps it apart from root.
    { name: 'no block tool', when: 'blockTool is missing or blank', args: { ...base, blockTool: '' } },
    // A coerced form would hand every agent a tool call its shell cannot run or its allow rules do not cover.
    { name: 'unknown tool form', when: 'toolForm is outside path | command', args: { ...base, toolForm: 'bare' } },
    // The developer and acceptance append to the backlog folder, so a run without one
    // has nowhere to record what a block leaves, and a folder inside the repo would join the diff the reviewers judge.
    { name: 'no backlog folder', when: 'backlogDir is missing or relative', args: { ...base, backlogDir: 'backlog' } },
    { name: 'backlog folder inside the repo', when: 'backlogDir lies inside target.repo', args: { ...base, backlogDir: 'E:/repo/backlog' } },
    // Each launch writes its round files in its own launch folder, so a launch without one, or with a folder
    // outside the stateDir, would write where another launch did.
    { name: 'no launch folder', when: 'args.launchDir is missing or blank', args: { ...base, launchDir: undefined } },
    { name: 'launch folder outside the stateDir', when: 'args.launchDir is not a launch-<n> folder directly inside the stateDir', args: { ...base, launchDir: 'E:/flow/runs/other/launch-1' } },
    { name: 'notes folder inside the repo', when: 'notes.dir lies inside target.repo', args: { ...base, notes: { dir: 'E:/repo/notes', survey: 'E:/aipg/tools/EXIT-SURVEY.md' } } },
    { name: 'notes folder inside the run-state', when: 'notes.dir lies inside runs/<runId>/', args: { ...base, notes: { dir: 'E:/flow/runs/flow/gate', survey: 'E:/aipg/tools/EXIT-SURVEY.md' } } },

    // The four FILE KEYS `plan-edit.mjs args` prints. Each is control input, and each throw exists
    // because the coerced reading is silently wrong: the string "false" is truthy, so a coerced `ordered`
    // flips park semantics without a word in any log line.
    { name: 'ordered is not a boolean', when: 'ordered is the string "false"', args: { ...base, ordered: 'false' } },
    { name: 'suite is not a known value', when: 'suite is outside green | scoped', args: { ...base, suite: 'all' } },
    { name: 'sweep is not a known value', when: 'sweep is outside goal-coverage | none', args: { ...base, sweep: 'always' } },
    { name: 'goal is not a string', when: 'goal is a number', args: { ...base, goal: 7 } },
    // The sweep re-derives its surface from the goal, so a goalless one would run with nothing to cover.
    { name: 'goal-coverage sweep with no goal', when: 'sweep is goal-coverage and goal is empty', args: { ...base, goal: '' } },

    // The per-entry validators, in engine order. Sibling engines FILTERED an id-less entry out silently,
    // so a mistyped key built a shorter roadmap than the operator asked for and reported success on it.
    { name: 'a plans entry has no id', when: 'a plans entry carries no id', args: { ...base, plans: [{ mode: 'feature' }] } },
    { name: 'block id is not a slug', when: 'a plans entry id is not a kebab slug', args: { ...base, plans: [{ id: 'Block A!', mode: 'feature' }] } },
    // A mode picks the developer and acceptance FRAMES, so an unrecognized one has no frame to build with.
    { name: 'block mode is not a valid mode', when: 'a block asks for an unknown mode', args: { ...base, plans: [{ id: 'block-a', mode: 'bogus' }] } },
    // A gate is legal only for its OWN mode: red-baseline is a section gate, and a feature block that got
    // it would be judged by a rule its frame never applies.
    { name: 'block gate is illegal for its mode', when: 'a feature block asks for gate red-baseline', args: { ...base, plans: [{ id: 'block-a', mode: 'feature', gate: 'red-baseline' }] } },
    { name: 'block model is not a known model', when: 'a block names a model outside opus | sonnet | haiku | fable', args: { ...base, plans: [{ id: 'block-a', mode: 'feature', model: 'gpt' }] } },
    { name: 'block effort is not a known level', when: 'a block names an effort outside low | medium | high | xhigh | max', args: { ...base, plans: [{ id: 'block-a', mode: 'feature', effort: 'ultra' }] } },
    { name: 'block status is not a known status', when: 'a block names an unknown status', args: { ...base, plans: [{ id: 'block-a', mode: 'feature', status: 'wip' }] } },
    { name: 'block continues is not a boolean', when: 'a fix row carries continues that is not true or false', args: { ...base, plans: [{ id: 'block-a', mode: 'fix', continues: 'no' }] } },
    { name: 'block issues is not a list of ids', when: 'a fix row carries issues that is not an array of strings', args: { ...base, plans: [{ id: 'block-a', mode: 'fix', issues: 'i-1' }] } },
    // In commit mode a title is its commit's entire message, and git joins a multi-line subject into one line.
    { name: 'block title is not one line', when: 'commit is true and a block title spans two lines', args: { ...base, commit: true, plans: [{ ...BLOCKS[0], title: 'one\ntwo' }] } },
    { name: 'a pass is malformed', when: 'a pass entry is not mode fix with two or more members', args: { ...base, plans: [{ id: 'pass-a', mode: 'feature', blocks: [] }] } },
    // Every block's body lives in a plan FILE, addressed by id. A row with no path would hand the developer
    // an empty plan reference, and it would build nothing while reporting success.
    { name: 'no plan file for a block', when: 'a plans row carries no planPath', args: { ...base, plans: [{ id: 'block-a', mode: 'feature' }] } },
    { name: 'duplicate block ids', when: 'two plans entries share one id', args: { ...base, plans: [BLOCKS[0], { ...BLOCKS[0] }] } },

    { name: 'no build gate', when: 'args.gates.build is missing', args: { ...base, gates: { test: GATES.test } } },
    // Shape first, ids second: `runOnly: "block-b"` would otherwise drop the scope silently and build
    // every todo block in the file.
    { name: 'runOnly is not an array', when: 'runOnly is a bare block id string', args: { ...base, runOnly: 'block-b' } },
    { name: 'runOnly names no block', when: 'runOnly holds an unknown block id', args: { ...base, runOnly: ['nope'] } },
    { name: 'runOnly names a block that is not todo', when: 'runOnly holds a blocked block beside a todo one', args: { ...base, plans: [BLOCKS[0], { ...BLOCKS[1], status: 'blocked' }], runOnly: ['block-a', 'block-b'] } },
    // Scoped to the PENDING slice, unlike the siblings: an all-done relaunch must reach the nothing-to-run
    // terminal below rather than throw over a command this run would never execute.
    { name: 'no test gate for a green block', when: 'a todo block wants gate green with no test command', args: { ...base, gates: { build: GATES.build } } },

    // ---- the four end-of-run shapes, and the sweep that separates them ---------------------------
    {
      // The block-BOUNDARY edge: block-a stages, the baseline advances, block-b starts. Same
      // acceptance -> develop node pair as the retry below, and a different fact.
      name: 'every block accepts first time',
      when: 'every block accepts and the sweep runs',
      args: base,
      respond: GREEN_RUN,
    },
    {
      // The proactive policy renders its own prompt lines, so the prompt snapshot needs a run that sets it.
      name: 'a feature block accepts under the proactive policy',
      when: 'changePolicy is proactive and a feature block accepts',
      args: { ...base, changePolicy: 'proactive', plans: [BLOCKS[0]] },
      respond: GREEN_RUN,
    },
    {
      // Puts the feature-block acceptance prompt that judges a pulled entry under the triage rule in the prompt
      // snapshot, since the scenario above pulls nothing. Adds no node or edge.
      name: 'a proactive feature block accepts with a pulled entry',
      when: 'changePolicy is proactive and a feature block fixes a pulled entry and accepts',
      args: { ...base, changePolicy: 'proactive', plans: [BLOCKS[0]] },
      respond: {
        ...GREEN_RUN,
        develop: { ...DEV_OK, pulled_results: [{ issue_id: `${PULLED_FILE_ID}-1`, status: 'FIXED' }] },
        acceptance: { ...ACC_PASS, pulled_checks: [{ issue_id: `${PULLED_FILE_ID}-1`, actually_fixed: true }] },
      },
    },
    {
      // A sweep that RAN AND DIED. `out.status` is still `done (all blocks staged)` — only the sweep entry in
      // `failed` says the goal-coverage check is missing — so this path exists in the map on this scenario alone.
      name: 'the final sweep dies',
      when: 'the whole-goal sweep dies',
      args: base,
      respond: { ...GREEN_RUN, 'final-sweep': null },
    },
    {
      name: 'the sweep is switched off',
      when: 'sweep:none on a fully accepted run',
      args: { ...base, sweep: 'none' },
      respond: GREEN_RUN,
    },
    {
      // A slice can only judge the blocks it ran, so it reaches its own terminal with no sweep.
      name: 'a partial slice',
      when: 'runOnly builds a subset of the blocks',
      args: { ...base, runOnly: ['block-b'] },
      respond: GREEN_RUN,
    },
    {
      // An all-done relaunch is a legitimate operator state, not an error — the plan file's statuses say
      // the work landed. Nothing is spawned, so only this scenario can draw the terminal.
      name: 'nothing to run',
      when: 'no block still has status todo',
      args: { ...base, plans: BLOCKS.map((b) => ({ ...b, status: 'done' })) },
      respond: {},
    },

    // ---- the round loop — one scenario per way back into develop ---------------------------------
    {
      name: 'quality flags the first round',
      when: 'the blind review finds defects',
      args: base,
      respond: { ...GREEN_RUN, quality: firstRound(FLAGGED, CLEAN) },
    },
    {
      name: 'acceptance finds gaps, then passes',
      when: 'acceptance finds gaps',
      args: base,
      respond: { ...GREEN_RUN, acceptance: firstRound(ACC_FAIL, ACC_PASS) },
    },
    {
      // A review whose every finding is a nit goes on to acceptance in its own round, which grades the nits.
      name: 'a nit-only review goes to acceptance',
      when: 'the blind review finds only nits and acceptance passes',
      args: { ...base, plans: [BLOCKS[0]] },
      respond: { ...GREEN_RUN, quality: NITS_ONLY },
    },
    {
      // The round that answers the failed acceptance reads the nit-only review beside the acceptance review.
      name: 'a nit-only review whose acceptance fails',
      when: 'the blind review finds only nits and acceptance finds gaps, then passes',
      args: { ...base, plans: [BLOCKS[0]] },
      respond: { ...GREEN_RUN, quality: firstRound(NITS_ONLY, CLEAN), acceptance: firstRound(ACC_FAIL, ACC_PASS) },
    },
    {
      // Puts the round-2 developer prompt that reads the AMENDED file in the prompt snapshot, since DEV_OK
      // leaves that file absent. Adds no node or edge.
      name: 'a later round reads the amendments',
      when: 'the round-1 developer appends an amendment and acceptance finds gaps, then passes',
      args: { ...base, plans: [BLOCKS[0]] },
      respond: { ...GREEN_RUN, develop: firstRound({ ...DEV_OK, plan_amendments: 1 }, DEV_OK), acceptance: firstRound(ACC_FAIL, ACC_PASS) },
    },
    {
      // The develop -> acceptance edge: a later round whose developer judged every change low risk skips the
      // blind review, and acceptance audits that judgment. The block's first round is reviewed regardless.
      name: 'a later round is judged low risk',
      when: 'the developer judges every change since the last blind review low risk',
      args: base,
      respond: { ...GREEN_RUN, develop: firstRound(DEV_OK, { ...DEV_OK, review_needed: false, risk_snapshot: CHANGED_SNAPSHOT }), quality: firstRound(FLAGGED, CLEAN) },
    },
    {
      // A carry round that changes no file runs no gate, and the engine carries the gate result of the round
      // before it. Its acceptance audits no risk file, since no round since the blind review changed a file.
      // Adds no node or edge.
      name: 'a round that changes no file carries the gate',
      when: 'acceptance finds gaps, and the next round returns not-run on the tree the round before it handed on',
      args: { ...base, plans: [BLOCKS[0]] },
      respond: {
        ...GREEN_RUN,
        develop: firstRound(DEV_OK, { ...DEV_OK, test_outcome: 'not-run', full_suite_outcome: 'not-run', review_needed: false }),
        acceptance: firstRound(ACC_FAIL, ACC_PASS),
      },
    },
    {
      // Puts the quality and acceptance prompts that read and judge the DISMISSED ledger in the prompt
      // snapshot, since DEV_OK leaves the ledger absent. Adds no node or edge.
      name: 'the developer declines a finding',
      when: 'the developer appends a line to its DISMISSED ledger and the block accepts',
      args: { ...base, plans: [BLOCKS[0]] },
      respond: { ...GREEN_RUN, develop: { ...DEV_OK, dismissed_count: 1 } },
    },
    {
      // The develop SELF-LOOP: a gate that is not green re-develops with NO reviewer spawned, until the
      // round budget runs out. The closing pass then gets the block's first blind review, and the closing
      // acceptance finds the gate red, a blocking gap, so the block parks.
      name: 'the gate never goes green',
      when: 'the block gate is never green',
      args: base,
      respond: { develop: { ...DEV_OK, build_passed: false }, 'develop-closing': { ...CLOSING_OK, build_passed: false }, quality: CLEAN, acceptance: ACC_FAIL, park: PARK_OK },
    },

    // ---- park: the ONE exit whose shape the `ordered` file key decides ----------------------------
    {
      // Park-and-CONTINUE: block-a burns its rounds and parks; block-b then builds
      // against a tree the park cleared, and the run ends without halting.
      name: 'a parked block, and the run carries on',
      when: 'a block parks and ordered is false',
      args: base,
      respond: { ...GREEN_RUN, 'acceptance block-a': ACC_FAIL, acceptance: ACC_PASS, park: PARK_OK },
    },
    {
      // Park-and-STOP: the SAME park node reaches a terminal instead, because block-b
      // routinely needs block-a to have landed. Only `ordered` differs from the scenario above.
      name: 'an ordered run stops at a parked block',
      when: 'a block parks and ordered is true',
      args: { ...base, ordered: true },
      respond: { ...GREEN_RUN, acceptance: ACC_FAIL, park: PARK_OK },
    },

    // ---- late rounds: from round 3 on acceptance sorts its gaps, and an old defect does not block -----
    {
      // The late blind review holds findings, so its path to acceptance in the same round draws here too.
      name: 'a late round lands the block beside a backlog entry',
      when: 'two rounds fail, the round-3 blind review finds defects and the round-3 acceptance finds no blocking gap',
      args: base,
      respond: { ...GREEN_RUN, quality: lateRound(CLEAN, () => FLAGGED), acceptance: lateRound(ACC_FAIL, (label) => ({ ...ACC_PASS, backlog_entries: 1, backlog_blocks: [blockOf(label)] })) },
    },
    {
      // Puts the developer prompt that answers a sorted review in the prompt snapshot.
      name: 'a late acceptance sends the block to another round',
      when: 'the round-3 acceptance finds a blocking gap and the round-4 acceptance finds none',
      args: { ...base, plans: [BLOCKS[0]] },
      respond: { ...GREEN_RUN, acceptance: (label) => (/r[1-3]$/.test(label) ? ACC_FAIL : ACC_PASS) },
    },
    {
      // Puts the fix frame of a late acceptance and the closing pass that answers one in the prompt snapshot.
      name: 'a closing pass answers a late acceptance of a fix block',
      when: 'every round fails, the last one a late round, and the closing acceptance finds no blocking gap',
      args: { ...base, changePolicy: 'proactive', maxRounds: 3, plans: [FIX_BLOCK] },
      respond: {
        develop: FIX_DONE, 'develop-closing': { ...FIX_DONE, review_needed: false, risk_snapshot: CHANGED_SNAPSHOT, recorded_entries: [] }, quality: CLEAN,
        acceptance: (label) => (/r[1-3]$/.test(label) ? { ...ACC_FIX, pass: false, staged: false, gap_count: 1, fix_checks: [{ issue_id: 'i-1', actually_fixed: false }] } : ACC_FIX),
        'final-sweep': SWEEP_OK,
      },
    },

    // ---- fix mode: the third frame, and the two fix terminals only it can reach -------------------
    {
      // The ordinary fix path, drawn so the map shows a fix block running the SAME three roles the other
      // two modes do — the frames differ, the flow does not.
      name: 'a fix block closes its issues',
      when: 'a fix block fixes an issue and accepts',
      args: { ...base, plans: [FIX_BLOCK] },
      respond: { develop: FIX_DONE, quality: CLEAN, acceptance: ACC_FIX, 'final-sweep': SWEEP_OK },
    },
    {
      name: 'a fix block closes its issues under the proactive policy',
      when: 'changePolicy is proactive and a fix block fixes an issue and accepts',
      args: { ...base, changePolicy: 'proactive', plans: [FIX_BLOCK] },
      respond: { develop: FIX_DONE, quality: CLEAN, acceptance: ACC_FIX, 'final-sweep': SWEEP_OK },
    },
    {
      // Puts the prompts without the park-continuation text in the prompt snapshot. Adds no node or edge.
      name: 'a fix block that continues no park closes its issues',
      when: 'a fix block whose row carries continues false fixes an issue and accepts',
      args: { ...base, plans: [{ ...FIX_BLOCK, continues: false }] },
      respond: { develop: FIX_DONE, quality: CLEAN, acceptance: ACC_FIX, 'final-sweep': SWEEP_OK },
    },
    {
      // Puts the proactive prompts that keep the origin text for a pulled entry and drop the branch text. Adds no node or edge.
      name: 'a proactive fix block that continues no park closes its issues and a pulled entry',
      when: 'changePolicy is proactive and a fix block whose row carries continues false fixes an issue and a pulled entry and accepts',
      args: { ...base, changePolicy: 'proactive', plans: [{ ...FIX_BLOCK, continues: false }] },
      respond: {
        develop: devFix([{ issue_id: 'i-1', status: 'FIXED' }], { pulled_results: [{ issue_id: `${PULLED_FILE_ID}-1`, status: 'FIXED' }] }),
        quality: CLEAN,
        acceptance: { ...ACC_FIX, pulled_checks: [{ issue_id: `${PULLED_FILE_ID}-1`, actually_fixed: true }] },
        'final-sweep': SWEEP_OK,
      },
    },
    {
      // Puts the proactive acceptance prompt with neither branch nor origin text in the snapshot. Adds no node or edge.
      name: 'a proactive fix block that continues no park and pulled nothing closes its issues',
      when: 'changePolicy is proactive, a fix block whose row carries continues false reports pulled_results [] in round 1, fixes an issue and accepts',
      args: { ...base, changePolicy: 'proactive', plans: [{ ...FIX_BLOCK, continues: false }] },
      respond: {
        develop: devFix([{ issue_id: 'i-1', status: 'FIXED' }], { pulled_results: [] }),
        quality: CLEAN,
        acceptance: { ...ACC_FIX, pulled_checks: [] },
        'final-sweep': SWEEP_OK,
      },
    },
    {
      // Round 2 of a proactive fix block is the only prompt that renders both lists of statuses the developer
      // last reported, its entries' and its pulled entries'.
      name: 'a proactive fix block starts round 2 from the statuses it last reported',
      when: 'changePolicy is proactive and acceptance fails a fix block with a pulled entry, then passes it',
      args: { ...base, changePolicy: 'proactive', plans: [FIX_BLOCK] },
      respond: {
        develop: devFix([{ issue_id: 'i-1', status: 'FIXED' }], { pulled_results: [{ issue_id: `${PULLED_FILE_ID}-1`, status: 'FIXED' }] }),
        quality: CLEAN,
        // A round-1 acceptance with no tree id makes the round-2 acceptance render the no-tree INDEX CHECK.
        acceptance: firstRound({ ...ACC_FIX, pass: false, staged: false, gap_count: 1, index_tree: '', pulled_checks: [{ issue_id: `${PULLED_FILE_ID}-1`, actually_fixed: false }] },
          { ...ACC_FIX, pulled_checks: [{ issue_id: `${PULLED_FILE_ID}-1`, actually_fixed: true }] }),
        'final-sweep': SWEEP_OK,
      },
    },
    {
      // A pass: two fix blocks from two plan files built by ONE developer, reviewer and verifier. The flow
      // is the fix block's; what differs is the status edits, one per member in its own file.
      name: 'a pass of two fix blocks closes its issues',
      when: 'a packed pass of two fix blocks fixes its issues and accepts',
      args: { ...base, plans: [{ id: 'block-c-plus-1', mode: 'fix', gate: 'green', blocks: [
        { id: 'block-c', planPath: 'E:/flow/plans/one.md', issues: ['i-1'] },
        { id: 'block-d', planPath: 'E:/flow/plans/two.md', issues: ['i-2'] },
      ] }] },
      respond: {
        develop: devFix([{ issue_id: 'i-1', status: 'FIXED' }, { issue_id: 'i-2', status: 'FIXED' }]),
        quality: CLEAN,
        acceptance: { ...ACC_FIX, fix_checks: [{ issue_id: 'i-1', actually_fixed: true }, { issue_id: 'i-2', actually_fixed: true }] },
        'final-sweep': SWEEP_OK,
      },
    },
    {
      // ALL-STALE: every entry is claimed already closed. The block's first round gets a blind review of its
      // empty diff, and acceptance confirms each STALE claim before the block counts done.
      name: 'every issue is already fixed',
      when: 'every issue in a fix block is stale',
      args: { ...base, plans: [FIX_BLOCK] },
      respond: { develop: FIX_STALE, quality: CLEAN, acceptance: ACC_FIX, 'final-sweep': SWEEP_OK },
    },
    {
      // NO-CHANGES, unordered: the same empty diff, a different outcome — every entry was SKIPPED, so the
      // issues stay open and the block never counts done. The run carries on to the next block.
      name: 'a fix block closes nothing, and the run carries on',
      when: 'a fix block closes nothing and ordered is false',
      args: { ...base, plans: [FIX_BLOCK, BLOCKS[0]] },
      respond: { ...GREEN_RUN, 'develop block-c': FIX_SKIP },
    },
    {
      // The SAME terminal, stopped: later blocks routinely need this one's fixes to have landed.
      name: 'an ordered run stops on a fix block that closes nothing',
      when: 'a fix block closes nothing and ordered is true',
      args: { ...base, ordered: true, plans: [FIX_BLOCK] },
      respond: { develop: FIX_SKIP },
    },
    {
      // A second route into that terminal, which coverage cannot see: with no proof of a clean tree the reviews
      // judge the empty diff, and acceptance passes a block that closed no issue.
      name: 'acceptance passes a fix block that closed nothing',
      when: 'a fix block closes nothing after a red round 1 and returns no snapshot, acceptance passes the empty diff and ordered is true',
      args: { ...base, ordered: true, plans: [FIX_BLOCK] },
      respond: {
        develop: firstRound({ ...FIX_SKIP, test_outcome: 'failed' }, { ...FIX_SKIP, risk_snapshot: '' }),
        quality: CLEAN,
        acceptance: { ...ACC_FIX, fix_checks: [] },
      },
    },
    {
      // The same pass beside a snapshot that differs from the index: the tree may hold work, so it is parked.
      name: 'acceptance passes a fix block that closed nothing but may hold work',
      when: 'a fix block closes nothing, its snapshot differs from the index, and acceptance passes it',
      args: { ...base, plans: [{ ...FIX_BLOCK, continues: false }] },
      respond: {
        develop: { ...FIX_SKIP, risk_snapshot: CHANGED_SNAPSHOT },
        quality: CLEAN,
        acceptance: { ...ACC_FIX, staged: false, fix_checks: [] },
        park: { ...PARK_OK, superseded_entries: [] },
      },
    },

    // ---- the remaining halts ---------------------------------------------------------------------
    {
      // Deliberately NOT parked: the work is good and one `git add` both preserves it and cleans the tree.
      name: 'passed but not staged',
      when: 'acceptance passes without staging',
      args: base,
      respond: { ...GREEN_RUN, acceptance: { ...ACC_PASS, staged: false } },
    },
    {
      // The block keeps `done (staged)`; what stops is everything AFTER it, because that diff is now the
      // baseline every later block would be judged against.
      name: 'staged with a regression',
      when: 'acceptance stages while reporting a regression',
      args: base,
      respond: { ...GREEN_RUN, acceptance: { ...ACC_PASS, regression: true } },
    },
    {
      // Parked, unlike passed-but-unstaged: that halt's remedy stages the work, and this work is a flagged regression.
      name: 'passed with a regression, not staged',
      when: 'acceptance passes, flags a regression and stages nothing',
      args: base,
      respond: { ...GREEN_RUN, acceptance: { ...ACC_PASS, staged: false, regression: true }, park: PARK_OK },
    },
    {
      // Rejected work in the index would skip every later review, so the loop halts instead of re-rounding.
      name: 'acceptance stages a rejected block',
      when: 'acceptance fails a block but reports staged=true',
      args: base,
      respond: { ...GREEN_RUN, acceptance: { ...ACC_FAIL, staged: true }, park: PARK_OK },
    },
    {
      // A failing verdict sends the next developer to its review file, so an unattested file halts. Two
      // scenarios, one per reviewer, since coverage cannot see a second route into one terminal.
      name: 'the quality reviewer fails a block without its file',
      when: 'quality finds defects but does not confirm writing its file',
      args: base,
      respond: { ...GREEN_RUN, quality: { ...FLAGGED, wrote_file: false }, park: PARK_OK },
    },
    {
      name: 'acceptance fails a block without its file',
      when: 'acceptance finds gaps but does not confirm writing its file',
      args: base,
      respond: { ...GREEN_RUN, acceptance: { ...ACC_FAIL, wrote_file: false }, park: PARK_OK },
    },
    {
      // The staged index is the one surface NEITHER reviewer looks at, so work the developer staged
      // itself is reviewed by nobody and then inherited as known-good. A halt, not a warning.
      name: 'the developer staged its own work',
      when: 'the developer will not confirm its work stayed unstaged',
      args: base,
      respond: { develop: { ...DEV_OK, unstaged_confirmed: false }, park: PARK_OK },
    },
    {
      // A second route into the same terminal: the developer's attestation is its own claim, so acceptance
      // confirms the index before it stages.
      name: 'the index changed outside acceptance',
      when: 'acceptance finds the staged index no longer holds the tree the run recorded',
      args: base,
      respond: { ...GREEN_RUN, acceptance: { ...ACC_PASS, index_matched: false }, park: PARK_OK },
    },
    {
      // The block command runs in the AGENT's shell, so this attestation is the only signal the block
      // ever arrived. Without the halt, a denied command or an id matching no block builds something
      // plausible and the run reports `done (staged)`.
      name: 'developer never got its block',
      when: 'the developer reports plan_obtained=false',
      args: base,
      respond: { develop: { ...DEV_OK, plan_obtained: false }, park: PARK_OK },
    },
    {
      name: 'acceptance never got its block',
      when: 'the acceptance verifier reports plan_obtained=false',
      args: base,
      respond: { ...GREEN_RUN, acceptance: { ...ACC_FAIL, plan_obtained: false }, park: PARK_OK },
    },
    {
      // A dead agent shares ONE terminal across all three round-loop roles, and none of the three is
      // visible to any other assertion — no new role, no throw. Scripted separately so the map shows
      // that develop, quality and acceptance each halt on it rather than only the first.
      name: 'the developer dies',
      when: 'the developer agent dies',
      args: base,
      respond: { develop: null, park: PARK_OK },
    },
    {
      name: 'the quality reviewer dies',
      when: 'the blind quality reviewer dies',
      args: base,
      respond: { ...GREEN_RUN, quality: null, park: PARK_OK },
    },
    {
      name: 'the acceptance verifier dies',
      when: 'the acceptance verifier dies',
      args: base,
      respond: { ...GREEN_RUN, acceptance: null, park: PARK_OK },
    },
    {
      // Halts before any reviewer is spawned, and does NOT park — that work is the operator's, and
      // parking it would take their changes hostage.
      name: 'dirty baseline',
      when: 'the tree was not clean on round 1',
      args: base,
      respond: { develop: { ...DEV_OK, baseline_dirty_files: 4 } },
    },
    {
      name: 'developer escalates',
      when: 'the developer hits a user-only blocker in an unordered run',
      args: base,
      respond: { develop: { ...DEV_OK, needs_user: true }, park: PARK_OK },
    },
    {
      name: 'developer escalates in an ordered run',
      when: 'the developer hits a user-only blocker in an ordered run',
      args: { ...base, ordered: true },
      respond: { develop: { ...DEV_OK, needs_user: true }, park: PARK_OK },
    },
    {
      name: 'park cannot clear the tree',
      when: 'park could not clear the tree',
      args: base,
      respond: { ...GREEN_RUN, acceptance: ACC_FAIL, park: { ...PARK_OK, cleared: false } },
    },
    {
      // saved=false beside a commit id: the report is wrong, and the commit may be real.
      name: 'park report contradicts itself',
      when: 'park reports saved=false beside a commit id',
      args: base,
      respond: { ...GREEN_RUN, acceptance: ACC_FAIL, park: { ...PARK_OK, saved: false } },
    },
    {
      // A cleared tree is not a SAFE tree. The engine reads `gates_green`, so a red build after parking is its
      // own terminal.
      name: 'red build after parking',
      when: 'the build is red after parking',
      args: base,
      respond: { ...GREEN_RUN, acceptance: ACC_FAIL, park: { ...PARK_OK, gates_green: false } },
    },
    {
      // Without a budget the harness default is unlimited, which makes the floor dead code and this
      // terminal unreachable. Stops cleanly BETWEEN blocks: block-a is accepted and staged, block-b is left
      // todo for a relaunch with fresh `plan-edit.mjs args`.
      name: 'token budget floor',
      when: 'too few tokens left to start the next block',
      args: base,
      budget: budgetFloor,
      respond: { ...GREEN_RUN, acceptance: watch(ACC_PASS) },
    },
    {
      // A second route into the same terminal, which coverage cannot see: the only block spends the budget, so
      // the run returns before the sweep, whose agent() call would throw.
      name: 'token budget floor before the sweep',
      when: 'too few tokens left to start the final sweep',
      args: { ...base, plans: [BLOCKS[0]] },
      budget: budgetFloor,
      respond: { ...GREEN_RUN, acceptance: watch(ACC_PASS) },
    },
    {
      // The runtime keeps a run's first 1,000 log lines, and 400 one-round blocks outgrow them even with
      // progress lines budgeted. Stops cleanly BETWEEN blocks, like the token floor.
      name: 'log line cap',
      when: 'the next status line could fall past the runtime\'s 1,000 kept log lines',
      args: { ...base, plans: Array.from({ length: 400 }, (_, i) => ({ id: `block-${i + 1}`, planPath: BUS, mode: 'feature', gate: 'green' })) },
      respond: GREEN_RUN,
    },
    {
      // A second route into the same terminal, which coverage cannot see: 322 one-round blocks leave room
      // for one status line, and the last block's 200 issue statuses need two, so the run skips the sweep.
      // One FIXED claim keeps the acceptance prompt the variant 'a fix block closes its issues' snapshots.
      name: 'log line cap before the sweep',
      when: 'the last block\'s status lines fell past the runtime\'s 1,000 kept log lines',
      args: { ...base, plans: [...Array.from({ length: 322 }, (_, i) => ({ id: `block-${i + 1}`, planPath: BUS, mode: 'feature', gate: 'green' })), FIX_BLOCK] },
      respond: {
        ...GREEN_RUN,
        [`develop ${FIX_BLOCK.id}`]: devFix(Array.from({ length: 200 }, (_, i) => ({ issue_id: `i-${i + 1}`, status: i ? 'FAILED' : 'FIXED' }))),
        [`acceptance ${FIX_BLOCK.id}`]: ACC_FIX,
      },
    },
    {
      // A branch a park left no longer applies: the fix block ends blocked with no park, since its developer
      // reversed every restore. Ordered, the blocks after it wait, so the run stops on its own terminal.
      name: 'an ordered run stops at a branch that does not apply',
      when: 'a fix block\'s round-1 restore of an unfinished branch fails and ordered is true',
      args: { ...base, ordered: true, plans: [FIX_BLOCK, BLOCKS[1]] },
      respond: { ...GREEN_RUN, develop: devFix([], { restore_failed: 'aipg-unfinished/flow-block-c: patch does not apply', risk_snapshot: '' }) },
    },
    {
      // Unordered, no later block depends on it, so the run carries on: a second route into run complete.
      name: 'a branch that does not apply, and the run carries on',
      when: 'a fix block\'s round-1 restore of an unfinished branch fails and ordered is false',
      args: { ...base, plans: [FIX_BLOCK, BLOCKS[0]] },
      respond: { ...GREEN_RUN, [`develop ${FIX_BLOCK.id} r1`]: devFix([], { restore_failed: 'aipg-unfinished/flow-block-c: patch does not apply', risk_snapshot: '' }) },
    },

    // ---- the closing pass: one developer after the last round, with no develop round after it ------
    {
      // Its changes owe no blind review, and the closing acceptance lands the block beside the gaps it leaves.
      name: 'a closing acceptance lands the block',
      when: 'the last round fails and the closing acceptance finds no blocking gap',
      args: { ...base, maxRounds: 1 },
      respond: { ...GREEN_RUN, acceptance: firstRound(ACC_FAIL, { ...ACC_PASS, backlog_entries: 1, backlog_blocks: ['block-a'] }) },
    },
    {
      // Puts the closing developer prompt that reads the AMENDED file in the prompt snapshot. Adds no node or edge.
      name: 'a closing pass reads the amendments',
      when: 'the last round appends an amendment and fails, and the closing acceptance finds no blocking gap',
      args: { ...base, maxRounds: 1, plans: [BLOCKS[0]] },
      respond: { ...GREEN_RUN, develop: { ...DEV_OK, plan_amendments: 1 }, acceptance: firstRound(ACC_FAIL, ACC_PASS) },
    },
    {
      // The develop-closing -> quality -> acceptance path: a change it judged not low risk gets one blind
      // review, whose findings the closing acceptance sorts with no develop round between.
      name: 'a closing pass gets a blind review',
      when: 'the closing pass judges a change not low risk and the closing acceptance finds no blocking gap',
      args: { ...base, maxRounds: 1 },
      respond: { ...GREEN_RUN, 'develop-closing': { ...CLOSING_OK, review_needed: true }, quality: firstRound(CLEAN, FLAGGED), acceptance: firstRound(ACC_FAIL, ACC_PASS) },
    },
    {
      // A blocking gap parks the block, and a backlog entry the closing pass listed parks nothing by itself.
      name: 'a closing acceptance finds a blocking gap',
      when: 'the closing acceptance finds a blocking gap',
      args: { ...base, maxRounds: 1 },
      respond: { ...GREEN_RUN, 'develop-closing': { ...CLOSING_OK, recorded_entries: ['flow-block-a-1'] }, acceptance: ACC_FAIL, park: PARK_OK },
    },

    // ---- commit mode: acceptance commits each accepted block, and a commit that misses halts --------
    {
      // The commit-mode prompts, the sweep's commit list and the commit-mode done terminal.
      name: 'every block commits first time',
      when: 'commit is true and every block accepts and commits',
      args: COMMIT_BASE,
      respond: COMMIT_RUN,
    },
    {
      // Puts the commit-mode fix frame in the prompt snapshot. Adds no node or edge.
      name: 'a fix block commits',
      when: 'commit is true and a fix block fixes an issue, accepts and commits',
      args: { ...COMMIT_BASE, plans: [FIX_BLOCK] },
      respond: { develop: devFix([{ issue_id: 'i-1', status: 'FIXED' }], { baseline_staged_files: 0 }), quality: CLEAN, acceptance: committedAs(ACC_FIX), 'final-sweep': SWEEP_OK },
    },
    {
      // The next commit would carry staged work no reviewer passed, so it halts before any reviewer, unparked.
      name: 'the index held staged work',
      when: 'commit is true and files were staged before round 1',
      args: COMMIT_BASE,
      respond: { develop: { ...DEV_COMMIT, baseline_staged_files: 2 } },
    },
    {
      // Every landing check halts at the one commit-unverified site, so one failed check reaches it.
      name: 'the commit fails a landing check',
      when: 'acceptance passes but its commit does not land as asked',
      args: COMMIT_BASE,
      respond: { ...COMMIT_RUN, acceptance: { ...committedAs(ACC_PASS)('acceptance block-a r1'), committed: false, commit_sha: '', commit_subject: '' } },
    },
    {
      // A second route into the rejected-staged terminal: work it failed sits in a commit, not the index.
      name: 'acceptance commits a rejected block',
      when: 'acceptance fails a block but reports a commit',
      args: COMMIT_BASE,
      respond: { ...COMMIT_RUN, acceptance: { ...ACC_FAIL, committed: true, commit_sha: SHAS['block-a'], commit_subject: 'block-a', tree_matches: true, tree_clean: true }, park: PARK_OK },
    },
    // A run launched inside a user turn relays that message to every agent, and the first agent says so.
    {
      // Halts without a park, like the dirty baseline: the park agent would read the same relayed message.
      name: 'a user request is relayed',
      when: 'the round-1 developer reports a user request relayed into its context',
      args: base,
      respond: { develop: { ...DEV_OK, relayed_request: true }, park: PARK_OK },
    },
  ],
};
