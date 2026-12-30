// Flow-map scenarios for docs-cycle — a PER-SOURCE PIPELINE (gather → scrub) in round 1, under a bounded
// gap loop whose rounds each run one gap-fill gatherer.
// Contract + every derivation rule: the header of ../gen-flows.mjs. Regenerate with
// `node tools/gen-flows.mjs docs`; `--check` fails the gate while FLOW.md is stale.
//
// The engine returns NO `status` field at all, so every non-throwing scenario needs a declared
// `terminal`: its outcomes differ only in `rounds`/`unresolvedGaps`, never in a status string, and
// without a label they collapse into one blank end node.
//
// Coverage aimed at here: both exits of the gap loop (curated clean vs. a gap surviving the round
// budget), and the three per-source branches the coverage assertions CANNOT force — a dead web
// gatherer (scrubbed anyway: what it wrote is already on disk), a zero-file source (scrub SKIPPED, the
// run continues) and a repo source (scrub SKIPPED: only web captures carry HTML chrome). None throws
// and none has its own terminal, so this table is the only thing holding them in the diagram. Plus each
// of the throw sites.

const base = {
  runId: 'flow',
  root: 'E:/flow',
  brief: 'Integrate the payments API v2: auth, webhooks, error codes.',
  sources: [
    { id: 'api-reference', kind: 'web', focus: 'the official payments API reference (v2)' },
    { id: 'release-notes', kind: 'web', focus: 'the v2 release notes and migration guide' },
  ],
};

const GATHER = { files_written: 6, skipped: 2, relayed_request: false };
const SCRUB  = { files_cleaned: 4 };
const CURATE = {
  wrote_index: true, files: 11, deleted: 1, inconsistencies: 0,
  fidelity_checked: 3, fidelity_failures: 0, foreign_content: false, foreign_paths: [], gaps: [],
};
const CURATE_GAP = { ...CURATE, gaps: [{ kind: 'web', id: 'gap-r1-1' }] };

const CURATED = 'curated set indexed (no gaps left)';

