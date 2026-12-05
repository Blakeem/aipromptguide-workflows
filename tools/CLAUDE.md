# tools — repo development machinery (for Claude)

Plain Node, run directly, **zero dependencies**. These are NOT Workflow engines: they use real imports,
`node --check` works on them, and they are judged as ordinary code (`../tests/CLAUDE.md` §2).
`trash-windows.ps1` is the one PowerShell file, a helper that only `trash.mjs` runs. The only programs
`trash.mjs` starts are osascript on macOS and, on Windows, `pwsh.exe`, or the `powershell.exe` that
Windows ships when pwsh cannot start. Its Linux backend runs no program.

Four of them run DURING a workflow, invoked by agents: `plan-block.mjs` (handed as a command by develop-cycle
and refine-cycle), `plan-pull.mjs`, `plan-entry.mjs` and `risk-check.mjs`. Their argv, printed output and
exit codes are a run-time contract the engines depend on. Change them and you change what an agent receives,
so treat them as engine surface, not dev machinery. Agents also run `red-run.mjs` by their own choice, but no
engine names it or depends on its argv. The rest build and verify this repo's own artifacts or are
operator-invoked, apart from four modules for the tools that write the state store: `store-db.mjs`, which
writes it, `store-runtime.mjs`, which reads Claude Code's records of a Workflow run, `store-import.mjs`,
which holds the import that `store-admin.mjs import` runs, and `store-mode.mjs`, which says whether a path
lies under a state root whose plans live in the store.

