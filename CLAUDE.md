# AI Prompt Guide workflows — router (for Claude)

This is the **AI Prompt Guide workflows** checkout (usually `aipg/`). This file routes and says what the
two modes of a state root are. It carries no workflow instructions. Each workflow's `CLAUDE.md` opens with
`## 0. Checklist`, whose opening lines say how to work it. Pick the match, then read that workflow's
`CLAUDE.md` and follow it exactly (it drives plan mode + approval *before* the engine runs):

| Want to… | Read & follow |
|----------|---------------|
| **Build** from an approved plan file: one bounded feature, an ordered roadmap of them, a migration across many call sites, or a triaged issue inventory. Each `## Plan:` block's `mode` (`feature`, `section`, `fix`) picks the frame | `workflows/develop/CLAUDE.md` |
| Work the project's **backlog**: the defects, cleanups, features and decisions develop left for later. Develop builds the ready entries and the user triages the rest, then fix mode builds them | `workflows/develop/CLAUDE.md`, the steps its `## 0. Checklist` names for a session that only works the backlog |
| **Refine** a plan file before develop builds it: a read-only critic under a fixed defect bar and a minimal-fold editor, until one clean round | `workflows/refine/CLAUDE.md` |
| **Audit** a repo or change, read-only, in one of two kinds. `kind: defects` (skill `/aipg:debug`) finds production defects, and its triaged issue files are fix-mode plan files develop builds. Bring your own inventory from manual testing the same way. `kind: enhancements` (skill `/aipg:enhance`) audits a system that already works through lenses → verified, impact-scored proposals you triage (nothing auto-applied) | `workflows/audit/CLAUDE.md` |
| **Brainstorm** several fully-committed variations (one per lens) for a human to pick/combine — creative, no AI verdict | `workflows/brainstorm/CLAUDE.md` |
| **Decide** among approaches — a bounded investigator chain → one weighted matrix → a ranked conclusion a final reviewer verifies | `workflows/decide/CLAUDE.md` |
| **Investigate** — find an answer that already exists and qualify it against fixed pass/fail criteria, until nothing qualifying is left unsearched | `workflows/investigate/CLAUDE.md` |
| Gather the **docs** a project needs — verbatim capture (web/repo/files) → curate + index into a working folder | `workflows/docs/CLAUDE.md` |
| Audit a workflow engine against the design rules | `principles/WORKFLOW-PRINCIPLES.md` and `principles/ENGINE-CHECKLIST.md` — e.g. as lenses in an audit defects run |
| Run several engine runs **in parallel** — one batch, one worktree per chain, landed into an integration branch | `docs/worktree-batches.md` (`tools/wt.mjs`) |

Right-size first: trivial one-liner/rename → just edit, no workflow. Then by intent. **Build** → author a
plan file (one `feature` block per bounded change, `section` blocks for one goal spanning many files,
each written to the principle "Process is explicit, and problem solving is the agent's"), refine it, approve
it, develop it. Find production defects → audit's defects kind, then develop its fix-mode files. **Audit for
enhancements** (what a working system could do better; human triages) → audit's enhancements kind; **diverge**
(creative options, human judges) → brainstorm; **converge** (AI concludes among options it generates) →
decide; **search** (the answer already exists; find it and prove it meets fixed criteria) → investigate;
**provision** (copy + curate the docs to build against) → docs. The last five are generative/read-only:
no code, no staging, no commit.

**Defect vs. enhancement is the sharpest split here.** audit's two kinds share one engine and keep their
products apart: a defects run ends in a closed issue inventory that develop's fix mode builds, an
enhancements run ends in proposals the user triages, and an improvement list never enters the fix
inventory, since it would not converge the way the closed inventory does.

**Decide vs. investigate is the other one.** If you want to trade requirement A off against requirement B,
that is decide's weighted matrix. If missing A is simply disqualifying, that is investigate's pass/fail gate.

