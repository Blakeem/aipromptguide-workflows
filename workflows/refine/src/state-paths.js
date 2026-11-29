// An INSTALLED plugin keeps run-state (ROOT) in its data dir and tools/ in its versioned cache, so no path
// derived from ROOT names the tool. The editor re-validates through it, and the parse-halt log line and nextStep name it.
if (typeof A.blockTool !== 'string' || !A.blockTool.trim()) {
  throw new Error(`Missing args.blockTool: pass the path of the plan-block.mjs that the check \`node <plan-block.mjs> <planPath> --list\` runs before the pre-launch command (refine guide §0 step 5). Got ${JSON.stringify(A.blockTool)}.`);
}
const BLOCK_TOOL  = abs(A.blockTool);
// launch.mjs sits beside plan-block.mjs in tools/, in a checkout and in an installed plugin alike.
const LAUNCH_TOOL = `${BLOCK_TOOL.slice(0, BLOCK_TOOL.lastIndexOf('/'))}/launch.mjs`;

const critiqueFile = (r) => `${LAUNCH_DIR}/plan-critique-${r}.md`;  // one per round of this launch, the critic's full findings
const DISMISSED    = `${STATE_DIR}/DISMISSED-PLAN.md`;              // the editor's declined gaps, one line each, kept across launches
const NEEDS_USER   = `${STATE_DIR}/NEEDS-USER.md`;                  // questions in full, kept across launches; ends the run needs-answers
