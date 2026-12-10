# Changelog

What's changed, newest first: new workflows, changes to how they work, and bugs worth knowing about.

### 2026-12-09

- **The state store work is parked on the `db-test` branch.** The `dev` branch was renamed to `db-test`.
  `main` holds no store code, and a state root stays in file mode there. The build of the setup check's
  store question was stopped before review and is kept apart on the branch `db-test-wip-onboard-store`.
- **`store-admin.mjs preview --root <root>` shows what a store made from a root's files would hold, on the
  `db-test` branch.** It makes the store, imports the root with `<root>/import-map.json`, checks it and
  writes the report file `aipg-store.report.txt`. It keeps the copy `aipg-store.preview.db` for a look,
  removes the store and changes no mode. Its summary lists the row counts, each gap and a next step.
- **`preview` writes a proposed import map, on the `db-test` branch.** `import-map.proposed.json` holds an
  exact text for each folder and plan file that the writer run of a backlog block title or a plan folder
  ties to a project. `--rest <project key>` adds one for each that is left. A text acts once the file is
  copied over `import-map.json`.
- **`store-admin.mjs move --root <root>` imports, checks and switches a root in one command, on the
  `db-test` branch.** It refuses a gap that stays unless `--with-gaps`, and it refuses a folder a run may
  be writing unless `--idle`. A stop before the switch removes the store it made.
- **A state root in store mode loads the round files of its launches and its notes folders, on the `dev`
  branch.** The reviews, the risk files, the pulled lists, the commit messages and the survey answers stay
  the files that agents write. Each of the commands `store-admin.mjs fold`, `plan-edit.mjs args` and
  `plan-edit.mjs refine` loads them as documents of their unit and round. A file whose text changed keeps
  its earlier text as an older document. The load prints one line that starts with `round ` for each
  problem and stops no command.
- **A document names the agent call that wrote it, on the `dev` branch.** The view `api_v1_document` gains
  the columns `call_id` and `call_role` for the round files of a develop or refine launch.
- **The pulled entries of a launch follow its pulled list, on the `dev` branch.** The import and the load
  use one rule. A unit that holds two pulled lists follows the newest one.
- **The view `api_v1_round_report` holds the outcome of each round, on the `dev` branch.** One row per round
  of a develop or refine launch gives the values its agents returned, such as the build result, the issue
  count of the blind review and whether acceptance passed.
- **A store made before this change is made again, on the `dev` branch.** The schema gained the view and
  lost thirteen columns of the table `round` that no code wrote.
- **The develop prompt gives each line of `DECISIONS.md` one head, on the `dev` branch.** A logged fix
  starts `FOCUSED <id> rN, launch <n>:` or `PROACTIVE <id> rN, launch <n>:`, a default starts
  `ESCALATED <id> rN, launch <n>:`, and a plan amendment pointer starts `AMEND pointer: <id> rN, launch <n>:`.
  A default that also went to a backlog entry ends on `Backlog entry <entry id>.` The store links a decision
  row by these heads. Acceptance still reads a line of the older form `FOCUSED <id>:`.
- **The import links its ledger rows as the ledger load does, on the `dev` branch.** An amendment, a
  decision and a question name the agent call that wrote them, and a develop dismissal names its unit.
- **Five columns of `api_v1_round_report` have new names, on the `dev` branch.** Each integer count ends in
  `_count`: `develop_tests_run_count`, `develop_plan_amendment_count`, `develop_backlog_entry_count` and
  `quality_contested_dismissal_count`. `acceptance_is_committed` is now `acceptance_committed`. A store made
  before this change is made again.
- **The develop prompt bounds a gate wait loop at 30 checks, on the `dev` branch.** A loop of 45 checks could
  outlast the shell tool's time limit of 10 minutes.
- **`red-run.mjs --help` prints the usage and exits 0, on the `dev` branch.** `-h` does the same, wherever
  it stands among the arguments.

### 2026-12-08

- **A decision row of the store names its unit, round, block, agent call and backlog entry, on the `dev`
  branch.** The import and the ledger load fill them for a line of `DECISIONS.md` that names its block id,
  round and launch after its tag, such as `ESCALATED blk-a r2, launch 1:`. The backlog entry is read from a
  closing sentence `Backlog entry <id>.` of such a line. A line of another form keeps these links empty.
- **The import links an entry and a pulled entry by the rule of the entry load, on the `dev` branch.** An
  id of a `Supersedes:` or `Pulled:` list links the one entry that holds it, and an id that two or
  more entries hold gives no link and one report line. A pulled id of a launch resolves as the view
  `api_v1_unit_result` resolves it. A store that an earlier import filled is made again to hold these rows.
- **A plan file under a linked `plans/` folder loads into the store, on the `dev` branch.** The first load
  refused such a file as outside the root. The lines of `store-admin.mjs adopt` and the holds of the fold
  now name that file by its canonical path, so `fold --clear` finds the hold.
- **A state root in store mode loads its backlog entries and issue entries, on the `dev` branch.** The
  backlog files, the audit issue files and the plan files with a fix block stay the files that agents and
  the operator read and edit. Each of the commands `store-admin.mjs fold`, `plan-edit.mjs args` and
  `plan-edit.mjs refine` loads them. The store then holds one row per entry with its status, its text and
  each earlier text. An entry that leaves its file is marked gone and keeps its history. A load prints one
  line that starts with `entry ` for each problem and stops no command.
- **The read views leave out or flag a gone entry, on the `dev` branch.** `api_v1_entry` and the entry
  counts of `api_v1_plan` and `api_v1_block` leave out a gone entry. Each other view that carries an entry
  gains the column `entry_is_gone`.
- **The view `api_v1_unit_result` holds each result a develop unit reported, on the `dev` branch.** One row
  joins a reported issue or a pulled backlog entry to its entry, plan and block.
- **A store made before this change is made again, on the `dev` branch.** The schema gained the column
  `entry.gone_at`, and a store holds the hash of the schema it was made with.

### 2026-12-07

- **A state root in store mode loads the ledger files of its runs, on the `dev` branch.** The declined
  findings, amendments, decisions and questions of a run stay the files its agents read and edit. Each
  of the commands `store-admin.mjs fold`, `plan-edit.mjs args` and `plan-edit.mjs refine` loads them.
  The store then holds in force each record that stands in its file with no retired mark. A question stays
  in the store when it leaves its file. A load prints one line that starts with `ledger ` for each problem
  and stops no command.
- **A loaded ledger row links to the run's records, on the `dev` branch.** A declined finding takes its
  unit. An amendment or a question takes its round and the agent call that wrote it, once ingest has
  written them.
- **The store records more of each launch, on the `dev` branch.** Ingest fills the target repo of a launch
  and the model and effort of each unit. `--reserve` records the commit the target repo was at.
- **The ledger load reads every ledger file on every command, on the `dev` branch.** The load skipped a file
  by a compare of times, and a launch written with an earlier time could leave a retired record in force. The
  load now decides from the file text and the store rows. A file whose text and rows agree writes nothing and
  prints no line.
- **`store-admin.mjs check` names the step after a `load` of a dump, on the `dev` branch.** `load` writes no
  marker, so a dump of a root in store mode needs `store-admin.mjs adopt` after it. The check line says so.

### 2026-12-06

- **The plan tools serve a state root in store mode, on the `dev` branch.** No command switches a root yet, so
  every root still works from its files. Under a root in store mode:
  - `plan-block.mjs` prints a store plan from the store, and `--rev <n>` names one revision.
  - `plan-edit.mjs load` stores an edit of a plan file as a revision, `write` writes a missing plan file
    from the store, and `set` changes a block status through the store.
  - `plan-edit.mjs args` ingests and folds the finished runs, loads each named plan and prints each row with
    its `rev`. With `--reserve` it approves that revision and writes the run, the launch and its units.
  - `plan-pull.mjs` reads the status of a block in another plan from the store.
- **`plan-block.mjs <plan> --all` prints an entire plan, on the `dev` branch.** It works for a plan file too.
- **`plan-edit.mjs args` refuses a flag where a value is due, on the `dev` branch.** `args plan.md --pack
  --fold-only` used to take `--fold-only` as the repo.
- **`store-admin.mjs ingest` takes a run that names its root through a link, on the `dev` branch.** It
  compared the two paths as text, so a root reached through a junction had no runs.
- **Develop reads a store plan at the revision its launch reserved, on the `dev` branch.** A `plans` row
  may carry `rev`, which `plan-edit.mjs args` prints, and each plan command of that row then holds
  `--rev <n>`. A run with no `rev` row works as before.
- **Each develop role reads other blocks through `plan-block.mjs --all`, on the `dev` branch.** No prompt
  names a plan file to open.
- **Each develop halt text and guide step names the command that sets a block status, on the `dev`
  branch.** The command is `plan-edit.mjs set <planPath> <block id> status=<value>`, which works in both
  modes. The develop guide's new section 11 says what a root in store mode changes.
- **`plan-edit.mjs refine` is the one pre-launch command of refine, on the `dev` branch.** The command is
  `plan-edit.mjs refine <planPath> --reserve <stateDir> --repo <target.repo>`. It checks the plan, reserves
  the launch folder and prints the launch args. A replay runs it without `--reserve`. The verb
  `launch.mjs tools` is removed.
- **The refine editor saves the plan through the new tool `plan-save.mjs`, on the `dev` branch.** The tool
  checks a plan file as `plan-block.mjs --list` does. It stores the edits of a store plan as a revision.
  The plugin ships the fifth launcher `aipg-plan-save`, so a skill asks for access once more after the
  update.
- **The refine critic reads the plan through `plan-block.mjs --all`, on the `dev` branch.** For a store
  plan it reads the revision the launch reserved, then the newest one a save wrote.
- **`store-admin.mjs adopt` switches a state root to store mode, on the `dev` branch.** It backs the store
  up, makes a store plan of each plan file under `<root>/plans/` that the store holds, and writes the
  marker file last. Nothing switches a root back. Run it while no run of the root is in flight. The root
  `CLAUDE.md` has a new section on the two modes of a state root.
- **A develop agent waits for a background gate at the shell tool's maximum timeout, on the `dev` branch.**
  The prompt gave the wait loop 45 checks and no timeout, so the loop outran the timeout an agent picked.

### 2026-12-05

- **A plugin update needs no new allow rule.** The plugin ships a `bin/` folder with one command per agent
  tool: `aipg-plan-block`, `aipg-plan-entry`, `aipg-risk-check` and `aipg-plan-pull`. Claude Code puts that
  folder on the path of an installed plugin, and develop and refine agents then call the bare command. Its
  allow rule, such as `Bash(aipg-plan-block:*)`, names no folder. The access question of the first run adds
  the four command rules beside the Read rule. A user who already holds the Read rule is asked once more.
  Until now each rule named the tool's path in the version folder, so every update needed four new rules.
- **`plan-edit.mjs args` and the new `launch.mjs tools` print `toolForm`.** The value is `command` when the
  plugin's commands are on the path, and `path` otherwise. Develop and refine take it as an arg. A checkout
  that is not loaded as a plugin keeps the `node '<path>'` call. For a refine launch, `launch.mjs tools` also
  prints `blockTool`, so the operator no longer spells that path by hand.
- **The gate wait loop of a develop agent fits the shell limit.** The prompt states the bound as 45 checks
  10 seconds apart. The old bound of 9 minutes ran past the 10-minute limit once the checks themselves took
  time, so the shell tool moved the loop to the background and the agent started a second one.
- **A plan or backlog file that is not UTF-8 text is refused.** `plan-edit.mjs` and the `new` and `closed-by`
  verbs of `plan-entry.mjs` used to write such a file back with each unreadable byte replaced. They now leave
  the file as it was and say to save it as UTF-8.
- **A docs source whose id reads like a round label is renamed.** A source id such as `R1` becomes
  `source-r1`, since `gather:r1` is the label of a follow-up round and both agents wrote one notes file.
- **Small fixes of the store tools, on the `dev` branch.** A path below a file resolves alike on Windows,
  Linux and macOS. A first load names the actor `import` on every event it writes. The schema hash and the
  engine names each have one copy, and a test fails when a halt kind lacks an outcome token.
- **A state root can say that its plans live in the store, on the `dev` branch.** The marker file
  `aipg-store.mode` beside the store sets store mode. No command writes it yet, so every root stays in file
  mode. The schema gained what store mode needs: the source of a plan, the text a plan file was loaded
  from, the launch folder of a launch, and a table of holds. `store-admin.mjs check` gained the part `mode`.
- **New module `tools/store-plan.mjs`, on the `dev` branch.** It loads a plan file into the store as a
  revision, judges each status line against the store status, and writes the statuses back to the file. A
  status line that the owner changed by hand is refused, with the two ways on.
- **New command `store-admin.mjs fold`, on the `dev` branch.** It ingests the run records and applies the
  status edits of each ended run to the plans in the store, in the order the runs ended. A status item it
  cannot read puts a hold on that plan, and `--clear` lifts it. `ingest` now also stores a run whose
  transcript, journal or meta file has a fault, with the fault in the row.

### 2026-12-04

- **`store-admin.mjs import` loads the rest of a state root, on the `dev` branch.** The command now also
  writes each backlog file, hand inventory and audit issue file with its entries. It ties the files of each
  run folder to their run, launch, unit and round. It writes each declined finding, decision, plan amendment
  and question of a run's ledgers as a row, and one status event per state. The report gained three sections.
  They count the rows that break each rule and link that a later schema may enforce. A file that is no UTF-8
  text is left out and listed.
- **The read views of launches, units and rounds hold their state, on the `dev` branch.** `api_v1_launch` gained
  the engine, the kind and the reserve case. `api_v1_unit` gained the kind, the outcome and the halt kind.
  `api_v1_round` gained the closing flag, and `api_v1_workflow_run` the halt kind.
- **Fixes of the state store's commands, on the `dev` branch.** `backup --daily` now also moves an empty backup
  file of any kind older than 24 hours to the trash. `ingest` ties a run record to the state folder that holds
  its launch folder. `import` reads a ledger line written as a list item. It stores the id of a block with no
  title as its title. Its report lists a plan file whose sweep needs a goal the file lacks.
- **The state store's schema refuses four more kinds of row, on the `dev` branch.** A question's answer must
  agree with its state. The scope of an agent call and of a document must name its most specific parent. A
  document body holds a hash unless it is redacted. `store-admin.mjs check` gained two parts. The part `pair`
  reports a row that breaks a pair a trigger keeps. The part `link` reports a row whose link ties two projects
  or two runs. A store that holds an entry moved to another plan now loads.
