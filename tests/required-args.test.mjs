// Every engine × every documented-required arg: delete it and the engine must THROW before it works.
//
// WHY A SWEEP RATHER THAN A CASE PER ENGINE. "Documented-Required-but-defaulted" is this repo's worst
// historical defect class: `target.repo ?? '.'` resolves against ROOT, the run-state base, so an omitted
// repo pointed park's `git checkout --` and delete at that folder. In a checkout run that is the workflow
// checkout itself. It was found in migrate and turned out to be in feature, resolve, review and enhance too
// (tests/CLAUDE.md §1).
// A per-engine case cannot catch the sibling that never got one; a table that must name every engine can.
//
// It is BEHAVIORAL on purpose — each row RUNS the engine (tests/CLAUDE.md §6). A source grep for the
// shape of a guard cannot tell you the guard is wired to the arg that matters; the numeric-bound sweep
// was a false gate for exactly that reason until it started running the engines.
//
// The baseline assertion is what keeps the sweep honest: if a row's args were already invalid, every
// deletion under it would throw for the wrong reason and the row would pass having tested nothing. Same
// for the delete helper — a path whose parent is missing removes nothing, leaving args identical to the
// baseline, which RUNS, so the case fails loudly instead of passing vacuously.
//
// What is deliberately NOT swept: `conventions`. debug's guide carried a "Required" marker until
// 2026-08-01; the engines fall back to a placeholder rubric by design, so it is strongly recommended and
// not enforced. It stays in review's baseline args (mirroring its test file) precisely so a future guard
// on it would show up here as a baseline that still runs.
//
// Exact wording is NOT asserted — only that the engine throws rather than runs. The per-engine test files
// own the message contracts (investigate.test.mjs keeps its own section: it asserts its two guards cannot
// pass for each other's message, a distinction this sweep does not make).
import { runEngine, runTrace, throwsWith, section, ok, eq } from './harness.mjs';

/** A deep copy of `args` with the (possibly nested) `path` set to `value`, each missing parent made. */
function withValue(args, path, value) {
  const copy = structuredClone(args);
  const keys = path.split('.');
  const leaf = keys.pop();
  let node = copy;
  for (const k of keys) node = node[k] ??= {};
  node[leaf] = value;
  return copy;
}

/**
 * A deep copy of `args` with the single (possibly nested) `path` removed — 'target.repo', 'gates.build'.
 * A missing parent deletes nothing on purpose: the case then runs the untouched baseline and FAILS, which
 * is the honest outcome for a path that does not exist where the table says it does.
 */
function without(args, path) {
  const copy = structuredClone(args);
  const keys = path.split('.');
  const leaf = keys.pop();
  let node = copy;
  for (const k of keys) node = node?.[k];
  if (node && typeof node === 'object') delete node[leaf];
  return copy;
}

// ---------------------------------------------------------------------------------------------
// Fixtures — mirrored from the per-engine test files (and tools/flows/*.flow.mjs for the two engines
// that have no test file of their own), so "minimal valid args" has ONE definition per engine.
// ---------------------------------------------------------------------------------------------
const UNIT     = { id: 'u1', hash: 'h', files: [{ path: 'a.js', loc: 10 }] };

// Both blocks are build-only, so this baseline deliberately carries NO test command: it is the
// condition-FALSE payload, and the baseline assertion below is what proves gates.test is optional there.
// Each row carries its own planPath, as every row `plan-edit.mjs args` prints does, and a row without one
// throws.
const DEVELOP_ARGS = { runId: 't', root: 'E:/r', target: { repo: 'E:/repo' }, gates: { build: 'b' }, backlogDir: 'E:/r/backlog/repo-0a1b2c3d',
  blockTool: 'E:/r/tools/plan-block.mjs', launchDir: 'E:/r/runs/t/launch-1',
  plans: [{ id: 'block-a', planPath: 'plans/bus.md', mode: 'feature', gate: 'build-only' },
    { id: 'block-b', planPath: 'plans/bus.md', mode: 'section', gate: 'build-only' }] };
// refine converges a plan FILE and builds nothing, so it takes no gates at all. `planPath` carries the
// whole subject of the run: there is no inline plan and no default, and an omitted one would spawn a
// critic against nothing and report a clean round for a plan it never saw.
const REFINE_ARGS = { runId: 't', root: 'E:/r', target: { repo: 'E:/repo' }, planPath: 'plans/bus.md', blockTool: 'E:/r/tools/plan-block.mjs',
  launchDir: 'E:/r/runs/t-refine/launch-1' };
