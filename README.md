# AI Prompt Guide Workflows

**[aipromptguide.com](https://aipromptguide.com)** · A collection of production ready **Claude Code
dynamic workflows** and the design principles they're built to. The workflows hold the prompts and
orchestration that *guide the AI* through real engineering work.

Each workflow is a background **Workflow engine** (a `.mjs` script) paired with a `CLAUDE.md` operator
guide. The guide is the prompt. It drives **plan mode** and the human approval gate *outside* the engine,
then runs the engine to do the work. The **build** workflow builds in a worktree of its own and lands
the test-verified result on your current branch, staged for you to commit or committed for you, as you
chose at setup. The **generative** ones leave cited files for you to use and never commit.

## The workflows

| Workflow | Trigger | Flow | Use it for |
|----------|---------|------|------------|
| **[develop](workflows/develop/)** | `/aipg:develop` | [map](workflows/develop/FLOW.md) | **Build** the blocks of an approved plan file. Each block is one bounded feature, one slice of a migration across many call sites, or one triaged issue inventory. The accepted work lands on your branch, staged or committed. |
| **[refine](workflows/refine/)** | `/aipg:refine` | [map](workflows/refine/FLOW.md) | **Review** a plan file before develop builds it. A critic checks each block against the code for defects only, and an editor folds each gap into the plan. It stops after one clean round. |
| **[audit](workflows/audit/)** | `/aipg:debug`, `/aipg:enhance` | [defects](workflows/audit/FLOW-defects.md), [enhancements](workflows/audit/FLOW-enhancements.md) | **Audit** a repo or change in one of two kinds. `/aipg:debug` runs the defects kind, which **finds production defects**. Each unit's issues are written as a fix-mode plan file that develop builds once you triage it. An inventory from manual testing or bug reports works the same way. `/aipg:enhance` runs the enhancements kind, which finds what a working system could do *better*. One lens per angle → verified, impact-scored proposals you triage. Nothing auto-applied. |
| **[brainstorm](workflows/brainstorm/)** | `/aipg:brainstorm` | [map](workflows/brainstorm/FLOW.md) | **Diverge**: one fully-committed variation per lens (designs, ideas) for you to pick or combine. No AI verdict. |
| **[decide](workflows/decide/)** | `/aipg:decide` | [map](workflows/decide/FLOW.md) | **Converge**: a bounded investigator chain → one weighted decision matrix → a ranked answer that a final reviewer verifies against its sources. |
| **[investigate](workflows/investigate/)** | `/aipg:investigate` | [map](workflows/investigate/FLOW.md) | **Search**: find an answer that already exists and qualify it against fixed **pass/fail** criteria, until nothing qualifying is left unsearched. |
| **[docs](workflows/docs/)** | `/aipg:docs` | [map](workflows/docs/FLOW.md) | **Provision**: copy the docs a project needs **verbatim** (web/repo/files) → curate + index into a folder the LLM builds against. |

develop is the one **build** workflow. It writes the code, reviews it, and lands it on your branch,
staged or committed. refine and audit's defects kind produce the plan files develop builds. audit's
enhancements kind and the last four are **generative** and read only. They produce proposals, creative
options, a decision, a determination, or a curated doc set, with no code and nothing staged or committed.

Two pairs are worth keeping straight. For audit's two kinds, something the system gets **wrong** is a
defect, which the defects kind finds and develop fixes. Something it could do **better** is an
enhancement, which the enhancements kind proposes and you decide on. The two kinds share one engine and
keep their products apart, so an enhancement never enters the fix inventory. For `decide` and
`investigate`, decide fits when no established answer exists and the work is **weighing trade-offs**.
Investigate fits when the answer is already out there and the work is **finding it and proving it
fits**. The tell is whether missing a requirement is a trade-off or disqualifying.

All seven share the design rules in **[principles/](principles/)**, the
[Workflow Principles](principles/WORKFLOW-PRINCIPLES.md) (lean, file bus, no busy work).

**The Flow column is a diagram of what a run does.** It shows every agent, gate, loop and terminal
state, rendered inline by GitHub. Read one before starting a run you have not done before. The terminal
states are the part most worth knowing in advance, since "ran out of rounds" and "proved there
is no answer" are different results that look alike in a summary.

Those maps are **generated, never hand-drawn**. `tools/gen-flows.mjs` runs each engine against scripted
agent replies and watches which agents it spawns, so a diagram can only ever show a path that really
runs. So the generator is also a linter. It fails `node tests/run.mjs` when a map goes stale, when an engine
grows a branch no scenario reaches, or when `meta.phases` stops matching the phases the agents run
under.

### Exit survey

Ask Claude for an exit survey when you start a run. Every agent of the run then answers the questions in
[`tools/EXIT-SURVEY.md`](tools/EXIT-SURVEY.md) about the workflow, and the answers go to a folder outside
your project. Once the run ends, Claude gathers them into one `SURVEY.md` grouped by question and reports
the themes to you.

## Why it's built this way

This repo is a **Claude Code plugin** (`aipg`), and its skills are **thin and stable**. Each carries
*no* workflow prompt, only the install's resolved paths and a pointer to the matching
`workflows/<x>/CLAUDE.md`. That split is deliberate:

- **The prompt lives in the workflow, not the skill.** Plan mode (and its approval gate) must run
  *outside* a background Workflow, so the `CLAUDE.md` guide, not the engine, drives it. Loading a
  workflow the ordinary way wouldn't include that prompt. Pointing at the `CLAUDE.md` does.
- **One update moves everything together.** Skills, guides, engines and the `plan-block` tool ship as
  one plugin version, so there is nothing to copy or drift.

```
You run /aipg:develop  →  Claude reads the plugin's workflows/develop/CLAUDE.md  →  plan mode, the
refine review, then your approval  →  runs develop-cycle.mjs by path in a worktree  →  the result
lands on your branch, staged for you to review or committed
```

## Install (plugin)

```
/plugin marketplace add Blakeem/aipromptguide-workflows
/plugin install aipg@aipromptguide
```

The workflows land in the plugin cache, and run state goes to the plugin's persistent data dir
(`~/.claude/plugins/data/…`), outside every project. Then run one, such as
`/aipg:develop add a search_docs MCP tool. Plan it first.`

Since Claude Code only starts a workflow from a folder the session can read, the first run asks if
Claude can read the plugin folder. Say yes and a Read rule is added to your user settings. When Claude
Code puts the plugin's commands on the path, one rule per agent tool command is added too. These rules
stay in place when the plugin updates.

## Install (checkout, for development or driving workflows by path)

1. **Clone it anywhere** (in a project, gitignore it):

   ```bash
   git clone https://github.com/Blakeem/aipromptguide-workflows.git aipg
   echo "aipg/" >> .gitignore
   ```

2. **Open the checkout in Claude Code.** The root `CLAUDE.md` routes to each workflow's guide, with
   `root` = the checkout. To use the plugin's skills against a local clone, add it as a local
   marketplace instead, with `/plugin marketplace add ./aipg` and then `/plugin install aipg@aipromptguide`.

## One checkout, many projects

Every engine takes two separate paths, and they are deliberately **not** the same directory:

```
E:/myproject/          ← target.repo   the project itself, the folder holding .git
├── .git/
└── src/
E:/aipg/               ← root          run-state lands at E:/aipg/runs/<runId>/
├── runs/
└── workflows/
```

- **`target.repo`** is the repo being worked on. Agents run `git -C <target.repo> …` against it, and it
  is the only place code is ever changed or staged. develop passes a worktree of your project as
  `target.repo`, then lands the result in your project.
- **`root`** is the base the run-state hangs off. `<root>/runs/<runId>/` holds the review files and the
  ledgers. develop, refine, investigate's run phase and audit write each launch's review files, and
  decide and brainstorm every file of a launch, in a `launch-<n>/` folder of their own there, so a
  relaunch keeps every earlier launch's files. Normally the checkout's own folder, so nothing lands in your
  project.

Keeping them apart is what makes the blind review work. The issue files live outside the repo under
review, so a reviewer that is supposed to judge a diff on its own merits **cannot** wander into them.
develop, refine and audit's defects kind warn if you point run-state inside the target repo. develop and
refine also warn when a plan file resolves inside it.

It also means **one checkout can drive any number of projects**. Point `target.repo` at each in turn and
give each its own `runId`. The run-state stacks up under `root`, so you can queue work across several
repos and still read every trail in one place:

```
aipg/runs/api-v2-migration/     ← target.repo E:/work/api
aipg/runs/dashboard-search/     ← target.repo E:/work/dashboard
```

You never type these yourself. Tell Claude which project you mean and it fills them in as pre-run setup.
There is no default for `target.repo` on the engines that write code, because guessing wrong would point
a build, or a park's `git checkout`, at the wrong repo. They fail loudly instead.

**Installed as the plugin, the same two-path rule holds. Only `root` moves.** The plugin install dir
is version-swapped on every update, so run-state cannot live beside the engines there. The skills point
`root` at the plugin's persistent data dir instead, and everything stacks up the same way, still outside
every project:

```
~/.claude/plugins/cache/aipromptguide/aipg/<version>/   ← the engines (read-only, swapped on update)
~/.claude/plugins/data/aipg-aipromptguide/              ← root: runs/<runId>/ + plans/<runId>/
```

## Updating

Plugin: `/plugin` → **Installed** → `aipg` → update (auto-update lives under **Marketplaces**, off by
default). Skills, guides and engines move together, and every commit is a new version (`plugin.json`
carries no `version` field, so the git commit SHA is the version). Checkout:

```bash
cd aipg && git pull        # refreshes every workflow's CLAUDE.md + engine
```

## Changelog

See [docs/CHANGELOG.md](docs/CHANGELOG.md).

## Requirements

- **Claude Code** with the background **Workflow** capability.
- The target is a **git repository** (staging is how regressions are caught, and you do the commit
  unless develop's commit mode is on).
- **Build and test commands** for your project. You provide them, and the engines run them and read
  pass/fail.
- For frontend work: optionally a browser/MCP driver (Chrome DevTools MCP, Playwright, MCP inspector),
  else a `curl`/manual fallback.

## Support

If these workflows save you time, you can sponsor their development via
[GitHub Sponsors](https://github.com/sponsors/Blakeem).

## License

[MIT](LICENSE) © Blakeem