- **Sixteen more read views, on the `dev` branch.** The store now has one view per plan, plan revision, block
  and plan of a launch. It has one per backlog entry and per note, origin, link and pull of an entry. It has
  one per declined finding, decision, plan amendment, question, document and status event. A view row holds
  the id and the key of each parent up to the project, so a query needs no join for them.
- **Two fixes of `store-admin.mjs import`, on the `dev` branch.** A refine state folder that no run record
  names is stored under its run id without the `-refine` suffix. A retired decision line written as a list
  item is read as retired.
- **Develop and refine return a halt kind and an outcome token, on the `dev` branch.** Each return gained
  `haltKind` and `outcome`, such as `done`, `blocked` or `converged`. Each ledger row of a develop run gained
  both too. `store-admin.mjs ingest` writes them to the run and unit rows. For a record of an older engine
  it derives the token from the status text. The next ingest fills these columns for every stored run.

### 2026-12-03

- **The state store's reader of Workflow run records, on the `dev` branch.** `tools/store-runtime.mjs` lists
  the Workflow runs that Claude Code recorded in a config folder. It reads one run with its agents, and sums
  each agent's token spend from its transcript. It also turns an agent's label into its role, unit and round.
  The schema now holds a resumed run as one row, and an agent's cache writes by lifetime.
- **`store-admin.mjs ingest` loads those runs into the state store, on the `dev` branch.** The command takes
  each Workflow run whose record names the store's state root. It writes the run, its launch, units, rounds
  and agents with their token spend, one transaction per run. A second ingest writes nothing for a run whose
  record is unchanged, and an agent keeps its stored spend after Claude Code removes its transcript. A run's
  project comes from its backlog folder or its repo path. The file `import-map.json` in the state root names
  the project of a run that those two leave open.
- **The first read views of the state store, on the `dev` branch.** Seven views named `api_v1_*` give one row
  per run, launch, Workflow run, unit, round, agent, and unit with member block. Each row holds the keys of
  its parents up to the project, its times as ISO-8601 text, and the token sums of its agents. A dashboard
  reads these views. The table layout may still change before the release.
- **`store-admin.mjs import` loads the authored plans of a state root, on the `dev` branch.** The command
  fills a new store. It writes each plan file under `plans/` as a plan with its blocks. Each plan copy that a
  launch kept is stored as an earlier revision of that plan. It then runs `ingest`, so each develop unit links to
  the blocks it built. A report lists every file the command left out, with the reason. `ingest` now finds a
  plan by its path in any letter case on Windows and macOS. The import of backlog entries, run folders and
  ledgers is not built yet.

### 2026-12-02

- **The design principles are a short list of named principles.** `principles/WORKFLOW-PRINCIPLES.md`
  holds 19 principles that are true for any workflow. Each is one paragraph with its rule, a Why and a
  Test. The file went from 53,072 characters to 15,218. Text about one workflow, the Mechanics section
  and the old review checklist left it, since the guides and the code already hold those facts.
- **Principles are cited by name.** They carry no numbers. Each reference in a guide, a source comment
  or a test names the principle or drops the pointer, and a test fails on a new citation by number.
- **The principles file is locked.** A test pins its content. A gap found in it goes to the backlog, and
  a change to it is the owner's decision.
- **`principles/ENGINE-CHECKLIST.md` holds the checks specific to this repo's engines.** Review an
  engine against the Test of each principle first, then against this file.
- **Read the principles before you change an engine, a prompt or a guide.** The root `CLAUDE.md` names
  the file beside `tests/CLAUDE.md`.
- **The changelog moved to this file.** The README links it.
- **develop: a blind review that holds only nits no longer costs a round.** The block goes on to
  acceptance, which checks that each finding is a nit. A later developer round fixes the nits if one
  runs. For a block that lands with open nits, the run's result names the review file.
- **develop: the blind reviewer's prompt states what it reads.** It no longer names a plan, a spec or an
  issue inventory as things to avoid. Placement keeps those files out of its reach.
- **`risk-check.mjs` prints one ready count line for a file with more than ten left-out hits.** With
  `--base` it also names each untracked file, so a stray file is seen before the round is judged.
- **Fixed: the test suite failed in a checkout that held old run folders.** The scan for citations by
  number read ignored `runs/` folders. It now skips them.
- **develop: a decline that rests on the plan is marked `SKIPPED: LATER:`.** The marker was
  `SKIPPED: SPEC:`. The line now ends at the code line it cites and holds no free text. The blind
  reviewer reads these lines, and the old form told it that a plan exists. On a relaunch, the round-1
  developer rewrites each old line it keeps in the new form.
- **Fixed: the test suite failed on git 2.56.1.** Two assertions pinned git's older message wording.
  They now accept both wordings.
- **`.gitignore` ignores `*.stackdump`.** A Git Bash tool that crashes on Windows leaves that file in
  the folder it ran in.
- **develop: acceptance records the reason behind each `SKIPPED: LATER:` line.** Its review file names
  which case it verified, so the reason stays on record for an audit.
- **The state store module, on the `dev` branch.** `tools/store-db.mjs` creates and opens one SQLite file
  per state root from `tools/store-schema.sql`, and runs every write in one transaction. No engine or tool
  uses the store yet. It needs Node 22.16 or a later Node 22, or Node 24 or later.
- **The state store's admin command, on the `dev` branch.** `tools/store-admin.mjs` creates the store,
  checks it, backs it up, restores a backup, and dumps and loads it as JSON Lines. An operator runs it, and
  its row in `tools/CLAUDE.md` lists the verbs and exit codes.
- **`store-admin migrate`, on the `dev` branch.** It applies numbered migrations, each in one transaction, and
  takes a backup first. Every other verb but `restore` refuses a store whose applied migrations differ from the
  tool's list. The repo holds no migration yet, since the schema is unreleased.

### 2026-12-01

- **Develop: acceptance audits no round that changed no file.** A developer round that only declines
  findings changes no file. Acceptance then got the risk questions and the sweep check for an empty diff.
  The engine now leaves such a round out of the risk audit, and says so when no round is left.
- **Develop: the regression step names how to run the accepted baseline.** Acceptance gets one command
  that exports the accepted tree into a scratch folder, with a note that the export holds tracked files
  only. Before, each acceptance built its own copy.
- **Develop: the owner rule covers every block of the run.** A prompt said "another block of the plan",
  which left out a block of a second plan file in the same run. It now says "of this run", and a run of
  several plan files names the other files.
- **Write each acceptance criterion as something acceptance can observe or run.** The develop guide now
  says so: a command and what it prints, a test by name, or a file and the text it holds. A criterion
  that asks for a report names the file the report goes to.
- **Fixed: `tools/red-run.mjs` reported a mutant as red when the test already failed without it.** The
  tool now runs the tree with no mutant first, once per filter, and reports that filter's mutants as
  `BROKEN` when that run fails.
- **Develop: a later round reads the block's amendments.** A developer of round 2 or later now reads its
  block's amendment file and treats each amendment as the block's text. Before, it could rebuild a defect
  that an earlier round had amended.
- **Develop: a doc regression in excluded code has one route.** A comment that a change made false in code
  the block excludes is now escalated. Before, two rules gave two routes, and acceptance failed one of
  them.
- **Develop: a sibling defect outside the block no longer fails a fix entry.** Fix acceptance records an
  identical defect in code the block excludes as a new backlog entry. It writes nothing when another block
  owns that code.
- **Develop: a block can remove a file it created.** The developer prompt names `git rm -f` and `git mv`
  for such a file. Before, a removed file left an index entry that stopped `wt.mjs close`.
- **Develop: each role has its own scratch file prefix.** The developer and the acceptance verifier of one
  round can no longer pick the same file name.
- **Develop: reviewers read a new file once.** The diff reading order lists untracked files with
  `git ls-files`, so it no longer depends on a status column that some shells drop.
- **Decide: the flip check has two grades and one rule.** The check names the smallest single change, to
  one cell, one weight, or one option's part count or build size, that puts rank 2 above rank 1 under the
  tie rule. It is ROBUST when that change is larger than the uncertainty of the input it moves, or when no
  single change swaps the pair, and FRAGILE otherwise. The grade DOMINANT is retired, and `flip` returns
  `robust` or `fragile`. Before, a ranking that one uncertain cell reversed could be graded DOMINANT, and
  the user saw no flip check for it. A pair that the tie rule cannot order is FRAGILE.
- **Refine: the ledger records a part of a gap the editor left out.** When the editor folds a gap and
  leaves out a part of the suggested change as an addition, it writes one `PART-DROPPED:` line to
  `DISMISSED-PLAN.md`. The approver reads it in the ledger audit and may add the part to the plan.
- **Decide: an option that states a rule is tested on its cases.** The defect test applies the rule to
  each case it covers today and to one case of each kind it would cover later.
- **Decide: the final reviewer redoes the flip check after more kinds of edit.** It now also redoes the
  check when an edit changes the part count or build size of rank 1 or rank 2, or the tie group either one
  lies in. Before, a stale grade could reach the user.
- **Develop: a SKIPPED result for a closed entry is no gap.** Fix acceptance had two rules for an entry
  that an earlier run closed and the developer reported SKIPPED.
- **Docs: an unchecked recapture keeps its Coverage notes entry.** When the source of a recapture cannot
  be reached, the curator keeps the entry and checks it again in a later round or run.
- **Docs: a gap-fill capture may come from a linked page.** When the source a gap names does not hold what
  is missing, the gatherer captures it from a page of the same doc set that the source links to, and names
  that page in the file's source header.
- **Docs: the hand-back says what its gap count leaves out.** The count holds the gaps a new gather could
  fix. Coverage notes may also hold a file whose source could not be reached for its check.
- **`tools/risk-check.mjs` says which `uncovered:` line needs a search.** After its `uncovered:` lines the
  tool prints one `note:` line. A name the round removed or renamed needs a search, and a name the round
  only stopped using needs none. The develop prompts already held this rule, and developers still added
  searches for the second kind.
- **`tools/plan-entry.mjs` lists the backlog entries of a file.** `list --dir <backlog dir> --path <path>`
  prints one line per entry that names the file, with its id, status and title, open entries first. An
  agent reads the titles before it records a new entry, and you can run the same query for every task
  that touches a file. The new verb `closed-by` writes the `**Closed by:**` line into an entry, and the
  new flag `--parked-with` of `new` writes the `**Parked with:**` line. Before, an agent copied both
  lines into the file by hand.
- **Fixed: a backlog entry whose file line ends in a line range was not matched by its file.** A value
  such as `src/a.mjs:234-237` kept its range, so `plan-pull.mjs` never offered the entry to a developer
  that changed the file, and `plan-edit.mjs args --pack` weighed it at the default.
- **Develop: the prompts hand the backlog entry steps to the entry tool.** The developer, the closing
  developer, the fix acceptance and the park agent no longer hold a grep recipe for duplicates or the
  text of the two lines above. Four sentences of the decision matrix that repeated another sentence are
  gone. The developer prompt is 1,506 characters shorter.
- **Develop: a round that changes no file runs no gate.** A developer that declines every finding of a
  review hands on the tree it received. It ran the full gate on that tree, which the round before had
  already proved. The engine now tells the developer of such a round to run no gate, and it carries the
  previous result only when the round returns the same tree id. A round on a changed tree gets another
  round, as before. Acceptance still runs the gate before a block is staged.
- **Develop: the sweep text is shorter and states its goal.** The developer and acceptance now read one
  goal for the sweep, that no line outside the round still says something the round made false. The
  rules that came from a missed stale copy stay. The prompt no longer repeats what `tools/risk-check.mjs`
  prints, such as its search forms and its rule for an `uncovered:` line. A round that adds a member to
  any set that other text lists now searches for an existing member, where the rule named only a return
  schema. A search holds only the part that every copy holds, since copies also differ in where a line
  wraps. The developer prompt is 1,060 characters shorter.
- **Audit: a fix in several files is no longer deferred for its file count.** The defects verifier called
  a fix cross-cutting when it "touches shared contracts / many files", and deferred it. It now asks whether
  the fix changes a contract that another file reads or writes, such as a function signature, a return
  shape or a file format. A fix that repeats one small change in several files stays buildable.
- **Principle 22: state the goal, and leave the case to the agent.** A prompt gives its agent the goal of
  its role, its tools, the reader of its output and the steps that must happen. A gap that a run shows is
  closed first by removing or rewording text, then by a goal sentence that replaces the rules it implies,
  then by a tool check. A rule for one case stays when it states a fact the agent cannot work out, or when
  a run or a review shows that agents miss the case with the goal stated. The aim is shorter prompts with
  no loss of quality.
- **`tools/risk-check.mjs` names an added character that no diff shows.** With `--base` the tool prints
  one `invisible:` line for each file whose added lines hold a control or format character, with the line
  number and the code points, then one `note:` line that says what to do. A typed escape can reach a file
  as the raw character, and a plain `git diff` shows nothing there. A tab, a CRLF line ending and a byte
  order mark at the start of a file print no line.
- **Develop guide: `conventions` also names facts the blind reviewer cannot see.** The blind reviewer
  reads the diff and the conventions, and no plan. The guide now says to name in `conventions` each fact
  about the project that the code does not show, such as a fixture file of measured results or the
  platforms the project targets.
- **A risk file takes one count line for a file whose hits share one reason.** The format that
  `tools/risk-check.mjs` prints allowed `- <path> (<n> hits) unaffected: <reason>` only for a generated
  file. It now also allows it for a file whose every hit is unaffected for one reason, such as its own
  constant of the same name. The tool checks the count as before. One risk file held 831 such lines where
  63 would do.
- **`tools/gen-prompts.mjs` reports the prompt lines a snapshot lost.** A write run and a `--check` run
  print how many prompt lines the snapshot of the last commit holds and the current one lacks.
  `--removed-since <rev>` lists them against any commit. An edit of a scenario table can remove a prompt
  from its snapshot while every test passes, and this report shows it.
- **`tools/red-run.mjs` runs a red run.** A red run proves that a test fails on the code it guards. The
  tool exports a tree, applies a mutant, builds the engines, runs the suite and prints one of four
  verdicts. `tests/CLAUDE.md` section 6 says how to use it.
- **The trash tool names a reserved name.** On Windows, a folder that holds an entry named `nul` cannot go
  to the Recycle Bin. `trash.mjs` now names that cause and how to clear it.
- **The risk tool states that it trims a search text.** A sweep search never holds a leading or trailing
  space.