const REVIEW_ARGS = { runId: 't', root: 'E:/r', target: { repo: 'E:/repo' }, conventions: 'c', units: [UNIT], launchDir: 'E:/r/runs/t/launch-1' };
const ENHANCE_ARGS = { kind: 'enhancements', runId: 't', root: 'E:/r', target: { repo: 'E:/repo' }, launchDir: 'E:/r/runs/t/launch-1',
  scope: ['workflows/'], lenses: ['efficiency', 'simplification'] };
// docs does NOT reach a terminal on empty returns (measured 2026-08-01: it throws "Every source reported
// zero doc files"), so its row scripts the returns its per-engine table already uses, less the gatherer's
// relayed_request.
const GATHER  = { files_written: 6, skipped: 2 };
const SCRUB   = { files_cleaned: 4 };
const CURATE  = { wrote_index: true, files: 11, deleted: 1, inconsistencies: 0, fidelity_checked: 3,
  fidelity_failures: 0, foreign_content: false, foreign_paths: [], gaps: [] };

// ---------------------------------------------------------------------------------------------
// The table. `required` entries are either a bare path (deleted from baseArgs) or
// { path, when, args? } for a CONDITIONAL requirement — `when` names the documented condition, and
// `args` supplies the variant baseline that makes the condition true when baseArgs does not.
// Each engine's list comes from its workflows/<x>/CLAUDE.md "Args reference" checked against the
// engine's own validation block; where they could disagree, the engine is canonical and it is noted.
// `freeText` names each optional arg the engine writes into a prompt as text, target.lang and target.framework left out.
// ---------------------------------------------------------------------------------------------
const SWEEP = [
  {
    engine: 'workflows/develop/develop-cycle.mjs',
    baseArgs: DEVELOP_ARGS,
    freeText: ['conventions', 'reference', 'gates.test', 'gates.testSetup'],
    respond: {},
    required: ['runId', 'root', 'target.repo', 'gates.build', 'plans', 'backlogDir', 'blockTool', 'launchDir',
      // Both baseline blocks are gate:"build-only", which needs no test command — so this one needs a
      // variant whose block actually asks for verification, and that block must be TODO: the guard is
      // scoped to the PENDING slice, so a done/skip block asking for green must NOT demand the command.
      { path: 'gates.test', when: 'a todo block has gate:"green"',
        args: { ...DEVELOP_ARGS, gates: { build: 'b', test: 't' },
          plans: [{ id: 'block-a', planPath: 'plans/bus.md', mode: 'feature', gate: 'green', status: 'todo' }] } }],
  },
  {
    engine: 'workflows/refine/refine-cycle.mjs',
    baseArgs: REFINE_ARGS,
    freeText: ['conventions', 'reference'],
    respond: {},
    // No gates row: refine stages nothing and runs no build, so it never reads args.gates.
    required: ['runId', 'root', 'planPath', 'target.repo', 'blockTool', 'launchDir'],
  },
  {
    // audit.mjs runs two kinds. The defects kind is the default, so its row carries no kind.
    engine: 'workflows/audit/audit.mjs',
    baseArgs: REVIEW_ARGS,
    freeText: ['conventions', 'gates.build', 'gates.test', 'gates.testSetup'],
    respond: {},
    required: ['runId', 'root', 'target.repo', 'units', 'launchDir'],
  },
  {
    // Dropping kind from an enhancements payload runs the defects kind, whose guard refuses scope.
    engine: 'workflows/audit/audit.mjs',
    baseArgs: ENHANCE_ARGS,
    freeText: ['conventions', 'goals', 'context'],
    respond: {},
    required: ['kind', 'runId', 'root', 'scope', 'lenses', 'launchDir',
      // The audit guide's enhancements Args reference lists target.repo under Optional, and its Pre-run
      // setup states the condition: it is what a RELATIVE scope path resolves against, and the baseline
      // scope ('workflows/') is relative. An all-absolute scope needs no repo at all — the one engine here
      // where the requirement is a property of another arg's value.
      { path: 'target.repo', when: 'any scope path is relative' }],
  },
  {
    engine: 'workflows/decide/decide-cycle.mjs',
    baseArgs: { runId: 't', root: 'E:/r', planPath: 'E:/r/plans/t/requirements.md', launchDir: 'E:/r/runs/t/launch-1' },
    freeText: ['context', 'testbed'],
    respond: {},
    required: ['runId', 'root', 'planPath', 'launchDir'],
  },
  {
    engine: 'workflows/docs/docs-cycle.mjs',
    baseArgs: { runId: 't', root: 'E:/r', brief: 'Integrate the payments API v2.',
      sources: [{ id: 'api-reference', kind: 'web', focus: 'the official payments API reference (v2)' }] },
    freeText: ['testbed'],
    respond: { gather: GATHER, scrub: SCRUB, curate: CURATE },
    required: ['runId', 'root', 'brief', 'sources'],
  },
  {
    engine: 'workflows/brainstorm/brainstorm-cycle.mjs',
    baseArgs: { runId: 't', root: 'E:/r', brief: 'Design a landing page for a developer tool',
      lenses: ['minimalist', 'bold editorial'], launchDir: 'E:/r/runs/t/launch-1' },
    freeText: ['constraints', 'outputFormat', 'kind'],
    respond: {},
    required: ['runId', 'root', 'brief', 'lenses', 'launchDir'],
  },
  {
    engine: 'workflows/investigate/investigate-cycle.mjs',
    baseArgs: { runId: 't', root: 'E:/r', planPath: 'E:/r/plans/t/criteria.md', priorRounds: 0, launchDir: 'E:/r/runs/t/launch-1' },
    freeText: ['context', 'testbed'],
    respond: {},
    required: ['runId', 'root', 'planPath', 'priorRounds', 'launchDir'],
  },
];

