// tools/wt.mjs: the worktree lifecycle for running several AIPG chains in parallel as a batch, or for
// building one change in its own worktree.
//
// Why this exists. Two engine runs in ONE checkout share a working tree, so their unstaged diffs — the
// exact thing every blind reviewer is handed — bleed into each other. Giving each chain its own git
// worktree fixes that by PLACEMENT rather than by instruction, and costs the engines nothing: a worktree
// is just a different absolute path to pass as `target.repo`. No engine, no agent, no harness is
// involved here; this is a deterministic script the operator runs around the runs.
//
//   init  --repo <abs> --batch <name> [--base <branch>] [--dir <abs>]     once, BEFORE any fan-out
//   prep  --repo <abs> --batch <name> --key <chain> [--provision "<cmd>"] once per chain, concurrent-safe
//   land  --repo <abs> --batch <name> --key <chain> --gate "<cmd>"        once per chain, SERIALIZED
//   clean --repo <abs> --key <chain> [--state-dir <abs>]...               after that chain has landed
//   clean --repo <abs> --batch <name> [--state-dir <abs>]...              after the batch has landed
//   open  --repo <abs> --name <n> [--base <branch>] [--dir <abs>] [--provision "<cmd>"]   one change, no batch
//   close --repo <abs> --name <n> [--into <branch>] --gate "<cmd>" [--stage] [--state-dir <abs>]...   merge or stage that change, then remove it
//   close --repo <abs> --name <n> --discard [--state-dir <abs>]...        trash that change unmerged
//
// `--state-dir`, which may repeat, names the state dir of an engine run that used the worktree. Once `clean` or
// `close` has done everything else, it moves the `scratch` folder directly inside each state dir to the trash, so a
// develop run's scratch folder lasts as long as its worktree. It changes no other entry of the state dir. A state dir
// with no `scratch` folder is skipped, and a relative one is a usage error that changes nothing. A refused or unknown
// scratch trash, or a scratch path that cannot be read, exits 40 as a worktree trash does, and the same command run
// again finishes it (see `trashScratch`).
//
// With no --dir, `init` and `open` put each worktree in the project folder `<root>/<project>/`, outside the repo's
// checkouts, and create both folders when missing. `<root>`, the worktree root folder, is `$AIPG_WT_ROOT` when that
// variable is set, else `aipg-wt` at the root of the main worktree's real path on Windows, such as `E:\` or
// `\\server\share\`, and `aipg-wt` in the home folder on every other platform. A bare repository's own path stands in
// for its main worktree. A derived `<root>` inside one of the repo's checkouts, such as a checkout at the home folder,
// exits 40 and names `AIPG_WT_ROOT`. `<project>` is the name `project-settings.mjs backlog` gives the repo's backlog folder. `--dir` names another parent
// folder instead, which the tool neither adds a project folder to nor removes. Once `clean` or `close` has trashed and
// pruned a worktree that sat directly in the project folder, or at a short path a long path move gave it directly in
// the worktree root folder, it removes the project folder when it holds no entry, and then a derived worktree root
// folder when it holds no entry (see `removeEmptyFolders`). AIPG_WT_ROOT_RULE=home forces the home folder rule on any
// platform, so tests derive the worktree root folder inside a temporary home folder.
//
// "after it has landed" is a precondition `clean` enforces. `clean` moves the worktree folder to the operating system's
// trash through tools/trash.mjs and then runs `git worktree prune`. It never runs `git worktree remove`, which deletes
// the folder and every ignored file in it. When the trash refuses the folder for a path too long for the volume's
// Recycle Bin, `clean` and `close` move the worktree once with `git worktree move` to a shorter path, a folder named
// `aipg-_` and six characters in the worktree root folder, or in the worktree's own parent folder when `open` would
// refuse that root or it lies under another path root, and trash it there. A refusal there exits 40 with the worktree
// at that path, and the same command run again trashes it there with no second move (see `trashWorktree`). `clean`
// refuses with exit 40 and changes nothing when the worktree is the repo's main worktree, is locked, has a folder at
// its path whose `.git` file does not point at its git directory, holds modified, staged or untracked files, has a
// merge, cherry-pick, revert, rebase, am or bisect in progress, has submodule git directories in its git directory, or
// holds the working directory of the process that runs it or the `--repo` path (see `checkRemovable`). A rebase or
// bisect detaches HEAD, so `clean` finds that worktree by the branch the operation records, as git does (see
// `worktreesForClean`). A worktree that a plain detached HEAD or a switch took off its branch is found by the
// branch `prep` recorded in its git directory, or by its folder name, and refused (see `refuseStrayChain`). So is one
// that has the branch being cleaned checked out but belongs to another (see `refuseBorrowed`).
// `clean --batch`, which also removes the shared hook, is refused while any chain worktree of that batch
// is still registered (see `cleanBatch`).
//
// `open` and `close` build one change in its own worktree on `aipg/<n>`. They install no hook and take no
// lock, since both guard the sibling chains of a batch and a single change has none. So `close` refuses an
// `--into` that is a batch's integration or chain branch, which only `land` moves. `open` records the branch it
// cut from in the branch's config, and `close` takes that branch when `--into` is omitted. `close --into` rebases
// `aipg/<n>` onto `<into>` when `<into>` has a commit it lacks, gates the exact commit `<into>` will point at,
// moves `<into>` to it only by fast-forward, and verifies the move. With `--stage` it first commits the worktree's
// staged work as one carrier commit, and after the gate it stages the change in the worktree that has `<into>`
// checked out instead of moving `<into>`. That worktree may hold other uncommitted work, and only a change at a
// path the landing writes is refused. Only then does it remove the worktree the way `clean` does and delete
// `aipg/<n>`. A refusal before the rebase changes nothing. Each later stop keeps the steps already done, such as
// a rebased `aipg/<n>`, a moved `<into>` or a worktree in the trash. Running close again finishes the steps left
// (see `closeInto`). It runs no second gate on a commit it already merged, or with `--stage` on a commit whose
// change it already staged while `<into>` stayed where it was. `close --discard` trashes the worktree with its
// uncommitted work and keeps the branch.
//
// Every M-number in this file is a measurement label of the decide run `worktree-parallelism-1`
// (2026-07-29).
//
// The one thing worktrees do NOT isolate is `refs/stash`. It is a single stack shared by every worktree
// of a repo, so a `stash push` in one chain and a `stash pop` in another injects a sibling's work into
// that chain's tree AND into its accepted index (measured: M25). `init` therefore installs a
// `reference-transaction` hook that refuses `refs/stash` updates from inside an `aipg-*` worktree, and
// `prep` PROVES the hook is live in each fresh worktree before any agent runs there (M30), and again after a
// provision, which can switch the hook off for every worktree of the repo. The hook's
// bytes below are load-bearing and measured — the obvious three-line version exits 1 on every ref
// transaction and bricks every commit and merge in a linked worktree (M19/M20), and the `aipg-*` scoping
// is what leaves the user's own `git stash` working everywhere else (M31). Do not "improve" it.
//
// PATHS ARE NEVER STORED. Every verb rediscovers them from `git worktree list --porcelain`: the
// integration worktree is the entry on `aipg/int-<batch>`, a chain worktree the entry on
// `aipg/<batch>/<chain>`. That is what lets a non-default `--dir`, given only to `init`, be found by
// every later verb — and what makes "another batch is already active" answerable without a state file.
//
// LANDING IS SERIALIZED BY ONE REPO-GLOBAL LOCK FILE, `<git-common-dir>/aipg-land.lock`. Fan-out is the
// point of this tool, but two lands merging into the same integration branch at once is the one step that
// cannot overlap — so `land` holds that lock across sync+gate+merge and releases it on every exit path.
// The path is shared knowledge between `land` (creates it) and `clean --batch` (may remove a stale one);
// nothing else may touch it.
//
// LIVENESS IS A HEARTBEAT, NOT AN AGE. The holder rewrites the lock at every land step boundary — after
// COMMIT, after SYNC, after GATE — refreshing `heartbeatAt`, and staleness is measured from THAT alone.
// `startedAt` only identifies the holder and dates the takeover message. Measured against a start time,
// a land whose gate is a real test suite goes "stale" for no reason other than having taken a while, and
// a second land then steals the lock out from under a holder that is mid-merge. A progressing land is
// never stale, however long it runs; a wedged one still is.
//
// A heartbeat at a BOUNDARY still leaves one stretch a takeover can land inside — the gate, which is a
// whole test suite and the longest thing here. So the step that writes to the shared integration worktree
// RE-READS the lock immediately before it and refuses to merge on a lock this land no longer holds
// (exit 75). Detecting the loss on the way out, after the merge, is not a serialization guarantee.
//
// `land` and `close` are the only verbs that WRITE commits, all on `aipg/*` branches and all by this deterministic
// script. `land` writes an index-only accept commit of the chain's accepted work, a sync merge, and the landing
// merge. `close --stage` writes one carrier commit of the staged work on `aipg/<n>`. `close`'s rebase rewrites the
// `aipg/<n>` commits onto `<into>` and adds no change of its own, and `<into>` moves only by fast-forward, or not at all
// with `--stage`. So every change that reaches the user's own branches is one the user committed, an accepted block that
// the commit delivery the user chose committed, or a landing fix the operator made and named.
//
// stdout carries ONE value: the worktree path the verb acted on (prep's and open's is the `target.repo` an
// engine run is handed; land's is the integration worktree; close's is the worktree it removed). Everything a
// human reads goes to stderr, so `target=$(node wt.mjs prep …)` is safe.
//
// Exit codes are the contract an orchestrator branches on:
//   0   success
//   10  nothing to land — the chain accepted no work AND its branch is already contained in the
//       integration branch. NOT an error; the orchestrator moves on.
//   20  conflict — the sync merge conflicted and was aborted. The branch keeps its work, integration is
//       untouched. A human or a fix run resolves it on the branch. Also an integration branch that something
//       moved outside the lock while a land ran, with nothing merged, which a second land syncs. For close: its rebase conflicted and was
//       aborted with `aipg/<n>` back at its old tip, or `<into>` moved before the fast-forward. `<into>` is
//       untouched either way.
//   30  integration-red — the gate failed on the SYNCED state. The branch keeps that combined state, which a
//       fix run must address, and integration is untouched. For
//       close: the gate failed on the commit `<into>` would point at, and `<into>` is untouched.
//   40  unsafe / precondition — foreign hook, a relative core.hooksPath, no init, another batch active,
//       hook self-test failed or never exercised, provision red or one that switched the hook off, an init whose
//       kept integration branch lacks the --base commit, a worktree being cleaned that is off its branch, is the
//       main worktree, is locked, has another folder at its path or holds unlanded work, an unfinished
//       operation, submodule git directories, the caller's working directory or the --repo path, a trash
//       move that was refused or could not be confirmed, a `git worktree move` after a long path refusal that
//       failed, whose destination folder cannot be created or read, or that put the worktree inside a folder
//       another process made at its destination, a --state-dir scratch path that cannot be read, a
//       worktree still registered after the prune, a batch cleaned while its chains are still registered, an
//       empty index over a dirty tree, unaccepted work left beside a committed accept, a land whose sync or
//       landing merge git refused up front, stopped with no conflicted file or would overwrite ignored files
//       or edits that an assume-unchanged mark hides, or whose written paths git could not list beside such a file
//       at a path the integration branch changed,
//       whose sync merge left uncommitted changes, whose gate changed the tree it judged, whose chain or
//       integration worktree was switched off its branch while it ran, or whose landing merge left the integration
//       branch without the work or combined it with a move of that branch no gate judged, a command killed for flooding its output buffer, an init, prep or open whose
//       worktree git created and then exited nonzero, such as on a failed post-checkout hook, an open or close
//       given a branch name that matches a branch only
//       in another case, an open whose base is no local branch, whose branch exists or whose provision changed
//       core.hooksPath so that a batch whose integration worktree is registered, on its branch or off it, no longer
//       finds its hook, a close whose --into
//       is no local branch, a batch's branch or a symbolic ref, whose worktree is off its branch, belongs to
//       another branch or is gone with commits to merge, whose rebase would drop a merge commit of the branch or may
//       replace edits that an assume-unchanged mark hides, whose rebase or fast-forward may delete ignored files or was
//       refused by git, whose rebase was left unfinished,
//       stopped with no conflicted file or left uncommitted changes, whose gate changed the tree it judged, whose `<into>`
//       is checked out in two worktrees, under another name or in a folder that is gone or holds another
//       repository, whose `<into>` worktree has uncommitted changes or untracked files in the way of the
//       fast-forward or the staged work, an ignored file in the way of the staged work, or an unfinished
//       operation, whose merge or staged work did not verify, whose `--stage` has no worktree on `<into>` or
//       staged work beside unaccepted work, whose omitted `--into` has no recorded base, or whose branch
//       moved before its delete, a worktree being cleaned or closed whose folder holds another registered
//       worktree, or an open or init whose worktree root folder or project folder cannot be created, or whose
//       derived worktree root folder lies inside one of the repo's checkouts.
//       Always with a one-line reason naming what to do.
//   75  retry-later — another land holds the lock, or this land LOST it (taken over mid-gate) before it
//       could merge, so it merged nothing. The ONLY code an orchestrator should retry.
//   1   unexpected — bad argv, bad --repo, a relative AIPG_WT_ROOT, an unknown AIPG_WT_ROOT_RULE, git missing.
//
// Ordinary Node, not an engine: no harness globals, no deps, `node --check` applies.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { projectName, repoKey } from './project-settings.mjs';
import { REFUSAL_CAUSES, TrashError, foldsCase, isWithin, realpathLoose, trash } from './trash.mjs';

export const EXIT_OK = 0;
export const EXIT_NOTHING = 10;
export const EXIT_CONFLICT = 20;
export const EXIT_RED = 30;
export const EXIT_UNSAFE = 40;
export const EXIT_RETRY = 75;
export const EXIT_ERROR = 1;

/**
 * The reference-transaction hook, verbatim and byte-exact — this string IS the identity test (see
 * `hookState`), so every character of it is significant.
 *
 *   line 2  only the `prepared` state can abort a transaction
 *   line 3  scope: THIS repo's aipg-* worktrees only. Without it the hook fires in the user's own
 *           worktrees too (M31). git's worktree id is the directory basename, hence the `aipg-` prefix
 *           on every path `init`/`prep` create.
 *   line 7  the fix M19 needed: without a trailing `exit 0`, the failed `[` test inside the loop is the
 *           hook's exit status and EVERY commit, branch and merge in a linked worktree dies.
 */
export const HOOK = `#!/bin/sh
[ "\${1:-}" = "prepared" ] || exit 0
case "$(git rev-parse --absolute-git-dir)" in */worktrees/aipg-*) ;; *) exit 0 ;; esac
while read -r _old _new ref; do
  [ "$ref" = "refs/stash" ] && { echo "AIPG: refuse: 'git stash' inside a batch worktree. refs/stash is ONE stack shared by every worktree of this repo, so a later 'stash pop' can inject this work into a sibling issue's tree and into its blind reviewer's diff. Fold with 'git add -A' instead." >&2; exit 1; }
done
exit 0
`;

// The start of the text HOOK prints when it refuses a stash.
const HOOK_REFUSAL = 'AIPG: refuse:';
const PROBE_FILE = '.aipg-hook-probe';
const PROBE_MESSAGE = 'aipg-probe';
// Concurrent preps probe one refs/stash. Past git's default wait of 100 ms for its lock, a push fails before the hook
// runs and a pop leaves its entry on the stack.
const REF_LOCK_WAIT = ['-c', 'core.filesRefLockTimeout=10000', '-c', 'reftable.lockTimeout=10000'];
// The record of `prep`. A worktree an older version of this tool prepared holds it under this name.
const RECORD_FILE = 'aipg-cut';
const LOCK_FILE = 'aipg-land.lock';
// The path that the recovery commands a refusal names run this tool from.
const WT_SCRIPT = fileURLToPath(import.meta.url);

