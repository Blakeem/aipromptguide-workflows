# brainstorm-cycle — operator guide (for Claude)

`brainstorm-cycle.mjs` generates several **distinct, fully-realized variations** of one creative thing —
a web/slideshow design, a product idea, a business-plan angle — one per **lens**, so the user can pick
one, ask for a hybrid, or cherry-pick across them. **Divergent and loose by design:** no scoring, no AI
review, no convergence. Built to `../../principles/WORKFLOW-PRINCIPLES.md` — a *generative* workflow
(no code, no staging, no commit).

## 0. Checklist

Work every step in order. Each step cites the section that holds its rule, and a step that opens with a
condition in parentheses runs only under it.

### Before the run

1. Check that the job is one creative problem worth exploring from at least 2 genuinely different angles
   (§1). Output: that problem, or the other path §1 names for the job.
2. Agree with the user the brief (what is designed or ideated, the goal, the audience) and the lenses, one
   per output, proposing 3 to 5 genuinely distinct lenses when the user has none (§2 step 1). Output: the
   brief and the lens list.
3. (for a complex brief) Author the shared requirements in `EnterPlanMode` (§2 step 2). Output: the
   requirements file.
4. (when step 3 ran) Get the user's approval of the requirements with `ExitPlanMode` (§2 step 2). Output:
   the user's approval.
5. Choose the `runId` and `root` args, with a new `runId` or `stateDir` in each case §3, "Relaunch vs. new
   run", names (§3, §6). Output: a value for each.
6. Set `lenses` to the list step 2 agreed, giving near-identical lenses an explicit `{ id, focus }` so the
   ids stay distinct after slugging (§3). Output: the `lenses` value.
7. Set `planPath` to the absolute path of step 3's requirements file when step 3 ran, and `brief` to step
   2's brief otherwise (§2 step 2, §3). Output: the `planPath` or `brief` value.
8. Choose the optional args the run needs: `outputFormat`, `kind`, `constraints`, `references`,
   `target.repo`, `target.lang`, `target.framework`, `models`, `efforts`, `agentTypes`, `stateDir` and, when
   the user wants the agents' feedback, `notes` (§6). Output: a value for each arg chosen.
9. Check that the `MEMORY.md` index this session loaded at its start, and each topic file it points to,
   holds no line on this run's plan or goal, and when one does, remove the line and launch from a new
   session. Then run `node <launch.mjs> reserve <stateDir>` with run_in_background, where `<launch.mjs>` is
   `tools/launch.mjs` of this checkout and `<stateDir>` is the absolute stateDir, or on a replay
   `git -C <target.repo> status --short` (`node --version` when the run has no `target.repo`), which
   reserves no launch folder. Then end the turn (§7, root `CLAUDE.md`, "Launch from a notification turn").
   Output: the index checked, and that tool call is the last one of this turn.
10. In the turn the notification starts, call Workflow with `scriptPath` set to the absolute path of
    `brainstorm-cycle.mjs`, the args steps 5 to 8 chose and `launchDir` set to the folder the reserve
    command printed, or on a replay to the replayed launch's `launchDir` (§2 step 3, §6, root `CLAUDE.md`,
    "Launch from a notification turn"). Output: the Workflow run id (`wf_...`).

### After the run

11. (when the run threw on a relayed user request) Relaunch through steps 9 and 10 with the same args and
    `runId` and a newly reserved `launchDir`. Stop this pass of the list there, and work it again from step
    11 once that run ends (§2, root `CLAUDE.md`, "Launch from a notification turn"). Output: the relaunch's
    Workflow run id.
12. (when `count` is 0) Tell the user the batch produced no output, and describe no variation (the return's
    `nextStep`). Output: the user told.
