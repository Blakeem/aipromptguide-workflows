// =============================================================================
// Shared prompt fragment
// =============================================================================
const ENV = `THE PLAN FILE (read it VERBATIM): ${PLAN_PATH}
THE TARGET REPO (read-only - grep it): ${REPO}  (lang=${TARGET.lang ?? '?'}, framework=${TARGET.framework ?? '?'})
CONVENTIONS the plan must fit: ${CONVENTIONS}
${CONVENTION_FILES.length ? `CONVENTION FILES (the target's own rules, which the CONVENTIONS line above indexes. Read each one in full):
${CONVENTION_FILES.map((p) => `  - ${p}`).join('\n')}
` : ''}${REFERENCE_P ? `REFERENCE - a completed example the plan should mirror: ${REFERENCE_P}\n` : ''}`;

// A replay meets the files its interrupted attempt left in the launch folder, and the Write tool refuses to
// overwrite a file the agent has not read. An agent that ignores the refusal reports a file it never wrote.
const REPLACE_NOTE = 'The file exists before you write it only when an interrupted attempt of this launch left it, which a replay meets, so Read it first, if it exists, and then replace its entire content.';
const WROTE_NOTE = 'A write the tool rejected has not written the file, so report a file as written (a wrote flag true, a count of files written, or the path or id of a file returned) only after the tool reported success.';
// Agents that edited files through a Bash command or a script it carried lost backslashes, in single quotes too.
const FILE_WRITE_NOTE = 'Write file content, and any script that edits a file, with the Write or Edit tool, since text sent through a Bash command can lose backslashes and alter backticks. Read a file with the Read tool before your first Edit of it, since the Edit tool refuses a file its agent has not read.';
// A launch inside a user turn relays that turn's message to every agent (root CLAUDE.md, "Launch from a notification turn").
// A relaunch reserves a new launch folder. A replay keeps its launch's folder, so its pre-launch command reserves none.
// A relaunch parses the plan first, as guide §0 step 5 does, so a plan that fails the parse costs no agent.
const LIST_CMD = `node '${BLOCK_TOOL}' '${PLAN_PATH}' --list`;
const LAUNCH_PATH = 'start the pre-launch command with run_in_background, end the turn, and call the Workflow tool in the turn its notification starts';
const LAUNCH = `run ${LIST_CMD} in the foreground, and once it exits 0, ${LAUNCH_PATH}. That pre-launch command is node '${LAUNCH_TOOL}' reserve '${STATE_DIR}' --keep '${PLAN_PATH}', and launchDir is the folder it prints`;
const REPLAY = `${LAUNCH_PATH}. A replay keeps its launchDir, so that pre-launch command is ${LIST_CMD}, which reserves no launch folder`;
// A run launched from another project loads no guide, so each role's prompt carries principles #21's two kinds.
const TEXT_KINDS = `THE TWO KINDS OF PLAN TEXT. A plan block states the end goal, the requirements and the user's
decisions, and leaves the method to the developer. Every plan sentence is one of two kinds:
  - REQUIREMENT TEXT: the goal, a user decision, an acceptance criterion, text the block gives the
    developer to write word for word, a choice that must agree across blocks or with the repo and that a
    developer working one block cannot see (a name, a data shape, a file location, which existing pattern
    to follow), and a tool, dependency, command or API that the user chose or that research for the plan
    chose.
  - METHOD TEXT: every other statement of how the developer builds the block, such as a step order, an
    internal structure, an algorithm or code.
A sentence the REQUIREMENT TEXT list does not plainly name is REQUIREMENT TEXT when, without it, a
developer who reads only this block and the repo would build something the user or another block
rejects, since it then carries a user decision or a choice that developer cannot see. Any other such
sentence is METHOD TEXT.
A block's preamble \`key: value\` lines, such as \`gate\` and \`test_selector\`, are REQUIREMENT TEXT.`;