// win32 gets double quotes, the form cmd.exe, PowerShell and Git Bash all run, with a trailing backslash doubled so it cannot escape the closing quote.
// Other platforms get sh single quotes. A `$` or a backtick in a win32 path still expands in PowerShell and Git Bash, and Git Bash reads the leading `\\` of a UNC path as one backslash.
export const shellQuoteFor = (platform, value) => {
  const text = String(value);
  return platform === 'win32' ? `"${text.replace(/\\+$/, '$&$&')}"` : `'${text.replace(/'/g, `'\\''`)}'`;
};
export const shellQuote = (value) => shellQuoteFor(process.platform, value);

// Stated literals, not derived from anything: how long a land may wait for the lock before telling the
// orchestrator to retry, and how long a lock may go WITHOUT A HEARTBEAT before a live-looking owner is
// assumed to have wedged.
const DEFAULT_WAIT_MS = 600000;
const DEFAULT_STALE_MS = 1200000;
const LOCK_POLL_MS = 2000;
// A steal that keeps failing means something is recreating the lock; three rounds of it is a fault, not a
// race to keep spinning on.
const MAX_TAKEOVERS = 3;

const intBranch = (batch) => `aipg/int-${batch}`;
const chainBranch = (batch, key) => `aipg/${batch}/${key}`;
const singleBranch = (name) => `aipg/${name}`;
const intDir = (batch) => `aipg-int-${batch}`;
const chainDir = (key) => `aipg-${key}`;
const WT_ROOT_NAME = 'aipg-wt';
const WT_ROOT_ENV = 'AIPG_WT_ROOT';
const WT_RULE_ENV = 'AIPG_WT_ROOT_RULE';
const HOME_RULE = 'home';

// =============================================================================
// Process + failure helpers
// =============================================================================

/** An Error carrying the exit code the CLI must report. `unsafe` is the 40 half of the table. */
function fail(message, exitCode = EXIT_ERROR) {
  const err = new Error(message);
  err.exitCode = exitCode;
  return err;
}
const unsafe = (message) => fail(message, EXIT_UNSAFE);

/** One line, whitespace-trimmed — every reason this tool prints is a single line. */
const firstLine = (text) => String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean)[0] ?? '';

const MIB = 1024 * 1024;

// What execFileSync caps a child's combined stdout+stderr at when no `maxBuffer` is passed. Named only
// so the overflow message can state the limit it actually hit.
const NODE_DEFAULT_MAX_BUFFER = MIB;

/** The two codes a child killed for overflowing that cap comes back with (ENOBUFS on Windows). */
const isOverflow = (err) => err.code === 'ENOBUFS' || err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';

// A gate or a provision is a whole build, install or test suite, and a real one can write more than Node's default
// cap. A child killed at the cap reports no exit code (see `run`), so the room keeps one that PASSES loudly from
// reading as red.
const GATE_MAX_BUFFER = 1024 * MIB;

/**
 * Run a command and hand back its exit code as a VALUE. A nonzero exit is the normal answer to half the
 * questions here ("does this ref exist", "did the hook refuse"), so it must not throw.
 *
 * The one shape that must NOT come back as a value is an overflow. A child killed for writing past
 * `maxBuffer` never reports a status at all (`err.status` is null), and `null ?? EXIT_ERROR` would hand
 * the caller a FABRICATED exit 1 that no caller can tell apart from a real failure — measured: a --gate
 * that wrote 2 MiB and exited 0 was reported as integration-red. An exit code this function did not
 * observe is not a value it may return. The thrown error carries `overflow`, so a caller that reads the
 * output only to report it can go on without it.
 */
function run(cmd, args, cwd, opts = {}) {
  try {
    const stdout = execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: 'pipe', ...opts });
    return { code: EXIT_OK, stdout: String(stdout ?? ''), stderr: '' };
  } catch (err) {
    if (err.code === 'ENOENT') throw fail(`cannot run "${cmd}" — it is not on PATH`);
    if (isOverflow(err)) {
      // `git` passes no cwd, since its -C argument names the repo.
      throw Object.assign(unsafe(`"${[cmd, ...args].join(' ')}" was KILLED${cwd ? ` in ${cwd}` : ''} for writing more than ${opts.maxBuffer ?? NODE_DEFAULT_MAX_BUFFER} bytes to stdout+stderr — it never reported an exit code, so this is NOT a report that it failed; make it quieter and run it again`), { overflow: true });
    }
    return { code: err.status ?? EXIT_ERROR, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}

/** Writes both streams of a `run` result to stderr, since stdout carries only the one path this tool prints. */
function relay(r) {
  if (r.stdout) process.stderr.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
}

/** `git -C <cwd> …`. -C rather than a cwd option so the failure message always names the repo. */
const git = (cwd, args, opts) => run('git', ['-C', cwd, ...args], undefined, opts);

// For the git calls that run the repo's hooks, such as a checkout, rebase, merge or branch update. The hooks write
// to git's pipes, so they get the room a gate has.
const HOOK_ROOM = { maxBuffer: GATE_MAX_BUFFER };

// For close's git calls. One that waits on a prompt would hang close mid-step, such as mid-rebase, so its stdin is
// closed and git may not ask for credentials. A branch create and a worktree add keep the operator's environment,
// since a hook or checkout filter may need its language or a credential prompt.
const UNATTENDED = { ...HOOK_ROOM, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } };

// For each merge or rebase that can conflict. With rerere.autoUpdate, git stages a recorded resolution, so a real conflict would stop
// with no unmerged file and read as a failed hook or signing.
const KEEP_UNMERGED = ['-c', 'rerere.autoUpdate=false'];

// Directory rename detection would move a file one side adds to a path that no listing of the written paths names.
const NO_DIRECTORY_RENAMES = ['-c', 'merge.directoryRenames=false'];

/**
 * git's first `error:` or `fatal:` line, past the progress git writes before it, such as the "Preparing worktree"
 * line of `git worktree add` or the `\r`-ended counter of a rebase.
 */
function gitError(r) {
  const found = String(r.stderr).split(/[\r\n]+/).map((l) => l.trim()).find((l) => /^(error|fatal):/.test(l));
  return found ?? (firstLine(r.stderr) || firstLine(r.stdout) || `git exited ${r.code}`);
}

/** For the git calls whose failure is a precondition the operator must clear, not a branch we take. */
function mustGit(cwd, args, what, opts) {
  const r = git(cwd, args, opts);
  if (r.code !== 0) throw unsafe(`${what} failed: ${gitError(r)}`);
  return r.stdout;
}

const HEADS = 'refs/heads/';
const headsRef = (branch) => `${HEADS}${branch}`;
/** The branch that `ref` names, or '' when `ref` is no local branch ref. */
const shortBranch = (ref) => (ref.startsWith(HEADS) ? ref.slice(HEADS.length) : '');

/**
 * Whether `branch` is a local branch. show-ref reads no revision syntax, so a value such as main~1 is no branch.
 * A loose ref is a file, so where the file system folds case it also answers yes for `branch` in another case.
 */
const isLocalBranch = (repo, branch) => git(repo, ['show-ref', '--verify', '--quiet', headsRef(branch)]).code === 0;

const commitOf = (cwd, rev) => mustGit(cwd, ['rev-parse', '--verify', `${rev}^{commit}`], `reading the commit of ${rev}`).trim();

/**
 * Whether `descendant` contains `ancestor`. `--is-ancestor` answers 0 for yes and 1 for no. Anything else is a
 * git error, and reading an error as "yes, already contained" is the one direction that loses work, so it throws.
 */
function contains(cwd, descendant, ancestor) {
  const r = git(cwd, ['merge-base', '--is-ancestor', ancestor, descendant]);
  if (r.code !== EXIT_OK && r.code !== 1) {
    throw unsafe(`cannot tell whether ${descendant} contains ${ancestor}: ${gitError(r)}`);
  }
  return r.code === EXIT_OK;
}

const outputLines = (stdout) => stdout
  .split('\n')
  .map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
  .filter(Boolean);

// `--untracked-files=normal` because `status.showUntrackedFiles=no` would otherwise hide untracked work.
const STATUS_ARGS = ['status', '--porcelain', '--untracked-files=normal'];

/** The status of `worktree` as git prints it, '' when it is clean. A failed status exits 40, since '' would read as clean. */
const statusText = (worktree, args = STATUS_ARGS) => mustGit(worktree, args, `reading the status of ${worktree}`, { maxBuffer: LISTING_MAX_BUFFER });

/** `statusText` as `['XY path', …]`. The XY prefix is load-bearing (` A` = intent-to-add). */
const porcelainLines = (worktree) => outputLines(statusText(worktree));

/** File names as a one-line list, since a message naming the files is what makes a 40 actionable. */
function nameList(files, cap = 8) {
  const head = files.slice(0, cap).join(', ');
  return files.length > cap ? `${head} (+${files.length - cap} more)` : head;
}

/** Porcelain status lines as a one-line file list. */
const fileList = (lines, cap) => nameList(lines.map((l) => l.slice(3).trim()).filter(Boolean), cap);

// =============================================================================
// Discovery — every path in this tool comes from here, never from stored state
// =============================================================================

// A concurrent `worktree add` creates its `commondir` file before it writes it, and unlinks its `locked` file when it
// finishes. A git call that reads every worktree, such as `worktree list`, `worktree add` or `branch -D`, dies reading
// the empty `commondir`, or a `locked` file it saw exist and then lost (M26), so that one failure is retried. The pattern matches the file's path,
// which git prints untranslated, so the call keeps the operator's environment.
const ADD_RACE = /worktrees[\\/][^\\/\s]+[\\/](?:locked|commondir)\b/;
const ADD_RACE_ATTEMPTS = 5;

/**
 * `git(repo, args, opts)`, run again while it dies reading the files of a concurrent `worktree add`. `onFailure`,
 * when given, sees each failed result before the retry decision and may throw to stop the retries.
 */
function gitPastAddRace(repo, args, opts, onFailure = null) {
  // Input
  let r = null;

  // Process
  for (let attempt = 1; attempt <= ADD_RACE_ATTEMPTS; attempt++) {
    r = git(repo, args, opts);
    if (r.code === 0) break;
    onFailure?.(r);
    if (!ADD_RACE.test(r.stderr)) break;
  }

  // Output
  return r;
}

/**
 * `[{ path, branch, locked, lockReason, main, bare }]` for every worktree of the repo. `branch` is '' for an
 * entry on no local branch, such as a detached one, `lockReason` is '' for an entry locked with no reason,
 * `main` marks the first entry, which git always lists as the main worktree, and `bare` marks the entry of a
 * bare repository, which has no checkout.
 */
function listWorktrees(repo) {
  const listed = gitPastAddRace(repo, ['worktree', 'list', '--porcelain']);
  const entries = [];
  let current = null;

  if (listed.code !== 0) throw unsafe(`listing the worktrees failed: ${firstLine(listed.stderr) || `git exited ${listed.code}`}`);

  for (const line of outputLines(listed.stdout)) {
    if (line.startsWith('worktree ')) {
      current = { path: line.slice('worktree '.length).trim(), branch: '', locked: false, lockReason: '', main: entries.length === 0, bare: false };
      entries.push(current);
    } else if (line === 'bare' && current) {
      current.bare = true;
    } else if (line.startsWith('branch ') && current) {
      current.branch = shortBranch(line.slice('branch '.length).trim());
    } else if ((line === 'locked' || line.startsWith('locked ')) && current) {
      current.locked = true;
      current.lockReason = line.slice('locked'.length).trim();
    }
  }
  return entries;
}

// Segment counts, not a prefix match: a batch named `int-x` would otherwise make the chain branch
// `aipg/int-x/<chain>` read as an integration branch and collide with `aipg/int-int-x`.
const isIntegration = (branch) => /^aipg\/int-[^/]+$/.test(branch);
const integrationEntries = (entries) => entries.filter((e) => isIntegration(e.branch));
/** The batch of a branch that `isIntegration` passes. */
const batchOf = (branch) => branch.slice(intBranch('').length);
const findBranch = (entries, branch) => entries.find((e) => e.branch === branch) ?? null;

/** `{ batch, key }` for an `aipg/<batch>/<chain>` branch, else null. Segment counts, as above. */
function chainParts(branch) {
  const parts = branch.split('/');
  return parts.length === 3 && parts[0] === 'aipg' ? { batch: parts[1], key: parts[2] } : null;
}

/** The chain worktree for `key` under ANY batch — `clean --key` is not given the batch name. */
const findChain = (entries, key) => entries.find((e) => chainParts(e.branch)?.key === key) ?? null;

/** Every chain worktree still registered under `batch` — the ordering `clean --batch` enforces. */
const batchChains = (entries, batch) => entries.filter((e) => chainParts(e.branch)?.batch === batch);

/**
 * Where the hook must be written (M27). Resolve it from a LINKED worktree: the main worktree answers
 * with a RELATIVE `.git/hooks/…` and the write lands wherever the process happens to be. Honours
 * `core.hooksPath`.
 */
function hookPath(linkedWorktree) {
  const out = mustGit(linkedWorktree, ['rev-parse', '--git-path', 'hooks/reference-transaction'], 'resolving the hook path').trim();
  return isAbsolute(out) ? out : resolve(linkedWorktree, out);
}

const COMMON_DIR_ARGS = ['rev-parse', '--git-common-dir'];

// The git common dir of each folder a verb asked about, keyed by the folder as the caller passed it. A repo's common dir
// does not change during one verb, so `main` keeps the answers for one call. An export called outside `main` asks git.
let commonDirs = null;

/** Keeps `out`, git's answer to `--git-common-dir` in `cwd`, as an absolute path and returns it. */
function keepCommonDir(cwd, out) {
  const answer = out.trim();
  const dir = isAbsolute(answer) ? answer : resolve(cwd, answer);
  commonDirs?.set(cwd, dir);
  return dir;
}

/** The repo's git common dir, as an absolute path. git answers a relative one from the main worktree. */
function gitCommonDir(cwd) {
  return commonDirs?.get(cwd) ?? keepCommonDir(cwd, mustGit(cwd, COMMON_DIR_ARGS, 'resolving the git common dir'));
}

/**
 * The hook-exists rule, stated ONCE and obeyed by init AND clean: bytes equal to what init writes means
 * the hook is ours (init no-ops, clean may remove it); anything else is someone else's file (init
 * refuses, clean leaves it).
 */
function hookState(path) {
  let bytes = null;
  try {
    bytes = readFileSync(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return 'absent';
    throw fail(`cannot read the reference-transaction hook at ${path}: ${err.message}`);
  }
  return bytes === HOOK ? 'ours' : 'foreign';
}

function writeHook(path) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, HOOK);                                    // LF only — the byte-compare depends on it
  try { chmodSync(path, 0o755); } catch { /* Windows has no exec bit; git runs the hook regardless */ }
}

// =============================================================================
// init — the ONLY verb that checks-then-acts, which is why it runs before any fan-out
// =============================================================================

/**
 * `{ dir, derived }`: the worktree root folder, and whether this tool derived it, since only a derived one is removed
 * when empty. `env` and `platform` let a test prove each rule without creating a folder at a drive root or in the home
 * folder. A bare repository is the main entry `git worktree list` gives, so its own path stands in for a main worktree.
 * `listing` gives the `listWorktrees` entries of `repo`, so a caller that holds them starts no second listing.
 */
export function worktreeRoot(repo, env = process.env, platform = process.platform, listing = () => listWorktrees(repo)) {
  // Input
  const named = env[WT_ROOT_ENV] ?? '';
  const rule = env[WT_RULE_ENV] ?? '';
  let main = null;

  // Process
  if (named !== '') {
    if (!isAbsolute(named)) throw fail(`${WT_ROOT_ENV} "${named}" must be an ABSOLUTE path, since it names the folder that holds the run worktrees of every project`);
    return { dir: resolve(named), derived: false };
  }
  if (rule !== '' && rule !== HOME_RULE) throw fail(`${WT_RULE_ENV} "${rule}" is not ${HOME_RULE}, the one rule it can force`);
  if (platform !== 'win32' || rule === HOME_RULE) return { dir: join(homedir(), WT_ROOT_NAME), derived: true };
  main = listing().find((e) => e.main);

  // Output
  return { dir: win32.join(win32.parse(realpathLoose(main.path)).root, WT_ROOT_NAME), derived: true };
}

/** A `listing` for `worktreeRoot` and `rootHolder` that lists the worktrees of `repo` on its first call only. */
function listingOnce(repo) {
  let entries = null;
  return () => (entries ??= listWorktrees(repo));
}

/** The folder in the worktree root folder `root` that holds the run worktrees of `repo`, named as its backlog folder is. */
const projectFolder = (repo, root) => join(root.dir, projectName(repoKey(realpathSync.native(gitCommonDir(repo))), FOLDS_CASE));

/**
 * The checkout in `listing`, the worktrees of a repo, that holds the worktree root folder `root` when this tool derived
 * it, or null. That checkout's git status and every tool that walks it would read the run worktrees, so `open` and
 * `init` refuse it.
 */
const rootHolder = (root, listing) => (root.derived
  ? listing().find((e) => !e.bare && isWithin(realpathLoose(root.dir), realpathLoose(e.path), FOLDS_CASE)) ?? null
  : null);

/**
 * Whether the paths `a` and `b` share a path root, such as a drive or a UNC share on Windows, since `git worktree
 * move` only renames a folder. It reads the path strings alone, so a caller passes real paths. `platform` lets a test
 * prove a second root without a second volume.
 */
export function sharesPathRoot(a, b, platform = process.platform) {
  // Input
  const paths = platform === 'win32' ? win32 : posix;
  const rootA = paths.parse(paths.resolve(a)).root;
  const rootB = paths.parse(paths.resolve(b)).root;

  // Output
  return foldsCase(platform) ? rootA.toLowerCase() === rootB.toLowerCase() : rootA === rootB;
}

/**
 * `{ dir, root }`: the folder that holds the worktree folder `folder` that init or open creates, and the worktree root
 * folder `worktreeRoot` gives when `dir` is the project folder in it. `root` is null for a `--dir`, which names the
 * parent folder, so a `--dir` that ends in `folder` would nest the worktree one level deeper and is refused. A derived
 * worktree root folder inside one of the repo's checkouts, such as a checkout at the home folder, is refused too (see
 * `rootHolder`).
 */
function worktreeParent(repo, opt, folder) {
  // Input
  let dir = '';
  let root = null;
  let holder = null;
  let listing = null;

  // Process
  if (opt.dir !== undefined) {
    dir = requireAbsolute(opt, 'dir');
    if (foldName(basename(dir)) === foldName(folder)) {
      throw fail(`--dir ${dir} ends in ${folder}, the name of the worktree folder itself, and --dir names the parent folder that holds it, so pass ${dirname(dir)} or another parent folder`);
    }
    return { dir, root };
  }
  listing = listingOnce(repo);
  root = worktreeRoot(repo, process.env, process.platform, listing);
  holder = rootHolder(root, listing);
  if (holder) {
    throw unsafe(`the worktree root folder ${root.dir} lies inside the checkout ${holder.path}, so that checkout's git status would list the run worktrees, and no branch or worktree was made. Set ${WT_ROOT_ENV} to the absolute path of a folder outside it.`);
  }

  // Output
  return { dir: projectFolder(repo, root), root };
}

/**
 * Creates the worktree root folder and the project folder of `parent` when missing, before any branch exists, or exits
 * 40 naming the folder and the cause. `git worktree add` creates a missing `--dir` itself.
 */
function createParent(parent) {
  if (!parent.root) return;
  for (const [folder, what] of [[parent.root.dir, 'worktree root folder'], [parent.dir, 'project folder']]) {
    try {
      mkdirSync(folder, { recursive: true });
    } catch (err) {
      throw unsafe(`cannot create the ${what} ${folder} (${err.message}), so no branch or worktree was made. To put the run worktrees of every project in another folder, set ${WT_ROOT_ENV} to its absolute path.`);
    }
  }
}

/**
 * Removes `folder` when it holds no entry, and returns whether it is gone. rmdir refuses a folder that holds an entry,
 * so an entry made after any check stays, and an empty folder holds nothing to restore from the trash.
 */
function removeIfEmpty(folder) {
  try {
    rmdirSync(folder);
  } catch (err) {
    if (err.code === 'ENOENT') return true;
    if (err.code === 'ENOTEMPTY' || err.code === 'EEXIST') return false;
    process.stderr.write(`left the folder ${folder} in place, since removing it failed: ${err.message}\n`);
    return false;
  }
  process.stderr.write(`removed the empty folder ${folder}\n`);
  return true;
}

/**
 * Removes the project folder of `repo` when it holds no entry, and then the worktree root folder when it holds no entry
 * and this tool derived it. `removed` is the path of the worktree a removal just pruned. One that sat in the project
 * folder counts, and so does a `shortName` folder in the worktree root folder, where the move of `trashWorktree` puts
 * it. One that sat in any other folder, such as a `--dir`, leaves every folder in place. A verb that finds no worktree
 * left passes none, so it finishes the removal an earlier stop left. `entries`, when given, is the listing of the
 * worktrees the removal read after its prune. A failure prints one stderr line and leaves the exit code as it was.
 */
function removeEmptyFolders(repo, removed = null, entries = null) {
  // Input
  let root = null;
  let project = '';
  let sat = '';
  let counts = false;
  try {
    root = worktreeRoot(repo, process.env, process.platform, () => entries ?? listWorktrees(repo));
    project = projectFolder(repo, root);
  } catch (err) {
    process.stderr.write(`left the project folder of ${repo} in place, since finding it failed: ${err.message}\n`);
    return;
  }

  // Process
  sat = removed === null ? '' : caseKey(realpathLoose(dirname(removed)));
  counts = !sat || sat === caseKey(realpathLoose(project)) || (sat === caseKey(realpathLoose(root.dir)) && isShortName(basename(removed)));
  if (!counts) return;
  if (!removeIfEmpty(project) || !root.derived) return;
  removeIfEmpty(root.dir);
}

const detachedBase = (repo) => unsafe(`--base was omitted and ${repo} is on a DETACHED HEAD — git has no machine-independent "default branch" in a local repo, so name the branch to cut from with --base`);

/** The branch to cut the integration branch from. No default branch is discoverable in a local repo. */
function resolveBase(repo, base) {
  if (base !== undefined) {
    if (git(repo, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).code !== 0) {
      throw unsafe(`--base "${base}" is not a commit in ${repo}`);
    }
    return base;
  }
  const head = git(repo, ['symbolic-ref', '--short', 'HEAD']);
  if (head.code !== 0) throw detachedBase(repo);
  return head.stdout.trim();
}

/**
 * Exit 40 for a `git worktree add` of `branch` that exited nonzero, once git's output is relayed. git runs the
 * post-checkout hook after it creates the worktree, so a failed hook leaves a worktree on `branch`, which the
 * message names with `recovery`. Null when no worktree is on `branch`. The caller knows that no worktree was on
 * `branch` before the add, so a worktree on it now is the one the add created.
 */
function createdThenFailed(repo, branch, added, what, recovery) {
  const holder = findBranch(listWorktrees(repo), branch);
  if (!holder) return null;
  relay(added);
  return unsafe(`${what}: git created the worktree on ${branch} at ${holder.path} and then exited ${added.code}, as it does when a post-checkout hook fails (git's output is above), so the worktree is left in place. ${recovery}`);
}

/**
 * git's result for a `git worktree add` of `path` on `branch`, which is run again while it dies reading the files of
 * a concurrent add and no worktree holds `branch`. Throws what `createdThenFailed` returns.
 */
function addWorktree(repo, branch, path, what, recovery) {
  return gitPastAddRace(repo, ['worktree', 'add', path, branch], HOOK_ROOM, (added) => {
    const kept = createdThenFailed(repo, branch, added, what, recovery);
    if (kept) throw kept;
  });
}

/**
 * Creates `branch` at `start`, then a worktree on it at `path`, or exits 40 naming `what` and, for a worktree git
 * created before it failed, `recovery`. The create fails for a branch that exists or that another process is
 * creating, so its exit code says whether this call owns the branch. No decision reads git's translated words, so
 * every call keeps the operator's environment for their hooks and checkout filters. A failed add deletes the branch
 * this call owns once no worktree holds it, so a later attempt does not fail on it.
 */
function addWorktreeOnNewBranch(repo, branch, path, start, { what, recovery }) {
  // Input
  let created = null;
  let added = null;
  let dropped = null;
  let note = '';

  // Process
  created = git(repo, ['branch', '--no-track', branch, start], HOOK_ROOM);
  if (created.code !== 0) throw unsafe(`${what}: ${gitError(created)}`);
  added = addWorktree(repo, branch, path, what, recovery);
  if (added.code === 0) return;
  dropped = gitPastAddRace(repo, ['branch', '-D', branch], HOOK_ROOM);
  note = dropped.code === 0
    ? `. The branch ${branch} that this call created was deleted`
    : `. The branch ${branch} that this call created is left behind (${gitError(dropped)}), so before trying again, delete it with git -C ${shellQuote(repo)} branch -D ${branch}`;

  // Output
  throw unsafe(`${what}: ${gitError(added)}${note}`);
}

function addIntegrationWorktree(repo, batch, base, path, kept) {
  const branch = intBranch(batch);
  const what = `cannot create the integration worktree at ${path}`;
  const recovery = `Fix the cause, then run init again, which re-uses that worktree and installs the hook.`;
  // `clean --batch` removes the worktree and KEEPS the branch (the user decides where the finished
  // integration goes), so re-initialising the same batch must re-use the branch rather than fail on it.
  if (kept) {
    const added = addWorktree(repo, branch, path, what, recovery);
    if (added.code !== 0) throw unsafe(`${what}: ${gitError(added)}`);
  } else {
    addWorktreeOnNewBranch(repo, branch, path, resolveBase(repo, base), { what, recovery });
  }

  // Re-read git's own spelling of the path, so later discovery matches what we print here.
  return findBranch(listWorktrees(repo), branch)?.path ?? path;
}

/**
 * The `core.hooksPath` git uses in `cwd`, or '' when none is set. With `options` ['--local'] it is the text the repo's
 * own config holds, which every worktree of the repo shares, and not a value from the user's global config.
 */
function hooksPathOf(cwd, options = ['--type=path']) {
  const r = git(cwd, ['config', ...options, '--get', 'core.hooksPath']);
  if (r.code !== 0 && r.code !== 1) throw unsafe(`reading core.hooksPath in ${cwd} failed: ${gitError(r)}`);
  return r.code === 0 ? r.stdout.trim() : '';
}

/**
 * Exit 40 when `branch`, the integration branch an earlier batch of the same name left, lacks the commit of `base`.
 * Every chain would start from the old tip, without the commits the operator named with --base.
 */
function requireBaseInKept(repo, branch, base) {
  const baseAt = commitOf(repo, resolveBase(repo, base));
  const keptAt = commitOf(repo, headsRef(branch));
  if (contains(repo, keptAt, baseAt)) return;
  throw unsafe(`--base ${base} is at ${baseAt}, and ${branch}, kept from an earlier batch of this name, is at ${keptAt} and lacks that commit, so no worktree was made. Once the work on ${branch} is merged or not needed, delete it with git -C ${shellQuote(repo)} branch -D ${branch}, then run init again, which cuts it from --base. To continue that batch from the kept branch, run init without --base.`);
}

function init(opt) {
  // Input
  const repo = requireRepo(opt);
  const batch = requireName(opt, 'batch');
  const branch = intBranch(batch);
  const parent = worktreeParent(repo, opt, intDir(batch));

  // Process
  // Git resolves a relative hooks path inside EACH worktree, so no single hook file could guard every chain.
  const hooksDir = hooksPathOf(repo);
  if (hooksDir && !isAbsolute(hooksDir)) {
    throw unsafe(`core.hooksPath is RELATIVE ("${hooksDir}") in ${repo} — git resolves a relative hooks path inside each worktree, so one reference-transaction hook cannot guard every chain; point core.hooksPath at an absolute directory and re-run init`);
  }
  const active = integrationEntries(listWorktrees(repo));
  const mine = active.find((e) => e.branch === branch) ?? null;
  const other = active.find((e) => e.branch !== branch) ?? null;
  if (!mine && other) {
    throw unsafe(`batch "${batchOf(other.branch)}" is already active in ${other.path} — one batch at a time: land it and run "clean --batch" before starting "${batch}"`);
  }

  const kept = !mine && isLocalBranch(repo, branch);
  if (kept && opt.base !== undefined) requireBaseInKept(repo, branch, opt.base);
  if (!mine) createParent(parent);
  const integration = mine ? mine.path : addIntegrationWorktree(repo, batch, opt.base, resolve(parent.dir, intDir(batch)), kept);
  const hook = hookPath(integration);
  const state = hookState(hook);
  if (state === 'foreign') {
    throw unsafe(`a DIFFERENT reference-transaction hook already exists at ${hook} — refusing to clobber it; move it aside (or fold this hook's body into it) and re-run init`);
  }
  if (state === 'absent') writeHook(hook);

  // Output
  process.stderr.write(`${mine ? 'already initialised' : 'initialised'}: ${branch} in ${integration}\n`);
  if (kept) process.stderr.write(`re-used the kept branch ${branch} at ${commitOf(repo, headsRef(branch))}, so no new branch was cut\n`);
  if (mine && opt.base !== undefined) process.stderr.write(`--base ${opt.base} was not used, since ${branch} already has its worktree\n`);
  process.stderr.write(`hook ${state === 'absent' ? 'installed at' : 'already ours at'} ${hook}\n`);
  process.stdout.write(`${integration}\n`);
}

// =============================================================================
// prep — a new branch and its worktree and nothing else, which is what makes N of them concurrent-safe (M26)
// =============================================================================

/** The name `stash@{<n>}` of the entry of the shared stash stack that a push with `message` made, or '' when none is there. */
function stashEntry(worktree, message) {
  // The commit keeps a line for an entry with no message, so the number of a line is the number of its entry.
  const entries = outputLines(mustGit(worktree, ['stash', 'list', '--no-show-signature', '--format=%H %gs'],
    `reading the shared stash stack in ${worktree}, which may hold the hook self-test's entry "${message}",`, { maxBuffer: LISTING_MAX_BUFFER }));
  const n = entries.findIndex((line) => line.endsWith(`: ${message}`));
  return n < 0 ? '' : `stash@{${n}}`;
}