| File | What it does |
|---|---|
| `plan-block.mjs` | Prints ONE `## Plan: <id>` block out of a multi-unit plan file, byte-exact, or `--list`s the file's control data. It reads the plan-bus metadata grammar. **Called by agents at run time** (see above). Keeps a multi-unit plan out of every agent's context and makes the block's end a parser's decision rather than an agent's. |
| `plan-edit.mjs` | Rewrites plan files, the only tool that does: `set` upserts one block or issue metadata line, `move` relocates an issue entry (a cut, never a copy), `args` folds finished develop runs' statuses into the plans and prints the next launch's args, with `--reserve` also reserving the launch's folder. **Operator-invoked between runs**, never handed to a run-time agent. Its CLI exits 1 before any verb from an orphaned plugin copy, through `orphanRefusal` from `plugin-access.mjs`, and an import runs no check. Imports plan-block's exported grammar. |
| `launch.mjs` | Reserves a launch folder: `reserve <stateDir> [--keep <path>]...` creates the stateDir when it is missing and `<stateDir>/launch-<n>`, with `<n>` one past the highest launch folder there or 1, and never returns a folder that exists. It copies each `--keep` file or folder that exists, absolute or relative to the stateDir, into `<launchDir>/kept/` under its base name, a link as the file or folder it names, skips one that does not exist, and prints one JSON line `{"launchDir":...,"kept":[...]}` with absolute forward-slash paths in the caller's spelling of the stateDir. A missing or relative stateDir or more than one, an unknown verb or flag, and a `--keep` with no path, with no base name, that is the stateDir or a folder that holds it, or that shares its base name, case ignored, with another `--keep` exit 1 and create nothing. An engine that writes its records in a launch folder takes the printed `launchDir` as a required arg. A hand-written one holds its own copy of the check `tests/launch-dir-copies.test.mjs` compares, and an engine built from source imports it from `workflows/shared/launch-dir.mjs`. **Operator-invoked** as the pre-launch command of refine, of investigate's run phase, of audit, of decide and of brainstorm, never by a run-time agent. Exports `reserve`, which `plan-edit.mjs args --reserve` imports to reserve develop's launch folder. Its CLI exits 1 before the verb from an orphaned plugin copy, through `orphanRefusal` from `plugin-access.mjs`. |
| `plan-pull.mjs` | Prints, read-only, the ready backlog entries in the files a block changes: `pullable --backlog <dir> --files <path,...> [--exclude <plan.md,...>]`. **Called by a proactive round-1 developer at run time**, so it holds no write verb. Imports the backlog rules from `plan-edit.mjs`. |
| `plan-entry.mjs` | The backlog entry tool and the only copy of a backlog file's header and entry shape: `new` appends an entry with the next free id, the given metadata lines and, with `--parked-with`, the hold line, `check` reports a grammar error and each placeholder left in place, `list` prints, read-only, the entries of a backlog folder that name a file, and `closed-by` inserts the closed-by line into an entry. **Called by develop's backlog writers at run time.** It writes only into a backlog file, where it appends an entry and inserts one fixed line into an entry, so it is a separate file from `plan-edit.mjs` for the reason `plan-edit.mjs` is a separate file. Imports plan-block's grammar. |
| `risk-check.mjs` | The risk file checker and the only copy of develop's risk file format: `<risk file> --repo <repo> --snapshot <tree id> [--base <tree id>]` prints a missing file's skeleton and writes no file, and otherwise checks the file's format and its `Snapshot:` line, reruns each sweep search in the repo's working tree and lists each hit the file leaves out, or, past ten that one search leaves out in one file, that file's count line. With `--base` it also lists, as `uncovered:` lines, each name the round's diff dropped that a line outside its hunks still holds and no search covers, as `invisible:` lines, each file whose added lines hold a character no diff shows, and, as `untracked:` lines, each file, or folder with no tracked file, that git neither tracks nor ignores. Its last line, `low risk: yes\|no`, gives the developer's `review_needed`. **Called by develop's developer and acceptance at run time** (see above). Its spec is below. |
| `plugin-access.mjs` | `check`s for, and on the user's yes `grant`s, the Read allow rule in the user settings that lets the Workflow tool launch an **installed** plugin's engines. A plugin path through a link gets a second rule for the resolved folder. The tool refuses a scriptPath the session cannot already read, and a plugin cannot grant itself its own folder. **Run by each skill's first step**, operator-side, never by a run-time agent, apart from the develop and debug skills, whose `onboard.mjs` check asks for access through the exported `accessState`. A cache install is granted the plugin folder above the version folder, so updates keep the rule. A copy whose folder holds `.orphaned_at` is a replaced version, so `accessState` throws the text of the exported `orphanRefusal`, which names the installed sibling copy when exactly one exists, and every verb exits 1 with no write. It exports `defaultConfigDir`, the host config folder `$CLAUDE_CONFIG_DIR` or else `~/.claude`, which `plan-block.mjs`, `plan-edit.mjs`, `plan-pull.mjs` and `store-admin.mjs` import. |
| `onboard.mjs` | Asks every setup answer a build needs from the user once per repo, together. `check --root --repo` prints `ready <key> policy=<policy> delivery=<commit\|stage>` when nothing is missing. Otherwise it prints `ask <key>`, then each open question with its options and the one `save` command. The questions are plugin access (skipped when the working directory holds the plugin folder, or when `--access session` says the user declined it and ran `/add-dir` for this session), the change policy, the delivery, and, only beside the delivery, whether to hide Claude's author details. The policy and delivery options list the recommendation first: `proactive` and `commit` when every commit of the repo is the user's own, else `focused` and `stage`. `check` takes `--access session`, which writes nothing. `save` takes `--access allow\|session`, `--policy`, `--delivery commit\|stage` and `--attribution hide\|keep`, writes the user settings once for access and attribution and the store through `project-settings.mjs`, then prints what `check` prints. It reads every answer from where its tool keeps it, so a skill runs it before every run. `check` and `save` exit 1 with no write from an orphaned plugin copy, through `accessState`. **Operator-invoked** by the develop and debug skills' first step, never by a run-time agent. |
| `project-settings.mjs` | Holds each repo's settings in `<root>/projects.json`, which maps a repo key to an object whose optional fields are `changePolicy` (`focused`, `proactive` or `auto`, and the engines take only the first two), `commit` (a boolean, whether develop commits each accepted block), `provision` (the command that readies a fresh run worktree for the gates, or `none`) and the role settings `models` and `efforts`, each mapping a role key (`develop`, `park`, `quality`, `acceptance` or `sweep`) to a model name or a reasoning level. `check` prints a repo's saved policy, and `set` saves `--policy focused|proactive|auto`, `--commit on|off`, `--provision "<cmd>"|none` or any of them together and keeps every other key. The `worktreeDir` setting is retired, since `wt.mjs` derives where run worktrees go. A store whose settings hold one, which an older version saved, still loads, no verb reads it, and `set` and `set-roles` drop it from the settings they write. `set --worktree-dir` exits 1 and writes nothing. A repo with no saved policy reads `missing` from `check`, whatever else it saved. `commit` prints `on <key>`, `off <key>` or `missing <key>` for the saved commit choice and never asks or recommends. `provision` prints `{"key":...,"provision":...}`, with a null provision when none is saved. `onboard.mjs` imports `POLICIES`, `checkPolicy`, `repoSettings`, `saveRepoSettings` and `recommendedPolicy`. `roles` prints the repo's saved `models` and `efforts` as one JSON line. `set-roles` merges the roles named in `--models` and `--efforts` into them and keeps every other setting, and the value `default` removes a role's saved value. The tool imports the `model:` and `effort:` sets from plan-block's exported grammar and holds its own copy of the role keys, and a test compares all three with the develop engine's. `backlog` prints the project's backlog folder, `<root>/backlog/<project>/`, and never creates it. `<project>` is the key's last path segment without the characters a Windows file name refuses and cut to 48 characters, a hyphen, and the first 8 hex digits of the key's SHA-256, taken after case folding where keys fold, so two repos with the same folder name get different folders. The key is the repo's main checkout, so a linked worktree shares its settings and its backlog folder. A bare repository or a separate git dir is keyed by its git dir. For a missing key, `check` recommends `proactive` when the repo has no commits or only the user's `git config user.email` as author, and `focused` otherwise. **Operator-invoked** through `onboard.mjs` or by the develop guide's §2 steps 3 and 4, §4 and §10, never by a run-time agent. develop takes the folder `backlog` prints as its `backlogDir` arg. |
| `attribution.mjs` | `check`s whether the user settings hide Claude Code's author details on commits and pull requests, and on the user's yes `set`s the hiding value of each key that shows. The settings hide them when `attribution` is `false`, or when `attribution.commit` is `""`, `attribution.pr` is `""` and `attribution.sessionUrl` is `false`. `check` prints `hidden <settings>` or `shown <keys> in <settings>`. `set` keeps every other setting and every other `attribution` key, never writes `"attribution": false`, and is a no-op on `hidden`. A settings file that does not parse, or whose `attribution` is neither an object nor `false`, exits 1 and stays unwritten. It imports the settings path, read and write from `plugin-access.mjs`, so both tools share one path rule and one safe write. `onboard.mjs` imports `shownKeys` and `withHidden` and asks the question. The CLI is for an operator who changes the setting outside onboarding, never a run-time agent. |
| `wt.mjs` | The batch-worktree lifecycle (`init`/`prep`/`land`/`clean`) for running several engine runs in **parallel**, each in its own git worktree, and `open`/`close` for building one change in its own worktree, which every develop run uses. With no `--dir`, `init` and `open` make a worktree in the project folder `<root>/<project>/`, outside the checkout, and create both folders when missing. `<root>`, the worktree root folder, is `$AIPG_WT_ROOT` when set, else `aipg-wt` at the root of the main worktree's real path on Windows and `aipg-wt` in the home folder elsewhere. `<project>` is the name `project-settings.mjs backlog` gives the repo's backlog folder. `--dir` names another parent folder, as the develop guide's §2 step 4 says, and a `--dir` that ends in the worktree folder's own name exits 1. Once `clean` or `close` has removed a worktree that sat in the project folder, or at a short path a long path move gave it directly in the worktree root folder, it removes the project folder when it holds no entry, and then a derived worktree root folder that holds none. `open` records the branch it cut from in the branch's config, and `close` lands on it when `--into` is omitted. `close` fast-forwards the `--into` branch to the exact commit its gate passed, or with `--stage` commits the worktree's staged work as one carrier commit and stages the gated change in the checkout of the `--into` branch, then removes the worktree and deletes its branch. The checkout that takes the landing may hold the user's own uncommitted work, and only a change at a path the landing writes is refused. `clean` and `close` move a worktree folder to the trash through `trash.mjs` and never run `git worktree remove`. When the trash refuses the folder for a path too long for its Recycle Bin, they move the worktree once with `git worktree move` to a folder named `aipg-_` and six characters in the worktree root folder, or in the worktree's own parent folder when `open` would refuse that root or it lies under another path root, and trash it there. A refusal there exits 40 with the worktree at that path, and the same command run again moves it no further. They take `--state-dir <abs dir>`, which may repeat, and last move the `scratch` folder directly inside each such state dir to the trash, so a develop run's scratch folder lasts as long as its worktree. **Operator-invoked around the runs**, never by an agent. Its header comment is the contract (hook bytes, lock liveness, exit codes); the operator playbook is [`../docs/worktree-batches.md`](../docs/worktree-batches.md). |
| `trash.mjs`, `trash-windows.ps1` | Moves a file or directory to the operating system's trash, refuses with every file left in place, or reports unknown. **Operator-invoked or imported by another tool**, never handed to a run-time agent. Each path ends `trashed` (the trash location on stdout), `refused` (nothing moved) or `unknown` (the tool cannot confirm where the item is. It may be partly or wholly in the trash, and part of it may remain at its path). Exit 0 all trashed, 2 any refused and none unknown, 3 any unknown, 1 usage. On Windows a refusal whose helper report matches a measured cause names it beside the report: a tree that holds a path of 260 or more characters, with that length, which a volume with no 8.3 short names refuses (a veto that a volume with no Recycle Bin also gives names both readings), a process that holds the folder or a file in it, or a delete that a file held open without delete sharing or the folder's permissions deny. A refusal of a tree that holds an entry named `nul` in any case names that entry first, since its refusal reports the denied HRESULT or 0x80070001. The exported `TrashError` carries that cause as `causeId`. For the long path cause `wt.mjs` first makes the move its row describes. For a refusal left after that, it names the action that clears the cause and says to run the same command again. Backends: on Windows it runs `trash-windows.ps1` (IFileOperation with a sink that vetoes any delete that would not recycle), on macOS it runs NSFileManager `trashItemAtURL` through osascript, and on Linux and WSL it implements freedesktop.org Trash 1.0 in Node. None copies across devices. `AIPG_TRASH_BACKEND=xdg` forces the Linux backend on any platform, so tests trash into a temporary `XDG_DATA_HOME`. `AIPG_TRASH_LIVE=1` adds the live test cases: they trash temp directories through the real backend. On Windows one sits at a path of MAX_PATH or more and one holds such a path, and each passes trashed or refused with the long path cause, one is held by a child process's working directory, and one checks that the helper refuses a path the shell parses as another item. The macOS backend has run only against fabricated output, since no Mac is available. |
| `store-db.mjs`, `store-schema.sql` | The state store module, with zero dependencies: it uses Node's built-in `node:sqlite`. `createStore` builds one SQLite file from `store-schema.sql`, the only copy of the schema, under a temporary name beside its target, sets WAL mode and renames it. The schema holds the read views an outside reader such as a dashboard reads, `api_v1_run`, `api_v1_launch`, `api_v1_workflow_run`, `api_v1_unit`, `api_v1_round`, `api_v1_agent_execution`, `api_v1_unit_block`, `api_v1_plan`, `api_v1_plan_revision`, `api_v1_block`, `api_v1_launch_plan`, `api_v1_entry`, `api_v1_entry_note`, `api_v1_entry_origin`, `api_v1_entry_link`, `api_v1_unit_entry`, `api_v1_dismissal`, `api_v1_decision`, `api_v1_amendment`, `api_v1_question`, `api_v1_document`, `api_v1_document_text` and `api_v1_status_event`, each with one row per thing it names and the keys of its parents. Each of the first six holds its times as ISO-8601 text and its token spend, and `api_v1_unit_block` holds the member block, its plan and the unit's member count. `api_v1_plan` holds the fields of the plan's newest revision and its writer unit, launch, run and block, and `api_v1_block` holds the fields of the block in the newest plan revision that holds it. Both hold the counts of their children, with entry counts that skip retired entries, and `spent_tokens_even_split`, the sum of the equal shares that each unit gives its member blocks of its `spent_tokens`, divided as a real number. `api_v1_plan_revision` counts its blocks, its entries and the launches that read or wrote it, and `api_v1_launch_plan` holds the revision a launch read and the one it wrote. `api_v1_entry` holds each entry that no launch retired, with the title and the what and fix text of its newest revision, its first path, its writer unit, the block it is held for, the round that closed it, and the counts of its notes, origins, pulls and links. `api_v1_entry_note`, `api_v1_entry_origin`, `api_v1_entry_link` and `api_v1_unit_entry` hold every row of their table, the rows of a retired entry included, and flag each retired entry. `api_v1_dismissal`, `api_v1_decision`, `api_v1_amendment` and `api_v1_question` hold each record's run, unit, round, block and plan, the text of its bodies and the path of its import source, and the first three its retirement. `api_v1_document` holds each document's scope parents, with the run of its launch for a document with a launch, and the size and hash of its body, and `api_v1_document_text` holds its text alone, so a reader that lists documents reads no body. `api_v1_status_event` holds each event with the project and key of its subject, its `seq` among the events of its subject and field by `effective_at` and then id, and `is_newest`. The row's own state columns are `engine`, `kind` and `reserve_case` in `api_v1_launch`, which leaves out `key_secret`. The state columns of `api_v1_workflow_run` are `engine`, `target_repo`, `status`, `outcome`, `halt_kind`, `halt_reason`, `was_resumed` and `ingest_fault`, those of `api_v1_unit` are `kind`, `outcome` and `halt_kind`, and that of `api_v1_round` is `is_closing`. A plan's `source` is `store` or `file`, a value of the domain `plan_source`, `working_body_id` holds the text the store last read from or wrote to its file and `file_synced_at` that file's `synced:` value in milliseconds, `plan_revision.source_body_id` holds the entire text a revision was read from, and `launch.launch_dir` a launch's folder, which no tool writes yet. A `fold_hold` row holds a workflow run's hold on a plan path in the form `canonicalPath` of `store-mode.mjs` gives, open while its `cleared_at` is null, and a run and a path hold at most one open hold. The schema refuses a `question` whose state is `answered` with no `answer_body_id` or of another state with one, an `agent_call` or `document` whose `scope_case` is not its most specific set column, and a `document_body` that holds both or neither of a `sha256` and a `redacted_at`. `revision_entry_plan_update` checks the entry half only when an update changes the entry revision or the plan revision, so a revision keeps an entry that moved to another plan. `openStore` opens a store for writing or for reading only. `withWrite` runs a write in one `BEGIN IMMEDIATE` transaction that first checks the store's schema number and lowest writer number, and `storeBody` keeps one row per text by its SHA-256. `MIGRATIONS` is the tool's list of numbered migrations, each additive or a rebuild, and it is empty before the release. A new store records each one as applied, since `store-schema.sql` holds their result. `applyMigration` applies one in a `BEGIN IMMEDIATE` transaction that reads the store's migrations inside it, so of several processes exactly one applies it. For a rebuild it switches foreign keys off before the transaction, drops every view and trigger and recreates each one the steps did not create anew, refuses one that does not compile, runs the foreign key check before the commit and raises the lowest writer number. Every tool that changes the store calls this module, and no other code writes the file. It needs Node 22.16 or a later Node 22, or Node 24 or later, since Node 23 lacks `isTransaction` on a connection, and it stops with one line on any other Node. It drops the one experimental warning that Node 22 prints when `node:sqlite` loads. An expected failure throws a `StoreError` whose `code` is a value of `STORE_ERRORS`, and `STORE_BUSY` alone means that the same command may be run again. |
| `store-runtime.mjs` | The module that knows Claude Code's file formats for a Workflow run, apart from what `plan-edit.mjs` reads of the run record, with zero dependencies. `findRuntimeRuns(configDir)` lists each runtime run under `<configDir>/projects/<project folder>/<session id>/`, found as a run record `workflows/wf_<id>.json` or a run folder `subagents/workflows/wf_<id>/`, with its id, session id, project folder, record path and run folder. `readRuntimeRecord(entry)` reads the record file alone: the record without its `script` text, the SHA-256 of the record file and its tie (state root, state folder and launch folder, with forward slashes, as the engines resolve them from the record's args, or from `result.stateDir` for a record with no args), so a caller can skip a run before it reads the run folder. After `args.stateDir`, the parent of an absolute `args.launchDir` that lies directly in `<root>/runs/`, compared with case folded where the platform folds case, names the state folder, and `<root>/runs/<runId>` with refine's `-refine` suffix names it only for a record with no such launch folder. `runIdArgOf(record, runKey)` gives the runId the run row stores: `runKey` for a record with no `args.runId`, `args.runId` when the record names `args.stateDir` or when `args.runId` with refine's suffix names the state folder `runKey`, else `runKey` with refine's suffix cut for a refine record. `runIdOfKey(engine, runKey)` gives that last value from an engine name, which `store-import.mjs` reads. `readRuntimeRun(entry, head)` reads one run from that result: the record, its hash and tie, the journal lines, and one execution per agent id that a record entry or the journal names and per record entry with no agent id. An execution holds the record's state, times, tool calls and context figure, the journal's label, phase and return, and the token spend of its transcript, summed over the last line of each message id with `<synthetic>` messages left out. A cached execution of a resume takes its times from its transcript, and `wasResumed` marks a run that holds one or a transcript older than the record's `startTime`. It reads a transcript in chunks, opens no store and writes no file. For a host file it cannot read or whose shape it does not know, `readRuntimeRecord` and `readRuntimeRun` return a fault that names the file and the field or line and never throws. `findRuntimeRuns` throws for a folder it cannot list. `callsOfLabels(workflowName, args, labels)` turns the agent labels of one run into one logical call per label, in order: role, unit key and kind (`block`, `pass`, `audit-unit` or `main`), round, closing flag, part, scope (`launch`, `unit` or `round`) and a develop unit's blocks. It holds one table of label forms per engine name, the forms only earlier engine versions built included, and drops a trailing ` (after usage limit)`. A develop unit resolves through `args.plans`, each block's plan path resolved under `args.root` the way the engine resolves it, an audit unit through the longest unit id of `args.units`, and a closing pass takes one past the highest round of the unit's develop labels. A label no form of its engine parses is a call at launch scope with the rest of the label as its part. It throws only for labels that are no array. `developUnit(args, unitKey)` gives the unit key, kind and blocks of a develop unit's call, which `store-admin.mjs` adds a unit by, `developUnitBlocks(args, unitKey)` gives its blocks, which `store-import.mjs` counts by, and `mainUnit()` gives the main unit. Imports `findRunRecords` and `envelopeFaults` from `plan-edit.mjs` and `foldsCase` from `trash.mjs`. |
| `store-admin.mjs` | The care of the state store `<root>/aipg-store.db`, and every verb takes `--root <root>`. `init` creates it through `store-db.mjs` and records `schema-<number>-` and the first 12 hex characters of the schema's SHA-256 as the creating tool's version. `check` runs SQLite's quick check and foreign key check, compares the store's tables, indexes, triggers and views with those of a new store and each covered column with its newest `status_event`, counts per pair and link query of `REPORT_RULES` of `store-import.mjs` the rows that break a pair a trigger keeps or that tie two projects or two runs, reports a root that holds the marker of `store-mode.mjs` while the store holds no `store_meta` key `plans_on_store`, or the reverse, and prints one line per problem. `backup [--daily]` writes a `VACUUM INTO` copy to `<root>/store-backups/` under a name that holds the time. With `--daily` it writes one only when the newest daily backup is older than 24 hours, and then keeps the seven newest daily backups and moves each empty backup file of any kind older than 24 hours, which a backup that never finished left, to the trash. `restore <backup file>` moves the store and its side files to the trash through `trash.mjs` and renames a WAL-mode copy of the backup into place. The operator stops every run and tool that has the store open first, since on Linux and macOS a connection keeps writing to the trashed file. `dump <folder>` writes every table as JSON Lines and a manifest into an empty folder, and `load <folder>` builds a new store from a dump. `migrate [--dead <launch id>]...` applies each migration the store lacks, in order, after a backup of the migrate kind, which the daily rule removes only as an empty file older than 24 hours. A store that lacks none gets no backup. A rebuild refuses while a reserved launch has no workflow run or a newest one that has not ended, unless `--dead` names that launch, and refuses a store that holds a row whose foreign key names no row, which it lists. `ingest [--config-dir <dir>] [--map <file>]` loads each runtime run that `store-runtime.mjs` finds under the host config folder, by default `$CLAUDE_CONFIG_DIR` or else `~/.claude`, and whose record names the root, in one transaction per run: its run, launch, workflow run, units, rounds, calls and agent executions with their spend, and its run record and journal as documents of the launch. A develop or refine workflow run takes `outcome` and `halt_kind` from its result's `outcome` and `haltKind`, and a result with no `outcome` takes the token of the longest phrase of its engine's table that its `status` starts with and no halt kind, while another engine's `outcome` is its `status`. Each unit that a develop ledger row names by its `id`, and a refine run's unit `main`, takes `outcome`, `halt_kind`, `reported_rounds`, `reported_closing_pass`, `reported_regression` and `reported_json` from the workflow run of its launch with the later `ended_at`, then the higher id, and a unit the launch lacks is added. A develop unit gets one `unit_block` row per member block of a plan of the run's project that `heldPlanOf` gives for the block's plan path. The exported `heldPlanOf(db, planPath)` gives the plan whose `working_path` names one file with the path once `canonicalPath` of `store-mode.mjs` has put both in canonical form, compared by its `samePath`, and when two plans match, the one whose stored text is the canonical form of the path, else none, so a record may spell the path with backslashes, with a `..` segment, through a link, or in another case where the platform folds case. A path whose real path cannot be read, such as one on an unreachable share, compares by its resolved text. A relative path gives none, and a plan whose `working_path` is empty or relative matches none. A folder that `--config-dir` or `$CLAUDE_CONFIG_DIR` names must exist. A run's project is the first that the map `<root>/import-map.json` or `--map`, `args.backlogDir`, `args.target.repo` or the project folder of a work tree path names. The map is the JSON object `{"runs": {text: project key}, "repos": {text: project key}, "plans": {text: project key}}`, and a text that ends in `*` matches as a prefix, with the rest as its stem, and another text matches exactly. A text of `runs` that matches the run key, which is the name of the run's state folder, wins over a text of `repos` that matches the repo path, and within a section the longest stem wins, an exact text before a prefix text of the same stem. A text of `plans` matches a plan name, which `import` reads and `ingest` does not. A run the store holds keeps its project. A run whose record hash is unchanged and whose row holds no `ingest_fault` and the tool's `INGEST_VERSION` writes nothing, a changed one or one whose row holds a fault or another `ingest_version` is updated and keeps each stored spend value when a new read finds no transcript, and a run with a fault sets `ingest_fault` on the row the store holds and writes nothing else. It prints one line per run of the root that has a fault or whose project no rule resolves, each starting with its runtime id, and the count of each state. A record that cannot be read or parsed counts as naming no root. `import [--config-dir <dir>] [--map <file>]` fills a store that holds no plan, no run and no `import_source` row through `store-import.mjs`: first, in one transaction, each `.md` file under `<root>/plans/` that the plan tool parses and that lies outside a `scratch` folder, with a revision for each copy of the file under its own name in the `kept/` folder of a launch whose record names the file in `args.planPath`, when the plan tool parses the copy, it holds a plan block and no fix block and the launch's records name no other plan there, each backlog file under `<root>/backlog/<folder>/` and each audit issue file under `<root>/runs/<run>/issues/`, each with the entries of its fix blocks, then the runtime runs as `ingest` loads them, then, in one transaction, the files of each folder under `<root>/runs/` as documents of their run, launch, unit and round, and the `launch_plan` and `launch_input` rows of each launch, then, in one transaction, the links of each entry's writer, closing round and held block and the entries each unit pulled, and the rows of each ledger of declined findings, decision log, amendment file and question file, then one `status_event` per plan state, block status, covered entry field, question state and retirement. A plan's name is its path below the root without `.md`, and its project is the one the map's `plans` section gives that name, else for a file under `plans/` the one project of the records that name its path, for a backlog file the key whose folder name is `<folder>`, and for an audit issue file the project the records of its run give, else the map's `runs` text for its run. It prints a report of the files read, the rows written, the files left out, the lines that fit no form and the rows left out for a pair rule, each with a count or a reason, then per pair trigger, cross-column or cross-table rule and unchecked link of the schema the rows of the store that break it. It refuses a store that holds a plan, a run or an `import_source` row, and a failure after its first commit names the failed phase, and both say to move the store and its side files to the trash and create it again. Every verb other than `migrate` and `restore` refuses a store whose applied migrations differ from the tool's list by number or source hash, and names the first number that differs. `migrate` stops on an applied migration that the list lacks or holds with another hash, on a missing one at or below the store's schema number, and on a migration table it cannot read. `restore` places any store, and when the store's migrations differ or its migration table cannot be read it prints a second line that says so, such as that a store that only lacks some above its schema number passes `check` only after `migrate`. Exit 0 done, 1 refused or failed, 2 `check` found problems, 3 the store was busy, so the same command may be run again. **Operator-invoked**, never by an agent. |
| `store-import.mjs` | The import of a state root that the file-based tools wrote, which `store-admin.mjs import` runs, with zero dependencies. It imports `store-admin.mjs`, which imports it back. `importStore(root, { configDir, mapFile })` reads the map, `projects.json`, the record index, every plan bus file and every file of the run folder phase, the ledgers included, before its first write, and refuses with its name a file of the run folder phase it cannot read. The plan bus files are each plan file under `plans/`, each backlog file under `backlog/<folder>/` and each audit issue file under `runs/<run>/issues/`, in the order of their plan names. The record index holds each runtime run that `ingest` does not skip and whose record has no fault, a run whose project no rule resolves included, with its runtime id, run key, engine, times, project by `runProject` and the plan paths its args name, each resolved under `args.root` through `pathUnder` of `store-runtime.mjs`. A record names a file when its path and the file's path are one by the rule of `heldPlanOf`. The plan bus phase runs in one transaction that first counts the `plan`, `run` and `import_source` rows. It writes one `project` row per key of `projects.json` and per key a map value names, one `import_source` row with the file's text per file it takes rows from and per plan bus file the parser refuses or that holds an entry with no decision line or no `**What:**` text, and per plan bus file one `plan`, its revisions, one `block` per block id any revision holds and one `block_revision` per block of each revision. A plan is of kind `backlog`, `audit-issues`, `authored` for a file under `plans/` that holds a feature or section block, and `hand-inventory` for one that holds only fix blocks. A fix block's `block_revision` body ends at its first entry, and its tail is the text after its last entry. Each `- effort:` entry line is read as `- size:`. Each entry gets one `entry` with its key, which is its id, or when an entry of its project read before holds that id, the id followed by `-dup-<n>` with the id as `original_key`, one `entry_revision` with the text under each marker, one `revision_entry` in the file revision, an `entry_file` for its `- file:` value, an `entry_origin` per `- origin:` value, linked once every plan is written, an `entry_note` per `**Triage:**` text and an `entry_link` per id of a `Supersedes:` or `Pulled:` list. Its `kind` is set only for a category of the table `CATEGORY_KINDS`, its `source` follows its file, and `keys_json` keeps each key line no column takes. The revisions are one `launch-snapshot` per kept copy that the plan tool parses, that holds a plan block and no fix block and whose launch's records name no other plan in `args.planPath`, in the order of their launches' start times, then the file itself, `approved` when a develop record names it and `draft` otherwise. A plan's `working_path` is the file's path built on the root as `--root` names it and not on its real path, and it ranks no record's spelling, since `ingest` finds a plan through `heldPlanOf`. Each plan takes `source` `file`, its file's text as `working_body_id` and the file's `synced:` value as `file_synced_at`, null when the file has none or `Date.parse` cannot read it, and each revision takes the text it was read from, the file's or the kept copy's, as `source_body_id`. A link under `plans/` or `backlog/`, a link at `runs/<run>`, and a link at or in `runs/<run>/issues`, is not followed, and the report lists each one outside a `scratch` folder as left out. A block row takes its status from the file when the file holds the block, else from the newest kept copy that holds it. A revision takes its goal, order, suite and sweep from `fileHead` of `plan-block.mjs`, which gives a value no file states the plan tool's default, and a block with no header title takes its id as `blockTitle` gives it. A block status no file states is `todo`. A block with no gate line takes gate `green`, and the report lists it as unfit. The report also lists as unfit each revision whose sweep is `goal-coverage` with a blank goal, with the refusal `headRefusal` gives `--list` of the plan tool. An audit issue file with no plan block is left for the run folder phase, and a line of an entry under no marker is listed as unfit. Then it calls `ingestStore`. The run folder phase, in one transaction, reads each folder under `runs/` in name order, apart from a `scratch` folder, a `scripts` folder directly in a state or launch folder and a link, which the report counts. A folder whose name matches `-notes(-|$)` and that no record names as its state folder is a notes folder, and every other is a state folder, which attaches to the run whose key equals its name once case is folded, else to a new run of the project the map's `runs` text gives it, else gets no row and is listed. A new run's `run_id_arg` is the folder name with refine's `-refine` suffix cut when the folder's round files name only the refine engine. A `launch-<n>` folder is launch `n`, and a state folder with no launch folder is launch 0 when it holds a round file, each made `imported` when the run lacks it, with the one engine its file kinds name. Each round file gets one `document` on its launch, unit and round, its unit found by `hashedSlug` or `cutSlug(id, 60)` of `workflows/shared/slug.mjs`, else made from a block of a plan the run's records name or of `plans/<run key>/`, with its `unit_block` row, else keyed by the slug. Every other file is a `document` of the run, a ledger or question file an `import_source` row that the ledger phase reads, a file that is no UTF-8 text no row and a listed line, and a notes folder's files are documents of the first held run in key order of the records that name it in `args.notes.dir`, or when no record names it of the run its name serves, else of the project the map gives it. Every launch of a run whose state folder it reads takes `reserve_case` `imported`. Each launch gets a `launch_plan` row per plan its records name, read at the snapshot of its kept copy, else at the newest revision, and a `launch_input` row per file with no plan block its records name in `args.planPath`, and the report lists a file named there that gives neither row. A `unit_block` or `launch_plan` row whose two ends belong to two projects is not written, and the report counts it. The ledger phase, in one transaction, first runs the link step: a backlog plan whose title is `WRITER_TITLE` of `plan-edit.mjs` takes as writer the unit of that run whose key is the block id, else one that holds a member block of that id, newest launch first, with that member block, and its entries take its writer. An audit issue file's entries take the unit whose key is its `unit` frontmatter value. An entry's `**Closed by:** block <id> r<n> of run <run>.` line links round n of that run's unit of `<id>`, from the newest launch that holds that round, a `**Parked with:**` line read by `PARKED_WITH` links the one block of that key in the entry's project, and each id of a `PULLED-<slug>.md` file that names an entry of the run's project gives one `unit_entry` row of via `pulled`. A link that resolves to nothing stays `unresolved` with its note, and the report lists a pulled id that names no entry or that other entries hold as `original_key`. Then each ledger and question file of a state folder that got a run gives one row per line or section of its form: a `dismissal` per develop ledger line `<place> <em dash> <gist> <em dash> <mark> <reason>`, which may hold a `- ` list marker before its retired mark or its place, and refine `DISMISSED-PLAN.md` line, a `decision` per record of `DECISIONS.md`, an `amendment` per section of an `AMENDED-<slug>.md` file, with its section text and the parts it holds, and a `question` per critic, editor, investigator or `## Question:` section, `answered` by a later answer section of its launch and round. Its `content_key` is the SHA-256 of its table, the file's slug or name and its text, and a key its run holds gives no row and is counted. A `RETIRED launch <n>: ` prefix sets `retired_at_launch_id`. The report lists each line or section of no form, and counts the rows per table and kind and the links per case. Then the history step writes one `status_event` per plan state, block status and covered entry field that is not null, effective at the `synced:` value of the file the row comes from, which is the kept copy for a block only a kept copy holds, else the latest end of the records that name the plan, else that file's modification time with a note, and one per question state and retirement the ledger phase set, effective at the latest end of its run's records, else the file's modification time with a note. `importReport` turns the report into the lines `<section>: <label>: <count>` and `<section>: <path>: <reason>` of the sections `read`, `written`, `left out` and `unfit`, then the lines of `ruleReport`, which runs each query of the exported list `REPORT_RULES` over the filled store after the last commit and prints in its order `pair: <trigger>: <n> left out, <n> in the store` per pair trigger of the schema, the block half alone for `revision_entry_plan_insert`, since a revision keeps an entry that moved, `rule: <rule>: <count>` per rule over the columns of one row or of joined rows that may become a CHECK or a trigger and per pair of entry status and decision the rows hold, and `link: <table>.<column>: <projects|runs>: <count>` per link of `UNCHECKED_LINKS` between rows of a project or a run that no project or run rule checks, apart from a link to an agent call, the cause run of a `status_event` and the subject of a `status_edit`, which no tool fills yet, with `empty` for a link no row fills, and one line with its error for a query that fails, then the lines `ingestStore` returns, each after `ingest: `. **Operator-invoked** through `store-admin.mjs`, never by an agent. |
| `store-mode.mjs` | The module that says whether a path lies under a state root whose plans live in the store, with zero dependencies. It loads no `node:sqlite`, so a tool asks it without opening the store and cannot fail on a store fault. A root is in store mode when it holds the marker `aipg-store.mode`, the exported `MODE_FILE`, beside its store file: one line that holds the lower-case hex SHA-256 of `store-schema.sql`, then a line feed. `canonicalPath(path)` gives the one form in which two spellings of a path compare: `path.resolve` of it, so `..` resolves before any link is followed, then `fs.realpathSync.native` of its nearest ancestor that exists, with the rest as given, in forward slashes and with no trailing slash apart from a root's. An ancestor whose real path fails with an error other than ENOENT throws that error. `samePath(a, b)` compares two canonical paths with case folded where the platform folds case. `rootOf(path)` gives the folder the path names, or its nearest ancestor folder, that holds the marker, in canonical form, else null, and opens no store. `oneRootOf(paths)` gives the one root of a list, null when none lies under a root, and throws, naming each path with its root and the two ways on, when the paths lie under two roots or some under none. A folder at the marker's name is no marker. `readMarker(root)` gives the marker's text, or null for a root with no marker. `writeMarker(root)` writes the marker under a temporary name and renames it, and `checkMarker(root)` throws when the root holds no marker, one that holds no hex SHA-256, or one of another hash. Both take `{ schemaPath }` for a test. `PLANS_ON_STORE_KEY` is the `store_meta` key `plans_on_store`, which `store-admin.mjs check` compares with the marker. No command writes the marker yet. Imports `foldsCase` from `trash.mjs`. |
| `red-run.mjs` | Runs the red-run recipe of `../tests/CLAUDE.md` §6 as one command: `--tree <index\|working\|rev> --log <file> [--mutants <json file>] [--only <n,...>] [--copy <path,...>] [--filter <name>] [--expect <text>] [--keep] [--repo <folder>]`. Each run exports the tree into a new temporary folder, copies each `--copy` path of the working tree over it, applies at most one mutant of the `--mutants` file, builds the engines when a copied path or the mutant's file lies under `workflows/` or is `dwfb.config.mjs`, runs the export's `tests/run.mjs` with `DWFB` set, appends a header line and its output to the log and removes the folder. A `--mutants` file first runs the export with no mutant once for each filter of the selected mutants, under a `baseline` header and built when a mutant of that filter builds, and when that run fails, each mutant of that filter is `BROKEN` with no export. Each run but a baseline run prints `red`, `GREEN`, `UNEXPECTED` or `BROKEN`. It writes nothing in the repo's working tree or index. Exit 0 when every run but a baseline run is red, 1 when such a run is not or a failure stops the invocation, 2 when no run started, such as for a usage error. **An agent runs it by its own choice**, and no engine prompt names it. |
| `gen-flows.mjs` | Generates `workflows/<x>/FLOW.md` — the Mermaid flow map of an engine's complete agent flow. Runs each engine through `tests/harness.mjs` against a scenario table and draws what it **watched**, so a diagram can only ever show a path that really executes. |
| `EXIT-SURVEY.md`, `survey.mjs` | The exit survey of a **live test of the workflow itself**, and the only copy of its questions. When an engine's `notes` arg is set, every agent prompt ends with an instruction to read `EXIT-SURVEY.md` and append the answers to `<notes.dir>/<label>.md`. The suite cannot test agents, so this is how prompt changes get tested. Agents read the survey at run time, so its answer format is a contract with `survey.mjs`. A question stays only while its answers prove useful: the maintainer reads each run's `SURVEY.md`, prunes a question whose answers stopped helping and replaces it with one about what the runs need now. `survey.mjs <dir>` reads every answer file in the folder and writes `<dir>/SURVEY.md`, the answers grouped by question and labelled by agent, with the "none" answers counted and left out. **Operator-invoked** after a notes run, as each workflow guide's args reference says. |
| `gen-prompts.mjs` | Snapshots every distinct prompt variant each engine sends to `tests/snapshots/<name>.prompts.md`, from the same scenario tables. A prompt edit then shows in the git diff under every role, mode and round it reaches. It exits 1 and writes nothing for a spec whose engine throws a SyntaxError before its first agent call or whose scenarios make no agent call. `--dump <file>` writes every distinct call as JSON, to prove a refactor left the prompts byte-identical. A write run and a `--check` run print the character count of each role's largest prompt beside its budget in the hand-edited `tests/prompt-budgets.json`, and `tests/prompts.test.mjs` fails on a count over its budget, a role with no budget and a budget no role uses. Below a snapshot's status line they also print `removed since HEAD: <n> prompt line(s)` when the snapshot lost a line that a prompt block of its `HEAD` copy holds and no prompt block of the new snapshot holds. The count compares lines, not variants, so a shifted variant number removes none. `--removed-since <rev>` writes nothing and lists each such line against `<rev>`. |
| `render-flows.mjs` | Lays every generated map out in **real Mermaid** (headless Chrome) and reports labels that overlap. Answers "is the picture legible", which `gen-flows.mjs` cannot. |
| `flows/<name>.flow.mjs` | One scenario table per engine, or per kind of audit.mjs (`audit-defects`, `audit-enhancements`): the args + scripted agent replies that drive each distinct path. The only hand-written part of a flow map. |
| `.cache/` | Gitignored. Downloaded Mermaid + rendered PNGs. Safe to delete. |

