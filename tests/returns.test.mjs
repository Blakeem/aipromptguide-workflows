// One return shape lets an operator act on the hand-back of any engine from nextStep alone, so nextStep holds the
// next action with the files and caveats it needs, and status carries no instruction.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSpecs } from '../tools/gen-flows.mjs';
import { REPO_ROOT, literalBlock, readHaltStatus, runTrace, section, ok } from './harness.mjs';

// Imported at run time, so a tree without the tool fails its own assertions and not the entire file.
const admin = await import(pathToFileURL(join(REPO_ROOT, 'tools/store-admin.mjs')).href).catch((err) => ({ loadError: err }));

const HALTING = ['develop', 'refine', 'decide'];
// The outcome tokens of each engine that returns one, and of a develop ledger row.
const OUTCOMES = {
  develop: ['done', 'run-complete', 'partial-slice', 'nothing-to-run', 'blocked', 'halted', 'stopped'],
  refine: ['converged', 'needs-answers', 'dismissal-contested', 'rounds-exhausted', 'blocked', 'halted'],
};
// The table that maps each halt kind to its outcome. A flow scenario traces only some kinds, so the test reads each entire table.
const OUTCOME_TABLES = { develop: 'HALT_OUTCOME', refine: 'OUTCOME' };
const ROW_OUTCOMES = ['done', 'done-unstaged', 'no-changes', 'blocked', 'backlogged'];
const RETIRED_KEYS = ['followups', 'gatherFailed', 'scrubFailed', 'sweepFailed'];
const STATUS_FORM = /^[^()]+ \(.+\)$/;
const INSTRUCTION = /\b(?:relaunch|resum|replay|re-?run|re-?invoke|inspect|check|unstage(?!d)|repair|restructure)\w*|\bstage (?:it|that|its)\b|\bnever stage\b/i;

// No engine list, so a new engine's flow spec is checked without an edit here.
const specs = await loadSpecs();
ok(!admin.loadError, `tools/store-admin.mjs loads, so each outcome is checked against ingest's reading of its status (${admin.loadError?.message ?? 'loaded'})`);

