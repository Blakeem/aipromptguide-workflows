if (!A || !A.runId) {
  throw new Error('args must include at least { runId, root, planPath, blockTool, launchDir, target:{repo} }; got typeof=' + (typeof args));
}
// `root` is REQUIRED setup the main agent supplies (#4 - no in-engine "find my cwd" agent). It is the
// absolute path the run-state dir hangs off, normally the workflow tool's own directory.
if (!A.root) {
  throw new Error('args.root is required: pass the ABSOLUTE path the run-state should hang off (normally this workflow tool\'s own directory). The engine no longer spawns an agent to auto-detect it.');
}
// The plan file is the whole subject of this loop - the critic reads it and the editor rewrites it - so
// there is no inline plan and no default. An omitted path would spawn an opus critic against nothing and
// return a plausible clean round for a plan it never saw.
if (typeof A.planPath !== 'string' || !A.planPath.trim()) {
  throw new Error('args.planPath is required: pass the ABSOLUTE path to the plan FILE this loop converges. There is no inline plan and no default - both roles read that one file and the editor rewrites it, so an omitted path would critique nothing and report a clean plan.');
}
// `target.repo` is REQUIRED and has NO default. `abs()` resolves a relative path against ROOT, i.e. the
// workflow tool's own directory - so a fallback would have the critic grep THIS repo and clear a plan it
// never checked against the code it is about.
if (typeof A.target?.repo !== 'string' || !A.target.repo.trim()) {
  throw new Error('args.target.repo is required: pass the ABSOLUTE path to the TARGET git repo the plan builds in. There is no default - the critic verifies every block against real code, and an omitted repo would resolve to this workflow tool\'s own directory and clear a plan it never checked.');
}