`workflows/audit/gen-units.mjs` is the same *kind* of thing but lives with audit, because you run it as
part of that workflow's defects kind rather than to maintain this repo.

## plan-block.mjs

```bash
node tools/plan-block.mjs <plan.md|plan-name> <id>            # that block, verbatim, on stdout
node tools/plan-block.mjs <plan.md|plan-name> --list          # { goal, ordered, suite, sweep, blocks: [...] }
```

It parses the plan-bus metadata grammar: file keys (`goal`, `ordered`, `suite`, `synced`,
`sweep`), a block preamble (`mode`, `gate`, `status`, `model`, `effort`, plus informational
`test_selector`/`depends_on`), and `### [<id>]` issue entries in fix-mode blocks. An issue entry holds `id`,
`status`, `file`, `loc`, `severity`, `category`, `lens`, `size`, `decision`, `theme`, a park entry's `branch`,
`origin`, `ledger` and `amended`, and `pulled`, the `<runId>#<block id>` of a developer that took the entry
beside its block. A `- effort:` line in an entry fails the parse with a message that names the entry and says
the key was renamed to `size`. `plan-edit.mjs set` refuses `effort=` on an issue entry with the same rename.
`model` takes `opus | sonnet | haiku | fable` and names the block's developer model. `effort` takes `low |
medium | high | xhigh | max` and names the block's developer reasoning level. `--list` emits the file keys
except `synced`, plus a `blocks` array of `{ id, title, mode, gate, status }`, defaults applied, and a row
carries `model` or `effort` only when its block sets one. The file keys are the first lines of the file, after
any frontmatter and before any heading, and a file key anywhere else above the first block (outside a code
fence) fails the parse. Each other metadata run is the contiguous `key: value` lines under its heading,
leading blank lines crossed. A blank line above a run is crossed to find it, never to continue one, and body
prose never registers as metadata. Every block's gate is its preamble `gate:` line. A bare plan-name resolves
against `<CLAUDE_CONFIG_DIR | ~/.claude>/plans/`.

**Every failure is loud** — unknown id, duplicate id (across the block AND issue namespaces), empty
body, missing or invalid gate, a gate outside its mode's set, an unknown or illegal metadata key or
value, an indented
header, a **malformed** header (colon forgotten, a colon with no id, a space before the colon, or a `###`
level), an **unclosed code fence**, no blocks at all. Nothing may resolve to a plausible default, because
the consumer is an agent that would build against it. Two silent-wrong-answer classes are guarded and
have tests: a header inside a **fenced code block** is an example, never a block, and the gate is read only
from the **block preamble**, never from prose.

