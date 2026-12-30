# docs-cycle — operator guide (for Claude)

`docs-cycle.mjs` provisions the **local doc set a project needs to build against**: one **gatherer** per
source (web / repo / local files) **copies the relevant docs verbatim** into a folder — selection and
subtraction at capture, never paraphrase — a **scrubber** cleans each web source of capture junk in
place, then a **curator** organizes and splits the set, deletes what the brief doesn't need, writes
`INDEX.md`, checks **cross-source consistency + coverage**, and finally **spot-checks a bounded sample**
of files against their cited sources; gaps it finds (missing coverage *or* files needing recapture)
drive a bounded gap-fill round, whose one gatherer fills every gap and scrubs its own captures. Built to
`../../principles/WORKFLOW-PRINCIPLES.md` — a *provision* workflow. It is deliberately **happy-path**: no
review loop or blind reviewer (the user judges); the gap loop is the only feedback. There is **no
claim-verifier agent by design**: a verifier exists to catch the gap between a gatherer's *paraphrase* and its
source, and verbatim capture leaves no such gap. What remains checkable — coverage, cross-source consistency,
and the one sample that tests the verbatim promise — needs the whole set at once, so it lives in the curator.
Nothing is written outside `outDir` (an engine-owned folder), staged, or committed.

## 0. Checklist

Work every step in order. Each step cites the section that holds its rule, and a step that opens with a
condition in parentheses runs only under it.

### Before the run

1. Check that the job is worth a curated local doc set (§1). Output: that job, or the other path §1 names
   for it.
2. Frame with the user the brief (the task, the systems touched, the versions in scope) and the sources,
   matched to the brief (§2 step 1, §4). Output: the brief and the source list.
3. (for a complex brief) Author the brief in `EnterPlanMode` (§2 step 1). Output: the brief file.
4. (when step 3 ran) Get the user's approval of the brief with `ExitPlanMode` (§2 step 1). Output: the
   user's approval.
5. Settle `outDir` with the user: a fresh directory dedicated to this one doc set, or none for run-state
   (§2 step 1, §3). Output: the `outDir` value, or the user's choice of run-state.
6. Choose the `runId` and `root` args (§3, "Relaunch vs. new run", §7). Output: a value for each.
7. Set `sources` to the list step 2 framed, giving each source an id that stays distinct after slugging
   (§3, §4). Output: the `sources` value.
8. Set `planPath` to the absolute path of step 3's brief file when step 3 ran, and `brief` to step 2's
   brief otherwise (§2 step 1, §3). Output: the `planPath` or `brief` value.
9. (when any source has `kind:"repo"`) Set `target.repo` (§3). Output: the `target.repo` value.
10. (when any source is a web source) Confirm that the session has WebSearch and WebFetch (§3). Output:
    both tools listed in the session.
11. (when agents should verify non-official claims empirically) Set up the `testbed`, read-only by
    construction and with a redaction rule when it carries a credential (§3). Output: the `testbed` value.
12. (when step 11 set a `testbed`) Pre-allowlist its commands in the project's settings (§3). Output: an
    allow rule for each testbed command.
13. Choose the optional args the run needs: `fidelitySample`, `maxRounds`, `models`, `efforts`,
    `agentTypes`, `stateDir` and, when the user wants the agents' feedback, `notes` (§3, §7). Output: a
    value for each arg chosen.
