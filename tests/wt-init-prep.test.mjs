// tools/wt.mjs init and prep.
// What is worth asserting here is the git behaviour the tool is built on, not the tool's own bookkeeping:
// that the hook refuses `git stash` in a batch worktree while commit/branch/merge still work (the M19
// brick), that it leaves the user's own worktrees alone (M31), that prep's self-test catches a missing
// hook without leaving a probe entry on the shared stash stack, and that N concurrent preps do not race
// (M26 — spawn + Promise.all; execFileSync is blocking and would prove nothing).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { section, ok, eq } from './harness.mjs';
import { HOOK } from '../tools/wt.mjs';
import { SCRIPT, wt, GIT_OVERFLOW_STUB, GIT_RACE_STUB, wtStubbed, wtDuring, at, git, norm, firstLine, readOr, worktreePaths, sha, hookOf, recordOf, withFixture, commitFile, spawnCli, hasGit, under, batchOf, gateCmd, hookIn, runCli, fixtureEnv, Q } from './wt-helpers.mjs';

if (!hasGit) {
  console.log('  ! SKIPPED — git is not on PATH, and every check in this file drives a real repo');
} else {

section('init cuts the integration branch, checks it out, and installs the hook');
await withFixture(({ root, repo }) => {
  const r = wt(['init', '--repo', repo, '--batch', 'b1']);
  eq(r.code, 0, `init exits 0 (${firstLine(r.stderr)})`);
  ok(worktreePaths(repo).includes(norm(under(repo, 'aipg-int-b1'))), 'the integration worktree sits in the project folder of the repo');
  ok(sha(repo, 'refs/heads/aipg/int-b1') !== '', 'branch aipg/int-b1 exists');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), sha(repo, 'refs/heads/main'), 'with --base omitted it is cut from the CURRENT HEAD branch');

  const hook = hookOf(under(repo, 'aipg-int-b1'));
  ok(existsSync(hook), `the hook is at the --git-path location (${hook})`);
  eq(readFileSync(hook, 'utf8'), HOOK, 'the hook content is byte-exact');

  const again = wt(['init', '--repo', repo, '--batch', 'b1']);
  eq(again.code, 0, 'a second init of the SAME batch is a no-op exit 0');
  eq(worktreePaths(repo).length, 2, '...adding no second worktree');
  eq(git(repo, ['status', '--porcelain']).stdout.trim(), '', 'git status in the checkout lists nothing');

  const other = wt(['init', '--repo', repo, '--batch', 'b2']);
  eq(other.code, 40, 'a second, DIFFERENT batch while b1 is active exits 40');
  ok(/already active/.test(other.stderr), `...naming the batch that holds it: ${firstLine(other.stderr)}`);
});

section('prep puts a chain beside the integration worktree that init --dir placed');
await withFixture(({ root, repo }) => {
  const alt = join(root, 'alt');
  eq(wt(['init', '--repo', repo, '--batch', 'b1', '--dir', alt]).code, 0, 'init --dir exits 0');
  const chain = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  eq(norm(chain.stdout.trim()), norm(join(alt, 'aipg-alpha')), 'prep follows the integration worktree into --dir');
});

section('--base picks the branch to cut from; a detached HEAD has no default to fall back to');
await withFixture(({ repo }) => {
  git(repo, ['checkout', '-q', '-b', 'dev']);
  writeFileSync(join(repo, 'b.txt'), 'two\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-qm', 'dev work']);
  git(repo, ['checkout', '-q', 'main']);

  const r = wt(['init', '--repo', repo, '--batch', 'b1', '--base', 'dev']);
  eq(r.code, 0, `init --base dev exits 0 (${firstLine(r.stderr)})`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), sha(repo, 'refs/heads/dev'), 'the integration branch is cut from --base, not from HEAD');
  ok(sha(repo, 'refs/heads/aipg/int-b1') !== sha(repo, 'refs/heads/main'), '...which is a different commit from HEAD here');
});
await withFixture(({ repo }) => {
  git(repo, ['checkout', '-q', '--detach', 'HEAD']);
  const r = wt(['init', '--repo', repo, '--batch', 'b1']);
  eq(r.code, 40, 'a detached HEAD with no --base exits 40 rather than guessing a default branch');
  ok(/DETACHED HEAD/.test(r.stderr), `...loudly: ${firstLine(r.stderr)}`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), '', '...and creates no branch');
});

section('a RELATIVE core.hooksPath is refused before any worktree or hook exists');
await withFixture(({ root, repo }) => {
  // Git resolves a relative hooks path inside each worktree, so the hook would guard the integration
  // worktree alone and every prep's self-test would fail with "re-run init".
  git(repo, ['config', 'core.hooksPath', '.husky']);
  const r = wt(['init', '--repo', repo, '--batch', 'b1']);
  eq(r.code, 40, 'init exits 40 on a relative core.hooksPath');
  ok(/core\.hooksPath/.test(r.stderr), `...naming it: ${firstLine(r.stderr)}`);
  ok(!worktreePaths(repo).some((p) => /aipg-int-/.test(p)), '...creating no integration worktree');
  ok(!existsSync(under(repo, 'aipg-int-b1')), '...and no folder for one');
  eq(git(repo, ['branch', '--list', 'aipg/int-*']).stdout.trim(), '', '...and no aipg/int-* branch');
  ok(!existsSync(join(repo, '.husky', 'reference-transaction')), '...and no hook written');
});

