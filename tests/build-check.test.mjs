// An engine built from source is committed as a built script, so a source edit with no build would ship the
// old engine. The check runs the dwfb that package.json pins and npm ci installs in the repo's node_modules.
// DWFB names a dwfb checkout to run in its place, and DWFB=none skips the check.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';

const SKIP = 'none';
const PACKAGE = 'dynamic-workflow-bundler';
// npm writes a range such as ^0.1.0 unless told to save exact, and no installed version can equal a range.
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** The dwfb folder the check reads: the one DWFB names when it is set, else the package installed in the repo. */
function routeOf(env, repoRoot) {
  const installed = join(repoRoot, 'node_modules', PACKAGE);
  return { installed, folder: env ? resolve(env) : installed };
}

/** The parsed package.json file, or null when the file is missing or is not JSON. */
function packageOf(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The version field of a package.json file, or null when the file is missing or holds none. */
function versionOf(file) {
  return packageOf(file)?.version ?? null;
}

/** Why the check cannot run the dwfb at `bin`, or null when it can. A DWFB checkout skips both version checks. */
function blockerOf({ env, bin, binExists, installed, held, pinned }) {
  const routes = env
    ? `Set DWFB to a dwfb checkout, or to the node_modules/${PACKAGE} folder of a checkout where npm ci ran, which an export with no node_modules needs. Or unset DWFB to run the dwfb that npm ci installs in the repo root, or set DWFB=none to skip the check`
    : `Run npm ci in the repo root, which installs dwfb ${pinned} into ${installed}. Or set DWFB to a dwfb checkout, or to the node_modules/${PACKAGE} folder of a checkout where npm ci ran, which an export with no node_modules needs. Or set DWFB=none to skip the check`;
  if (!env && !EXACT_VERSION.test(pinned ?? '')) {
    return `package.json pins ${PACKAGE} as ${pinned ?? 'nothing'}, which is not an exact version. Write an exact version there, then run npm ci in the repo root`;
  }
  if (!binExists) return `no dwfb at ${bin}. ${routes}`;
  if (!env && held !== pinned) return `${installed} holds dwfb ${held}, and package.json pins ${pinned}. ${routes}`;
  return null;
}

section('the dwfb route');
{
  const repo = join('E:', 'work', 'aipromptguide-workflows');
  eq(routeOf('', repo).folder, join(repo, 'node_modules', PACKAGE), 'with DWFB unset, the package installed in the repo');
  eq(routeOf('E:/tools/dwfb', repo).folder, resolve('E:/tools/dwfb'), 'with DWFB set, the folder it names alone');
}

section('the installed version');
{
  const dir = mkdtempSync(join(tmpdir(), 'aipg-build-check-version-'));
  try {
    const file = join(dir, 'package.json');
    eq(versionOf(file), null, 'a missing package.json holds no version');
    writeFileSync(file, '{"name":"x"');
    eq(versionOf(file), null, 'a package.json that is not JSON holds no version');
    writeFileSync(file, '{"name":"x"}');
    eq(versionOf(file), null, 'a package.json with no version field holds no version');
    writeFileSync(file, '{"name":"x","version":"0.1.0"}');
    eq(versionOf(file), '0.1.0', 'a package.json gives its version field');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

section('what stops the check');
{
  const installed = join('E:', 'r', 'node_modules', PACKAGE);
  const bin = join(installed, 'bin', 'dwfb.js');
  const fit = { env: '', bin, binExists: true, installed, held: '0.1.0', pinned: '0.1.0' };
  const missing = blockerOf({ ...fit, binExists: false }) ?? '';
  eq(blockerOf(fit), null, 'an installed dwfb of the pinned version runs');
  ok(missing.startsWith(`no dwfb at ${bin}.`), `a missing install names the path it looked at: ${missing}`);
  ok(['npm ci', 'DWFB to', `node_modules/${PACKAGE} folder of a checkout`, 'DWFB=none'].every((route) => missing.includes(route)), `a missing install names each route: ${missing}`);
  const stale = blockerOf({ ...fit, held: '0.0.9' }) ?? '';
  ok(stale.includes('holds dwfb 0.0.9, and package.json pins 0.1.0') && stale.includes('npm ci'), `another installed version names both versions and npm ci: ${stale}`);
  const range = blockerOf({ ...fit, pinned: '^0.1.0' }) ?? '';
  ok(range.includes('^0.1.0, which is not an exact version'), `a range pin names the pin, not npm ci alone: ${range}`);
  ok((blockerOf({ ...fit, pinned: null }) ?? '').includes('as nothing'), 'a package.json with no pin says so');
  ok((blockerOf({ ...fit, pinned: '0.2.0-rc.1' }) ?? '').includes('holds dwfb 0.1.0, and package.json pins 0.2.0-rc.1'), 'a prerelease pin is exact');
  eq(blockerOf({ ...fit, env: 'E:/tools/dwfb', held: null, pinned: '^0.1.0' }), null, 'a DWFB checkout runs with no version check');
  const emptyCheckout = blockerOf({ ...fit, env: 'E:/tools/dwfb', binExists: false }) ?? '';
  ok(emptyCheckout.startsWith(`no dwfb at ${bin}.`), `a DWFB folder with no dwfb fails: ${emptyCheckout}`);
  ok(emptyCheckout.includes('unset DWFB') && !emptyCheckout.includes('Run npm ci'), `a DWFB folder with no dwfb names unsetting DWFB, not npm ci alone: ${emptyCheckout}`);
  ok(emptyCheckout.includes(`node_modules/${PACKAGE} folder of a checkout`), `a DWFB folder with no dwfb names the installed package an export needs: ${emptyCheckout}`);
}

const env = process.env.DWFB ?? '';
if (env === SKIP) {
  console.log('    - skipped: DWFB=none, so no built engine was checked against its source');
} else {
  section('every built engine matches its source');
  const { installed, folder } = routeOf(env, REPO_ROOT);
  const bin = join(folder, 'bin', 'dwfb.js');
  const pinned = packageOf(join(REPO_ROOT, 'package.json'))?.devDependencies?.[PACKAGE] ?? null;
  const held = env ? null : versionOf(join(installed, 'package.json'));
  const blocker = blockerOf({ env, bin, binExists: existsSync(bin), installed, held, pinned });
  if (blocker) {
    ok(false, blocker);
  } else {
    const run = spawnSync(process.execPath, [bin, 'build', '--check'], { cwd: REPO_ROOT, encoding: 'utf8' });
    const output = run.error ? run.error.message : `${run.stdout}${run.stderr}`.trim();
    ok(run.status === 0, `${bin} build --check exits 0 (got ${run.status}): ${output}`);
  }
}
