// tools/wt.mjs land: merging, conflicts, unaccepted work, the gate and --scope-file.
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { section, ok, eq } from './harness.mjs';
import { runCli, wtStubbed, wtDuring, stageRecordedResolutions, GIT_OVERFLOW_STUB, at, git, norm, firstLine, readOr, sha, gitDirOf, recordOf, withFixture, land, batchOf, stage, commitFile, gateCmd, GATE_GREEN, GATE_ONE_OWNER, lockOf, hookIn, hasGit } from './wt-helpers.mjs';

if (!hasGit) {
  console.log('  ! SKIPPED — git is not on PATH, and every check in this file drives a real repo');
} else {

/** `land` while git cannot list the paths its sync merge writes: the ref merge-tree reads is gone while it runs. */
function landUnlisted(repo, key, gate) {
  const ref = 'refs/heads/aipg/int-b1';
  return wtDuring({ call: 'merge-tree', before: ['-C', repo, 'update-ref', '-d', ref], after: ['-C', repo, 'update-ref', ref, sha(repo, ref)] },
    ['land', '--repo', repo, '--batch', 'b1', '--key', key, '--gate', gate]);
}

section('land: two chains with disjoint edits, in order — the first skips the sync, the second merges it');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  // Counts its own runs, so "the gate was skipped" is an assertion rather than an absence of complaint.
  const ledger = join(root, 'gate-runs.txt');
  const gate = gateCmd(root, 'count', `require('fs').appendFileSync(${JSON.stringify(ledger)}, process.cwd() + '\\n');\n`);
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  stage(chains.beta, 'beta.txt', 'beta\n');

  const a = land(repo, 'alpha', gate);
  eq(a.code, 0, `land alpha exits 0 (${firstLine(a.stderr)})`);
  ok(/sync skipped/.test(a.stderr), '...the FIRST lander finds integration already an ancestor and skips the sync (M28)');
  eq(readOr(ledger), '', '...and the gate too: it merged nothing, so there is no combined state its own run did not already gate');
  eq(norm(a.stdout.trim()), norm(intWt), '...and prints the integration worktree it landed into');

  const b = land(repo, 'beta', gate);
  eq(b.code, 0, `land beta exits 0 (${firstLine(b.stderr)})`);
  ok(/synced aipg\/int-b1/.test(b.stderr), '...the SECOND lander syncs integration in first');
  const gateRuns = readOr(ledger).split('\n').filter(Boolean);
  eq(gateRuns.length, 1, '...and gates exactly once, on the merge it just made');
  eq(norm(gateRuns[0]), norm(chains.beta), '...in the CHAIN worktree, on the merged state');

  const log = git(intWt, ['log', '--format=%s']).stdout;
  ok(/land alpha/.test(log), 'the integration log records landing alpha');
  ok(/land beta/.test(log), '...and landing beta');
  ok(existsSync(at(intWt, 'alpha.txt')) && existsSync(at(intWt, 'beta.txt')), "both chains' work is in the integration tree");
  eq(git(intWt, ['status', '--porcelain']).stdout.trim(), '', 'the integration worktree is clean throughout');
  ok(!existsSync(lockOf(repo)), 'and no land lock is left behind');
});

section('land: a textual conflict parks the branch and leaves integration untouched (exit 20)');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  stage(chains.alpha, 'a.txt', 'alpha edit\n');
  stage(chains.beta, 'a.txt', 'beta edit\n');

  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands first');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  const r = land(repo, 'beta', gate);
  eq(r.code, 20, 'the second land of the same line exits 20 conflict');
  ok(/CONFLICTED/.test(r.stderr), `...saying so and naming the file: ${firstLine(r.stderr)}`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...INTEGRATION IS UNTOUCHED (the invariant, asserted by SHA)');
  ok(git(chains.beta, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).code !== 0, '...MERGE_HEAD is gone — the merge was aborted');
  eq(git(chains.beta, ['status', '--porcelain']).stdout.trim(), '', '...the chain worktree is clean again');
  eq(git(repo, ['show', 'aipg/b1/beta:a.txt']).stdout, 'beta edit\n', "...and the branch still holds beta's accepted work");
  ok(!existsSync(lockOf(repo)), '...with no lock left behind');
  eq(git(intWt, ['status', '--porcelain']).stdout.trim(), '', '...and a clean integration worktree');
});

section('land: a conflict whose resolution git replays and stages by itself is still exit 20, naming the file');
await withFixture(({ root, repo }) => {
  stageRecordedResolutions(repo);
  const { chains } = batchOf(root, repo, ['alpha', 'beta', 'gamma']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  stage(chains.alpha, 'a.txt', 'alpha edit\n');
  stage(chains.beta, 'a.txt', 'same edit\n');
  stage(chains.gamma, 'a.txt', 'same edit\n');
  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands first');
  eq(land(repo, 'beta', gate).code, 20, 'beta conflicts on a.txt');
  ok(git(chains.beta, ['merge', 'aipg/int-b1']).code !== 0, 'the operator merges by hand, which stops on the conflict');
  writeFileSync(at(chains.beta, 'a.txt'), 'both edits\n');
  eq(git(chains.beta, ['commit', '-qam', 'resolved']).code, 0, '...and commits the resolution, which git records');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  const r = land(repo, 'gamma', gate);
  eq(r.code, 20, `gamma, which meets the same conflict, exits 20 (${firstLine(r.stderr)})`);
  ok(/sync of aipg\/int-b1 into "gamma" CONFLICTED \(a\.txt\)/.test(r.stderr), '...naming the file');
  ok(!/hook or commit signing/.test(r.stderr), '...and blaming no hook');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...with integration untouched');
  eq(git(chains.gamma, ['status', '--porcelain']).stdout.trim(), '', '...and a clean chain worktree');
});

section('land: a conflict RESOLVED BY HAND still lands — a clean tree is not an empty branch');
await withFixture(({ root, repo }) => {
  // The recovery this tool's own conflict message prescribes ("resolve it on <chain> and land again"),
  // completed the way git's own conflict output prescribes (fix it, add it, commit it). That leaves the
  // chain worktree CLEAN with an EMPTY index — byte for byte the shape of a chain that accepted nothing —
  // while its BRANCH carries a resolved merge integration has never seen. Read as nothing-to-land, the
  // orchestrator moves on (exit 10 is documented as "not an error") and that work never reaches
  // integration, with no error anywhere.
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  stage(chains.alpha, 'a.txt', 'alpha edit\n');
  stage(chains.beta, 'a.txt', 'beta edit\n');

  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands first');
  eq(land(repo, 'beta', gate).code, 20, 'beta conflicts, and its work is parked on its branch');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  ok(git(chains.beta, ['merge', 'aipg/int-b1']).code !== 0, 'the hand merge conflicts too, as the land did');
  writeFileSync(at(chains.beta, 'a.txt'), 'alpha edit\nbeta edit\n');
  eq(git(chains.beta, ['add', '--', 'a.txt']).code, 0, '...the operator resolves it');
  eq(git(chains.beta, ['commit', '-qm', 'resolve sync']).code, 0, '...and COMMITS the resolution');
  eq(git(chains.beta, ['status', '--porcelain']).stdout.trim(), '', '...leaving a clean tree and an empty index');

  const r = land(repo, 'beta', gate);
  eq(r.code, 0, `the resolved chain LANDS (${firstLine(r.stderr)})`);
  ok(!/nothing to land/.test(r.stderr), '...it is never reported as nothing-to-land');
  ok(sha(repo, 'refs/heads/aipg/int-b1') !== before, '...integration really moved (SHA)');
  eq(readOr(at(intWt, 'a.txt')), 'alpha edit\nbeta edit\n', '...carrying the hand-resolved content into the integration tree');
  ok(/land beta/.test(git(intWt, ['log', '--format=%s']).stdout), '...recorded in the integration log');
  ok(!existsSync(lockOf(repo)), '...with no lock left behind');
});

section('land: unaccepted work that a sync would touch is exit 40, not a conflict — and nothing is aborted');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha', 'beta']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  stage(chains.alpha, 'a.txt', 'alpha edit\n');
  stage(chains.beta, 'beta.txt', 'beta\n');
  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands, so the sync into beta now touches a.txt');

  // UNSTAGED — so it survives the index-only accept commit, and the land refuses before any sync.
  writeFileSync(at(chains.beta, 'a.txt'), 'unaccepted local edit\n');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  const r = land(repo, 'beta', gate);
  eq(r.code, 40, 'unaccepted work over an overlapping sync exits 40, NOT 20');
  ok(/NOT accepted/.test(r.stderr), `...naming the refusal: ${firstLine(r.stderr)}`);
  ok(/a\.txt/.test(r.stderr), '...and the file that holds the unaccepted work');
  ok(!/no merge to abort/.test(r.stderr), '...with no "there is no merge to abort" fatal');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...integration is untouched (SHA)');
  eq(readOr(at(chains.beta, 'a.txt')), 'unaccepted local edit\n', '...and the unaccepted edit is still there, untouched');
  ok(!existsSync(lockOf(repo)), '...with no lock left behind');
});