section('a FOREIGN reference-transaction hook is never clobbered');
await withFixture(({ repo }) => {
  const hook = join(repo, '.git', 'hooks', 'reference-transaction');
  const foreign = '#!/bin/sh\n# somebody else got here first\nexit 0\n';
  mkdirSync(join(repo, '.git', 'hooks'), { recursive: true });
  writeFileSync(hook, foreign);

  const r = wt(['init', '--repo', repo, '--batch', 'b1']);
  eq(r.code, 40, 'init exits 40 when a different hook already exists');
  eq(readFileSync(hook, 'utf8'), foreign, '...and the existing hook is untouched');
  ok(/refusing to clobber/.test(r.stderr), `...saying so: ${firstLine(r.stderr)}`);
});

section('prep adds one worktree per chain, and the hook is live inside it');
await withFixture(({ root, repo }) => {
  const early = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  eq(early.code, 40, 'prep before init exits 40');
  ok(/init/.test(early.stderr), `...naming init as the fix: ${firstLine(early.stderr)}`);

  wt(['init', '--repo', repo, '--batch', 'b1']);
  const r = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  eq(r.code, 0, `prep exits 0 — its hook self-test passed (${firstLine(r.stderr)})`);
  const chain = r.stdout.trim();
  eq(norm(chain), norm(under(repo, 'aipg-alpha')), 'it prints the worktree path, in the same folder as the integration worktree');
  ok(sha(repo, 'refs/heads/aipg/b1/alpha') !== '', 'the branch is exactly aipg/<batch>/<chain>');
  ok(!existsSync(at(chain, '.aipg-hook-probe')), 'the self-test left no probe file behind');
  eq(git(chain, ['status', '--porcelain']).stdout.trim(), '', '...a clean worktree');
  eq(git(chain, ['stash', 'list']).stdout.trim(), '', '...and an empty stash stack');

  // The refusal itself. A stash needs something to save, so make a change first.
  writeFileSync(at(chain, 'c.txt'), 'c\n');
  const stash = git(chain, ['stash', 'push', '-u', '-m', 'x']);
  ok(stash.code !== 0, 'git stash inside the prepped worktree is refused');
  ok(/AIPG: refuse/.test(stash.stderr), `...with the AIPG message: ${firstLine(stash.stderr)}`);
  eq(git(chain, ['stash', 'list']).stdout.trim(), '', '...and no entry reaches the shared stash stack');

  // M19: the naive hook exits 1 on EVERY ref transaction, which would brick all of these.
  writeFileSync(at(chain, 'c.txt'), 'c\n');
  git(chain, ['add', '-A']);
  eq(git(chain, ['commit', '-qm', 'alpha work']).code, 0, 'git commit in a batch worktree still works');
  eq(git(chain, ['branch', 'probe-branch']).code, 0, 'git branch still works');
  eq(git(under(repo, 'aipg-int-b1'), ['merge', '--no-ff', '-m', 'land alpha', 'aipg/b1/alpha']).code, 0, 'git merge into the integration worktree still works');

  // M31: the hook is scoped to aipg-* worktrees, so the user's own tree keeps git stash.
  writeFileSync(join(repo, 'a.txt'), 'changed\n');
  eq(git(repo, ['stash', 'push', '-u', '-m', 'user own']).code, 0, 'the MAIN worktree keeps git stash');
  eq(git(repo, ['stash', 'pop']).code, 0, '...and git stash pop');
  eq(git(repo, ['stash', 'list']).stdout.trim(), '', '...leaving the stack empty');
});

section("a stash entry the operator already had is not residue — prep's self-test asks only for its own entry");
await withFixture(({ root, repo }) => {
  // refs/stash is ONE stack for the entire repo, so "is the stack empty" would answer exit 40 for every developer
  // with WIP stashed in the target repo, from a self-test that PASSED.
  writeFileSync(join(repo, 'a.txt'), 'operator WIP\n');
  eq(git(repo, ['stash', 'push', '-u', '-m', 'operator WIP']).code, 0, 'the operator stashes their own work before any of this');
  const before = git(repo, ['stash', 'list']).stdout.trim();
  ok(before !== '', '...so refs/stash is NOT empty when prep runs');

  eq(wt(['init', '--repo', repo, '--batch', 'b1']).code, 0, 'init exits 0 with that entry on the stack');
  const r = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  eq(r.code, 0, `prep exits 0 — the pre-existing entry is not the probe's residue (${firstLine(r.stderr)})`);
  eq(norm(r.stdout.trim()), norm(under(repo, 'aipg-alpha')), '...and it still prints the worktree path');
  eq(git(repo, ['stash', 'list']).stdout.trim(), before, "...leaving the operator's own entry exactly as it was");
  ok(!existsSync(under(repo, 'aipg-alpha', '.aipg-hook-probe')), '...and no probe file behind');
});

