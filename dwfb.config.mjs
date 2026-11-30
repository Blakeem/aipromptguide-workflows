// The workflows that dwfb build writes from source. Each `out` is the engine file that skills and guides name.
export default {
  workflows: [
    { entry: 'workflows/refine/src/entry.js', out: 'workflows/refine/refine-cycle.mjs' },
    { entry: 'workflows/decide/src/entry.js', out: 'workflows/decide/decide-cycle.mjs' },
    { entry: 'workflows/investigate/src/entry.js', out: 'workflows/investigate/investigate-cycle.mjs' },
    { entry: 'workflows/brainstorm/src/entry.js', out: 'workflows/brainstorm/brainstorm-cycle.mjs' },
    { entry: 'workflows/docs/src/entry.js', out: 'workflows/docs/docs-cycle.mjs' },
    { entry: 'workflows/audit/src/entry.js', out: 'workflows/audit/audit.mjs' },
    { entry: 'workflows/develop/src/entry.js', out: 'workflows/develop/develop-cycle.mjs' },
  ],
};