section('land: unaccepted work the sync never touches is still exit 40 — the gate would judge what does not land');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const gate = gateCmd(root, 'needs-fixed', "if (!require('fs').readFileSync('a.txt', 'utf8').includes('fixed')) process.exit(1);\n");
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands first (ancestor skip), so beta must sync and gate');

  // The gate passes only because of the UNSTAGED edit, which the land would never carry into integration.
  stage(chains.beta, 'b.txt', 'accepted\n');
  writeFileSync(at(chains.beta, 'a.txt'), 'fixed, but never accepted\n');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  const r = land(repo, 'beta', gate);
  eq(r.code, 40, 'a staged b.txt beside an unstaged a.txt edit exits 40, never 0');
  ok(/NOT accepted/.test(r.stderr) && /a\.txt/.test(r.stderr), `...naming the unaccepted file: ${firstLine(r.stderr)}`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...integration is untouched (SHA)');
  eq(readOr(at(intWt, 'a.txt')), 'one\n', "...and integration's a.txt never read as fixed");
  ok(!existsSync(lockOf(repo)), '...with no lock left behind');

  eq(git(chains.beta, ['checkout', '--', 'a.txt']).code, 0, 'the operator discards the unaccepted edit');
  const again = land(repo, 'beta', gate);
  eq(again.code, 30, `land again judges only the accepted work, and the gate is red on it (${firstLine(again.stderr)})`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...so integration is still untouched');
});

section('land: an UNTRACKED unaccepted file is exit 40 even when status.showUntrackedFiles is no');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const gate = gateCmd(root, 'needs-c', "if (!require('fs').existsSync('c.txt')) process.exit(1);\n");
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  eq(land(repo, 'alpha', gateCmd(root, 'green', GATE_GREEN)).code, 0, 'alpha lands first, so beta must sync and gate');

  // The repo config reaches every worktree, and it hides untracked files from a plain `git status`.
  eq(git(repo, ['config', 'status.showUntrackedFiles', 'no']).code, 0, 'the operator hides untracked files');
  stage(chains.beta, 'b.txt', 'accepted\n');
  writeFileSync(at(chains.beta, 'c.txt'), 'never accepted\n');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  const r = land(repo, 'beta', gate);
  eq(r.code, 40, 'a staged b.txt beside an untracked c.txt exits 40, never 0');
  ok(/NOT accepted/.test(r.stderr) && /c\.txt/.test(r.stderr), `...naming the untracked file: ${firstLine(r.stderr)}`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...integration is untouched (SHA)');
  ok(!existsSync(at(intWt, 'c.txt')), '...and integration never received c.txt');
  eq(readOr(at(chains.beta, 'c.txt')), 'never accepted\n', '...while the untracked file stays in the chain');
  ok(!existsSync(lockOf(repo)), '...with no lock left behind');
});

section('land: disjoint FILES can still break the build — a red gate on the merged state is exit 30');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const gate = gateCmd(root, 'one-owner', GATE_ONE_OWNER);
  stage(chains.alpha, 'a.txt', 'OWNER\n');
  stage(chains.beta, 'b.txt', 'OWNER\n');

  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands first (ancestor skip — its own run already gated that state)');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  const r = land(repo, 'beta', gate);
  eq(r.code, 30, 'beta touches no file of alpha\'s and still exits 30 on the SYNCED state');
  ok(/two files claim OWNER/.test(r.stderr), "...surfacing the gate's own output");
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...integration is untouched (SHA)');
  ok(/sync aipg\/int-b1/.test(git(repo, ['log', '--format=%s', 'aipg/b1/beta']).stdout),
    '...the sync merge is KEPT on the branch, recording the combined state a fix run must address');
  eq(runCli(process.execPath, [join(root, 'gate-one-owner.cjs')], { cwd: intWt }).code, 0, "...and integration's own gate is still green");
  ok(!existsSync(lockOf(repo)), '...with no lock left behind');
});

section('land: a RETRY after a red gate is GATED AGAIN — the kept sync merge is not a free pass');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const ledger = join(root, 'retry-gate-runs.txt');
  // Counts its runs AND enforces the cross-file invariant, so "was it gated at all" and "what did it
  // say" are both assertable against the same command.
  const gate = gateCmd(root, 'counted-owner', `const fs = require('fs');
fs.appendFileSync(${JSON.stringify(ledger)}, process.cwd() + '\\n');
const has = (f) => { try { return fs.readFileSync(f, 'utf8').includes('OWNER'); } catch { return false; } };
if (has('a.txt') && has('b.txt')) { console.error('two files claim OWNER'); process.exit(1); }
`);
  const gateRuns = () => readOr(ledger).split('\n').filter(Boolean).length;

  stage(chains.alpha, 'a.txt', 'OWNER\n');
  stage(chains.beta, 'b.txt', 'OWNER\n');
  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands first (ancestor skip, no sync merge on it yet)');
  eq(land(repo, 'beta', gate).code, 30, 'beta exits 30 on the merged state');
  eq(gateRuns(), 1, '...having gated exactly once');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  // Exit 30 deliberately KEEPS the sync merge on the branch, so from here on integration is an ancestor
  // of the chain forever. The documented recovery — fix it on the chain and land again — was therefore
  // the one path that read "int is an ancestor" as "already gated", skipped the gate entirely and merged
  // a RED combined state into integration at exit 0. A retry that fixes NOTHING must still be caught.
  stage(chains.beta, 'unrelated.txt', 'a change that fixes nothing\n');
  const retry = land(repo, 'beta', gate);
  eq(retry.code, 30, 'a retry that does NOT fix the breakage exits 30 again');
  ok(!/sync skipped/.test(retry.stderr), '...the kept sync merge is not mistaken for an already-gated state');
  eq(gateRuns(), 2, '...because the gate really ran a second time');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...and integration is still untouched (SHA)');

  stage(chains.beta, 'b.txt', 'no claim here\n');
  const fixed = land(repo, 'beta', gate);
  eq(fixed.code, 0, `a retry that DOES fix it lands (${firstLine(fixed.stderr)})`);
  eq(gateRuns(), 3, '...gated a third time, on the exact state it landed');
  ok(sha(repo, 'refs/heads/aipg/int-b1') !== before, '...and only now does integration move');
  eq(runCli(process.execPath, [join(root, 'gate-counted-owner.cjs')], { cwd: intWt }).code, 0,
    "...leaving integration's own gate green, which is the invariant the retry path had been breaking");
  ok(!existsSync(lockOf(repo)), 'and no lock survives any of it');
});

section('land: a gate that PASSES loudly lands — output past the 1 MiB default is not a red gate');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  // A gate is a build or a test suite by definition, so clearing Node's 1 MiB default child-output cap is
  // ordinary, not adversarial. Over it the child is KILLED with no exit status, and reading that as exit 1
  // reported a gate that had called process.exit(0) as integration-red (30): the chain's accepted work was
  // blocked and the operator was pointed at a failure that never happened.
  const gate = gateCmd(root, 'loud', "process.stdout.write('x'.repeat(2 * 1024 * 1024) + '\\n');\nprocess.exit(0);\n");
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  stage(chains.beta, 'beta.txt', 'beta\n');

  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands first (ancestor skip — its gate never runs)');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  // No firstLine() on this stderr: it carries the gate's 2 MiB of output, relayed verbatim.
  const r = land(repo, 'beta', gate);
  eq(r.code, 0, 'a gate that writes 2 MiB and exits 0 is GREEN, and beta lands');
  ok(sha(repo, 'refs/heads/aipg/int-b1') !== before, '...integration really moved (SHA)');
  ok(existsSync(at(intWt, 'beta.txt')), "...carrying beta's work into the integration tree");
  ok(!/exited 1/.test(r.stderr), '...with no fabricated exit code anywhere in the report');
  ok(!existsSync(lockOf(repo)), '...and no lock left behind');
});