13. (when `count` is 0) Check that the brief or the `planPath` file is readable and that each lens focus is
    sane, then relaunch through steps 2 to 10 with the same `runId`, changing at those steps only each input
    the check found wrong. Stop this pass of the list there, and work it again from step 11 once that run
    ends (the return's `nextStep`). Output: the relaunch's Workflow run id.
14. (when `count` is above 0) Present each variation under `variationsDir`: relay its entry path with its
    one-line summary, open the entry as needed and walk the user through its distinct take, naming no
    winner (§2 step 4, §5, the return's `nextStep`). Output: each variation presented.
15. (when `count` is above 0 and `failed` is not empty) Tell the user that the lenses `failed` names produced
    nothing, and offer to re-run just those with the same `runId` (the return's `nextStep`). Output: the
    offer, made to the user.
16. (when the user accepts step 15's offer) Relaunch through steps 9 and 10 with the same args and `runId`,
    a newly reserved `launchDir` and `lenses` set to each entry of step 6's `lenses` value whose id `failed`
    names. The relaunch writes those lenses in its own launch folder, and the lenses that landed stay in the
    `variationsDir` of the run that offered the re-run, so present each lens from the `variationsDir` of the
    run that produced it (§3, "Relaunch vs. new run"). Stop this pass of the list there, and work it again
    from step 11 once that run ends (the return's `nextStep`). Output: the relaunch's Workflow run id.
17. (when the user picks a direction to build) Build it through `../develop/CLAUDE.md` §0 from its step 1
    through step 43, writing at its step 6 a plan file for that direction (§1, §5, the return's
    `nextStep`). Output: develop §0 step 37's summary.
18. (when the user wants the AI to conclude among options with a decision matrix) Run decide through
    `../decide/CLAUDE.md` §0 from its step 1 through step 23 (§1, §5, the return's `nextStep`). Output:
    decide §0 step 21's paths, told to the user, and decide §0 step 23's develop summary when decide built
    a pick.
19. (when `notes` is set) Run `node <survey's folder>/survey.mjs <notes.dir>` and report the themes, for
    this run and for each run that steps 17 and 18 launched with `notes` set (§6, `../develop/CLAUDE.md` §0
    step 44, `../decide/CLAUDE.md` §0 step 24). Output: the themes of each `SURVEY.md` it writes.

## 1. Scope (check FIRST)

Right size: one creative problem worth exploring from **several genuinely different angles** (≥2 lenses).
Too small (one obvious approach) → just produce it directly. Need the AI to *conclude* among options
(weighted decision matrix, a single answer) → that's **`decide-cycle`**, not this. Need to *build* a
chosen direction → a plan file built by **`develop-cycle`**. Brainstorm only diverges; the human judges.

## 2. The flow

Launch every run from a notification turn (root `CLAUDE.md`, "Launch from a notification turn").
Each generator says whether its context holds a relayed user request. When one does, the engine throws
once every generator returns.
Pick a `runId`. Every `Workflow` call loads by path: `scriptPath` = absolute path to
`brainstorm-cycle.mjs`, plus args. There is **one phase** and **no mid-run questions**, so settle
everything with the user first:

1. **Frame it with the user.** Agree the **brief** (what's being designed/ideated, the goal, audience)
   and the **lenses** — the variation axes, one per output. Propose 3–5 lenses yourself if the user has
   none (e.g. for a site: `minimalist`, `bold/editorial`, `corporate-trust`, `playful`; for a system
   idea: `efficiency-first`, `simplest`, `robustness-first`). The lens is the whole point — make them
   genuinely distinct, not shades of one idea.
2. **(Optional) Plan mode for a complex brief.** A one-line "design this landing page" needs no plan —
   pass it as `brief`. A complex problem (a business plan, a multi-surface system) deserves shared
   **requirements** every generator works from: author them in **`EnterPlanMode`**, `ExitPlanMode` to
   approve, and pass that file as `planPath` (absolute). All lenses read it verbatim.
3. **Run** the engine (one shot). It fans out one generator per lens into
   `<launchDir>/variations/<lens>/` and returns each entry path + a one-line differentiator.
4. **Present** the variations: follow the return's `nextStep`. It names how many variations landed,
   the files to show, every lens that produced nothing and where a chosen direction goes next.

## 3. Pre-run setup (your job — no setup agent)

- **`root` — REQUIRED:** the absolute base run-state hangs off (this checkout — or, from the installed
  aipg plugin, the persistent data dir the skill resolves, never the version-swapped install dir) so
  `runs/` lands outside any target repo.
- **`lenses` — REQUIRED:** the array you agreed in §2 (strings or `{ id, focus }`). Ids must stay
  distinct **after slugging** — a collision throws rather than sending two generators into one
  `variations/<lens>/` folder; give near-identical lenses explicit `{ id, focus }`.
- **`brief` OR `planPath` — one REQUIRED.**
- **`launchDir` — REQUIRED:** the folder that the pre-launch command `node <launch.mjs> reserve <stateDir>`
  prints (§0 step 9, §7).
- **Relaunch vs. new run.** Each launch writes every lens folder in its own launch folder (§7), so a
  relaunch with the same `runId` keeps every variation of an earlier launch. A re-run of only the failed
  lenses writes them in its own launch folder, and the lenses that landed stay in the earlier launch's
  folder. A lens folder holds a file before its generator runs only when an interrupted attempt of the same
  launch left it, which a replay meets. Each generator lists every file in its folder in a final "Files in
  this folder" section of its entry file and marks each file an interrupted attempt left, so such a file is
  visible when you present the entry. Use a new `runId` for a new creative problem.

## 4. Roles (in the engine)

One role. The JS conductor only fans out and passes paths; each generator is fresh and throwaway.

- **Generator** (opus) — reads the brief (+ optional references + read-only repo context) and ITS lens;
  produces one complete variation fully committed to that lens; writes it into `variations/<lens>/`;
  lists every file in that folder at the end of its entry file (§3, "Relaunch vs. new run");
  returns the entry path + a one-line differentiator. It does **not** review, compare, modify the repo,
  stage, or commit.

## 5. Contracts (keep intact)

- **Divergence, not convergence.** No scoring, no review, no "best" — the user judges. If you find
  yourself wanting an AI verdict, you want `decide-cycle`.
- **Output is read-state, not the repo.** Variations live under `runs/<runId>/launch-<n>/variations/`
  (gitignored); the engine never writes to, stages, or commits the target repo. To adopt one, you copy it
  into the repo afterward (or build it via a `develop-cycle` plan file).
- **Brief verbatim, single source.** Every generator reads the same brief from one place — a
  `planPath` file or the inline `brief`. References are handed as paths, never pasted.
- **Thin return.** Each generator returns only the entry path, a one-line differentiator and
  whether its context holds a relayed user request; the variation itself is the file.

## 6. Args reference

Full schema + defaults: the Config block atop `workflows/brainstorm/src/entry.js` (the canonical source,
which dwfb builds into `brainstorm-cycle.mjs`). Pass `args` inline.
- **Required:** `runId` · `root` (§3) · `lenses` (array of axes, where an entry with neither `id` nor
  `focus`, or with any other key, **throws**) · `brief` (inline string) **or** `planPath` (absolute path to
  a brief/requirements file), where an empty text reads as not given and any other `brief` or `planPath`
  that is not a string with text **throws** · `launchDir` (the absolute path of the `launch-<n>` folder that
  `node <launch.mjs> reserve <stateDir>` prints, newly reserved for every launch but a replay, which passes
  the replayed launch's own. The engine **throws** when it is missing or blank, and when it is not a folder
  named `launch-<n>` directly inside the stateDir).
- **Optional:** `outputFormat` (what each variation IS — e.g. `"a single self-contained HTML file"`,
  `"a 1-page Markdown proposal"`; default a Markdown doc) · `kind` (noun for the thing, e.g. `"web
  design"`, `"product idea"`) · `constraints` (shared, applied to every lens) · `references` (array of
  doc paths each generator may draw on — the "refs" mode. A value that is not an array of strings with text
  **throws**) · `target.repo` (absolute path, read-only context only, a relative path or a `target` that is
  not an object **throws**) ·
  `target.lang`/`target.framework` (hints) · `models`/`efforts` (`models` and `efforts` map a role key to a
  value. The only role key is `generate`. A model is `opus | sonnet | haiku | fable` and an effort is `low |
  medium | high | xhigh | max`. The role defaults to opus and to `high`. The engine **throws** at launch,
  naming the arg, on a value that is not an object, a key outside the role keys, and a value outside its set.
  Choose each role's model by the task and how much judgment the role needs, as the develop guide §3 says. One
  launch log line names each role's model and effort) · `agentTypes.generate` (custom subagent — must exist in
  your registry. The engine **throws** at launch on an `agentTypes` value that is not an object, a key other
  than `generate` and a blank name) · `stateDir` (override `runs/<runId>`). An `outputFormat`, `kind`,
  `constraints`, `target.lang` or `target.framework` that is not a string **throws**.
- **Exit survey:** `notes` (`{ dir, survey }`, two absolute paths). Set it when the user asks for
  the agents' feedback on a run. `dir` is the folder the answers go to, outside the target repo and
  outside `runs/<runId>/`, such as `<root>/runs/<runId>-notes`. `survey` is `tools/EXIT-SURVEY.md` of
  this checkout, or of the plugin folder the skill names in an installed plugin. Every agent prompt
  then ends with an instruction to append the survey's answers to its own file in `dir`.
  A `notes` arg without both paths **throws**. Once the run ends, run `node <survey's folder>/survey.mjs
  <dir>` and report the themes of the `SURVEY.md` it writes to the user.

## 7. State files (`runs/<runId>/`, outside every repo)

- `launch-<n>/` — one folder per launch, which the pre-launch command `node <launch.mjs> reserve
  <stateDir>` creates one past the highest `launch-<n>` in the stateDir and prints as `launchDir`. A launch
  carries no state from an earlier one and writes every lens folder only in its own launch folder, so no
  launch replaces a file an earlier launch wrote. The return's `variationsDir` names the launch's
  `variations/` folder. Files that an engine from before launch folders left directly in the stateDir stay
  where they are.
- `launch-<n>/variations/<lens>/` — one folder per lens, holding that generator's complete variation
  (entry + any supporting files). These ARE the output; there are no review/status/log files.
