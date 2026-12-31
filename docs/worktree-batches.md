# Worktree batches and single changes

One checkout cannot host two engine runs at once: they share a working tree, so their unstaged
diffs — the exact thing every blind reviewer is handed — bleed into each other. A **batch** gives
each parallel chain its own git worktree, so isolation comes from *placement*, not instruction.
`tools/wt.mjs` is the whole mechanism: a deterministic operator-invoked script, no agents, no
engine changes — a worktree is just a different absolute path to pass as `target.repo`.

This design is option E-c of the decide run `worktree-parallelism-1` (2026-07-29). That run measured
the batch rules, such as the hook bytes, the exit codes and the lock liveness. This file and the
`tools/wt.mjs` header cite each measurement by its label, such as M25. This file is the one playbook,
so guides link to it and do not copy it.

## The shape

```
--base (your branch, e.g. main)
  └─ aipg/int-<batch>          integration branch, cut at init           worktree aipg-int-<batch>
       ├─ aipg/<batch>/<a>     chain branch, cut at prep                 worktree aipg-<a>
       ├─ aipg/<batch>/<b>     chain branch, cut at prep                 worktree aipg-<b>
       └─ …
```

`init` creates the integration worktree in the project folder `<root>/<project>/`, outside the checkout, and `prep`
creates each chain beside it. `<root>`, the worktree root folder, is `$AIPG_WT_ROOT` when that variable is set, else
`aipg-wt` at the root of the main worktree's real path on Windows, such as `E:\`, and `aipg-wt` in the home folder on
every other platform. `<project>` is the name `project-settings.mjs backlog` gives the repo's backlog folder. `init`
creates both folders when missing, and it never edits `info/exclude` or a `.gitignore`. `--dir` names another parent
folder instead, given once to `init`. A project whose files reference a path outside the checkout by a relative path
passes `--dir <the checkout's parent folder>`, since that path resolves only from a worktree beside the checkout.
`clean` removes the project folder once it holds no entry, and then a derived worktree root folder that holds none.
No path is stored: every verb rediscovers paths from `git worktree list --porcelain`, and one batch is active per repo
at a time.

`clean --batch` keeps `aipg/int-<batch>`, and an `init` of the same batch name re-uses that branch, so a batch can
continue. It cuts no new branch, and its stderr names the branch and its commit. When `--base` is given and the kept
branch lacks that commit, `init` exits 40 before it makes a worktree. Once the branch's work is merged or not needed,
delete the branch and run `init` again. To continue the batch, leave out `--base`.

## The lifecycle

```
1  init  --repo <abs> --batch <name> [--base <branch>] [--dir <abs>]   once, before any fan-out
2  prep  --repo <abs> --batch <name> --key <chain> [--provision "<cmd>"]   once per chain (concurrent-safe)
3  run the engine, one run per chain, target.repo = the path prep printed
4  land  --repo <abs> --batch <name> --key <chain> --gate "<cmd>" [--scope-file <p>] [--wait-ms N] [--stale-ms N]
5  clean --repo <abs> --key <chain> [--state-dir <abs>]...    after that chain landed
6  clean --repo <abs> --batch <name> [--state-dir <abs>]...   after ALL chains landed and were cleaned
7  you merge aipg/int-<batch> where you want it (PR branch, develop, main) — and you commit
```

stdout carries exactly one value — the worktree path the verb acted on — so
`target=$(node tools/wt.mjs prep …)` is safe; everything human-readable goes to stderr.

At stage 3, each engine run is ordinary, except that `git stash` is refused (see `refs/stash`
below): same workflow, same args, only `target.repo` differs, and for an engine that takes a `launchDir`
the folder that each chain's pre-launch command reserves in its own stateDir, such as develop's
`plan-edit.mjs args --reserve <its stateDir>` or audit's `launch.mjs reserve <its stateDir> --keep issues`
(`--keep proposals` for kind enhancements). `root` stays shared, so all runs of the batch report into the
same runs/ area under distinct runIds.