section('land: an empty index is nothing-to-land (10) only when the tree is CLEAN — otherwise 40');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['c1', 'c2', 'c3']);
  const gate = gateCmd(root, 'green', GATE_GREEN);

  const nothing = land(repo, 'c1', gate);
  eq(nothing.code, 10, 'an untouched chain exits 10 nothing-to-land');
  ok(/nothing to land/.test(nothing.stderr), `...saying so: ${firstLine(nothing.stderr)}`);

  // develop-cycle's passed-but-unstaged halt: the work is GOOD and one `git add` fixes it. Reporting 10
  // here would let the orchestrator move on, and that work would never land.
  writeFileSync(at(chains.c2, 'a.txt'), 'accepted but never staged\n');
  const dirty = land(repo, 'c2', gate);
  eq(dirty.code, 40, 'an empty index over a DIRTY tree exits 40, never 10');
  ok(/a\.txt/.test(dirty.stderr), '...listing the files');
  ok(/passed-but-unstaged/.test(dirty.stderr), `...and naming the likely cause: ${firstLine(dirty.stderr)}`);

  writeFileSync(at(chains.c3, 'n.txt'), 'created, only intent-to-add\n');
  eq(git(chains.c3, ['add', '-N', '--', 'n.txt']).code, 0, 'a developer round leaves created files intent-to-add');
  const ita = land(repo, 'c3', gate);
  eq(ita.code, 40, 'a residual intent-to-add entry exits 40');
  ok(/intent-to-add/.test(ita.stderr), `...naming it: ${firstLine(ita.stderr)}`);
  ok(/n\.txt/.test(ita.stderr), '...and the file it would have committed EMPTY');
  ok(!existsSync(lockOf(repo)), 'no lock survives any of those exits');
});

section('land: --scope-file WARNS about files outside the declared scope and changes no exit code');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  const scope = join(root, 'scope-alpha.txt');
  writeFileSync(scope, 'src/a/**\nsrc\\c\\**\n');            // second line as a Windows operator would type it
  stage(chains.alpha, 'src/a/y.js', '// in scope\n');
  stage(chains.alpha, 'src/c/z.js', '// in scope, declared with backslashes\n');
  stage(chains.alpha, 'src/b/x.js', '// out of scope\n');

  const r = land(repo, 'alpha', gate, ['--scope-file', scope]);
  eq(r.code, 0, 'an out-of-scope file is a WARNING, never a failure — merge and gate stay the arbiters');
  eq((r.stderr.match(/AIPG scope:/g) ?? []).length, 1, '...exactly one warning line');
  ok(/AIPG scope: alpha touched src\/b\/x\.js outside its declared scope/.test(r.stderr), `...naming chain and file: ${firstLine(r.stderr)}`);
  ok(!/src\/a\/y\.js/.test(r.stderr), '...and saying nothing about the file that IS in scope');
  ok(!/src\/c\/z\.js/.test(r.stderr), '...including one declared with backslashes, since git names files with forward slashes');
});

/** Preloaded into wt: switches the worktree AIPG_SWITCH_DIR to the branch AIPG_SWITCH_TO right before wt opens the land lock. */
const SWITCH_AT_LOCK = `data:text/javascript,${encodeURIComponent(`import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const open = fs.openSync;
fs.openSync = (path, ...rest) => {
  if (String(path).endsWith('aipg-land.lock')) execFileSync('git', ['-C', process.env.AIPG_SWITCH_DIR, 'switch', '-q', process.env.AIPG_SWITCH_TO]);
  return open(path, ...rest);
};
syncBuiltinESMExports();`)}`;
/** A hook body that writes 2 MiB, past Node's 1 MiB default for a child's output. */
const LOUD_HOOK = "#!/bin/sh\nnode -e \"process.stdout.write('x'.repeat(2 * 1024 * 1024))\"\n";
const FAILING_HOOK = '#!/bin/sh\necho "lint: tool missing" >&2\nexit 1\n';
/** Lands alpha, which adds alpha.txt, so the next land must sync and gate. Returns the integration commit after it. */
function alphaLanded(repo, chains, gate) {
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands first');
  return sha(repo, 'refs/heads/aipg/int-b1');
}

section('land: a chain REBASED onto the moved integration branch is gated, though it holds no sync merge');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha', 'beta']);
  const green = gateCmd(root, 'green', GATE_GREEN);
  const owner = gateCmd(root, 'one-owner', GATE_ONE_OWNER);
  stage(chains.alpha, 'a.txt', 'OWNER alpha\n');
  stage(chains.beta, 'a.txt', 'beta edit\n');
  stage(chains.beta, 'b.txt', 'OWNER\n');
  eq(land(repo, 'alpha', green).code, 0, 'alpha lands first');
  eq(land(repo, 'beta', owner).code, 20, 'beta conflicts on a.txt');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  ok(git(chains.beta, ['rebase', 'aipg/int-b1']).code !== 0, 'the operator rebases beta, which stops on the conflict');
  writeFileSync(at(chains.beta, 'a.txt'), 'OWNER alpha\nbeta edit\n');
  eq(git(chains.beta, ['add', '--', 'a.txt']).code, 0, '...resolves it');
  eq(git(chains.beta, ['-c', 'core.editor=true', 'rebase', '--continue']).code, 0, '...and finishes the rebase');

  const r = land(repo, 'beta', owner);
  eq(r.code, 30, `the rebased chain is gated, and the gate is red on the combined state (${firstLine(r.stderr)})`);
  ok(/sync not needed: .*aipg\/int-b1 has moved since aipg\/b1\/beta was cut from it, so the gate runs/.test(r.stderr), `...saying why it is gated: ${firstLine(r.stderr)}`);
  ok(/aipg\/b1\/beta KEEPS that combined state/.test(r.stderr), '...and naming no sync merge, since there is none');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...integration is untouched (SHA)');
  eq(land(repo, 'beta', green).code, 0, 'the same chain lands once the gate is green');
});

section('land: a first lander whose cut commit is not recorded, or that holds a merge of another branch, is gated');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha', 'beta']);
  const red = gateCmd(root, 'red', 'process.exit(1);\n');
  const before = sha(repo, 'refs/heads/aipg/int-b1');
  const record = recordOf(chains.alpha);
  eq(readOr(record), `${before}\naipg/b1/alpha\n`, 'prep recorded the commit the chain was cut from and its branch');
  rmSync(record, { force: true });
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  const unrecorded = land(repo, 'alpha', red);
  eq(unrecorded.code, 30, 'a chain with no record is gated');
  ok(/no record holds the commit aipg\/b1\/alpha was cut from/.test(unrecorded.stderr), `...saying so: ${firstLine(unrecorded.stderr)}`);

  commitFile(repo, 'm.txt', 'main\n');
  eq(git(chains.beta, ['merge', '-q', '--no-ff', '-m', 'hand merge', 'main']).code, 0, 'the operator merges main into beta by hand');
  const merged = land(repo, 'beta', red);
  eq(merged.code, 30, 'a chain that holds a hand merge is gated while integration stayed put');
  ok(/aipg\/b1\/beta holds a merge commit/.test(merged.stderr), `...saying so: ${firstLine(merged.stderr)}`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...and integration never moved');
});

section('land: a first lander that holds commits made off its branch is gated, also once the branch or tag that held them is gone');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha', 'beta', 'gamma', 'delta']);
  const red = gateCmd(root, 'red', 'process.exit(1);\n');
  const before = sha(repo, 'refs/heads/aipg/int-b1');
  const gated = (key, what) => {
    const r = land(repo, key, red);
    // Defensive, so a skip that lands the chain fails its assertions and not every later case.
    if (r.code === 0) git(repo, ['update-ref', 'refs/heads/aipg/int-b1', before]);
    eq(r.code, 30, `${what} is gated while integration stayed put`);
    ok(r.stderr.includes(`aipg/b1/${key} holds a commit its reflog does not show as made there by git commit, so the gate runs`), `...saying so: ${firstLine(r.stderr)}`);
    eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...and integration never moved');
  };
  commitFile(chains.alpha, 'alpha.txt', 'alpha\n');
  eq(git(chains.beta, ['merge', '-q', '--ff-only', 'aipg/b1/alpha']).code, 0, 'the operator fast-forwards beta to a sibling that has not landed');
  gated('beta', 'a chain that took a sibling chain by fast-forward');

  commitFile(repo, 'm.txt', 'main\n');
  eq(git(chains.alpha, ['rebase', '-q', 'main']).code, 0, 'the operator rebases alpha onto main');
  gated('alpha', 'a chain rebased onto a moved main');

  commitFile(chains.gamma, 'gamma.txt', 'gamma\n');
  eq(git(repo, ['switch', '-q', '--detach', 'main~1']).code, 0, 'the main checkout is detached');
  const released = commitFile(repo, 'r.txt', 'release\n');
  eq(git(repo, ['tag', 'v1', released]).code, 0, 'a commit only a tag holds');
  eq(git(chains.gamma, ['rebase', '-q', 'v1']).code, 0, 'the operator rebases gamma onto the tag');
  gated('gamma', 'a chain rebased onto a tag');
  eq(git(repo, ['tag', '-d', 'v1']).code, 0, 'the tag is deleted after the red gate');
  gated('gamma', 'the same state, which no other ref holds now,');

  eq(git(chains.delta, ['reset', '-q', '--hard', released]).code, 0, 'the operator resets delta to that commit');
  eq(git(chains.delta, ['commit', '-q', '--amend', '-m', 'taken over']).code, 0, '...and amends it');
  gated('delta', 'a chain whose amended commit replaced one made elsewhere');
});

