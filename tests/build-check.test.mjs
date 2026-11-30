// An engine built from source is committed as a built script, so a source edit with no build would ship the
// old engine. DWFB names the dwfb checkout that runs the check, and DWFB=none skips it on a machine with none.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';

const SKIP = 'none';
const DWFB_FOLDER = 'dynamic-workflow-bundler';

/** The common git dir of a checkout, which a worktree shares with its main checkout, or null when git names none. */
function gitCommonDir(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/** The dwfb folder the check reads: the one DWFB names when it is set, else the one beside the main checkout. */
function routeOf(env, commonDir) {
  const beside = commonDir ? join(dirname(dirname(commonDir)), DWFB_FOLDER) : null;
  return { beside, folder: env ? resolve(env) : beside };
}

section('the dwfb route');
{
  const main = join('E:', 'work', 'aipromptguide-workflows');
  eq(routeOf('', join(main, '.git')).folder, join('E:', 'work', DWFB_FOLDER), 'with DWFB unset, the folder beside the main checkout');
  eq(routeOf('E:/tools/dwfb', join(main, '.git')).folder, resolve('E:/tools/dwfb'), 'with DWFB set, the folder it names alone');
  eq(routeOf('', null).folder, null, 'with DWFB unset and no git dir, no folder');
}

const env = process.env.DWFB ?? '';
if (env === SKIP) {
  console.log('    - skipped: DWFB=none, so no built engine was checked against its source');
} else {
  section('every built engine matches its source');
  const { beside, folder } = routeOf(env, gitCommonDir(REPO_ROOT));
  const bin = folder ? join(folder, 'bin', 'dwfb.js') : null;
  if (!bin || !existsSync(bin)) {
    const missing = bin ? `no dwfb at ${bin}` : 'no dwfb folder, since DWFB is unset and git names no main checkout here';
    ok(false, `${missing}. The check runs bin/dwfb.js of the folder that DWFB names, or with DWFB unset of ${beside ?? `the ${DWFB_FOLDER} folder beside the main checkout`}. Set DWFB to a dwfb checkout, or set DWFB=none to skip the check`);
  } else {
    const run = spawnSync(process.execPath, [bin, 'build', '--check'], { cwd: REPO_ROOT, encoding: 'utf8' });
    const output = run.error ? run.error.message : `${run.stdout}${run.stderr}`.trim();
    ok(run.status === 0, `${bin} build --check exits 0 (got ${run.status}): ${output}`);
  }
}