At stage 4, `land` commits the chain's staged work, merges the integration branch into the chain, runs the gate in the
chain worktree and merges the gated commit into the integration branch. It gates every chain it merges, the first of a
batch too, since the chain may hold work from another branch that its own run never gated. The sync merge turns off
directory rename detection, as the rebase of `close` does. `land` exits 40 and leaves the integration branch where it
was in cases such as these:

- the gate moved the chain branch, switched the worktree off it, or left changes in the worktree. Commit a change
  that belongs to the work, such as a formatter's edit,
- the sync merge or the landing merge would overwrite an ignored file in the worktree it runs in, or an edit
  there that an `assume-unchanged` mark hides from `git status`. The abort of a sync merge that conflicts would
  overwrite or delete such a file too,
- git cannot list the paths the sync merge writes, which needs git 2.38 or later, and the chain worktree holds such a
  file at a path the integration branch changed, or such an edit at the new path of a file the chain renamed and the
  integration branch changed. With neither, `land` names on stderr the files the merge may still overwrite, and
  merges. The abort of a conflict can then delete or overwrite one, such as an ignored file at the old path of a file
  both branches renamed, or one named as git names a displaced file, such as `foo~HEAD`,
- one of those merges stopped with no conflicted file, such as on a failed `pre-merge-commit` hook,
- the sync merge left uncommitted changes in the worktree, such as files a hook wrote,
- the chain or integration worktree was switched off its branch while `land` waited for the lock or ran the gate.

It also exits 40 when the integration branch does not hold the work after the landing merge, such as when a hook moved
that branch, and when something outside the lock moved that branch right before the merge. That merge then stands and
combines the move with the work, which no gate judged. Run the gate in the integration worktree, since a second `land`
has nothing to land.

## Removal

`clean` moves a worktree folder to the operating system's trash through `tools/trash.mjs` and then
runs `git worktree prune`. It never runs `git worktree remove`, since that deletes the folder and its
ignored files permanently. Ignored files go to the trash with the folder. The stderr of `clean` names
the trash location and the number of ignored files.

`clean` exits 40 and changes nothing when the worktree:

- is off its branch, on a detached HEAD or on any other branch. `clean` finds it by the branch `prep`
  recorded in its git directory, also once that branch was renamed or deleted, or by its folder name.
  `clean --batch` refuses too, since the shared hook still guards it. So does a `clean` of the branch that worktree has
  checked out. `clean --batch` finds the integration worktree by its folder name, also once its branch was renamed or
  deleted,
- is the main worktree of the repo, whose `.git` holds the repository itself,
- is locked,
- has a folder at its path whose `.git` file does not point at the worktree's git directory, such
  as another repository moved there,
- holds modified, staged or untracked files,
- has a merge, cherry-pick, revert, rebase, am or bisect in progress,
- holds submodule git directories in its git directory, which `git worktree prune` would delete
  outside the trash,
- holds the working directory of the process that runs `clean`,
- holds the `--repo` path, since the prune after the move runs there,
- holds another registered worktree, whose registration the prune after the move would drop.

A rebase or bisect detaches HEAD. So `clean` finds that worktree by the branch the operation records,
as git does, and `clean --batch` counts it as a chain still registered.