section("land: a chain checked out in another chain's worktree is gated, since the record there is not its own");
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha', 'beta']);
  const red = gateCmd(root, 'red', 'process.exit(1);\n');
  const before = sha(repo, 'refs/heads/aipg/int-b1');
  commitFile(chains.alpha, 'alpha.txt', 'alpha\n');
  eq(git(chains.alpha, ['checkout', '-q', '--detach']).code, 0, "alpha's worktree lets go of its branch");
  eq(git(chains.beta, ['switch', '-q', 'aipg/b1/alpha']).code, 0, "beta's worktree takes it");
  const r = land(repo, 'alpha', red);
  eq(r.code, 30, `alpha is gated (${firstLine(r.stderr)})`);
  ok(/no record holds the commit aipg\/b1\/alpha was cut from/.test(r.stderr), '...saying why');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...and integration never moved');
});

section('land: an edit that git status does not show is kept, and the refusal names its file');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta', 'gamma']);
  const green = gateCmd(root, 'green', GATE_GREEN);
  // git itself refuses the merge for a skip-worktree edit and keeps it. For an assume-unchanged one git replaces it.
  const marks = [
    ['skip-worktree', /^\s+a\.txt$/m, /git REFUSED .* before it started: .*git's output is above/],
    ['assume-unchanged', /would replace edits in .* that an assume-unchanged mark hides from git status \(a\.txt\), so that merge did not run/, /update-index --no-assume-unchanged <file>/],
  ];
  const refusedOver = (worktree, key, what) => {
    for (const [mark, names, why] of marks) {
      eq(git(worktree, ['update-index', `--${mark}`, 'a.txt']).code, 0, `a.txt is marked ${mark}`);
      writeFileSync(at(worktree, 'a.txt'), 'local edit\n');
      const r = land(repo, key, green);
      eq(r.code, 40, `${what} over a ${mark} edit exits 40 (${firstLine(r.stderr)})`);
      ok(names.test(r.stderr) && why.test(r.stderr), '...naming the file and the reason');
      eq(readOr(at(worktree, 'a.txt')), 'local edit\n', '...and the edit is kept');
      ok(/^[a-zS] a\.txt$/m.test(git(worktree, ['ls-files', '-v']).stdout), '...with its mark');
      git(worktree, ['update-index', `--no-${mark}`, 'a.txt']);
      git(worktree, ['checkout', '--', 'a.txt']);
    }
  };
  stage(chains.alpha, 'a.txt', 'alpha\n');
  refusedOver(intWt, 'alpha', 'a landing merge');
  eq(readdirSync(gitDirOf(intWt)).filter((name) => name.includes('.aipg-')).join(' '), '', 'no copy of the index is left behind');
  eq(land(repo, 'alpha', green).code, 0, 'alpha then lands');
  stage(chains.beta, 'beta.txt', 'beta\n');
  refusedOver(chains.beta, 'beta', 'a sync merge');

  // Marked files with no edit, or with an edit no merge writes, are not in the way.
  eq(git(chains.beta, ['update-index', '--assume-unchanged', 'a.txt', 'beta.txt']).code, 0, 'two files are marked');
  writeFileSync(at(chains.beta, 'beta.txt'), 'local edit\n');
  eq(land(repo, 'beta', green).code, 0, 'beta lands');
  eq(readOr(at(chains.beta, 'beta.txt')), 'local edit\n', '...and the hidden edit is kept');

  eq(git(intWt, ['rm', '-q', 'a.txt']).code, 0, 'a later commit of integration');
  eq(git(intWt, ['commit', '-qm', 'drop a.txt']).code, 0, '...deletes a.txt');
  stage(chains.gamma, 'gamma.txt', 'gamma\n');
  git(chains.gamma, ['update-index', '--assume-unchanged', 'a.txt']);
  writeFileSync(at(chains.gamma, 'a.txt'), 'local edit\n');
  const removed = land(repo, 'gamma', green);
  eq(removed.code, 40, 'a sync merge that deletes a file with a hidden edit exits 40');
  eq(readOr(at(chains.gamma, 'a.txt')), 'local edit\n', '...and the edit is kept');
});

section('land: a hidden edit of a file the chain renamed is kept, also when the sync merge would conflict on it');
await withFixture(({ root, repo }) => {
  const config = (first, last) => `${[first, 2, 3, 4, 5, 6, 7, 8, 9, last].join('\n')}\n`;
  commitFile(repo, 'config.txt', config(1, 10));
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const green = gateCmd(root, 'green', GATE_GREEN);
  const hidden = config('local edit', 10);
  const renamed = () => at(chains.beta, 'conf/config.txt');
  const refused = (r, what) => {
    eq(r.code, 40, `${what} exits 40 (${firstLine(r.stderr)})`);
    ok(/would replace edits in .* that an assume-unchanged mark hides from git status \(conf\/config\.txt\)/.test(r.stderr), '...naming the file by its new name');
    eq(readOr(renamed()), hidden, '...and the edit is kept');
    // Defensive, so a run that loses the edit fails its own assertions and not every later case.
    git(chains.beta, ['update-index', '--assume-unchanged', 'conf/config.txt']);
    writeFileSync(renamed(), hidden);
  };
  mkdirSync(at(chains.beta, 'conf'));
  eq(git(chains.beta, ['mv', 'config.txt', 'conf/config.txt']).code, 0, 'beta renames config.txt');
  eq(git(chains.beta, ['commit', '-qm', 'rename']).code, 0, '...and commits that');
  eq(git(chains.beta, ['update-index', '--assume-unchanged', 'conf/config.txt']).code, 0, 'the renamed file is marked');
  writeFileSync(renamed(), hidden);

  stage(chains.alpha, 'config.txt', config(1, 'alpha'));
  eq(land(repo, 'alpha', green).code, 0, 'alpha changes config.txt and lands');
  refused(land(repo, 'beta', green), 'a sync merge that carries the change to the new name');

  const unlisted = landUnlisted(repo, 'beta', green);
  eq(unlisted.code, 40, `a listing of the written paths that fails exits 40 (${firstLine(unlisted.stderr)})`);
  ok(/listing the paths that merging aipg\/int-b1 into aipg\/b1\/beta writes failed \(.*aipg\/int-b1.*\), so that merge did not run/.test(unlisted.stderr), "...with git's reason");
  eq(readOr(renamed()), hidden, '...and the edit is kept');

  eq(git(intWt, ['rm', '-q', 'config.txt']).code, 0, 'a later commit of integration');
  eq(git(intWt, ['commit', '-qm', 'drop config.txt']).code, 0, '...deletes config.txt');
  // The merge leaves the renamed file as it is, and the abort of its conflict would reset it.
  refused(land(repo, 'beta', green), 'a sync merge that conflicts on the renamed file');
});

section('land: a hidden edit at a path the sync merge cannot write needs no listing of the written paths, which an old git lacks');
await withFixture(({ root, repo }) => {
  commitFile(repo, 'local.cfg', 'shared\n');
  const { chains } = batchOf(root, repo, ['alpha', 'beta']);
  const green = gateCmd(root, 'green', GATE_GREEN);
  alphaLanded(repo, chains, green);
  stage(chains.beta, 'beta.txt', 'beta\n');
  eq(git(chains.beta, ['update-index', '--assume-unchanged', 'local.cfg']).code, 0, 'local.cfg is marked');
  writeFileSync(at(chains.beta, 'local.cfg'), 'local edit\n');
  const r = landUnlisted(repo, 'beta', green);
  eq(r.code, 0, `beta lands (${firstLine(r.stderr)})`);
  ok(!/listing the paths/.test(r.stderr), '...with no listing');
  eq(readOr(at(chains.beta, 'local.cfg')), 'local edit\n', '...and the hidden edit is kept');
});