The engines cannot verify the command ran — the harness has no tools. `plan_obtained` on develop's developer
and acceptance schemas is that signal, and develop halts on an explicit `false`. The refine editor's
`plan_parses` is the same signal for its re-validation run, and refine halts on `false`.

## plan-edit.mjs

```bash
node tools/plan-edit.mjs set <plan.md|plan-name> <id> <key>=<value>          # upsert one metadata line
node tools/plan-edit.mjs move <src> <issue-id> <dest> <block-id>             # relocate one issue entry
node tools/plan-edit.mjs args [<plan.md> ...] [--expect <wf-id>] [--backlog <dir>] [--pack <repo> [--loc-cap <n>] | --fold-only]
                              [--reserve <stateDir>]                         # fold finished runs, print develop's args
```

The write surface, kept out of plan-block.mjs on purpose: the run-time allowlist rule
(`Bash(node '<blockTool>':*)`) covers every subcommand of the file it names, and an agent must never
hold a tool that rewrites a plan. `plan-entry.mjs` writes only into a backlog file: it appends an
entry, and `closed-by` inserts one fixed line into an entry. `set`
addresses a block or an issue through the file's single id space and rewrites exactly one line, or
appends it to the right run. `move` cuts an entry's bytes verbatim into another fix-mode block, same
file or another. Failures are loud and leave every file untouched:
unknown id, unrecognized key, illegal value, a gate the target's mode forbids, a duplicate id at the
destination, a non-fix destination block. Paths resolve through the same `resolveRoadmap` as
plan-block, so a bare name addresses the same file in both tools. BOM'd and CRLF files round-trip
byte-identically, and an appended line inherits the file's dominant line ending.