section("an IGNORED probe file never makes the self-test pop the operator's own stash entry");
await withFixture(({ root, repo }) => {
  // `stash push -u` skips ignored files and exits 0 with no entry made, so a pop keyed on that exit code
  // applied the operator's top stash into the fresh chain worktree and dropped it from the stack.
  writeFileSync(join(repo, '.gitignore'), '.*\n!.gitignore\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-qm', 'ignore dotfiles']);
  writeFileSync(join(repo, 'a.txt'), 'operator WIP\n');
  eq(git(repo, ['stash', 'push', '-u', '-m', 'operator WIP']).code, 0, 'the operator stashes their own work before init');
  const list = git(repo, ['stash', 'list']).stdout.trim();
  const reflog = git(repo, ['log', '-g', '--format=%H', 'refs/stash']).stdout.trim();
  ok(list !== '' && reflog !== '', '...so refs/stash holds one entry when prep runs');

  eq(wt(['init', '--repo', repo, '--batch', 'b1']).code, 0, 'init exits 0');
  const r = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  eq(r.code, 0, `prep exits 0 — the hook refused the probe although the repo ignores it (${firstLine(r.stderr)})`);
  eq(git(repo, ['stash', 'list']).stdout.trim(), list, "...the operator's stash list is unchanged");
  eq(git(repo, ['log', '-g', '--format=%H', 'refs/stash']).stdout.trim(), reflog, '...and so is the refs/stash reflog');
  eq(git(under(repo, 'aipg-alpha'), ['status', '--porcelain', '--ignored']).stdout.trim(), '', '...and the chain worktree is clean, probe included');
});

section("prep's self-test catches a hook removed behind its back, and leaves no probe residue");
await withFixture(({ root, repo }) => {
  wt(['init', '--repo', repo, '--batch', 'b1']);
  rmSync(hookOf(under(repo, 'aipg-int-b1')), { force: true });

  const r = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'beta']);
  eq(r.code, 40, 'prep exits 40 when the stash probe is ACCEPTED');
  ok(/self-test FAILED/.test(r.stderr), `...saying which check failed: ${firstLine(r.stderr)}`);
  eq(git(repo, ['stash', 'list']).stdout.trim(), '', '...with no probe entry left on the shared stash stack');
  ok(!existsSync(under(repo, 'aipg-beta', '.aipg-hook-probe')), '...and no probe file left in the worktree');
  eq(git(under(repo, 'aipg-beta'), ['status', '--porcelain']).stdout.trim(), '', '...and a clean worktree');
});

section("prep's self-test names a change in the worktree, and blames the probe only for one made after a provision");
await withFixture(({ root, repo }) => {
  eq(wt(['init', '--repo', repo, '--batch', 'b1']).code, 0, 'init a batch');
  const hook = hookIn(repo, 'post-checkout', '#!/bin/sh\necho made > made.txt\n');
  const made = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  eq(made.code, 40, 'prep exits 40 over a file a post-checkout hook wrote');
  ok(/the worktree is not clean \(\?\? made\.txt\)/.test(made.stderr), `...naming it: ${firstLine(made.stderr)}`);
  ok(!/before the probe/.test(made.stderr), '...and not blaming the probe, which ran after the hook');

  // A repo that hides untracked files from git status, as a large one may, prepares its chains over the same file.
  eq(git(repo, ['config', 'status.showUntrackedFiles', 'no']).code, 0, 'the repo hides untracked files');
  for (const [key, extra] of [['hides', []], ['provisioned', ['--provision', gateCmd(root, 'leaves', "require('fs').writeFileSync('new.txt', 'new\\n');\n")]]]) {
    const hidden = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', key, ...extra]);
    eq(hidden.code, 0, `prep ${key} exits 0 over a file status.showUntrackedFiles=no hides (${firstLine(hidden.stderr)})`);
  }
  git(repo, ['config', '--unset', 'status.showUntrackedFiles']);
  rmSync(hook);

  // The provision takes the hook away, so its probe is stashed and popped, and the staging happens in between.
  const provision = gateCmd(root, 'provision', `require('fs').writeFileSync('a.txt', 'provisioned\\n'); require('fs').rmSync(${JSON.stringify(hookOf(under(repo, 'aipg-int-b1')))});\n`);
  const changed = wtDuring({ call: 'stash pop', before: ['-C', under(repo, 'aipg-beta'), 'add', 'a.txt'] },
    ['prep', '--repo', repo, '--batch', 'b1', '--key', 'beta', '--provision', provision]);
  eq(changed.code, 40, 'prep exits 40 when the worktree changes during the probe that follows a provision');
  ok(/CLEAN UP BY HAND: the worktree is not as it was before the probe \(M  a\.txt\)/.test(changed.stderr), `...naming the change: ${firstLine(changed.stderr)}`);
});