section('land: a hidden edit is kept when the sync merge takes back a change that one of two merge bases holds');
await withFixture(({ root, repo }) => {
  commitFile(repo, 'x.txt', 'x\n');
  const before = readOr(at(repo, 'a.txt'));
  const { intWt, chains } = batchOf(root, repo, ['beta']);
  const green = gateCmd(root, 'green', GATE_GREEN);
  const does = (cwd, ...args) => eq(git(cwd, args).code, 0, `git ${args.join(' ')} exits 0`);
  does(repo, 'switch', '-q', '-c', 'side');
  commitFile(repo, 'a.txt', 'side\n');
  commitFile(intWt, 'x.txt', 'int\n');
  does(chains.beta, 'merge', '-q', '--no-ff', '-m', 'take int', 'aipg/int-b1');
  does(chains.beta, 'merge', '-q', '--no-ff', '-m', 'take side', 'side');
  does(intWt, 'merge', '-q', '--no-ff', '-m', 'take side', 'side');
  // Each file is back at the text one merge base holds, so the diff from that base alone does not show it.
  commitFile(intWt, 'x.txt', 'x\n');
  commitFile(intWt, 'a.txt', before);
  eq(git(repo, ['merge-base', '--all', 'aipg/b1/beta', 'aipg/int-b1']).stdout.trim().split('\n').length, 2, 'the two branches have two merge bases');

  for (const file of ['a.txt', 'x.txt']) {
    eq(git(chains.beta, ['update-index', '--assume-unchanged', file]).code, 0, `${file} is marked`);
    writeFileSync(at(chains.beta, file), 'local edit\n');
    const r = land(repo, 'beta', green);
    eq(r.code, 40, `a sync merge that takes back the change to ${file} exits 40 (${firstLine(r.stderr)})`);
    ok(new RegExp(`hides from git status \\(${file}\\), so that merge did not run`).test(r.stderr), '...naming the file');
    eq(readOr(at(chains.beta, file)), 'local edit\n', '...and the edit is kept');
    git(chains.beta, ['update-index', '--no-assume-unchanged', file]);
    git(chains.beta, ['checkout', '--', file]);
  }
});

section('land: a worktree switched off its branch while land waits or gates is exit 40, and no other branch takes the merge');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const green = gateCmd(root, 'green', GATE_GREEN);
  const inInt = (name, ...args) => gateCmd(root, name, `require('child_process').execFileSync('git', ${JSON.stringify(['-C', intWt, ...args])}, { stdio: 'ignore' });\n`);
  eq(git(repo, ['branch', 'userb']).code, 0, 'a branch of the user at an older commit');
  const userAt = sha(repo, 'refs/heads/userb');
  const before = alphaLanded(repo, chains, green);
  stage(chains.beta, 'beta.txt', 'beta\n');

  for (const [what, gate, held] of [
    ['switched to another branch', inInt('to-userb', 'switch', '-q', 'userb'), 'branch userb'],
    ['detached', inInt('to-detached', 'switch', '-q', '--detach', 'aipg/int-b1'), 'a detached HEAD'],
  ]) {
    // The combined state is gated on each run, since the sync merge stays in beta.
    const r = land(repo, 'beta', gate);
    eq(r.code, 40, `an integration worktree ${what} during the gate exits 40 (${firstLine(r.stderr)})`);
    ok(r.stderr.includes(`has ${held} checked out, so land leaves it in place`) && /switch aipg\/int-b1, then run land again/.test(r.stderr), '...naming what it has checked out and the switch back');
    eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...integration is untouched');
    eq(sha(repo, 'refs/heads/userb'), userAt, "...and so is the user's branch");
    ok(!existsSync(at(intWt, 'beta.txt')), '...with nothing merged in that worktree');
    eq(git(intWt, ['switch', '-q', 'aipg/int-b1']).code, 0, 'it is switched back');
  }

  // land has found both worktrees by the time it takes the lock, so a switch there acts out one during the wait for it.
  stage(chains.beta, 'late.txt', 'late\n');
  const late = wtStubbed(SWITCH_AT_LOCK, ['land', '--repo', repo, '--batch', 'b1', '--key', 'beta', '--gate', green], { AIPG_SWITCH_DIR: chains.beta, AIPG_SWITCH_TO: 'userb' });
  eq(late.code, 40, `a chain worktree switched during the wait for the lock exits 40 (${firstLine(late.stderr)})`);
  ok(/the worktree of aipg\/b1\/beta at .* has branch userb checked out, so land leaves it in place/.test(late.stderr), '...naming the worktree and the branch');
  eq(sha(repo, 'refs/heads/userb'), userAt, "...and the user's branch took no accept commit");
  eq(git(chains.beta, ['switch', '-q', 'aipg/b1/beta']).code, 0, 'it is switched back');
  eq(land(repo, 'beta', green).code, 0, 'once both are on their branches, beta lands');
  ok(existsSync(at(intWt, 'late.txt')), '...with all of its work in integration');

  rmSync(chains.alpha, { recursive: true, force: true });
  const gone = land(repo, 'alpha', green);
  eq(gone.code, 40, 'a chain whose worktree folder is gone exits 40');
  ok(/reading what .*aipg-alpha has checked out failed: fatal: /.test(gone.stderr), `...giving git's reason, never a detached HEAD: ${firstLine(gone.stderr)}`);
});

section('land: a landing merge that integration does not hold afterwards is exit 40, never a landing');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha']);
  const green = gateCmd(root, 'green', GATE_GREEN);
  const before = sha(repo, 'refs/heads/aipg/int-b1');
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  const hook = hookIn(repo, 'post-merge', '#!/bin/sh\ngit reset -q --hard HEAD~1\n');
  const r = land(repo, 'alpha', green);
  eq(r.code, 40, `land exits 40 (${firstLine(r.stderr)})`);
  ok(/landing "alpha" into aipg\/int-b1 ran in .*, but aipg\/int-b1 does not hold [0-9a-f]{40,64},/.test(r.stderr), '...saying what integration lacks');
  ok(!/^landed /m.test(r.stderr), '...and reports no landing');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...with integration where the hook put it');
  rmSync(hook);
  eq(land(repo, 'alpha', green).code, 0, 'without the hook, a second land lands it');
  ok(existsSync(at(intWt, 'alpha.txt')), '...with its work in integration');
});

section('land: a green gate that edits a tracked file, commits or switches the branch is exit 40, and integration is untouched');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const inGate = (name, commands) => gateCmd(root, name, `const git = (...args) => require('child_process').execFileSync('git', args, { stdio: 'ignore' });\n${commands}\n`);
  // A formatter: it rewrites the file it judges, so it passes on its own edit.
  const format = gateCmd(root, 'format', "require('fs').writeFileSync('beta.txt', 'formatted\\n');\n");
  const before = alphaLanded(repo, chains, format);
  stage(chains.beta, 'beta.txt', 'beta\n');

  const edited = land(repo, 'beta', format);
  eq(edited.code, 40, 'a gate that edits a tracked file exits 40');
  ok(/gate passed but left changes in .*\(beta\.txt\)/.test(edited.stderr), `...naming the file: ${firstLine(edited.stderr)}`);
  ok(/aipg\/int-b1 is untouched\. When the change belongs to the work, commit it on aipg\/b1\/beta\./.test(edited.stderr), '...and the way on');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...integration is untouched (SHA)');

  eq(git(chains.beta, ['checkout', '--', 'beta.txt']).code, 0, 'the edit is put back');
  const tip = sha(repo, 'refs/heads/aipg/b1/beta');
  const committed = land(repo, 'beta', inGate('commits', "git('commit', '--allow-empty', '-m', 'from the gate');"));
  eq(committed.code, 40, 'a gate that commits on the chain branch exits 40');
  ok(committed.stderr.includes(`gate passed but moved aipg/b1/beta from ${tip}`), `...naming the move: ${firstLine(committed.stderr)}`);
  const switched = land(repo, 'beta', inGate('switches', "git('checkout', '--detach');"));
  eq(switched.code, 40, 'a gate that switches off the chain branch exits 40');
  ok(/gate passed but switched .* off aipg\/b1\/beta/.test(switched.stderr), `...naming the switch: ${firstLine(switched.stderr)}`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...and integration is still untouched');

  eq(git(chains.beta, ['switch', '-q', 'aipg/b1/beta']).code, 0, 'the worktree is put back on its branch');
  commitFile(chains.beta, 'beta.txt', 'formatted\n');
  eq(land(repo, 'beta', format).code, 0, 'once the edit is committed, the same gate changes nothing and the chain lands');
  eq(readOr(at(intWt, 'beta.txt')), 'formatted\n', '...with the edit in integration');
});

section('land: an integration branch that moved during the gate is exit 20, and the state no gate judged does not land');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  alphaLanded(repo, chains, gateCmd(root, 'green', GATE_GREEN));
  stage(chains.beta, 'beta.txt', 'beta\n');
  const r = land(repo, 'beta', gateCmd(root, 'moves-int', `require('child_process').execFileSync('git', ['-C', ${JSON.stringify(intWt)}, 'commit', '--allow-empty', '-m', 'outside the lock'], { stdio: 'ignore' });\n`));
  eq(r.code, 20, `land exits 20 (${firstLine(r.stderr)})`);
  ok(/something moved aipg\/int-b1 while this land held the lock/.test(r.stderr), '...saying what moved');
  ok(!existsSync(at(intWt, 'beta.txt')), "...and beta's work is not in integration");
  eq(land(repo, 'beta', gateCmd(root, 'green', GATE_GREEN)).code, 0, 'a second land syncs, gates and lands');
});