`args` is the step before every develop launch, so status bookkeeping cannot be skipped. Its output
carries `blockTool`, the absolute path, with forward slashes, of the `plan-block.mjs` in the folder of
the `plan-edit.mjs` that ran, and develop throws without it. The CLI takes that folder from argv[1], the
spelling the caller used, since Node realpaths the main module. The printed path then keeps the spelling
of the permission rules the caller wrote. `plugin-access.mjs` grants its Read rules in both spellings,
since which one a gate matches is unmeasured. An imported call, or a CLI run through a link to the
`plan-edit.mjs` file itself, which leaves no `plan-block.mjs` beside the caller's spelling, takes the folder
of its own file. Each fix-mode row carries `continues`, true when an ACTIONABLE entry of its block whose
`- status:` is absent, `open` or `needs-attention` carries a `- branch:`, `- origin:`, `- ledger:` or
`- amended:` line, so develop can leave its park-continuation text out of every other block. develop logs
each finished block's status edits as one `status-sync <json>` line. Claude Code writes every Workflow run to
`<config>/projects/<project>/<session>/workflows/wf_<id>.json` when it ends, logs included, for a completed,
failed or stopped run alike. `args` reads every develop record newer than the plan's `synced:` file key,
applies the edits naming that plan oldest first, and moves the key to the newest run applied, so an operator's
later edit is never overwritten. `--fold-only` writes every fold and cut that `args` writes, the `--backlog`
files' included. It sets no `done` backlog file to `todo`, holds back nothing and prints nothing, so an
operator reads current statuses without a launch. It refuses `--pack`. The record format is Claude Code's and
undocumented. A completed run's edits come from its result, which holds them uncut. A failed or stopped run's
come from its log lines, and the runtime cuts a long line short: a cut line that names a plan being folded
fails `args`, and one that names none is skipped with a note. A changed develop record fails `args` loudly
when the record file does not parse, has no `workflowName` or has an envelope fault. A status edit that fails
the type check, which a develop engine of another aipg version may write, fails only a plan it names, as a cut
line does. So does a status line that is not JSON, which that engine or a change to the runtime's cut marker
may write. The error names those causes and says to run `args` with the `plan-edit.mjs` of the aipg copy that
launched the run, or to set the statuses by hand. `--expect <wf-id>` fails when a known run's record is
missing, and `tests/plan-bus.test.mjs` checks the newest records on the machine on every suite run. Records
expire after `cleanupPeriodDays` (30 by default).