**Into the plan bus.** The generative workflows feed develop through plan files you author from their
outputs. An enhancements audit's approved proposals map by class: ADOPT → a feature-mode block, a ROADMAP
proposal spanning many call sites → a section-mode block, a proposal the verifier flagged `is_defect` → a
hand-authored fix-mode block in the defects verifier's format. brainstorm's picked variation, decide's
conclusion, and investigate's determination feed a plan's design section — convention, not tooling.
Authored blocks then flow refine → your approval → develop, and a defects audit writes fix-mode blocks
develop consumes directly.

Each engine loads **by path** (no global registry): pass `scriptPath` = the absolute path to the
workflow's `.mjs`. Its `CLAUDE.md` covers the full flow, args, and contracts.

**Launch from a notification turn.** The Workflow runtime copies the user message of the launching turn
into every agent's prompt, ahead of its task. That breaks blind placement, and a sonnet agent may follow
the message over its task. A turn started by a background task's notification carries no user message.
So run the workflow's pre-launch command with `run_in_background`, and call the Workflow tool in the turn
its notification starts. A notification that arrives inside a tool result does not start a new turn, so end
the turn after starting the pre-launch command. The pre-launch command is `plan-edit.mjs args` with
`--reserve <stateDir>` for develop, `plan-edit.mjs refine <planPath> --reserve <stateDir> --repo
<target.repo>` for refine (the same without `--reserve` on a replay), `launch.mjs reserve <stateDir>
--keep options` for investigate's run phase, `launch.mjs reserve <stateDir> --keep issues` for audit's
defects kind, `launch.mjs reserve <stateDir> --keep proposals` for its enhancements kind,
`launch.mjs reserve <stateDir>` for decide and brainstorm, and `git -C <target.repo> status --short` for
docs, investigate's refine phase and the replays of investigate's run phase, decide and brainstorm
(`node --version` when the run has no `target.repo`). Agents receive the auto-memory index the session
loaded at its start, so a line already loaded stays in every run of that session. A `MEMORY.md` index
line holds settled facts and pointers, and neither it nor a topic file it points to holds the plan or goal
of work a run is building, since every agent of the run reads that index.

**Two paths, never the same directory:** `target.repo` = the project being worked on (the folder holding
its `.git`); `root` = where run-state lands (`<root>/runs/<runId>/`), normally this checkout. Keeping
them apart is what keeps the issue files out of reach of the blind reviewer, and is what lets one
checkout drive many projects. The engines that write code **throw** rather than default `target.repo` —
see the root README, "One checkout, many projects".

**This repo is also the `aipg` Claude Code plugin** (manifests in `.claude-plugin/`, entry points in
`skills/<x>/SKILL.md` → `/aipg:<x>`). Installed, the skills resolve the plugin paths and point `root`
at the plugin's persistent data dir instead of a checkout. The Workflow tool refuses a `scriptPath`
the session cannot already read, and an installed plugin's folder is outside every project. So each
skill first runs `tools/plugin-access.mjs`, which adds the Read rules for the plugin folder and, when the
plugin's `bin/` launchers are on the path, one rule per launcher command, once the user agrees. These
rules stay in place when the plugin updates. The develop and debug skills run `tools/onboard.mjs` in its
place, which asks for that access together with every other setup answer the repo and its root are
missing. Rename an engine, guide, `tools/plan-block.mjs`, `tools/plan-edit.mjs`, `tools/launch.mjs`,
`tools/plugin-access.mjs`, `tools/onboard.mjs`, `tools/project-settings.mjs`, `tools/store-admin.mjs`,
`tools/wt.mjs` or `workflows/audit/gen-units.mjs` and the matching `skills/<x>/SKILL.md` paths must move
with it. An agent tool, one of the five that
`tools/CLAUDE.md` says agents run, is renamed together with its launcher `bin/aipg-<name>`. The debug and
enhance skills both launch `workflows/audit/audit.mjs`, each with its kind.

