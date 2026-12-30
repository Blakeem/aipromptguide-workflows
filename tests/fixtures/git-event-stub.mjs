// Preloaded into a wt child with `node --import`, so tools/wt.mjs imports this module in place of
// node:child_process. Around the first git call whose arguments, joined with spaces, hold the text `call`, it acts out
// what another process does at that moment. AIPG_GIT_EVENT holds the event as JSON:
// `{ call, before, after, lockIndex, holdStashMs }`. `before` and `after`, each optional, are the arguments of one git
// command to run before and after the call. `lockIndex: true` holds the index lock of the worktree the call runs in
// while it runs, so git fails before it runs a hook. `holdStashMs` holds the lock of refs/stash for that long from just
// before the call, as a concurrent prep does. Every git call is passed on to the real git.
import { execFileSync as realExecFileSync, spawn } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'node:child_process' && context.parentURL?.endsWith('/tools/wt.mjs')) return { url: import.meta.url, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const event = JSON.parse(process.env.AIPG_GIT_EVENT ?? '{}');
if (!event.call) throw new Error('git-event-stub: AIPG_GIT_EVENT must be a JSON object whose `call` names the git call to act around');
let acted = false;

const git = (args) => realExecFileSync('git', args, { encoding: 'utf8', stdio: 'pipe' });

/** Holds the lock of refs/stash of the repo of `worktree` for `ms`. Another process releases it, since the call blocks this one. */
function holdStash(worktree, ms) {
  const held = join(git(['-C', worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir']).trim(), 'refs', 'stash.lock');
  writeFileSync(held, '', { flag: 'wx' });
  spawn(process.execPath, ['-e', `setTimeout(() => require('fs').rmSync(${JSON.stringify(held)}, { force: true }), ${ms})`], { stdio: 'ignore' }).unref();
}

export function execFileSync(cmd, args, opts) {
  let lock = '';
  if (acted || cmd !== 'git' || !args.join(' ').includes(event.call)) return realExecFileSync(cmd, args, opts);
  acted = true;
  if (event.before) git(event.before);
  // tools/wt.mjs runs every git call as `git -C <dir> ...`.
  if (event.lockIndex) {
    lock = join(git(['-C', args[1], 'rev-parse', '--absolute-git-dir']).trim(), 'index.lock');
    writeFileSync(lock, '', { flag: 'wx' });
  }
  if (event.holdStashMs) holdStash(args[1], event.holdStashMs);
  try {
    return realExecFileSync(cmd, args, opts);
  } finally {
    if (lock) rmSync(lock);
    if (event.after) git(event.after);
  }
}
