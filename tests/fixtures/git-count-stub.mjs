// Preloaded into a wt child with `node --import`, so tools/wt.mjs imports this module in place of
// node:child_process. It appends one line per git call to the file AIPG_GIT_COUNT_LOG names, so a test can bound
// how many git processes one verb starts.
import { execFileSync as realExecFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'node:child_process' && context.parentURL?.endsWith('/tools/wt.mjs')) return { url: import.meta.url, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

export function execFileSync(cmd, args, opts) {
  const log = process.env.AIPG_GIT_COUNT_LOG;
  if (!log) throw new Error('git-count-stub: AIPG_GIT_COUNT_LOG must name the file that receives one line per git call');
  // tools/wt.mjs runs every git call as `git -C <dir> <subcommand> ...`.
  if (cmd === 'git') appendFileSync(log, `${args.slice(2).join(' ')}\n`);
  return realExecFileSync(cmd, args, opts);
}