// ---------------------------------------------------------------------------------------------
// The sweep
// ---------------------------------------------------------------------------------------------
for (const { engine, baseArgs, respond, required } of SWEEP) {
  section(`${engine.split('/').pop()}${baseArgs.kind ? ` kind ${baseArgs.kind}` : ''} — every documented-required arg throws when missing`);

  // The guard on this row's own validity: a baseline that already threw would make every deletion below
  // pass for the wrong reason.
  let baseErr = '';
  try { await runEngine(engine, { args: baseArgs, respond }); } catch (e) { baseErr = e.message; }
  ok(baseErr === '', `the baseline args RUN${baseErr ? ` — but threw: ${baseErr.slice(0, 70)}` : ''}`);

  for (const entry of required) {
    const { path, when, args } = typeof entry === 'string' ? { path: entry } : entry;
    const from = args ?? baseArgs;
    // A variant baseline is a second args object, so it needs the same vacuity guard.
    if (args) {
      let variantErr = '';
      try { await runEngine(engine, { args, respond }); } catch (e) { variantErr = e.message; }
      ok(variantErr === '', `the ${when} variant args RUN${variantErr ? ` — but threw: ${variantErr.slice(0, 70)}` : ''}`);
    }
    const msg = await throwsWith(engine, { args: without(from, path), respond });
    ok(msg !== '', `missing ${path}${when ? ` (required when ${when})` : ''} throws: ${msg.slice(0, 50)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// A relative repo passes a check for a missing one and then resolves under root, so the run would work on the
// wrong folder. Every engine reads target.repo and root, so every row is swept.
// ---------------------------------------------------------------------------------------------
section('every engine refuses a target that is no object, and a target.repo or a root that is no absolute path');
for (const { engine, baseArgs, respond } of SWEEP) {
  const label = `${engine.split('/').pop()}${baseArgs.kind ? ` kind ${baseArgs.kind}` : ''}`;
  for (const repo of ['.', 'my-app', 3]) {
    const { calls } = await runTrace(engine, { args: { ...baseArgs, target: { repo } }, respond });
    const msg = await throwsWith(engine, { args: { ...baseArgs, target: { repo } }, respond });
    // An engine that needs a repo calls a non-string one missing.
    const missing = typeof repo !== 'string' && msg.startsWith('args.target.repo is required');
    ok(missing || msg.startsWith(`Invalid arg: args.target.repo must be an absolute path below the file system root; got ${JSON.stringify(repo)}.`), `${label}: target.repo ${JSON.stringify(repo)} throws: ${msg.slice(0, 60)}`);
    eq(calls.length, 0, `${label}: and no agent runs`);
  }
  for (const target of ['E:/repo', ['E:/repo'], 3]) {
    const { calls } = await runTrace(engine, { args: { ...baseArgs, target }, respond });
    const msg = await throwsWith(engine, { args: { ...baseArgs, target }, respond });
    ok(msg.startsWith('args.target.repo is required') || msg.startsWith(`Invalid arg: args.target must be an object; got ${JSON.stringify(target)}.`), `${label}: target ${JSON.stringify(target)} throws: ${msg.slice(0, 60)}`);
    eq(calls.length, 0, `${label}: and no agent runs`);
  }
  for (const repo of ['E:\\repo\\', '/srv/repo']) {
    eq(await throwsWith(engine, { args: { ...baseArgs, target: { repo } }, respond }), '', `${label}: target.repo ${JSON.stringify(repo)} runs`);
  }
  const root = await throwsWith(engine, { args: { ...baseArgs, root: 'aipg' }, respond });
  ok(root.startsWith('Invalid arg: args.root must be an absolute path other than a bare /; got "aipg".'), `${label}: a relative root throws: ${root.slice(0, 60)}`);
}

// ---------------------------------------------------------------------------------------------
// A free-text arg of another type reached every prompt as [object Object] or a comma-joined list.
// ---------------------------------------------------------------------------------------------
section('every engine refuses a free-text arg that is no string, and runs on an empty or null one');
for (const { engine, baseArgs, respond, freeText } of SWEEP) {
  const label = `${engine.split('/').pop()}${baseArgs.kind ? ` kind ${baseArgs.kind}` : ''}`;
  for (const path of [...freeText, 'target.lang', 'target.framework']) {
    for (const value of [{ rule: 'x' }, ['x', 'y'], 3, false]) {
      const { calls, terminal } = await runTrace(engine, { args: withValue(baseArgs, path, value), respond });
      ok(terminal.kind === 'throw' && terminal.message.startsWith(`Invalid arg: args.${path} must be a string; got ${JSON.stringify(value)}.`), `${label}: ${path} ${JSON.stringify(value)} throws: ${terminal.message?.slice(0, 60)}`);
      eq(calls.length, 0, `${label}: and no agent runs`);
    }
    for (const value of ['', null]) eq(await throwsWith(engine, { args: withValue(baseArgs, path, value), respond }), '', `${label}: ${path} ${JSON.stringify(value)} runs`);
  }
}

// ---------------------------------------------------------------------------------------------
// develop-cycle's control VALUES. The sweep above only deletes an arg, and develop's whole control array
// is data the operator spreads from `plan-edit.mjs args` and may edit by hand — so the live failure is a
// value that is PRESENT and wrong, not one that is missing. Every one of these used to coerce somewhere in the
// family: a miscopied gate got the green default that demands the very tests a test-first block leaves
// failing, and a typoed status silently dropped its block from the run.
// ---------------------------------------------------------------------------------------------
{
  const engine = 'workflows/develop/develop-cycle.mjs';
  section('develop-cycle.mjs — a malformed plans array and every miscopied enum value throws');
  const VALUES = [
    ['plans', 'the plan-edit.mjs args object nested under plans', { ...DEVELOP_ARGS, plans: { plans: DEVELOP_ARGS.plans } }],
    ['plans[].mode', 'mode:"bogus", which names no frame this engine holds', { ...DEVELOP_ARGS, plans: [{ id: 'block-a', planPath: 'plans/bus.md', mode: 'bogus' }] }],
    ['plans[].gate', 'gate:"red-baseline" on a FEATURE block (a section gate)', { ...DEVELOP_ARGS, plans: [{ id: 'block-a', planPath: 'plans/bus.md', mode: 'feature', gate: 'red-baseline' }] }],
    ['plans[].status', 'status:"wip"', { ...DEVELOP_ARGS, plans: [{ id: 'block-a', planPath: 'plans/bus.md', mode: 'feature', status: 'wip' }] }],
    ['plans[].model', 'model:"gpt"', { ...DEVELOP_ARGS, plans: [{ id: 'block-a', planPath: 'plans/bus.md', mode: 'feature', gate: 'build-only', model: 'gpt' }] }],
    ['suite', 'suite:"all"', { ...DEVELOP_ARGS, suite: 'all' }],
    ['sweep', 'sweep:"always"', { ...DEVELOP_ARGS, sweep: 'always' }],
    ['changePolicy', 'changePolicy:"lenient"', { ...DEVELOP_ARGS, changePolicy: 'lenient' }],
    ['backlogDir', 'a relative folder', { ...DEVELOP_ARGS, backlogDir: 'backlog/repo-0a1b2c3d' }],
    ['backlogDir', 'a folder inside target.repo', { ...DEVELOP_ARGS, backlogDir: 'E:/repo/backlog' }],
    ['launchDir', 'a launch folder of another stateDir', { ...DEVELOP_ARGS, launchDir: 'E:/r/runs/other/launch-1' }],
  ];
  for (const [path, what, args] of VALUES) {
    const msg = await throwsWith(engine, { args, respond: {} });
    ok(msg !== '', `${path} = ${what} throws: ${msg.slice(0, 50)}`);
  }

  // The message is the only place an operator sees the list, so a required arg the table has and it lacks stays hidden.
  const row = SWEEP.find((r) => r.engine === engine);
  const names = new Set(row.required.map((e) => (typeof e === 'string' ? e : e.path).split('.')[0]));
  const missingRunId = await throwsWith(engine, { args: without(DEVELOP_ARGS, 'runId'), respond: {} });
  for (const name of names) ok(missingRunId.includes(name), `the missing-runId message names ${name}: ${missingRunId.slice(0, 80)}`);
}

// ---------------------------------------------------------------------------------------------
// review's control VALUES are present and wrong, never missing, so the deletion sweep cannot reach them.
// An inherited object name such as `constructor` must throw like any other illegal name.
// ---------------------------------------------------------------------------------------------
{
  const engine = 'workflows/audit/audit.mjs';
  section('audit.mjs kind defects — an illegal severity floor, change policy or launch folder throws instead of coercing');
  const VALUES = [
    ['reviewSeverity', 'reviewSeverity:"constructor", an inherited object name', { ...REVIEW_ARGS, reviewSeverity: 'constructor' }],
    ['changePolicy', 'changePolicy:"lenient"', { ...REVIEW_ARGS, changePolicy: 'lenient' }],
    ['launchDir', 'a launch folder of another stateDir', { ...REVIEW_ARGS, launchDir: 'E:/r/runs/other/launch-1' }],
  ];
  for (const [path, what, args] of VALUES) {
    const msg = await throwsWith(engine, { args, respond: {} });
    ok(msg !== '', `${path} = ${what} throws: ${msg.slice(0, 50)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// enhance's impact FLOOR is a control VALUE with a default, so the deletion sweep cannot reach it either.
// An inherited object name such as `constructor` must throw like any other illegal name.
// ---------------------------------------------------------------------------------------------
{
  const engine = 'workflows/audit/audit.mjs';
  section('audit.mjs kind enhancements — an illegal impact floor throws instead of coercing');
  for (const minImpact of ['constructor', 'nit']) {
    const msg = await throwsWith(engine, { args: { ...ENHANCE_ARGS, minImpact }, respond: {} });
    ok(msg !== '', `minImpact = "${minImpact}" throws: ${msg.slice(0, 50)}`);
  }
  const legal = await throwsWith(engine, { args: { ...ENHANCE_ARGS, minImpact: 'high' }, respond: {} });
  ok(legal === '', `minImpact = "high" is accepted: ${legal.slice(0, 50)}`);
}

// ---------------------------------------------------------------------------------------------
// refine-cycle's severity FLOOR is a control VALUE, not a missing arg, so the deletion sweep above cannot
// reach it: `critiqueSeverity` has a documented default, and OMITTING it is legal. A typo that coerced
// would silently redefine what a clean plan is — the floor decides which gaps count as gaps and which are
// demoted to the critique file's FYI section, and the loop ends on one round with no counted gaps.
// ---------------------------------------------------------------------------------------------
{
  const engine = 'workflows/refine/refine-cycle.mjs';
  section('refine-cycle.mjs — an illegal severity floor throws instead of coercing');
  const msg = await throwsWith(engine, { args: { ...REFINE_ARGS, critiqueSeverity: 'nit' }, respond: {} });
  ok(msg !== '', `critiqueSeverity = "nit" throws: ${msg.slice(0, 50)}`);
}