for (const spec of specs) {
  section(`${spec.name}: every return carries the shared return fields`);
  let returned = 0;

  for (const sc of spec.scenarios) {
    const trace = await runTrace(spec.engine, { args: sc.args, respond: sc.respond ?? {}, budget: sc.budget });
    if (trace.terminal.kind !== 'return') continue;
    returned++;

    const where = `${spec.name} "${sc.name}"`;
    const out = trace.out ?? {};
    // failed holds one { id, stage } per auxiliary agent that died, attested no file or returned a result the engine
    // could not fully match. id is the lens, source or unit id the agent served, or a single agent's role name.
    const failed = Array.isArray(out.failed) ? out.failed : [];
    const nextStep = typeof out.nextStep === 'string' ? out.nextStep : '';
    const stages = new Set(trace.calls.map((c) => String(c.opts.phase ?? '').toLowerCase()).filter(Boolean));
    const badEntries = failed.filter((e) => !(typeof e?.id === 'string' && e.id
      && typeof e.stage === 'string' && e.stage && stages.has(e.stage)));
    const unnamed = failed.filter((e) => typeof e?.id === 'string' && e.id && !nextStep.includes(e.id));
    const retired = RETIRED_KEYS.filter((k) => k in out);
    const halts = HALTING.includes(spec.name) || (spec.name === 'investigate' && out.phase === 'run');

    ok(nextStep !== '', `${where}: nextStep is a non-empty string`);
    ok(Array.isArray(out.failed), `${where}: failed is an array`);
    ok(!badEntries.length,
      `${where}: every failed entry has a non-empty string id and a stage that is the lowercased phase of an agent call${badEntries.length ? ` (got ${JSON.stringify(badEntries)})` : ''}`);
    ok(!unnamed.length, `${where}: nextStep names every failed entry's id${unnamed.length ? ` (missing ${unnamed.map((e) => e.id).join(', ')})` : ''}`);
    ok(!retired.length, `${where}: the return carries no retired key${retired.length ? ` (got ${retired.join(', ')})` : ''}`);
    ok(!failed.some((e) => e && typeof e === 'object' && 'unit' in e), `${where}: no failed entry has a unit key`);
    // A field that never changes tells the operator nothing, so only investigate, which runs two phases, returns phase.
    if (spec.name !== 'investigate') ok(!('phase' in out), `${where}: the return carries no phase key`);
    for (const entry of Array.isArray(out.ledger) ? out.ledger : []) {
      const status = String(entry?.status ?? '');
      ok(STATUS_FORM.test(status), `${where}: ledger ${entry?.id} status reads "<token> (<meaning>)" (got ${JSON.stringify(entry?.status)})`);
      ok(!INSTRUCTION.test(status), `${where}: ledger ${entry?.id} status carries no instruction (got ${JSON.stringify(entry?.status)})`);
    }
    if (!halts) continue;

    ok(typeof out.status === 'string' && out.status !== '', `${where}: status is a non-empty string`);
    ok(typeof out.halted === 'boolean', `${where}: halted is a boolean`);
    ok(typeof out.haltReason === 'string', `${where}: haltReason is a string`);
    ok(out.halted === (out.haltReason !== ''), `${where}: halted is true exactly when haltReason is non-empty`);
    ok(STATUS_FORM.test(String(out.status ?? '')), `${where}: status reads "<token> (<meaning>)" (got ${JSON.stringify(out.status)})`);
    ok(!INSTRUCTION.test(String(out.status ?? '')), `${where}: status carries no instruction (got ${JSON.stringify(out.status)})`);

    const tokens = OUTCOMES[spec.name];
    if (!tokens) continue;
    // A record of an engine version with no outcome field gets ingest's token from its status, so the two agree.
    const engine = `${spec.name}-cycle`;
    const statusOutcome = typeof admin.runOutcomeOf === 'function' ? admin.runOutcomeOf(engine, { status: out.status }).outcome : 'no export';
    ok(tokens.includes(out.outcome), `${where}: outcome is one of ${tokens.join(', ')} (got ${JSON.stringify(out.outcome)})`);
    ok(out.outcome === statusOutcome, `${where}: outcome is the token ingest reads from the head of status (got ${JSON.stringify(out.outcome)}, status gives ${JSON.stringify(statusOutcome)})`);
    ok(out.halted ? typeof out.haltKind === 'string' && out.haltKind !== '' : out.haltKind === null,
      `${where}: haltKind is a kind when halted is true and null when it is false (got ${JSON.stringify(out.haltKind)})`);
    for (const row of Array.isArray(out.ledger) ? out.ledger : []) {
      const rowStatusOutcome = typeof admin.ledgerOutcomeOf === 'function' ? admin.ledgerOutcomeOf({ status: row?.status }) : 'no export';
      ok(ROW_OUTCOMES.includes(row?.outcome), `${where}: ledger ${row?.id} outcome is one of ${ROW_OUTCOMES.join(', ')} (got ${JSON.stringify(row?.outcome)})`);
      ok(row?.outcome === rowStatusOutcome, `${where}: ledger ${row?.id} outcome is the token ingest reads from the head of its status (status gives ${JSON.stringify(rowStatusOutcome)})`);
      ok(row?.haltKind === null || (typeof row?.haltKind === 'string' && row.haltKind !== ''), `${where}: ledger ${row?.id} haltKind is a kind or null (got ${JSON.stringify(row?.haltKind)})`);
    }
  }

  ok(returned > 0, `${spec.name}: at least one flow scenario returns, so the rules above ran`);

  const tableName = OUTCOME_TABLES[spec.name];
  if (!tableName) continue;
  section(`${spec.name}: ${tableName} gives each halt kind the token at the head of its status`);
  const src = readFileSync(join(REPO_ROOT, spec.engine), 'utf8');
  const table = literalBlock(src, tableName) ?? {};
  const statuses = [...Object.entries(readHaltStatus(src)), ...Object.entries(literalBlock(src, 'COMMIT_HALT_STATUS') ?? {})];
  ok(statuses.length > 0, `${spec.name}: HALT_STATUS holds at least one halt kind, so the rule below ran`);
  for (const [kind, status] of statuses) {
    // The first word of a status is its token, such as BLOCKED for blocked and develop's "stopped on" for stopped.
    const head = status.split(' ')[0].toLowerCase();
    ok(table[kind] === head, `${spec.name}: ${tableName} maps ${kind} to ${JSON.stringify(head)}, the head of its status (got ${JSON.stringify(table[kind])})`);
  }
}
