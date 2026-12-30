// Flow-map scenarios for brainstorm-cycle — the CONCURRENT FAN-OUT shape.
// Contract + every derivation rule: the header of ../gen-flows.mjs. Regenerate with
// `node tools/gen-flows.mjs brainstorm`; `--check` fails the gate while FLOW.md is stale.
//
// The engine returns no `status` at all, so BOTH non-throwing exits need a declared `terminal` —
// "variations produced" and "every generator failed" are genuinely different outcomes and would
// otherwise collapse into one blank end node.

const LAUNCH_DIR = 'E:/flow/runs/flow/launch-1';
const base = {
  runId: 'flow',
  root: 'E:/flow',
  launchDir: LAUNCH_DIR,
  brief: 'Design a landing page for a developer tool',
  lenses: ['minimalist', 'bold editorial', 'playful'],
};

const GEN = { entry: 'index.md', summary: 'one line', relayed_request: false };

export default {
  engine: 'workflows/brainstorm/brainstorm-cycle.mjs',
  out: 'workflows/brainstorm/FLOW.md',
  title: 'brainstorm-cycle',
  scenarios: [
    {
      name: 'three lenses',
      when: 'every generator returns a variation',
      args: base,
      respond: { generate: GEN },
      terminal: 'variations produced',
    },
    {
      // A dead agent inside parallel() resolves to null rather than throwing; the lens lands in `failed`
      // as an `{ id, stage }` entry and the run still returns its other variations.
      name: 'one generator dies',
      when: 'one lens produces nothing',
      args: base,
      respond: { 'generate:playful': null, generate: GEN },
      terminal: 'variations produced',
    },
    {
      name: 'every generator dies',
      when: 'no lens produced anything',
      args: base,
      respond: { generate: null },
      terminal: 'nothing produced (every generator failed)',
    },

    // ---- the throw sites, in the order the engine checks them ------------------------------------
    // The guard on the parse itself. `args` reaches an engine verbatim from the Workflow tool, so a
    // hand-built payload with a missing `}` arrives as an unparseable STRING rather than an object.
    { name: 'malformed args JSON', when: 'args is a string that is not valid JSON', args: '{broken' },
    { name: 'no runId', when: 'args carry no runId', args: {} },
    { name: 'no root', when: 'args.root is missing', args: { runId: 'flow' } },
    // A role map that coerced would send an agent to an unintended model or effort without a word in any log line.
    { name: 'models is not an object', when: 'models is an array in place of an object', args: { ...base, models: ['opus'] } },
    { name: 'models names an unknown role', when: 'models carries a key outside generate', args: { ...base, models: { planner: 'opus' } } },
    { name: 'models names an unknown model', when: 'models maps a role to a model outside opus | sonnet | haiku | fable', args: { ...base, models: { generate: 'gpt' } } },
    { name: 'efforts names an unknown level', when: 'efforts maps a role to a level outside low | medium | high | xhigh | max', args: { ...base, efforts: { generate: 'ultra' } } },
    { name: 'agentTypes names an unknown role', when: 'agentTypes is not an object, carries a key outside generate, or maps one to a blank name', args: { ...base, agentTypes: { planner: 'my-planner' } } },
    { name: 'notes missing a path', when: 'notes lacks dir or survey, or names a relative path', args: { ...base, notes: { dir: 'E:/flow/notes' } } },
    // Each launch writes every lens folder in its own launch folder, so a launch without one, or with a
    // folder outside the stateDir, would write where another launch did.
    { name: 'no launch folder', when: 'args.launchDir is missing or blank', args: { ...base, launchDir: undefined } },
    { name: 'launch folder outside the stateDir', when: 'args.launchDir is not a launch-<n> folder directly inside the stateDir', args: { ...base, launchDir: 'E:/flow/runs/other/launch-1' } },
    { name: 'no brief', when: 'neither brief nor planPath', args: { runId: 'flow', root: 'E:/flow', launchDir: LAUNCH_DIR, lenses: ['a'] } },
    // Every arg value check shares one throw site, so one scenario covers it. A value the engine dropped or resolved elsewhere in its place would end in an ordinary result.
    { name: 'references passed as one path', when: 'args.root, target, constraints, outputFormat, kind, brief, planPath, references or a lens is not of the form the engine reads, such as references passed as one path', args: { ...base, references: 'E:/docs/brand.md' } },
    { name: 'no lenses', when: 'args.lenses is empty', args: { runId: 'flow', root: 'E:/flow', launchDir: LAUNCH_DIR, brief: 'b' } },
    {
      name: 'colliding lens ids',
      when: 'two lenses slug to one folder',
      args: { runId: 'flow', root: 'E:/flow', launchDir: LAUNCH_DIR, brief: 'b', lenses: ['Fast path', 'fast-path'] },
    },
    // A run launched inside a user turn relays that message to every generator, and a generator says so.
    { name: 'a user request is relayed', when: 'a generator reports a user request relayed into its context', args: base, respond: { generate: { ...GEN, relayed_request: true } } },
  ],
};