section("prep's self-test leaves an entry the operator or a sibling prep stashes during its probe on the stack, and never pops it");
await withFixture(({ repo }) => {
  const stack = () => git(repo, ['stash', 'list', '--format=%gs']).stdout.trim();
  const PROBE = 'stash push --all -m aipg-probe';
  const stashing = (message) => ['-C', repo, 'stash', 'push', '-m', message];
  const prepDuring = (key, event) => {
    writeFileSync(join(repo, 'a.txt'), `WIP during ${key}\n`);
    return wtDuring({ call: PROBE, ...event }, ['prep', '--repo', repo, '--batch', 'b1', '--key', key]);
  };
  const cleanChain = (key) => eq(git(under(repo, `aipg-${key}`), ['status', '--porcelain', '--ignored']).stdout.trim(), '', '...and the chain worktree is clean');
  eq(wt(['init', '--repo', repo, '--batch', 'b1']).code, 0, 'init a batch');

  // A sibling's probe differs from this one only by its id.
  for (const [key, message] of [['alpha', 'OPERATOR WIP'], ['beta', 'aipg-probe'], ['gamma', 'aipg-probe 00000000-0000-4000-8000-000000000000']]) {
    const r = prepDuring(key, { lockIndex: true, after: stashing(message) });
    eq(r.code, 40, `a probe that a held index.lock stops exits 40 beside an entry "${message}"`);
    ok(/self-test could not run .*index\.lock.*never exercised/.test(r.stderr), `...giving git's reason: ${firstLine(r.stderr)}`);
    ok(!/ACCEPTED|CLEAN UP BY HAND/.test(r.stderr), '...and neither calling the hook broken nor asking for a clean-up');
    eq(stack(), `On main: ${message}`, '...the entry stays on the stack');
    cleanChain(key);
    eq(git(repo, ['stash', 'drop', '-q']).code, 0, 'the entry is dropped');
  }

  const live = prepDuring('delta', { after: stashing('OPERATOR WIP') });
  eq(live.code, 0, `a probe the hook refused is green beside a new entry of the operator (${firstLine(live.stderr)})`);
  eq(stack(), 'On main: OPERATOR WIP', '...which stays on the stack');
  cleanChain('delta');

  rmSync(hookOf(under(repo, 'aipg-int-b1')), { force: true });
  const broken = prepDuring('epsilon', { after: stashing('OPERATOR WIP 2') });
  eq(broken.code, 40, 'a probe that git stashed exits 40');
  ok(/self-test FAILED.*was ACCEPTED/.test(broken.stderr), `...saying so: ${firstLine(broken.stderr)}`);
  ok(!/CLEAN UP BY HAND/.test(broken.stderr), "...with nothing to clean up, since the operator's entries are no residue");
  eq(stack(), 'On main: OPERATOR WIP 2\nOn main: OPERATOR WIP', "...the probe's entry is gone from below the operator's new one, and both of the operator's stay");
  cleanChain('epsilon');

  // git names the branch in the entry, and a hook run by the checkout can have switched it.
  hookIn(repo, 'post-checkout', '#!/bin/sh\ngit symbolic-ref HEAD refs/heads/elsewhere\n');
  eq(git(repo, ['branch', 'elsewhere']).code, 0, 'a branch a hook switches the chain worktree to');
  const switched = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'zeta']);
  eq(switched.code, 40, 'a probe stashed on another branch exits 40');
  ok(/self-test FAILED/.test(switched.stderr), `...as an accepted probe: ${firstLine(switched.stderr)}`);
  ok(!/aipg-probe/.test(stack()), '...with no probe entry left on the stack');
});