section('land: a hook that writes 2 MiB stops neither the accept commit nor a merge');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta', 'gamma']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  const loudLand = (key, hook) => {
    const path = hookIn(repo, hook, LOUD_HOOK);
    stage(chains[key], `${key}.txt`, `${key}\n`);
    // No firstLine() on this stderr, which may carry the hook's 2 MiB.
    const r = land(repo, key, gate);
    rmSync(path, { force: true });
    return r.code;
  };
  eq(loudLand('alpha', 'pre-commit'), 0, 'a chain lands past a pre-commit hook that writes 2 MiB');
  eq(loudLand('beta', 'pre-merge-commit'), 0, '...past a pre-merge-commit hook of that size, in the sync merge and the landing merge');
  eq(loudLand('gamma', 'post-merge'), 0, '...and past a post-merge hook of that size');
  ok(['alpha', 'beta', 'gamma'].every((key) => existsSync(at(intWt, `${key}.txt`))), 'all three are in integration');
});
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha']);
  hookIn(repo, 'post-merge', LOUD_HOOK);
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  eq(land(repo, 'alpha', gateCmd(root, 'green', GATE_GREEN)).code, 0, 'a landing merge alone, with no sync before it, lands past that post-merge hook');
  ok(existsSync(at(intWt, 'alpha.txt')), '...with its work in integration');
});