/**
 * The status that shows what the hook probe left. It follows `status.showUntrackedFiles`, unlike `STATUS_ARGS`, since a
 * file the operator's config hides is no reason to refuse a chain.
 */
const probeStatus = (worktree) => statusText(worktree, ['status', '--porcelain']);

/**
 * '' when the probe left NOTHING: `entry`, the `stashEntry` of the probe read now, is '', and the status of this
 * worktree is still `statusBefore`.
 *
 * The stash half asks for the probe's own entry, never whether the stack is empty or changed. `refs/stash` is one
 * stack for the entire repo, so the operator or a sibling `prep` may hold entries on it and add one at any time. The
 * status half is a delta, since a provision may leave modified and untracked files before the second probe. Its text
 * blames the probe only over a dirty baseline. A fresh worktree has the baseline '' and may hold a file that a
 * post-checkout hook wrote before the probe ran.
 */
function residueOf(worktree, entry, statusBefore) {
  const status = probeStatus(worktree);
  const known = new Set(outputLines(statusBefore));
  const change = outputLines(status).find((l) => !known.has(l))?.trim() ?? 'a change it held is gone';
  const parts = [];
  if (entry) parts.push(`the shared stash stack still holds the probe's entry (${entry})`);
  if (status !== statusBefore) parts.push(`the worktree is not ${statusBefore ? 'as it was before the probe' : 'clean'} (${change})`);
  return parts.join('; ');
}

/**
 * M30 — prove the hook is live in THIS worktree before any agent runs in it. Hooks live in the common
 * dir so a fresh worktree inherits one for free, but "for free" is an assumption and this is the check
 * that turns it into a fact.
 *
 * The probe stash must never survive the check: an entry left on refs/stash is exactly the hazard the
 * hook exists to prevent, so the failure path undoes it before reporting. It pops only the entry whose message is
 * this probe's own, since a pop of any other would move the operator's or a sibling's work into this worktree.
 *
 * `statusBefore` is the `probeStatus` of the worktree before this probe, and `hookChange` says how a provision changed
 * `core.hooksPath` and how to undo that, or is ''.
 */
function selfTest(worktree, { statusBefore = '', hookChange = '' } = {}) {
  // The id tells this probe from a sibling's and from one a killed prep left. The branch git adds to the message
  // cannot, since a provision may have switched it.
  const message = `${PROBE_MESSAGE} ${randomUUID()}`;
  const probe = resolve(worktree, PROBE_FILE);
  writeFileSync(probe, 'aipg hook probe\n');
  // `--all` and the pathspec: `-u` skips an IGNORED probe, and git then exits 0 with no stash made, so the hook
  // would never run.
  const push = git(worktree, [...REF_LOCK_WAIT, 'stash', 'push', '--all', '-m', message, '--', PROBE_FILE]);
  rmSync(probe, { force: true });
  const made = stashEntry(worktree, message);
  // A push can fail before git runs the hook, such as on an intent-to-add entry, and that failure proves nothing.
  const refused = push.code !== 0 && push.stderr.includes(HOOK_REFUSAL);

  if (!refused && !made) {
    throw unsafe(`hook self-test could not run in ${worktree}: "git stash push" exited ${push.code} and left no entry of the probe on the shared stash stack (${push.code === 0 ? firstLine(push.stdout) || firstLine(push.stderr) || 'no output' : gitError(push)}), so the reference-transaction hook was never exercised — find what keeps git from stashing ${PROBE_FILE} there before starting any agent${hookChange ? `. Also, ${hookChange}` : ''}`);
  }
  if (!refused) {
    const pop = git(worktree, [...REF_LOCK_WAIT, 'stash', 'pop', made]);    // the stash HAPPENED, so it comes back off the stack
    rmSync(probe, { force: true });
    const residue = residueOf(worktree, stashEntry(worktree, message), statusBefore);
    throw unsafe(`hook self-test FAILED in ${worktree}: "git stash push" was ACCEPTED, so the reference-transaction hook is missing or broken — ${hookChange || 're-run init before starting any agent'}${residue ? `. CLEAN UP BY HAND: ${residue}${pop.code === 0 ? '' : ` (stash pop: ${firstLine(pop.stderr)})`}` : ''}`);
  }

  const residue = residueOf(worktree, made, statusBefore);
  if (residue) throw unsafe(`hook self-test left residue in ${worktree}: ${residue}`);
}

/**
 * Runs `command`, which `requireCommand` checked before the worktree was created, in `worktree`. A red one, or
 * one killed for passing its output cap, keeps the worktree, and its message ends with `recovery`, the caller's
 * way on once the cause is cleared.
 */
function runProvision(command, worktree, recovery) {
  // Input
  let r = null;

  // Process
  try {
    r = run(command, [], worktree, { shell: true, maxBuffer: GATE_MAX_BUFFER });
  } catch (err) {
    if (!err.overflow) throw err;
    throw unsafe(`--provision was KILLED in ${worktree} for writing more than ${GATE_MAX_BUFFER} bytes to stdout+stderr. It never reported an exit code, so this is NOT a report that it failed. The worktree is left in place. Make it quieter, then ${recovery}.`);
  }
  relay(r);

  // Output
  if (r.code !== 0) throw unsafe(`--provision exited ${r.code} in ${worktree}, so the worktree is left in place. Fix the cause, then ${recovery}.`);
}

/**
 * The chain branch `prep` recorded for the worktree of an entry of `worktreesForClean`, or '' for any other worktree.
 * A record that an older version of this tool wrote holds the branch on its last line, below a commit.
 */
const recordedChain = ({ gitDir }) => (gitDir ? readTrimmed(join(gitDir, RECORD_FILE)).split('\n').at(-1) : '');

/**
 * Records the chain's `branch` in the git directory of `worktree`, since concurrent preps would all write the one repo
 * config. A chain with no record is still safe, since `clean` finds it by its folder name as long as its branch exists.
 */
function recordChain(worktree, branch) {
  // Input
  const [file] = gitPaths(worktree, [RECORD_FILE]);

  // Output
  try {
    writeFileSync(file, `${branch}\n`);
  } catch (err) {
    process.stderr.write(`recording ${branch} as the branch of ${worktree} failed (${err.message}), so once that worktree is off its branch, clean finds it by its folder name alone\n`);
  }
}

/** The way from the chain worktree of `key`, which may hold files that `leaver` left, to a new `prep` of it. */
const prepAgain = (repo, batch, key, leaver) => `remove this worktree with node ${shellQuote(WT_SCRIPT)} clean --repo ${shellQuote(repo)} --key ${key}, or, when clean refuses the files ${leaver} left, with the trash and prune commands its refusal prints, delete the branch with git -C ${shellQuote(repo)} branch -D ${chainBranch(batch, key)}, then run prep again`;

/**
 * How the `core.hooksPath` git uses in `cwd`, which the text calls `where`, changed since it was `before` and how to
 * undo that, or '' for no change. `localBefore` is the value the repo's own config held then.
 */
function hooksPathChange(repo, { cwd, where, before, localBefore }) {
  // Input
  const after = hooksPathOf(cwd);
  const named = (value) => (value ? `"${value}"` : 'no value');
  let restore = '';

  // Process
  if (after === before) return '';
  restore = hooksPathOf(repo, ['--local']) === localBefore
    ? "The repo's own config did not change, so undo the change in the config file the provision wrote, such as your global one"
    : `Restore it with git -C ${shellQuote(repo)} config ${localBefore ? `core.hooksPath ${shellQuote(localBefore)}` : '--unset core.hooksPath'}`;

  // Output
  return `the provision changed core.hooksPath from ${named(before)} to ${named(after)}, so git now looks for the hook in another folder, in ${where} and in every other one that reads the new value. ${restore}`;
}

/**
 * Runs `provision` in `worktree`, as `runProvision` does with `recovery`, and then `judge`, which throws when the
 * provision switched a stash hook off. A provision can change `core.hooksPath` for every worktree of the repo, as husky's
 * install does. A red one may do so before it fails, so `judge` runs after that one too.
 */
function provisionJudged(worktree, provision, recovery, judge) {
  let red = null;

  // Process
  try {
    runProvision(provision, worktree, recovery);
  } catch (err) {
    red = err;
  }
  try {
    judge();
  } catch (err) {
    if (red) throw unsafe(`${red.message} Then this failed too: ${err.message}`);
    throw err;
  }

  // Output
  if (red) throw red;
}

/**
 * Runs `provision` in the chain worktree and then proves the hook a second time, since the provision can switch it off.
 * No refusal names a provision run by hand, since no proof follows it.
 */
function provisionChain(repo, batch, key, worktree, provision) {
  // Input
  const again = prepAgain(repo, batch, key, 'the provision');
  const hooks = { cwd: worktree, where: 'this worktree', before: hooksPathOf(worktree), localBefore: hooksPathOf(repo, ['--local']) };

  // Output
  provisionJudged(worktree, provision, again, () => {
    const change = hooksPathChange(repo, hooks);
    selfTest(worktree, {
      statusBefore: probeStatus(worktree),
      hookChange: change && `${change}, ${again} with a provision that leaves core.hooksPath alone`,
    });
  });
}

function prep(opt) {
  // Input
  const repo = requireRepo(opt);
  const batch = requireName(opt, 'batch');
  const key = requireName(opt, 'key');
  const provision = opt.provision === undefined ? undefined : requireCommand(opt, 'provision');

  // Process
  const integration = findBranch(listWorktrees(repo), intBranch(batch));
  if (!integration) {
    throw unsafe(`no worktree on ${intBranch(batch)} — first run wt.mjs init --repo ${shellQuote(repo)} --batch ${batch}; prep creates nothing but its own worktree, deliberately (concurrent check-then-act races)`);
  }

  const path = resolve(dirname(integration.path), chainDir(key));
  addWorktreeOnNewBranch(repo, chainBranch(batch, key), path, headsRef(intBranch(batch)), {
    what: `cannot create the worktree for "${key}" at ${path}`,
    recovery: `Its hook self-test never ran, so start no agent there. Fix the cause, ${prepAgain(repo, batch, key, 'the hook')}.`,
  });

  const worktree = findBranch(listWorktrees(repo), chainBranch(batch, key))?.path ?? path;
  recordChain(worktree, chainBranch(batch, key));
  selfTest(worktree);
  if (provision !== undefined) provisionChain(repo, batch, key, worktree, provision);

  // Output
  process.stderr.write(`prepared ${chainBranch(batch, key)}\n`);
  process.stdout.write(`${worktree}\n`);
}

// =============================================================================
// The land lock — ONE file per repo, created by land, cleaned by land AND by clean --batch
// =============================================================================

/**
 * `<git-common-dir>/aipg-land.lock`, resolved from a LINKED worktree for the same reason `hookPath` is:
 * the main worktree answers `--git-common-dir` with a relative `.git`. `--git-path` is NOT usable here —
 * for a name git does not know, it answers with the PER-WORKTREE git dir, which would give every chain
 * its own lock and serialize nothing.
 */
const lockPath = (linkedWorktree) => resolve(gitCommonDir(linkedWorktree), LOCK_FILE);

/**
 * `{ pid, key, startedAt, heartbeatAt }` for the current holder, or null when there is no lock.
 *
 * A crash between the `wx` open and the write leaves an EMPTY file, so no field may be trusted to exist:
 * an unreadable pid reads as "still alive" (never steal on a guess) and an unreadable timestamp falls
 * back to the file's mtime, which is what keeps such a lock stealable by age instead of forever. mtime is
 * the honest fallback for `heartbeatAt` in particular: a heartbeat IS a rewrite of this file, so the last
 * write time is the last heartbeat whether or not the field survived.
 */
function readLock(path) {
  let raw = null;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw fail(`cannot read the land lock at ${path}: ${err.message}`);
  }

  let parsed = {};
  try { parsed = JSON.parse(raw); } catch { parsed = {}; }

  let mtime = null;
  const writtenAt = () => {
    if (mtime === null) {
      try { mtime = statSync(path).mtimeMs; } catch { mtime = Date.now(); }
    }
    return mtime;
  };
  return {
    pid: Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : null,
    key: typeof parsed.key === 'string' ? parsed.key : '',
    startedAt: Number.isFinite(parsed.startedAt) ? parsed.startedAt : writtenAt(),
    heartbeatAt: Number.isFinite(parsed.heartbeatAt) ? parsed.heartbeatAt : writtenAt(),
  };
}

/**
 * Is this the same holder? IDENTITY only — `heartbeatAt` is deliberately excluded, because it changes
 * every time the holder heartbeats and the whole point of the comparison is to survive that. Both the
 * takeover guard and the release match on exactly this.
 */
const sameOwner = (a, b) => a !== null && b !== null
  && a.pid === b.pid && a.startedAt === b.startedAt && a.key === b.key;

/** Signal 0 asks the question without sending anything. EPERM = alive but not ours; unknown = alive. */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

const describeHolder = (owner) => `pid ${owner?.pid ?? '?'} landing "${owner?.key || '?'}"`;

/** Blocking sleep — everything in this tool is synchronous, and a poll loop must not busy-spin. */
const sleepSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/**
 * Remove a lock this process decided was stale — but ONLY if it is still the same lock. Between the
 * staleness decision and this call the holder can have released it and a third land taken it: `rmSync`
 * on that would delete a LIVE holder's lock and hand a fourth land a free run into the same integration
 * branch, which is the exact overlap the lock exists to prevent. So the decision is re-read and
 * field-matched (pid, startedAt, key — never heartbeatAt, which the live holder is busy changing)
 * immediately before the unlink.
 *
 * Three outcomes, and the caller says a different thing about each: 'removed' (this call took it),
 * 'gone' (the holder released it first — nothing was taken over, so nothing is announced) and 'changed'
 * (a different holder now, so the wait resumes).
 */
export function takeoverLock(path, decided) {
  const current = readLock(path);
  if (current === null) return 'gone';                           // released on its own — nothing to steal
  if (!sameOwner(current, decided)) return 'changed';            // NOT the lock the decision was about
  rmSync(path, { force: true });
  return 'removed';
}

/**
 * Refresh `heartbeatAt` at a land step boundary, so a holder that is progressing never looks wedged.
 *
 * Guarded by the same field match as the takeover and the release: if the lock is no longer ours,
 * rewriting it would resurrect our identity over the live holder's — and that holder's own release would
 * then refuse to unlink a lock it no longer recognises, wedging landing for the whole repo. Losing the
 * lock is not made worse by saying nothing about it here; the step in flight is finished either way and
 * `releaseLock` reports it on the way out.
 */
export function heartbeat(path, token) {
  if (!sameOwner(readLock(path), token)) return;
  token.heartbeatAt = Date.now();
  writeFileSync(path, `${JSON.stringify(token)}\n`);
}

/**
 * Take the repo-global land lock, or exit 75 telling the orchestrator to retry. Returns the token that
 * `heartbeat` refreshes and `releaseLock` matches against, so a lock TAKEN OVER mid-land is not deleted
 * by the process it was taken from — that would hand a third land a free run while the second is still
 * merging.
 *
 * Staleness is `now − heartbeatAt`, never `now − startedAt`: see the LIVENESS note at the top of the
 * file. `startedAt` is identity and message material only.
 */
function acquireLock(path, key, waitMs, staleMs) {
  const deadline = Date.now() + waitMs;
  let takeovers = 0;

  for (;;) {
    const now = Date.now();
    const token = { pid: process.pid, key, startedAt: now, heartbeatAt: now };
    try {
      const fd = openSync(path, 'wx');
      try { writeSync(fd, `${JSON.stringify(token)}\n`); } finally { closeSync(fd); }
      return token;
    } catch (err) {
      if (err.code !== 'EEXIST') throw fail(`cannot create the land lock at ${path}: ${err.message}`);
    }

    const owner = readLock(path);
    if (owner === null) {                                        // released between our open and our read
      if (Date.now() >= deadline) throw fail(`the land lock at ${path} kept changing hands and "${key}" never got it within --wait-ms ${waitMs} — retry later`, EXIT_RETRY);
      continue;
    }

    const dead = !pidAlive(owner.pid);
    const idle = Date.now() - owner.heartbeatAt;
    if (dead || idle > staleMs) {
      if (takeovers >= MAX_TAKEOVERS) {
        throw unsafe(`the land lock at ${path} was taken over ${MAX_TAKEOVERS} times and keeps coming back (${describeHolder(owner)}) — something is recreating it; sort that out before landing "${key}"`);
      }

      const outcome = takeoverLock(path, owner);
      if (outcome === 'removed') {
        takeovers++;
        const age = Date.now() - owner.startedAt;
        process.stderr.write(`TAKING OVER the land lock at ${path} — ${describeHolder(owner)} ${dead ? 'is GONE' : `has not heartbeat for ${Math.round(idle / 1000)}s (started ${Math.round(age / 1000)}s ago), past --stale-ms ${staleMs}`}\n`);
      } else if (outcome === 'changed') {
        process.stderr.write(`the land lock at ${path} looked ${dead ? 'abandoned' : 'wedged'} (${describeHolder(owner)}) but CHANGED HANDS before it could be removed — left it alone, waiting again\n`);
      }

      if (Date.now() >= deadline) {
        throw fail(`the land lock at ${path} kept changing hands and "${key}" never got it within --wait-ms ${waitMs} — retry later`, EXIT_RETRY);
      }
      continue;
    }

    if (Date.now() >= deadline) {
      throw fail(`the land lock at ${path} is held by ${describeHolder(owner)} and did not clear within --wait-ms ${waitMs} — retry "${key}" later`, EXIT_RETRY);
    }
    sleepSync(Math.min(LOCK_POLL_MS, Math.max(deadline - Date.now(), 1)));
  }
}

/**
 * The last check before the ONE step that writes to the SHARED integration worktree.
 *
 * `heartbeatAt` is refreshed at step BOUNDARIES, so the gate — a whole build or test suite, and the step
 * this file itself calls the long one — is the stretch that can legitimately outrun `--stale-ms` and be
 * taken over while it is still running. `heartbeat` observes that loss and deliberately says nothing (the
 * step in flight finishes either way), which left the integration merge as the only unguarded write: a
 * land that had ALREADY lost the lock merged into integration anyway and reported exit 0, with the
 * takeover mentioned only in passing by `releaseLock` on the way out. Nothing else this land does touches
 * shared state — the accept commit and the sync merge are on the chain's own branch — so this one re-read,
 * the same field match `takeoverLock` applies before its own unlink, is what makes the serialization real.
 *
 * EXIT_RETRY rather than a new code: nothing has been merged, the chain keeps its synced and gated work,
 * and "run this land again later" is exactly what 75 already means to an orchestrator.
 */
function requireLockHeld(path, token, batch, key) {
  const owner = readLock(path);
  if (sameOwner(owner, token)) return;

  const now = owner === null ? 'it was REMOVED' : `it now belongs to ${describeHolder(owner)}`;
  throw fail(`the land lock at ${path} is NO LONGER held by "${key}" (${now}) — refusing to merge into ${intBranch(batch)} unserialized. Nothing was merged and ${chainBranch(batch, key)} keeps its synced, gated work: land "${key}" again later`, EXIT_RETRY);
}

function releaseLock(path, token) {
  const owner = readLock(path);
  if (owner === null) return;
  if (!sameOwner(owner, token)) {
    process.stderr.write(`the land lock at ${path} was TAKEN OVER by ${describeHolder(owner)} while this land ran — leaving it in place\n`);
    return;
  }
  rmSync(path, { force: true });
}

/**
 * `clean --batch` is the teardown that can also clear a lock a crashed land left behind — it is the only
 * other verb that knows this path. A lock whose owner is still running is left ALONE: the fix for a live
 * land is to wait for it, never to pull the lock out from under it.
 */
function removeDeadLock(path) {
  const owner = readLock(path);
  if (owner === null) return;

  if (pidAlive(owner.pid)) {
    process.stderr.write(`left the land lock at ${path} in place — ${describeHolder(owner)} is still running\n`);
    return;
  }
  rmSync(path, { force: true });
  process.stderr.write(`removed a STALE land lock at ${path} — ${describeHolder(owner)} is GONE\n`);
}

// =============================================================================
// clean — the two teardown forms; both leave the branch for the user
// =============================================================================

const TRASH_SCRIPT = fileURLToPath(new URL('./trash.mjs', import.meta.url));

// What git keeps in a worktree's git directory while an operation is unfinished, and the operation's
// name. `git worktree prune` deletes that directory outside the trash.
const OPERATION_MARKERS = [
  ['MERGE_HEAD', 'a merge'],
  ['CHERRY_PICK_HEAD', 'a cherry-pick'],
  ['REVERT_HEAD', 'a revert'],
  ['rebase-merge', 'a rebase'],
  ['rebase-apply', 'a rebase or am'],
  ['BISECT_LOG', 'a bisect'],
  // Outlives CHERRY_PICK_HEAD and REVERT_HEAD once a conflicted pick of a multi-commit sequence is
  // committed by hand.
  ['sequencer', 'a cherry-pick or revert sequence'],
];

// A rebase or bisect detaches HEAD, and git still counts the worktree as on the branch that operation
// returns to (is_worktree_being_rebased, is_worktree_being_bisected). BISECT_START holds an object id
// instead of a branch name when the bisect started detached.
const REBASE_HEAD_NAMES = ['rebase-merge/head-name', 'rebase-apply/head-name'];
const OBJECT_ID_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

// A file listing, such as the ignored files of a node_modules tree, can pass Node's 1 MiB default child-output cap.
const LISTING_MAX_BUFFER = 256 * MIB;
// Every ignored file by name, the files inside an ignored directory included, each name ended by a NUL. A
// directory that holds its own repository is one entry ending in `/`.
const IGNORED_LIST_ARGS = ['ls-files', '-z', '--others', '--ignored', '--exclude-standard'];
// Every untracked file that no ignore rule matches, the files inside an untracked directory included, each name ended by
// a NUL. A directory that holds its own repository is one entry ending in `/`.
const UNTRACKED_LIST_ARGS = ['ls-files', '-z', '--others', '--exclude-standard'];

/** Whether `path` exists. throwIfNoEntry covers only ENOENT, and a POSIX path under a file fails with ENOTDIR. */
function pathExists(path) {
  try {
    return statSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch (err) {
    if (err.code === 'ENOTDIR') return false;
    throw err;
  }
}

/** Whether a file or a link, a dangling one too, sits at `path`. ENOTDIR reads as nothing there, as in `pathExists`. */
function isFileOrLink(path) {
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === false;
  } catch (err) {
    if (err.code === 'ENOTDIR') return false;
    throw err;
  }
}