section("prep names the probe's entry when its pop fails, and leaves it on the stack");
await withFixture(({ repo }) => {
  eq(wt(['init', '--repo', repo, '--batch', 'b1']).code, 0, 'init a batch');
  rmSync(hookOf(under(repo, 'aipg-int-b1')), { force: true });
  const r = wtDuring({ call: 'stash pop', lockIndex: true }, ['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  eq(r.code, 40, 'prep exits 40');
  ok(/CLEAN UP BY HAND: the shared stash stack still holds the probe's entry \(stash@\{0\}\) \(stash pop: /.test(r.stderr), `...naming the entry and the failed pop: ${firstLine(r.stderr)}`);
});

section("prep waits for the refs/stash lock a concurrent prep holds while it pops the probe's entry, so the entry leaves the stack");
await withFixture(({ repo }) => {
  eq(wt(['init', '--repo', repo, '--batch', 'b1']).code, 0, 'init a batch');
  rmSync(hookOf(under(repo, 'aipg-int-b1')), { force: true });
  // Well past git's own wait of 100 ms and well inside the wait prep sets.
  const r = wtDuring({ call: 'stash pop', holdStashMs: 1500 }, ['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  eq(r.code, 40, 'prep exits 40, since git accepted the probe');
  ok(/self-test FAILED/.test(r.stderr) && !/CLEAN UP BY HAND/.test(r.stderr), `...with nothing to clean up: ${firstLine(r.stderr)}`);
  eq(git(repo, ['stash', 'list']).stdout.trim(), '', '...and no probe entry left on the shared stash stack');
});

section('--provision runs in the new worktree; a red one exits 40 and keeps the worktree');
await withFixture(({ root, repo }) => {
  wt(['init', '--repo', repo, '--batch', 'b1']);
  const good = join(root, 'provision-ok.cjs');
  const bad = join(root, 'provision-bad.cjs');
  writeFileSync(good, "require('fs').writeFileSync('provisioned.txt', 'ok\\n');\n");
  writeFileSync(bad, "process.stderr.write('provision blew up\\n'); process.exit(3);\n");

  const green = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha', '--provision', `node "${good}"`]);
  eq(green.code, 0, `a zero-exit --provision keeps prep green (${firstLine(green.stderr)})`);
  ok(existsSync(under(repo, 'aipg-alpha', 'provisioned.txt')), '...and it ran with cwd = the new worktree');

  const red = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'gamma', '--provision', `node "${bad}"`]);
  eq(red.code, 40, 'a nonzero --provision exits 40');
  ok(/provision blew up/.test(red.stderr), "...surfacing the command's own stderr");
  ok(worktreePaths(repo).includes(norm(under(repo, 'aipg-gamma'))), '...and LEAVES the worktree registered');
  ok(/left in place\. Fix the cause, then remove this worktree with .*clean --repo .* --key gamma, or, when clean refuses the files the provision left, with the trash and prune commands its refusal prints, delete the branch with git -C .* branch -D aipg\/b1\/gamma, then run prep again\./.test(red.stderr), '...naming the way to a new prep');
  ok(!/by hand/.test(red.stderr), '...and no provision by hand, after which nothing proves the hook');
});

section('a provision past 1 MiB passes, and one KILLED for flooding its output buffer is SAID so, never given a fabricated exit code, with its worktree named as left in place');
await withFixture(({ root, repo }) => {
  // Node caps a child's combined stdout+stderr at 1 MiB unless told otherwise, and a child that exceeds
  // it is KILLED reporting NO exit status — `err.status` is null. Read as `status ?? 1`, that is an exit
  // code nothing observed, indistinguishable from a real failure. The tool must name the overflow. A
  // provision gets a gate's room, which no test can fill, so the stub kills it there.
  wt(['init', '--repo', repo, '--batch', 'b1']);
  const loud = join(root, 'provision-loud.cjs');
  writeFileSync(loud, "process.stdout.write('x'.repeat(2 * 1024 * 1024));\nprocess.exit(0);\n");

  // No firstLine() on these two stderrs: each carries the provision's 2 MiB of output, relayed verbatim.
  eq(wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'loud', '--provision', `node "${loud}"`]).code, 0, 'a provision that writes 2 MiB and exits 0 keeps prep green');
  eq(wt(['open', '--repo', repo, '--name', 'noisy', '--provision', `node "${loud}"`]).code, 0, '...and keeps open green');

  const r = wtStubbed(GIT_OVERFLOW_STUB, ['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha', '--provision', 'node -e 0'], { AIPG_SHELL_OVERFLOW: '1' });
  eq(r.code, 40, 'a prep whose provision overflows the buffer exits 40');
  ok(/KILLED/.test(r.stderr), `...saying it was killed: ${firstLine(r.stderr)}`);
  ok(/NOT a report that it failed/.test(r.stderr), '...and refusing to call an unobserved exit code a failure');
  ok(/1073741824 bytes/.test(r.stderr), "...naming the gate's limit it hit");
  ok(/left in place\. Make it quieter, then remove this worktree with .*clean --repo .* --key alpha, or, when clean refuses the files the provision left, with the trash and prune commands its refusal prints, delete the branch with .*, then run prep again\./.test(r.stderr), '...and the way to a new prep');
  ok(worktreePaths(repo).includes(norm(under(repo, 'aipg-alpha'))), '...which stays registered');

  const o = wtStubbed(GIT_OVERFLOW_STUB, ['open', '--repo', repo, '--name', 'feat', '--provision', 'node -e 0'], { AIPG_SHELL_OVERFLOW: '1' });
  eq(o.code, 40, 'an open whose provision overflows the buffer exits 40');
  ok(/KILLED .*left in place\. Make it quieter, then re-provision it by hand with node -e 0, or remove it with .*close --repo .* --name feat --discard, which keeps the branch/.test(o.stderr), `...naming the close --discard that removes the worktree it keeps: ${firstLine(o.stderr)}`);
  ok(worktreePaths(repo).includes(norm(under(repo, 'aipg-feat'))), '...which stays registered');
});

section('three CONCURRENT preps of distinct keys all succeed (M26)');
await withFixture(async ({ root, repo }) => {
  wt(['init', '--repo', repo, '--batch', 'b1']);
  const keys = ['c1', 'c2', 'c3'];
  const runs = await Promise.all(keys.map((key) =>
    spawnCli([SCRIPT, 'prep', '--repo', repo, '--batch', 'b1', '--key', key])));

  runs.forEach((r, i) => eq(r.code, 0, `concurrent prep ${keys[i]} exits 0 (${firstLine(r.stderr)})`));
  // M26's measurement was `errs=[]`, not just "the exits were 0": the racing shape emitted git fatals
  // ("already exists", "cannot lock ref HEAD", "index.lock: File exists") on runs that still registered.
  runs.forEach((r, i) => ok(!/^(fatal|error):/m.test(r.stderr), `concurrent prep ${keys[i]} raised no git error`));
  const paths = worktreePaths(repo);
  for (const key of keys) ok(paths.includes(norm(under(repo, `aipg-${key}`))), `aipg-${key} is registered`);
  eq(paths.length, 5, 'main + integration + 3 chains — nothing lost to the race');
  eq(git(repo, ['stash', 'list']).stdout.trim(), '', 'three concurrent self-tests left the stash stack empty');
});

section('prep waits for the refs/stash lock that the self-test of a concurrent prep holds, so its own self-test reaches the hook (M26)');
await withFixture(async ({ repo }) => {
  eq(wt(['init', '--repo', repo, '--batch', 'b1']).code, 0, 'init a batch');
  const lock = at(repo, '.git', 'refs', 'stash.lock');
  const probe = join(under(repo, 'aipg-waits'), '.aipg-hook-probe');
  let exited = false;
  writeFileSync(lock, '');
  const run = spawnCli([SCRIPT, 'prep', '--repo', repo, '--batch', 'b1', '--key', 'waits']).finally(() => { exited = true; });
  while (!existsSync(probe) && !exited) await sleep(20);
  ok(!exited, 'prep reaches its self-test while the lock is held');
  // Well past git's own wait of 100 ms and well inside the wait prep sets.
  await sleep(2000);
  rmSync(lock);
  const r = await run;
  eq(r.code, 0, `prep exits 0 once the lock is released (${firstLine(r.stderr)})`);
});

section("prep, open and close retry a git call that dies reading a concurrent add's half-written commondir, five runs at most (M26)");
await withFixture(({ repo }) => {
  // A concurrent add creates its commondir before it writes it, and a git call that reads every worktree dies on
  // the empty file.
  const race = (key, races, env = {}) => wtStubbed(GIT_RACE_STUB, ['prep', '--repo', repo, '--batch', 'b1', '--key', key], { AIPG_ADD_RACE: races, ...env });
  eq(wt(['init', '--repo', repo, '--batch', 'b1']).code, 0, 'init a batch');

  const typo = race('typo', 'worktree add');
  ok(typo.code !== 0 && /AIPG_ADD_RACE entries must read <subcommand>:<n>, got worktree add/.test(typo.stderr), 'a mistyped AIPG_ADD_RACE entry fails as a fixture error');

  const added = race('added', 'worktree add:4');
  eq(added.code, 0, `prep whose worktree add meets the race four times exits 0 (${firstLine(added.stderr)})`);
  ok(worktreePaths(repo).includes(norm(under(repo, 'aipg-added'))), '...with its worktree registered');

  const listed = race('listed', 'worktree list:4');
  eq(listed.code, 0, `prep whose worktree list meets the race four times exits 0 (${firstLine(listed.stderr)})`);

  const unlocked = race('unlocked', 'worktree list:4', { AIPG_ADD_RACE_FILE: 'locked' });
  eq(unlocked.code, 0, `prep whose worktree list loses a concurrent add's locked file four times exits 0 (${firstLine(unlocked.stderr)})`);

  const translated = race('local', 'worktree add:1', { AIPG_GIT_TRANSLATED: '1' });
  eq(translated.code, 0, `the race under a git that translates its messages is retried too (${firstLine(translated.stderr)})`);

  const lost = race('lost', 'worktree add:5,branch -D:1');
  eq(lost.code, 40, 'prep whose worktree add meets the race five times exits 40');
  ok(/aipg-racer\/commondir/.test(lost.stderr), `...giving git's reason: ${firstLine(lost.stderr)}`);
  ok(/that this call created was deleted/.test(lost.stderr), '...and says its branch was deleted, past a race on the delete');
  eq(sha(repo, 'refs/heads/aipg/b1/lost'), '', '...which it was');
  ok(!worktreePaths(repo).includes(norm(under(repo, 'aipg-lost'))), '...and registers no worktree');

  const opened = wtStubbed(GIT_RACE_STUB, ['open', '--repo', repo, '--name', 'feat'], { AIPG_ADD_RACE: 'worktree add:1' });
  eq(opened.code, 0, `open whose worktree add meets the race once exits 0 (${firstLine(opened.stderr)})`);

  eq(wt(['open', '--repo', repo, '--name', 'done']).code, 0, 'open a worktree whose branch main already contains');
  const closed = wtStubbed(GIT_RACE_STUB, ['close', '--repo', repo, '--name', 'done', '--into', 'main', '--gate', 'node -e 0'], { AIPG_ADD_RACE: 'branch -D:4' });
  eq(closed.code, 0, `close whose branch delete meets the race four times exits 0 (${firstLine(closed.stderr)})`);
  eq(sha(repo, 'refs/heads/aipg/done'), '', '...and deletes the branch');
});

section('init cuts the integration branch from the current branch, and prep the chain branch from the integration branch, when a tag has the same name');
await withFixture(({ repo }) => {
  const older = sha(repo, 'refs/heads/main');
  commitFile(repo, 'n.txt', 'newer\n');
  eq(git(repo, ['tag', 'main', older]).code, 0, 'a tag main names an older commit');
  const initR = wt(['init', '--repo', repo, '--batch', 'b1']);
  eq(initR.code, 0, `init with no --base exits 0 (${firstLine(initR.stderr)})`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), sha(repo, 'refs/heads/main'), '...and cuts aipg/int-b1 from the main branch, not the tag');
  eq(git(repo, ['tag', 'aipg/int-b1', older]).code, 0, 'a tag aipg/int-b1 names an older commit');
  const r = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  eq(r.code, 0, `prep exits 0 (${firstLine(r.stderr)})`);
  eq(sha(repo, 'refs/heads/aipg/b1/alpha'), sha(repo, 'refs/heads/aipg/int-b1'), '...and cuts aipg/b1/alpha from the integration branch, not the tag');
});

