// The runtime rejects an agent return that breaks the schema of its call, so a table return that breaks it
// draws a path in the generated flow maps and prompt snapshots that no real run takes. The harness checks no
// schema, so each table scenario runs through the simulator of the dwfb that build-check.test.mjs runs.
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSpecs } from '../tools/gen-flows.mjs';
import { REPO_ROOT, DWFB_PACKAGE, dwfbRouteOf, dwfbRoutesOf, toResponder, removeTree, section, ok, eq } from './harness.mjs';

// Well above the low reads of develop.flow.mjs's budget floor, so a change of their count needs no edit here.
const FLOOR_READ_LIMIT = 10;

// 120,000 per call leaves the run under the floor after block-a, where the table's floor stops it.
const DEVELOP_FLOOR = {
  budget: (budget) => ({ total: budget.total, spent: 0, spentPerCall: 120_000 }),
  settle: settleFloor,
};

// simulate takes a budget of numbers only, and these table budgets hold functions.
const BUDGET_STAND_INS = {
  develop: {
    'token budget floor': DEVELOP_FLOOR,
    'token budget floor before the sweep': DEVELOP_FLOOR,
  },
  investigate: {
    'token budget floor': {
      budget: (budget) => ({ total: budget.total ?? null, spent: budget.total - budget.remaining() }),
    },
  },
};

const PROBE_SCRIPT = `export const meta = { name: 'schema-probe', description: 'one call whose schema requires done' };
return await agent('Report whether the work is done.', { label: 'ask', schema: { type: 'object', properties: { done: { type: 'boolean' } }, required: ['done'] } });
`;

/**
 * The develop floor keeps the live calls of a run its responder answered, and the next run of the table in
 * this process stops before block-a until remaining() reads it. Reads it until it reads full.
 */
function settleFloor(budget) {
  let left = budget.remaining();
  for (let reads = 1; left !== budget.total && reads < FLOOR_READ_LIMIT; reads++) left = budget.remaining();
  return left === budget.total;
}

/** Why the simulation stopped or never ran, or null when it ran to its end. */
function stopOf(end) {
  if (end.kind === 'stopped') return `stopped (${end.reason}): ${end.message}`;
  if (end.kind === 'refused') return `refused: ${end.findings.map((f) => f.message).join('; ')}`;
  return null;
}

/** The scenario as simulate() takes it: a respond function of the call and a budget of numbers. */
function scenarioOf(tableName, sc) {
  const responder = toResponder(sc.respond ?? {});
  const standIn = BUDGET_STAND_INS[tableName]?.[sc.name];
  // The harness gives {} for an unscripted label, and the flow maps draw that return. null scripts a dead agent.
  const respond = (call, earlierCalls) => {
    const scripted = responder(call.label ?? '', call.prompt, earlierCalls);
    return scripted === undefined ? {} : scripted;
  };
  const scenario = { name: sc.name, respond };
  // The runtime hands a script JSON args, so a key a table sets to undefined, such as launchDir, is absent.
  if (sc.args !== undefined) scenario.args = JSON.parse(JSON.stringify(sc.args));
  if (sc.budget !== undefined) scenario.budget = standIn ? standIn.budget(sc.budget) : sc.budget;
  return scenario;
}

/** The scenario's stop, or the message of the error simulate() rejected it with. */
async function stopOfRun(simulate, script, scenario) {
  try {
    return stopOf((await simulate({ script, scenario })).end);
  } catch (e) {
    return `simulate() rejected the scenario: ${e.message}`;
  }
}

const env = process.env.DWFB ?? '';
const route = dwfbRouteOf(env, REPO_ROOT);
const entry = join(route.folder, 'src', 'index.js');
if (route.skip) {
  section('every scripted return passes the schema of its call');
  ok(true, 'skipped: DWFB=none, so no scripted return was checked against its schema');
} else if (!existsSync(entry)) {
  section('every scripted return passes the schema of its call');
  const pinned = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).devDependencies?.[DWFB_PACKAGE];
  ok(false, `no dwfb at ${entry}. ${dwfbRoutesOf(env, route.installed, pinned)}`);
} else {
  const { simulate } = await import(pathToFileURL(entry).href);

  section('the check stops a return that lacks a required key');
  {
    const dir = mkdtempSync(join(tmpdir(), 'aipg-scenario-returns-'));
    try {
      const script = join(dir, 'probe.mjs');
      writeFileSync(script, PROBE_SCRIPT);
      const lacking = await stopOfRun(simulate, script, { name: 'lacks done', respond: () => ({}) });
      ok(String(lacking).startsWith('stopped (breaks-schema): '), `a return with no done stops with breaks-schema (got ${lacking})`);
      eq(await stopOfRun(simulate, script, { name: 'holds done', respond: () => ({ done: true }) }), null, 'a return that holds done runs to its end');
      const unscripted = await stopOfRun(simulate, script, scenarioOf('probe', { name: 'unscripted', respond: {} }));
      ok(String(unscripted).startsWith('stopped (breaks-schema): '), `an unscripted label is checked as the {} the harness gives (got ${unscripted})`);
      eq(await stopOfRun(simulate, script, scenarioOf('probe', { name: 'dead', respond: { ask: null } })), null, 'a null return, a dead agent, runs to its end');
    } finally {
      removeTree(dir);
    }
  }

  // No table list, so a new table is checked without an edit here.
  const specs = await loadSpecs();

  section('the develop budget floor reads full again after a run that left its state');
  {
    const floor = specs.find((s) => s.name === 'develop')?.scenarios.find((sc) => sc.name === 'token budget floor');
    ok(floor !== undefined, 'the develop table holds the "token budget floor" scenario a stand-in budget names');
    if (floor) {
      toResponder(floor.respond)('acceptance block-a r1', '', [{ label: 'develop block-a r1' }]);
      ok(settleFloor(floor.budget), 'a floor its responder saw a call on reads full after the settle');
    }
  }

  for (const spec of specs) {
    section(`${spec.name}: every scripted return passes the schema of its call`);
    const script = join(REPO_ROOT, spec.engine);
    ok(spec.scenarios.length > 0, `${spec.name} holds at least one scenario (got ${spec.scenarios.length})`);
    for (const sc of spec.scenarios) {
      const stop = await stopOfRun(simulate, script, scenarioOf(spec.name, sc));
      ok(stop === null, `${spec.name} "${sc.name}" runs with no stop${stop ? `: ${stop}` : ''}`);
      const settle = BUDGET_STAND_INS[spec.name]?.[sc.name]?.settle;
      if (settle) ok(settle(sc.budget), `${spec.name} "${sc.name}": the budget floor reads full after the run, so a later run in this process starts clean`);
    }
  }
}