export default {
  engine: 'workflows/docs/docs-cycle.mjs',
  out: 'workflows/docs/FLOW.md',
  title: 'docs-cycle',
  scenarios: [
    // ---- the pipeline, and both exits of the gap loop --------------------------------------------
    {
      name: 'two sources, one round',
      when: 'every source captures files and the curator finds no gap',
      args: base,
      respond: { gather: GATHER, scrub: SCRUB, curate: CURATE },
      terminal: CURATED,
    },
    {
      // The curator's gap spawns one gap-fill gatherer, which scrubs its own captures, then round 2
      // comes back clean.
      // Keyed off the round in the label, not a counter: every scenario is run more than once.
      name: 'gap-fill round',
      when: 'the curator returns a gap the next round fills',
      args: base,
      respond: {
        gather: GATHER,
        scrub: SCRUB,
        curate: (label) => (/r1$/.test(label) ? CURATE_GAP : CURATE),
      },
      terminal: CURATED,
    },
    {
      name: 'gap survives the budget',
      when: 'a gap is still open at maxRounds',
      args: base,
      respond: { gather: GATHER, scrub: SCRUB, curate: CURATE_GAP },
      terminal: 'gap(s) left open at the round budget',
    },

    // ---- the survivable per-source branches ------------------------------------------------------
    {
      // A dead gatherer resolves to null inside pipeline() rather than throwing. The scrubber still
      // runs for it ON PURPOSE — files it wrote before dying are on disk and need cleaning.
      name: 'a gatherer dies',
      when: 'a gatherer dies mid-capture',
      args: base,
      respond: { 'gather:release-notes': null, gather: GATHER, scrub: SCRUB, curate: CURATE },
      terminal: CURATED,
    },
    {
      // The gap-fill gatherer carries every gap of its round, so its death records each gap and the
      // round-2 curator still integrates whatever it wrote.
      name: 'the gap-fill gatherer dies',
      when: 'the gap-fill gatherer dies',
      args: base,
      respond: { 'gather:r2': null, gather: GATHER, scrub: SCRUB, curate: (label) => (/r1$/.test(label) ? CURATE_GAP : CURATE) },
      terminal: CURATED,
    },
    {
      // Zero files REPORTED is the other half of that pair: the pipeline returns early and the
      // scrubber is skipped for that source while the run carries on with the other.
      name: 'a source captures nothing',
      when: 'one source reports zero files',
      args: base,
      respond: { 'gather:release-notes': { files_written: 0, skipped: 9, relayed_request: false }, gather: GATHER, scrub: SCRUB, curate: CURATE },
      terminal: CURATED,
    },
    {
      // The kind check returns early the same way: only the web source beside it gets a scrubber.
      name: 'a repo source skips the scrubber',
      when: 'a repo source sits beside a web source',
      args: {
        ...base,
        target: { repo: 'E:/flow/project' },
        sources: [base.sources[0], { id: 'sdk-readme', kind: 'repo', focus: 'the SDK README and examples' }],
      },
      respond: { gather: GATHER, scrub: SCRUB, curate: CURATE },
      terminal: CURATED,
    },

    // ---- the throw sites ----------------------------------------------------------------------------
    // The guard on the parse itself. `args` reaches an engine verbatim from the Workflow tool, so a
    // hand-built payload with a missing `}` arrives as an unparseable STRING rather than an object.
    { name: 'malformed args JSON', when: 'args is a string that is not valid JSON', args: '{broken' },
    {
      // Fires only when EVERY source is empty in round 1 — distinct from the single zero-file source above.
      name: 'every source empty',
      when: 'no source captured anything in round 1',
      args: base,
      respond: { gather: { files_written: 0, skipped: 4, relayed_request: false } },
    },
    {
      name: 'dead curator',
      when: 'the curator dies',
      args: base,
      respond: { gather: GATHER, scrub: SCRUB, curate: null },
    },
    // One throw site serves every numeric bound. Without it a non-numeric maxRounds coerces to NaN and
    // the round loop never runs; a bad fidelitySample silently became 0, leaving the verbatim promise
    // asserted but never tested.
    { name: 'non-numeric bound', when: 'maxRounds is not an integer', args: { ...base, maxRounds: 'three' } },
    // A role map that coerced would send an agent to an unintended model or effort without a word in any log line.
    { name: 'models is not an object', when: 'models is an array in place of an object', args: { ...base, models: ['opus'] } },
    { name: 'models names an unknown role', when: 'models carries a key outside gather | scrub | curate', args: { ...base, models: { planner: 'opus' } } },
    { name: 'models names an unknown model', when: 'models maps a role to a model outside opus | sonnet | haiku | fable', args: { ...base, models: { gather: 'gpt' } } },
    { name: 'efforts names an unknown level', when: 'efforts maps a role to a level outside low | medium | high | xhigh | max', args: { ...base, efforts: { gather: 'ultra' } } },
    { name: 'agentTypes names an unknown role', when: 'agentTypes is not an object, carries a key outside gather | scrub | curate, or maps one to a blank name', args: { ...base, agentTypes: { planner: 'my-planner' } } },
    { name: 'notes missing a path', when: 'notes lacks dir or survey, or names a relative path', args: { ...base, notes: { dir: 'E:/flow/notes' } } },
    { name: 'no runId', when: 'args carry no runId', args: {} },
    { name: 'no root', when: 'args.root is missing', args: { runId: 'flow' } },
    { name: 'no brief', when: 'neither brief nor planPath', args: { runId: 'flow', root: 'E:/flow' } },
    { name: 'no sources', when: 'args.sources is empty', args: { runId: 'flow', root: 'E:/flow', brief: 'b' } },
    // Every arg value check shares one throw site, so one scenario covers it. A value the engine dropped or resolved elsewhere in its place would end in an ordinary result.
    { name: 'an unknown source kind', when: 'args.root, target, testbed, brief, planPath, outDir or a source is not of the form the engine reads, such as an unknown kind or a relative outDir', args: { ...base, sources: [{ id: 'local', kind: 'file', focus: 'the vendored spec' }] } },
    { name: 'colliding source ids', when: 'two sources slug to one directory', args: { ...base, sources: ['Fast path', 'fast-path'] } },
    // A run launched inside a user turn relays that message to every agent, and the first agent says so.
    { name: 'a user request is relayed', when: 'a gatherer reports a user request relayed into its context, so the scrubbers and the curator never run', args: base, respond: { gather: { ...GATHER, relayed_request: true }, scrub: SCRUB, curate: CURATE } },
    { name: 'a user request is relayed to the gap-fill gatherer', when: 'the gap-fill gatherer reports a user request relayed into its context', args: base, respond: { gather: (label) => (/r2$/.test(label) ? { ...GATHER, relayed_request: true } : GATHER), scrub: SCRUB, curate: CURATE_GAP } },
  ],
};