section('prep proves the hook again after --provision, and exits 40 when the provision switched it off');
await withFixture(({ root, repo }) => {
  eq(wt(['init', '--repo', repo, '--batch', 'b1']).code, 0, 'init a batch');
  const script = (name, body) => {
    const path = join(root, `provision-${name}.cjs`);
    writeFileSync(path, `const git = (...args) => require('child_process').execFileSync('git', args);\nconst put = require('fs').writeFileSync;\n${body}\n`);
    return `node "${path}"`;
  };
  const prep = (key, provision) => wt(['prep', '--repo', repo, '--batch', 'b1', '--key', key, '--provision', provision]);
  const HUSKY = "git('config', 'core.hooksPath', '.husky/_');";
  const hooksBefore = git(repo, ['config', '--get', 'core.hooksPath']).stdout.trim();
  const putBack = () => (hooksBefore ? git(repo, ['config', 'core.hooksPath', hooksBefore]) : git(repo, ['config', '--unset', 'core.hooksPath']));
  const stashes = () => git(repo, ['stash', 'list']).stdout.trim();

  const files = prep('files', script('files', "put('a.txt', 'provisioned\\n'); put('new.txt', 'new\\n');"));
  eq(files.code, 0, `a provision that leaves a modified and an untracked file keeps prep green (${firstLine(files.stderr)})`);
  eq(git(under(repo, 'aipg-files'), ['status', '--porcelain']).stdout, ' M a.txt\n?? new.txt\n', '...with both files as it left them');

  const r = prep('husky', script('husky', `put('a.txt', 'provisioned\\n'); put('new.txt', 'new\\n'); ${HUSKY}`));
  eq(r.code, 40, 'a provision that changes core.hooksPath exits 40');
  ok(/self-test FAILED.*the provision changed core\.hooksPath from .* to "\.husky\/_", so git now looks for the hook in another folder, in this worktree and in every other one that reads the new value\./.test(r.stderr), `...naming the change: ${firstLine(r.stderr)}`);
  ok(hooksBefore ? r.stderr.includes(`config core.hooksPath ${Q}`) : r.stderr.includes('config --unset core.hooksPath, remove this worktree with'), '...and the command that restores the old value');
  ok(/clean --repo .* --key husky, or, when clean refuses the files the provision left, with the trash and prune commands its refusal prints, delete the branch with git -C .* branch -D aipg\/b1\/husky, then run prep again with a provision that leaves core\.hooksPath alone/.test(r.stderr), '...and the way to a new prep');
  ok(!/re-run init/.test(r.stderr), '...and not a rerun of init, which refuses a relative value');
  eq(stashes(), '', '...with no stash entry left');
  eq(git(under(repo, 'aipg-husky'), ['status', '--porcelain']).stdout, ' M a.txt\n?? new.txt\n', '...and both provisioned files in place');
  eq(putBack().code, 0, 'the old value is restored');

  const red = prep('red', script('red', `${HUSKY} process.exit(3);`));
  eq(red.code, 40, 'a red provision that changed core.hooksPath first exits 40');
  ok(/--provision exited 3 .*Then this failed too: hook self-test FAILED.*the provision changed core\.hooksPath/.test(red.stderr), `...naming both: ${firstLine(red.stderr)}`);
  eq(putBack().code, 0, 'the old value is restored');

  const unread = prep('ita', script('ita', `put('n.txt', 'n\\n'); git('add', '-N', 'n.txt'); ${HUSKY}`));
  eq(unread.code, 40, 'a provision whose index makes the stash fail before the hook runs exits 40, since that failure proves nothing');
  ok(/self-test could not run .*never exercised/.test(unread.stderr), `...saying the hook was never exercised: ${firstLine(unread.stderr)}`);
  ok(/before starting any agent\. Also, the provision changed core\.hooksPath from .* to "\.husky\/_", so git now looks for the hook in another folder, in this worktree and in every other one that reads the new value\. Restore it with git -C /.test(unread.stderr), '...and that the provision changed core.hooksPath, with the restore');
  eq(putBack().code, 0, 'the old value is restored');

  const left = prep('left', script('left', "put('left.txt', 'left\\n'); process.exit(3);"));
  eq(left.code, 40, 'a red provision that leaves a file exits 40');
  const refused = wt(['clean', '--repo', repo, '--key', 'left']);
  eq(refused.code, 40, '...and so does the clean that its message names first');
  const [, trashIt = '', pruneIt = ''] = /by hand with (node .+) and then run (git .+ prune)\./.exec(refused.stderr) ?? [];
  ok(trashIt !== '' && pruneIt !== '', `...printing the trash and prune commands that message names next: ${firstLine(refused.stderr)}`);
  for (const command of [trashIt, pruneIt, `git -C "${repo}" branch -D aipg/b1/left`]) {
    eq(runCli(command, [], { shell: true, env: fixtureEnv() }).code, 0, `...${command} exits 0`);
  }
  const again = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'left']);
  eq(again.code, 0, `...and prep then exits 0 (${firstLine(again.stderr)})`);

  const removed = prep('gone', script('gone', `require('fs').rmSync(${JSON.stringify(hookOf(under(repo, 'aipg-int-b1')))});`));
  eq(removed.code, 40, 'a provision that removes the hook file exits 40');
  ok(/self-test FAILED.*re-run init before starting any agent/.test(removed.stderr), `...naming the rerun of init: ${firstLine(removed.stderr)}`);
});

