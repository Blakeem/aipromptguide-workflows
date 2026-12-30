# investigate-cycle — operator guide (for Claude)

`investigate-cycle.mjs` finds an answer that **already exists** and qualifies it against **fixed pass/fail
criteria**: ONE **investigator** per round hunts for candidates, self-checks each against every criterion,
writes each qualifier to `options/<id>.md` and every reject to an append-only **`DISQUALIFIED.md`** ledger
it re-reads at the top of the next round — so each round diverges from what already failed instead of
circling — and an adversarial **non-blind critic** verifies each new option (and each citation against its
source) before it counts. The loop ends when the investigator can **evidence** that no avenues remain and
the critic agrees, not when the first answer works. Built to `../../principles/WORKFLOW-PRINCIPLES.md`. A
*convergence* workflow of the **search** shape. It runs a review loop in the **spirit of "Blind review
before informed review" but non-blind by design** — a critic that cannot see the option or the
criteria cannot verify either. It produces a determination, **not code**: nothing is staged or committed.

## 0. Checklist

Work every step in order. Each step cites the section that holds its rule, and a step that opens with a
condition in parentheses runs only under it.

### Before the run

1. Check that the answer likely already exists and must pass every one of several pass/fail criteria (§1).
   Output: that question, or the other workflow §1 names for the job.
2. Author the criteria file in `EnterPlanMode` in the shape of §4, asking the user with `AskUserQuestion`
   about anything ambiguous (§2 step 1, §4). Output: the criteria file.
3. Get the user's approval of the criteria with `ExitPlanMode` (§2 step 2). Output: the user's approval.
4. Choose the `runId` and `root` args, one `runId` for both phases, keeping the earlier search's `runId` to
   continue it (§2, §3, §9). Output: a value for each.
5. Set `planPath` to the criteria file's absolute path (§3). Output: the `planPath` value.
6. (when the answer must fit existing code) Set `target.repo` to that repo's absolute path (§3). Output:
   the `target.repo` value.
7. (when a candidate can be checked empirically) Set up the `testbed`, read-only by construction (§3).
   Output: the `testbed` value.
8. (when step 7 set a `testbed`) Pre-allowlist its commands (§3). Output: an allow rule for each testbed
   command.
9. Choose the optional args the run needs: `sources`, `maxRounds`, `minRoundBudget`, `context`,
   `target.lang`, `target.framework`, `stateDir`, `models`, `efforts`, `agentTypes` and, when the user
   wants the agents' feedback, `notes` (§3, §9). Output: a value for each arg chosen.