`--reserve <stateDir>` is the flag of develop's pre-launch `args` run, and a foreground run leaves it out.
Once `args` has built and written everything it prints, it reserves the next `<stateDir>/launch-<n>/` through
`launch.mjs`'s `reserve` and adds that folder to the printed object as `launchDir`, which develop requires. A
call that fails or exits `nothing to build` reserves no folder. A relative stateDir exits 1 before any write,
and `--fold-only`, which prints nothing, refuses the flag. It works with plan files, `--backlog` and `--pack`.

`--backlog <dir>` adds each backlog file in `<dir>` whose `status:` is `todo` or `done` and that holds an
entry with `- decision: ACTIONABLE` and `- status: open`, after folding the finished runs into it. A file that
also holds an `ACTIONABLE` entry with `- status: needs-attention` is not added, since the fix-mode developer
would rebuild that entry without the user. A file that holds an open `ACTIONABLE` entry whose title,
`**What:**` or `**Fix:**` line still starts with the `plan-entry.mjs` placeholder at column 0 is not added
either, and a note names that entry, since its writer stopped before it filled the entry or is still
filling it. A file is not added while the block that wrote it is not `done`, `skip` or `backlogged`,
since a relaunch of that block
may still append to it. A `parked` writer, an older
engine's park that develop never relaunches, holds its file back until the user sets it `skip` to drop it,
`todo` to rebuild it, or `backlogged` only when a backlog entry carries its work, and the note that names the
left-out file says so. The file's header names that block and its develop `runId`, and the run records with
that `runId` arg and this `--backlog` folder as their `backlogDir` arg, or with no `backlogDir` arg, give its
plan path, through their block status edits or their `plans` rows. A record with no args stands for its runId
through the `runId` its result echoes. Both runIds are compared after the header title's own split at a spaced
dash, rejoin with ` - ` and trim. A header that names a pass matches each member of that pass's row, and one
that names a member matches that member. Its status is read with those records folded in memory, and its plan
file is never written. A file whose block no record names, or whose plan file is gone, is not held back. A
writer plan file that exists but fails to read or validate, or whose run records cannot be folded into it,
fails the command, since its status is unknown. A file named as a plan skips this check. A file is not added
either while one of its ready entries names, in its `- file:` path, a file that the text of a `blocked` block,
or of an older engine's `parked` block, names, as an entire path in either slash direction, since a relaunch
of that block may change that file. A file named as a plan skips this hold too, so name one only once no such
block's text names the `- file:` path of one of its ready entries. Those blocks are the `blocked` and `parked`
blocks of the given plans and of every plan in the `plans` rows of a run whose `backlogDir` arg is this
folder, including a pass row's members, read with the records folded in memory. A note names each held entry
with the block that holds it and that block's status, and for a `parked` block the statuses the user sets to
release the file. Every other file builds. The file, not the entry, is held, since develop builds every
ACTIONABLE entry of a file it builds. Such a plan file that is gone holds nothing, and one that exists but
fails to read, validate or fold fails the command. The fold of every `todo` or `done` backlog file with an
`ACTIONABLE` entry is written, built or not. An entry with no `- status:` line counts as `open`. A `done` file
is set to `todo` on disk. A file already named as a plan is not added twice. The backlog files carry no file
keys, so they take the given plans' keys, and the defaults when no plan is given. The flag lets the plan list
be empty, and fails with a message that ends `nothing to build` when it then adds no file. A missing folder
adds nothing. An `ordered: true` plan set is refused. An entry with a `- pulled:` line is not ready, so it
neither makes its file buildable nor weighs in `--pack`, since the developer that pulled it, or that block's
park entry, builds it. An entry with a line that starts with `**Parked with:**` at column 0 is held the same
way. Before the file is judged, `--backlog` looks up the block that a `**Parked with:** block <id>` line names
in the run the file's header names, as for the writer hold, and cuts the line, with its own ending, from each
open `ACTIONABLE` entry whose block is `done` or `skip` in every plan file the records give for it. The cut is
written with the fold. A block in any other status keeps the hold. A line that names no block as `block <id>`,
a block no record names, a plan file that is gone and a plan file that no longer holds the block keep it too,
each with a note that says to delete the line by hand once the block is `done` or `skip`. A parked block's
plan file that exists but fails to read or validate, or whose run records cannot be folded into it, fails the
command. A file named as a plan gets no cut. A status edit whose `value` is null removes its key's line, with
the line's own ending, and is a no-op when the line is absent. develop removes a pulled entry's `- pulled:`
line that way. A status edit that carries `expectPulled` applies only to an issue entry whose `- pulled:`
value is `expectPulled`, and is skipped with a note otherwise. develop gives each status edit and removal of a
pulled entry its block's mark, so a run never edits an entry its block did not mark. A status edit that
carries `expectNoOpen` applies only to a `todo` block that holds no entry whose `- status:` is `open` or
absent, and is skipped with a note otherwise, a file that holds no block of that id included. develop adds one
such `done` edit for the backlog file of each pulled entry it closes, after that entry's edits, since the run
cannot see the file's other entries.