The trash can also refuse the move or fail to confirm it. On Windows, when the trash refuses a tree
that holds a path too long for the volume's Recycle Bin, `clean` and `close` move the worktree once
with `git worktree move` to a shorter path and trash it there. Any other refusal, an unknown outcome,
a worktree with no shorter path, a failed move or a refusal at the shorter path is exit 40 and prunes
nothing. A refusal names its cause and the action that clears it. A tree still too long at the shorter
path clears when a deep ignored folder, such as a dependency folder, moves out of it, and a shorter
`--dir` to `open` or `init` keeps later worktrees short. A folder that a process holds, such as the
working directory of a test runner or a dev server, clears when that process ends. A delete denied by
a file held open without delete sharing, or by the folder's permissions, clears when the process that
holds the file ends or the right to delete is restored. A tree that holds an entry named `nul` clears
when that entry is renamed through its `\\?\` path. Clear the cause, then run the same command
again. Removing the folder another way deletes it permanently and is the user's decision. After it,
run `git worktree prune`, then the same command again.
A worktree still registered after the prune is exit 40, and its folder has already left its path.
Check its entry in `git worktree list --porcelain`, then run `clean` again. A registered worktree
whose folder is gone is pruned. When it is also locked, run `git worktree unlock` first. To discard
unlanded work, run the trash and prune commands that the refusal of `clean` prints. They also trash
any submodule git directories.

`clean` and `close` take `--state-dir <abs>`, which may repeat. Pass the state dir of each develop run
that used the worktree, `<root>/runs/<runId>` unless the launch set the `stateDir` arg. Once the verb has
done everything else, it moves the `scratch` folder directly inside each state dir to the trash, so a
run's scratch folder lasts as long as its worktree. It changes no other entry of the state dir. A state
dir with no `scratch` folder is skipped, and a relative one is a usage error that changes nothing. A
refused or unconfirmed scratch trash is exit 40 and names its cause and the action that clears it, as
for a worktree. For a path too long for the Recycle Bin, that action is a move of the folder to a
shorter path and a trash of it there. For a `scratch` link, it is the removal of the link itself, which
leaves the folder it points to in place. A scratch path that cannot be read is exit 40 too, naming the
error. Running the same command again finishes the scratch trash and runs no second gate.

## One change in its own worktree

`open` and `close` build one change in its own worktree, with no batch. Every develop run builds this
way, with its `runId` as the name (`workflows/develop/CLAUDE.md` §2 steps 4 and 6).

```
1  open  --repo <abs> --name <name> [--base <branch>] [--dir <abs>] [--provision "<cmd>"]
2  run the engine, target.repo = the path open printed. Commit delivery commits each accepted block
   there, and stage delivery leaves it staged