10. Check that the `MEMORY.md` index this session loaded at its start, and each topic file it points to,
    holds no line on this run's plan or goal, and when one does, remove the line and launch from a new
    session. Then run `git -C <target.repo> status --short` (`node --version` when the run has no
    `target.repo`) with run_in_background, then end the turn (root `CLAUDE.md`, "Launch from a notification
    turn"). Output: the index checked, and that tool call is the last one of this turn.
11. In the turn the notification starts, call Workflow with `scriptPath` set to the absolute path of
    `investigate-cycle.mjs`, `phase: "refine"` and the args steps 4 to 9 chose (§2 step 3, root
    `CLAUDE.md`, "Launch from a notification turn"). Output: the Workflow run id (`wf_...`).
12. (when the refine phase threw because the criteria critic returned nothing) Re-invoke through steps 10
    and 11 with the same args plus the Workflow tool's `resumeFromRunId`. Stop this pass of the list
    there, and work it again from step 12 once that run ends (§8). Output: the resumed run's Workflow run
    id.
13. (when the refine phase threw on a relayed user request) Relaunch through steps 10 and 11 with the same
    args and no `resumeFromRunId`. Stop this pass of the list there, and work it again from step 12 once
    that run ends (§2, root `CLAUDE.md`, "Launch from a notification turn"). Output: the relaunch's Workflow
    run id.
14. (when the refine return's `questions` is not empty) Relay the questions to the user with
    `AskUserQuestion` (§2 step 4, the return's `nextStep`). Output: the user's answers.
15. (when the refine return's `gaps` is not empty) Check each gap against the criteria file: its quoted
    evidence line is there and says what the gap claims, or, for an `absent:` gap, the section is missing
    (§5, the return's `nextStep`). Output: each gap confirmed or rejected.
16. (when step 14 or 15 gave an answer or a confirmed gap, or `unfalsifiable` is not empty) Fold the
    answers and the confirmed gap fixes into the criteria file, treating each gap's suggestion as a hint,
    and replace each unfalsifiable criterion with one that evidence can settle (§2 step 4, the return's
    `nextStep`). Output: the edited criteria file.
17. Check that the `MEMORY.md` index this session loaded at its start, and each topic file it points to,
    holds no line on this run's plan or goal, and when one does, remove the line and launch from a new
    session. Then run `node <launch.mjs> reserve <stateDir> --keep options` with run_in_background, where
    `<launch.mjs>` is `tools/launch.mjs` of this checkout and `<stateDir>` is the absolute stateDir, or on a
    replay run step 10's pre-launch command, which reserves no launch folder. Then end the turn (§2, §10,
    root `CLAUDE.md`, "Launch from a notification turn"). Output: the index checked, and that tool call is
    the last one of this turn.
18. In the turn the notification starts, call Workflow with `phase: "run"`, the same args and `runId` as
    step 11, `launchDir` set to the folder the reserve command printed, or on a replay to the replayed
    launch's `launchDir`, and `priorRounds: 0` for a new search or the value §9 names to continue an
    earlier one (§2 step 5, §9, root `CLAUDE.md`, "Launch from a notification turn"). Output: the Workflow
    run id (`wf_...`).

### After the run

19. (when the run threw because an agent returned nothing) Replay through steps 17 and 18 with the args of
    the run that threw, its `priorRounds` and `launchDir` included, plus the Workflow tool's
    `resumeFromRunId`. Stop this pass of the list there, and work it again from step 19 once that run ends
    (§8). Output: the resumed run's Workflow run id.
20. (when the run threw on a relayed user request) Relaunch through steps 17 and 18 with the args of the run
    that threw, its `priorRounds` included, a newly reserved `launchDir` and no `resumeFromRunId`. Stop this
    pass of the list there, and work it again from step 19 once that run ends (§2, root `CLAUDE.md`,
    "Launch from a notification turn"). Output: the relaunch's Workflow run id.
21. (when `status` is `BLOCKED (needs user input)`) Read the new entries at the end of `NEEDS-USER.md`
    under the headings `nextStep` names, and resolve them with the user, usually by editing the criteria
    file (§8, §10). Output: each new entry resolved.
22. (when `status` is `BLOCKED (an agent did not confirm writing its files)`) Check the files `haltReason`
    names (§8). Output: each file's state, checked.
23. (when `halted` is true) Re-invoke through steps 17 and 18 with the same args and `runId`, a newly
    reserved `launchDir`, no `resumeFromRunId` and, in place of `priorRounds: 0`, the `priorRounds` value
    `nextStep` names. Stop this pass of the list there, and work it again from step 19 once that run ends
    (§3, §8). Output: the relaunch's Workflow run id.
24. Lead with the terminal state `status` names, and present no state but `exhaustive` as a finished search
    (§6, §7). Output: the terminal state, told to the user first.
25. (when `options` is null) Read the verdict line atop each file in `options/` (§6, the return's
    `nextStep`). Output: the verified set.
26. (when the return names a `determination` and `determinationDefects` is not 0) Read the review file
    `nextStep` names, and correct in `DETERMINATION.md` each defect it records (§7, the return's
    `nextStep`). Output: the corrected determination.
27. (when the round budget ran out and `nextStep` says `DETERMINATION.md` asserts a claim the run did
    not accept) Label it a PARTIAL result and add what `nextStep` names, which is the review's open avenue or
    the reason the run did not accept the claim (§6, the return's `nextStep`). Output: the determination
    labelled partial, with that avenue or reason.
28. (when the return names a `determination`) Relay `DETERMINATION.md` with the sections and caveats
    `nextStep` names, such as WHERE NEXT on saturation and NEAR MISSES when it lists any (§6, §7). Output:
    the determination relayed.
29. (when `options` lists an option) Offer each file in `optionFiles` for its per-criterion evidence, and
    `DISQUALIFIED.md` for what was ruled out (§10, the return's `nextStep`). Output: those paths, told to
    the user.
30. (when `options` lists an option) Let the user choose among the options by their trade-offs, since they
    are unranked, and run decide-cycle over this option set when the user wants them ranked (§6, the
    return's `nextStep`). Output: the user's choice.
31. (when the run stalled) Read the `r<N> NEXT:` lines in `SEARCHED.md` and `DISQUALIFIED.md`, and tell the
    user the stalled round found nothing new (§6, §10, the return's `nextStep`). Output: the unswept
    avenues and that sentence, told to the user.
32. (when no qualifying option exists) Take the criterion the determination names to the user, since
    relaxing one criterion is the only change that alters the answer (§10, the return's `nextStep`).
    Output: the user's answer.
33. (when the search stopped on saturation, stalled or ran out of rounds) Settle with the user whether to
    continue the search, edit the criteria file, or, after a round budget, accept the partial result (§6,
    §8, the return's `nextStep`). Output: the user's choice.
34. (when step 32 relaxed a criterion, or step 33 chose to continue or to edit the criteria file) Re-invoke
    as step 23 says, once the criteria file holds each edit. After step 32, pass the return's `rounds` as
    `priorRounds`, since that return's `nextStep` names no value and its last round's critic wrote that
    round's review, so the round numbers continue (§8, the return's `nextStep`). Output: the relaunch's
    Workflow run id.
35. (when the user picks an answer to build) Build it through `../develop/CLAUDE.md` §0 from its step 1
    through step 43, writing it at its step 6 as a plan file (§1, the return's `nextStep`). Output: develop
    §0 step 37's summary.
36. (when `notes` is set) Run `node <survey's folder>/survey.mjs <notes.dir>` and report the themes, for
    this run and for each develop run that step 35 launched with `notes` set (§9, `../develop/CLAUDE.md` §0
    step 44). Output: the themes of each `SURVEY.md` it writes.

## 1. Scope (check FIRST)

Right size: a question whose answer **likely already exists** and must satisfy **every** one of several
hard constraints — a library, tool, API, config, technique, standard, or precedent — plus the evidence
that nothing better was left unsearched. The domain need not be code: everything domain-specific arrives
through the criteria file.

- **No established answer, and the real work is weighing trade-offs** among approaches the AI generates →
  **`decide-cycle`**. That is the sharpest split here: decide ends on a *ranking* after a bounded chain of
  investigators, and investigate converges on *coverage*, the claim that nothing qualifying was left
  unsearched.
- **Creative variations for a human to pick between** (no AI verdict) → `brainstorm-cycle`.
- **Provisioning the docs** to build against → `docs-cycle`.
- **Building what the determination names** → a `develop-cycle` plan file.
- Too small (you already know the answer, or one search settles it) → just look it up.

**Pass/fail, not weighted.** Every criterion is a gate. A candidate that misses one is disqualified however
strong it is elsewhere. If you catch yourself wanting to trade criterion A off against criterion B, you
want `decide-cycle` instead — that is exactly what its weighted matrix is for.

## 2. The flow

Launch every run from a notification turn (root `CLAUDE.md`, "Launch from a notification turn").
The criteria critic and each investigator say whether their context holds a relayed user request. When
one does, the engine throws before the next agent.
Pick a `runId`; reuse it for every phase. `Workflow` loads by path: `scriptPath` = absolute path to
`investigate-cycle.mjs` + args. **Two invocations: refine the criteria, then run.** No mid-run questions.

1. **`EnterPlanMode`.** Author the criteria (§4) — the question, the pass/fail criteria, the evidence
   standard, the search space. `AskUserQuestion` for anything ambiguous. Getting the criteria right is the
   whole game: they are what makes qualification decidable and the loop terminable.
2. **`ExitPlanMode`** — user approves (the human gate).
3. **`phase:"refine"`** (MANDATORY, same `runId`) with `planPath` = that file's **absolute** path. An
   independent Criteria Critic returns `gaps` / `questions` / `unfalsifiable` in the tool result and
   **writes nothing**.
4. **Fold the findings in.** Follow the refine return's `nextStep`. It names the questions to relay, the
   criteria fixes to fold in and the run launch.
5. **`phase:"run"`** (same `runId` + `planPath`, `priorRounds` per §9, `launchDir` from the reserve
   command of §0 step 17). It loops investigator ⇄ critic and returns the qualifying options, the
   determination, and which terminal state it reached.
6. **Present** per §7.

## 3. Pre-run setup (your job — no setup agent)

- **`root` — REQUIRED:** the absolute base run-state hangs off (this checkout — or, from the installed
  aipg plugin, the persistent data dir the skill resolves, never the version-swapped install dir).
- **`planPath` REQUIRED:** the absolute path to the pass/fail rubric file (§4). There is no inline
  `criteria` arg. A rubric written without plan mode goes to `plans/<runId>/` under `root` first. The
  guard is unconditional: it fires for `refine` as well as `run`.
- **`sources` (optional but useful):** a starting set of avenues (strings, or `{ id, focus }`). It is
  deliberately **not** a fan-out key — one investigator per round sweeps them all, and it is explicitly an
  opening list, not a closed one. An avenue the investigator finds itself counts just as much. One it
  rules out goes in `SEARCHED.md`, never in the ledger.
- **`target.repo` (optional):** pass it when the answer must fit existing code. All roles read it
  **read-only**; the engine never modifies it.
- **`testbed` (optional):** how a candidate may be **empirically checked** (a scratch project to install
  into, a script, a read-only endpoint). Both roles are told to prefer measured evidence and cite the exact
  command + result, and the critic re-runs measurements. Keep it read-only by construction and
  **pre-allowlist the commands** — a background run cannot answer permission prompts.
- **`maxRounds`** (default 5) and **`minRoundBudget`** (default 100k) bound each run of the search — §6.
- **Relaunch vs. new run.** The ledger IS the search's memory, so **preserving `runs/<runId>/` is what makes a
  resume cheaper than a restart.** A different question takes a new runId. Never clear `runs/<runId>/`.

## 4. Criteria-file shape (you write it; agents read it VERBATIM)

Plain markdown — the engine does **not** parse it.

```markdown
## Question
One line: what you need to know.

## Acceptance Criteria   # PASS/FAIL gates — missing ONE disqualifies a candidate outright
- Each must be decidable from evidence. "Must run on Node 20", not "must be maintainable".

## Evidence Standard     # what COUNTS as proof a criterion is met
- e.g. "cite the official docs for the version in scope", "a passing check against the testbed",
  "the code section AND confirmation no local amendment supersedes it".

## Search Space          # where the answer is expected to live; what is in and out of scope
- Bounded enough that an exhaustion claim over it could ever be evidenced.

## Context / constraints  # domain facts the agents will not infer
```

**The Evidence Standard is the section people skip and then regret.** Without it, "meets criterion 3" is
one agent's opinion against another's, and the critic has nothing to check a citation *against*.

## 5. Roles (in the engine)

The JS conductor routes only ids, paths + verdicts. Each agent is fresh. All three default to **opus**:
the search is the hard part, the critic re-verifies citations against their sources, and there are few
agents per run, so a fast tier buys nothing.

- **Criteria Critic** (`criteria` · refine phase only) — reads the criteria, returns `gaps` (each with
  the criteria line it rests on quoted as its `evidence`, or `absent: <section>` for a section the file
  lacks, which the refine `nextStep` has you check before you fold the gap), `questions`, and
  **`unfalsifiable`** (its distinctive job: criteria no evidence could settle, or that contradict each other).
  Writes nothing. A dead critic **throws** — "no gaps" and "no critic" must never look alike.
- **Investigator** (`investigate`) — one per round, sequential. Reads the criteria verbatim, **both memory
  files**, and the last critique; searches; self-checks every candidate against every criterion; writes
  `options/<id>.md` per qualifier and a ledger line per reject, tagged with its round and carrying the
  source and locator that show the failure, marking `NEAR-MISS:` the ones that failed **exactly one**
  criterion; appends a `FLAG` line, never a re-proposal, for a ledger line it can contradict with a
  citation, so the next critic rules on it; appends the avenues it swept and the one it would try next to
  `SEARCHED.md`; writes `DETERMINATION.md` (§6) on a terminating round **and on the last round the budget
  allows**. From round 2 it also weighs this round's genuinely-new material against the trajectory in
  `SEARCHED.md` and claims **`saturated`** when the yield has collapsed. Escalates a user-only call to
  `NEEDS-USER.md` — **and so may the critic**, for a criteria contradiction; those are two distinct halt
  paths, not one.
- **Acceptance Critic** (`critique`) — adversarial, non-blind, **skipped only in a round that adds no
  option, flags no ledger line, claims no termination, owes no determination and is not the run's first
  round**. A run's first round runs it, fresh or resumed, unless its investigator stops the run first. That
  catches option files an interrupted earlier attempt left unjudged. Verifies each new option and every
  unverified file in `options/` against every criterion and each citation against its source, disqualifies
  what fails (appending to the same ledger), checks every ledger line added since the last critique against
  its source and locator, re-opens a candidate whose line the source does not support, rules on each `FLAG`
  among those lines, re-checks every `NEAR-MISS` marker among them (an over-claimed one poisons the
  determination), and attacks any exhaustion / no-solution / saturation claim. Whenever a determination
  was written, it corrects its ANSWER, COMPARISON, WHICH TO PICK WHEN and NEAR MISSES in place to match
  its verdicts, and reports any other defect. It writes its verdict as the first line of each option file it
  judges: `verdict: upheld rN` or `verdict: disqualified rN`. Only options whose file reads `verdict: upheld`
  reach the caller. A resumed run's first critic instead judges every file in `options/` against the criteria
  as they read now, whatever its verdict line, and re-opens every ledger line whose named failing
  criterion no longer disqualifies, so a criteria edit between runs reaches every earlier verdict. That
  round's investigator re-proposes those candidates.

## 6. Loop & contracts (keep intact)

`refine (once) → [investigate → (critique, on the run's first round and whenever a round has something to
check)] × maxRounds`. Every round **starts with the investigator**.

- **The ledger is the convergence mechanism.** One investigator per round, strictly sequential
  (investigator, then critic), is the *only* reason a single append-only file with two writers is safe.
  Do not parallelize the investigator without splitting the ledger per candidate first.
- **Two memory files, not one.** `DISQUALIFIED.md` closes **candidates**; `SEARCHED.md` closes **ground** —
  one `r<N> SWEPT:` line per avenue with the terms used and what it yielded, plus exactly one `r<N> NEXT:`
  line naming the most promising unswept avenue and the confidence in it (`high|medium|low|none`). Both are
  append-only and both are re-read at the top of every round. Without the second, which avenues were
  already walked survives only in the *terminating* round's determination, so every other round re-runs the
  last one's searches with the same terms and calls the same candidates new. The critic reads it; only the
  investigator writes it.
- **Exhaustion must be evidenced and survives an attack.** `exhausted` requires naming which avenues were
  swept and why what remains cannot hold a qualifier. The critic may set `contests_claim`, which buys
  another round. That contest is what makes "these are all of them" worth anything — and it **costs a
  citation**: the contest must name the missed avenue with a source and locator connecting it to the
  criterion or search-space bound it puts back in play. A bare "you missed something" fits any search that
  ever ended, so it settles nothing and still buys a round. A re-open buys a round too, so it costs a
  citation of the misread passage, or, on a resumed search, of the criterion as it reads now. While the
  critic re-opens a ledger candidate (`reopened` above 0) or returns no count, no termination
  claim ends the run, even with `agree` set. A `no_solution` claim also needs an empty verified set: an
  option any critic of the run listed or upheld refutes the claim until a critic disqualifies it, even when
  later critics leave it out, and a missing `verified_ids` cannot rule one out, so either buys another round.
- **Saturation is a STOP, not a close — and it never dresses as one.** From round 2 the investigator must
  actively check for diminishing returns against its own trajectory: nothing genuinely new this round, or
  a yield collapse to well under half the best round while the best unswept avenue is at most `medium`. It
  then writes the determination as a *stopped* result and claims `saturated`. The critic verifies the
  collapse against `SEARCHED.md` + the ledger and may set `contests_claim`, which costs the same
  citation a coverage contest does and buys another round. The investigator returns one `claim`. Its
  prompt tells it to claim exhaustion or no-solution instead whenever it can evidence either.
  `exhaustive` stays **false**.
- **A round whose investigator adds *nothing* stops the run.** The investigator adds no option, no ledger
  line (a `FLAG` line counts as one), no claim and no escalation, and no determination is owed → `stalled`,
  immediately, round 1 included: the next round would have nothing to diverge from. The stalled round
  wrote no determination (§10). A stall in the run's first round comes after its critic judged the files in
  `options/`. That critic may still disqualify files an earlier attempt left and append their ledger lines.
  The round stalls all the same, since those files are old ground. The exception is a critic that re-opened
  a disqualified candidate (`reopened` above 0) or returned no count: the run goes on, since the next
  investigator reads the review that holds the re-open. A stall in a later round ran no critic.
  Either way, `options` holds the latest critic's verified set, or is `null` when that critic returned no
  `verified_ids`. A **learning round**, where the investigator rules candidates out but adds 0 options, is
  *not* a stall and continues, because closing candidates is real progress. The final round is not a stall
  either, since it was ordered to write a determination and keeps its own terminal state.
- **`DETERMINATION.md` has a fixed shape** — ANSWER, COMPARISON, WHICH TO PICK WHEN, NEAR MISSES,
  COVERAGE, and **WHERE NEXT** on any *stopped* result (a saturation, a no-solution, or a partial last
  round): the unswept avenues with a confidence each, plus the premise/criteria change that would open
  space this run could not reach — it is what makes a stop resumable, and it generalizes the no-solution
  "relax one criterion". The **comparison tables the axes the
  qualifiers actually differ on** — what each buys and costs — never the criteria, since every qualifier
  passes all of those and a criteria table compares nothing. "Which to pick when" is a discriminator, not
  a ranking. Loosen this and a multi-option run degrades into a bag of files. The last round writes it
  too, labelled a **partial result** when that round claims no termination, since a search that ran out
  of rounds still owes its comparison and near misses.
- **Near misses are first-class.** A candidate failing **exactly one** criterion gets a `NEAR-MISS:` ledger
  line with the shortfall in numbers and its own determination section. On a
  no-solution or round-budget run it is often the only actionable thing the search produced, and one line
  among hundreds in the ledger is where it would otherwise die. The marker is a **fact** — two failed
  criteria is not a near miss.
  **Both writers mark them**, so an option the critic itself knocks out on one criterion counts too.
  The critic re-checks the markers on the ledger lines added since the last critique, appends a
  corrected line for a wrong one, and adds every near miss, its own included, to the determination's
  NEAR MISSES section. A candidate it re-opened that round stays out of the section.
- **Eight terminal states, never folded together.** "Ran out of rounds", "ran out of tokens", "nothing can
  qualify", "the yield collapsed" and "the round produced nothing" are five different facts, and
  collapsing any pair is how a *stopped* search gets reported as a *finished* one:

  | `status` | What it means |
  |---|---|
  | `exhaustive (search closed, critic agreed)` | The answer set is complete as far as the criteria reach. |
  | `not exhaustive (round budget spent)` | Options may be valid, but **nothing was proved complete**. |
  | `no qualifying option exists (verified)` | Critic-verified: nothing can meet these criteria. |
  | `stopped on saturation (diminishing returns, critic agreed — the search is open, not closed)` | Diminishing returns, verified. Options found are valid, but the search is **open**. A critic agreed to it as one agrees to exhaustion, so it is the state most easily mistaken for a finished search. |
  | `stalled (a round added nothing new and claimed nothing)` | A round's investigator produced nothing. That round wrote no determination, and `nextStep` names any unaccepted one an earlier round left. In the run's first round the critic still judged the option files and may have disqualified some, and a critic that re-opened a candidate or returned no re-open count buys the next round in place of the stall. |
  | `stopped on token budget (rounds remain, and the ledgers carry the search)` | Clean stop between rounds; the ledger resumes it. |
  | `BLOCKED (needs user input)` | Criteria contradiction or a user-only call. Halted. |
  | `BLOCKED (an agent did not confirm writing its files)` | The investigator or the critic did not attest its write. Halted before that output was used. No determination is named. |

  Only the first is a *finished* search.

- **Nothing unvetted reaches you.** The return's `options` is the `verified_ids` of the latest critic
  that attested its review file. That set holds every file in `options/` whose first line reads
  `verdict: upheld`, earlier rounds and earlier runs included. An id that critic also disqualified stays
  out. So does an id an earlier critic of this run disqualified, unless this round re-proposed it. An id
  that critic upheld, or an earlier critic of this run listed or upheld, also stays out when that critic
  leaves it out of `verified_ids` without disqualifying it. The log names it. A later critic that lists it
  restores it. `DETERMINATION.md` still links it while its file reads `verdict: upheld`.
  `options` is `null` when the set is unknown. That happens when the critic returned no `verified_ids`,
  or when a resumed run ended before any critic attested. A fresh search that ended before any critic
  attested returns `[]`. An escalation raised alongside new options still gets those options
  critiqued *before* the halt is honored.
- **A dead agent throws.** All three roles are solo and critical, so death is never laundered into "found
  nothing, swept everything" — which is exactly the shape of a successful exhaustive search.
- **No code, no git.** Files only; nothing staged, nothing committed.
- **`trajectory` is the search's shape.** One entry per investigator round —
  `{ round, options, disqualified, rediscovered, confidence }`, counts and the enum only. A single round
  cannot tell a search still opening ground from one grinding over what the ledger already closed: both
  show 0 new options. `rediscovered` climbing while `options` stays flat and `confidence` falls is what the
  second one looks like.
- **Thin returns.** Counts, ids and verdicts; every citation, comparison and rejection reason is in a
  file.

## 7. Presenting the result (lead with the terminal state)

Follow the return's `nextStep`. It leads with the terminal state (§6 table) and names the files to
show, the next launch and every caveat.

The return's `determinationDefects` counts the defects the critic left in the determination it last
checked, after it corrected the ANSWER, COMPARISON, WHICH TO PICK WHEN and NEAR MISSES sections to its
verdicts. A correction the tool rejected counts as a defect. It is null when no critic checked a determination
or the critic gave no count, and null never reads as clean. The defects deliberately do not change `agree`,
since a malformed determination is not an open search.

## 8. Resume

Preserve `runs/<runId>/` and re-invoke `phase:"run"` with the same args, a newly reserved `launchDir` and
`priorRounds` set to the value the last return's `nextStep` names. After an unattested write, or an
investigator's escalation after round 1, that value is `rounds - 1`, so the halted round re-runs and its
investigator re-reads any review it was handed. After a critic's escalation it is `rounds`, since that
critic wrote the round's review. After an investigator's escalation in round 1 it is `rounds` too: round 1
was handed no review and its critic always runs, so the relaunch loses nothing and its first critic
re-judges as below. The round numbers then continue, and each launch writes its reviews in its own launch
folder (§10), so the earlier review files and `r<N>` lines stay intact. The first investigator reads the
last run's review in the highest-numbered launch folder that holds it, or directly in the stateDir when an
engine from before launch folders wrote it. `maxRounds` counts only the new run's
rounds. The ledger means the search **continues** rather than restarting. A fresh investigator reads
what is already closed and does not re-walk it. The halts to resolve first are a `needs_user`
escalation, an unattested write (check the files `haltReason` names), and a token-budget stop (nothing
to resolve there, just re-invoke). After a critic's unattested write, the relaunch re-runs that round as
its first round. Its critic runs unless that round's investigator stops the run first. That critic
writes the round's review in the new launch folder, beside the halted launch's copy, and re-judges any
verdict line that names the round. A resumed run's first
critic re-judges every option file and re-opens every ledger line the current criteria no longer
disqualify, so a criteria edit between runs reaches every earlier verdict, and `options` then holds the
files it upheld. A relaunch with neither a `nextStep` nor a thrown error at hand takes the `priorRounds`
value §9 names.

The run can also stop by **throwing**: any of the three agents returned nothing. Re-invoke with the same
args, `priorRounds` and `launchDir` included, and pass the `Workflow` tool's `resumeFromRunId` to replay
completed agents from cache. A replay reserves no launch folder, so it meets only the files its
interrupted attempt left in its own.

## 9. Args reference

Full schema + defaults: the Config block atop `workflows/investigate/src/entry.js` (the canonical source,
which dwfb builds into `investigate-cycle.mjs`). Pass `args` inline.
- **Required:** `runId` · `root` (§3) · `planPath` (absolute path to the criteria file) ·
  `priorRounds` on `phase:"run"` (0 for a new search, the value the last return's `nextStep` names on a
  resume (§8), the value the last run took when it threw, or with neither a `nextStep` nor a thrown error
  at hand, such as in a new session, the highest `<N>` among the `acceptance-review-r<N>.md` files in the
  stateDir and in its launch folders, 0 when there are none) · `launchDir` on `phase:"run"` (the absolute
  path of the `launch-<n>` folder that `node <launch.mjs> reserve <stateDir> --keep options` prints, newly
  reserved for every launch but a replay, which passes the replayed launch's own. The engine **throws** when
  it is missing or blank, and when it is not a folder named `launch-<n>` directly inside the stateDir.
  `phase:"refine"` writes no file and takes none).
- **Optional:** `phase` (`refine` | `run`, default `run`, and any other value **throws**) ·
  `sources` (starting avenues — §3, where an entry with neither `id` nor `focus`, or with any other key,
  **throws**) · `context` (domain facts) · `testbed` (how to check a candidate empirically) · `target.repo`
  (absolute, read-only, a relative path or a `target` that is not an object **throws**) ·
  `target.lang`/`target.framework` (hints) · `maxRounds` (5; **throws** unless it is an integer in 1–50 — it
  used to coerce, and a NaN bound silently produced a zero-round run reported as an ordinary round-budget
  exit) ·
  `minRoundBudget` (100k) · `models`/`efforts` (`models` and `efforts` map a role key to a value. The role
  keys are `criteria`, `investigate` and `critique`. A model is `opus | sonnet | haiku | fable` and an effort
  is `low | medium | high | xhigh | max`. All three roles default to opus, and every role defaults
  to `high`. The engine **throws** at launch, naming the arg, on a value that is not an object, a
  key outside the role keys, and a value outside its set. Choose each role's model by the task and
  how much judgment the role needs, as the develop guide §3 says. One launch log line names each role's model
  and effort) ·
  `agentTypes` (custom subagent per role — must exist in your registry. It takes the same role keys and
  **throws** at launch on a value that is not an object, a key outside the role keys and a blank name) ·
  `stateDir` (override `runs/<runId>`). A `context`, `testbed`, `target.lang` or `target.framework` that is
  not a string **throws**.
- **Exit survey:** `notes` (`{ dir, survey }`, two absolute paths). Set it when the user asks for
  the agents' feedback on a run. `dir` is the folder the answers go to, outside the target repo and
  outside `runs/<runId>/`, such as `<root>/runs/<runId>-notes`. `survey` is `tools/EXIT-SURVEY.md` of
  this checkout, or of the plugin folder the skill names in an installed plugin. Every agent prompt
  then ends with an instruction to append the survey's answers to its own file in `dir`.
  A `notes` arg without both paths **throws**. Once the run ends, run `node <survey's folder>/survey.mjs
  <dir>` and report the themes of the `SURVEY.md` it writes to the user.

## 10. State files (`runs/<runId>/`, outside every repo)

- `options/<id>.md` — one per option the investigator qualified: per-criterion evidence with citations,
  what it buys, what it costs, sources. Once a critic judges it, its first line is the verdict line
  `verdict: upheld rN` or `verdict: disqualified rN`. Only the critic writes that line. A re-proposed
  option's file is rewritten without one, so it is unverified again. A critic-disqualified option's file
  stays on disk.
- `DISQUALIFIED.md` — the append-only ledger: one terse line per rejected candidate,
  `r<N> <inv|crit> — <candidate> — FAILS|UNPROVEN <criterion> — <why> — <source and locator>`, with
  `NEAR-MISS: ` in front of the candidate that failed exactly one criterion. A line reads `UNPROVEN` in
  place of `FAILS` when no checked source settles the criterion, and names the sources checked and the
  source that would settle it. An
  investigator's `r<N> inv — FLAG <candidate> — ...` line disputes an earlier line with a citation, and
  the next critic rules on it. **This is the
  search's memory** and the reason each round diverges from the last.
- `SEARCHED.md` — the append-only **avenue** log: an `r<N> SWEPT:` line per avenue swept, carrying the
  search terms used and what it yielded, and exactly one `r<N> NEXT:` line per round naming the most
  promising unswept avenue and the confidence in it. The ledger closes candidates; this closes ground, and
  it is what a resumed run reads to avoid re-running the last round's searches.
- `launch-<n>/` — one folder per run-phase launch, which the pre-launch command `node <launch.mjs> reserve
  <stateDir> --keep options` creates one past the highest `launch-<n>` in the stateDir and prints as
  `launchDir`. Its `kept/options/` holds the option files as they were before that launch. A launch writes
  its `acceptance-review-rN.md` and `DETERMINATION.md` only in its own launch folder, so no launch replaces
  a review or a determination an earlier launch wrote, and a replay meets only the files its interrupted
  attempt left. The files above stay in the stateDir across launches. Files that an engine from before
  launch folders left directly in the stateDir stay where they are.
- `launch-<n>/acceptance-review-rN.md` — the critic's findings for round N: per-option verdicts, its
  rulings on the new ledger lines and flags, near-miss corrections, any contested termination claim, and
  the corrections it made to the determination and any defect left in it. A run's first round
  writes one unless its investigator stops the run first. A later round that runs no critic writes none,
  and the next critic checks its ledger lines. When the run stalls before that critic, the stall's log
  line and `nextStep` name those lines as unchecked.
- `launch-<n>/DETERMINATION.md` — the run's product file, in the fixed shape of §6, linking to
  `options/<id>.md` rather than restating them. Written on a terminating round **and** on the last
  round the budget allows (labelled a partial result when that round claims no termination). **The return
  names it only where the run ENDED in one of those two
  states** — which is narrower than where one was written: a run that claims termination in round 1, gets
  contested, then stops on the token budget has a real (stale) determination on disk that `determination`
  does not name, and so does a last round that escalated instead of concluding. That gap is deliberate,
  and it errs the safe way: the field never names a file nothing wrote. When a run halts, look in its
  launch folder before assuming there is nothing there. A run that stalls after a round whose claim the
  run did not accept has that round's file on disk too, and the stalled `nextStep` names it as an
  unaccepted determination that is not to be relayed.
- `NEEDS-USER.md` — escalations; on a verified no-solution, which criterion the user might relax. It is
  cumulative across relaunches. Each entry opens with `## launch <n> r<round> investigator` or
  `## launch <n> r<round> critic`, where `<n>` is the number of the launch folder, so a relaunch that
  reruns a halted round heads its entries apart from the earlier launch's. Entries an earlier engine wrote
  keep their `## r<round> <role>` headings. A needs-user `nextStep` names the heading of the new entries.
  A critic halt on a `no_solution` round names the investigator's heading as well, since that round's
  investigator wrote an entry too. An investigator halt names the critic's heading as well when that
  round's critic also escalated.