`--pack <repo>` groups the todo fix blocks into passes, so one set of agents builds several small ones.
A block's weight is the line count of each distinct file its open ACTIONABLE issues name: the `- loc:`
line, else the file in `<repo>`, else 200. A pass runs on the strongest model among its members, in the
order fable, opus, sonnet, haiku, and on the highest effort, in the order max, xhigh, high, medium, low.
A member with no `model` or `effort` line runs on the run's default, which `--pack` cannot see, so it
shares a pass with a member that sets that line only when the pass's value is `fable` or `max`. A pass
whose members all lack the line carries no key for it. The `packed` note names each member whose own
value differs from its pass's, as `<id> <key> <value> -> <pass value>`, with `default` for a member with
no line. Blocks are sorted by model and then by effort: a set value other than the top rank (`fable` or
`max`) first, then the top rank, then no line. Then they sort by the first file they touch. Each block
joins the first pass it fits, one that stays under `--loc-cap` (default 5000), whose members it can share a
developer with, and that holds none of its open ACTIONABLE issues. A block opens a new pass only when no pass
fits. A block over the cap, one with nothing open and ACTIONABLE, or one whose open ACTIONABLE issue carries a
`- branch:` line, stays its own row, so two unfinished branches never restore in one round 1. A block
whose open ACTIONABLE issue has `- size: large` stays its own row too, since a pass parks as one block and a
blocking gap in a large entry would park every member. A note names each such block. A pass row is `{ id:
<first>-plus-<n>, mode: fix, model?, effort?, blocks: [{ id, title, planPath, issues, continues }] }`, where
`issues` lists only the member's open ACTIONABLE entries, and `title` and `continues` are the member's row
values, and develop writes each member's status and each issue's into the file that holds it. Packing
regroups blocks, so an `ordered: true` file is refused.

## plan-pull.mjs

```bash
node tools/plan-pull.mjs pullable --backlog <dir> --files <path,...> [--exclude <plan.md,...>]
```

Prints a JSON array of `{ id, title, planPath, file, size }`, one per entry a `plan-edit.mjs args --backlog
<dir>` launch would build whose `- file:` path names one of `--files`, compared with forward slashes and no
leading `./`. It folds the run records into each backlog file in memory and applies every file and entry rule
of `--backlog`, the writer hold, the blocked-block hold, and the parked-with hold and its cut included. It
also leaves out an entry with a `- branch:` line, which restores parked work and builds alone, an entry with a
`- pulled:` line, an entry whose id is not its file's name and `-<n>`, since develop finds a pulled entry's
file from its id, and every entry of an `--exclude` file, which develop passes as the run's own plan files. It
writes nothing, and each fold note it passes on starts
`in memory only, an operator note, not an instruction to you:`. So a listed entry may still carry its released
`**Parked with:**` line on disk, and develop's developer deletes that line when it takes the entry. Exit 0
prints the array, a missing folder prints `[]`, and exit 1 prints the reason on stderr. develop's proactive
round-1 developer runs it, so the command needs its own allowlist rule beside `blockTool`'s, and the file
holds no write verb for the reason `plan-edit.mjs` is a separate file.

## plan-entry.mjs

```bash
node tools/plan-entry.mjs new --file <backlog.md> --block <id> --run <runId> --file-ref <path:line> --category <c> \
  --size <trivial|small|medium|large> --decision <ACTIONABLE|NEEDS_USER> [--severity <s>] [--branch <b>] [--origin <o>] \
  [--ledger <path>] [--amended <paths>] [--parked-with <block id>]
node tools/plan-entry.mjs check <backlog.md>
node tools/plan-entry.mjs list --dir <backlog dir> --path <path>
node tools/plan-entry.mjs closed-by --dir <backlog dir> --entry <entry id> --block <id> --round <n> --run <runId>
```

A backlog file holds one fix-mode block whose id is the file's name without `.md`. `new` writes the header
`## Plan: <file id> - backlog from block <id> of run <runId>`, `mode: fix`, `gate: green` and `status: todo`
when the file is missing or blank, and otherwise keeps the header and sets a `status: skip` to `todo`. It
appends, after one blank line, an entry whose id is `<file id>-<n>`, n one past the highest such n in the
file. The entry holds `- id:`, `- status: open` and one line per flag given, in the order `file`, `severity`,
`category`, `size`, `decision`, `branch`, `origin`, `ledger`, `amended`. Its title, `**What:**` and
`**Fix:**` hold the placeholder `TODO: replace this text.` With `--parked-with <block id>` the line
`**Parked with:** block <block id>. Hold this entry until that block is done or skip.` follows the
`**Fix:**` line, the hold `args --backlog` reads. It prints the id on its first line, and on the second
says to Read the file, to replace the title and each placeholder with the Edit tool and to run `check`
on the file. The appended text goes back through plan-block's parser before the write, and the
entry inherits the file's dominant line ending. A file that is not one fix-mode block of its own name, a
missing required flag, an unknown or repeated flag, a blank or multi-line value, a `--file` that does not
end `.md`, a `--block` or `--parked-with` that is not a kebab slug, which the `WRITER_TITLE` and
`PARKED_WITH` patterns in `plan-edit.mjs` could not read, a `--size` or `--decision` outside the sets
above, and a `--severity` outside the grammar's set each exit 1 with the reason on stderr and write
nothing. `check` exits 0 and prints `ok: <file>`, or exits 1 and lists the file's first grammar error
and each title, `**What:**` or `**Fix:**` line that still starts with the placeholder, with its line
number and entry id. `plan-edit.mjs` holds the placeholder text and that line rule, since `args --backlog`
leaves out a file with such an entry. The prompts keep the content rules, such as what a `**What:**`
holds and the decision rule.

`list` writes nothing and exits 0. It reads each `*.md` file of the folder and prints one line
`<id> (<status>) <file value> <title>` for each entry whose `- file:` path is `--path`, open and
needs-attention entries and those with no status first, then fixed and stale ones. Both paths drop a
trailing `:<line>` or `:<first>-<last>` and take forward slashes with no leading `./`, by `withoutLine`
and `repoPath` of `plan-edit.mjs`, the rule `args --backlog` and `plan-pull.mjs` read a path by. An entry
of category `unfinished` is never listed. After the entry lines it prints one `rule:` line: write no new
entry when an open one already holds what the agent records, and when only a fixed or stale one holds it,
write the entry and name that id in its `**What:**`. With no such entry, or no folder, it prints
`no entry names <path>`. A file that is no backlog file or fails to parse is skipped, and a `note:` line
names it. A missing, unknown or repeated flag, a blank or multi-line value, a `--path` that names no
path and a `--dir` that exists but cannot be read as a folder exit 1 with the reason on stderr.

`closed-by` finds the entry `--entry` names in the folder's files and inserts the line
`**Closed by:** block <id> r<n> of run <runId>. Confirm before the entry is built that the accepted
baseline holds the fix.` after the last line of its `**Fix:**` text, which is the `**Fix:**` line and each
line after it up to the first blank line, heading, line that starts with `**` or end of the file. A fenced
code block in that text counts whole, and a `**Fix:**` line inside a fence is no `**Fix:**` line. The line
takes the file's dominant line ending, and no other byte changes, so the entry keeps its status and
decision. It prints `closed-by: <entry id> in <file>` and exits 0, and an entry that already holds the
line is left as it is. A missing, unknown or repeated flag, a blank or multi-line value, a `--block` that
is not a kebab slug, a `--round` that is not a positive integer, a `--dir` that exists but cannot be read
as a folder, an entry id no file holds, an id two files hold, an entry in a file that is no backlog file
and an entry with no `**Fix:**` line at column 0 each exit 1 with the reason on stderr and write nothing.
The develop prompts pass `--parked-with` and run `closed-by`, so this tool holds the one copy of each
line. `tests/plan-entry.test.mjs` fails when `PARKED_WITH` of `plan-edit.mjs` no longer reads the hold
line or the closed-by line changes its wording.