/** A file's trimmed text, or '' when it cannot be read. */
function readTrimmed(file) {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

const FOLDS_CASE = foldsCase(process.platform);
const caseKey = (p) => (FOLDS_CASE ? resolve(p).toLowerCase() : resolve(p));

const pruneCommand = (repo) => `git -C ${shellQuote(repo)} worktree prune`;
/** The by-hand removal a refusal names, which trashes each target and then prunes. */
const handRemoval = (repo, targets) => `node ${shellQuote(TRASH_SCRIPT)} ${targets.map(shellQuote).join(' ')} and then run ${pruneCommand(repo)}`;
const cannotRemove = (path, reason) => unsafe(`cannot remove the worktree at ${path}. ${reason}`);

/** Each `--git-path` answer for `names` in `cwd`, as an absolute path. */
function gitPaths(cwd, names) {
  const out = mustGit(cwd, ['rev-parse', ...names.flatMap((name) => ['--git-path', name])], `resolving the git paths of ${cwd}`);
  return outputLines(out).map((p) => (isAbsolute(p) ? p : resolve(cwd, p)));
}

/**
 * Each directory under `<git-common-dir>/worktrees`, keyed by the `caseKey` of the `.git` path its
 * `gitdir` file records. It is read from the repo, so a worktree whose folder is gone still has one.
 */
export function worktreeAdminDirs(repo) {
  // Input
  const typedRoot = join(gitCommonDir(repo), 'worktrees');
  // git lists worktree paths in physical form, so a relative gitdir must resolve from the physical root,
  // not from a --repo typed through a symlink, junction or subst drive.
  const root = pathExists(typedRoot) ? realpathSync.native(typedRoot) : typedRoot;
  const dirs = (pathExists(root) ? readdirSync(root) : []).map((id) => join(root, id));
  const byDotGit = new Map();

  // Process
  for (const dir of dirs) {
    // A `gitdir` file may hold a path relative to its own directory (worktree.useRelativePaths).
    const recorded = readTrimmed(join(dir, 'gitdir'));
    if (recorded) byDotGit.set(caseKey(resolve(dir, recorded)), dir);
  }

  // Output
  return byDotGit;
}

/** The branch an unfinished rebase or bisect in the worktree git directory `gitDir` returns to, or ''. */
function heldBranch(gitDir) {
  // Input
  const headName = REBASE_HEAD_NAMES.map((name) => readTrimmed(join(gitDir, name))).find(Boolean) ?? '';
  const bisectStart = readTrimmed(join(gitDir, 'BISECT_START'));
  const rebased = shortBranch(headName);

  // Output
  if (rebased) return rebased;
  if (bisectStart && !OBJECT_ID_RE.test(bisectStart)) return bisectStart;
  return '';
}

/**
 * `listWorktrees` as `clean` reads it. Each linked entry gains `gitDir`, its directory under
 * `<git-common-dir>/worktrees` or null, and a detached one takes the branch its rebase or bisect holds,
 * so `clean --key` finds and refuses it and `clean --batch` counts it as a registered chain.
 */
function worktreesForClean(repo) {
  const entries = listWorktrees(repo);
  const byDotGit = worktreeAdminDirs(repo);
  return entries.map((e) => {
    const gitDir = e.main ? null : byDotGit.get(caseKey(join(e.path, '.git'))) ?? null;
    return { ...e, gitDir, branch: e.branch || (gitDir ? heldBranch(gitDir) : '') };
  });
}

/**
 * Whether a folder exists at `path` and its `.git` file points at `gitDir`. git reads whatever repository
 * holds a folder, so no check may run git in the folder before this one passes.
 */
function linksBack(path, gitDir) {
  const text = readTrimmed(join(path, '.git'));
  const target = text.startsWith('gitdir: ') ? text.slice('gitdir: '.length).trim() : '';
  if (!target || !gitDir) return false;
  try {
    return caseKey(realpathSync.native(resolve(path, target))) === caseKey(realpathSync.native(gitDir));
  } catch {
    return false;
  }
}

/**
 * The unlanded files of the worktree at `path` as a one-line list of at most `cap` names, or '' when it is
 * clean. A status listing that passes the output cap is never empty, so it proves the tree dirty.
 */
function unlandedFiles(path, cap) {
  try {
    return fileList(outputLines(mustGit(path, STATUS_ARGS, `reading the status of ${path}`)), cap);
  } catch (err) {
    if (!err.overflow) throw err;
    return `its status listing passed the ${NODE_DEFAULT_MAX_BUFFER / MIB} MiB output cap`;
  }
}

/** The `[marker, name]` of the operation unfinished in the worktree at `path`, or null. */
function operationInProgress(path) {
  const markers = gitPaths(path, OPERATION_MARKERS.map(([name]) => name));
  return OPERATION_MARKERS.find((_, i) => pathExists(markers[i])) ?? null;
}

/**
 * Why the existing folder of the worktree at `path` must not go to the trash, or null. `entries` is the caller's
 * listing of the repo's worktrees, whose main worktree is the --repo the in-repo refusal names, and `unlandedAdvice` is
 * what the unlanded-work refusal tells the operator to do. `discard` lets unlanded work and an unfinished operation go
 * with the folder.
 */
function folderProblem(repo, path, entries, { discard, unlandedAdvice }) {
  // Input
  const mainPath = entries[0].path;
  const real = realpathSync.native(path);
  const cwd = realpathSync.native(process.cwd());
  const repoReal = realpathSync.native(repo);
  const nested = entries.filter((e) => {
    const other = realpathLoose(e.path);
    return other !== real && isWithin(other, real, FOLDS_CASE);
  });
  const operation = discard ? null : operationInProgress(path);
  const dirty = discard ? '' : unlandedFiles(path);

  // Process
  if (isWithin(cwd, real, FOLDS_CASE)) return `The working directory ${cwd} is inside it. Change to a directory outside it and run this command again.`;
  if (isWithin(repoReal, real, FOLDS_CASE)) {
    return `The --repo path ${repo} is inside it, and the prune after the move runs there. Run this command again with --repo ${shellQuote(mainPath)}.`;
  }
  if (nested.length > 0) {
    return `It holds the registered worktree${nested.length === 1 ? '' : 's'} ${nested.map((e) => e.path).join(', ')}, and the prune after the move would drop ${nested.length === 1 ? 'its' : 'their'} registration with any unlanded work. Close or move ${nested.length === 1 ? 'it' : 'them'} first, then run this command again.`;
  }
  if (operation) {
    return `It has ${operation[1]} in progress (${operation[0]}), and "git worktree prune" would delete that state outside the trash. Finish or abort it there, then run this command again.`;
  }
  if (dirty) {
    return `It holds work that has not landed (${dirty}), so ${unlandedAdvice}.`;
  }

  // Output
  return null;
}

/**
 * How many ignored files go to the trash with the folder, or null when their names pass the listing cap.
 * The status check passes over them. The count only informs stderr, so an overflow never blocks the move.
 */
function ignoredFileCount(path) {
  // Input
  let out = '';
  let count = 0;
  try {
    out = mustGit(path, IGNORED_LIST_ARGS, `listing the ignored files of ${path}`, { maxBuffer: LISTING_MAX_BUFFER });
  } catch (err) {
    if (err.overflow) return null;
    throw err;
  }

  // Process
  // `-z` ends each name with a NUL, so counting NULs counts the names without building a string for each.
  for (let i = out.indexOf('\0'); i !== -1; i = out.indexOf('\0', i + 1)) count++;

  // Output
  return count;
}

/** The action that clears each measured cause of a refused trash move, keyed by the TrashError's `causeId`. */
const TRASH_CLEARING = {
  // `trashWorktree` has already moved the worktree to a short path, or found none shorter, so a deep folder in it is
  // what is left to move.
  [REFUSAL_CAUSES.longPath]: (_, path) => `A shorter --dir given to open or init keeps later worktrees short. To clear the cause, move the deepest ignored folder in ${shellQuote(path)}, such as a dependency folder, to a shorter path and trash it there with node ${shellQuote(TRASH_SCRIPT)} <shorter path>`,
  [REFUSAL_CAUSES.held]: () => 'The holder may be a process whose working directory is inside the folder, such as a test runner or a dev server. To clear the cause, end the holding process',
  [REFUSAL_CAUSES.denied]: () => 'To clear the cause, end the process that holds the file open, or restore the right to delete the folder and its files',
  [REFUSAL_CAUSES.reservedName]: () => "To clear the cause, rename that entry through its \\\\?\\ path, such as with PowerShell's Rename-Item -LiteralPath '\\\\?\\<path>' -NewName '<name>_'",
};
const CLEAR_NAMED_CAUSE = () => 'To clear the cause, act on the reason the trash names';
/** TRASH_CLEARING for a scratch folder, which no git command moves. */
const SCRATCH_CLEARING = {
  ...TRASH_CLEARING,
  [REFUSAL_CAUSES.longPath]: () => `To clear the cause, move the folder to a shorter path and trash it there with node ${shellQuote(TRASH_SCRIPT)} <shorter path>`,
};
const SCRATCH_DIR = 'scratch';
const SCRATCH_DONE = 'every step before the scratch trash is done';
// NAME_RE starts every name with a letter or digit, so no folder `open` or `init` makes starts with this prefix.
const SHORT_NAME_PREFIX = 'aipg-_';
// Fixed length, so a worktree that `trashWorktree` already moved finds no shorter path and is never moved twice.
const SHORT_ID_LENGTH = 6;
const shortName = (n) => `${SHORT_NAME_PREFIX}${n.toString(36).padStart(SHORT_ID_LENGTH, '0')}`;
const isShortName = (name) => foldName(name).startsWith(SHORT_NAME_PREFIX);

/** The exit-40 error for `err`, which `trash` threw, with the text `refusal(reason, causeId)` or `unconfirmed(reason)` gives. */
function trashFailure(err, refusal, unconfirmed) {
  const state = err instanceof TrashError ? err.state : 'unknown';
  const reason = err instanceof TrashError ? err.reason : err.message;
  return unsafe(state === 'refused' ? refusal(reason, err.causeId) : unconfirmed(reason));
}

/**
 * Moves `path` to the trash and returns the outcome, or exits 40 with the text `refusal(reason, causeId)` gives for a
 * refused move or `unconfirmed(reason)` gives for an unknown one.
 */
function trashOrExit(path, refusal, unconfirmed) {
  try {
    return trash(path);
  } catch (err) {
    throw trashFailure(err, refusal, unconfirmed);
  }
}

/** The sentence that names removing the worktree folder another way as the user's decision, since it deletes the folder permanently. */
const permanentRemoval = (repo) => `If the cause cannot be cleared, removing the folder another way deletes it permanently and is the user's decision, and once the user has removed it, run ${pruneCommand(repo)}, then run this command again.`;

/**
 * The texts of a refused and an unknown trash move of the worktree at `path`. A refused move left every file in place
 * and an unknown one may have moved part of it, so neither may prune. A refusal ends on the clearing action and the rerun.
 */
const worktreeRefusal = (repo, path) => (reason, causeId) => `the trash refused the worktree at ${path} (${reason}), so it stays registered and intact and nothing was pruned. ${permanentRemoval(repo)} ${(TRASH_CLEARING[causeId] ?? CLEAR_NAMED_CAUSE)(repo, path)}, then run this command again.`;
const worktreeUnconfirmed = (path) => (reason) => `the trash could not confirm where the worktree at ${path} went (${reason}), so nothing was pruned. Check the trash for it, then run this command again.`;

/** Moves the worktree folder at `path` to the trash and returns the outcome, or exits 40 as `worktreeRefusal` says. */
function moveToTrash(repo, path) {
  return trashOrExit(path, worktreeRefusal(repo, path), worktreeUnconfirmed(path));
}

/** Whether `err` is the trash's refusal of a tree that holds a path too long for the volume's Recycle Bin. */
const isLongPathRefusal = (err) => err instanceof TrashError && err.state === 'refused' && err.causeId === REFUSAL_CAUSES.longPath;

/**
 * `{ path, create }` for the move `trashWorktree` makes of the worktree at `path`, or null when the destination is no
 * shorter. The destination's parent folder is the worktree root folder `open` uses, when `open` would not refuse it and
 * it shares the worktree's path root, else the worktree's own parent folder. The destination's name is the first
 * `shortName` that no entry of that parent folder holds. `create` is the worktree root folder the move creates first, or null.
 */
function shortDestination(repo, path) {
  // Input
  const real = realpathLoose(path);
  const listing = listingOnce(repo);
  let root = null;
  let parent = dirname(path);
  let taken = null;
  let n = 0;
  let destination = '';
  try {
    root = worktreeRoot(repo, process.env, process.platform, listing);
  } catch (err) {
    if (err.exitCode === undefined) throw err;
  }

  // Process
  // Real paths, since a link may reach another volume from a folder on this one, and the move uses the link's target.
  if (root && !rootHolder(root, listing) && sharesPathRoot(realpathLoose(root.dir), real)) parent = root.dir;
  else root = null;
  // `git worktree move` records the real path, so a destination built through a link would look shorter on every rerun.
  parent = realpathLoose(parent);
  try {
    taken = new Set(pathExists(parent) ? readdirSync(parent).map(foldName) : []);
  } catch (err) {
    throw unsafe(`the trash refused the worktree at ${path} for a path too long for its Recycle Bin, and reading the folder ${parent} to move it to a shorter path failed (${err.message}), so it stays registered and intact and nothing was pruned. To clear the cause, act on that error, then run this command again.`);
  }
  while (taken.has(foldName(shortName(n)))) n++;
  destination = join(parent, shortName(n));

  // Output
  if (destination.length >= real.length) return null;
  return { path: destination, create: root && !pathExists(root.dir) ? root : null };
}

/**
 * Moves the worktree at `path` to `destination` from `shortDestination` with `git worktree move`, which keeps its
 * registration and branch, or exits 40 with it registered and intact at `path`. A derived worktree root folder created
 * for a failed move is removed again when it is empty. `git worktree move` moves a worktree into a destination folder
 * that exists, so a folder another process made there after `shortDestination` read its parent exits 40 too.
 */
export function moveWorktree(repo, path, destination) {
  // Input
  const refused = `the trash refused the worktree at ${path} for a path too long for its Recycle Bin`;
  const kept = `so it stays registered and intact at ${path} and nothing was pruned`;
  const created = destination.create;
  const landed = caseKey(realpathLoose(destination.path));
  let moved = null;

  // Process
  if (created) {
    try {
      mkdirSync(created.dir, { recursive: true });
    } catch (err) {
      throw unsafe(`${refused}, and creating the worktree root folder ${created.dir} to move it to a shorter path failed (${err.message}), ${kept}. To clear the cause, act on that error, then run this command again.`);
    }
  }
  moved = git(repo, ['worktree', 'move', path, destination.path]);
  if (moved.code !== 0) {
    if (created?.derived) removeIfEmpty(created.dir);
    throw unsafe(`${refused}, and git worktree move to ${destination.path} failed: ${gitError(moved)}, ${kept}. ${permanentRemoval(repo)} To clear the cause, act on git's reason, then run this command again.`);
  }
  if (!listWorktrees(repo).some((e) => caseKey(realpathLoose(e.path)) === landed)) {
    throw unsafe(`${refused}, and git worktree move put it inside ${destination.path}, a folder another process made after this command chose that path, so it is registered at ${join(destination.path, basename(path))} and nothing was trashed or pruned. To clear the cause, run this command again, which moves it to a free short path.`);
  }

  // Output
  process.stderr.write(`moved the worktree from ${path} to ${destination.path}, since the trash refused it for a path too long for its Recycle Bin\n`);
}

/**
 * Moves the worktree folder at `path` to the trash and returns `{ moved, at, created }`: the outcome, the path the
 * folder left, and the worktree root folder created for a move or null. A refusal for a path too long for the Recycle
 * Bin moves the worktree once to a shorter path (see `shortDestination`) and trashes it there. Any other refusal, an
 * unknown outcome, or no shorter path exits 40 as `moveToTrash` does.
 */
function trashWorktree(repo, path) {
  // Input
  const refusal = worktreeRefusal(repo, path);
  const unconfirmed = worktreeUnconfirmed(path);
  let first = null;
  let destination = null;

  // Process
  try {
    return { moved: trash(path), at: path, created: null };
  } catch (err) {
    first = err;
  }
  if (!isLongPathRefusal(first)) throw trashFailure(first, refusal, unconfirmed);
  destination = shortDestination(repo, path);
  if (!destination) throw trashFailure(first, refusal, unconfirmed);
  moveWorktree(repo, path, destination);

  // Output
  return { moved: moveToTrash(repo, destination.path), at: destination.path, created: destination.create };
}

/**
 * The lstat of the scratch entry at `path`, or null when nothing is there, such as under a state dir that is a file.
 * A read that fails otherwise exits 40, since every step before the scratch trash is done.
 */
function scratchStat(path) {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) ?? null;
  } catch (err) {
    if (err.code === 'ENOTDIR') return null;
    throw unsafe(`${SCRATCH_DONE}, but reading the scratch folder at ${path} failed (${err.message}), so it stays in place. To clear the cause, act on that error, then run this command again.`);
  }
}

/** The exit-40 text for a refused trash of the scratch entry at `path`, whose lstat is `stat`. */
function scratchRefusal(path, stat, reason, causeId) {
  if (stat.isSymbolicLink()) {
    return `${SCRATCH_DONE}, but the trash refused the scratch link at ${path} (${reason}), so it stays in place and the folder it points to was never read. To clear the cause, remove the link itself, which leaves the folder it points to in place, then run this command again.`;
  }
  return `${SCRATCH_DONE}, but the trash refused the scratch folder at ${path} (${reason}), so it stays in place. If the cause cannot be cleared, removing the folder another way deletes it permanently and is the user's decision, and once the user has removed it, run this command again. ${(SCRATCH_CLEARING[causeId] ?? CLEAR_NAMED_CAUSE)()}, then run this command again.`;
}

/**
 * The last step of `clean` and `close`: moves the scratch folder of each of `stateDirs` to the trash. A state dir with
 * no scratch folder is skipped, so the same command run again after a refusal finishes the folders left.
 */
function trashScratch(stateDirs) {
  for (const stateDir of stateDirs) {
    const path = join(stateDir, SCRATCH_DIR);
    // lstat, so a link named scratch reaches the trash, which refuses it, and is never followed.
    const stat = scratchStat(path);
    if (!stat) {
      process.stderr.write(`no ${SCRATCH_DIR} folder in ${stateDir}, so none went to the trash\n`);
      continue;
    }
    const moved = trashOrExit(path,
      (reason, causeId) => scratchRefusal(path, stat, reason, causeId),
      (reason) => `${SCRATCH_DONE}, but the trash could not confirm where the scratch folder at ${path} went (${reason}). Check the trash for it, then run this command again.`);
    process.stderr.write(`${movedText(path, moved)}\n`);
  }
}

/** The stderr line for `path`, which `trashOrExit` or `moveToTrash` moved to the trash as `moved` says. */
function movedText(path, moved) {
  return `moved ${path} to the trash at ${moved.location}${moved.verified ? '' : ' (unverified, the trash is not readable)'}`;
}

/**
 * Refuses, with exit 40 and nothing changed, the main worktree, a worktree no gitdir file records, a locked one, and
 * one whose present folder does not link back. It runs no git call in the folder, so it may run before any check that does.
 */
function requireStructural(repo, entry) {
  // Input
  const { path, gitDir } = entry;

  // Process
  // Runs before the gitDir check, since the main worktree has no directory under worktrees/ either.
  if (entry.main) {
    throw cannotRemove(path, `It is the main worktree of the repo, whose .git holds the repository itself, so it is never removed. Switch it to another branch with git -C ${shellQuote(path)} switch <branch>, then run this command again.`);
  }
  if (!gitDir) {
    throw cannotRemove(path, `No gitdir file in the worktrees directory of ${repo} records it, so its git directory cannot be checked. Compare those files with git -C ${shellQuote(repo)} worktree list --porcelain.`);
  }
  if (entry.locked) {
    throw cannotRemove(path, `It is locked${entry.lockReason ? ` (${entry.lockReason})` : ''}, and "git worktree prune" keeps a locked worktree. If no process uses it, run git -C ${shellQuote(repo)} worktree unlock ${shellQuote(path)} and run this command again.`);
  }
  if (pathExists(path) && !linksBack(path, gitDir)) {
    throw cannotRemove(path, `Its .git file does not point at its git directory ${gitDir}, so the folder there may hold another repository. If the folder is this worktree, run git -C ${shellQuote(repo)} worktree repair ${shellQuote(path)}. Otherwise move the folder elsewhere. Then run this command again.`);
  }
}

/**
 * Refuses, with exit 40 and nothing changed, a worktree whose removal could lose work or reach another
 * folder, and returns whether its folder is present. An engine run leaves its accepted work staged, or
 * committed in develop's commit mode (tests/CLAUDE.md §4). Staged work has not landed, so a dirty tree is
 * refused. A folder already gone skips the checks that read it. `entries` is a listing from `worktreesForClean`
 * that no step since has changed by adding, removing or pruning a worktree. `entry` is the worktree's entry in
 * `entries` or in an earlier listing from `worktreesForClean`.
 * `discard` lets unlanded work and an unfinished operation go to the trash with the folder, and
 * `unlandedAdvice` replaces the land, commit or by-hand trash that the unlanded-work refusal names.
 */
function checkRemovable(repo, entry, entries, { discard = false, unlandedAdvice = '' } = {}) {
  requireStructural(repo, entry);

  // Input
  const { path, gitDir } = entry;
  const present = pathExists(path);
  const modules = join(gitDir, 'modules');
  const hasModules = pathExists(modules);
  // The by-hand prune deletes the submodule git directories, so every by-hand removal trashes them first.
  const byHand = handRemoval(repo, [present ? path : null, hasModules ? modules : null].filter(Boolean));
  const advice = unlandedAdvice || `land or commit it, or trash the folder${hasModules ? ` and the submodule git directories in ${modules}` : ''} by hand with ${byHand}`;
  let problem = null;

  // Process
  problem = present ? folderProblem(repo, path, entries, { discard, unlandedAdvice: advice }) : null;
  if (problem) throw cannotRemove(path, problem);
  if (hasModules) {
    throw cannotRemove(path, `It holds submodule git directories in ${modules}, which "git worktree prune" would delete outside the trash. Trash ${present ? 'the folder and that directory' : 'that directory'} by hand with ${byHand}.`);
  }

  // Output
  return present;
}

/**
 * Moves a registered worktree's folder to the trash and prunes its registration, once `checkRemovable`
 * passes with `entries` and `opts`. `git worktree remove` is never run, since it deletes the folder and its ignored
 * files permanently. A folder already gone is pruned. A discard lists on stderr the work it trashed, the
 * operation whose state the prune deletes, and the detached HEAD of a rebase or bisect. Last, `removeEmptyFolders`
 * removes the folders the worktree leaves empty, judged by the folder it sat in before any move of `trashWorktree`,
 * and a derived worktree root folder created for that move is removed when it is empty.
 */