section("prep restores the repo's own core.hooksPath, and names the config file to restore when the provision changed another one");
await withFixture(({ root, repo }) => {
  const globalConfig = join(root, 'global.gitconfig');
  const configGlobal = (dir) => writeFileSync(globalConfig, `[core]\n\thooksPath = ${norm(join(root, dir))}\n`);
  const env = { ...fixtureEnv(), GIT_CONFIG_GLOBAL: globalConfig };
  const prep = (key, args) => wt(['prep', '--repo', repo, '--batch', 'b1', '--key', key, '--provision', `git config ${args}`], { env });
  // The fixture pins the developer's own hooks path in the repo's config, and this case needs none there.
  git(repo, ['config', '--unset', 'core.hooksPath']);
  configGlobal('user-hooks');
  const initR = wt(['init', '--repo', repo, '--batch', 'b1'], { env });
  eq(initR.code, 0, `init under a global core.hooksPath exits 0 (${firstLine(initR.stderr)})`);

  const local = prep('local', 'core.hooksPath .husky/_');
  eq(local.code, 40, 'a provision that sets a local core.hooksPath over the global one exits 40');
  ok(/changed core\.hooksPath from ".*user-hooks" to "\.husky\/_"/.test(local.stderr), `...naming both values: ${firstLine(local.stderr)}`);
  ok(/Restore it with git -C .* config --unset core\.hooksPath, remove this worktree/.test(local.stderr), '...and the unset that lets the global value through again');
  eq(git(repo, ['config', '--unset', 'core.hooksPath']).code, 0, 'the restore works');

  const other = prep('global', `--global core.hooksPath ${norm(join(root, 'other-hooks'))}`);
  eq(other.code, 40, 'a provision that changes the global core.hooksPath exits 40');
  ok(/The repo's own config did not change, so undo the change in the config file the provision wrote/.test(other.stderr), `...naming no change to the repo's own config: ${firstLine(other.stderr)}`);
  ok(!/--unset/.test(other.stderr), '...and no unset of a value it does not hold');
  configGlobal('user-hooks');

  eq(git(repo, ['config', 'extensions.worktreeConfig', 'true']).code, 0, 'the repo turns on a config per worktree');
  const scoped = prep('scoped', '--worktree core.hooksPath .husky/_');
  eq(scoped.code, 40, 'a provision that sets core.hooksPath for its own worktree alone exits 40');
  ok(/to "\.husky\/_", so git now looks for the hook in another folder, in this worktree and in every other one that reads the new value\. The repo's own config did not change/.test(scoped.stderr), `...claiming the change only for the worktrees that read it: ${firstLine(scoped.stderr)}`);
});

section('init exits 40 when git cannot read core.hooksPath');
await withFixture(({ repo }) => {
  eq(git(repo, ['config', 'core.hooksPath', '~aipg-no-such-user/hooks']).code, 0, 'core.hooksPath names the home folder of an unknown user');
  const r = wt(['init', '--repo', repo, '--batch', 'b1']);
  eq(r.code, 40, 'init exits 40');
  ok(/reading core\.hooksPath in .* failed: /.test(r.stderr), `...saying what it could not read: ${firstLine(r.stderr)}`);
  ok(!existsSync(under(repo)), '...with no folder made');
});

section('prep records the branch of a chain, and one that cannot says so and leaves clean the folder name');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['beta']);
  eq(readOr(recordOf(chains.beta)), 'aipg/b1/beta\n', 'prep recorded the branch of beta');
  // A folder at the record's path makes the write fail, and git runs this hook before prep writes it.
  const hook = hookIn(repo, 'post-checkout', '#!/bin/sh\nmkdir -p "$(git rev-parse --git-dir)/aipg-cut"\n');
  const r = wt(['prep', '--repo', repo, '--batch', 'b1', '--key', 'alpha']);
  rmSync(hook);
  eq(r.code, 0, 'prep exits 0');
  ok(/recording aipg\/b1\/alpha as the branch of .*aipg-alpha failed \(.*\), so once that worktree is off its branch, clean finds it by its folder name alone/.test(r.stderr), `...naming the failed write: ${firstLine(r.stderr)}`);
  eq(git(under(repo, 'aipg-alpha'), ['checkout', '-q', '--detach']).code, 0, 'the worktree is taken off its branch');
  const off = wt(['clean', '--repo', repo, '--key', 'alpha']);
  eq(off.code, 40, 'clean then exits 40');
  ok(/the worktree of aipg\/b1\/alpha at .* has a detached HEAD checked out/.test(off.stderr), `...finding it by its folder name: ${firstLine(off.stderr)}`);
});

section('init re-uses the kept branch of an earlier batch and says so, and exits 40 when it lacks the --base commit');
await withFixture(({ repo }) => {
  const init = (extra = []) => wt(['init', '--repo', repo, '--batch', 'b1', ...extra]);
  const cleaned = () => eq(wt(['clean', '--repo', repo, '--batch', 'b1']).code, 0, 'clean --batch keeps the branch');
  const REUSED = /re-used the kept branch aipg\/int-b1 at [0-9a-f]{40,64}, so no new branch was cut/;
  const fresh = init(['--base', 'main']);
  eq(fresh.code, 0, `the first init exits 0 (${firstLine(fresh.stderr)})`);
  ok(!REUSED.test(fresh.stderr), '...and names no re-use');
  const again = init(['--base', 'main']);
  eq(again.code, 0, 'an init of a batch whose worktree is registered exits 0');
  ok(/--base main was not used, since aipg\/int-b1 already has its worktree/.test(again.stderr), '...saying that --base was not used');
  cleaned();

  const contained = init(['--base', 'main']);
  eq(contained.code, 0, 'an init whose --base the kept branch contains exits 0');
  ok(REUSED.test(contained.stderr), '...saying that no new branch was cut');
  cleaned();

  const kept = sha(repo, 'refs/heads/aipg/int-b1');
  const newer = commitFile(repo, 'n.txt', 'newer\n');
  const refused = init(['--base', 'main']);
  eq(refused.code, 40, 'an init whose --base gained a commit exits 40');
  ok(refused.stderr.includes(newer) && refused.stderr.includes(kept), `...naming both commits: ${firstLine(refused.stderr)}`);
  ok(/delete it with git -C .* branch -D aipg\/int-b1, then run init again.*run init without --base/.test(refused.stderr), '...and both ways on');
  ok(!existsSync(under(repo)), '...with no folder made');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), kept, '...and the kept branch where it was');

  const plain = init();
  eq(plain.code, 0, 'an init with no --base continues the batch');
  ok(REUSED.test(plain.stderr), '...saying that no new branch was cut');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), kept, '...from the kept commit');
});

}
