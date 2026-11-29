// The workflows that dwfb build writes from source. Each `out` is the engine file that skills and guides name.
export default {
  workflows: [
    { entry: 'workflows/refine/src/entry.js', out: 'workflows/refine/refine-cycle.mjs' },
  ],
};