function removeWorktree(repo, entry, entries, opts = {}) {
  // Input
  const { path } = entry;
  const present = checkRemovable(repo, entry, entries, opts);
  const work = present && opts.discard ? unlandedFiles(path, Infinity) : '';
  const operation = present && opts.discard ? operationInProgress(path) : null;
  // A commit made during a rebase or bisect is reachable only from its detached HEAD, which the prune deletes.
  const detachedAt = operation && !headRef(path) ? commitOf(path, 'HEAD') : '';
  const recovery = detachedAt ? `. Its detached HEAD was ${detachedAt}. To recover a commit made during it before git gc expires it, run git -C ${shellQuote(repo)} branch <name> ${detachedAt}` : '';
  let ignored = null;
  let ignoredText = '';
  let trashed = { moved: null, at: path, created: null };
  let pruned = [];

  // Process
  if (present) {
    ignored = ignoredFileCount(path);
    ignoredText = ignored === null
      ? `an uncounted number of ignored files, whose names pass the ${LISTING_MAX_BUFFER / MIB} MiB listing cap`
      : `${ignored} ignored file${ignored === 1 ? '' : 's'}`;
    trashed = trashWorktree(repo, path);
    process.stderr.write(`${movedText(trashed.at, trashed.moved)}, with ${ignoredText}\n`);
    if (work) process.stderr.write(`discarded the uncommitted work it held: ${work}\n`);
    if (operation) process.stderr.write(`discarded ${operation[1]} in progress, whose state (${operation[0]}) the prune deletes${recovery}\n`);
  } else {
    process.stderr.write(`the folder ${path} was already gone, so only its registration is pruned\n`);
  }
  mustGit(repo, ['worktree', 'prune'], 'git worktree prune');
  pruned = listWorktrees(repo);

  // Output
  if (pruned.some((e) => caseKey(realpathLoose(e.path)) === caseKey(realpathLoose(trashed.at)))) {
    throw unsafe(`${trashed.at} is still registered after "git worktree prune". Check its entry in git -C ${shellQuote(repo)} worktree list --porcelain, then run this command again.`);
  }
  removeEmptyFolders(repo, path, pruned);
  if (trashed.created?.derived) removeIfEmpty(trashed.created.dir);
}

/**
 * The folder name `init`, `prep` or `open` gave the worktree of an entry of `worktreesForClean`. The long path move of
 * `trashWorktree` renames the folder to a `shortName`, and `git worktree move` keeps the name of its directory under
 * `<git-common-dir>/worktrees`.
 */
const givenName = ({ path, gitDir }) => basename(isShortName(basename(path)) && gitDir ? gitDir : path);

/** `givenName` by `foldName`. */
const madeName = (entry) => foldName(givenName(entry));

/** Whether this tool makes `branch`: a chain's, a batch's integration branch or the branch of a single change. */
const isMadeBranch = (branch) => chainParts(branch) !== null || /^aipg\/[^/]+$/.test(branch);

/** The folder name this tool gives the worktree of `branch`, a branch `isMadeBranch` passes. */
const folderOf = (branch) => chainDir(branch.split('/').at(-1));

/**
 * The first linked worktree of `entries` in a folder one of `folders` names that is off its branch, or null. The
 * folder decides which branch is its own, since a switch can take a worktree to any branch of a form this tool makes.
 * A worktree with the record of `prep` is left out, since that record names its branch.
 */
function findStray(entries, folders) {
  const names = new Set(folders.map(foldName));
  const onOwnBranch = (e) => isMadeBranch(e.branch) && foldName(folderOf(e.branch)) === madeName(e);
  return entries.find((e) => !e.main && !recordedChain(e) && names.has(madeName(e)) && !onOwnBranch(e) && pathExists(e.path)) ?? null;
}

/**
 * The integration branch the folder of `entry` is named for, or ''. `init` alone makes a folder of that form with no
 * record, so the name holds also once the branch was renamed or deleted. An operator may have moved the worktree of the
 * branch `entry` has checked out to a folder of that form, which the name of its git directory tells.
 */
function integrationOfFolder(entry) {
  const branch = givenName(entry).replace(/^aipg-(?=int-)/, 'aipg/');
  const moved = isMadeBranch(entry.branch) && foldName(folderOf(entry.branch)) === foldName(basename(entry.gitDir ?? ''));
  return isIntegration(branch) && !moved ? branch : '';
}

/**
 * Exit 40, from `verb`, when `entry` is the worktree of another branch than the one it has checked out, since a
 * removal by the branch alone would trash that other worktree. The branch `prep` recorded decides. Without a record the
 * folder name does, and `open` names a folder as `prep` does, so the message names each of `targets`, from
 * `localBranchTargets`, the worktree may belong to. When it names none of them, `integrationOfFolder` decides.
 */
function refuseBorrowed(targets, entry, verb) {
  // Input
  const recorded = recordedChain(entry);
  const named = [...targets.keys()].filter((b) => isMadeBranch(b) && foldName(folderOf(b)) === madeName(entry));
  const owners = recorded ? [recorded] : named;
  const own = owners[0] ?? integrationOfFolder(entry);

  // Process
  if (entry.main || !own || own === entry.branch || owners.includes(entry.branch) || !pathExists(entry.path)) return;

  // Output
  throw offBranch(entry.path, entry.branch, own, targets.has(own), owners.slice(1), verb);
}

/**
 * Exit 40 for a chain worktree that a detached HEAD or a switch took off its branch, for a chain branch whose
 * `chainParts` pass `matches`. Read as no worktree, it would lose the shared hook with its work still in it. The
 * branch `prep` recorded finds it also once that branch was renamed or deleted.
 */
function refuseStrayChain(repo, entries, matches) {
  // Input
  const isMatch = (branch) => chainParts(branch) !== null && matches(chainParts(branch));
  const targets = localBranchTargets(repo);
  const recorded = entries.find((e) => isMatch(recordedChain(e)) && e.branch !== recordedChain(e) && pathExists(e.path));
  const stray = recorded ?? findStray(entries, [...targets.keys()].filter(isMatch).map(folderOf));

  // Output
  if (stray) refuseBorrowed(targets, stray, 'clean');
}

function cleanChain(repo, key) {
  const entries = worktreesForClean(repo);
  const entry = findChain(entries, key);
  if (!entry) {
    refuseStrayChain(repo, entries, (parts) => foldName(parts.key) === foldName(key));
    // Idempotent on purpose: teardown runs after every chain, including ones that never got a worktree.
    process.stderr.write(`no worktree on aipg/<batch>/${key} — nothing to remove\n`);
    git(repo, ['worktree', 'prune']);
    removeEmptyFolders(repo);
    return;
  }
  refuseBorrowed(localBranchTargets(repo), entry, 'clean');
  removeWorktree(repo, entry, entries);
  process.stderr.write(`kept branch ${entry.branch}\n`);
  process.stdout.write(`${entry.path}\n`);
}

function cleanBatch(repo, batch) {
  const entries = worktreesForClean(repo);
  const entry = findBranch(entries, intBranch(batch));
  const stray = entry ? null : findStray(entries, [intDir(batch)]);
  if (stray) throw offBranch(stray.path, stray.branch, intBranch(batch), isLocalBranch(repo, intBranch(batch)), [], 'clean');
  if (!entry) {
    // The hook path is only resolvable from a linked worktree (M27) and this tool never guesses at a
    // path it would DELETE — so with the integration worktree already gone, the hook stays.
    process.stderr.write(`no worktree on ${intBranch(batch)} — nothing to remove, and the hook was left alone (its path resolves only from a linked worktree)\n`);
    git(repo, ['worktree', 'prune']);
    removeEmptyFolders(repo);
    return;
  }
  refuseBorrowed(localBranchTargets(repo), entry, 'clean');

  // The hook is ONE file shared by every worktree of the repo, so tearing the batch down while a chain of
  // it is still checked out un-protects that chain SILENTLY — measured: after the hook went, `git stash
  // push -u` in the surviving worktree was accepted and its work landed on the shared refs/stash stack,
  // which is the M25 hazard the hook exists to prevent. Chains go first; this is the ordering precondition.
  const stranded = batchChains(entries, batch);
  if (stranded.length) {
    throw unsafe(`batch "${batch}" still has ${stranded.length} chain worktree(s) registered (${stranded.map((e) => e.branch).join(', ')}) — run "clean --key <chain>" on each first; removing the shared reference-transaction hook now would leave them open to the refs/stash hazard it exists to prevent`);
  }
  refuseStrayChain(repo, entries, (parts) => parts.batch === batch);

  // The hook and the land lock resolve only from a linked worktree (M27), so both are resolved before the
  // worktree goes away. A folder already gone leaves both alone, and `removeWorktree` refuses a folder
  // that is not the worktree. A dead lock goes only after the removal succeeds, so a refused clean
  // changes nothing.
  const linked = linksBack(entry.path, entry.gitDir);
  const hook = linked ? hookPath(entry.path) : null;
  const lock = linked ? lockPath(entry.path) : null;
  const state = hook ? hookState(hook) : 'unresolved';
  removeWorktree(repo, entry, entries);
  if (lock) removeDeadLock(lock);

  if (state === 'ours') {
    rmSync(hook, { force: true });
    process.stderr.write(`removed the AIPG reference-transaction hook at ${hook}\n`);
  } else if (state === 'foreign') {
    process.stderr.write(`left a FOREIGN reference-transaction hook in place at ${hook}\n`);
  } else if (state === 'unresolved') {
    process.stderr.write(`left the hook and any land lock alone, since their paths resolve only from a linked worktree\n`);
  }
  process.stderr.write(`kept branch ${intBranch(batch)}. Merge it where you want it.\n`);
  process.stdout.write(`${entry.path}\n`);
}

function clean(opt) {
  const repo = requireRepo(opt);
  const hasKey = opt.key !== undefined;
  const hasBatch = opt.batch !== undefined;
  if (hasKey === hasBatch) {
    throw fail(`clean takes exactly one of --key <chain> or --batch <name> (${hasKey ? 'both were given' : 'neither was given'})`);
  }
  const name = requireName(opt, hasKey ? 'key' : 'batch');
  const stateDirs = requireStateDirs(opt);
  if (hasKey) cleanChain(repo, name);
  else cleanBatch(repo, name);
  trashScratch(stateDirs);
}

// =============================================================================
// land — the serialized half: lock, commit, scope report, sync, gate, merge
// =============================================================================

/**
 * Is every commit of the chain branch already contained in integration? That — not the state of the
 * working tree — is what "this chain has nothing to land" actually means.
 */
const isLanded = (worktree, batch, key) => contains(worktree, headsRef(intBranch(batch)), headsRef(chainBranch(batch, key)));

/**
 * Step 2. Commit the ACCEPTED index — index-only, never `-a`: work an engine left unstaged was not
 * accepted, so it is never committed and the land refuses while it remains. When the commit fails, the
 * split below is what separates "this chain finished with nothing to land" from "this chain's accepted
 * work is about to be left behind", and they must never share an exit code. The orchestrator moves on
 * from 10 and never lands that work.
 *
 * A clean tree over an empty index is NOT nothing-to-land on its own. It is also what the recovery this
 * tool prescribes leaves behind: `syncFromIntegration`'s exit 20 says "resolve it on <chain> and land
 * again", git's own conflict output says "fix conflicts and then commit the result", and once that commit
 * exists the tree is clean and the index empty while the BRANCH carries a merge integration has never
 * seen. Hence the branch-level question, which is the one exit 10 is really about.
 */
function commitAccepted(worktree, batch, key) {
  // git prints a line per file here and in both merges, which nothing reads on success.
  const commit = git(worktree, ['commit', '--quiet', '-m', `${key}: accepted`], HOOK_ROOM);
  if (commit.code === 0) {
    // The gate runs in this tree and the land merges only the commit, so leftover work would be judged
    // and then left behind.
    const left = porcelainLines(worktree);
    if (!left.length) return;
    throw unsafe(`"${key}" committed its accepted index, but ${worktree} still holds work that was NOT accepted (${fileList(left)}) — the gate would judge it and the land would leave it behind; "git add" it if it passed review (develop-cycle's passed-but-unstaged halt), or save it outside the tree and discard it ("git stash" is refused here), then land again`);
  }

  const indexClean = git(worktree, ['diff', '--cached', '--quiet']).code === 0;
  if (!indexClean) {
    throw unsafe(`cannot commit the accepted index of "${key}" in ${worktree}: ${firstLine(commit.stderr) || firstLine(commit.stdout) || `git commit exited ${commit.code}`}`);
  }

  const lines = porcelainLines(worktree);
  if (!lines.length) {
    if (!isLanded(worktree, batch, key)) {
      process.stderr.write(`no accept commit for "${key}": ${worktree} is clean, but ${chainBranch(batch, key)} carries commits ${intBranch(batch)} does not have — landing those\n`);
      return;
    }
    throw fail(`nothing to land for "${key}" — its index is empty, ${worktree} is clean and ${chainBranch(batch, key)} is already contained in ${intBranch(batch)}, so that run accepted no work`, EXIT_NOTHING);
  }

  // An intent-to-add entry reads as an EMPTY index (`git diff --cached --quiet` is happy) while carrying
  // a real, uncommitted file — commit it and the file lands as a zero-byte placeholder.
  const ita = lines.filter((l) => l.startsWith(' A'));
  if (ita.length) {
    throw unsafe(`"${key}" has ${ita.length} residual intent-to-add entr${ita.length === 1 ? 'y' : 'ies'} in ${worktree} (${fileList(ita)}) — "git add -N" reserved those names but staged no content, so landing now would commit them EMPTY; "git add" them for real (or "git reset" them) and land again`);
  }
  throw unsafe(`"${key}" has an EMPTY index but a DIRTY worktree in ${worktree} (${fileList(lines)}) — the likely cause is develop-cycle's passed-but-unstaged halt, where the work is good and one "git add" fixes it; refusing to report nothing-to-land, since the orchestrator moves on from that and the work would never land`);
}

/**
 * `*` and `**` only, deliberately: the globs are a plan's Files list, not a gitignore dialect, and a
 * matcher nobody can predict would make the warnings noise. `**` spans separators, `*` never does.
 */
function globToRegExp(glob) {
  const body = glob
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')                      // escape everything, `*` included
    .replace(/\\\*\\\*/g, '\u0000')                              // `**` → a placeholder no path can hold
    .replace(/\\\*/g, '[^/]*')
    .replace(/\u0000/g, '.*');
  return new RegExp(`^${body}$`);
}

/**
 * Step 2.5 — LENIENT BY DESIGN. Overlap outside a chain's declared Files is usually deliberate (a shared
 * config, two endpoints in one controller) and merges cleanly, so this never changes the exit code: the
 * sync merge (20) and the gate (30) stay the only arbiters. It exists so an operator reading a failed
 * batch can see which chain wandered.
 */
function reportScope(worktree, batch, key, scopeFile) {
  if (scopeFile === null) return;

  let text = '';
  try {
    text = readFileSync(scopeFile, 'utf8');
  } catch (err) {
    throw unsafe(`cannot read --scope-file ${scopeFile}: ${err.message}`);
  }

  // git names files with forward slashes on every platform; a scope file written on Windows may not.
  const globs = text.split('\n').map((l) => l.trim().replace(/\\/g, '/')).filter(Boolean).map(globToRegExp);
  const touched = nulNames(mustGit(worktree, ['diff', '--name-only', '--no-renames', '-z', `${headsRef(intBranch(batch))}...${headsRef(chainBranch(batch, key))}`],
    'listing the files this chain touched', { maxBuffer: LISTING_MAX_BUFFER }));

  for (const file of touched) {
    if (!globs.some((re) => re.test(file))) {
      process.stderr.write(`AIPG scope: ${key} touched ${file} outside its declared scope\n`);
    }
  }
}

/** `foo` for `foo~HEAD`, the name git gives a file `foo` that a directory of the other side displaces. */
const undisplaced = (path) => path.replace(/~[^~]*$/, '');

/**
 * Refuses `merge`, a merge that has not started, when a path it writes would replace an ignored file of `worktree`,
 * since git overwrites such a file without a word and nothing holds the old text. `changed` is what the merge brings
 * in. A merge that can conflict or follow a rename passes `listWritten`, which lists the paths it writes and is asked
 * only when `changed` finds a file, since that listing needs a newer git.
 */
function refuseIgnoredOverwrite(worktree, changed, merge, listWritten = () => changed) {
  // Input
  const ignored = ignoredFiles(worktree);

  // Process
  const hit = new Set(filesInTheWay(ignored.flatMap((file) => [file, undisplaced(file)]), changed));
  const near = ignored.filter((file) => hit.has(file) || hit.has(undisplaced(file)));
  const doomed = near.length ? filesInTheWay(near, listWritten(near, `overwrite ignored files (${nameList(near)})`, 'move those files out of the worktree')) : [];

  // Output
  if (doomed.length) {
    throw unsafe(`${merge} would overwrite ignored files in ${worktree} without a word (${nameList(doomed)}), so that merge did not run. Move them out of the worktree, then land again.`);
  }
}

/**
 * The tracked files of `worktree` whose edit an assume-unchanged mark hides from git status.
 * git takes that mark off in the index once a refresh finds the edit, so a copy of the index answers.
 */
function hiddenEdits(worktree) {
  // Input
  const marked = nulNames(mustGit(worktree, ['ls-files', '-v', '-z'], `listing the index marks of ${worktree}`, { maxBuffer: LISTING_MAX_BUFFER }))
    .filter((line) => /^[a-z] /.test(line)).map((line) => line.slice(2));
  let index = '';
  let copy = '';
  let onCopy = null;
  let edited = [];

  // Process
  if (!marked.length) return [];
  [index] = gitPaths(worktree, ['index']);
  copy = `${index}.aipg-${process.pid}`;
  onCopy = { maxBuffer: LISTING_MAX_BUFFER, env: { ...process.env, GIT_INDEX_FILE: copy } };
  try {
    copyFileSync(index, copy);
    mustGit(worktree, ['update-index', '-q', '--really-refresh'], `reading the marked files of ${worktree}`, onCopy);
    edited = nulNames(mustGit(worktree, ['diff-files', '--name-only', '-z'], `listing the edited files of ${worktree}`, onCopy));
  } finally {
    rmSync(copy, { force: true });
  }

  // Output
  return edited;
}

/** The way out for the edits `hiddenEdits` lists, before the command that refused over them runs again. */
const unhide = (worktree) => `Take the mark off with git -C ${shellQuote(worktree)} update-index --no-assume-unchanged <file>, commit the edit or save it outside the worktree and discard it`;

/**
 * The paths a merge of `int` into `chain` writes, its conflicted ones included, since the abort of a conflict resets
 * those. git's own merge answers, since a file `chain` renamed takes the change of `int` under its new name.
 *
 * A git older than 2.38 cannot answer. Then a file of `near` in the way of `plainlyWritten` refuses the merge, with
 * the `risk` and the `wayOut`. With no such file the answer is no path and stderr names the `risk`, since a refusal
 * would stop every land beside a file that no merge touches, such as an editor's backup.
 */
function syncPaths(worktree, int, chain, since, near, risk, wayOut) {
  // Input
  // HEAD, which has `chain` checked out, since the merge names a displaced file by it, as in foo~HEAD.
  const listed = git(worktree, [...NO_DIRECTORY_RENAMES, 'merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', 'HEAD', headsRef(int)],
    { maxBuffer: LISTING_MAX_BUFFER });
  const [tree, ...conflicted] = nulNames(listed.stdout);
  const failed = `listing the paths that merging ${int} into ${chain} writes failed (${gitError(listed)})`;
  const may = `In ${worktree} it may ${risk}. The listing runs git merge-tree --write-tree, which needs git 2.38 or later.`;

  // Process + Output
  // merge-tree exits 1 for a merge with conflicts, and also for a ref it cannot read, for which it prints no tree.
  if (tree && (listed.code === 0 || listed.code === 1)) return [...changedPaths(worktree, headsRef(chain), tree), ...conflicted];
  if (filesInTheWay(near, plainlyWritten(worktree, int, chain, since)).length) {
    throw unsafe(`${failed}, so that merge did not run. ${may} Clear that cause, or ${wayOut}, then land again.`);
  }
  process.stderr.write(`${failed}, so that merge runs unchecked. ${may}\n`);
  return [];
}

/**
 * Refuses `merge`, a merge that has not started, when an edit that `hiddenEdits` finds is in the way of the paths it
 * writes. git refuses such a merge too, but then resets the worktree, which replaces the edit. `changed` holds each path
 * the merge can write, and `listWritten` is asked as in `refuseIgnoredOverwrite`.
 */
function refuseHiddenOverwrite(worktree, changed, merge, listWritten = () => changed) {
  const near = filesInTheWay(hiddenEdits(worktree), changed);
  const doomed = near.length
    ? filesInTheWay(near, listWritten(near, `replace edits that an assume-unchanged mark hides from git status (${nameList(near)})`, 'take the marks off and commit or discard the edits'))
    : [];
  if (doomed.length) {
    throw unsafe(`${merge} would replace edits in ${worktree} that an assume-unchanged mark hides from git status (${nameList(doomed)}), so that merge did not run. ${unhide(worktree)}, then land again.`);
  }
}

/**
 * What a merge of `int` into `chain` can write: `brought`, the paths `int` changed since `chain` left it, and `added`, the
 * paths `chain` added since, one of which takes the change to a file `chain` renamed. A path `int` deleted counts, since
 * the abort of a conflict on a file that both renamed deletes a file at its old path, though it keeps the files of a
 * folder there. The two branches can have more than one merge base, listed in `bases`, and a path `int` put back to its
 * text in one differs only from another.
 */
function pathsSinceFork(worktree, int, chain) {
  const bases = outputLines(mustGit(worktree, ['merge-base', '--all', headsRef(chain), headsRef(int)], `finding where ${chain} left ${int}`));
  return {
    bases,
    brought: bases.flatMap((base) => changedPaths(worktree, base, headsRef(int))),
    added: bases.flatMap((base) => addedPaths(worktree, base, headsRef(chain))),
  };
}

/** The renames between the trees of `from` and `to`, each as `[old path, new path]`. */
function renamedPaths(cwd, from, to) {
  const fields = nulNames(mustGit(cwd, ['diff', '--name-status', '--find-renames', '--diff-filter=R', '-z', from, to],
    `listing the files ${to} renames from ${from}`, { maxBuffer: LISTING_MAX_BUFFER }));
  // Each rename is three fields: its similarity, its old path and its new path.
  return fields.flatMap((_, i) => (i % 3 === 0 ? [[fields[i + 1], fields[i + 2]]] : []));
}

/**
 * The paths a merge of `int` into `chain` writes as far as the trees alone show, from `since` of `pathsSinceFork`: each
 * path `int` changed, and the new path of each such file that `chain` renamed, whose text the two branches do not share.
 */
function plainlyWritten(worktree, int, chain, { bases, brought }) {
  // Input
  const changed = new Set(brought);
  const differs = new Set(changedPaths(worktree, headsRef(chain), headsRef(int)));
  const renamed = bases.flatMap((base) => renamedPaths(worktree, base, headsRef(chain)));

  // Process + Output
  return [...brought, ...renamed.filter(([old]) => changed.has(old)).map(([, path]) => path)].filter((path) => differs.has(path));
}

/** Whether a merge in `worktree` started and stopped. git leaves no MERGE_HEAD for one it refuses up front. */
const mergeStopped = (worktree) => git(worktree, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).code === 0;

/**
 * Aborts the merge that stopped in `worktree` and returns `{ conflicts, unlisted, failed }`: its unmerged files as a
 * one-line list, why listing them failed, and why the abort failed, each '' when there is none. A merge that a hook
 * or commit signing stopped has no unmerged file.
 */
function abortStoppedMerge(worktree) {
  // Input
  let conflicts = '';
  let unlisted = '';
  let aborted = null;

  // Process
  try {
    conflicts = unmergedNames(worktree);
  } catch (err) {
    unlisted = err.message;
  }
  aborted = git(worktree, ['merge', '--abort']);

  // Output
  return { conflicts, unlisted, failed: aborted.code === 0 ? '' : gitError(aborted) };
}