3  close --repo <abs> --name <name> [--into <branch>] --gate "<cmd>" [--stage] [--state-dir <abs>]...
4  run the full suite in the main checkout (see "untracked files" below)
```

`open` cuts `aipg/<name>` from the `--base` branch and checks it out in a worktree in the project folder, as `init`
does. With `--base` omitted, it cuts from the current branch. It records that branch in the
config of `aipg/<name>`, and `close` lands on it when `--into` is omitted. `--dir` names another parent
folder, as the develop guide's §2 step 4 says. `close` removes the project folder once it holds no entry, and then a
derived worktree root folder that holds none. `--provision` runs as it does for `prep`. When it changes
`core.hooksPath` so that git no longer finds the hook of a batch whose integration worktree is registered, on its
branch or off it, `open` exits 40 and keeps the worktree. Its stderr names the batch, both values and how to restore
the old one. `open` finds an integration worktree that is off its branch by its folder name. Since the hook and the land
lock guard the chains of a batch, `open` installs no hook and `close` takes no lock. A branch that already exists is
refused. So is a name that starts with `int-` in any case, since `aipg/int-<x>` is the integration branch of batch
`<x>`. When git creates the worktree and then exits nonzero, as it does on a failed post-checkout hook, `open` exits 40
and keeps the worktree. Its stderr relays git's output and names the commands that remove the worktree. `prep` does the
same, and also names the way on when `clean` refuses the files that hook left. `init` names a rerun of `init`, which
re-uses the worktree.

`close --into` runs these steps in order:

0. With `--stage`, it commits the staged work in the worktree to `aipg/<name>` as one carrier commit,
   named `<name>: accepted`, so the rebase and the gate judge it as a commit. The carrier runs no
   commit hook, since only its change reaches the user. Work no acceptance staged is refused.
1. When the `--into` branch has a commit `aipg/<name>` lacks, it rebases `aipg/<name>` onto it. A conflict
   aborts the rebase and exits 20 with `aipg/<name>` back at its old tip. A rebase that stops with no
   conflicted file, such as on a commit that fails to sign, is aborted the same way and exits 40. The
   rebase turns off directory rename detection. So a file that `aipg/<name>` adds to a directory the
   `--into` branch renamed stays at the path the branch gave it.
2. It runs the gate in the worktree on the exact commit the `--into` branch will point at. A red gate
   exits 30.
3. It moves the `--into` branch to that commit by fast-forward only. With `--stage`, it instead applies
   the change from the `--into` branch to that commit to the index and files of the worktree that has
   the `--into` branch checked out, and the branch stays where it is. When the `--into` branch moved
   during the gate, it exits 20. The worktree that takes the landing may hold the user's own
   uncommitted work, and only a change at a path the landing writes is refused.
4. It verifies the move or the staged change, then removes the worktree as `clean` does and deletes
   `aipg/<name>`.

A refusal before the rebase changes nothing. Each later stop keeps the steps already done, such as a
rebased `aipg/<name>`, a moved `--into` branch or a worktree in the trash. Running `close` again
finishes the steps left. It runs no second gate on a commit it already merged, or with `--stage` on
a commit whose change it already staged while the `--into` branch stayed where it was. `close` exits
40 in cases such as these:

- the `--into` branch is the integration or chain branch of a batch, which only `land` moves, under
  its lock,
- the `--into` branch is a symbolic ref, or is checked out in more than one worktree, since a
  fast-forward updates the files of only the worktree it runs in,
- the worktree that has the `--into` branch checked out has lost its folder, or its folder holds
  another repository,
- the worktree fails a check of `clean`, such as the one for unlanded work,
- the worktree `open` made is off `aipg/<name>`, such as on a detached HEAD,
- the worktree that has `aipg/<name>` checked out belongs to another branch, such as an integration or chain
  worktree or the worktree of another change,
- the `--into` branch is checked out in a worktree that has staged or modified tracked files at a path
  the landing writes, an untracked file in the way of the landing, an ignored file in the way of the
  staged work, or an unfinished operation, such as a rebase of the `--into` branch itself,
- `--stage` finds no worktree with the `--into` branch checked out, or work beside the staged work
  that no acceptance staged,
- `--into` is omitted and `open` recorded no base for `aipg/<name>`,
- the rebase would drop a merge commit of `aipg/<name>` and any change made only in that merge,
- the rebase or the fast-forward would overwrite an ignored file, which git deletes without a word,
- an ignored file sits at the old path of a file both branches renamed, where the abort of a rebase that conflicts
  deletes it. `close` also refuses over one at a path both branches only deleted, which the abort keeps. It does not
  check the name git gives a displaced file, such as `foo~HEAD`, and the abort may delete an ignored file there,
- the rebase would run over an edit in the worktree that an `assume-unchanged` mark hides from `git status`, at any
  path, since the abort of a rebase that stops replaces each such edit,
- git refused the rebase, such as over an edit that a `skip-worktree` mark hides from `git status`, or the
  fast-forward, such as over an edit that a `skip-worktree` or `assume-unchanged` mark hides. The stderr of `close`
  relays git's output, which names the file,
- the rebase left uncommitted changes in the worktree, such as files a hook wrote,
- the gate moved `aipg/<name>`, switched the worktree off it, or left changes in the worktree.

`close --discard` moves the worktree to the trash with its uncommitted work and any unfinished
operation, and keeps `aipg/<name>`. Its stderr lists that work and operation, the branch tip, and the
command that deletes the branch. For a rebase or bisect, it also names the detached HEAD, which
reaches any commit made during the operation. Every other refusal of `clean` still applies, and so
does the refusal of a worktree off `aipg/<name>` or one that belongs to another branch.

On a file system that folds case, `open` and `close` refuse a `--name`, `--base` or `--into` that
matches a branch only in another case. `close` also refuses an `--into` branch that a worktree has
checked out under a name in another case.

## Exit codes — the contract the orchestrator branches on

| Code | Meaning | Orchestrator's move |
|---|---|---|
| 0 | success | continue |
| 10 | nothing to land (no accepted work, branch already contained) | move on — not an error |
| 20 | sync merge conflicted, aborted, or something moved the integration branch outside the lock and nothing was merged; branch keeps its work, integration untouched. For `close`, the rebase conflicted and was aborted, or the `--into` branch moved | human or fix run resolves on the branch. After a moved integration branch, run `land` again, and after a moved `--into` branch, run `close` again |
| 30 | gate red on the SYNCED state; the chain branch keeps that state, integration untouched. For `close`, the gate was red on the commit the `--into` branch would point at | fix run against the branch |
| 40 | unsafe / precondition, one-line reason names what to do | do that, re-run the verb |
| 75 | lock held by another land, or lost mid-gate before merging | the ONLY code to retry |
| 1 | unexpected (bad argv, bad --repo, git missing) | read stderr |

## Sequential vs parallel vs dependent

- **Sequential** work is one engine run's `plans` array — it never needs a batch.
- **Parallel** work is N engine runs, one per prepped chain worktree.
- **Dependent** work is phases: land and clean phase 1's chains, then `prep` phase 2's — its
  branches cut from integration then *contain* phase 1's landed work.

## Scope files — lenient by design

`--scope-file` (path globs, one per line — the chain's declared Files) makes `land` print one
WARNING per out-of-scope file. Warnings never change the exit code: deliberate minor overlap (a
shared config, two endpoints in one controller) is expected to auto-merge, and the merge (20) +
gate (30) stay the arbiters. No fatal mode in v1.

## The two shared things worktrees do NOT isolate

- **`refs/stash`** — one stack for every worktree of a repo, so a stash in one chain can `pop`
  into a sibling's tree and its blind reviewer's diff (measured, M25). `init` installs a
  `reference-transaction` hook refusing `refs/stash` updates from inside `aipg-*` worktrees, and
  `prep` proves the hook live in each fresh worktree before any agent runs there. It proves it again after
  `--provision`, which can change `core.hooksPath` for every worktree of the repo, as husky's install does. Your own
  `git stash` outside `aipg-*` worktrees is untouched. The hook's bytes are load-bearing
  (M19/M20/M31). Do not edit them. Inside a chain worktree, `git stash` is refused. Set an
  interrupted block's unreviewed work aside with develop's save-and-clear
  (`workflows/develop/CLAUDE.md` §4), which never uses the stash. Never follow the
  hook's `git add -A` advice for work no reviewer passed.
- **The integration branch** — two lands merging into it at once is the one step that cannot
  overlap. `land` serializes on `<git-common-dir>/aipg-land.lock`, held across sync+gate+merge.
  Liveness is a **heartbeat, not an age**: the holder rewrites the lock at each step boundary, so
  a progressing land never goes stale however long it runs. The gate is the one stretch with no
  beat inside it — if it outruns `--stale-ms` (default 20 min) a waiter may take over, and the
  loser then *refuses to merge* and exits 75 (retry) rather than writing unguarded. Set
  `--stale-ms` above your slowest gate to avoid ever hitting that path.

## One divergence to know: untracked files

A fresh worktree carries only TRACKED files — nothing gitignored or untracked crosses over. A gate
that scans the tree (a cache dir, a downloaded artifact, a stray fixture) can therefore pass in every
chain worktree and still fail in the main checkout after the merge (measured: batch h2's control-byte
scan vs `tools/.cache`). Always run the full suite in the main checkout after merging the integration
branch or after `close`. That run is part of the merge, not optional.

## What commits, and who

`land` and `close` are the only verbs that write commits, all on `aipg/*` branches and all
deterministic. `land` writes the index-only accept commit, the sync merge and the landing merge.
Nothing else in a batch touches your branches, and the merge of `aipg/int-<batch>` into anything of
yours is stage 7, done by you. `close --stage` writes one carrier commit
of the staged work on `aipg/<name>`. The rebase of `close` rewrites the `aipg/<name>` commits and adds
no change of its own. Since the `--into` branch moves only by fast-forward, or not at all with
`--stage`, every change that reaches it is one you committed, an accepted block that develop's commit
delivery, which you chose, committed, or a landing fix the operator made and named to you.