**Want to see what a run actually does?** Each workflow ships a generated `FLOW.md` beside its engine
(`workflows/<x>/FLOW.md`; audit's are `FLOW-defects.md` and `FLOW-enhancements.md`) — every agent, gate,
loop and terminal state, drawn from real traced runs. Read one before driving a workflow you have not run
before. Edit an engine and you must re-run `node tools/gen-flows.mjs`, or the suite goes red. Each engine
is a script built from source, so edit its source under `workflows/<x>/src/` or `workflows/shared/` and
build first with `npx --no dwfb build` in the repo root, once `npm ci` has installed dwfb there. The flag
`--no` keeps npx from fetching and running a registry package named `dwfb` when none is installed.
The generator and the rest of the repo's own machinery are catalogued in [`tools/CLAUDE.md`](tools/CLAUDE.md).

**Want each agent's view of a run?** Pass the `notes` arg, which each workflow guide's args reference
describes. Every agent then answers `tools/EXIT-SURVEY.md`, and `tools/survey.mjs` gathers the answers.

**Changing anything here?** Read [`tests/CLAUDE.md`](tests/CLAUDE.md) first — the development gotchas. Read
[`principles/WORKFLOW-PRINCIPLES.md`](principles/WORKFLOW-PRINCIPLES.md) too before you change an engine, a
prompt or a guide. Above all: a defect found in one engine is usually in its siblings too — grep before
you call it fixed. Work the §8 steps of `tests/CLAUDE.md` in order. `node tests/run.mjs` is the gate, so
point a workflow's `gates.build`/`gates.test` at it when working on this repo.

## The two modes of a state root

A state root is in file mode or in store mode. In file mode the root holds no marker file
`aipg-store.mode`. Each plan file holds its block statuses in its status lines and is its own only
revision. `plan-edit.mjs set` and the fold of `plan-edit.mjs args` change the statuses in the file, and an
edit of the file changes the plan. In store mode the root holds the marker. The store
`<root>/aipg-store.db` holds the statuses and the revisions of each store plan, and the plan file is a
display of the store that each `plan-edit.mjs` command writes back. `plan-edit.mjs set` and the fold of
`plan-edit.mjs args` and `store-admin.mjs fold` change the statuses in the store, and `plan-edit.mjs load`
and `plan-save.mjs` read an edit of the file into a new revision. A plan file under `<root>/plans/`
becomes a store plan at its first load, by `store-admin.mjs adopt` or by a `plan-edit.mjs` command that
loads it, such as `load`, `args` or `refine`. A plan file that holds a fix block and every backlog file
stay file plans in store mode. In store mode the entry files, each backlog file and audit issue file that
holds a fix block and each plan file under `<root>/plans/` that holds one, stay the files that agents, the
engine and the operator read and edit. Each command that folds, `store-admin.mjs fold`, `plan-edit.mjs args`
and `plan-edit.mjs refine`, loads every entry file into the store, `plan-edit.mjs args` after its own file
writes. An entry that leaves its file stays in the store marked gone. In store mode the ledger files of a
run, its declined findings, amendments, decisions and questions, stay the files its agents read and edit.
Each command that folds loads the ledger files of each develop and refine run with a launch the import did
not write. So the store holds in force each record that stands in its file with no retired mark, apart from a
question, which stays when it leaves its file. Each command that folds also loads, as documents, the round
files of each launch of engine `develop-cycle` or `refine-cycle` whose `reserve_case` is not `imported`, and
the notes folders that the runs of those launches name. The load of the entry files, the load of the ledger
files and the load of the round files and notes folders each print a line for each problem they find and
stop no command, apart from a busy store, which stops the command with an error that says to run it again.

`node tools/store-admin.mjs adopt --root <root>` switches a root whose store `store-admin.mjs import`
filled to store mode. The operator runs it while no run of the root is in flight. Nothing switches a root
back to file mode. Section 11 of the develop guide says what store mode changes for a develop run.

## House style

Write everything here — prompts, guides, reviews, commits, replies to me — **laconic by subtraction**
(principle "Write concisely, and edit by subtraction"): cut filler, what I already know, and the
irrelevant; never compress away what I need to act on.