/** Exit 40 for `merge`, which `stopped` from `abortStoppedMerge` gives no conflicted file, once git's output is relayed. */
function stoppedUnconflicted(worktree, merge, merged, stopped, untouched) {
  const cause = stopped.unlisted
    ? `stopped (${gitError(merged)}), and listing its unmerged files failed (${stopped.unlisted})`
    : `stopped with no conflicted file (${gitError(merged)}), as it does when a hook or commit signing fails`;
  relay(merged);
  return unsafe(`${merge} ${cause}. git's output is above. ${untouched}. ${stopped.failed
    ? `"git merge --abort" FAILED (${stopped.failed}), so ${worktree} is mid-merge. Finish that abort there, clear the cause`
    : 'The merge was aborted. Clear that cause'}, then land again.`);
}

/**
 * Step 3. Bring integration into the chain BEFORE gating, so the gate judges the combined state.
 *
 * Three failures that look alike and are not. git REFUSES a merge up front and leaves no MERGE_HEAD, so
 * nothing started and `merge --abort` would itself fail 128. A real conflict leaves MERGE_HEAD and unmerged
 * files, exit 20. A hook or commit signing that stops a clean merge leaves MERGE_HEAD and no unmerged file,
 * exit 40.
 */
function syncFromIntegration(worktree, batch, key) {
  // Input
  const int = intBranch(batch);
  const chain = chainBranch(batch, key);
  const merge = `merging ${int} into "${key}"`;
  const untouched = `${chain} keeps its work and ${int} is untouched`;
  const listWritten = (near, risk, wayOut) => syncPaths(worktree, int, chain, since, near, risk, wayOut);
  let since = null;
  let merged = null;
  let dirty = '';
  let stopped = null;

  // Process
  if (contains(worktree, headsRef(chain), headsRef(int))) {
    process.stderr.write(`sync not needed: ${int} is already in ${chain}\n`);
    return;
  }

  since = pathsSinceFork(worktree, int, chain);
  refuseIgnoredOverwrite(worktree, since.brought, merge, listWritten);
  refuseHiddenOverwrite(worktree, [...since.brought, ...since.added], merge, listWritten);
  merged = git(worktree, [...NO_DIRECTORY_RENAMES, ...KEEP_UNMERGED, 'merge', '--no-ff', '--no-stat', '-m', `sync ${int}`, headsRef(int)], HOOK_ROOM);
  if (merged.code === 0) {
    dirty = unlandedFiles(worktree);
    if (dirty) {
      throw unsafe(`${merge} left uncommitted changes in ${worktree} (${dirty}), such as files a post-merge hook wrote, so no gate ran and ${int} is untouched. Commit or remove those changes, then land again.`);
    }
    process.stderr.write(`synced ${int} into ${chain}\n`);
    return;
  }
  if (!mergeStopped(worktree)) {
    relay(merged);
    throw unsafe(`git REFUSED ${merge} in ${worktree} before it started: ${gitError(merged)}. git's output is above. ${untouched}. Clear that cause, then land again.`);
  }
  stopped = abortStoppedMerge(worktree);
  if (!stopped.conflicts) throw stoppedUnconflicted(worktree, merge, merged, stopped, untouched);

  // Output
  throw fail(`sync of ${int} into "${key}" CONFLICTED (${stopped.conflicts}) — the merge was aborted, ${chain} keeps its work and ${int} is untouched; resolve it on ${chain} and land again${stopped.failed ? `. WARNING: "git merge --abort" FAILED (${stopped.failed}) — ${worktree} is mid-merge` : ''}`, EXIT_CONFLICT);
}

/**
 * Exit 40 unless `worktree` still has `branch` checked out. `land` finds both worktrees by their branch before it waits
 * for the lock and gates, and git commits and merges into whatever HEAD names by the time it runs.
 */
function requireOnBranch(worktree, branch) {
  const head = git(worktree, ['symbolic-ref', '-q', 'HEAD']);
  const ref = head.stdout.trim();
  // -q exits 1 for a detached HEAD, and any other failure says nothing about HEAD.
  if (head.code !== 0 && head.code !== 1) throw unsafe(`reading what ${worktree} has checked out failed: ${gitError(head)}`);
  if (ref !== headsRef(branch)) throw offBranch(worktree, shortBranch(ref) || ref, branch, true, [], 'land');
}

/** Runs the gate in `worktree` with both of its streams on stderr, and returns its exit code. */
function relayGate(command, worktree) {
  const r = run(command, [], worktree, { shell: true, maxBuffer: GATE_MAX_BUFFER });
  relay(r);
  return r.code;
}

/**
 * Step 4. Only ever on a SYNCED state, the only state that predicts what integration will look like. It runs for every
 * chain, the first lander of a batch too, since git shows no difference between a commit that the chain's own run gated
 * and one that took in another branch by `git merge --squash`. `tip` is the commit of the chain branch the land merges,
 * so a gate that `changeSinceGate` finds changed it is refused.
 */
function runGate(command, worktree, batch, key, tip) {
  // Input
  const int = intBranch(batch);
  const chain = chainBranch(batch, key);
  let code = 0;
  let changed = '';

  // Process
  code = relayGate(command, worktree);
  if (code !== 0) {
    throw fail(`the gate exited ${code} on the SYNCED state of "${key}". ${int} is untouched. ${chain} KEEPS that combined state, so a fix run sees what failed: ${command}`, EXIT_RED);
  }
  changed = changeSinceGate(worktree, chain, tip);

  // Output
  if (changed) {
    throw unsafe(`the gate passed but ${changed}, so it may not have judged ${tip}. ${int} is untouched. When the change belongs to the work, commit it on ${chain}. Otherwise put ${worktree} back on ${chain} at ${tip} with a clean tree. Then land again.`);
  }
}

/**
 * Step 5. Merges `tip`, the commit of the chain that `runGate` judged. It is fast-forwardable by construction, since it
 * already contains integration's tip, so an integration branch it lacks moved outside the lock and the merge would make
 * a state no gate judged. A move between that check and the merge is found after it, by a merge whose parents are not
 * the checked commit and `tip`. The branch's own tip cannot show that, since a `post-merge` hook may commit on top.
 */
function mergeIntoIntegration(intWorktree, batch, key, tip) {
  // Input
  const int = intBranch(batch);
  const chain = chainBranch(batch, key);
  const dirty = porcelainLines(intWorktree);
  const merge = `landing "${key}" into ${int}`;
  let start = '';
  let merged = null;
  let stopped = null;
  let gained = [];

  // Process
  requireOnBranch(intWorktree, int);
  if (dirty.length) {
    throw unsafe(`the integration worktree ${intWorktree} is NOT clean (${fileList(dirty)}) — refusing to land "${key}" on top of work nobody has accounted for; clear it and land again`);
  }
  start = commitOf(intWorktree, headsRef(int));
  if (!contains(intWorktree, tip, start)) {
    throw fail(`something moved ${int} while this land held the lock, so ${merge} would make a state no gate judged. Nothing was merged and ${chain} keeps its work. Land again.`, EXIT_CONFLICT);
  }
  refuseIgnoredOverwrite(intWorktree, addedPaths(intWorktree, headsRef(int), tip), merge);
  refuseHiddenOverwrite(intWorktree, changedPaths(intWorktree, headsRef(int), tip), merge);
  merged = git(intWorktree, [...KEEP_UNMERGED, 'merge', '--no-ff', '--no-stat', '-m', `land ${key}`, tip], HOOK_ROOM);
  if (merged.code === 0) {
    if (!contains(intWorktree, headsRef(int), tip)) {
      throw unsafe(`${merge} ran in ${intWorktree}, but ${int} does not hold ${tip}, as when a hook or another process moves or switches that branch during the merge. ${chain} keeps its work. Check ${int} and what ${intWorktree} has checked out, then land again.`);
    }
    // At `tip` itself something fast-forwarded the branch to the gated commit, which left nothing to merge.
    if (commitOf(intWorktree, headsRef(int)) === tip) return;
    gained = outputLines(mustGit(intWorktree, ['rev-list', '--min-parents=2', '--parents', headsRef(int), `^${start}`, `^${tip}`],
      `listing the merges ${int} gained`, { maxBuffer: LISTING_MAX_BUFFER }));
    if (gained.some((line) => line.endsWith(` ${start} ${tip}`))) return;
    throw unsafe(`something moved ${int} off ${start} right before ${merge}, so ${int} now holds a state no gate judged. It holds the work of ${chain}, so a second land has nothing to land. Run the gate in the integration worktree ${intWorktree}, and fix ${int} there when it is red.`);
  }
  if (!mergeStopped(intWorktree)) {
    relay(merged);
    throw unsafe(`git REFUSED ${merge} in ${intWorktree} before it started: ${gitError(merged)}. git's output is above. ${int} is untouched. Clear that cause, then land again.`);
  }
  stopped = abortStoppedMerge(intWorktree);
  if (!stopped.conflicts) throw stoppedUnconflicted(intWorktree, merge, merged, stopped, `${int} is untouched`);

  // Output
  throw fail(`${merge} CONFLICTED (${stopped.conflicts}) even though the gate was green — the merge was aborted and ${int} is untouched. ${chain} contains ${int}'s tip by construction, so something moved ${int} while this land held the lock${stopped.failed ? `. WARNING: "git merge --abort" FAILED (${stopped.failed}) — ${intWorktree} is mid-merge` : ''}`, EXIT_CONFLICT);
}

function land(opt) {
  // Input
  const repo = requireRepo(opt);
  const batch = requireName(opt, 'batch');
  const key = requireName(opt, 'key');
  const gate = requireCommand(opt, 'gate');
  const scopeFile = opt['scope-file'] === undefined ? null : requireAbsolute(opt, 'scope-file');
  const waitMs = requireMs(opt, 'wait-ms', DEFAULT_WAIT_MS);
  const staleMs = requireMs(opt, 'stale-ms', DEFAULT_STALE_MS);

  const entries = listWorktrees(repo);
  const integration = findBranch(entries, intBranch(batch));
  if (!integration) {
    throw unsafe(`no worktree on ${intBranch(batch)} — nothing to land into; first run wt.mjs init --repo ${shellQuote(repo)} --batch ${batch}`);
  }
  const chain = findBranch(entries, chainBranch(batch, key));
  if (!chain) {
    throw unsafe(`no worktree on ${chainBranch(batch, key)} — first run wt.mjs prep --repo ${shellQuote(repo)} --batch ${batch} --key ${key}, and land only after that chain's run has EXITED`);
  }

  // Process — one lock across all of it, heartbeat at every step boundary so a land that is PROGRESSING
  // is never mistaken for a wedged one, released on every path out (including a throw).
  const lock = lockPath(integration.path);
  const token = acquireLock(lock, key, waitMs, staleMs);
  try {
    requireOnBranch(chain.path, chainBranch(batch, key));        // a switch during the wait for the lock
    commitAccepted(chain.path, batch, key);
    heartbeat(lock, token);                                      // after COMMIT
    reportScope(chain.path, batch, key, scopeFile);

    syncFromIntegration(chain.path, batch, key);
    heartbeat(lock, token);                                      // after SYNC
    const tip = commitOf(chain.path, headsRef(chainBranch(batch, key)));
    runGate(gate, chain.path, batch, key, tip);
    heartbeat(lock, token);                                      // after GATE, the long one
    requireLockHeld(lock, token, batch, key);                    // ...and STILL ours, or nothing merges
    mergeIntoIntegration(integration.path, batch, key, tip);
  } finally {
    releaseLock(lock, token);
  }

  // Output
  process.stderr.write(`landed ${chainBranch(batch, key)} into ${intBranch(batch)}\n`);
  process.stdout.write(`${integration.path}\n`);
}

// =============================================================================
// open / close: one change in its own worktree, merged into a branch only by fast-forward
// =============================================================================

/** The names in git's `-z` output. */
const nulNames = (out) => out.split('\0').filter(Boolean);

/** `a/b/c` as `['a', 'a/b']`. */
const parentsOf = (path) => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/**
 * The files of `files` in the way when git writes the tree paths `written`: a file at a path, a file inside
 * one, whose directory git replaces with the file, and a file above one, which git replaces with a directory.
 * An entry ending in `/`, the form ls-files gives a directory that holds its own repository, counts as a file at
 * that directory's path. Names compare without case where the file system folds it.
 */
export function filesInTheWay(files, written, foldCase = FOLDS_CASE) {
  // Input
  const key = (p) => (foldCase ? p.toLowerCase() : p).replace(/\/$/, '');
  const targets = new Set(written.map(key));
  const above = new Set(written.flatMap((p) => parentsOf(key(p))));

  // Process + Output
  return files.filter((file) => {
    const k = key(file);
    return targets.has(k) || above.has(k) || parentsOf(k).some((dir) => targets.has(dir));
  });
}

/**
 * The `kind` files that `args` lists in the worktree at `path`. A merge, rebase, fast-forward or staging of the work
 * must know each one, so a listing past the cap refuses.
 */
function listFiles(path, args, kind) {
  try {
    return nulNames(mustGit(path, args, `listing the ${kind} files of ${path}`, { maxBuffer: LISTING_MAX_BUFFER }));
  } catch (err) {
    if (!err.overflow) throw err;
    throw unsafe(`the names of the ${kind} files in ${path} pass the ${LISTING_MAX_BUFFER / MIB} MiB listing cap, so this command cannot tell which of them are in the way of the files it would write there. Move the largest ${kind} directories out of it, then run this command again.`);
  }
}

const ignoredFiles = (path) => listFiles(path, IGNORED_LIST_ARGS, 'ignored');
const untrackedFiles = (path) => listFiles(path, UNTRACKED_LIST_ARGS, 'untracked');

/** The paths the tree of `to` holds and the tree of `from` lacks. */
const addedPaths = (cwd, from, to) => nulNames(mustGit(cwd, ['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', from, to],
  `listing the paths ${to} adds to ${from}`, { maxBuffer: LISTING_MAX_BUFFER }));

/** The paths that commits in `from..to` change, each as `[status, path]` with git's status letter, such as D for a delete. */
function changesBy(cwd, from, to) {
  const fields = nulNames(mustGit(cwd, ['log', '--format=', '--no-show-signature', '--name-status', '--no-renames', '-z', `${from}..${to}`],
    `listing the paths the commits of ${from}..${to} change`, { maxBuffer: LISTING_MAX_BUFFER }));
  return fields.flatMap((_, i) => (i % 2 === 0 ? [[fields[i], fields[i + 1]]] : []));
}

/** The unmerged files of `worktree` as a one-line list, or '' when it has none. */
const unmergedNames = (worktree) => nameList(nulNames(mustGit(worktree, ['diff', '--name-only', '--diff-filter=U', '-z'],
  `listing the unmerged files of ${worktree}`, { maxBuffer: LISTING_MAX_BUFFER })));

const rebaseInProgress = (worktree) => gitPaths(worktree, ['rebase-merge', 'rebase-apply']).some(pathExists);

/** The ref HEAD of `worktree` names, or '' for a detached HEAD. */
const headRef = (worktree) => git(worktree, ['symbolic-ref', '-q', 'HEAD']).stdout.trim();

/**
 * Each local branch of `repo`, spelled as git stores it, mapped to the full ref name a symbolic branch points at,
 * or to '' for any other branch. A ref name holds no space, so a space ends the name.
 */
function localBranchTargets(repo) {
  const out = mustGit(repo, ['for-each-ref', '--format=%(refname:strip=2) %(symref)', HEADS],
    `listing the branches of ${repo}`, { maxBuffer: LISTING_MAX_BUFFER });
  return new Map(outputLines(out).map((line) => line.split(' ')));
}

/** A file or ref name as the file system matches it: without case where the file system folds it. */
const foldName = (name) => (FOLDS_CASE ? name.toLowerCase() : name);

/** `targets` from `localBranchTargets`, keyed by `foldName`. */
const foldedTargets = (targets) => new Map([...targets].map(([name, target]) => [foldName(name), target]));

// git's SYMREF_MAXDEPTH, past which git stops following a chain of symbolic refs.
const SYMREF_MAX_HOPS = 5;

/**
 * The `foldName` key of the branch git reads for `branch`, once each symbolic branch is followed through `folded`
 * from `foldedTargets`. Two names with one key name one branch.
 */
function branchKey(folded, branch) {
  // Input
  let key = foldName(branch);
  let next = shortBranch(folded.get(key) ?? '');

  // Process
  for (let hop = 0; hop < SYMREF_MAX_HOPS && next; hop++) {
    key = foldName(next);
    next = shortBranch(folded.get(key) ?? '');
  }

  // Output
  return key;
}

/**
 * The local branch in `targets` from `localBranchTargets` that `branch` names, spelled as git stores it, or ''
 * when none does. Where the file system folds case, git finds the loose ref file of branch main for
 * refs/heads/Main, while the worktree list and every comparison here are exact. So an answer that differs from
 * `branch` in case is refused by each caller.
 */
function storedBranch(targets, branch) {
  if (targets.has(branch)) return branch;
  return [...targets.keys()].find((n) => foldName(n) === foldName(branch)) ?? '';
}

/**
 * `branch` when `repo`, whose `targets` come from `localBranchTargets`, has a local branch spelled that way, or
 * exit 40 naming the `flag` that gave it.
 */
function requireLocalBranch(repo, targets, branch, flag) {
  const stored = storedBranch(targets, branch);
  // storedBranch answers '' for no branch, so an empty `branch` would otherwise pass.
  if (stored && stored === branch) return branch;
  throw unsafe(stored
    ? `${flag} "${branch}" names branch ${stored} in another case, so pass ${flag} ${shellQuote(stored)}`
    : `${flag} "${branch}" is not a local branch in ${repo}`);
}

/**
 * Whether `aipg/<name>` is in `targets` from `localBranchTargets`, or exit 40 when the file system finds it as a
 * branch spelled in another case.
 */
function singleBranchExists(targets, name) {
  const branch = singleBranch(name);
  const stored = storedBranch(targets, branch);
  if (stored && stored !== branch) {
    throw unsafe(`--name "${name}" gives branch ${branch}, which this file system finds as branch ${stored}, spelled in another case. Pass the --name that ${stored} was opened with.`);
  }
  return stored === branch;
}

/** The local branch `open` cuts from: `--base`, or the branch checked out in `repo`, whose branches are `targets`. */
function resolveOpenBase(repo, targets, base) {
  // Input
  const current = base === undefined ? shortBranch(headRef(repo)) : '';
  let stored = '';

  // Process
  if (base !== undefined) return requireLocalBranch(repo, targets, base, '--base');
  if (!current) throw detachedBase(repo);
  stored = storedBranch(targets, current);
  if (stored && stored !== current) {
    throw unsafe(`the current branch "${current}" of ${repo} names branch ${stored} in another case, so name the branch to cut from with --base ${shellQuote(stored)}`);
  }
  if (!stored) throw unsafe(`the current branch "${current}" of ${repo} has no commit yet, so name the branch to cut from with --base`);

  // Output
  return current;
}

/**
 * Whether git finds the hook `init` writes from `worktree`. A hook that cannot be read counts as none, since a caller
 * refuses over a missing one.
 */
function findsHook(worktree) {
  try {
    return hookState(hookPath(worktree)) === 'ours';
  } catch {
    return false;
  }
}

/**
 * The batches an entry of `worktreesForClean` is the integration worktree of. The folder names one also while the
 * worktree is off its branch, and it comes first, since a switch can take the worktree to the branch of another batch.
 */
function integrationBatches(entry) {
  const made = entry.main || recordedChain(entry) ? '' : integrationOfFolder(entry);
  const branches = new Set([made, entry.branch].filter(isIntegration));
  return [...branches].map(batchOf);
}

/**
 * `{ batch, path, reader }` for the integration and the chain worktrees of each batch whose integration worktree is
 * registered, on its branch or off it. `reader` is the folder to ask git in, which is `repo` when the worktree is no
 * longer at `path`, such as when that folder is gone or holds another repository.
 */
function batchWorktrees(repo) {
  const entries = worktreesForClean(repo);
  return entries.flatMap((entry) => integrationBatches(entry).flatMap((batch) => [entry, ...batchChains(entries, batch)]
    .map(({ path, gitDir, main }) => ({ batch, path, reader: main || linksBack(path, gitDir) ? path : repo }))));
}

/**
 * Runs `provision` in the worktree of the change `name`. Exit 40 when it changed the `core.hooksPath` that one of
 * `batchWorktrees` reads and git no longer finds the stash hook there. A worktree may still find it, since the new value
 * can name the folder that holds it or one an `init` beside the provision wrote it to, and undoing the change would then
 * switch it off. Each value is read in the batch's own worktree, since `repo` and the new worktree may each hold a value
 * of their own.
 */
function provisionChange(repo, name, worktree, provision) {
  // Input
  const removal = `remove it with node ${shellQuote(WT_SCRIPT)} close --repo ${shellQuote(repo)} --name ${name} --discard, which keeps the branch`;
  const localBefore = hooksPathOf(repo, ['--local']);
  const repoBefore = hooksPathOf(repo);
  const before = new Map(batchWorktrees(repo).map(({ path, reader }) => [path, hooksPathOf(reader)]));

  // Output
  provisionJudged(worktree, provision, `re-provision it by hand with ${provision}, or ${removal}`, () => {
    // Listed again, since an init may have run beside the provision. Its worktrees have no earlier value of their own.
    for (const { batch, path, reader } of batchWorktrees(repo)) {
      const change = hooksPathChange(repo, { cwd: reader, where: `the worktree at ${path}`, before: before.get(path) ?? repoBefore, localBefore });
      if (change && !findsHook(reader)) {
        throw unsafe(`batch "${batch}" is active and needs the hook that refuses git stash in its chain worktrees, and ${change}, and do so again after each later run of that provision while the batch is active. The worktree at ${worktree} is left in place. Use it once that is done, or ${removal}.`);
      }
    }
  });
}

function open(opt) {
  // Input
  const repo = requireRepo(opt);
  const name = requireSingleName(opt);
  const parent = worktreeParent(repo, opt, chainDir(name));
  const provision = opt.provision === undefined ? undefined : requireCommand(opt, 'provision');
  const branch = singleBranch(name);
  const path = resolve(parent.dir, chainDir(name));
  let targets = new Map();
  let base = '';
  let existing = '';
  let alias = '';
  let holder = null;
  let worktree = '';

  // Process
  targets = localBranchTargets(repo);
  base = resolveOpenBase(repo, targets, opt.base);
  existing = storedBranch(targets, branch);
  if (existing) {
    holder = findBranch(listWorktrees(repo), existing);
    alias = existing === branch ? '' : `, which this file system does not tell apart from ${branch}`;
    throw unsafe(`branch ${existing} already exists in ${repo}${alias}${holder ? `, and the worktree at ${holder.path} is on it, so finish that change with close` : ''}. Pick another --name, or, once its commits are merged or not needed, delete the branch with git -C ${shellQuote(repo)} branch -D ${existing}.`);
  }
  createParent(parent);
  addWorktreeOnNewBranch(repo, branch, path, headsRef(base), {
    what: `cannot create the worktree for "${name}" at ${path}`,
    recovery: `Fix the cause, remove it with node ${shellQuote(WT_SCRIPT)} close --repo ${shellQuote(repo)} --name ${name} --discard, delete the branch with git -C ${shellQuote(repo)} branch -D ${branch}, then run open again.`,
  });
  worktree = findBranch(listWorktrees(repo), branch)?.path ?? path;
  // Branch config goes with the branch when close deletes it, so the record outlives no change.
  mustGit(repo, ['config', baseKey(branch), base], `recording ${base} as the base of ${branch}`);
  if (provision !== undefined) provisionChange(repo, name, worktree, provision);

  // Output
  process.stderr.write(`opened ${branch} off ${base} in ${worktree}\n`);
  process.stdout.write(`${worktree}\n`);
}