## risk-check.mjs

```bash
node tools/risk-check.mjs <risk file> --repo <repo> --snapshot <tree id> [--base <tree id>]
```

For a missing file the tool prints its exported `FORMAT`, the one copy of the format, then a skeleton
that holds the `--snapshot` id and one `TODO:` slot per part, and exits 1. It writes no file, since an
agent's Write tool may refuse to replace a file the agent has not read, so the agent writes the file from
the skeleton. A written file is checked. It
starts with `Snapshot: <tree id>`, which must equal `--snapshot`. Then come one `## <path>:<line>` section
per change, each holding one `- <question>: <answer>` line for each of `RISK_KEYS` (`Systems`, `Paths`,
`Critical code`, `Assumptions`), where an answer is `no`, `no: <note>` or `yes: <evidence>`. Last comes a
`## Sweep` section of search blocks. A block is `search: <text>`, `scope: <pathspec> ...` and one hit line
per hit, `- <path>:<line> updated|unaffected: <reason>`, or `- <path> (<n> hits) updated|unaffected:
<reason>` for every hit in one file. That form fits a generated file the gate checks, and a file whose
every hit is unaffected for the one reason the line gives, such as its own constant of the same name. A
`word: <name>` line may take the place of the `search:` line, where `<name>` holds only letters, digits
and `_`. A scope may hold a git exclude pathspec, such as
`:!<path>`, for a generated file, and each file it leaves out takes, for itself or a folder holding it,
`- <path> (0 hits) unaffected: <reason>`, whose reason names the command that proves the file matches its
source. A round that changed nothing holds only the Snapshot line and `No changes.`. The tool reruns each
search with `git grep -F --untracked` in the repo's working tree, and a `word:` search with `-w` too, so a
longer name that holds it is no hit. It trims spaces and tabs at both ends of the text, then greps for it
as written and as a `'`, `"` or backtick source string escapes it, since a plain grep misses `block\'s`.
It reports as an error each format break, each
skeleton slot left in place, a Snapshot line that differs from `--snapshot`, a scope that names no file, a
listed hit the search does not find, a hit listed twice, a hit count that differs, a file an exclude pathspec
leaves out that no 0-hit line names, itself or by a folder, and a reason left as `<reason>`. It prints each
hit the file leaves out as a `left out:` line with its text, and under it the sweep line `- <path>:<line>
updated|unaffected: <reason>` to copy into the search block. A line copied as printed fails the check. More
than ten hits that one search leaves out in one file print as one `left out:` line for that file, which holds
the sweep line `- <path> (<n> hits) updated|unaffected: <reason>` with every hit there counted. Exit 0
prints `ok: <file>`, and exit 1
prints the problem count and each problem, then `FORMAT` when a problem is a format error or a Snapshot line
that differs. Both end `low risk: yes|no` once every answer parses, `yes` only when every answer is `no`.
`--base` names the tree the round's diff starts from. Once the file has no format error and holds a change
section, the tool reads `git diff -U0 <base> <snapshot>`. A changed name is a token of the diff's removed
lines that no added line holds and that is shaped like a code name. Such a token holds only letters, digits
and `_`, starts with a letter or `_`, and holds an `_` between two letters or digits or a lowercase
letter before an uppercase one, such as `PLUGIN_ROOT` or `installedSiblings`. A one-word name and an English
word fall outside. A reader is a line of the `--snapshot` tree that holds the name as a whole word. A search
covers a name when its text is the name and its rerun finds each reader, or its scope leaves the reader's file
out through an exclude pathspec and a 0-hit line records it. Each changed name with a reader and
no covering search prints as `uncovered: <name> is held outside the round's hunks by <path>:<line> and <n>
other line(s), ...` before the low-risk line. After the last of them the tool prints one `note:` line, held in
`UNCOVERED_NOTE`, which holds the rule that a name the round removed or renamed takes a search with
scope `.` and one the round only stopped using takes none. Neither line is a problem, so neither changes the
exit code nor the `ok:` line, and the prompts say how an agent judges it. Under the same condition the tool
reads each added line of the diff, which it runs with `-c core.quotePath=false` and `--dst-prefix=b/`. An
invisible character is a code point of Unicode category Cc, Cf, Zl or Zp, other than a tab, a CR that ends
an added line and a byte order mark that opens line 1 of a file. Each file with an added line that holds one
prints, after the `uncovered:` lines and their note, as `invisible: <path>:<line> holds U+2028, U+200B`,
with the first such line's number in the new file and its distinct characters, and `, and <n> other added
line(s) of the file hold such a character` at its end when other such lines exist. After the last of them
the tool prints one `note:` line, held in `INVISIBLE_NOTE`, which says to keep the character only when the
change means it and to write its escape otherwise. These lines are no problem either, and they print also
when the diff holds no changed name. Any run with `--base` also prints, after those lines, an `untracked:`
line for each file, or folder with no tracked file, that git neither tracks nor ignores, which is a new file
to mark with `git add -N`, a stray file to remove or build output a gate regenerates. That line changes
neither the exit code nor the `low risk:` line. A `## Sweep` heading with no search
block is a problem, except with `--base` when the round's diff holds no removed name with a reader. The tool
checks only the names its diff finds, so a changed message or a name changed in place still needs the
developer's own search. A usage error, a `--snapshot` or
`--base` the repo holds no tree for, a `--repo` outside git and a failed git call exit 2 on stderr and write
nothing. A test compares `RISK_KEYS` with the question names develop's `RISK_QUESTIONS`
renders, and `SNAPSHOT_LINE`, `SWEEP_HEADING` and `NO_CHANGES` with develop's own copies. It also checks
that `UNCOVERED_NOTE` and the `uncovered:` sentence of develop's `sweepCheck` hold the same two clauses, and
that the note and develop's Develop phase detail give a removed or renamed name the same scope `.`. The
prompts keep the content rules, such as which names a sweep searches and what makes an answer yes.

## gen-flows.mjs

```bash
node tools/gen-flows.mjs              # regenerate every map
node tools/gen-flows.mjs develop      # one
node tools/gen-flows.mjs --check      # write nothing; exit 1 naming stale files (what the suite runs)
node tools/gen-flows.mjs develop --json   # the intermediate graph, for rendering elsewhere
```

**Its header comment is the contract** — spec shape, terminal identity, and every graph-derivation rule.
Read it before writing or changing a scenario table. The short version: node identity, concurrency,
loops, loop bounds and unit boundaries are all *derived* from a trace; only each scenario's `when` string
is authored.

Output is byte-stable (no timestamps), so `--check` is a meaningful gate. Edit an engine
and you must regenerate, or `node tests/run.mjs` goes red. A map cites each throw site's line number, so an
edit that only moves lines stales it too.

It is also **dash-free**: `dedash` flattens the finished document to ASCII hyphens (em, en and horizontal
bar) because the maps are published on a user-facing site. Presentation only, applied once at the end of
`generate()` — engine prose, `--json` and terminal identity keep the real characters, and the substitution
is 1:1 so no label changes width. `tests/flow-coverage.test.mjs` asserts it over every spec.

## render-flows.mjs

```bash
node tools/render-flows.mjs           # measure all, report overlaps, exit 1 if any
node tools/render-flows.mjs --png     # also write PNGs to tools/.cache/render/
```

Drives the Chrome already on the machine via `--dump-dom` — no puppeteer, no playwright. Mermaid does no
collision avoidance on edge labels, and that failure is invisible to every text assertion, so this
measures the real bounding boxes instead of guessing.

**Deliberately not part of `node tests/run.mjs`**: it needs a browser and, once, the network, and the
suite has to stay runnable anywhere. Run it by hand after anything that affects layout. Raise the spacing
constants in `gen-flows.mjs` before shortening label text — room is free, dropped information is not.

## The gates these feed

- `tests/flows.test.mjs` — the emitter's own rules (determinism, concurrency, loop counts, escaping).
- `tests/flow-coverage.test.mjs` — every role, throw site and terminal state reached by some scenario,
  `meta.phases` agreement, and map freshness.
- `tests/returns.test.mjs` — every returning scenario's `out` against the return fields every engine shares.
- `tests/scenario-returns.test.mjs` — every scripted return against the schema of its agent call, through
  dwfb's `simulate`.

Full working notes, including what the coverage gate structurally *cannot* see, are in
[`../tests/CLAUDE.md`](../tests/CLAUDE.md) §7.