section('land: a merge that would overwrite an ignored file is exit 40 with nothing merged, and the file keeps its text');
await withFixture(({ root, repo }) => {
  commitFile(repo, '.gitignore', '*.local\n');
  commitFile(repo, 'kept.txt', 'tracked at the base\n');
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta', 'gamma']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  const force = (worktree, file, text) => {
    writeFileSync(at(worktree, file), text);
    eq(git(worktree, ['add', '-f', '--', file]).code, 0, `force-add ${file}`);
  };
  force(chains.alpha, 'settings.local', 'from alpha\n');
  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands a force-added settings.local');
  const before = sha(repo, 'refs/heads/aipg/int-b1');

  writeFileSync(at(chains.beta, 'settings.local'), 'MY SECRET\n');
  stage(chains.beta, 'beta.txt', 'beta\n');
  const r = land(repo, 'beta', gate);
  eq(r.code, 40, 'a sync merge over an ignored file exits 40');
  ok(/merging aipg\/int-b1 into "beta" would overwrite ignored files in .*\(settings\.local\)/.test(r.stderr), `...naming it: ${firstLine(r.stderr)}`);
  eq(readOr(at(chains.beta, 'settings.local')), 'MY SECRET\n', '...the file keeps its text');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...and integration is untouched');
  rmSync(at(chains.beta, 'settings.local'));

  writeFileSync(at(intWt, 'beta.local'), 'INT SECRET\n');
  force(chains.beta, 'beta.local', 'from beta\n');
  const landing = land(repo, 'beta', gate);
  eq(landing.code, 40, 'a landing merge over an ignored file of the integration worktree exits 40');
  ok(/landing "beta" into aipg\/int-b1 would overwrite ignored files in .*\(beta\.local\)/.test(landing.stderr), `...naming it: ${firstLine(landing.stderr)}`);
  eq(readOr(at(intWt, 'beta.local')), 'INT SECRET\n', '...the file keeps its text');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...and integration is untouched');

  // gamma untracks and ignores a file that integration left alone, so no merge writes it.
  eq(git(chains.gamma, ['rm', '-q', '--cached', 'kept.txt']).code, 0, 'gamma untracks kept.txt');
  stage(chains.gamma, '.gitignore', '*.local\nkept.txt\n');
  const untracked = land(repo, 'gamma', gate);
  eq(untracked.code, 0, `a chain that untracked and ignored a file integration left alone lands (${firstLine(untracked.stderr)})`);
  eq(readOr(at(chains.gamma, 'kept.txt')), 'tracked at the base\n', '...with its own copy in place');
});
await withFixture(({ root, repo }) => {
  mkdirSync(at(repo, 'old'), { recursive: true });
  for (const name of ['a', 'b', 'c']) writeFileSync(at(repo, 'old', `${name}.txt`), `${name}\n`.repeat(20));
  commitFile(repo, 'old/d.txt', 'd\n'.repeat(20));
  eq(git(repo, ['add', '-A']).code, 0, 'stage the rest of old/');
  eq(git(repo, ['commit', '-qm', 'old']).code, 0, 'commit a folder old/');
  const { chains } = batchOf(root, repo, ['alpha', 'beta']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  stage(chains.alpha, 'old/x.txt', 'from alpha\n');
  eq(land(repo, 'alpha', gate).code, 0, 'alpha adds a file to old/');
  eq(git(chains.beta, ['mv', 'old', 'new']).code, 0, 'beta renames old/ to new/');
  stage(chains.beta, '.gitignore', 'new/x.txt\n');
  writeFileSync(at(chains.beta, 'new', 'x.txt'), 'MY SECRET\n');
  const r = land(repo, 'beta', gate);
  eq(r.code, 0, `a sync past a renamed folder lands (${firstLine(r.stderr)})`);
  eq(readOr(at(chains.beta, 'new', 'x.txt')), 'MY SECRET\n', "...and never moves alpha's file over an ignored file in the renamed folder");
  eq(readOr(at(chains.beta, 'old', 'x.txt')), 'from alpha\n', '...which stays at the path alpha gave it');
});

section('land: a sync merge is refused over an ignored file that git writes or its abort deletes, and not over one at the old path of a file the chain renamed');
await withFixture(({ root, repo }) => {
  const lines = (name) => `${name}\n`.repeat(20);
  commitFile(repo, 'config.txt', lines('config'));
  commitFile(repo, 'moved.txt', lines('moved'));
  const { chains } = batchOf(root, repo, ['alpha', 'beta', 'gamma', 'delta', 'epsilon']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  stage(chains.alpha, 'config.txt', `${lines('config')}from alpha\n`);
  eq(git(chains.alpha, ['mv', 'moved.txt', 'alpha.txt']).code, 0, 'alpha renames moved.txt');
  stage(chains.alpha, 'place/x.txt', 'x\n');
  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands a change of config.txt, a rename and a folder place/');
  const before = sha(repo, 'refs/heads/aipg/int-b1');
  const ignoring = (key, pattern, file) => {
    stage(chains[key], '.gitignore', `${pattern}\n`);
    writeFileSync(at(chains[key], file), 'MY SECRET\n');
  };
  const refused = (key, file, what) => {
    const r = land(repo, key, gate);
    eq(r.code, 40, `${what} exits 40 (${firstLine(r.stderr)})`);
    ok(r.stderr.includes('would overwrite ignored files in') && r.stderr.includes(`(${file})`), `...naming ${file}`);
    eq(readOr(at(chains[key], file)), 'MY SECRET\n', '...the file keeps its text');
    eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...and integration is untouched');
  };

  eq(git(chains.gamma, ['rm', '-q', '--cached', 'config.txt']).code, 0, 'gamma untracks config.txt');
  ignoring('gamma', '/config.txt', 'config.txt');
  refused('gamma', 'config.txt', 'a conflict over a file the chain untracked and integration changed');

  eq(git(chains.delta, ['mv', 'moved.txt', 'delta.txt']).code, 0, 'delta renames moved.txt to another name');
  ignoring('delta', '/moved.txt', 'moved.txt');
  refused('delta', 'moved.txt', 'a conflict whose abort deletes the file at the old path of both renames');

  stage(chains.epsilon, 'place', 'a file\n');
  ignoring('epsilon', '*~HEAD', 'place~HEAD');
  refused('epsilon', 'place~HEAD', 'a conflict that writes the displaced file of the chain beside the folder place/');

  mkdirSync(at(chains.beta, 'conf'));
  eq(git(chains.beta, ['mv', 'config.txt', 'conf/config.txt']).code, 0, 'beta renames config.txt');
  ignoring('beta', '/config.txt', 'config.txt');
  const unlisted = landUnlisted(repo, 'beta', gate);
  eq(unlisted.code, 40, 'a listing of the written paths that fails exits 40');
  ok(/so that merge did not run\. In .* it may overwrite ignored files \(config\.txt\)\. .*needs git 2\.38 or later\. Clear that cause, or move those files out of the worktree, then land again\./.test(unlisted.stderr), `...naming the file and the way on: ${firstLine(unlisted.stderr)}`);
  const r = land(repo, 'beta', gate);
  eq(r.code, 0, `a chain that renamed config.txt and keeps an ignored one at the old path lands (${firstLine(r.stderr)})`);
  eq(readOr(at(chains.beta, 'config.txt')), 'MY SECRET\n', '...with the ignored file as it was');
  ok(readOr(at(chains.beta, 'conf/config.txt')).endsWith('from alpha\n'), "...and alpha's change at the new path");
});

section('land: a git that cannot list the paths a sync merge writes stops the land only over a file that merge plainly writes');
await withFixture(({ root, repo }) => {
  const config = (first, last) => `${[first, 2, 3, 4, 5, 6, 7, 8, 9, last].join('\n')}\n`;
  const untracks = (worktree) => {
    eq(git(worktree, ['rm', '-q', '--cached', 'local.cfg']).code, 0, 'the chain untracks local.cfg');
    stage(worktree, '.gitignore', '*~\nlocal.cfg\n');
  };
  const hides = (worktree, file) => {
    eq(git(worktree, ['update-index', '--assume-unchanged', file]).code, 0, `${file} is marked`);
    writeFileSync(at(worktree, file), 'mine\n');
  };
  commitFile(repo, '.gitignore', '*~\n');
  commitFile(repo, 'local.cfg', 'shared\n');
  commitFile(repo, 'other.txt', 'other\n'.repeat(20));
  commitFile(repo, 'config.txt', config(1, 10));
  const { chains } = batchOf(root, repo, ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  untracks(chains.alpha);
  stage(chains.alpha, 'config.txt', config('alpha', 10));
  eq(land(repo, 'alpha', gate).code, 0, 'alpha changes config.txt, untracks local.cfg and lands');

  writeFileSync(at(chains.beta, 'config.txt~'), 'mine\n');
  untracks(chains.gamma);
  writeFileSync(at(chains.gamma, 'local.cfg'), 'mine\n');
  eq(git(chains.delta, ['mv', 'other.txt', 'delta.txt']).code, 0, 'delta renames a file that alpha left alone');
  eq(git(chains.delta, ['commit', '-qm', 'rename']).code, 0, '...and commits that');
  hides(chains.delta, 'delta.txt');
  commitFile(chains.epsilon, 'config.txt', config('alpha', 10));
  hides(chains.epsilon, 'config.txt');
  commitFile(chains.zeta, 'config.txt', config(1, 'zeta'));
  hides(chains.zeta, 'config.txt');

  for (const [key, file, what] of [
    ['beta', 'config.txt~', 'an ignored backup of a file integration changed'],
    ['gamma', 'local.cfg', 'an ignored file that both branches untracked'],
    ['delta', 'delta.txt', 'a hidden edit of a file the chain added'],
    ['epsilon', 'config.txt', 'a hidden edit of a file that both branches changed to one text'],
  ]) {
    stage(chains[key], `${key}-work.txt`, `${key}\n`);
    const r = landUnlisted(repo, key, gate);
    eq(r.code, 0, `${what} lands (${firstLine(r.stderr)})`);
    ok(r.stderr.includes('writes failed (') && r.stderr.includes('so that merge runs unchecked. In ') && r.stderr.includes(`(${file}). `), '...naming the file and the missing check on stderr');
    eq(readOr(at(chains[key], file)), 'mine\n', '...and the file is kept');
  }

  const both = landUnlisted(repo, 'zeta', gate);
  eq(both.code, 40, `a hidden edit of a file both branches changed to other texts exits 40 (${firstLine(both.stderr)})`);
  ok(/so that merge did not run\. In .* hides from git status \(config\.txt\)\. /.test(both.stderr), '...naming the file');
  eq(readOr(at(chains.zeta, 'config.txt')), 'mine\n', '...and the edit is kept');
});

section('land: a merge that a hook stopped is exit 40 with the hook\'s text, never a conflict');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  const hook = hookIn(repo, 'pre-merge-commit', FAILING_HOOK);
  const idle = (worktree) => git(worktree, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).code !== 0;
  const start = sha(repo, 'refs/heads/aipg/int-b1');
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  const landing = land(repo, 'alpha', gate);
  eq(landing.code, 40, 'a hook that stops the landing merge exits 40');
  ok(/landing "alpha" into aipg\/int-b1 stopped with no conflicted file \(lint: tool missing\).*The merge was aborted/.test(landing.stderr), `...naming the reason: ${firstLine(landing.stderr)}`);
  ok(/^lint: tool missing$/m.test(landing.stderr), "...relaying the hook's text");
  eq(sha(repo, 'refs/heads/aipg/int-b1'), start, '...integration is untouched');
  ok(idle(intWt), '...and its worktree is not mid-merge');

  rmSync(hook, { force: true });
  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands once the hook is fixed');
  hookIn(repo, 'pre-merge-commit', FAILING_HOOK);
  stage(chains.beta, 'beta.txt', 'beta\n');
  const sync = land(repo, 'beta', gate);
  eq(sync.code, 40, 'a hook that stops the sync merge exits 40, never 20');
  ok(/merging aipg\/int-b1 into "beta" stopped with no conflicted file \(lint: tool missing\)/.test(sync.stderr), `...naming the reason: ${firstLine(sync.stderr)}`);
  ok(/^lint: tool missing$/m.test(sync.stderr), "...relaying the hook's text");
  ok(!/CONFLICTED/.test(sync.stderr), '...and reporting no conflict');
  ok(idle(chains.beta), '...and the chain worktree is not mid-merge');

  const unlisted = wtStubbed(GIT_OVERFLOW_STUB, ['land', '--repo', repo, '--batch', 'b1', '--key', 'beta', '--gate', gate], { AIPG_GIT_OVERFLOW: 'diff', AIPG_GIT_OVERFLOW_ARG: '--diff-filter=U' });
  eq(unlisted.code, 40, 'a stopped merge whose unmerged files cannot be listed exits 40');
  ok(/listing its unmerged files failed/.test(unlisted.stderr) && idle(chains.beta), '...saying so, with the merge aborted');

  hookIn(repo, 'pre-merge-commit', '#!/bin/sh\n: > "$(git rev-parse --git-dir)/index.lock"\nexit 1\n');
  const wedged = land(repo, 'beta', gate);
  eq(wedged.code, 40, 'a stopped merge whose abort fails exits 40');
  ok(/"git merge --abort" FAILED \(.*index\.lock.*\), so .* is mid-merge/.test(wedged.stderr), '...saying that the worktree is mid-merge');
  ok(!/The merge was aborted/.test(wedged.stderr), '...and never that the merge was aborted');
});

section('land: unmerged files left by a stopped landing merge are exit 20, naming them');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha']);
  // The landing merge cannot conflict by itself, since the chain contains integration, so the hook writes the entries.
  hookIn(repo, 'pre-merge-commit', `#!/bin/sh
oid=$(git rev-parse HEAD:a.txt)
printf '0 0000000000000000000000000000000000000000\\ta.txt\\n100644 %s 1\\ta.txt\\n100644 %s 2\\ta.txt\\n' "$oid" "$oid" | git update-index --index-info
exit 1
`);
  const start = sha(repo, 'refs/heads/aipg/int-b1');
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  const r = land(repo, 'alpha', gateCmd(root, 'green', GATE_GREEN));
  eq(r.code, 20, `a landing merge with unmerged files exits 20 (${firstLine(r.stderr)})`);
  ok(/CONFLICTED \(a\.txt\).*something moved aipg\/int-b1/.test(r.stderr), '...naming the file and the cause');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), start, '...and integration is untouched');
});

section('land: a landing merge that conflicts, since the integration branch moved right before it, is exit 20 also when git stages a recorded resolution');
await withFixture(({ root, repo }) => {
  stageRecordedResolutions(repo);
  const { intWt, chains } = batchOf(root, repo, ['alpha']);
  eq(git(repo, ['switch', '-q', '-c', 'mover']).code, 0, 'a branch that will move integration');
  const moved = commitFile(repo, 'a.txt', 'moved edit\n');
  eq(git(repo, ['switch', '-q', '-c', 'recorder', 'main']).code, 0, 'a branch that meets the same conflict first');
  commitFile(repo, 'a.txt', 'alpha edit\n');
  ok(git(repo, ['merge', 'mover']).code !== 0, 'its merge stops on the conflict');
  writeFileSync(at(repo, 'a.txt'), 'both edits\n');
  eq(git(repo, ['commit', '-qam', 'resolved']).code, 0, '...and git records the resolution');

  stage(chains.alpha, 'a.txt', 'alpha edit\n');
  const r = wtDuring({ call: '-m land alpha', before: ['-C', intWt, 'merge', '-q', '--ff-only', 'mover'] },
    ['land', '--repo', repo, '--batch', 'b1', '--key', 'alpha', '--gate', gateCmd(root, 'green', GATE_GREEN)]);
  eq(r.code, 20, `the land exits 20 (${firstLine(r.stderr)})`);
  ok(/landing "alpha" into aipg\/int-b1 CONFLICTED \(a\.txt\)/.test(r.stderr), '...naming the file');
  eq(sha(repo, 'refs/heads/aipg/int-b1'), moved, '...with nothing merged');
});