/** The config key that holds the branch `open` cut `branch` from. */
const baseKey = (branch) => `branch.${branch}.aipgbase`;

/** The base `open` recorded for `branch`, or '' when none is recorded. */
function recordedBase(repo, branch) {
  const r = git(repo, ['config', '--get', baseKey(branch)]);
  if (r.code === 1) return '';
  if (r.code !== 0) throw unsafe(`reading the base of ${branch} failed: ${gitError(r)}`);
  return r.stdout.trim();
}

/** Deletes `branch`, past the files of a concurrent `worktree add`, or exits 40. */
function mustDeleteBranch(repo, branch) {
  const dropped = gitPastAddRace(repo, ['branch', '-D', branch], UNATTENDED);
  if (dropped.code !== 0) throw unsafe(`deleting ${branch} failed: ${gitError(dropped)}`);
}

/** Deletes `branch` when `into` contains it, and returns whether it did. */
function deleteIfMerged(repo, branch, into) {
  if (!contains(repo, headsRef(into), headsRef(branch))) return false;
  // -D after that check, since -d judges against the current HEAD, which may be another branch.
  mustDeleteBranch(repo, branch);
  return true;
}

/**
 * Exit 40 for a worktree `open` made that a switch or a detached HEAD took off `aipg/<name>`, found by its folder
 * name (see `findStray`), or null. prep names a chain's folder the same way, so for a worktree with no
 * record of `prep` a chain branch of key `name` makes the folder ambiguous.
 */
function strayRefusal(targets, entries, name, exists) {
  // Input
  const branch = singleBranch(name);
  const stray = findStray(entries, [folderOf(branch)]);
  let chains = [];

  // Process
  if (!stray) return null;
  chains = [...targets.keys()].filter((b) => foldName(chainParts(b)?.key ?? '') === foldName(name));
  if (chains.length > 0 && !exists) return null;

  // Output
  return offBranch(stray.path, stray.branch, branch, exists, chains);
}

/**
 * Exit 40 for the worktree of `branch` at `path` while `head`, a branch name or '' for a detached HEAD, is checked
 * out. After the switch back, a commit made on a detached HEAD is reachable only from the worktree's HEAD reflog,
 * which the prune of a later removal deletes. `others` names the branches the worktree may belong to instead, and `verb`
 * is the verb that refuses.
 */
function offBranch(path, head, branch, exists, others = [], verb = 'close') {
  const held = head ? `branch ${head}` : 'a detached HEAD';
  const keep = head ? '' : `Keep any commit made on that detached HEAD with git -C ${shellQuote(path)} branch <new-name>. `;
  if (others.length > 0) {
    return unsafe(`the worktree at ${path} has ${held} checked out, and the branches ${[branch, ...others].join(', ')} exist, so it may be the worktree of any of them, and ${verb} leaves it in place. ${keep}Switch it back to its branch with git -C ${shellQuote(path)} switch <branch>, then run ${verb} again.`);
  }
  return unsafe(`the worktree of ${branch} at ${path} has ${held} checked out, so ${verb} leaves it in place. ${keep}Switch it back with git -C ${shellQuote(path)} switch ${exists ? '' : '-c '}${branch}, then run ${verb} again.`);
}

/**
 * Where the change `name` stands in `repo`, whose branches are `targets` from `localBranchTargets`: whether its branch
 * `exists`, the `entries` of `worktreesForClean` and the `entry` on its branch, or null. Exit 40 for a `--name` in
 * another case, for a worktree of the change that is off its branch, and for the worktree of another branch, such as a
 * batch's or another change's, that has that branch checked out.
 */
function discoverChange(repo, name, targets) {
  // Input
  const branch = singleBranch(name);
  const exists = singleBranchExists(targets, name);
  const entries = worktreesForClean(repo);
  const entry = findBranch(entries, branch);
  const strayRefused = entry ? null : strayRefusal(targets, entries, name, exists);

  // Process
  if (strayRefused) throw strayRefused;
  if (entry) refuseBorrowed(targets, entry, 'close');

  // Output
  return { exists, entries, entry };
}

/**
 * Why `into`, the base `open` recorded for a change, cannot take it in `repo`, whose branches are `targets`, and
 * what to pass instead, or ''. closeInto refuses the same cases as a bad --into, which the operator never passed.
 */
function recordedBaseProblem(repo, targets, into) {
  // Input
  const stored = storedBranch(targets, into);
  const intoTarget = targets.get(into);
  const askInto = 'so name the branch to merge it into with --into';

  // Process + Output
  if (!stored) return `it is no longer a local branch in ${repo}, ${askInto}`;
  if (stored !== into) return `it names branch ${stored} in another case, so pass --into ${shellQuote(stored)}`;
  if (intoTarget) return `it is a symbolic ref to ${intoTarget}, ${askInto}`;
  if (isIntegration(into) || chainParts(into)) return `it is a branch of a batch, which only land moves, ${askInto}`;
  return '';
}

/**
 * Step 2 of `closeInto` when no worktree is on `aipg/<name>`. A close that stopped after its removal left the
 * branch, which `into` contains, or with `stage` holds staged, so it is deleted. Any other branch with commits
 * `into` lacks is refused.
 */
function closeWithoutWorktree(repo, branch, into, exists, stage) {
  // Process
  removeEmptyFolders(repo);
  if (!exists) {
    git(repo, ['worktree', 'prune']);
    process.stderr.write(`no worktree and no branch ${branch}, so there is nothing to close\n`);
    return;
  }
  if (deleteIfMerged(repo, branch, into)) {
    process.stderr.write(`no worktree is on ${branch}, and ${into} contains it, so the branch was deleted\n`);
    return;
  }
  if (!stage || !deleteIfStaged(repo, branch, into)) {
    throw unsafe(`no worktree is on ${branch}, and it holds commits ${into} lacks, so close cannot gate them. Check it out in a free folder with git -C ${shellQuote(repo)} worktree add <folder> ${branch}, then run close again.`);
  }

  // Output
  process.stderr.write(`no worktree is on ${branch}, and its work is staged on ${into}, so the branch was deleted\n`);
}

/**
 * The end of a rebase of `branch` onto `into` in `worktree` that stopped with `rebased`, its nonzero `run` result.
 * Lists the unmerged files, aborts whatever that listing gives, confirms `branch` is back at `before`, and returns
 * the error to throw. A stop with unmerged files is a conflict, exit 20. One with none, such as a commit that failed
 * to sign, is exit 40 with git's output relayed, since git names a file in the way on the lines after its first.
 */
function abortStoppedRebase(worktree, branch, into, before, rebased) {
  // Input
  const stopped = gitError(rebased);
  const undone = `The rebase was aborted, ${branch} is back at ${before} and ${into} is untouched.`;
  const above = "git's output is above.";
  let conflicts = '';
  let unlisted = '';
  let aborted = null;
  let restored = '';
  let left = '';

  // Process
  try {
    conflicts = unmergedNames(worktree);
  } catch (err) {
    unlisted = err.message;
  }
  aborted = git(worktree, ['rebase', '--abort'], UNATTENDED);
  restored = commitOf(worktree, headsRef(branch));
  if (aborted.code !== 0) left = `"git rebase --abort" failed (${gitError(aborted)}), so ${worktree} is mid-rebase`;
  else if (rebaseInProgress(worktree)) left = `${worktree} is still mid-rebase after "git rebase --abort"`;
  else if (restored !== before) left = `${branch} is at ${restored} after "git rebase --abort", not at ${before}`;
  if (!conflicts) relay(rebased);
  if (left) {
    return unsafe(`the rebase of ${branch} onto ${into} stopped (${conflicts || stopped}), and ${left}.${conflicts ? '' : ` ${above}`} Finish or abort any rebase in ${worktree} and check ${branch} there, then run close again.`);
  }
  if (unlisted) {
    return unsafe(`the rebase of ${branch} onto ${into} stopped (${stopped}), and listing its unmerged files failed (${unlisted}). ${undone} ${above} Rebase ${branch} onto ${into} in ${worktree} by hand, then run close again.`);
  }
  if (!conflicts) return unsafe(`the rebase of ${branch} onto ${into} stopped with no conflicted file (${stopped}). ${undone} ${above} Clear that cause, then run close again.`);

  // Output
  return fail(`rebasing ${branch} onto ${into} conflicted (${conflicts}). ${undone} Rebase ${branch} onto ${into} in ${worktree} by hand, resolve the conflicts, and run close again.`, EXIT_CONFLICT);
}

/**
 * Whether the ignored entry `file` of `worktree` is a file at one of `paths`, a map of each path by its `foldName`, or a
 * directory with its own repository that holds one. ls-files names only that directory, so the disk says what is in it.
 */
function holdsFileAt(worktree, file, paths) {
  // Input
  const name = foldName(file);

  // Process + Output
  if (!name.endsWith('/')) return paths.has(name);
  return [...paths].some(([key, path]) => key.startsWith(name) && isFileOrLink(join(worktree, path)));
}

/**
 * Step 5. Rebases `branch` in `worktree` onto `intoOld`, the commit `into` pointed at when close read it, so
 * the fast-forward's old-value check guards the commit the rebase built on. Returns the branch tip after it.
 * A branch that already contains `intoOld` stays as it is. A rebase drops every merge commit it replays, and
 * with it any change made only in that merge, such as a conflict resolution, so a branch holding one is refused.
 * A rebase that leaves uncommitted changes, such as a hook's output, is refused before the gate can take the blame.
 * The abort of one that stops resets each file whose edit `hiddenEdits` lists, so any such edit is refused first.
 * git's output is relayed for a rebase it refuses, such as over an edit a skip-worktree mark hides, since the file
 * name sits on the lines after its first.
 */
function rebaseOnto(worktree, branch, into, intoOld, before) {
  // Input
  const branchRef = headsRef(branch);
  let merges = [];
  let ignored = [];
  let changes = [];
  let written = [];
  let overwritten = null;
  let deleted = null;
  let doomed = [];
  let hidden = [];
  let rebased = null;
  let after = '';
  let dirty = '';

  // Process
  if (contains(worktree, branchRef, intoOld)) return before;
  merges = outputLines(mustGit(worktree, ['rev-list', '--merges', `${intoOld}..${before}`], `listing the merge commits of ${branch} that ${into} lacks`));
  if (merges.length) {
    throw unsafe(`${branch} holds merge commits ${into} lacks (${nameList(merges)}), and a rebase onto ${into} drops each one with any change made only in it, so nothing changed. Rebase ${branch} onto ${into} by hand in ${worktree} and check that every change those merges carried survives, then run close again.`);
  }
  ignored = ignoredFiles(worktree);
  changes = changesBy(worktree, intoOld, before);
  // The rebase's checkout of intoOld and its replay of the branch's commits write these paths over any ignored file. A
  // modify/delete conflict writes the modified file too.
  written = [...addedPaths(worktree, before, intoOld), ...changes.filter(([status]) => status !== 'D').map(([, path]) => path)];
  overwritten = new Set(filesInTheWay(ignored, written));
  // The abort of a conflict on a file both sides renamed deletes a file at its old path and keeps a folder's files.
  // A path both only deleted is refused too, though the abort keeps a file there.
  deleted = new Map(changes.filter(([status]) => status === 'D').map(([, path]) => [foldName(path), path]));
  doomed = ignored.filter((file) => overwritten.has(file) || holdsFileAt(worktree, file, deleted));
  if (doomed.length) {
    throw unsafe(`rebasing ${branch} onto ${into} may delete ignored files in ${worktree} without a word (${nameList(doomed)}). Move them out of the worktree, then run close again.`);
  }
  hidden = hiddenEdits(worktree);
  if (hidden.length) {
    throw unsafe(`rebasing ${branch} onto ${into} may replace edits in ${worktree} that an assume-unchanged mark hides from git status (${nameList(hidden)}), so that rebase did not run. ${unhide(worktree)}, then run close again.`);
  }
  rebased = git(worktree, ['-c', 'rebase.updateRefs=false', ...NO_DIRECTORY_RENAMES, ...KEEP_UNMERGED, 'rebase', '--no-autostash', intoOld], UNATTENDED);
  after = commitOf(worktree, branchRef);
  if (rebased.code === 0) {
    process.stderr.write(`rebased ${branch} onto ${into}: ${before} -> ${after}\n`);
    dirty = unlandedFiles(worktree);
    if (dirty) {
      throw unsafe(`the rebase of ${branch} onto ${into} left uncommitted changes in ${worktree} (${dirty}), such as files a post-checkout or post-rewrite hook wrote, so no gate ran and ${into} is untouched. ${branch} is at ${after}, and was at ${before} before the rebase. Commit or remove those changes, then run close again.`);
    }
    return after;
  }
  if (rebaseInProgress(worktree)) throw abortStoppedRebase(worktree, branch, into, before, rebased);
  relay(rebased);
  if (after === before) throw unsafe(`git refused to rebase ${branch} onto ${into} in ${worktree}, so nothing changed: ${gitError(rebased)}. git's output is above. Clear that cause, then run close again.`);

  // Output
  throw unsafe(`the rebase of ${branch} onto ${into} exited ${rebased.code} and moved ${branch} from ${before} to ${after}: ${gitError(rebased)}. git's output is above. Check ${branch} in ${worktree}, then run close again.`);
}

/**
 * How a green gate changed `worktree` or its `branch`, which was at `tip`, as text that follows "the gate passed but",
 * or ''. Such a gate judged something other than the commit that would merge.
 */
function changeSinceGate(worktree, branch, tip) {
  // Input
  const now = commitOf(worktree, headsRef(branch));
  const dirty = unlandedFiles(worktree);

  // Process + Output
  if (now !== tip) return `moved ${branch} from ${tip} to ${now}`;
  if (headRef(worktree) !== headsRef(branch)) return `switched ${worktree} off ${branch}`;
  if (dirty) return `left changes in ${worktree} (${dirty})`;
  return '';
}

/**
 * Step 6. Gates `tip` in `worktree`, the exact commit `into` will point at, and refuses a gate that
 * `changeSinceGate` finds changed it.
 */
function gateTip(worktree, branch, into, gate, tip, before) {
  // Input
  const history = tip === before ? '' : `, and was at ${before} before the rebase`;
  let code = 0;
  let changed = '';

  // Process
  code = relayGate(gate, worktree);
  if (code !== 0) {
    throw fail(`the gate exited ${code} on ${tip}, the commit ${into} would point at, so ${into} is untouched. ${branch} is at ${tip}${history}. Fix it in ${worktree}, commit, and run close again: ${gate}`, EXIT_RED);
  }
  changed = changeSinceGate(worktree, branch, tip);

  // Output
  if (changed) {
    throw unsafe(`the gate passed but ${changed}, so it may not have judged ${tip}. ${into} is untouched. Put ${worktree} back on ${branch} at ${tip} with a clean tree, then run close again.`);
  }
}

/** The paths whose content differs between the trees of `from` and `to`, a rename as its two paths. */
const changedPaths = (cwd, from, to) => nulNames(mustGit(cwd, ['diff', '--name-only', '--no-renames', '-z', from, to],
  `listing the paths ${to} changes from ${from}`, { maxBuffer: LISTING_MAX_BUFFER }));

/** The tracked paths of the worktree at `path` with staged or unstaged changes. */
function changedTrackedPaths(path) {
  const unstaged = nulNames(mustGit(path, ['diff', '--name-only', '--no-renames', '-z'], `listing the modified files of ${path}`, { maxBuffer: LISTING_MAX_BUFFER }));
  const staged = nulNames(mustGit(path, ['diff', '--cached', '--name-only', '--no-renames', '-z'], `listing the staged files of ${path}`, { maxBuffer: LISTING_MAX_BUFFER }));
  return [...new Set([...unstaged, ...staged])];
}

/** The landings `landingProblem` judges. Only a fast-forward deletes the ignored files in its way. */
const FAST_FORWARD = { label: 'fast-forward', deletesIgnored: true };
const STAGED_WORK = { label: 'staged work', deletesIgnored: false };

/**
 * Why the worktree at `path`, which has `into` checked out, must not take the `landing` (FAST_FORWARD or
 * STAGED_WORK) from `from` to `to`, or null. The user may keep working there, so only a change at a path the
 * landing writes is refused, which git would refuse too without naming the worktree or the recovery. An untracked
 * file at a path the landing adds, inside one or above one is refused for the same reason. So is an ignored file
 * there, which git deletes without a word on a fast-forward and refuses on the staged work without naming the worktree.
 */
function landingProblem(path, from, to, landing) {
  // Input
  const operation = operationInProgress(path);
  let overlapping = [];
  let added = [];
  let blocking = [];
  let doomed = [];

  // Process
  // Cheapest first, since the file listings of a main checkout can run to hundreds of MB.
  if (operation) return `It has ${operation[1]} in progress (${operation[0]}). Finish or abort it there, then run close again.`;
  overlapping = filesInTheWay(changedTrackedPaths(path), changedPaths(path, from, to));
  if (overlapping.length) return `It has uncommitted changes at paths the ${landing.label} writes (${nameList(overlapping)}). Commit them or set them aside, then run close again.`;
  added = addedPaths(path, from, to);
  blocking = filesInTheWay(untrackedFiles(path), added);
  if (blocking.length) return `It holds untracked files in the way of the ${landing.label} (${nameList(blocking)}). Move them out of it, then run close again.`;
  doomed = filesInTheWay(ignoredFiles(path), added);
  if (doomed.length && landing.deletesIgnored) return `The ${landing.label} would delete ignored files there without a word (${nameList(doomed)}). Move them out of it, then run close again.`;
  if (doomed.length) return `It holds ignored files in the way of the ${landing.label} (${nameList(doomed)}). Move them out of it, then run close again.`;

  // Output
  return null;
}

/**
 * Why `holder`, a worktree entry whose `branch` names the same branch as `into`, must not take the landing on
 * `into`, a fast-forward or the staged work, or null. git reads whatever repository holds a folder, so no git call may run in it before this passes.
 */
function holderProblem(repo, into, holder) {
  // Input
  const { path, branch, main, gitDir, locked, lockReason } = holder;
  const present = pathExists(path);
  const gone = `The folder of the worktree at ${path}, which has it checked out, is gone`;

  // Process + Output
  if (branch !== into) {
    return `The worktree at ${path} has it checked out as ${branch}, which names the same branch. Once no rebase or bisect runs there, switch it with git -C ${shellQuote(path)} switch ${shellQuote(into)}, then run close again.`;
  }
  if (!present && locked) {
    return `${gone}, and it is locked${lockReason ? ` (${lockReason})` : ''}, so "git worktree prune" keeps it. If the folder is on a drive that is not mounted, mount it. Otherwise run git -C ${shellQuote(repo)} worktree unlock ${shellQuote(path)} and ${pruneCommand(repo)}. Then run close again.`;
  }
  if (!present) return `${gone}. Run ${pruneCommand(repo)}, then run close again.`;
  if (!main && !linksBack(path, gitDir)) {
    return `The .git file of the worktree at ${path}, which has it checked out, does not point at its git directory, so the folder may hold another repository. If the folder is that worktree, run git -C ${shellQuote(repo)} worktree repair ${shellQuote(path)}, then run close again.`;
  }
  return null;
}

/**
 * The worktree that has `into` checked out or that a rebase or bisect of `into` detached, or null. A fast-forward
 * updates the files of only the worktree it runs in and moves the branch under every other one, so `into` checked
 * out in two worktrees, or under another name (a case variant or a symbolic branch), is refused. `worktreesForClean`
 * reads an operation only for a linked worktree. The main worktree keeps its operation's state in the git common
 * dir, so that state is read from there. `verb` names the landing the refusal stops.
 */
function intoHolder(repo, into, verb) {
  // Input
  const folded = foldedTargets(localBranchTargets(repo));
  const mainHeld = heldBranch(gitCommonDir(repo));
  const intoKey = branchKey(folded, into);
  const holders = worktreesForClean(repo)
    .map((e) => ({ ...e, branch: e.branch || (e.main ? mainHeld : '') }))
    .filter((e) => e.branch && branchKey(folded, e.branch) === intoKey);
  let problem = null;

  // Process
  problem = holders.map((h) => holderProblem(repo, into, h)).find(Boolean) ?? null;
  if (!problem && holders.length > 1) {
    problem = `It is checked out in more than one worktree (${nameList(holders.map((h) => h.path))}). Switch all but one of them to another branch, then run close again.`;
  }

  // Output
  if (problem) throw unsafe(`cannot ${verb} ${into}, so it is untouched. ${problem}`);
  return holders[0] ?? null;
}

/** Exit 40, before anything is removed, unless `into` and the worktree that has it checked out are at `tip`. */
function verifyFastForward(repo, into, holder, tip) {
  // Input
  const now = commitOf(repo, headsRef(into));
  const head = holder ? commitOf(holder.path, 'HEAD') : tip;
  const unmerged = holder ? unmergedNames(holder.path) : '';
  let problem = '';

  // Process
  if (now !== tip) problem = `${into} is at ${now}`;
  else if (head !== tip) problem = `the worktree at ${holder.path} has HEAD at ${head}`;
  else if (unmerged) problem = `the worktree at ${holder.path} shows unmerged files (${unmerged})`;

  // Output
  if (problem) throw unsafe(`the fast-forward of ${into} to ${tip} did not verify, since ${problem}. Nothing was removed. Check ${into}, then run close again.`);
}

/**
 * Step 7. Moves `into` from `intoOld` to `tip`, with `git merge --ff-only <tip>` in the worktree that has `into`
 * checked out, or with an update-ref that checks the old value when none has. Naming the gated commit keeps a
 * commit that lands on the branch after the gate out of `into`. A move of `into` is exit 20: update-ref checks
 * the old value as it writes, and the merge, which succeeds from any ancestor of `tip`, runs only after `into`
 * is re-read at `intoOld`. git's output is relayed for a move it refuses, as `rebaseOnto` does.
 */
