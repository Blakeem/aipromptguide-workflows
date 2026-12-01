// Preloaded into a wt child with `node --import`, so tools/wt.mjs imports this module in place of
// tools/trash.mjs. It acts out trash outcomes the real backends give only under a race, on a volume with no 8.3
// short names, under a process that holds the folder, under permissions that deny the delete or on a tree that holds
// an entry named nul.
import { execFileSync } from 'node:child_process';
import { renameSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { basename, join } from 'node:path';
import { TrashError, classifyWindows, trash as realTrash } from '../../tools/trash.mjs';

// The local `trash` below shadows the star export of the same name.
export * from '../../tools/trash.mjs';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './trash.mjs' && context.parentURL?.endsWith('/tools/wt.mjs')) return { url: import.meta.url, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

/** Throws the Windows backend's refusal of a fabricated helper report on an item left whole at its path. */
function refuseAsWindows(path, outcome, longestPath, reservedPath = null) {
  const verdict = classifyWindows({
    target: path, preIno: 1, countBefore: 1, longestPath, reservedPath, outcome: { Success: false, Target: path, ...outcome },
    after: { targetIno: 1, targetCount: 1 },
  });
  throw new TrashError(verdict.state, path, verdict.reason, verdict.causeId);
}

let refusedOnce = false;

const OUTCOMES = {
  // The folder leaves its path before the outcome is lost, so a prune after it would drop the registration.
  unknown(path) {
    renameSync(path, `${path}.partial`);
    throw new TrashError('unknown', path, 'the stub moved the folder aside and reports unknown');
  },
  // The Windows backend's refusal of each measured cause, which a test can reach only on a volume with no 8.3 short
  // names, under a process that holds the folder, under permissions that deny the delete or on a Windows tree that
  // holds an entry named nul.
  longPath: (path) => refuseAsWindows(path, { Veto: 'a second item or a per-item fallback' }, 286),
  // The long path refusal of a worktree that another process locks first, so the `git worktree move` after it fails.
  longPathLocked(path) {
    execFileSync('git', ['-C', path, 'worktree', 'lock', '--reason', 'trash-stub', path], { stdio: 'pipe' });
    return OUTCOMES.longPath(path);
  },
  held: (path) => refuseAsWindows(path, { PerformHr: '0x80270027', DeleteHr: '0x80270027' }, 0),
  denied: (path) => refuseAsWindows(path, { PerformHr: '0x80270021', DeleteHr: '0x80270021' }, 0),
  reservedName: (path) => refuseAsWindows(path, { PerformHr: '0x80070001', DeleteHr: null }, 0, join(path, 'nul')),
  // A success report for a folder that never moved, which `git worktree prune` keeps registered.
  unmoved: (path) => ({ state: 'trashed', target: path, location: `${path}.nowhere`, verified: true }),
  // The long path refusal of the first path a wt child trashes, then the unmoved success report for every later one.
  longPathThenUnmoved(path) {
    if (refusedOnce) return OUTCOMES.unmoved(path);
    refusedOnce = true;
    return OUTCOMES.longPath(path);
  },
  // The folder moves to the trash, then the index of the repo named by AIPG_TRASH_STUB_REPO is emptied, as a user
  // unstaging the work would between close's staging and its branch delete.
  unstage(path) {
    const repo = process.env.AIPG_TRASH_STUB_REPO;
    if (!repo) throw new Error('trash-stub: the unstage outcome needs AIPG_TRASH_STUB_REPO');
    const outcome = realTrash(path);
    execFileSync('git', ['-C', repo, 'reset', '-q']);
    return outcome;
  },
};

/** With AIPG_TRASH_STUB_ONLY set, the stub acts only on a path of that base name, and every other path is trashed. */
export function trash(path) {
  const only = process.env.AIPG_TRASH_STUB_ONLY;
  if (only && basename(path) !== only) return realTrash(path);
  const outcome = OUTCOMES[process.env.AIPG_TRASH_STUB];
  if (!outcome) throw new Error(`trash-stub: AIPG_TRASH_STUB must be one of ${Object.keys(OUTCOMES).join(', ')}`);
  return outcome(path);
}
