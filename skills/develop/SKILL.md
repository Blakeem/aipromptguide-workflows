---
description: "Run the AIPG develop workflow, which builds the todo blocks of approved plan files in feature, section and fix modes, then lands the accepted work on the current branch, staged or committed. It also works the project's backlog with the user. Use only when the user explicitly asks for the AIPG develop workflow."
argument-hint: "[plan file or blocks to build, or 'work the backlog']"
---

The user wants to run the **develop-cycle** dynamic workflow on the task below.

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

Read `${CLAUDE_PLUGIN_ROOT}/workflows/develop/CLAUDE.md` and follow it exactly.
When the task is to work the project's backlog, work only the steps its `## 0. Checklist` names for a
session that only works the backlog.
Otherwise, work its `## 0. Checklist` top to bottom.
Use these paths wherever the guide says "this checkout" or "the tool's own directory":

- Engine `scriptPath`: `${CLAUDE_PLUGIN_ROOT}/workflows/develop/develop-cycle.mjs`
- `root` arg: `${CLAUDE_PLUGIN_DATA}`. Runs land in its `runs/<runId>/`, plan files in its
  `plans/<runId>/`. Never the plugin install dir, which is version-swapped on update.
- `blockTool` arg: the args tool below prints it, so the spread args carry it, and the engine throws
  without it. Never pass it by hand.
- `launchDir` arg: the args tool below prints it when the guide's pre-launch step passes
  `--reserve <stateDir>`, so the spread args carry it, and the engine throws without it. Never pass it
  by hand.
- `rev` on a `plans` row: the args tool below prints it on the row of a plan in the store, so the spread
  args carry it. Never pass it by hand.
- Args tool (operator-side, before every launch, also applies finished runs' statuses, takes
  `--repo <target.repo>` as the guide's §2 step 3 says): `${CLAUDE_PLUGIN_ROOT}/tools/plan-edit.mjs`
- Onboarding tool (operator-side): `${CLAUDE_PLUGIN_ROOT}/tools/onboard.mjs`
- Store tool (operator-side): `${CLAUDE_PLUGIN_ROOT}/tools/store-admin.mjs`
- Project-settings tool (operator-side): `${CLAUDE_PLUGIN_ROOT}/tools/project-settings.mjs`
- Worktree tool (operator-side): `${CLAUDE_PLUGIN_ROOT}/tools/wt.mjs`

$ARGUMENTS