function fastForward(repo, name, into, intoOld, tip) {
  // Input
  const intoRef = headsRef(into);
  const holder = intoHolder(repo, into, 'fast-forward');
  const problem = holder ? landingProblem(holder.path, intoOld, tip, FAST_FORWARD) : null;
  const movedAway = () => fail(`${into} moved while close ran, so it was not fast-forwarded and ${singleBranch(name)} keeps its gated work. Run close again.`, EXIT_CONFLICT);
  let moved = null;

  // Process
  // Before the problem, which was judged against intoOld and is stale once `into` moved.
  if (commitOf(repo, intoRef) !== intoOld) throw movedAway();
  if (problem) throw unsafe(`cannot fast-forward ${into} in the worktree at ${holder.path}, so it is untouched. ${problem}`);
  moved = holder
    ? git(holder.path, ['merge', '--ff-only', tip], UNATTENDED)
    : git(repo, ['update-ref', '-m', `aipg close ${name}`, intoRef, tip, intoOld], UNATTENDED);
  if (moved.code !== 0 && !contains(repo, tip, intoRef)) throw movedAway();
  if (moved.code !== 0) {
    relay(moved);
    throw unsafe(`fast-forwarding ${into} to ${tip}${holder ? ` in the worktree at ${holder.path}` : ''} failed: ${gitError(moved)}. git's output is above. Clear that cause, then run close again.`);
  }

  // Output
  verifyFastForward(repo, into, holder, tip);
  process.stderr.write(`fast-forwarded ${into} from ${intoOld} to ${tip}\n`);
}

/**
 * Step 3 of `close --stage`. Commits the staged work in `worktree` to `branch` as one carrier commit, so the rebase
 * and the gate handle it as they handle a commit. The carrier never reaches the user's branch, since `--stage` lands
 * only its changes, so it is built with commit-tree and runs no commit hook. Work no acceptance staged is refused.
 */
function carryStaged(worktree, branch, name) {
  // Input
  const staged = git(worktree, ['diff', '--cached', '--quiet']);
  const unstaged = porcelainLines(worktree).filter((line) => line[1] !== ' ');
  let tree = '';
  let parent = '';
  let carrier = '';

  // Process
  if (staged.code === 0) return;
  if (staged.code !== 1) throw unsafe(`reading the staged work of ${worktree} failed: ${gitError(staged)}`);
  if (unstaged.length) {
    throw unsafe(`${worktree} holds work beside its staged work that no acceptance staged (${fileList(unstaged)}), so close lands nothing. Set it aside as develop's guide says, then run close again.`);
  }
  tree = mustGit(worktree, ['write-tree'], `writing the staged tree of ${worktree}`).trim();
  parent = commitOf(worktree, 'HEAD');
  carrier = mustGit(worktree, ['commit-tree', tree, '-p', parent, '-m', `${name}: accepted`], `committing the staged work of ${worktree}`, UNATTENDED).trim();
  mustGit(worktree, ['update-ref', '-m', `aipg close ${name}`, headsRef(branch), carrier, parent], `moving ${branch} to the carrier commit ${carrier}`, UNATTENDED);

  // Output
  process.stderr.write(`carried the staged work of ${branch} in commit ${carrier}\n`);
}

/** Whether the index of the worktree at `path` holds `tip`'s content at each of `paths`. */
function stagedAt(path, tip, paths) {
  const differing = new Set(nulNames(mustGit(path, ['diff', '--cached', '--name-only', '--no-renames', '-z', tip],
    `comparing the index of ${path} with ${tip}`, { maxBuffer: LISTING_MAX_BUFFER })).map(foldName));
  return paths.every((p) => !differing.has(foldName(p)));
}

/**
 * The worktree that has `into` checked out when its index already holds the change from `intoOld` to `tip`, or null.
 * The work is staged only after its gate passed, so a close run again on the same tip skips the gate (`closeInto`).
 * A refusal here returns null, so the gate runs first and `applyStaged` makes the same refusal after it.
 */
function stagedHolder(repo, into, intoOld, tip) {
  try {
    const holder = intoHolder(repo, into, 'stage the work on');
    return holder && stagedAt(holder.path, tip, changedPaths(repo, intoOld, tip)) ? holder : null;
  } catch (err) {
    if (err.exitCode !== EXIT_UNSAFE) throw err;
    return null;
  }
}

// latin1 maps each byte to one character, so a file that is not UTF-8 keeps its bytes. git takes the context lines of
// GIT_DIFF_OPTS over any flag, and git apply refuses a patch with none.
const PATCH_READ = { encoding: 'latin1', maxBuffer: GATE_MAX_BUFFER, env: { ...process.env, GIT_DIFF_OPTS: '' } };

/**
 * Step 7 of `close --stage`. Applies the changes from `intoOld` to `tip` to the index and files of the worktree that has
 * `into` checked out, and leaves `into` where it is, so the user reviews and commits them. A change already staged there
 * by an earlier close, before `into` gained a commit that made this close rebase, is not applied twice.
 */
function applyStaged(repo, name, into, intoOld, tip) {
  // Input
  const holder = intoHolder(repo, into, 'stage the work on');
  const paths = changedPaths(repo, intoOld, tip);
  let problem = null;
  let patch = '';
  let applied = null;

  // Process
  if (!holder) {
    throw unsafe(`--stage stages the work in the worktree that has ${into} checked out, and none has it, so ${into} is untouched. Check ${into} out, then run close again.`);
  }
  if (commitOf(repo, headsRef(into)) !== intoOld) {
    throw fail(`${into} moved while close ran, so nothing was staged and ${singleBranch(name)} keeps its gated work. Run close again.`, EXIT_CONFLICT);
  }
  if (stagedAt(holder.path, tip, paths)) {
    process.stderr.write(`the worktree at ${holder.path} already has the work of ${singleBranch(name)} staged\n`);
    return;
  }
  problem = landingProblem(holder.path, intoOld, tip, STAGED_WORK);
  if (problem) throw unsafe(`cannot stage the work in the worktree at ${holder.path}, so it is untouched. ${problem}`);
  // diff-tree reads none of the user's display settings, such as diff.noprefix, that git apply cannot read back.
  // --no-ext-diff, --no-textconv and PATCH_READ cover what an environment variable or a .gitattributes driver sets.
  patch = mustGit(repo, ['diff-tree', '-p', '--binary', '--full-index', '--no-renames', '--no-ext-diff', '--no-textconv', intoOld, tip], `reading the changes of ${singleBranch(name)}`, PATCH_READ);
  applied = git(holder.path, ['apply', '--index', '--whitespace=nowarn'], { input: Buffer.from(patch, PATCH_READ.encoding), maxBuffer: GATE_MAX_BUFFER });
  if (applied.code !== 0) throw unsafe(`staging the work of ${singleBranch(name)} in ${holder.path} failed, and git apply changed nothing: ${gitError(applied)}`);

  // Output
  if (!stagedAt(holder.path, tip, paths)) {
    throw unsafe(`the work of ${singleBranch(name)} was applied in ${holder.path} but its index does not match ${tip}. Nothing was removed. Check git -C ${shellQuote(holder.path)} diff --cached, then run close again.`);
  }
  process.stderr.write(`staged the work of ${singleBranch(name)} in ${holder.path}, and ${into} stays at ${intoOld}\n`);
}

/**
 * Deletes `branch` once the worktree that has `into` checked out holds its work staged, and returns whether it did.
 * The work is the change from where `branch` left `into` to its tip.
 */
function deleteIfStaged(repo, branch, into) {
  // Input
  const holder = intoHolder(repo, into, 'find the staged work on');
  const tip = commitOf(repo, headsRef(branch));
  const from = mustGit(repo, ['merge-base', headsRef(into), tip], `finding where ${branch} left ${into}`).trim();

  // Process + Output
  if (!holder || !stagedAt(holder.path, tip, changedPaths(repo, from, tip))) return false;
  mustDeleteBranch(repo, branch);
  return true;
}

/**
 * `close --into`: merges `aipg/<name>` into `into` only by fast-forward, after gating the exact commit `into`
 * will point at, then removes the worktree and deletes the branch. With `stage`, it stages the gated change in the
 * worktree that has `into` checked out instead, and `into` stays where it is. A refusal before the rebase changes
 * nothing but the carrier commit of step 3, which holds the staged work as it was. A close run again after a later
 * stop finishes the steps left, since steps 2 to 7 skip what is done. With stage, steps 6 and 7 are skipped when the
 * rebase left the tip where it was and that worktree already holds its change staged. `branchTargets` is the
 * `localBranchTargets` of `repo` that the caller read, or null.
 */
function closeInto(repo, name, into, gate, stage = false, branchTargets = null) {
  // Input
  const branch = singleBranch(name);
  const branchRef = headsRef(branch);
  const intoRef = headsRef(into);
  const opts = { unlandedAdvice: `commit it, or trash the worktree with its uncommitted work with node ${shellQuote(WT_SCRIPT)} close --repo ${shellQuote(repo)} --name ${name} --discard, which keeps the branch` };
  let targets = new Map();
  let exists = false;
  let entries = [];
  let entry = null;
  let present = false;
  let head = '';
  let intoOld = '';
  let before = '';
  let tip = '';
  let branchAt = '';
  let intoAt = '';
  let intoTarget = '';
  let stagedIn = null;
  let relisted = [];

  // Process
  // 1. `into` is a local branch other than the one being closed, no batch's branch, which close would move outside
  // the land lock, and no symbolic branch, which moves the branch it points at under another name.
  if (into === branch) throw unsafe(`--into ${into} is the branch being closed, so name the branch to merge it into`);
  if (isIntegration(into) || chainParts(into)) {
    throw unsafe(`--into ${into} is a branch of a batch, which only land moves, under the lock that keeps two merges into it apart. Name another --into, or land the change as a chain of that batch.`);
  }
  targets = branchTargets ?? localBranchTargets(repo);
  requireLocalBranch(repo, targets, into, '--into');
  intoTarget = targets.get(into);
  if (intoTarget) throw unsafe(`--into ${into} is a symbolic ref to ${intoTarget}, so a fast-forward of it would move ${intoTarget}. Pass the branch it points at as --into.`);

  // 2. Discovery. With no worktree, only the branch is left to settle.
  ({ exists, entries, entry } = discoverChange(repo, name, targets));
  if (!entry) {
    closeWithoutWorktree(repo, branch, into, exists, stage);
    return;
  }

  // 3. With stage, the staged work becomes a commit first, once the refusals that run no git call in the folder pass.
  // A worktree off its branch or with an operation in progress skips the carry, and the checks below refuse it.
  if (stage) requireStructural(repo, entry);
  if (stage && pathExists(entry.path) && headRef(entry.path) === branchRef && !operationInProgress(entry.path)) {
    carryStaged(entry.path, branch, name);
  }
  present = checkRemovable(repo, entry, entries, opts);
  head = present ? headRef(entry.path) : '';
  if (present && head !== branchRef) throw offBranch(entry.path, shortBranch(head) || head, branch, exists);

  // 4. A branch `into` already contains needs no merge. 5 to 7: rebase when `into` has a commit the branch lacks,
  // gate, fast-forward, or with stage gate and stage the change unless the tip's change is already staged.
  before = commitOf(repo, branchRef);
  tip = before;
  if (contains(repo, intoRef, before)) {
    process.stderr.write(`${into} already contains ${branch}, so nothing is merged and no gate runs\n`);
  } else if (!present) {
    throw unsafe(`the folder ${entry.path} of the worktree on ${branch} is gone, so close cannot gate the commits ${into} lacks. Run git -C ${shellQuote(repo)} worktree prune, check the branch out with git -C ${shellQuote(repo)} worktree add ${shellQuote(entry.path)} ${branch}, then run close again.`);
  } else {
    intoOld = commitOf(repo, intoRef);
    tip = rebaseOnto(entry.path, branch, into, intoOld, before);
    stagedIn = stage && tip === before ? stagedHolder(repo, into, intoOld, tip) : null;
    if (stagedIn) {
      process.stderr.write(`the worktree at ${stagedIn.path} already has the work of ${branch} staged, so no gate runs\n`);
    } else {
      gateTip(entry.path, branch, into, gate, tip, before);
      if (stage) applyStaged(repo, name, into, intoOld, tip);
      else fastForward(repo, name, into, intoOld, tip);
    }
  }

  // 8. Removal, re-read in case the gate's run changed the registration, then the branch `into` contains or, with
  // stage, holds staged.
  relisted = worktreesForClean(repo);
  removeWorktree(repo, findBranch(relisted, branch) ?? entry, relisted, opts);
  if (!deleteIfMerged(repo, branch, into) && !(stage && deleteIfStaged(repo, branch, into))) {
    branchAt = commitOf(repo, branchRef);
    throw unsafe(branchAt === tip
      ? `the worktree at ${entry.path} went to the trash, but ${into} no longer ${stage ? 'holds the work staged' : 'contains it'}, so ${branch} is kept. Check ${into}, then run close again.`
      : `the worktree at ${entry.path} went to the trash, but ${branch} moved from ${tip} to ${branchAt}, so the branch is kept. Check it out in a free folder with git -C ${shellQuote(repo)} worktree add <folder> ${branch}, then run close again, which gates it.`);
  }
  intoAt = commitOf(repo, intoRef);

  // Output
  process.stderr.write(`closed ${branch}: ${into} is at ${intoAt}\n`);
  process.stdout.write(`${entry.path}\n`);
}

/**
 * `close --discard`: trashes the worktree with any uncommitted work in it and keeps the branch. Every refusal of
 * `checkRemovable` but the unlanded-work and unfinished-operation ones still applies. So does the refusal of a
 * worktree off its branch with no rebase or bisect of it, since the prune drops the HEAD that reaches any commit
 * made off the branch, and of the worktree of another branch (see `refuseBorrowed`). A rebase or bisect of the branch goes with the worktree, and stderr names its detached HEAD.
 */
function closeDiscard(repo, name) {
  // Input
  const branch = singleBranch(name);
  const { exists, entries, entry } = discoverChange(repo, name, localBranchTargets(repo));
  let tip = '';

  // Process
  if (entry) {
    removeWorktree(repo, entry, entries, { discard: true });
  } else {
    git(repo, ['worktree', 'prune']);
    process.stderr.write(`no worktree is on ${branch}, so there is nothing to discard\n`);
    removeEmptyFolders(repo);
  }
  tip = exists ? commitOf(repo, headsRef(branch)) : '';

  // Output
  if (tip) process.stderr.write(`kept branch ${branch} at ${tip}. Delete it with git -C ${shellQuote(repo)} branch -D ${branch}\n`);
  if (entry) process.stdout.write(`${entry.path}\n`);
}

function close(opt) {
  // Input
  const repo = requireRepo(opt);
  const name = requireSingleName(opt);
  const stateDirs = requireStateDirs(opt);

  // Process + Output
  closeChange(repo, name, opt);
  trashScratch(stateDirs);
}

/** `close` for the change `name` in `repo`: `closeDiscard` with --discard, else `closeInto` on the --into or recorded base. */
function closeChange(repo, name, opt) {
  // Input
  const branch = singleBranch(name);
  const discard = opt.discard === true;
  const stage = opt.stage === true;
  let into = opt.into;
  let gate = '';
  let targets = null;
  let baseProblem = '';
  let change = null;

  // Process
  if (discard && (opt.into !== undefined || opt.gate !== undefined || stage)) {
    throw fail('close --discard takes no --into, --gate or --stage, since it merges nothing');
  }
  if (discard) {
    closeDiscard(repo, name);
    return;
  }
  gate = requireCommand(opt, 'gate');
  if (into === undefined) {
    into = recordedBase(repo, branch);
    targets = localBranchTargets(repo);
    baseProblem = into ? recordedBaseProblem(repo, targets, into) : '';
    change = into ? null : discoverChange(repo, name, targets);
  }
  if (baseProblem) throw unsafe(`open recorded ${into} as the base of ${branch} in git config ${baseKey(branch)}, and ${baseProblem}`);
  if (change && !change.exists && !change.entry) {
    git(repo, ['worktree', 'prune']);
    process.stderr.write(`no branch ${branch}, so there is nothing to close\n`);
    removeEmptyFolders(repo);
    return;
  }
  if (change) throw unsafe(`open recorded no base for ${branch}, so name the branch to merge it into with --into`);

  // Output
  closeInto(repo, name, into, gate, stage, targets);
}

// =============================================================================
// CLI
// =============================================================================

const VERBS = {
  init: { fn: init, flags: ['repo', 'batch', 'base', 'dir'] },
  prep: { fn: prep, flags: ['repo', 'batch', 'key', 'provision'] },
  land: { fn: land, flags: ['repo', 'batch', 'key', 'gate', 'scope-file', 'wait-ms', 'stale-ms'] },
  clean: { fn: clean, flags: ['repo', 'batch', 'key'], lists: ['state-dir'] },
  open: { fn: open, flags: ['repo', 'name', 'base', 'dir', 'provision'] },
  close: { fn: close, flags: ['repo', 'name', 'into', 'gate'], switches: ['discard', 'stage'], lists: ['state-dir'] },
};

const USAGE = `usage:
  node tools/wt.mjs init  --repo <abs> --batch <name> [--base <branch>] [--dir <abs>]
  node tools/wt.mjs prep  --repo <abs> --batch <name> --key <chain> [--provision "<cmd>"]
  node tools/wt.mjs land  --repo <abs> --batch <name> --key <chain> --gate "<cmd>" [--scope-file <abs>] [--wait-ms <n>] [--stale-ms <n>]
  node tools/wt.mjs clean --repo <abs> --key <chain> [--state-dir <abs>]...
  node tools/wt.mjs clean --repo <abs> --batch <name> [--state-dir <abs>]...
  node tools/wt.mjs open  --repo <abs> --name <name> [--base <branch>] [--dir <abs>] [--provision "<cmd>"]
  node tools/wt.mjs close --repo <abs> --name <name> [--into <branch>] --gate "<cmd>" [--stage] [--state-dir <abs>]...
  node tools/wt.mjs close --repo <abs> --name <name> --discard [--state-dir <abs>]...
--state-dir names an engine run's state dir, whose scratch folder clean and close move to the trash last.
With no --dir, init and open put the worktree in <root>/<project>/, where <root> is $AIPG_WT_ROOT, else aipg-wt at the
root of the main worktree's real path on Windows and aipg-wt in the home folder elsewhere. --dir names the parent
folder instead. clean and close remove the project folder once it holds no entry, then a derived <root> that holds none.`;

// A name becomes a ref segment AND a directory name, so a slash or a space would silently reshape both.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function requireValue(opt, name) {
  const value = opt[name];
  if (value === undefined) throw fail(`--${name} is required`);
  return value;
}

function requireName(opt, name) {
  const value = requireValue(opt, name);
  if (!NAME_RE.test(value)) {
    throw fail(`--${name} "${value}" is not a plain name — it becomes a branch segment and a directory name, so it must start with a letter or digit and hold only letters, digits, dot, underscore or hyphen`);
  }
  return value;
}

/**
 * `--name` for open and close, which may not start with int- in any case, since `aipg/int-<x>` reads as a batch's
 * integration branch, and a file system that folds case finds `aipg/INT-<x>` as that branch's loose ref.
 */
function requireSingleName(opt) {
  const name = requireName(opt, 'name');
  if (/^int-/i.test(name)) {
    throw fail(`--name "${name}" starts with "${name.slice(0, 'int-'.length)}", and aipg/int-<x> in any case reads as the integration branch of a batch, so pick a name that does not`);
  }
  return name;
}

function absolutePath(name, value) {
  if (!isAbsolute(value)) throw fail(`--${name} "${value}" must be an ABSOLUTE path`);
  return resolve(value);
}

function requireAbsolute(opt, name) {
  return absolutePath(name, requireValue(opt, name));
}

/** Every `--state-dir` given, absolute and once each, or an empty array. */
function requireStateDirs(opt) {
  const dirs = (opt['state-dir'] ?? []).map((value) => absolutePath('state-dir', value));
  return [...new Map(dirs.map((dir) => [caseKey(dir), dir])).values()];
}

function requireCommand(opt, name) {
  const value = requireValue(opt, name);
  if (!value.trim()) throw fail(`--${name} needs a command (it was empty)`);
  return value;
}

/**
 * Milliseconds, or the stated default. NOTHING is coerced: `Number("")` and `Number(" ")` are both 0 —
 * a legal-looking bound that would turn the lock wait off entirely — and `Number("10s")` is NaN, which
 * every comparison here answers false to, so a typo would silently make a land wait forever.
 */
function requireMs(opt, name, dflt) {
  const raw = opt[name];
  if (raw === undefined) return dflt;
  if (!/^\d+$/.test(raw)) throw fail(`--${name} "${raw}" must be a whole number of MILLISECONDS (digits only)`);
  return Number(raw);
}

/** `--repo`, once git finds a repository there. The check asks for the common dir, which most verbs read later. */
function requireRepo(opt) {
  const repo = requireAbsolute(opt, 'repo');
  const r = git(repo, COMMON_DIR_ARGS);
  if (r.code !== 0) throw fail(`--repo ${repo} is not a git repository: ${firstLine(r.stderr)}`);
  keepCommonDir(repo, r.stdout);
  return repo;
}

/**
 * `<verb> [--flag value]… [--switch]…`, validated. NOTHING is coerced: a bare `--batch` is an error, never
 * the string "true" quietly naming a branch (the defect gen-units.mjs's numeric flags were fixed for), and a
 * flag belonging to another verb is an error rather than a silently ignored argument. A switch such as
 * `--discard` takes no value and reads as `true`. A list flag such as `--state-dir` may repeat and reads as the array
 * of its values.
 */
export function parseArgv(argv) {
  const [verb, ...rest] = argv;
  if (!verb || !Object.hasOwn(VERBS, verb)) throw fail(`${verb ? `unknown verb "${verb}"` : 'no verb given'} — ${USAGE}`);

  const { flags, switches = [], lists = [] } = VERBS[verb];
  const opt = {};

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith('--')) throw fail(`unexpected argument "${token}" — every value follows its own flag. ${USAGE}`);

    const name = token.slice(2);
    const repeats = lists.includes(name);
    if (!flags.includes(name) && !switches.includes(name) && !repeats) {
      throw fail(`unknown flag "--${name}" for ${verb} — it takes ${[...flags, ...switches, ...lists].map((f) => `--${f}`).join(' ')}`);
    }
    if (opt[name] !== undefined && !repeats) throw fail(`--${name} was given twice`);
    if (switches.includes(name)) {
      opt[name] = true;
      continue;
    }

    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) throw fail(`--${name} needs a value`);
    opt[name] = repeats ? [...(opt[name] ?? []), value] : value;
    i++;
  }
  return { verb, opt };
}

export function main(argv) {
  const { verb, opt } = parseArgv(argv);
  commonDirs = new Map();
  try {
    VERBS[verb].fn(opt);
  } finally {
    commonDirs = null;
  }
}

// Node resolves the MAIN module through realpath by default (`--preserve-symlinks-main` off), so
// `import.meta.url` is canonical while argv[1] is whatever the caller typed. A symlink, a Windows junction
// or a `subst` drive anywhere in the invocation path makes the two differ and `invokedDirectly` false. The
// process then writes nothing at exit 0 and bypasses every loud failure above, the silent-success shape
// this file exists to prevent. Realpath BOTH sides, so it holds under `--preserve-symlinks-main` too.
// (Twin of the same expression in tools/plan-block.mjs, per tests/CLAUDE.md §1.)
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

if (invokedDirectly) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`wt: ${err.message}\n`);
    process.exitCode = err.exitCode ?? EXIT_ERROR;
  }
}