- **Twelve prompt and guide texts lost an ambiguity.** No rule changed.
- **Scenario tables script only returns the runtime can deliver.** Every agent return in `tools/flows/` now
  passes the schema of its call. `tests/scenario-returns.test.mjs` runs each scenario through `simulate` of
  the bundler and fails when a table breaks that. Three acceptance prompts of the develop snapshot changed,
  and no flow map did.

### 2026-11-30

- **Every engine is built from source files.** `refine-cycle.mjs`, `decide-cycle.mjs`,
  `investigate-cycle.mjs`, `brainstorm-cycle.mjs`, `docs-cycle.mjs`, `audit.mjs` and `develop-cycle.mjs`
  are now built scripts.
  [dynamic-workflow-bundler](https://www.npmjs.com/package/dynamic-workflow-bundler) builds each from
  `workflows/<workflow>/src/` and the shared modules in `workflows/shared/`. The built scripts are
  committed, so a run needs no install, and every prompt keeps its text.
- **A change to an engine goes in the source.** Edit a file under `src/` or `workflows/shared/`, then run
  `npx --no dwfb build` in the repo root.
- **The engines share more modules.** The slug rules, the change policy check, the severity grades, the
  role settings and the launch text are now modules in `workflows/shared/`. No prompt or message changed.
- **The test suite needs one install.** Run `npm ci` in the repo root before `node tests/run.mjs`. It
  installs the pinned bundler, and the suite fails without it, since a test checks that each built script
  matches its source. `DWFB=none` skips that test.
- **A run worktree of this repo needs `npm ci` too.** Pass `--provision "npm ci"` to `wt.mjs open`, or save
  it once with `project-settings.mjs set --provision "npm ci"`.

### 2026-11-23

- **Run worktrees sit in one folder outside your checkout.** With no `--dir`, `wt.mjs open` and `init` make
  each worktree in `<root>/<project>/`. On Windows, `<root>` is `aipg-wt` at the drive or share root of your
  main checkout. On other platforms it is `aipg-wt` in your home folder. `<project>` is the name of the
  project's backlog folder. Set `AIPG_WT_ROOT` to an absolute path to use another root for every project.
  The tools no longer write the repo's `info/exclude`.
- **`close` and `clean` remove the folders they empty.** Once the last worktree of a project is gone, they
  remove the project folder, and then an empty `aipg-wt` folder. They keep a folder that `AIPG_WT_ROOT` or
  `--dir` names.
- **The `worktreeDir` setting is retired.** `project-settings.mjs set --worktree-dir` exits 1, and a saved
  value is ignored. `--dir` still names the parent folder of one worktree. `open` and `init` refuse a
  `--dir` that ends in the worktree folder's own name, since the worktree would nest one level deeper.
- **`open` and `init` refuse a root inside your checkout.** A checkout at a drive root or at your home
  folder would hold its own `aipg-wt` folder. They exit 40 and name `AIPG_WT_ROOT`.
- **`risk-check.mjs` accepts a sweep with no search.** With `--base`, a `## Sweep` heading with no search
  passes when no name the round changed is used outside the round's changes.
- **Develop's agents name their scratch files by block and round.** Every block of a run writes into one
  scratch folder, so two blocks could write the same file name.
- **investigate's `NEEDS-USER.md` headings carry the launch number.** A heading is `## launch <n> r<round>
  <role>`, as in refine, so a relaunch that reruns a round adds a new heading.
- **`close` and `clean` trash a worktree whose paths are too long for the Recycle Bin.** When the trash
  refuses a worktree for a path of 260 or more characters, they move it once with `git worktree move` to a
  short folder such as `aipg-_000000` in the worktree root folder, and trash it there. A second refusal
  exits 40 with the worktree at the short path. The same command run again makes no second move.
- **A risk file search can match a name alone.** A `word: <name>` line takes the place of a `search:` line.
  It leaves out each longer name that holds the name.
- **A risk file search can leave out a generated file.** A `scope:` line takes an exclude pathspec such as
  `:!<path>` for a file that a gate command proves matches its source. The risk file names that command on
  a `(0 hits)` line for the file.
- **Develop's REACH step covers file and folder names.** A review also greps the readers of each file name,
  folder name or path that the changed code writes, renames or moves.
- **Develop's copy limit leaves out a tool's own texts.** A tool's usage text, header comment, messages and
  the text that documents the tool do not count as copies of a fact. A review reports two copies that
  disagree.
- **A review's suggested fix cannot change the plan without an amendment.** A developer applies a suggested
  fix that changes what the plan block states only as a plan amendment.
- **Acceptance has a default verification method.** For a feature block that names none, the method is the
  gate and the tests the block adds or changes.
- **The refine critic tests each requirement stated without exception.** It tries each value that the
  named flag, setting or location accepts, and reports a contradiction only with the value that breaks the
  requirement. It does the same for a check that the plan removes.
- **Agents read a file before the first edit.** The prompts of develop, refine, decide, docs and
  investigate say so, since the Edit tool refuses a file its agent has not read.
- **The exit survey has a seventh question.** A develop developer lists each finding that its SELF-REVIEW
  step fixed or declined. The survey still runs only when a launch sets `notes`.
- **Each role's largest prompt has a size budget.** `tests/prompt-budgets.json` holds the budgets.
  `gen-prompts.mjs` prints each size beside its budget, and the suite fails on a size over its budget.

### 2026-11-11

- **Each launch writes its records in its own launch folder.** Refine, investigate's run phase, develop,
  audit, decide and brainstorm take a required `launchDir`. `tools/launch.mjs reserve <stateDir>` creates
  `<stateDir>/launch-<n>/` and prints its path, and each of those guides runs it as the pre-launch
  command. Develop reserves through `plan-edit.mjs args --reserve <stateDir>`. A relaunch reserves a new
  folder, so it replaces no record of an earlier launch. A replay passes the same `launchDir`. Docs takes
  no launch folder.
- **`reserve --keep` copies a working document before a launch rewrites it.** The copy goes to
  `<launchDir>/kept/`. Refine keeps the plan file, investigate keeps `options`, and audit keeps `issues`
  or `proposals`.
- **Refine no longer takes `priorRounds`.** Each launch counts its rounds from 1 in its own launch folder.
  A launch that passes the arg throws.
- **Develop retires a ledger line and never removes it.** A line of `DISMISSED-<id>.md` or `DECISIONS.md`
  that no longer holds takes the mark `RETIRED launch <n>: ` at its start. An amendment in
  `AMENDED-<id>.md` takes the mark in its heading. Every reader skips a retired line.
- **A stalled investigate launch names the determination an earlier round wrote.** Its `nextStep` said
  that no determination was written. It now names that file as unaccepted and not to be relayed.
- **Landing or dropping a develop run trashes its `scratch/` folder.** `tools/wt.mjs close` and `clean`
  take `--state-dir <abs>`, and move that run's `scratch/` folder to the trash after the worktree. The
  folder holds gate logs and repo exports, and no command removed it before.
- **A `close --stage` run again skips a gate that already passed.** A close can stop after it staged the
  work, such as on a refused trash. The next run finds the work staged and runs no gate. A run whose
  `--into` branch moved still rebases and gates.
- **The risk tool prints a missing file's skeleton.** `tools/risk-check.mjs` used to write the skeleton
  file, and the developer's first write to it then failed. The developer now writes the risk file once.
- **A `**Triage:**` line decides what its entry's `**Fix:**` line leaves open.** The develop prompts now
  say that the Triage line holds the user's decision and wins where the two differ.

### 2026-11-10

- **A refused trash names its cause.** On Windows, `tools/trash.mjs` names three measured causes beside the
  shell's report. A tree holds a path of 260 or more characters, a process holds the folder, or the delete
  is denied. The item stays in place.
- **A refused worktree trash names the action that clears it.** `wt.mjs close` and `clean` name the action
  for each cause, such as `git worktree move` to a shorter path. The operator clears the cause and runs the
  same command again. No refusal suggests moving the folder by hand.
- **The Windows trash helper reports a long target path correctly.** On a volume with no 8.3 short names, a
  target path of 260 or more characters was refused as a path that names another item. The refusal now
  names the long path.
- **One gate run covers both develop gates.** When `gates.build` and `gates.test` are the same command, an
  agent runs it once.
- **A develop sweep search holds the changed name or phrase alone.** A search that kept a citation or
  punctuation beside the phrase missed the copies whose neighbouring text differed.
- **A develop agent ignores every round file its prompt does not name.** The rule used to name only the
  files of an earlier launch.
- **Principle #21 says what a plan block holds.** A block states the end goal, the requirements and the
  user's decisions. The developer chooses the method. A requirement may name a tool.
- **Refine removes wrong method text.** The critic marks each gap as requirement text or method text. The
  editor closes a method gap by removing the text and never writes a corrected method. A requirement gap
  that the repo does not settle can go to the user as a question.
- **A refine launch ends on a critic round.** `maxRounds` counts the critic rounds of a launch, and no
  editor follows the last one. `rounds-exhausted` now means that round found gaps that are still open in
  the plan. The operator shows them to the user before a relaunch.
- **Refine keeps every critique file.** `priorRounds` is a new required arg, and a launch without it
  throws. It is 0 on a plan's first launch and the value the last launch's `nextStep` names on a relaunch.
  Round numbers continue across the launches of a plan, so a relaunch no longer replaces
  `plan-critique-<round>.md`.
- **A kept answer stops a repeated refine question.** When the user keeps the plan text, the operator
  records the answer as a `USER-RULED:` line. The next critic then leaves that text alone.
- **The investigate guide names `priorRounds` for a new session.** With no earlier return at hand, the
  value is the highest round number among the review files in the state folder.

### 2026-11-04

- **Principle #20 sorts what an agent reads into three kinds.** Every required action is a numbered step
  that names the output showing it was done. Every choice names the questions to judge by, the evidence to
  cite and the safer default. Background text holds no required action.
- **Every workflow guide opens with a checklist.** `## 0. Checklist` lists the steps before and after a run
  in order, and each step cites the section that holds its rule. Audit has one pair of lists per kind.
  Develop names the steps for a session that only works the backlog.
- **A static test checks every checklist.** It fails when a guide's first section is not the checklist,
  when the numbering skips or repeats, or when a cited section is missing.
- **Each skill points to its checklist.** The develop skill sends a backlog session to the checklist's
  backlog steps.
- **The guides say a relayed user request throws.** The audit, brainstorm, docs and investigate guides said
  the run halts. The engines throw, so no halted return arrives.
- **Agent prompts list their required actions as numbered steps.** The audit reviewers, verifiers and
  finders, the refine critic, the docs curator and the investigate investigator each work a numbered
  procedure. Each step names the output that shows it was done.
- **Develop's engine moves three rules into steps.** The closing acceptance's revert of a pulled entry, the
  status flips of a parked block and the re-check of earlier ledger lines are now numbered steps.
- **Every relaunch line names the launch path.** Each engine's relaunch, resume and replay instructions say
  to start the pre-launch command in the background, end the turn and launch from the notification turn.
- **The audit hand-back is a list of ordered steps.** Its commands name `plan-edit.mjs` in the aipg checkout
  or the installed plugin, so they also work from a user's project.
- **The test guide's change checklist is one numbered list.** A develop run's agent skips the steps that
  open a worktree, write the changelog and commit.
- **Each pre-launch step checks the memory index.** The step says to remove any line on the run's plan or
  goal before the launch.
- **The guides name each agent that reports a relayed user request.** They said only the first agent of a
  run reports one.
- **A rebuilt backlog block keeps its name.** A block built from a backlog file used to repeat the run
  name and add a hash at each park, until the block's name dropped out of the file, branch and entry ids.
  Develop now strips what each earlier park added, in this run or in the earlier run that the file's header
  names. So every park keeps one run name, the block name and one hash.

### 2026-11-03

- **Decide runs a chain of investigators.** The investigators run one at a time, up to `maxInvestigators`
  (default 4). The first one searches for every option worth weighing. Each later one reads every earlier
  file, tries to replace the leading option, and adds, removes or corrects features of the top three
  options. The chain stops early when an investigator shows it can add nothing.
- **Decide starts a known number of agents.** One decider ranks every option, and one final reviewer
  checks the ranking against its sources. No stage loops back, so a run starts at most `maxInvestigators`
  + 2 agents.
- **Decide's final reviewer corrects the decision file.** It fixes each error a source, a rerun or the
  arithmetic proves, and logs each edit in `review.md`. A score it would judge differently with no proven
  error comes to you as a flag. The run ends `decided`, `decided with corrections` or `decided with flags`.
- **Decide returns a ranked list.** Each entry names the entries it combines with and the ones it excludes.
  Options whose totals lie within 5% of the sum of the weights below the top total rank simplest first.
- **Decide drops lenses, research rounds and the blind review.** `tools/review-check.mjs` is removed. The
  args `lenses`, `checkTool`, `selection`, `shortlist`, `maxRounds`, `maxResearchRounds` and
  `maxResearchers` now throw with the reason. The role keys are `investigate`, `decide` and `review`.
- **Decide's investigators record each defect they find.** An investigator records a defect in any option
  it reads or verifies, and fixes it when it can. A defect counts as progress with or without a fix, so
  expect most runs to use every investigator.
- **The investigator chain builds every combination.** The decider ranks the options the chain built and
  builds none of its own. A combination the chain did not build comes to you as an untested check.
- **Decide's final reviewer hunts defects in the top three options.** It also checks the last
  investigator's contributions, since no later investigator read them. A defect it can show lowers that
  option's score, or rules the option out when it breaks a non-negotiable. Each defect goes under
  `## Defects` in `review.md`, with the fix it would take when it has one. The run returns a `defects` count.
- **A decide rubric can name options you already have.** The run weighs each entry under `## Given options`
  as its own option, such as a variation a brainstorm run wrote.
- **A decide contribution can fit several options.** An investigator names each other option it fits under
  `also fits`, and the contribution counts in each. A defect in a contribution holds against every option
  that carries it. When the defect breaks a non-negotiable, that option is ruled out as stated, and the
  final reviewer flags the option without the contribution.
- **Decide defines the simplest option.** In a tie group, the option with the fewest parts to run and
  maintain ranks first. Parts are components, steps and rules. The smaller build breaks a tie that remains.
- **Decide's investigators skip the hostile inputs on the do-nothing option.** Each defect they come across
  in today's design is still recorded.
- **Enhance reads the project's instruction files.** The `conventionFiles` arg lists them, and each finder
  and verifier reads every listed file in full. A relative path needs `target.repo`.
- **Enhance counts split defects.** A kept proposal whose defect half went under `## Defects to route`
  counts in `summary.defects`.
- **Debug and enhance are one audit workflow.** The engine `workflows/audit/audit.mjs` takes a `kind`
  arg. The `defects` kind is the default and runs what debug ran. The `enhancements` kind runs what
  enhance ran. Each kind keeps its prompts, its files and its return value.
- **`/aipg:debug` and `/aipg:enhance` still work.** Each skill launches audit with its own kind.
- **An arg of the other kind throws.** A launch with no `kind` that passes `scope`, `lenses`,
  `minImpact` or `goals` throws "pass kind: enhancements". An enhancements launch that passes a defects
  arg such as `units` names `kind: defects`.
- **Audit's files moved.** The unit slicer is `workflows/audit/gen-units.mjs`, and the flow maps are
  `FLOW-defects.md` and `FLOW-enhancements.md`. A launch by path names `audit.mjs`.

### 2026-11-02

- **The risk check lists removed names that other code still uses.** With the round's base tree,
  `risk-check.mjs` prints each code name that the round's removed lines hold and its added lines do not,
  when a line outside the round's hunks still holds it. The developer adds a sweep search for each one the
  round removed or renamed. A name the round adds no longer needs a sweep line.
- **The file-write note covers scripts.** Every engine tells agents to write file content, and any script
  that edits a file, with the Write or Edit tool. Text sent through a Bash command can lose backslashes.

### 2026-11-01

- **The aipg tools refuse to run from a replaced plugin copy.** Claude Code keeps a replaced plugin
  version on disk for 14 days, and a session that finds aipg with a Bash search can run that copy.
  `plugin-access.mjs`, `onboard.mjs` and `plan-edit.mjs` now exit 1 from it. The message says to restart
  Claude Code and names the installed copy when only one exists.
- **One unreadable run record no longer stops `plan-edit.mjs args` for every plan.** A develop run from
  another aipg version can log a status edit this version cannot read. That edit now fails only the
  plans it names, and a note lists each one it skipped. A record whose format Claude Code changed still
  fails every plan.

### 2026-10-31

- **Decide scores a do-nothing option.** When not acting is possible, the decider scores doing nothing
  on the same rubric as every other option, so it can conclude that no option is worth taking. A
  devil's advocate check then argues against the winner or against acting at all. A case that rests on
  the requirements rescores the matrix, and a case that needs a criterion the requirements lack goes
  to the checks for the user.
- **The backlog research step scores a skip the same way.** The develop guide's research step lists a
  skip among the scored options and runs the same devil's advocate check.
- **A fix developer gets the park restore steps only when an entry continues a parked block.**
  `plan-edit.mjs args` marks each such block with `continues`, and a block without the mark still gets
  the steps. For every other fix block, the round 1 prompt is about 9 percent shorter.
- **Reviewers read an earlier launch's round file at the write step.** A reviewer reads that file once
  its findings are final, since the Write tool overwrites only a file the agent has read. A developer
  reads its risk file after `risk-check.mjs` writes the skeleton.
- **Acceptance leaves out the ledger rules when a block has no dismissal ledger.** The rules judge
  lines of a file the same prompt says does not exist, and they cost about 1,600 characters, or 7
  percent of the average acceptance prompt.
- **A developer after round 1 no longer reports the round 1 fields.** Seven fields leave the schema of
  every later round and of the closing pass.
- **Under proactive, a fix block gets the park branch text only when its own entries continue a parked
  block.** The text for a parked block's origin also drops once round 1 pulled no entry.
- **`risk-check.mjs` prints a sweep line ready to fill in under each hit it finds left out.** A line
  left as printed fails the check.

### 2026-10-30

- **Develop's prompts, its guide, the principles and the repo guides are shorter.** A wording review
  cut repeated rules, history and filler, and kept every condition. The blind reviewer no longer reads
  a rule against prior review files, since placement already hides them.
- **Develop closes fewer entries by mistake and parks on more gaps.** A fix developer reports STALE
  only for an ACTIONABLE entry. A closing acceptance counts a missing risk file and a change no FIXED
  claim covers as blocking. A park returns `cleared` true over leftover build output and caches.
- **`plan-pull.mjs` marks its fold notes as operator notes**, so a developer does not act on them. The
  dirty-baseline halt sends you to develop guide §7 "Run killed mid-block" before a relaunch.
- **Principle #10 agrees with #12**, and #6 points to develop guide §10 for what the backlog records.
- **Develop's prompts state what an agent does, in place of 24 prohibitions.** A prohibition that
  repeated an instruction in the same prompt is cut, and the rest are rewritten as the action.
  Prohibitions that earlier fixes added after an agent failure stay.
- **Principle #3 covers every prohibition in a prompt.** A prohibition stays only where no placement,
  tool, schema field or engine check enforces the rule and no step the agent takes prevents the act.
- **The developer's baseline count agrees with its step 0.** A file that is staged and then edited
  again counts as dirty.

### 2026-10-28

- **A lone fix block leaves its closed entries alone, and `--pack` builds a large entry alone.** The
  developer and acceptance of a fix block work no entry whose `- status:` is `fixed` or `stale`, so a
  status sync no longer rewrites `fixed` to `stale`. `plan-edit.mjs args --pack` builds alone a block
  with an open `- size: large` entry, since a pass parks as one block.
- **`tools/risk-check.mjs` owns develop's risk file format.** The developer runs it on its risk file
  until it prints `ok`. It writes a missing file's skeleton, names each format error, reruns each sweep
  search as written and as a source string escapes it, once trimmed of spaces and tabs at both ends, and
  lists each hit the sweep leaves out. Its last line says whether every answer is low risk, and the
  developer returns `review_needed` from it.
  Acceptance runs it on the latest audited risk file in place of rerunning each search by hand.
  Allowlist `risk-check.mjs` beside `plan-block.mjs` for every develop run.
- **`tools/review-check.mjs` owns decide's review file format.** The reviewer runs the check first, and
  the check writes the blind review's skeleton and prints the format of each section. When it locks
  the blind review, it writes the final review's skeleton with one line per objection. The reviewer
  prompt and the reveal text now hold only the judgment rules. The check reports a missing or
  out-of-order section, an empty section, a placeholder left in place, a line in the wrong section and
  a verdict that is not the last line. The check spec no longer holds `headings`.
- **A downgraded objection always reaches the caveats.** A final review whose caveats section lists
  fewer caveats than its downgraded objections now fails the check, and the caveat count never drops
  below the downgraded count.
- **Working the backlog researches each entry that waits on you.** The develop guide's "Working the
  backlog" now has the operator confirm each entry against the current code, compare its fixes in a
  weighted matrix with a flip check, and recommend one. You can answer for every entry at once. After
  each run lands, the operator repeats the steps until `args --backlog` finds nothing to build. An
  entry marked `fixed` or `stale` no longer waits on you.
- **develop's acceptance fails fewer rounds over a sweep line.** A hit that a sweep line leaves out is
  a gap only when it needs a change the diff did not make or disagrees with the change. Acceptance
  names each other left-out hit in its risk-audit result. The closing pass judges a fix's risk before
  it writes the fix. Acceptance checks a hunk that changes only prose with a word diff, so a rewrap
  needs no further read. A park entry lists its ledger and amended lines only for a file that may
  exist. A gate that may outlast one tool call runs through the shell tool's background option.
- **develop's sweep searches the old wording of a changed rule.** A copy that still holds the old
  wording matches no search of the new wording. Both the developer and acceptance now search a changed
  or removed rule phrase, message or name by its old wording, and by its new wording too when other
  text must repeat it.
- **develop's restore regenerates generated files.** A clean 3-way apply no longer ends the restore.
  Once every branch has applied, the developer regenerates a file the project generates from the
  restored files, before the gate run.
- **`tools/plan-entry.mjs` writes develop's backlog entries.** Each backlog writer runs its `new` verb,
  which numbers the entry, writes a missing file's header, sets a `skip` file to `todo` and leaves the
  title, `**What:**` and `**Fix:**` for the agent to fill. Its `check` verb reports a grammar error and
  each placeholder left in place. `plan-edit.mjs args --backlog` leaves out a file with an open
  ACTIONABLE entry its writer left unfilled, and names that entry. The prompts no longer hold the entry
  shape or the id rule. Allowlist `plan-entry.mjs` beside `plan-block.mjs` for every develop run.

### 2026-10-27

- **Every engine halts on a run launched inside a user turn.** The Workflow runtime copies the user
  message of the launching turn into every agent. The first agent of each engine now says whether its
  context holds such a message, and the engine halts before any later agent when it does. The halt
  message names the root `CLAUDE.md` rule "Launch from a notification turn". A notification that arrives
  inside a tool result does not start a new turn, so end the turn after starting the pre-launch command.
  develop and refine report the halt as `relayed-request`, and the other engines throw.
- **decide's final reviewer judges blind first.** One final reviewer per round replaces the three
  focused reviewers and the verifier. It scores every candidate from an evidence ledger, which holds the
  sourced facts and no score or reasoning. Then `tools/review-check.mjs` locks that review and shows
  the reviewer the decision. The reviewer withdraws an objection only by quoting a sourced fact. A
  reject keeps a broken non-negotiable or a challenger that scores higher, and the decider keeps the
  higher of the two. decide needs the new `checkTool` arg and has a new `check` role key. The
  `gapRounds` and `caveatFiles` fields are gone, and `reviewRounds` holds each round's counts.
- **decide counts caveats again.** An accepted run whose review names caveats ends `decided with
  caveats` with their count, and the `caveats` return field holds it. `tools/review-check.mjs` reads an
  objection only under `## Objections` and a caveat only under `## Caveats`. Each caveat is one
  `- C<n>:` line, and any other line under `## Caveats` is a format error.
- **decide caps the researchers of a research round.** The new `maxResearchers` arg (default 10)
  bounds the open issues one round researches. The decider merges the issues one researcher could
  answer and lists them by how far each could move the winner. Issues past the cap wait for a later
  round, and the hand-back names them when the run ends with more open issues than the cap.
- **Every engine checks its `agentTypes` keys.** A key outside the engine's role keys, a value that is
  not an object, or a blank name throws at launch, as `models` and `efforts` do. In develop,
  `agentTypes.park` throws, since the park agent takes `agentTypes.develop`.
- **decide researches inside the decision.** The decider lists each open issue, a question whose answer
  could change the winner, and one researcher per issue searches for the answer before the review. Research
  stops when no issue is open, after two rounds in a row find no new evidence, or at the new
  `maxResearchRounds` arg (default 3). A question no agent can settle becomes a check for you, so a gap
  no longer repeats to the round budget. Each weighted criterion scores met, partly met or missed, and
  met needs a cited source. The `analyst` role key is now `research` in `models`, `efforts` and
  `agentTypes`, and `analyst` throws.
- **develop's developer records a sweep of each change.** For each name or phrase a round changes, the
  developer lists its search and each hit in a `## Sweep` section of its risk file. Acceptance checks
  each sweep line, and a missing line or a hit that disagrees with the change is a risk-audit gap.
- **An [exit survey](../README.md#exit-survey) replaces `tools/freeze-notes.mjs`.** A live test of a workflow no
  longer needs a copied engine.
- **develop restores a parked branch with a 3-way apply.** A park whose parent is older than a block
  that landed later now restores, and only a conflict the developer cannot confirm blocks the fix
  block. The apply runs on a copy of the index, so the restored work stays unstaged.
- **develop takes `conventionFiles`, and its acceptance checks each closing edit.** Every develop agent
  reads each convention file in full. Acceptance counts an earlier finding as closed only when the edit
  that closed it breaks nothing.

### 2026-10-26

- **debug's verifier checks the fix it writes, and each finding travels as a file.** Each reviewer
  writes its findings and their evidence to a review file that the verifier reads. The verifier checks
  each fix it writes against the code that calls it, and each issue records the evidence that confirmed
  it. A rejected finding keeps its id, location and title. Debug and refine take `conventionFiles`, the
  paths of the target's CLAUDE.md files, and their agents read each one. gen-units merges a unit under a
  third of `--unit-loc` into a neighbor. With a lens array, each lens numbers its findings under its
  own letter, such as `u1-a1` and `u1-b1`.
- **develop hands each later agent what an earlier agent settled.** A park entry names its block's
  declined findings and plan amendments, and the fix block built from it reads both. A later round of a
  fix block starts from the statuses the developer last reported. A gate that runs in the background is
  awaited through an exit code file. The run's summary names each `DISMISSED-<id>.md` file. A backlog
  file is set `done` once a pulled fix closes its last open entry. A halt for a block that acceptance
  flagged but still staged names a diff of that block's staging alone.
- **develop's agents check what they are handed.** Acceptance reproduces a plan amendment's defect
  before the amendment excuses a requirement, and a relaunch re-checks each amendment an earlier launch
  wrote. A fix run checks each problem a park entry lists against the code. In a fix block, an entry the
  developer did not report counts as open. Acceptance confirms that the staged changes hold only
  accepted work before it stages, and that the tree it stages is the one the developer judged for risk.
  A decline whose reason is the plan takes the form `SKIPPED: SPEC: <file:line>`, which the blind
  reviewer skips and acceptance checks.
- **A run edits only the backlog entries its blocks marked.** `plan-edit.mjs args` applies a pulled entry's
  status edit only when the entry's `- pulled:` line names the block that made the edit. A proactive run's
  `nextStep` also names the `- pulled:` line of each block whose park agent did not return, a block that did
  not park included, with the entries its status edits close. Remove that line from every other entry, so that
  a later run can take the entry.
- **`plan-edit.mjs args --fold-only` writes the run statuses without printing launch args.** It writes every
  fold and cut that `args` writes, sets no `done` backlog file to `todo`, and prints nothing. The develop
  guide's "Working the backlog" step 1 runs it before it reads or edits the backlog files, so a fix a finished
  launch made shows as `fixed` there.
- **develop and refine need the `blockTool` arg.** Each throws without it. `plan-edit.mjs args` prints it
  for develop. For refine it is the `plan-block.mjs` that the pre-launch command
  `node <plan-block.mjs> <planPath> --list` runs. A launch you build by hand must add it.
- **`plan-edit.mjs args --pack` packs blocks of different models and efforts.** A pass runs on its strongest
  member's model and highest effort, and the `packed` note names each member it raises. Each block joins the
  first pass it fits, so blocks that can share a pass no longer end in separate passes.
- **debug's review units are larger.** The default of `gen-units.mjs --unit-loc` is 3500 lines, up from 2000.
- **A develop block holds more work.** The develop guide's §1 joins behaviors that edit the same files and
  can be accepted together into one block, up to about 350k tokens of round-1 developer context.
- **A closing pass's backlog entries build without triage once their block lands.** An entry with a
  `**Parked with:**` line now takes its decision by the same rule as any other entry. `plan-edit.mjs
  args --backlog` holds it while the block that line names is not `done` or `skip`. Then it cuts the
  line, so a ready entry builds like any other. A fix-mode developer leaves a held entry untouched.
- **A `proactive` developer fixes ready backlog entries beside its block.** In round 1, each develop
  block runs the new read-only `tools/plan-pull.mjs pullable`, which lists the ready entries in the files
  the block changes by the rules `plan-edit.mjs args --backlog` builds by. The developer takes the ones
  that fit, marks each with a `- pulled:` line and fixes it beside its block. Acceptance checks each one
  like a fix entry. A taken entry whose fix does not hold is undone and synced `needs-attention`. It
  parks its block only when the block's own work depends on that fix. `args --backlog` skips an entry
  with a `- pulled:` line, and a status edit whose value is null removes a line, which closes that mark.
  Allowlist `plan-pull.mjs` beside `plan-block.mjs` for a `proactive` run.
- **Run worktrees live in the project's `.claude/worktrees` folder.** With no `--dir`, `wt.mjs open` and
  `init` make each worktree there. Before the first one, they add `/.claude/worktrees/` to the repo's
  `info/exclude`, so `git status` in your checkout lists no worktree. They never edit a `.gitignore`.
  `project-settings.mjs set --worktree-dir <absolute dir>|default` saves another parent folder for a project
  whose files reference a path outside the checkout by a relative path, and the `provision` verb prints it.
  The develop guide's default provision command copies every ignored file into the worktree except the
  run-worktree folder and what the project's setup command rebuilds, then runs that command.
- **develop's closing steps are short.** The result's `nextStep` tells Claude to land the run with
  `wt.mjs close` and to report the run's summary. It no longer re-runs the gates, views the accepted diff,
  reads the review files or audits the DISMISSED files, since acceptance and the gate of `close` cover them.
- **A `proactive` develop run builds the backlog's ready entries.** Before a run whose plan has no todo block
  left lands, Claude builds every `todo` or `done` backlog file that holds an `ACTIONABLE` entry with
  `status: open` in one more launch in the same run worktree. `plan-edit.mjs args --backlog <dir>` selects
  those files, sets a `done` one back to `todo`, and works with `--pack`. It needs an unordered plan set, and
  it works with no plan file. It skips a file that holds an `ACTIONABLE` entry whose fix failed, until you
  skip that entry. It also skips a file while the block that wrote it, in any plan, is not done, skipped or
  backlogged, and a file with a ready entry whose `- file:` path the text of a `blocked` block, or of an older
  engine's `parked` one, names, since a relaunch of that block may change that file. A note names each held
  entry with that block. Every other file builds. Claude skips the build while a `blocked` block's work is
  left unsettled in the run worktree. A file whose entry you approve again is built by naming it. A `focused`
  run builds the backlog only when you ask. The setup question for the change policy says so.
- **Each change policy states how develop treats the code.** A `proactive` run owns the code it touches.
  It fixes defects in and around its task as far as the zone rules allow, and it puts features and
  refactors outside its task in the backlog. A `focused` run makes the smallest change that does the
  task. Its feature and section blocks also fix a low risk defect they did not cause when it sits in a
  function the task changes. The developer and both reviewers are told to use their tools, such as web
  search or a browser, to check how something behaves and to see a change working.

### 2026-10-25

- **A develop block lands when its closing acceptance finds no blocking problem.** After the last
  round fails, the closing pass gets a blind review when its changes need one. Then acceptance sorts
  each problem as blocking or not blocking. A block with no blocking problem lands, and each other
  problem goes to the backlog. A block with a blocking problem parks, and its backlog entry lists the
  blocking problems first.
- **A parked develop block keeps its work on a branch.** A park saves the block's work as a commit on
  the branch `aipg-unfinished/<id>` and appends one backlog entry that links the branch and says why
  the block parked. The block's status is set to `backlogged` when a fix run can build its entry. Once
  that entry is ready to build, a fix run restores the branch's work in its first round, and the branch
  is deleted once that work is committed. The park patch, the copied review files and the `continueParked` arg
  are gone. A launch that passes `continueParked` fails with a message that names the backlog route.
- **Each develop backlog entry says whether it is ready to build.** The developer marks an entry
  `ACTIONABLE` when it is a defect or a cleanup with one clear, small fix that changes no user-visible
  behavior, stored data or public contract. Develop builds it without triage. Every other entry is
  `NEEDS_USER` and waits for you. The developer also records a feature or refactor outside its block's
  scope, and a choice it escalated and proceeded past by a default, as `NEEDS_USER` entries.
- **develop builds in a worktree and lands the result on your branch.** Each run builds in a worktree
  of its own, so you can keep working in your checkout while it runs. Once the plan is done, the
  accepted work lands on the branch you have checked out, committed or staged as you chose at setup.
  When your branch gained commits during the run, the run is rebased onto them and its gate runs again
  first. Claude resolves a conflict itself and names each file it resolved. debug's fix phase lands the
  same way.
- **Setup asks every question at once.** The develop and debug skills run `tools/onboard.mjs` first. It
  asks the questions your repo has no saved answer for in one prompt, and once every answer is saved it
  prints one line and asks nothing.
- **wt.mjs close lands beside your own work.** `close` lands on the branch `open` cut from when
  `--into` is left out. `--stage` stages the change in that branch's checkout and leaves the branch
  where it is. A checkout with uncommitted changes takes the landing, unless a change sits at a path the
  landing writes.
- **project-settings saves a provision command.** `set --provision "<cmd>"` saves the command that
  readies a fresh worktree for the gates, such as an install, and the `provision` verb reads it back.
- **A relaunch keeps its review files.** A relaunch with the same `runId` writes its round files to the
  paths the earlier launch used. Claude Code refuses to overwrite a file the agent has not read, so a
  reviewer could leave the earlier launch's file in place and still report it written. Every workflow now
  tells its agents to read such a file before they replace it, and to report a write only after the tool
  accepts it.
- **develop can commit each accepted block.** With `commit: true`, acceptance commits each block it passes,
  and the commit message is the block's title. The repo's commit hooks run. A refused commit, a rewritten
  subject or a tree a hook changed halts the run with one `commit-unverified` reason that lists every
  failed check. A run that starts with files already staged halts before any review. Stage mode stays the
  default.
- **A repo saves its commit choice.** Setup asks once whether develop should commit for you, and
  `project-settings.mjs set --commit on|off` saves the answer. The `commit` verb reads it back. debug's fix
  phase follows the same choice.
- **Setup offers to hide Claude's author details.** With the delivery question, setup checks your
  Claude Code settings and, if you agree, sets the three attribution keys that hide the co-author
  trailer, the pull request line and the session trailer.
- **The change policy can be `auto`.** A repo can save `focused`, `proactive` or `auto`. With `auto`,
  Claude picks the policy for each run and states the reason in the approval summary. The develop guide
  says when each policy fits.
- **debug, enhance and develop's backlog entries name the work-size estimate `size`.** The estimate was
  `effort`, which a block preamble also uses for a reasoning level. The values and the routing rule are
  unchanged. An issue entry in a plan or backlog file that holds `- effort:` now fails `plan-block.mjs --list`
  with a message that names the entry and says to rename the line to `- size:`.
- **Every workflow takes a model and a reasoning level per role.** refine, debug, enhance, brainstorm,
  decide, investigate and docs take the `efforts` arg beside `models`, and every role runs at `high` by
  default. A launch fails on an unknown role or value in either arg, as it does for develop. Each run logs
  one line that names every role's model and level. The refine and debug guides say to choose each model by
  the task and the change's risk, in place of keeping them on opus unless you ask. The other five guides say
  to choose each model by the task and the judgment the role needs, since those workflows make no change.

### 2026-10-24

- **Each develop role takes a model and a reasoning level.** The `efforts` arg sets a level per role, and
  every role runs at `high` by default. A block's `effort:` line sets its developer's level, as `model:`
  sets its model. The models are `opus`, `sonnet`, `haiku` and `fable`. A launch fails on an unknown role
  or value in `models` or `efforts`. Park has its own role and otherwise follows its block's developer.
- **A repo saves its role settings.** `project-settings.mjs set-roles` saves a repo's role models and
  levels, and the next run reads them with `roles`. A setting you name for a run wins.
- **The develop guide picks each model by the task.** Sonnet takes common work, opus takes complex or
  risky work, haiku takes bulk text changes, and fable runs only when you ask. The review roles run on
  opus for a major or risky change and may run on sonnet for a low-risk one.
- **The test suite runs in parallel.** `node tests/run.mjs` runs each test file in its own process,
  `--jobs` at once. On 16 CPUs it takes about 90 s in place of 240 s. A file that crashes or exits early
  fails the run, and `--jobs 1` runs one file at a time.
- **Fixes.** develop's backlog guide holds a Parked-with entry until its block is accepted or dropped,
  and marks a confirmed Closed-by entry fixed. wt.mjs quotes each branch name it prints in a recovery
  command. A file key such as `ordered: true` placed below a plan's title heading fails `plan-block.mjs
  --list`, where before the tool read it as prose and took the default. The refine guide asks for your
  approval once, after refine converges.

### 2026-10-21

- **develop's developer works in phases.** It finds the repo's patterns, builds, hardens, fixes repeats
  of each problem, reviews its own diff and judges the risk of each change. The developer runs the gates
  once after its last change and skips a phase with nothing to do.
- **The blind review runs where the risk is.** It reviews a block's first build and each later round
  with a risky change. Acceptance checks each risk answer, and a wrong answer sends the next round to
  the blind review.
- **develop keeps a project backlog.** The developer records each problem it leaves in
  `<root>/backlog/<project>/`. Claude triages the backlog with you, then develop builds it in fix mode.
- **A closing pass follows a block's last failed round.** It makes each low-risk fix and records each
  risky one in the backlog.
- **`strict` is renamed `focused`.** `tools/project-settings.mjs` replaces `change-policy.mjs` and keeps
  each repo's settings in `<root>/projects.json`.
- **Fixes.** wt.mjs quotes each path in a recovery command for the shell it runs in. refine and debug
  ignore case in a drive or UNC path before their placement checks.

### 2026-10-20

- **A plan block holds one behavior.** Behaviors that can each be accepted alone go in separate blocks.
- **The blind review grades two more defects.** Duplicated logic whose copies disagree and a risky path
  with no test are graded low or higher, never nit.
- **Each repo's change policy is saved in a file.** The develop and debug skills ask once per repo, in
  place of reading an auto memory line.

### 2026-10-19

- **A trash tool that never deletes.** `node tools/trash.mjs <abs path>` moves a file or folder to the
  trash on Windows, macOS and Linux. When it cannot, it refuses, leaves every file in place and exits 2.
  When it cannot confirm where the item went, it reports `unknown` and exits 3. Part of the item may then
  remain at its path. On Windows it cancels any delete the Recycle Bin would not take, such as an item
  larger than the bin or a path on a network share. The Windows recycle call that most scripts use deletes
  those permanently with no error. The macOS backend has not yet run on a Mac.
- **wt.mjs builds one change in its own worktree.** `open` makes the branch `aipg/<name>` and a worktree off
  a base branch. `close` rebases `aipg/<name>` onto its `--into` branch when the `--into` branch has a
  commit `aipg/<name>` lacks, runs your gate on the exact commit the `--into` branch will point at,
  fast-forwards that branch and checks the result. Then it moves the worktree to the trash and deletes
  `aipg/<name>`. A conflict, a red gate or an `--into` branch that moves while `close` runs stops it with
  the `--into` branch untouched.
- **wt.mjs never runs `git worktree remove`.** That command deletes the folder outright, ignored files
  included. `clean` and `close` move it to the trash. `clean` and `close` refuse a locked worktree and one
  with submodule git directories. `clean` and `close --into` also refuse one with uncommitted or untracked
  work and one in the middle of a merge or rebase. `close --discard` trashes the worktree with its
  uncommitted work, and its prune deletes the state of any unfinished operation.
- **Acceptance lists what is not a regression.** A change that removes the same defect on a sibling path
  of a required fix, or closes a finding an earlier review named, no longer counts as a regression.
  Before, acceptance demanded the sibling fix at one step and failed it as a regression at the next, and
  one run reverted two real fixes.
- **Fixes.** debug's hottest-areas table, gen-units' unit names, enhance's lens stages and wt.mjs's verb
  check no longer read an inherited name such as `constructor` from a lookup table. A parked block's
  record points at a kept copy of its last review, which a relaunch no longer overwrites.

### 2026-10-18

- **develop's first blind review of a block also reports low findings.** That review uses threshold
  `low`, so the developer fixes small defects in one pass. Later reviews use `reviewSeverity`. A first
  review in the last round keeps `reviewSeverity`, since no round is left to fix a low.
- **The developer checks its work the way its reviewers will.** Before it writes, it finds how the repo
  already does the same kind of thing. Before it hands off, it applies the blind reviewer's severity
  scale, reach step and checklist to its own diff.
- **develop and debug take a change policy.** `changePolicy: strict` is the default and keeps each change
  to its block. `proactive` also fixes clear defects and makes clear-win refactors in the code a block
  reaches, and logs each one to `DECISIONS.md`. Under `proactive`, debug's Fix lines prescribe the fix
  with the best long-term result.
- **Claude picks a repo's change policy from auto memory.** An index line lists each repo with its
  policy. A repo you alone commit to gets one question the first time, and any other repo stays strict.
- **The develop guide says what a plan block holds.** A block states the goal, your decisions and the
  choices that must agree across blocks. It splits work so that each block's code is complete on its
  own.
- **refine writes its FYI section once, on the converged round.** Items are grouped by block, then the
  file preamble, then "Outside the plan" for code defects the critic saw. The editor never sees them.
- **The developer, blind reviewer and acceptance prompts state their round.** A dismissal names one place
  or a class of places, such as every caller of a function.
- **Acceptance no longer counts criteria.** The counts never flagged a weak pass in 225 recorded passes. A
  pass that lacks evidence for a criterion is still flagged.
- **The guides keep reviewers on Opus unless you ask.**
- **Principle #3 lists the context every agent receives.** Each agent gets your CLAUDE.md, the project
  CLAUDE.md, the memory index and git status as the session loaded them at its start. It also gets the
  launching message unless the run starts from a notification turn. So keep in-flight plan details out of
  memory before a session starts.
- **Fixes.** debug's severity guard and enhance's impact guard reject an inherited name such as
  `constructor`. develop's `regression` return follows the last verdict. The sweep reads amendments and
  decisions before it reports a gap.
- **develop's NEEDS-USER.md holds only real questions.** The developer escalates a choice only when it
  changes user-visible behavior, stored data or a public contract, and nothing it can read or check
  answers it. A blocker it cannot resolve also goes there, and so does each parked block's record.
- **develop records its defaults in DECISIONS.md.** A default the developer took and each plan amendment
  pointer land there for you to read. Acceptance reads it too.
- **Claude researches NEEDS-USER questions before asking you.** develop's hand-back tells Claude to
  check each question against the code and the docs, with a web research agent for an outside fact.
  You get the rest, each with a recommendation.
- **The develop guide adds a research pass before a plan for novel work.** This covers a new
  dependency, an external API, a technique the repo does not use yet, and security or data work.
- **A plan block can name its developer's model.** Add `model: sonnet` or `model: opus` to the block.
  A block without it uses the run's default, which is Opus. Reviews stay on the run's review models.
  Claude picks the model by how many layers and how much logic the task holds, and the run ledger
  records it.
- **refine checks that a plan is correct, never that it is complete.** A gap names plan text that
  contradicts itself or the code, a prescription that builds wrong, a bad practice the text
  prescribes, or a block order error. A missing detail is never a gap, and a gap's fix never adds one.
- **refine confirms the commands and API behavior a plan prescribes.** The critic checks each one
  against its docs, its source or a probe.
- **refine's editor checks each gap before folding it.** It declines a gap whose evidence does not hold.
  The run's `dismissedCount` shows how often that happens.
- **debug's verifier confirms what each Fix line prescribes.** A fix it cannot confirm goes to you as
  NEEDS_USER.
- **Each debug finding records its lens.** A lensed run writes a `- lens:` line on every entry.
- **develop keeps scratch files out of the blind reviewer's folder.** An agent had written a plan block
  into `gate/`. Agents now write the plan block and test logs under `runs/<runId>/scratch/`.
- **A test file run alone exits 1 when an assertion fails.** Before, only `node tests/run.mjs` set the
  exit code.

### 2026-10-17

- **develop's blind reviewer judges against a severity threshold.** Set it with `reviewSeverity`
  (`low`, `medium`, `high` or `critical`, default `medium`). The reviewer grades on debug's severity
  scale plus a nit tier. Before, it reported only production-blocking defects.
- **The blind reviewer gets the project's conventions and a checklist.** It also checks the callers,
  sibling paths and docs of everything the diff changes.
- **The blind reviewer lists smaller findings only beside a blocking one.** This way the developer
  fixes them while it is already in that code. A finding below the threshold never sends a block back
  on its own.
- **develop's developer accounts for every finding.** It fixes clear wins at any severity, weighs the
  rest against their cost and logs each one it does not fix. When it fixes a finding, it also fixes
  each sibling path with the same defect inside the block's scope. It logs each sibling path outside
  that scope.
- **develop's acceptance rechecks earlier findings.** It reads every earlier review of its block. It
  counts a finding as a gap unless the code closes it on every sibling path or the developer logged it.
- **develop's `maxRounds` defaults to 5.** It was 4.

### 2026-10-08

- **develop sets a dirty tree aside without touching the staged work.** The guide and the dirty-baseline
  halt no longer use `git stash -u`, which also stashed the accepted blocks in the index. The set-aside
  saves the unstaged work to a patch under the run's state dir before it clears anything. A plain
  `git apply` restores it unstaged.
- **A parked block keeps its work in one patch.** The park saves new files in the same patch as the
  edits. A second park of the same block keeps the earlier patch as `parked-<id>.prev<n>.patch`. The
  park note's restore command is a plain `git apply`. Before, its `git apply --3way` staged unreviewed
  work.
- **develop can continue a parked block.** Add `continueParked: ["<id>"]` to the launch args. The
  block's first developer restores its patch, and the work goes through full review.
- **develop writes each new issue to its source block's own file.** The file is
  `plans/<runId>/NEW-ISSUES-<block id>.md`, a fix-mode plan file develop builds as it is. Before, new
  issues went to one `NEW-ISSUES.md` that you moved and renamed before the next run.
- **develop's relaunch steps run in a working order.** The guide and the engine's hand-back say to run
  `plan-edit.mjs args`, set the block back to `todo`, then run `plan-edit.mjs args` again for the launch
  args. Before, the block was set to `todo` first, so the status fold marked it parked or blocked again.
- **A fix pass that reports a regression and stages nothing stays open.** Before, it marked its block
  done and its fixes fixed.
- **`plan-block.mjs --list` rejects a todo fix block with no `### [<id>]` entry.** Before, develop
  halted on that block in round 1.
- **develop's blind reviewer runs at most one targeted test.** It is told the gates already ran.
- **develop's agents read the plan block from a file.** They redirect the `plan-block.mjs` output to a
  file, since the Bash display cuts long output.
- **develop's acceptance counts a doc sentence the cycle made false as a regression.** This covers a
  comment or doc sentence that was true before the cycle. A line number another file cites does not count,
  since every edit moves lines.
- **debug's guide ends with triage and one handoff to develop.** The develop guide holds the build steps.
  The return's `nextStep` names the failed units to re-review before triage, since a re-review rewrites
  each re-reviewed unit's issue file.
- **debug review returns counts only.** The `issues` index is gone from the return, so triage reads the
  issue files. The verifier no longer writes a `- theme:` line. Issue files written before still parse.
- **gen-units takes one `--unit-loc` flag.** It replaces `--cap-loc`, `--big-file` and `--pack-loc`.
  `--no-pack` turns packing off. A retired flag exits 1 and names its replacement. Any other unknown flag
  exits 1.
- **enhance's verifier applies the impact floor.** It rejects a proposal below the floor in the lens
  file's `## Rejected` section, and the return no longer carries `belowFloor`. A defect the verifier finds
  goes under a new `## Defects to route` section, for the debug workflow.
- **docs scrubs only web captures.** Repo and local file captures are not scrubbed. A gap-fill round
  spot-checks only the files it captured. `INDEX.md` lists the files that failed the spot-check and the
  sources it could not reach.
- **decide and investigate take the rubric as a file.** Pass its path as `planPath`. The inline
  `requirements` and `criteria` args are gone.
- **decide halts when the decider or reviewer does not confirm its write.** Before, the next stage read
  that path, which could hold an earlier run's file. The hand-back that says to raise `maxRounds` also
  says to pass `resumeFromRunId`, so the relaunch keeps the finished rounds.
- **investigate re-judges earlier verdicts on resume.** The first critic of a resumed run re-judges every
  option file and re-opens every ledger line the current criteria no longer disqualify. So a criteria
  edit between runs reaches every earlier verdict. A resume after an investigator's escalation re-runs
  that round, so its investigator reads the review it was handed.
- **investigate keeps an unlisted option out of `options`.** A verified option that a later critic
  neither lists nor disqualifies stays out of the answer set, and the log names it. A later critic that
  lists it restores it. The return no longer counts near misses. The determination's NEAR MISSES section
  lists them.
- **A relaunch keeps its runId.** A runId names one piece of work. A relaunch of that work keeps the runId
  and passes no `resumeFromRunId`. A replay also passes `resumeFromRunId`, so the finished agents return
  from cache. New work takes a new runId. No guide says to clear run-state. Its ledgers keep the earlier
  dismissals that a relaunch reads.
- **The guides defer the hand-back to the return's `nextStep`.** This covers brainstorm, debug, decide,
  docs, enhance and investigate. Each `nextStep` now carries the counts and steps its guide held.
- **The refine guide and README name where to read each halt.** For `needs-answers`, they point at the
  QUESTIONS section of the last critique. For `dismissal-contested`, they point at the newest entries in
  `NEEDS-USER.md`, since that file keeps every earlier halt's entries.
- **refine's critic grades every wrong instruction major or higher.** Before, a wrong instruction the gate
  would catch went ungraded. Two instructions in one block that cannot both hold count as a wrong
  instruction. Each critique re-lists every below-floor item that still holds, so the last critique lists
  all of them.
- **develop's guide says how to resolve an acceptance-regression halt.** That halt leaves the block
  staged but marks it `blocked` and its fixed issues `needs-attention`. The guide gives the steps to keep
  or reject the work. The halt reason no longer says to relaunch with `startAt`, which would skip a
  rejected block.
- **A relaunch with nothing to build says when the coverage sweep did not run.** The goal-coverage sweep
  runs only at the end of a run that builds a block. So after a halt you resolve by hand, the relaunch
  says to check coverage against the goal yourself.
- **develop's fixer adds a piece the plan's text left out without an amendment.** An amendment is only for
  a plan instruction that is itself wrong.
- **debug's verifier writes a Fix that covers every file its issue calls wrong.** Before, a Fix could tell
  the fixer to leave such a file unchanged.
- **docs says which files a rerun may delete.** A run into a folder that already holds a set re-curates
  that set under the new brief and may delete from it. Only content that is neither a source capture nor
  a file the curator wrote is left untouched and reported.
- **The READMEs and skill descriptions follow the house style.** They have no mid-sentence colons or
  filler words, and every fact is kept.
- **Every engine returns the same hand-back fields.** Every return carries `nextStep` and `failed`.
  `nextStep` holds your next action and names every entry in `failed`. `failed` lists each auxiliary
  agent that died, did not confirm its file or returned a result the engine could not match, as
  `{ id, stage }`. develop, refine, decide and investigate's run phase also return `status`, `halted` and
  `haltReason`. A test checks every return of every engine against these rules.
- **Five return fields are gone.** develop's `followups` is now `nextStep`. develop's `sweepFailed` and
  docs' `gatherFailed` and `scrubFailed` are now entries in `failed`. A debug review's `failed` entries
  name the unit as `id`. brainstorm, enhance, decide, debug review and docs no longer return a `phase`.
- **No status string tells you what to do.** Each status reads `<token> (<meaning>)`. Its steps moved to
  `nextStep` or `haltReason`.
- **refine returns `halted`, `haltReason` and `nextStep`.** `halted` is true for its six halt kinds. The
  refine guide points at `nextStep` for each halt's steps.
- **enhance names the stage that lost each lens.** A lens lost before its verifier ran is at the `find`
  stage. A lens lost at its verifier is at the `verify` stage.
- **A halted decide run names each lens it dropped.** Its `nextStep` says the relaunch with the same args
  redoes them.
- **A debug review names each unit whose verifier verdicts did not match its findings.** The returned
  totals leave those findings out. Its `nextStep` says to triage each such unit from its issue file.
- **develop throws on `startAt`, a top-level `planPath` and `planContext`.** Each error names the
  replacement. To continue a run, relaunch with fresh `plan-edit.mjs args`.
- **`plan-edit.mjs args` reads a finished develop run's statuses from its result.** The runtime never
  cuts the result, but it cuts a long log line. A log line it cut now fails only the plans it names.
- **Principle #16 says how to rule something out.** A judge cites the evidence inside the scope it
  checked. A claim no evidence decides stays open, and a gate that needs proof records it as unproven.
  Each ruling names the observation that would reverse it.
- **refine's critic grades a false sentence a block tells the developer to write.** It counts as a wrong
  instruction. An existing sentence the block makes false grades minor. A defect in a file key, such as
  the goal, is a question for you.
- **debug's verifier records each finding it rejects.** Each one gets a line under `## Rejected` with
  what refutes it. A finding the code neither confirms nor refutes goes to you as NEEDS_USER.
- **develop's blind reviewer flags a new sentence the code contradicts.** A finding the developer
  drops as a false positive cites the line that refutes it.
- **investigate and enhance mark an unproven claim as UNPROVEN.** investigate writes it in place of
  FAILS for a criterion no source decides. enhance writes it for a cost it cannot substantiate.
- **decide's decider cites what rules out each option it rejects.** It also names what would reverse
  that.
- **develop's ledger statuses read like its run status.** Each reads `<token> (<meaning>)`, and the
  engine no longer branches on a status string.
- **The test rule says what a red run proves.** An assertion on new or changed behavior must fail on
  the old code. An assertion that guards kept behavior is exempt.
- **The one-checkout diagram puts root beside the project.** It showed the run-state root inside the
  target repo, which the engines warn against.
- **decide reviews by focus, then verifies the decider's fixes.** Round 1 runs three focused reviewers
  at once. Each later round runs one verifier that checks the decider's fixes and judges the text they
  changed. Before, one fresh reviewer read the entire decision every round.
- **A decide gap blocks only when it breaks the choice.** That covers a broken non-negotiable, a
  correctness defect, a wrong choice or a missed better option. Every other real gap is a caveat that
  goes to your plan. A run that agrees with caveats ends `decided with caveats`. Before, every concern
  blocked agreement, so most runs ended `needs-attention`.
- **decide states its trade-off and flip check.** The decision lists what the winner gives up against
  the runner-up. Its flip check names the smallest change that would swap the winner and grades the
  choice `dominant`, `robust` or `fragile`. The return carries the grade as `flip`.
- **decide's return lists every review file.** `reviewFile` is now `reviewFiles`. The return adds
  `caveats` and `caveatFiles`, and each `gapRounds` entry adds a `caveats` count.
- **refine grades a stale sentence a later block rewrites as major.** It is an ordering error, since
  develop's acceptance counts the sentence against the earlier block. Before, it graded minor and the
  run could converge with it.
- **The test rule covers absence assertions.** An assertion that new behavior lacks something passes on
  the old code, so a mutant that adds that thing proves it.

### 2026-10-07

- **develop's fix acceptance records an older, separate harm as a new issue.** A harm an issue entry
  lists whose cause shares no code path with the fix's root cause no longer counts against the fix. The
  verifier appends it to `NEW-ISSUES.md` for your triage, and the return counts it in `newIssues`.
  Before, the verifier had no rule for that harm, so it could fail a fix whose own root cause was closed.
- **investigate reads its answer set from the option files.** The critic writes its verdict as the first
  line of each option file it judges, `verdict: upheld rN` or `verdict: disqualified rN`. The return's
  `options` is the list of upheld options from the latest critic that attested its review file, so a
  resumed run keeps the options earlier runs verified. `options` is `null` when that set is unknown. A
  run's first round runs the critic unless its investigator stops the run first, so the critic judges any
  option file an interrupted round left unjudged. After a critic's unattested write, you no longer move
  its review file aside before the relaunch. The `stalled` status no longer ends with
  `stopped unverified`, since a stall in a run's first round still ran the critic.

### 2026-10-04

- **develop halts when a reviewer breaks its contract.** An acceptance verifier that fails a block but
  stages it halts the run as `rejected-staged`. A quality or acceptance reviewer that fails a block
  without confirming its review file halts it as `review-unwritten`. Before, rejected work could stay in
  the accepted baseline. The next developer could also read a review file nobody wrote.
- **develop checks staging before a needs-user escalation.** A developer that escalates without
  confirming its work stayed unstaged halts the run. Before, an unordered run parked the block and
  continued over the self-staged work.
- **A fix block that reports STALE beside SKIPPED entries in round 1 reaches acceptance.** It lands done
  once acceptance confirms each STALE claim. Before, it ended blocked and no relaunch could land it.
- **develop's reviews miss less.** A round that answers a failed acceptance gets a blind review. Feature
  and section acceptance fails any change no blind reviewer judged. A quality verdict of clean beside a
  finding or contest count goes back to the developer. A fix the developer reverted and reported FAILED
  no longer holds its block open.
- **develop flags more of its own contradictions.** An acceptance pass that counts gaps is flagged. The
  followups name a park that confirmed no clear, so they never call that block's work nothing to save.
- **develop keeps long block ids apart in its run-state files.** An id past 60 characters keeps a hash of
  the whole id in each file name. Before, two ids that shared their first 60 characters shared one
  DISMISSED ledger, one parked patch and the same review files.
- **develop blocks may edit documentation.** Acceptance judges a doc edit only against its block's
  criteria or fix entries. The blind reviewer checks a doc hunk the way it checks a comment hunk.
  Before, the develop guide kept hand-written docs out of blocks.
- **debug review records every gap in its coverage.** `failed` also lists a clean unit whose reviewer
  wrote no marker and a unit whose verifier missed or miscopied a finding id. `gen-units.mjs` skips
  symlinks and junctions, as git does, so a dangling or cyclic link no longer crashes it.
- **decide reports what its agreement rests on.** The return carries `failed` (lenses left out of the
  decision), `contradicted` (the reviewer agreed while listing gaps) and `meetsAllRequirements` (the
  decider's own rubric check). `chosen` and `shortlist` come from the latest round only. A run of one
  round no longer gets an UNDER-SPECIFIED diagnosis it has no evidence for.
- **enhance never reports a path or a count it cannot back.** A verifier that did not confirm its
  proposal file lands its lens in `failed`. A lens whose candidates all sat below the floor reports
  `file: null`. `summary.unjudged` counts candidates the verifier returned no verdict for. A run where
  every lens failed says nothing was audited.
- **docs returns `gatherFailed` and `scrubFailed`.** The hand-back warns first when a gatherer or a
  scrubber returned nothing.
- **investigate halts on an unattested write.** An investigator or critic that does not confirm writing
  its files ends the run `BLOCKED` before its output is used. The critic counts the candidates it flags
  for reopening in `reopened`. Any flag keeps a termination claim from ending the run. An invalid `phase`
  throws. The hand-back of a run that spent its round budget no longer calls a determination partial when
  it asserts a claim the critic rejected.
- **investigate continues its round numbers on a resume.** `phase:"run"` requires `priorRounds`, which
  is 0 for a new search and the value the last return's `nextStep` names on a resume. The first resumed
  investigator reads the last run's review. Before, a resume restarted at round 1, wrote over the
  earlier review files and repeated the `r<N>` labels in `SEARCHED.md`.
- **refine gives a contested dismissal its own status.** The editor's escalation halts as
  `dismissal-contested`. A `USER-RULED:` line in `DISMISSED-PLAN.md` records the user's ruling. No later
  critic contests it.
- **wt's hook self-test never pops your own stash.** `prep` stashes its probe file with `--all`, so a
  repo that ignores the probe still exercises the hook. When git makes no stash entry, `prep` exits 40
  and says the hook was never exercised. Before, git stashed nothing when the repo ignored the probe. The
  self-test then popped your own top stash into the new chain worktree.
- **`wt land` refuses work that was not accepted.** After it commits a chain's accepted index, `land`
  exits 40 while the chain worktree still holds unstaged or untracked work. Its message says to stage
  that work when it passed review, or to save it outside the tree. Before, the gate judged that work
  while the land merged only the commit, so a green gate could rest on a change that never landed.
  `land` also sees untracked files when `status.showUntrackedFiles` is `no`.
- **`wt init` refuses a relative `core.hooksPath`.** Git resolves a relative hooks path inside each
  worktree, so one hook cannot guard every chain. `init` exits 40 before it creates any worktree, and
  its message asks for an absolute path. Before, `init` wrote the hook inside the integration worktree
  only, and every `prep` then failed with advice to re-run `init`.
- **A flow map counts a loop into a fan-out once per round.** Before, a back edge into a fan-out of
  several lanes counted one traversal per lane, so a loop of two rounds could read ×3.
- **The enhance and debug flow maps give a dead agent its own terminal.** A dead enhance finder ends at
  a terminal that says its lens was not audited. A dead debug reviewer ends at a terminal that says to
  re-review its unit. Before, both maps drew the dead agent onto the terminal for a lens or unit with
  nothing to report.

### 2026-10-03

- **refine grades a gap by its impact.** A crash, lost or corrupted data, or wrong output on an input
  the repo or the plan accepts is its own defect class. It grades major unless the block's gate catches
  it, and the size of the fix never lowers a grade. Before, a crash on half of a valid seed range was
  graded minor and never folded.
- **refine counts its FYI items.** The return carries `belowFloor`, so a converged plan with unfolded
  findings says so.
- **debug grades on a written impact scale.** Its reviewer and verifier share one definition of
  critical, high, medium and low. A crash or wrong output on an accepted input is high, and lost or
  corrupted data is critical, so the default medium floor never drops either.
- **develop's acceptance verifier counts every defect it writes.** A regression the block prescribes
  or no current caller reaches is a gap. The developer fixes it, or escalates it to you when the fix
  needs major changes outside the block's scope. Before, the verifier could pass a block and list real
  regressions as notes.
- **Principle #14 covers severity scales and uncounted findings.** A severity scale grades by impact,
  and a judge counts every defect it writes.
- **Principle #4 covers an agent's attention.** A tool or runtime limit is fixed in the tool or the
  engine, so no prompt carries a workaround for it.
- **decide's reviewer counts every concern it writes.** A concern blocks agreement, so none reaches the
  user unread in an agreeing review.
- **develop's status lines stay under the runtime's log cap.** A block with many issue edits logs them
  over several lines. Before, the runtime could cut one long line, and `plan-edit.mjs args` then failed
  with a JSON parse error on that run's record, whatever the run's status.
- **develop keeps room for its status lines inside the runtime's first 1,000 log lines.** Progress
  lines stop at 900. A run of several hundred blocks stops before a block once no room for a status line
  is left, and a relaunch builds the rest. A block whose status lines overrun the cap halts the next
  block, or skips the goal-coverage sweep when it was the last block.
- **investigate counts the defects its critic finds in the determination.** The return carries
  `determinationDefects`. The hand-back of an exhaustive, no-solution or saturated run says how many
  there are and where to read them.

### 2026-09-30

- **Leaner prompts.** Each engine's agent prompts are 6 to 14 percent shorter, and so are the skill
  descriptions Claude keeps loaded. The concision pass changed no rule.
- **docs drops a superseded recapture.** The round-2 curator reads the previous `INDEX.md`. When a
  gap-fill file recaptures a flagged source, the curator deletes the superseded file and drops it from
  the index.
- **A parked block's resume step names the status flip.** Park's note and develop's followups tell you
  to flip the block to todo before you relaunch it with runOnly. runOnly selects only todo blocks.
- **A dirty tree at launch never parks your edits.** develop now checks for a clean tree before it
  checks the plan. Before, a developer that stopped at the tree check was reported as unable to read its
  plan, and park moved your own edits into a patch.
- **Park leaves a clean tree.** It saves a block's new files even when the block changed no tracked
  file, and it removes `git add -N` entries along with their files.
- **investigate reports a verified no-solution as one.** A no-solution that rests on criteria nothing
  can meet no longer ends as blocked on you.
- **The plugin grant follows links.** When the plugin folder is reached through a link,
  `plugin-access.mjs` adds a rule for both paths. A skill skips the question when its working directory
  is the plugin folder or a folder that contains it.

### 2026-09-29

- **Installed skills launch their engines from any project.** Before this, a skill run outside this
  checkout failed with "scriptPath must be a script path this tool returned, or a file you can already
  read". Each skill now runs `tools/plugin-access.mjs` first, which adds one Read rule for the plugin
  folder once you agree. See [Install (plugin)](../README.md#install-plugin).

### 2026-09-26

- **Statuses reach the plan file on their own.** `plan-edit.mjs args <plan>` is the step before every
  develop launch. It applies the statuses of every finished develop run from the run records Claude
  Code keeps, then prints develop's args. This works for a run that failed or was stopped too, and the
  `sync` command is gone.
- **Small fix blocks share one pass.** `plan-edit.mjs args --pack <repo>` groups triaged issue files
  into passes of up to 5000 lines of touched code, so one developer, one reviewer and one verifier build
  several small blocks. Each block keeps its own file and statuses.
- **enhance rejects a proposal whose risk outweighs it**, and counts them in `summary.tooRisky`.
- **Prompt snapshots.** `tests/snapshots/<engine>.prompts.md` holds every distinct prompt each engine
  sends, so a prompt change shows in the diff under every mode and round it reaches.
- **`tools/freeze-notes.mjs`** copies an engine for a live test in which every agent reports what in
  the workflow was unclear or wasteful. It now reaches every agent, including brainstorm's.
- **A question for the user no longer stops an unordered develop run.** The block is parked and marked
  `blocked`, and the remaining blocks continue. An ordered run still stops there.
- **Launch every workflow from a notification turn.** Claude Code copies the launching turn's user
  message into every agent's prompt, so a run is now launched in the turn a background pre-launch
  command's notification starts. develop's sweep runs on opus for the same reason.
- **refine flags a block that relies on text outside itself**, since develop hands each agent only
  its own block.

### 2026-09-25

- **`feature`, `migrate` and debug's `resolve` are retired, and [develop](../workflows/develop/) replaces
  all three.** A block's `mode` picks the job. `feature` builds one bounded change, `section` converts
  one slice of a migration, and `fix` works a triaged issue inventory. [refine](../workflows/refine/)
  replaces feature's refine phase. A plan written for feature or migrate needs `## Plan:` headers with
  a preamble `gate:` line.
- **`gauntlet` is retired** with no successor.
- **`plan-block.mjs` has one keyword.** `--kind` now fails with a message, and a `## Gate` heading is
  body text. Every block is `## Plan:` with its gate in the preamble.
- **develop returns `statusSync`**, every block and issue status a run decided. A fix block that did
  not land marks its fixed issues `needs-attention`, never `fixed`.
- **Section files default to `suite: scoped`**, so a migration's intentionally red suite no longer
  fails a green gate. A `sweep: goal-coverage` file needs a `goal:` line.
- **develop carries the failure-path tests of the three engines it replaced**, including dead
  reviewers, the plan amendment protocol and fix-mode agent deaths.
- **develop's acceptance confirms every STALE claim.** A fix block whose developer calls every entry
  stale now goes to acceptance, and a refuted claim never syncs `stale`. A block that passed but was
  left unstaged syncs `done`, so the documented recovery is to stage it and relaunch.
- **debug review keeps every finding.** Distinct findings in one file and category all reach the
  verifier, which folds true duplicates. A dead reviewer or verifier is returned in `failed` and is
  never counted as a clean unit. Colliding unit ids and an invalid `reviewSeverity` fail at launch.
- **Agent prompts were tightened from the agents' own reports.** Live runs asked every agent to note
  workflow problems from its seat. Those notes fixed the blind reviewer's scope and gate commands,
  refine's grading and one-fix-per-gap rules, and review's dangling marker and context-read rules.

### 2026-08-29

- **`develop` gained fix mode, and `debug`'s verifier writes plan-bus fix blocks.** Each
  `issues/<unit>.md` is now a `## Plan:` fix-mode block develop builds directly: its fix worker
  verifies each `### [<id>]` entry still exists (vanished = stale), fixes ACTIONABLE decisions only,
  and returns per-issue results the operator syncs back into the file's `- status:` lines with
  `plan-edit.mjs`. Two new round-1 terminals: an all-stale block is done without reviewers, and an
  all-skipped block is blocked, never silently done. `resolve-cycle` still works unchanged during
  the transition.
- **New engine: [refine](../workflows/refine/)**, a converging plan review replacing `feature`'s
  `phase:"refine"` (which never converged, since five runs on one plan kept adding detail). A read-only
  critic judges every todo block under a fixed defect bar and severity floor, writing findings to a
  critique file. A minimal-fold editor changes nothing a gap does not name, declines to a ledger,
  and re-validates the plan through `plan-block.mjs` after every fold. One clean round ends the
  loop. Structural findings (block order, an oversized block, a gap in an already-built block)
  come back as questions instead of edits.
- **New engine: [develop](../workflows/develop/)**, the merged successor to `feature`'s build phase and
  `migrate`'s run phase. It builds the `status: todo` blocks of one approved plan file, each block's
  `mode` picking the engine-held frame (feature or section), with the file keys (`ordered`, `suite`,
  `sweep`, `goal`) deciding park semantics, suite strictness, and the whole-goal sweep. New hardening
  over its parents: a missing unstaged attestation now halts, and a flagged block is re-reviewed even
  when a later round produces no changes (`migrate` received the same fix). `feature` and `migrate`
  stay runnable during the transition.
- **`plan-block.mjs` reads the plan-bus metadata grammar.** First step of the plan-bus rework (one
  develop engine consuming plans every workflow produces). The default kind now parses file keys
  (`goal`, `ordered`, `suite`, `sweep`), a block preamble (`mode`, `gate`, `status`), and `### [<id>]`
  issue entries in fix-mode blocks. `--list` emits one object, the file keys plus a `blocks` array,
  instead of the old array. `--kind section` and `--kind component` are unchanged transition aliases.
  Unknown keys, illegal values, and duplicate ids across the block and issue namespaces all fail
  loudly.
- **New `tools/plan-edit.mjs`, the one tool that writes plan files.** `set` upserts one block or
  issue metadata line. `move` relocates an issue entry between blocks or files (a cut, never a
  copy). A separate file from the read-only tool agents run, so the run-time allowlist rule never
  covers a write.
- **`feature` throws on a malformed `plans` arg.** A `plans` present but not a non-empty array used
  to fall through to the single-plan path and build the whole roadmap as one plan at exit 0.

### 2026-08-06

- **Every blind reviewer is now blind by placement** (feature, migrate, debug's resolve, following
  gauntlet's precedent). The blind prompt's only run-state paths point into `runs/<runId>/gate/`
  (its review files + `DISMISSED-*` ledgers). NEEDS-USER, AMENDED, critiques and debug's issue files
  all live outside it. This closes a real leak, where the AMENDED pointer line in NEEDS-USER.md handed
  the blind reviewer a route to verbatim plan text. It also closes debug's documented
  instruction-only-blindness gap. Principle #5 amended to match (blind stage reads the gate-scoped ledger,
  and acceptance reads ledger + user notes). Breaking only for in-flight runs resumed from the old layout.
- **Agent-reported preconditions are value-guarded** in feature/migrate/resolve. The `Number()` /
  `?? -1` coercion on `baseline_dirty_files` (and resolve's `issue_entries_found`) is replaced by
  the typeof guard gauntlet shipped. `null`/`false`/`''`/`[]` now warn ("precondition was NOT
  verified") instead of silently reading as a clean tree. Resolve's schema now requires both fields.
- **Flow maps: at most one label per node pair, ever.** The second labeled edge of a boundary+back
  pair carries a bounded `E<n>` marker with its full conditions in a new `## Edges` table, and the
  boundary edge of a marked pair renders caption-less (the table's fixed sentence carries the
  next-item advance). Mermaid places both labels of a pair at the same midpoint, so one label per
  pair is the only shape that cannot collide. All 10 maps measured overlap-free with
  `tools/render-flows.mjs`. Also: `plan-block.mjs` + `wt.mjs` CLI entry detection is symlink-proof.
- **New workflow: `gauntlet`** (`/aipg:gauntlet`) adapts the Gauntlet Loop pattern (builder + fresh
  blind critic vs. an inspectable exemplar) to the house principles. `phase:"mvp"` builds an approved
  `COMPONENTS.md` decomposition to a working, code-sound alpha. Each component goes builder → blind code
  gate (defects AND structural debt) → staged. A component that cannot pass parks and STOPS.
  `phase:"refine"` is also the entry point for an **existing** product. It climbs the staged product
  toward `BAR.md` in waves. In each wave, one fresh critic per open quality aspect observes the RUNNING
  product with its own persistent `testbed/` tooling, A/Bs it blind against the exemplar, and names ONE
  largest gap with evidence. An improver closes only that gap. Then the wave diff is blind-reviewed and
  staged. `cycles` (the wave budget) is required with no default, since you are the brake. Every stop
  lands on a staged clean tree, so resume = buy more waves (`startWave`). No mid-run user escalation by
  design. Agents settle judgment calls via decision matrix into `SETTLED.md`, the end-of-run audit. Only
  environment faults halt. Ships with `plan-block.mjs --kind component`, 49 flow scenarios, and full
  dead-agent coverage. A rendering overlap noted here at ship time was closed the same day (see the
  flow-maps bullet above).

### 2026-08-02

- **All eight skills are model-invocable, and the auditor agent is gone.** The three build skills'
  `disable-model-invocation` flag also hid them from Claude's context, so calling one out by name
  ("use the aipg feature workflow") only worked as a slash command. The flag was dropped. The opt-in
  gate is each description's "only when the user explicitly asks" clause, which `tests/skills.test.mjs`
  now enforces in the new direction. The `workflow-principles-auditor` agent, which registered in every
  project a user-level install touched, was deleted. Audit an engine by running debug with
  `principles/WORKFLOW-PRINCIPLES.md` as a lens, keeping the principles doc the single source of truth.
- **Principle #15 is now machine-checked, and the plan-defect wedge is closed** (batch h2, phased).
  `tests/dead-agent.test.mjs` kills every agent role once per engine and demands a visibly different
  outcome. Building it exposed and fixed four real launderers (feature-cycle's dead develop/quality/
  acceptance read as `done (staged)`, and docs-cycle's dead scrubber logged `✓ scrubbed: 0 file(s)`).
  And a blind-review finding that indicts the PLAN's own text is no longer a dead end: a developer
  that VERIFIES the defect fixes it and records the override in `AMENDED-<id>.md` (read by
  acceptance, never the blind reviewer), so the wt-land-style wedge cannot recur.
- **First live parallel batch shipped two hardening features** (`planpath-guard` + `attestation-scoping`),
  built simultaneously in worktrees and landed through `aipg/int-h1`. This was the wt.mjs lifecycle's
  own shakedown. In the first, feature + migrate now **warn when a plan file resolves inside
  `target.repo`** (blindness by placement made structural). In the second, the attestation sweep **binds
  each schema's consumer check to its `agent()` call's receiver variable** (closing the shared-field-name
  mask, and three previously-hidden dead `notes` fields got real consumers).
- **Every code-review role now runs on opus** (feature/migrate/resolve blind quality critics + debug's
  review finder). Measured on the wt-tooling build: the fast tier surfaced one deep-verified defect per
  round on large diffs, serializing discovery across rounds and burning the round budget.

### 2026-08-01

- **Parallel runs via batch worktrees: `tools/wt.mjs` +
  [`docs/worktree-batches.md`](worktree-batches.md).** Run several engine runs at once, each chain in its
  own git worktree (`init`/`prep`), landed one at a time into a per-batch integration branch (`land`:
  index-only accept commit → sync → gate on the merged state → merge, serialized by a heartbeat-liveness lock)
  and cleaned without `--force` so unlanded work is refused, not deleted. A `reference-transaction` hook
  refuses `git stash` inside `aipg-*` worktrees, since `refs/stash` is the one stack every worktree shares. A
  stray `pop` would inject one chain's work into a sibling's blind-review diff. Built from the
  `worktree-parallelism-1` decide run (E-c). The engines are unchanged, since a worktree is just a different
  `target.repo`.
- **New principle #15: "A missing result is its own outcome."** A dead/null
  agent must never be conflatable with success, a clean verdict, or an empty result. Every `agent()`
  consumption site states its death policy (solo critical → throw, build loop → park, auxiliary → log +
  record), write-attestations must be consumed, and any failure resumes through the same clean-tree +
  durable-trail mechanism as everything else. A debug run over the engines themselves found and fixed
  the five engines that violated it (gate and numeric-arg validation, plus dead-agent visibility guards in
  review, resolve, enhance and migrate).
- **Plan mode is now the agent's judgment call** (feature + migrate guides). Default INTO plan mode when
  the task is complex, needs the user's answers, or touches something important. Skip it when simple,
  obvious, or already planned. The user always has the final say. A plan authored without plan mode
  lives at `plans/<runId>/` under `root` (the plugin data dir when installed), same rules as snapshots.
- **The repo is now a Claude Code plugin (`aipg`) and its own marketplace (`aipromptguide`).**
  `/plugin marketplace add Blakeem/aipromptguide-workflows` → `/plugin install aipg@aipromptguide`.
  The copy-me command templates in `commands/` became plugin **skills** (`skills/<x>/SKILL.md`), so the
  triggers are now namespaced: `/aipg-feature` → **`/aipg:feature`**, and likewise for all eight. A
  bare checkout still works as before (root `CLAUDE.md` router, `root` = the checkout). The
  old copied `/aipg-*` commands keep working against a checkout but no longer ship.
- **Run-state moved out of reach of plugin updates.** Installed, the engines live in the version-swapped
  plugin cache. The skills therefore point `root` at the plugin's persistent data dir
  (`~/.claude/plugins/data/…`), where `runs/<runId>/` and `plans/<runId>/` survive updates. Those folders also
  stay outside every target repo, where the blind reviewer cannot reach them.
- **`feature` and `migrate` take `blockTool`** (optional): the absolute path to `plan-block.mjs` for
  the roadmap/section block command, defaulting to `<root>/tools/plan-block.mjs` as before. Required in
  practice when `root` is not a checkout (the plugin data dir has no `tools/`). The skills pass it
  automatically.
- **`feature` and `migrate` document an autonomous path** for when the user hands a finished plan (or
  says to run unattended). The path is to skip plan mode, snapshot the plan to `plans/<runId>/` if a
  reviewer could reach it (inside `target.repo` or `runs/`), refine as usual, resolve refine's questions
  conservatively when unattended, then build. Approval comes from the user's own plan. The blind reviewer
  still never sees one.
- **The official Claude Code plugin docs are captured under `docs/claude-code-plugins/`** (verbatim,
  via docs-cycle) for building against.

### 2026-07-29

- **`investigate` knows when to stop looking, and says so without claiming it finished.** Two new
  terminal states, never folded into "exhaustive". **`stopped on saturation`**: from round 2 the
  investigator watches its own yield collapse, writes a determination with a new **WHERE NEXT** section
  (the unswept avenues, and the premise change that would open new space) and the critic verifies the
  collapse before the run ends. The search is reported **open**, not closed. **`stalled`**: a round that
  adds nothing at all (no option, ledger line or claim) stops the run immediately instead of buying
  another empty round. A round that rules candidates out is still progress and keeps going.
- **`investigate` remembers which ground it swept as well as which candidates died.** A second append-only
  file, `SEARCHED.md`, records every avenue each round covered, with the search terms it used and what
  they yielded. It also records the most promising avenue still untried. Until now that survived only in the
  *terminating* round's determination, so every other round was free to re-run the last one's searches with
  the same terms and call the same candidates new.
- **A coverage contest now costs the critic a citation.** Contesting "the search is finished" used to be
  free: name any avenue, buy a whole round. It must now carry a source and locator connecting that avenue
  to the criterion or search-space bound it puts back in play.
- **`decide` says why it could not converge instead of guessing.** The reviewer now slugs every gap it
  raises, so a run that spends its round budget can tell two opposite failures apart. One is the same gaps
  coming back (the decider is not resolving them, and the hand-back names them and the reviews that first
  raised them). The other is new gaps every round (the question is under-specified). The per-round split
  is on the return as `gapRounds`. The last non-agreeing review ends with a **WHERE NEXT** section, which
  names the requirement axis the rubric does not settle and the change that would let a decision converge.

### 2026-07-28

- **`investigate` produces a real determination.** `DETERMINATION.md` now has a fixed shape of the
  qualifying options, a comparison over the axes they *differ* on, which to pick when, the near
  misses, and the coverage evidence. It is written even when the search runs out of rounds (labelled
  a partial result) instead of leaving you a folder of option files with no comparison. Options stay
  **unranked** on purpose: qualification is pass/fail, and ranking is `decide`'s job.
- **`investigate` keeps near misses.** A candidate that failed *only one* criterion is marked in the
  ledger with the shortfall in numbers and gets its own section in the determination. When nothing
  qualifies, that is usually the most useful thing the run found, since it is what relaxing a criterion
  would put back on the table.
- **Fixed: `investigate` could report an option the critic had disqualified.** A later round knocking out
  an option an earlier round upheld left it in the answer set, contradicting the run's own ledger.
- **Fixed: a malformed `maxRounds` silently did nothing.** A non-number coerced to NaN and the round loop
  exited before its first pass. In `investigate`, `decide` and `docs` the run finished having spawned
  **no agents at all** and reported it as an ordinary "ran out of rounds". In `feature`, `migrate` and
  `debug/resolve` the unit parked without a developer ever running. All six throw now, as do values that
  merely *coerce* to a legal number (`""`, `false` and `[]` are each `0`) and used to switch off a budget
  floor or `docs`' verbatim spot-check.
- **`enhance` reports what its impact floor cut.** Candidates below `minImpact` are removed before
  verification and appear in no proposal file, so a floor set too high used to look identical to a clean
  system. `summary.belowFloor` tells you which one you are looking at.
- **A `feature` roadmap is ONE approved plan file** of `## Plan: <id>` blocks, with no more hand-splitting
  into per-feature files. Each agent in `feature` and `migrate` is handed a command that prints only its own
  block, so the other units never enter its context.
- **Flow maps render reliably.** Self-loop conditions moved into a Loops table below the diagram, so a long
  label can no longer land on a neighbouring box. All nine render clean on both the current Mermaid and the
  version GitHub uses.

### 2026-07-27

- **New workflow: [investigate](../workflows/investigate/)** (`/aipg-investigate`) finds an answer that
  already exists and qualifies it against **pass/fail** criteria, stopping when the search can be
  *evidenced* as complete rather than when the first answer works. "Nothing qualifies" is a verified
  result, not a failure. Use `decide` when the work is weighing trade-offs instead.
- **Every workflow ships a flow map.** A `FLOW.md` beside each engine (linked in the table above)
  diagrams every agent, gate, loop and terminal state, rendered inline by GitHub. They are generated by
  *watching* each engine run, so a diagram can only show a path that really executes. Worth reading before
  a run you haven't done before: the terminal states are where two very different outcomes read alike.
- **Fixed: dead agents reported success.** In `feature` and `migrate` a `refine` plan critic that died
  returned a verdict indistinguishable from "your plan is sound". In `migrate` a died final sweep read as
  zero coverage gaps. Both now fail loudly instead.
- **Fixed: `migrate` told you to resume into a red build.** A parked section that cleared the tree but left
  the build broken now halts as unsafe, matching `feature` and `debug`.

### 2026-07-26

- **New workflow: [enhance](../workflows/enhance/)** (`/aipg-enhance`) audits a working system for
  enhancements worth writing up, and stops for you to triage. Defects still belong in `debug`.
- **Work is never discarded.** A feature, section, or fix batch that can't pass is now **parked**: saved to
  `runs/<runId>/parked-<id>.patch`, cleared from the tree, with the `git apply` restore command written
  into `NEEDS-USER.md`. It used to be rolled back and lost. A parked feature no longer stops a `feature`
  roadmap either. `feature` parks that plan and builds the next one. `migrate` still stops, because its
  sections depend on each other.
- **The build engines check your working tree first.** A dirty tree halts before any agent does work,
  naming the two commands that fix it, rather than reviewing your uncommitted changes as its own.
- **`target.repo` is now required** on every engine that writes code, instead of quietly defaulting to the
  checkout's own folder, so a typo can't retarget the wrong project (see *One checkout, many projects*).
- **`debug`'s review pass takes a lens *array*** to sweep the same code from several angles in one pass,
  merged into one issue file per unit. It also returns the issue index, so there's no hand-grepping to
  build the fix loop's input.
- **`decide` gains `selection: "ranked"`**, which returns a ranked shortlist instead of one winner when
  the answer is legitimately a portfolio.
- **`docs` spot-checks captured files against their source**, so the verbatim promise is tested rather than
  asserted.

### Earlier

- **2026-07-07.** The research workflow became **docs**, which captures docs verbatim, then curates and
  indexes them.
- **2026-07-04.** Renamed `upgrade` → **migrate** and `review` → **debug**. `feature` gained the `plans`
  roadmap, so several approved features can be built in one run.
- **2026-07-01.** `decide` gained a `testbed` so claims get measured instead of asserted.