section('land: an integration branch that moved right before the landing merge, with no conflict, is exit 40 and never a landing');
for (const [when, call] of [['right before the merge', '-m land alpha'], ['between the check and the merge', 'ls-files -v']]) {
  await withFixture(({ root, repo }) => {
    const { intWt, chains } = batchOf(root, repo, ['alpha']);
    const green = gateCmd(root, 'green', GATE_GREEN);
    const start = sha(repo, 'refs/heads/aipg/int-b1');
    eq(git(repo, ['switch', '-q', '-c', 'mover']).code, 0, 'a branch that will move integration');
    const moved = commitFile(repo, 'm.txt', 'm\n');
    stage(chains.alpha, 'alpha.txt', 'alpha\n');
    const r = wtDuring({ call, before: ['-C', intWt, 'merge', '-q', '--ff-only', 'mover'] },
      ['land', '--repo', repo, '--batch', 'b1', '--key', 'alpha', '--gate', green]);
    eq(r.code, 40, `a move ${when} exits 40 (${firstLine(r.stderr)})`);
    ok(r.stderr.includes(`something moved aipg/int-b1 off ${start} right before landing "alpha"`) && /Run the gate in the integration worktree .*aipg-int-b1/.test(r.stderr), '...naming the commit it left and the gate to run');
    ok(!/^landed /m.test(r.stderr), '...and reports no landing');
    eq(sha(repo, 'refs/heads/aipg/int-b1^1'), moved, '...while the merge stands on the moved commit');
    eq(land(repo, 'alpha', green).code, 10, '...so a second land has nothing to land');
  });
}
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha']);
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  const r = wtDuring({ call: '-m land alpha', before: ['-C', intWt, 'merge', '-q', '--ff-only', 'aipg/b1/alpha'] },
    ['land', '--repo', repo, '--batch', 'b1', '--key', 'alpha', '--gate', gateCmd(root, 'green', GATE_GREEN)]);
  eq(r.code, 0, `a move to the commit the land merges leaves the judged state and lands (${firstLine(r.stderr)})`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), sha(repo, 'refs/heads/aipg/b1/alpha'), '...with integration at that commit');
});

section('land: a post-merge hook that commits on top of the landing merge stops no landing');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha']);
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  hookIn(repo, 'post-merge', '#!/bin/sh\ngit commit -q --allow-empty -m "from the hook"\n');
  const r = land(repo, 'alpha', gateCmd(root, 'green', GATE_GREEN));
  eq(r.code, 0, `land exits 0 (${firstLine(r.stderr)})`);
  eq(git(repo, ['log', '--first-parent', '--format=%s', '-2', 'aipg/int-b1']).stdout, 'from the hook\nland alpha\n', "...with the hook's commit on the landing merge");
});

section('land: a failed git status is exit 40 with the reason of git, and never reads as nothing to land');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha']);
  writeFileSync(at(chains.alpha, 'alpha.txt'), 'work no acceptance staged\n');
  eq(git(repo, ['config', 'status.showUntrackedFiles', 'bogus']).code, 0, 'a config value that stops git status and git commit');
  const r = land(repo, 'alpha', gateCmd(root, 'green', GATE_GREEN));
  eq(r.code, 40, `the land exits 40 (${firstLine(r.stderr)})`);
  ok(/reading the status of .*aipg-alpha failed: error: Invalid untracked files mode 'bogus'/.test(r.stderr), '...naming the worktree and the reason');
});

section('land: a merge git refuses before it starts, and a sync whose hook leaves a file, are exit 40 naming the reason');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const gate = gateCmd(root, 'green', GATE_GREEN);
  stage(chains.alpha, 'alpha.txt', 'alpha\n');
  const intLock = join(gitDirOf(intWt), 'index.lock');
  writeFileSync(intLock, '');
  const landing = land(repo, 'alpha', gate);
  eq(landing.code, 40, 'a landing merge git refuses exits 40');
  ok(/git REFUSED landing "alpha" into aipg\/int-b1 .*index\.lock/.test(landing.stderr), `...with git's reason: ${firstLine(landing.stderr)}`);
  rmSync(intLock);
  eq(land(repo, 'alpha', gate).code, 0, 'alpha lands once the lock is gone');

  commitFile(chains.beta, 'beta.txt', 'beta\n');
  const chainLock = join(gitDirOf(chains.beta), 'index.lock');
  writeFileSync(chainLock, '');
  const sync = land(repo, 'beta', gate);
  eq(sync.code, 40, 'a sync merge git refuses exits 40');
  ok(/git REFUSED merging aipg\/int-b1 into "beta" .*index\.lock/.test(sync.stderr), `...with git's reason: ${firstLine(sync.stderr)}`);
  rmSync(chainLock);

  const before = sha(repo, 'refs/heads/aipg/int-b1');
  hookIn(repo, 'post-merge', '#!/bin/sh\necho made > hook-made.txt\n');
  const left = land(repo, 'beta', gate);
  eq(left.code, 40, 'a sync merge whose hook leaves a file exits 40');
  ok(/merging aipg\/int-b1 into "beta" left uncommitted changes in .*\(hook-made\.txt\), such as files a post-merge hook wrote, so no gate ran/.test(left.stderr), `...blaming the merge, not the gate: ${firstLine(left.stderr)}`);
  eq(sha(repo, 'refs/heads/aipg/int-b1'), before, '...and integration is untouched');
});

section('land: a tag named like the integration branch or the chain branch never stands in for the branch');
await withFixture(({ root, repo }) => {
  const { intWt, chains } = batchOf(root, repo, ['alpha', 'beta']);
  const base = sha(repo, 'refs/heads/main');
  const red = gateCmd(root, 'red', 'process.exit(1);\n');
  const green = gateCmd(root, 'green', GATE_GREEN);
  for (const tag of ['aipg/int-b1', 'aipg/b1/alpha', 'aipg/b1/beta']) eq(git(repo, ['tag', tag, base]).code, 0, `tag ${tag} names the base commit`);
  // A hand commit, so land asks whether the branch is already contained in integration.
  commitFile(chains.alpha, 'alpha.txt', 'alpha\n');
  eq(land(repo, 'alpha', green).code, 0, 'a chain with only a hand commit lands, never reported as nothing to land');
  ok(existsSync(at(intWt, 'alpha.txt')), '...with its work in integration');

  const scope = join(root, 'scope.txt');
  writeFileSync(scope, 'src/**\n');
  stage(chains.beta, 'beta.txt', 'beta\n');
  const r = land(repo, 'beta', red, ['--scope-file', scope]);
  eq(r.code, 30, `the second lander syncs and is gated (${firstLine(r.stderr)})`);
  ok(/AIPG scope: beta touched beta\.txt outside/.test(r.stderr), '...and its scope report reads the branch');
  eq(land(repo, 'beta', red).code, 30, '...and is gated again, since the sync merge is found on the branch');
  eq(land(repo, 'beta', green).code, 0, 'it lands once the gate is green');
  ok(existsSync(at(intWt, 'beta.txt')), '...with its work in integration');
});

section('land: --scope-file matches a non-ASCII name, prints one as written, and names the old path of a moved file');
await withFixture(({ root, repo }) => {
  const { chains } = batchOf(root, repo, ['alpha']);
  const scope = join(root, 'scope-names.txt');
  writeFileSync(scope, 'src/**\n');
  stage(chains.alpha, 'src/café.txt', 'inside\n');
  stage(chains.alpha, 'docs/café.txt', 'outside\n');
  eq(git(chains.alpha, ['mv', 'a.txt', 'src/a.txt']).code, 0, 'the chain moves a.txt into its scope');
  const r = land(repo, 'alpha', gateCmd(root, 'green', GATE_GREEN), ['--scope-file', scope]);
  eq(r.code, 0, `land exits 0 (${firstLine(r.stderr)})`);
  eq(r.stderr.split('\n').filter((l) => l.startsWith('AIPG scope:')).join(' | '),
    'AIPG scope: alpha touched a.txt outside its declared scope | AIPG scope: alpha touched docs/café.txt outside its declared scope',
    '...warning for the two paths outside the scope alone');
});

}