14. Check that the `MEMORY.md` index this session loaded at its start, and each topic file it points to,
    holds no line on this run's plan or goal, and when one does, remove the line and launch from a new
    session. Then run `git -C <target.repo> status --short` (`node --version` when the run has no
    `target.repo`) with run_in_background, then end the turn (root `CLAUDE.md`, "Launch from a notification
    turn"). Output: the index checked, and that tool call is the last one of this turn.
15. In the turn the notification starts, call Workflow with `scriptPath` set to the absolute path of
    `docs-cycle.mjs` and the args steps 5 to 13 chose (§2 step 2, root `CLAUDE.md`, "Launch from a
    notification turn"). Output: the Workflow run id (`wf_...`).

### After the run

16. (when the run threw on a relayed user request) Relaunch through steps 14 and 15 with the same args and
    `runId` and no `resumeFromRunId`. Stop this pass of the list there, and work it again from step 16
    once that run ends (§2, root `CLAUDE.md`, "Launch from a notification turn"). Output: the relaunch's
    Workflow run id.
17. (when the run threw because the curator returned nothing) Re-invoke through steps 14 and 15 with the
    same args and `runId` plus the Workflow tool's `resumeFromRunId`. Stop this pass of the list there, and
    work it again from step 16 once that run ends (§5). Output: the resumed run's Workflow run id.
18. (when the run threw because every source reported zero files) Check the sources, the brief and, for a
    web source, the session's web access, then relaunch through steps 2 to 15, changing at those steps only
    each input the check found wrong. Stop this pass of the list there, and work it again from step 16 once
    that run ends (§4). Output: the relaunch's Workflow run id.
19. (when `failed` holds a `gather` entry) Warn the user first that the coverage of each source those
    entries name may be partial (§2 step 3, the return's `nextStep`). Output: the warning.
20. (when `failed` holds a `scrub` entry) Warn the user first that the files of each source those entries
    name may still hold nav chrome or ads (§2 step 3, the return's `nextStep`). Output: the warning.
21. (when `indexWritten` is false) Check that the file the return's `index` names exists, and warn the user
    first that the curator did not confirm writing it (§2 step 3, the return's `nextStep`). Output: the
    warning, with the check's result.
22. (when `foreignContent` is true) Warn the user first that `outDir` held each path `foreignPaths` names,
    left in place, and that a re-run needs that content moved out or another `outDir`. When `foreignPaths`
    is empty, list that content of `outDir` yourself (§3, §6, the return's `nextStep`). Output: the warning,
    with each path.
23. (when `fidelity.uncovered` is above 0) Read the Coverage notes for each recapture entry still open before
    anyone relies on the set. When `nextStep` holds a warning with that count, warn the user first with it
    (§6, the return's `nextStep`). Output: each file those entries name, or that the notes hold none, and
    the warning when `nextStep` holds it.
24. Present the set from the file the return's `index` names, its Coverage notes included: what was
    gathered, each cross-source inconsistency and each unresolved gap, and each file, a recapture included,
    whose source could not be reached for its check, which the gap count leaves out (§2 step 3, §6,
    the return's `nextStep`). Output: each of them presented.
25. Present the fidelity spot-check result from `fidelity`, where a low or zero `checked` count means the
    verbatim promise went untested, not that it held (§6, the return's `nextStep`). Output: the result
    presented.
26. (when the run had no `outDir`) Tell the user that the set lives in gitignored run-state, in the folder
    the return's `outDir` names (§3, the return's `nextStep`). Output: the user told.
27. (when the run had no `outDir` and the set should persist) Copy that folder into the project, or
    relaunch through steps 14 and 15 with `outDir` set. A relaunch stops this pass of the list, and the
    list runs again from step 16 once that run ends (§3, the return's `nextStep`). Output: the copied
    folder's path, or the relaunch's Workflow run id.
28. (when a plan file or a working agent builds against the set) Point it at the file the return's `index`
    names (§1, §6, the return's `nextStep`). Output: that path in the plan file or the agent's prompt.
29. (when `notes` is set) Run `node <survey's folder>/survey.mjs <notes.dir>` and report the themes (§7).
    Output: the themes of the `SURVEY.md` it writes.

## 1. Scope (check FIRST)

Right size: a task worth a **curated local doc set** — an API integration (the official reference), an
upgrade (release notes + migration guide + current docs), a complex feature touching several documented
systems. Too small (one doc page answers it) → just read/fetch it. Want a synthesized **answer** to a
question → the `deep-research` **skill**. Want to **decide** among options → `decide-cycle`. The output
folder here is the ideal input to a `develop-cycle` plan file. The implementer reads the
official docs verbatim instead of a rewritten spec.

## 2. The flow

Launch every run from a notification turn (root `CLAUDE.md`, "Launch from a notification turn").
Each gatherer, the gap-fill gatherer included, says whether its context holds a relayed user request.
When one does, the engine throws before curation.
Pick a `runId`. `Workflow` loads by path: `scriptPath` = absolute path to `docs-cycle.mjs` + args.
No mid-run questions — frame it with the user first:

1. **Frame the brief + sources + destination with the user.** The brief says what the docs are **for** —
   task, systems touched, and **versions in scope** (it decides every keep/skip). The sources are the
   doc sets to pull: for an API, usually just its official reference; for an upgrade or cross-system
   work, several (release notes, migration guide, each system's docs). Settle **where the set should
   live** (`outDir`, an absolute path): a **fresh directory dedicated to this one doc set** — e.g.
   `<repo>/docs/stripe/`, one folder per system/API, created if missing. The engine owns that folder (§3);
   no destination → run-state, copy out later. A complex brief goes in **`EnterPlanMode`**, approve, pass
   `planPath`; a simple one inline as `brief`.
2. **Run** the engine (`sources` + `brief`/`planPath` + `outDir`). It gathers verbatim, scrubs capture
   junk from web captures, curates + indexes, fills gaps (bounded by `maxRounds`), and returns the
   folder + index paths and counts.
3. **Present** the set: follow the return's `nextStep`. It names the counts, the files to show and
   every warning to lead with. `failed` holds one `{ id, stage }` entry per source and stage whose
   agent returned nothing or whose agent call threw, such as at the user's token target. A `gather` entry
   means the source lost its gatherer, so its coverage may be partial. A dead gap-fill gatherer adds one
   `gather` entry per gap directory of its round. A `scrub` entry means the web source lost its scrubber, so
   its files may still hold nav chrome or ads. `indexWritten` is false when the curator never confirmed
   writing `INDEX.md`.

## 3. Pre-run setup (your job — no setup agent)

- **`root` — REQUIRED:** the absolute base run-state hangs off (this checkout — or, from the installed
  aipg plugin, the persistent data dir the skill resolves, never the version-swapped install dir).
- **`sources` — REQUIRED:** the array from §4 (strings = web sources, or `{ id, kind, focus }`).
- **`brief` (inline) OR `planPath` — one REQUIRED.** Include the versions in scope — the gatherers
  capture for those versions and the curator flags mismatches.
- **`target.repo`** is required only if any source has `kind:"repo"` (else that gatherer has nothing to
  read — the engine warns).
- **Web sources need web access** in your session (WebSearch/WebFetch). Repo/files sources don't.
- **`testbed` (optional):** how agents may **empirically verify** claims (e.g. read-only `curl` against
  a live API — include required headers/rate limits). With it set, claims from **non-official** sources
  are treated as hypotheses: verified against the testbed before capture, the exact command + response
  recorded verbatim next to the claim; unverifiable → marked UNVERIFIED or left out. Official
  docs are captured as-is. Keep it read-only by construction, and **pre-allowlist the commands** (e.g.
  `Bash(curl *)`) in the project's settings — a background run can't answer permission prompts. If the
  testbed carries a **credential** (an API key), pair it with a redaction rule ("record commands with
  the key as REDACTED") so it never enters a doc file; the engine hands the testbed only to the roles
  that verify (gather, curate) — the scrubber never sees it — but it still lands in those agents'
  prompts and transcripts, so use a low-stakes key.
- **`outDir` (optional but usually wanted) — the folder is ENGINE-OWNED:** where the curated set lands,
  decided with the user (§2.1). Point it at the absolute path of a **fresh directory dedicated to this one
  doc set** (`<project>/docs/<system-or-api>/`, created if missing) — never a shared or pre-existing docs
  folder: the curator **deletes freely inside it**, and that whole-set authority is what makes curation,
  dedup and re-curation work. Anything it finds there that is neither a source-headed capture for this doc
  set (from this or an earlier run into `outDir`) nor a curator-written file is left alone and
  reported (`foreignContent` + `foreignPaths` in the return) — that report means `outDir` was pointed
  at the wrong folder; move the content out or pick another dir before re-running. Still never staged
  or committed. Default without it: `runs/<runId>/docs` (gitignored run-state you copy out later).
- **`fidelitySample` (optional, default 3; `0` disables):** after the index is written, the curator
  spot-checks up to N captured files against the source cited in each file's own header (§6). Leave it
  on unless the sources are unreachable — at `0` the verbatim promise is asserted and never tested,
  apart from the recapture check (§6), which runs whatever the sample size.
- **Relaunch vs. new run.** A run into a folder that already holds a set (the same `runId` without
  `outDir`, or the same `outDir` under any `runId`) gathers into and re-curates that set. For a new
  set, point `outDir` at a new directory. Without `outDir`, a new `runId` gives a new folder. Never
  clear a folder that holds a set. docs takes no `launchDir`, unlike the engines that write each launch's
  records in a launch folder, since every file it writes belongs to the doc set it curates in place.

## 4. Sources — the doc sets to pull

Each source is one gatherer: `{ id, kind, focus }` (a bare string = a web source); ids that collide
after slugging throw, since two gatherers would write into the same `<outDir>/<id>/`. An id that slugs to
`r<n>` becomes `source-r<n>`, since a gap-fill round's gatherer takes the label `gather:r<n>`. If
**every** source reports zero files in round 1 the engine throws — nothing was captured, so check the
sources/brief (and web access for `web` sources) and re-run.
- **`web`** — official documentation pages for the version in scope; an external API means its official
  reference. Prefer primary sources over blogs.
- **`repo`** — docs/READMEs/reference material inside `target.repo` (read-only, cited by path).
- **`files`** — a local doc set the `focus` names (cited by path).

An entry with no `kind` is a `web` source, and any `kind` other than these three **throws**, naming the
entry's position. Two legacy spellings stay legal: the kind value `docs` means `files`, and the key `source`
is read when `kind` is absent. An entry with a key other than `id`, `kind`, `focus` and `source` **throws**,
naming the key.

Match sources to the brief: an API integration usually needs **one** (the official reference); an
upgrade or cross-system task needs **several**. The curator's gap loop backfills what you miss, but a
well-framed source list converges in one round.

## 5. Roles (in the engine)

The JS conductor routes only paths + counts. Each agent is fresh. Docs work is simple next to
code, so every role defaults to a fast tier (override via `models`).

- **Gatherer** (gather · sonnet) — in round 1, one per source; **copies** the brief-relevant docs verbatim
  into `<outDir>/<id>/`, one file per page/topic, each with a source header (URL or path, version, retrieval
  date). Subtraction at capture: skips nav, marketing, other versions, irrelevant features. HTML→markdown
  conversion is fine; changing words is not. In a gap-fill round, **one** gatherer (`gather:r<N>`)
  carries every gap: it reads each gap's Coverage-notes entry in `INDEX.md` by path, captures each gap
  into `<outDir>/<gap id>/` from the source the entry names or from a page of the same doc set that the
  source links to, and scrubs its own web captures under the scrubber's rules, so no scrubber runs per
  gap. A gap id with no entry gets no capture, and the run logs it.
- **Scrubber** (scrub · haiku) — round 1 only, one per web source, pipelined off its gather (no barrier). Repo
  and files sources skip it: their captures are usually markdown already, with no HTML chrome. Cleans the
  source dir in place: removes capture junk (nav/menu fragments, cookie banners, feedback widgets,
  broken markup), fixes mangled markdown formatting, changes no words, keeps source headers. Unsure →
  keep; relevance deletion belongs to the curator.
- **Curator** (curate · sonnet) — one per round, after all sources land (the one genuine barrier —
  consistency and coverage need the whole set). Organizes + splits at heading boundaries (text moves
  verbatim, headers carried into every part), deletes irrelevant/duplicate content, writes `INDEX.md`
  (one line per file + Coverage notes), then — last, once the index is safe on disk — **spot-checks up
  to `fidelitySample` files against their cited source**. Writes each gap a fresh gather could fix as an
  id'd Coverage-notes entry (`gap-r<round>-<n>`) naming the file, the source and the reason, and returns
  only `{ kind, id }`: missing coverage **or** a recapture (wrong version pulled, failed spot-check). Reports
  (never deletes) content in `outDir` that is neither a source-headed capture for this set nor a
  curator-written file. A dead gatherer is survivable (what it wrote is on disk and still gets curated, and
  scrubbed first for a web source); a dead **curator throws** — nothing else produces the set, so re-invoke
  with the same args/`runId` and pass the `Workflow` tool's `resumeFromRunId` to replay from cache.

## 6. Contracts (keep intact)

- **Verbatim rule.** Doc content is copied, split, and deleted — never rewritten,
  paraphrased, or summarized. Brevity comes from leaving content out, never from compressing what's
  kept. Deleted web content stays re-fetchable via its cited URL — the source remains the single truth.
- **That promise is sampled, not asserted.** After the index is written the curator opens the source a
  file's own header cites and compares one substantive passage (a code block, a parameter table) word
  for word — up to `fidelitySample` files, default 3. Round 1 samples the whole set. A gap-fill round
  samples only the files its gap-fill gatherer captured, and the return's `fidelity` counts sum every
  round. A reworded, condensed or reordered passage fails and re-enters the gap loop as a recapture.
  `fidelity.uncovered` sums the failures above each round's number of returned gaps. It is a lower bound,
  since a gap may name missing coverage. It stays after a later round recaptures such a file, since no
  return names the file. Such a failure starts no extra round. A curator that leaves one out with its gap
  list below the schema's limit contradicts itself, and `nextStep` then opens with a warning.
  An unreachable source is skipped honestly: `fidelity.checked: 0` is valid and means *untested*, not
  clean. `fidelitySample: 0` removes the sample.
- **Each recapture is checked before it replaces a file.** Before the curator deletes a file a newer
  capture recaptures, it compares one substantive passage of the new capture against the source in the
  new capture's own header, and counts the check in `fidelity`. A match deletes the superseded file. A
  failed recapture is deleted, the superseded file stays, and the gap is returned again. An unreachable
  source keeps both files and the gap's Coverage-notes entry, and the curator does not return the gap.
  The curator checks that entry again in any later round or later run into the same folder. The check
  runs in every round, `fidelitySample: 0` included.
- **The curator is the checker.** Cross-source inconsistencies (version mismatches, contradictions) and
  coverage gaps are found by the one agent that reads everything — no separate verifier re-reading the
  same files.
- **Scrub is junk-only.** The scrubber strips mechanical capture artifacts and fixes formatting — it
  never judges relevance and never changes words; when unsure it keeps.
- **Bounded gap loop.** Round 1 runs `gather → scrub (web sources) → curate`, and each later round runs
  `one gap-fill gather → curate`, up to `maxRounds` rounds (default 2). Gaps returned are thin routing
  ids (`{kind, id}`) covering missing coverage *and* recaptures (wrong version, failed spot-check).
  Each gap's file, source and reason live in its Coverage-notes entry, which the gap-fill gatherer reads
  by path and a later curator keeps under the same id while the gap stays open. A round's new gaps are
  numbered in sequence past the highest `<n>` the previous `INDEX.md` uses for that round, so a relaunch into
  the same `outDir` mints no id an open gap holds. A repeated gap id is dropped, and the run logs it. A gap
  directory that would collide with an id already used this run is suffixed (`-2`, `-3`, …), so no gather
  overwrites another's captures. Gaps still open at the bound stay listed there for the user.
- **INDEX.md is the entry point.** One line per file — path, what it covers, when to read it — plus
  Coverage notes. The consuming agent starts there.
- **`outDir` is engine-owned; everything outside it is read-only.** The engine writes only the doc set +
  index and never touches, stages, or commits any repo. Inside `outDir` the curator has full delete
  authority — which is why it must be a fresh directory per doc set (§3). Foreign content there is
  reported (`foreignContent`/`foreignPaths`), never deleted: a signal that the folder was wrong, not a
  guard that makes a shared one safe. A path in the curator's `foreign_paths` sets `foreignContent`,
  whatever its `foreign_content` says.

## 7. Args reference

Full schema + defaults: the Config block atop `workflows/docs/src/entry.js` (the canonical source, which
dwfb builds into `docs-cycle.mjs`). Pass `args` inline.
- **Required:** `runId` · `root` (§3) · `sources` (§4, where an entry with neither `id` nor `focus`
  **throws**) · `brief` (inline) **or** `planPath` (absolute path to a framing file), where an empty text
  reads as not given and any other `brief` or `planPath` that is not a string with text **throws**.
- **Optional:** `outDir` (the absolute path of a fresh dir dedicated to this set, usually
  `<project>/docs/<system>/`, and a relative path **throws**, since it would resolve under `root` and not
  under the project; default `runs/<runId>/docs`) · `fidelitySample` (3; a literal `0` disables the
  spot-check, but any value that is not an integer **throws** — `""`, `false` and `[]` all coerce to `0`, a
  floored `0.5` is `0` too, and silently turning the verbatim check off is exactly the failure the check
  exists to prevent) · `maxRounds`
  (2; **throws** unless it is an integer in 1–50) · `testbed` (how to empirically verify non-official
  claims — §3) · `target.repo` (absolute, a relative path or a `target` that is not an object **throws** —
  required for `repo` sources) · `models`/`efforts` (`models` and `efforts` map a role key to a value. The
  role keys are `gather`, `scrub` and `curate`. A model is `opus | sonnet | haiku | fable` and an effort is
  `low | medium | high | xhigh | max`. The gather and curate roles default to sonnet, the scrub role
  defaults to haiku, and every role defaults to `high`. The engine **throws** at launch, naming the
  arg, on a value that is not an object, a key outside the role keys, and a value outside its set.
  Choose each role's model by the task and how much judgment the role needs, as the develop guide §3 says. One
  launch log line names each role's model and effort) · `agentTypes` (custom subagent per role — must exist in
  your registry. It takes the same role keys and **throws** at launch on a value that is not an object, a key
  outside the role keys and a blank name) · `stateDir` (override `runs/<runId>`). A `testbed`,
  `target.lang` or `target.framework` that is not a string **throws**.
- **Exit survey:** `notes` (`{ dir, survey }`, two absolute paths). Set it when the user asks for
  the agents' feedback on a run. `dir` is the folder the answers go to, outside the target repo and
  outside `runs/<runId>/`, such as `<root>/runs/<runId>-notes`. `survey` is `tools/EXIT-SURVEY.md` of
  this checkout, or of the plugin folder the skill names in an installed plugin. Every agent prompt
  then ends with an instruction to append the survey's answers to its own file in `dir`.
  A `notes` arg without both paths **throws**. Once the run ends, run `node <survey's folder>/survey.mjs
  <dir>` and report the themes of the `SURVEY.md` it writes to the user.

## 8. State files (`runs/<runId>/`, outside every repo — or `outDir`)

- `docs/<source-id>/*.md` and `docs/<gap-id>/*.md` — the verbatim docs, one file per page/topic,
  source-headed. The curator may reorganize/split these.
- `docs/INDEX.md` — one line per file + Coverage notes (cross-source inconsistencies, and one id'd entry
  per open gap naming its file, source and reason).
