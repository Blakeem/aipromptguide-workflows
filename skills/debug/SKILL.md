---
description: "Run the AIPG debug workflow, which reviews a repo or change for production defects and then fixes the triaged issue files with develop's fix mode. Use only when the user explicitly asks for the AIPG debug workflow."
argument-hint: "[repo/change to review, or inventory to fix]"
---

The user wants to run the **debug** dynamic workflow (review, then fix) on the task below. It is the
audit workflow's defects kind.

First, before any step of the guide, run the setup check
`node "${CLAUDE_PLUGIN_ROOT}/tools/onboard.mjs" check --root "${CLAUDE_PLUGIN_DATA}" --repo <target.repo>`,
where `<target.repo>` is the repo the run works on. When the task does not name that repo, ask the user
for it, since the working directory may be another repo. On `ready`, go on, after the store steps when
the line ends with `store=preview`. On `ask`, ask the questions
it prints in one AskUserQuestion call and run the save command it prints with the answers. The save
prints `ready` once nothing is missing. When either command exits 1, show the user its message, which
names the cause, and run it again once the cause is fixed. The Workflow tool launches only engines the
session can read, which is what the access question settles. When the user declines it, the user runs
the `/add-dir` command that question names for this session, and you pass `--access session` to the save and to each
later check in this session. A user who declines both gets no run, since the Workflow tool cannot read the engine.
In the store steps, run `node "${CLAUDE_PLUGIN_ROOT}/tools/store-admin.mjs" preview --root "${CLAUDE_PLUGIN_DATA}"`
and show the user its summary. Settle each gap that stays with the user, through the proposed map or `--rest` as
preview's `next:` line names, and ask whether to move the root now or later. On now, run
`node "${CLAUDE_PLUGIN_ROOT}/tools/store-admin.mjs" move --root "${CLAUDE_PLUGIN_DATA}"`. On later, run
`node "${CLAUDE_PLUGIN_ROOT}/tools/onboard.mjs" save --root "${CLAUDE_PLUGIN_DATA}" --repo <target.repo> --store later [--access session]`.
A session with no person to answer runs neither `move` nor the now-or-later question, and on `ask` it answers no
question itself and stops with no run, since each answer is the user's.

Read `${CLAUDE_PLUGIN_ROOT}/workflows/audit/CLAUDE.md` and follow it exactly, through its scope section
and its defects kind section.
Work the checklist's defects lists top to bottom.
Use these paths wherever the guide says "this checkout" or "the tool's own directory":

- Review engine `scriptPath`: `${CLAUDE_PLUGIN_ROOT}/workflows/audit/audit.mjs`, launched with
  `kind: defects`
- Launch tool (operator-side, the reserve command of the guide's §0 step 7):
  `${CLAUDE_PLUGIN_ROOT}/tools/launch.mjs`
- Fix engine `scriptPath` (develop in fix mode, guide `${CLAUDE_PLUGIN_ROOT}/workflows/develop/CLAUDE.md`):
  `${CLAUDE_PLUGIN_ROOT}/workflows/develop/develop-cycle.mjs`
- develop's `blockTool` arg: the args tool below prints it, so the spread args carry it, and develop
  throws without it. Never pass it by hand.
- develop's `launchDir` arg: the args tool below prints it when develop's pre-launch step passes
  `--reserve <stateDir>`, so the spread args carry it, and develop throws without it. Never pass it by
  hand.
- Args, status and triage tool (operator-side): `${CLAUDE_PLUGIN_ROOT}/tools/plan-edit.mjs`
- Onboarding tool (operator-side): `${CLAUDE_PLUGIN_ROOT}/tools/onboard.mjs`
- Store tool (operator-side): `${CLAUDE_PLUGIN_ROOT}/tools/store-admin.mjs`
- Project-settings tool (operator-side): `${CLAUDE_PLUGIN_ROOT}/tools/project-settings.mjs`
- Worktree tool (operator-side): `${CLAUDE_PLUGIN_ROOT}/tools/wt.mjs`
- Unit slicer (plain Node, run directly): `${CLAUDE_PLUGIN_ROOT}/workflows/audit/gen-units.mjs`
- `root` arg: `${CLAUDE_PLUGIN_DATA}`. Runs land in its `runs/<runId>/`. Never the plugin install dir,
  which is version-swapped on update.

$ARGUMENTS
