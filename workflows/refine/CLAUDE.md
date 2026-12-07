# refine-cycle — operator guide (for Claude)

`refine-cycle.mjs` converges **ONE plan file** before develop-cycle builds from it: a read-only
**critic** judges every todo block against the real repo under a fixed defect bar, and a minimal-fold
**editor** folds each verified gap into the file, alternating for up to `maxRounds` critic rounds. The
loop ends on ONE clean round, and a launch that spends its budget ends on a critic. It replaces
feature-cycle `phase:"refine"`, which does not converge (run five times on one plan it keeps adding detail
and never stops). Nothing here builds, stages, or commits. Built to `../../principles/WORKFLOW-PRINCIPLES.md`.

## 0. Checklist

Work every step in order. Each step cites the section that holds its rule, and a step that opens with a
condition in parentheses runs only under it.

### Before the run

1. Choose the `runId` and `root` args, keeping the plan's earlier `runId` on a relaunch (§2 step 1, §4,
   §5). Output: a value for each.
2. Author the plan file in the plan-bus format at `<root>/plans/<runId>/`, outside every repo (§2 step 1).
   Output: the plan file.
3. Choose the other args: `planPath` (that file), `target.repo` and, when wanted, `critiqueSeverity`,
   `maxRounds`, `conventions`, `conventionFiles`, `reference`, `models`, `efforts`, `agentTypes`,
   `stateDir` and `notes` (§1, §5). Output: a value for each arg.
4. Check that the `MEMORY.md` index this session loaded at its start, and each topic file it points to,
   holds no line on this run's plan or goal, and when one does, remove the line and launch from a new
   session. Then run the pre-launch command
   `node <plan-edit.mjs> refine <planPath> --reserve <stateDir> --repo <target.repo>` with
   run_in_background, where `<plan-edit.mjs>` is this checkout's `plan-edit.mjs` and `<planPath>` and
   `<stateDir>` are absolute, or on a replay the same command without `--reserve`, then end the turn (§2
   step 2, §4, root `CLAUDE.md`, "Launch from a notification turn"). Root `CLAUDE.md`, "The two modes of a
   state root", says which plans are store plans. Output: the index checked, and that tool call is the last
   one of this turn.
5. In the turn the notification starts, read the JSON object the pre-launch command printed. When it exited
   non-zero, repair the cause its message names and run step 4 again. Pre-allowlist the rules of the
   printed `toolForm` that the settings lack: `Bash(aipg-plan-block:*)` and `Bash(aipg-plan-save:*)` for
   `command`, which the access grant of `plugin-access.mjs` adds to the user settings, and
   `Bash(node '<blockTool>':*)` and `Bash(node '<plan-save.mjs>':*)` for `path`, with `<blockTool>` the
   printed path and `<plan-save.mjs>` the `plan-save.mjs` beside it (§5). Output: the printed object, and
   those allow rules in the settings.
6. In the same turn, call Workflow with `scriptPath` set to the absolute path of `refine-cycle.mjs` and the
   args steps 1 and 3 chose, with the printed object spread into them: `planPath`, `blockTool`, `toolForm`,
   `launchDir` and, for a store plan, `rev`. A replay passes every arg of the replayed launch unchanged,
   `launchDir` and `rev` included, and takes none from the printed object (§2 step 2, §5, root `CLAUDE.md`,
   "Launch from a notification turn"). Output: the Workflow run id (`wf_...`).

### After the run

7. (when the run threw because the plan critic returned nothing) Replay through steps 4 to 6 with the same
   args and `runId`, `launchDir` included, plus the Workflow tool's `resumeFromRunId`. Stop this pass of
   the list there, and work it again from step 7 once that run ends (§3, the thrown error's message).
   Output: the replay's Workflow run id.
8. (when `status` names the plan editor returning nothing) Run the pre-launch command of a replay,
   `node <plan-edit.mjs> refine <planPath> --repo <target.repo>`, in the foreground, since the editor may
   have partly edited the plan, and repair the plan until it exits 0 (§3, the return's `nextStep`).
   Output: the object it prints.
9. (after step 8) Replay through steps 4 to 6 with the same args and `runId`, `launchDir` included,
   plus the Workflow tool's `resumeFromRunId`, so only the fold runs again. Stop this pass of the list
   there, and work it again from step 7 once that run ends (§3, the return's `nextStep`). Output: the
   replay's Workflow run id.
10. (when `status` is `rounds-exhausted`) Show the user the gaps of `lastCritique`, which are open in the
    plan, and have the user rule each one: a relaunch folds it, a `USER-RULED:` line in `DISMISSED-PLAN.md`
    declines it, or the user edits the plan (§2 step 2, the return's `nextStep`). Output: the user's ruling
    on each gap.
11. (when `status` is `needs-answers`) Read the new entries at the end of `NEEDS-USER.md` under the
    heading `nextStep` names, and the QUESTIONS section of `lastCritique` when `nextStep` names it, and
    settle them with the user (§2 step 2, §4, the return's `nextStep`). Output: the user's answers.
12. (after step 11) Restructure or correct the plan file by the user's answers, giving each new block a
    fresh kebab id, and record an answer that keeps the plan text as a `USER-RULED:` line in
    `DISMISSED-PLAN.md` (§2 step 2, the return's `nextStep`). Output: the changed plan file and ledger.
13. (when `status` is `dismissal-contested`) Read the new entries at the end of `NEEDS-USER.md` under the
    heading `nextStep` names, and record the user's ruling by folding the gap into the plan file or by
    appending `<block id> - <gap gist> - USER-RULED: <reason>` to `DISMISSED-PLAN.md` (§1, §2 step 2, §4,
    the return's `nextStep`). Output: each ruling recorded.
14. (when `status` names a fold the editor did not confirm writing) Inspect the plan file (the return's
    `nextStep`). Output: the plan file's state, checked.
15. (when `status` names a plan file that no longer parses) Repair the plan file by hand until
    `node <plan-edit.mjs> refine <planPath> --repo <target.repo>` exits 0 (§3, the return's `nextStep`).
    Output: that exit 0.
16. (when `status` is not `converged`) Relaunch through steps 4 to 6 with the same args and `runId`, the
    newly reserved `launchDir` and, for a store plan, the `rev` printed with it, and no `resumeFromRunId`,
    after `rounds-exhausted` once the user has ruled on every gap, raising `maxRounds` from 1 when
    `nextStep` names it. Stop this pass of the list there, and work it again from step 7 once that run ends
    (§2 step 2, §2 step 3, §4, §5, the return's `nextStep`). Output: the relaunch's Workflow run id.
17. (when the plan converged) Audit `DISMISSED-PLAN.md`, since each declined gap and each part of a folded
    gap the editor left out is a judgment call (§1, the return's `nextStep`). Output: each declined gap and
    each left-out part checked.
18. (when the plan converged and `belowFloor` is above 0) Show the user the FYI section of `lastCritique`
    with the plan, since no editor folded its items (§1, §3, the return's `nextStep`). Output: the FYI
    section shown.
19. (when the plan converged) Take the plan to the user for approval, then build it with develop, never back
    into refine (§2 step 3). `../develop/CLAUDE.md` §0 step 12 is that approval, and its summary needs
    the values develop §0 steps 10 and 11 give, so ask for it at develop §0 step 12 and not before.
    Continue at develop §0 step 9 when develop §0 step 8 started this refine run, or else work develop §0
    from its step 1 through step 43. Output: develop §0 step 37's summary.
20. (when `notes` is set) Run `node <survey's folder>/survey.mjs <notes.dir>` and report the themes, for
    this run and for each develop run that step 19 launched with `notes` set (§5, `../develop/CLAUDE.md` §0
    step 44). Output: the themes of each `SURVEY.md` it writes.

## 1. What converges it (do not weaken these)

Four things together — remove any one and the plan grows every round instead of settling:
- **The defect bar.** The plan states what the user wants, and the critic judges only whether its
  text is correct. A gap names plan text that is wrong, in one of four classes: a contradiction within
  the plan or with the repo or a file the plan cites, a wrong prescription (built as written, the code
  crashes, loses or corrupts data, or gives wrong output on an input the repo or the plan accepts), a bad
  practice the text prescribes, or a dependency-ordering error. Text a block tells the developer to write is
  output, so a sentence the repo contradicts is a wrong prescription. The critic confirms a prescribed
  command, flag or dependency behavior the repo does not already use the same way, against the
  dependency's docs or source or a probe in a temporary directory outside the repo and the stateDir.
  For a requirement the plan states without exception, and for a check or mechanism the plan removes
  with a stated reason, the critic tries each value that the flag, setting or location it names accepts,
  and reports a contradiction only with the value that breaks it.
  What the plan does not say is never a gap: a missing step, test, wiring point, edge case, file or
  detail is the developer's call, so a lean block passes. A gap's change corrects or removes the wrong
  text and never adds a requirement, step, file, test or detail the plan does not already state. In
  requirement text, a clause that makes a stated sentence true is a correction, and a new obligation is
  an addition. Improvements, alternatives, and style are excluded unconditionally.
  The bar sorts plan text into requirement text and method text, and each gap names its kind and
  closes by that kind's rule. Both prompts carry the two kinds, from `TEXT_KINDS` in
  `workflows/refine/src/entry.js`, since a run launched from another project loads no guide.
- **The severity floor** (`critiqueSeverity`: `blocking | major | minor`, default `major`).
  The critic grades a gap by what the built code would do. A crash, lost or corrupted data, or wrong
  output on an input the repo or the plan accepts is major, and so is a contradiction about what to
  build or a prescribed bad practice. The size of the fix never lowers a grade. When an earlier block
  makes an existing sentence false and a later block rewrites it, that is a dependency-ordering error
  graded major, since develop's acceptance counts the sentence against the earlier block. A contradiction
  is on what to build only when a developer who builds from the text would build other code. A wrong
  count, line or location in a repo-state, baseline or evidence section that no build step reads is minor.
  Below-floor findings never block convergence and no editor folds them. The critic writes them in the
  FYI section of the converged round only, beside the defects outside the plan, and the user reads
  that section with the plan. `belowFloor` returns the section's item count.
- **The dismissal ledger** (`DISMISSED-PLAN.md`). A declined gap stays declined. The ledger also holds one
  `PART-DROPPED:` line for each part of a folded gap's change that the editor left out as an addition, and
  the approver may add such a part to the plan before approving. The critic skips settled items and may
  contest one once. It never contests a line marked `USER-RULED:`, which records the user's own ruling.
- **The minimal-fold editor.** It confirms each gap's defect against the plan and the repo first, and
  treats the critic's change as a hint. It writes the correction that closes the confirmed defect by its
  kind of text, and declines a gap only when the defect is not confirmed, when no correction, as opposed
  to an addition, closes it, or when its only closing edit adds method text. A requirement gap whose
  corrections differ for the user goes to `NEEDS-USER.md` and ends the run `needs-answers`. It changes
  NOTHING a gap does not name, and runs the save tool after its last edit, which checks that the file
  parses and saves a store plan's edits as a revision.

## 2. The flow

1. Author the plan file (plan-bus format, at `<root>/plans/<runId>/`, outside every repo).
2. Launch refine from a notification turn (root `CLAUDE.md`, "Launch from a notification turn") with the
   object that the pre-launch command `node <plan-edit.mjs> refine <planPath> --reserve <stateDir> --repo
   <target.repo>` prints spread into the args: `planPath`, `blockTool`, `toolForm`, `launchDir` and, for a
   store plan, `rev` (§0 steps 4 to 6). A replay keeps every arg of the replayed launch, `launchDir` and
   `rev` included, and runs the same command without `--reserve` as its check, which reserves no folder
   (§4). Follow the return's
   `nextStep`, which names the files to read and the relaunch or replay for each terminal. The
   `status` token says what the state means:
   - `converged` — one clean round: no gaps at or above the floor, and no questions.
   - `needs-answers` — the critic or the editor raised things only the user can settle: a
     dependency-ordering error whose fix restructures blocks, a gap in a closed block (any status but
     `todo`), a defect in a file key (`goal`, `ordered`, `suite`, `sweep`) at or above the floor, or a
     gap in requirement text at or above the floor whose corrections differ in user-visible behavior,
     stored data or a public contract (§1).
   - `dismissal-contested` — the critic contested a declined gap or a `PART-DROPPED:` line, and the
     editor escalated it to `NEEDS-USER.md`.
   - `rounds-exhausted` — the confirm round, the last of `maxRounds` critic rounds, found gaps. No
     editor follows that round, so its gaps are open in the plan, and the plan is not converged. The
     operator shows them to the user and relaunches once the user has ruled on every gap.
   - `BLOCKED (...)` — one of the halts §3 names, with its cause in `haltReason`. A critic that reports a
     relayed user request halts the run as `relayed-request` before any editor. The cause is a launch
     inside a user turn, so relaunch from a notification turn.
3. **Run refine once per plan.** A `converged` plan goes to the user for approval, never back into
   refine. A relaunch of a converged plan tends to find new detail to fold, so repeated relaunches keep
   growing the plan. Relaunch only to finish a terminal that is not `converged`: after the user settles
   `needs-answers` or `dismissal-contested`, after the user rules on every gap of `rounds-exhausted`, or
   after the repair a `BLOCKED` halt names.

The critic judges only blocks whose `status` is `todo` (or absent), so a relaunch never re-judges a
block develop already built. Blocks added after a plan converged go in a new plan file, which gets its
own single refine run. One develop launch takes both files when their file keys agree (develop guide
§2 step 3).

## 3. Roles

- **Critic** (opus, read-only on the repo) — reads the plan as the output of
  `node '<blockTool>' '<planPath>' --all`, or `aipg-plan-block '<planPath>' --all` when `toolForm` is
  `command`, with both output streams in `<launchDir>/plan-read-<round>.md`. On a launch with `rev` the
  command holds `--rev <n>` after the plan path, where `<n>` is `rev` in round 1 and after that the newest
  revision that a save of the launch wrote or found the working file holding. It writes
  `<launchDir>/plan-critique-<round>.md` (gaps with file:line evidence and the kind of text each is in, no
  evidence no gap; questions). In a round with no gap
  and no question, the converged round, it writes the FYI section when it has items, and writes "No gaps."
  when it has none. That section has one subsection per block with below-floor findings, then
  `File preamble` (plan text above the first block, other than the file keys, at any grade, plus a
  file-key finding below the floor), then `Outside the plan` (defects no plan text holds, in files the
  critic read to judge the plan, at every floor). Its items are numbered F1, F2 across the section. No
  editor reads it, and the user reads it with the plan. Returns counts plus a `wrote_file` attestation
  and a `relayed_request` flag, nothing else — content crosses through the file. The critic writes its
  file every round, so `wrote_file` false halts (`critique-unwritten`) whatever the counts, and
  `relayed_request` true halts (`relayed-request`). A DEAD critic **throws** — zero gaps from a dead
  agent would be byte-identical to convergence.
- **Editor** (opus) — runs only on a round with countable gaps and no questions, and never on the
  confirm round, a launch's last. Checks each gap against the plan and the repo first, as §1 says.
  Folds and declines to the ledger. Its last step runs the save tool, `plan-save.mjs` beside `blockTool`,
  as `node '<plan-save.mjs>' '<planPath>' --launch '<launchDir>'`, or `aipg-plan-save` when `toolForm` is
  `command`, with both output streams in `<launchDir>/plan-save-<round>.txt`. It attests `plan_parses`, true
  only when the save exited 0, and returns `save_line`, the save's `saved: file`, `saved: rev <n>` or
  `unchanged: rev <n>` line.
  Halts: dead editor (`agent-dead` — the critique file survives, but the plan may be partly edited),
  folded gaps with `wrote_file` false, or with a save that wrote no fold (`fold-unattested`: on a launch
  with `rev`, no `saved: rev <n>` above the round's read revision, and on any other, no `saved: file`),
  `plan_parses` false (`plan-broken`),
  `needs_user` true (`dismissal-contested`, since it escalated a contested dismissal to
  `NEEDS-USER.md`), `questions` above 0 (`needs-answers`, since it sent a requirement gap that is the
  user's choice to `NEEDS-USER.md`).

## 4. State files

Default stateDir is `<root>/runs/<runId>-refine/` — the `-refine` suffix is a mechanism, not taste:
reusing one runId across a phase's runs would otherwise land critique files (which quote plan
content) in the exact directory develop's blind reviewer treats as its world's parent. Files:
`launch-<n>/` per launch · `DISMISSED-PLAN.md` · `NEEDS-USER.md`. A launch folder holds
`plan-critique-<round>.md`, `plan-read-<round>.md` and `plan-save-<round>.txt` per round of that launch
(§3). Under a root that is not in store mode, and for a plan file that no store load reads, it also holds
`kept/<plan file name>`, the plan as it was before that launch's editor. A store plan of a root in store
mode gets no kept copy, since the store holds each revision and the launch's `rev` names the one it reads.
The pre-launch command `node <plan-edit.mjs> refine <planPath> --reserve <stateDir> --repo <target.repo>`
creates the folder, one past the highest `launch-<n>` that the stateDir or the store holds for the run,
and prints it as `launchDir`. Each launch counts its rounds from 1 and
writes its critique files only in its own launch folder, so no launch writes a critique file another
launch wrote, and every round of every launch keeps its file. A replay passes the replayed launch's
`launchDir`, so it meets only the files its interrupted attempt left. Files that a refine engine from
before launch folders left directly in the stateDir stay
there. Every relaunch of one plan keeps the same runId and stateDir and never clears it, since
`DISMISSED-PLAN.md` and its `USER-RULED:` lines are what stop the next critic re-raising declined gaps.
`NEEDS-USER.md` is cumulative across relaunches of one stateDir, so entries from earlier halts were
already settled. Each entry opens with `## launch <n> r<round> critic` or `## launch <n> r<round>
editor`, and `nextStep` names the launch and round whose entries at the end of the file are new.

## 5. Args reference

Full schema + defaults: the Config block atop `workflows/refine/src/entry.js` (the canonical source, which
dwfb builds into `refine-cycle.mjs`).
- **Required:** `runId` · `root` · `planPath` (absolute; no inline plan, no default — an omitted
  path would critique nothing and report a clean plan) · `target.repo` (**throws** if missing — the
  critic greps it) · `blockTool` (the absolute path of the `plan-block.mjs` that the pre-launch command
  `node <plan-edit.mjs> refine` prints. In the path form of `toolForm` the critic reads the plan through
  it, and the editor's save tool `plan-save.mjs` sits beside it. **Throws** when missing or blank, and the
  message names `node <plan-edit.mjs> refine`. Pre-allowlist the rules of the printed `toolForm` that the
  settings lack: `Bash(aipg-plan-block:*)` and `Bash(aipg-plan-save:*)` in the command form, which the
  access grant of `plugin-access.mjs` adds to the user settings, and `Bash(node '<blockTool>':*)` and
  `Bash(node '<plan-save.mjs>':*)` in the path form) · `launchDir` (the absolute path of the `launch-<n>`
  folder that the pre-launch command `node <plan-edit.mjs> refine <planPath> --reserve <stateDir> --repo
  <target.repo>` prints, newly reserved for every launch but a replay, which passes the replayed launch's
  own (§4). **Throws** when missing, and when it is not a folder named `launch-<n>` directly inside the
  stateDir. The retired `priorRounds` **throws**, naming `launchDir`).
- **Optional:** `critiqueSeverity` (`blocking|major|minor`, default `major`; illegal values
  **throw**) · `maxRounds` (one launch's critic rounds, the last a confirm round that no editor follows,
  so `maxRounds: 1` runs one critic and no editor. Default 4, 1–50, garbage **throws**) · `conventions`
  (the target's CLAUDE.md distilled, an index into `conventionFiles`) · `conventionFiles` (the paths of
  the target's CLAUDE.md files, each absolute or relative to `target.repo`, which the critic and the
  editor read in full. A value that is not an array of non-empty paths **throws**) · `reference` ·
  `models`/`efforts`/`agentTypes` (`models` and `efforts` map a role key to a value. The role keys
  are `critic` and `editor`. A model is `opus | sonnet | haiku | fable` and an effort is
  `low | medium | high | xhigh | max`. Both roles default to opus, and every role defaults to
  `high`. The engine **throws** at launch, naming the arg, on a value that is not an object, a key
  outside the role keys, and a value outside its set. Choose each role's model by the task and the
  change's risk, as the develop guide §3 says. `agentTypes` maps the same role keys to a custom subagent that
  must exist in your registry, and **throws** at launch on a value that is not an object, a key outside the
  role keys and a blank name. One launch log line names each role's model and effort) · `stateDir` ·
  `rev` (the number of the store plan revision the launch's first critic reads, which the pre-launch
  command prints for a store plan only. A replay passes the replayed launch's own. A value that is not an
  integer of 1 or more **throws** naming `node <plan-edit.mjs> refine`) ·
  `toolForm` (`path|command`, default `path`, the value the pre-launch command prints, any other value
  **throws** naming `node <plan-edit.mjs> refine`. `command` renders the `plan-block.mjs` call of the
  critic prompt and the `plan-save.mjs` call of the editor prompt as their `bin/` launchers
  `aipg-plan-block` and `aipg-plan-save`, and `path` as `node '<blockTool>'` and the save tool's path.
  The `plan-edit.mjs` call of `nextStep` keeps the path form).
- **Exit survey:** `notes` (`{ dir, survey }`, two absolute paths). Set it when the user asks for
  the agents' feedback on a run. `dir` is the folder the answers go to, outside the target repo and
  outside `runs/<runId>/`, such as `<root>/runs/<runId>-notes`. `survey` is `tools/EXIT-SURVEY.md` of
  this checkout, or of the plugin folder the skill names in an installed plugin. Every agent prompt
  then ends with an instruction to append the survey's answers to its own file in `dir`.
  A `notes` arg without both paths, or with a `dir` inside `target.repo`, **throws**. Once the run ends, run
  `node <survey's folder>/survey.mjs <dir>` and report the themes of the `SURVEY.md` it writes to the user.
- **Return:** `status` · `halted` (true on `needs-answers`, `dismissal-contested` and every
  `BLOCKED` halt) · `haltReason` (empty when `halted` is false) · `haltKind` (the kind of the halt,
  null when `halted` is false) · `outcome` (the head of `status` as one token: `converged`,
  `needs-answers`, `dismissal-contested`, `rounds-exhausted`, `blocked`, or `halted` for an unmapped
  terminal state) · `nextStep` (§2) · `failed` (always
  empty: both roles are solo, so a dead critic throws and a dead editor halts) · `rounds` (this launch's
  critic rounds) · `openGaps`/`questions` (the LAST round's counts — on `rounds-exhausted` they are the
  confirm round's, open in the plan) · `belowFloor` (the LAST round's FYI item count, written only in a
  converged round) · `dismissedCount` · `lastCritique` (the last critique file this launch's critic
  confirmed writing) · `planPath` · `stateDir` · `rev` (the store plan revision a next round's critic would
  read, the `rev` arg or the newest revision a save of this launch wrote or found the working file holding,
  and null for a launch with no `rev`).
