// tests/wt-helpers.mjs: withFixture gives each case its own copy of one template repo per test file process.
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
// Read off the namespace, so a helper module without the export fails its own assertions instead of the entire file.
import * as helpers from './wt-helpers.mjs';
import { runCli, git, norm, firstLine, readOr, withFixture, commitFile, hasGit } from './wt-helpers.mjs';

/** rebaseConfig's result, or `threw: <message>`, so a throw fails one assertion and not the entire file. */
function rebaseConfig(...args) {
  if (typeof helpers.rebaseConfig !== 'function') return '';
  try {
    return helpers.rebaseConfig(...args);
  } catch (e) {
    return `threw: ${e.message}`;
  }
}
const fold = helpers.foldSeparatorRuns ?? String;

section('rebaseConfig moves each path under the template root to the copy root, and throws on a spelling it leaves');
{
  ok(typeof helpers.rebaseConfig === 'function', 'tests/wt-helpers.mjs exports rebaseConfig');
  ok(typeof helpers.foldSeparatorRuns === 'function', 'tests/wt-helpers.mjs exports foldSeparatorRuns, the fold rebaseConfig checks its result with');
  const windowsConfig = '[core]\n\tautocrlf = false\n\thooksPath = C:\\\\T\\\\aipg-wt-from\\\\r\\\\.git\\\\hooks\n';
  eq(rebaseConfig(windowsConfig, 'C:\\T\\aipg-wt-from', 'C:\\T\\aipg-wt-$&to'),
    '[core]\n\tautocrlf = false\n\thooksPath = C:\\\\T\\\\aipg-wt-$&to\\\\r\\\\.git\\\\hooks\n',
    'a Windows path, which git writes with each backslash doubled, moves to the copy root, a `$` in it kept as written');
  eq(rebaseConfig('[core]\n\thooksPath = /tmp/aipg-wt-from/r/.git/hooks\n', '/tmp/aipg-wt-from', '/tmp/aipg-wt-to'),
    '[core]\n\thooksPath = /tmp/aipg-wt-to/r/.git/hooks\n', 'a POSIX path moves to the copy root');
  eq(rebaseConfig('[core]\n\tautocrlf = false\n', 'C:\\T\\aipg-wt-from', 'C:\\T\\aipg-wt-to'), '[core]\n\tautocrlf = false\n',
    'a config that names no path under the template root stays as it was');
  const left = rebaseConfig('[core]\n\thooksPath = c:/t/AIPG-WT-FROM/r/.git/hooks\n', 'C:\\T\\aipg-wt-from', 'C:\\T\\aipg-wt-to');
  ok(/^threw: .*still names the template root C:\\T\\aipg-wt-from/.test(left),
    `a spelling of the template root the rewrite leaves, here forward slashes in another case, throws and names the root: ${left}`);
}

if (!hasGit) {
  console.log('  ! SKIPPED — git is not on PATH, and every check below drives a real repo');
} else {

section('a change one case makes to its repo does not show in the next case of the same file');
let firstRoot = '';
await withFixture(({ root, repo }) => {
  firstRoot = root;
  writeFileSync(join(repo, 'a.txt'), 'changed\n');
  commitFile(repo, 'b.txt', 'two\n');
  writeFileSync(join(repo, 'loose.txt'), 'untracked\n');
  eq(git(repo, ['config', 'aipg.mark', 'first']).code, 0, 'the first case sets a config value in its repo');
});
await withFixture(({ root, repo }) => {
  ok(norm(root) !== norm(firstRoot), 'the next case gets a root of its own');
  ok(!existsSync(firstRoot), "...and the first case's root is gone");
  eq(readOr(join(repo, 'a.txt')), 'one\n', '...and its a.txt holds the base content');
  ok(!existsSync(join(repo, 'b.txt')) && !existsSync(join(repo, 'loose.txt')), '...and its repo holds neither file the first case wrote');
  eq(git(repo, ['rev-list', '--count', 'HEAD']).stdout.trim(), '1', '...and its branch holds the base commit alone');
  eq(git(repo, ['config', '--local', '--get', 'aipg.mark']).code, 1, '...and its config lacks the value the first case set');
  eq(git(repo, ['status', '--porcelain']).stdout.trim(), '', '...and git status in its copied repo prints nothing');
  // git status refreshes the index before it compares, and git diff-files reads the index as it is.
  eq(git(repo, ['diff-files', '--name-only']).stdout.trim(), '', '...and git diff-files finds no stale index entry in it');
});

section('a test file process builds one template, rebases an inherited core.hooksPath and refreshes the index in each copy, and removes the template when it exits');
{
  // The child's own temp folder holds only its template and its case roots, so this case can see each of them.
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'aipg-wt-template-')));
  const helpersUrl = pathToFileURL(join(REPO_ROOT, 'tests/wt-helpers.mjs')).href;
  // The child moves the mtime of each copied a.txt off the template's, so its copy differs in stat data from
  // the copied index on every platform, as a copy on Linux or macOS does by its inode. Its third case also
  // rewrites the copied a.txt, which no index refresh can reconcile.
  const child = `import fs, { readdirSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { git, withFixture } from ${JSON.stringify(helpersUrl)};
const copy = fs.cpSync;
let shifted = 0;
let rewrite = false;
fs.cpSync = (from, to, options) => {
  copy(from, to, options);
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(join(to, 'a.txt'), later, later);
  shifted++;
  if (rewrite) fs.writeFileSync(join(to, 'a.txt'), 'rewritten\\n');
};
syncBuiltinESMExports();
for (let n = 0; n < 2; n++) {
  await withFixture(({ root, repo }) => {
    const others = readdirSync(tmpdir()).filter((name) => name !== basename(root));
    const templateConfig = others.length === 1 ? readFileSync(join(tmpdir(), others[0], 'r', '.git', 'config'), 'utf8') : '';
    const hooksPath = git(repo, ['config', '--local', '--get', 'core.hooksPath']).stdout.trim();
    const staleEntries = git(repo, ['diff-files', '--name-only']).stdout.trim();
    console.log(JSON.stringify({ root, others, templateConfig, hooksPath, shifted, staleEntries, config: readFileSync(join(repo, '.git', 'config'), 'utf8') }));
  });
}
rewrite = true;
try {
  await withFixture(() => {});
  console.log('refresh: no throw');
} catch (e) {
  console.log('refresh: ' + e.message);
}
`;
  // git reads a config value from its environment above every config file, which is how a machine-wide
  // core.hooksPath reaches otherRepo without this case changing the developer's own git config.
  const env = {
    ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp,
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: join(tmp, 'inherited-hooks'),
  };
  try {
    const r = runCli(process.execPath, ['--input-type=module', '-e', child], { env });
    eq(r.code, 0, `the child test file exits 0 (${firstLine(r.stderr)})`);
    const cases = r.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
    eq(cases.length, 2, '...and reports two cases');
    const [first = {}, second = {}] = cases;
    const templateRoot = join(tmp, first.others?.[0] ?? '');
    ok(norm(first.root ?? '') !== norm(second.root ?? ''), 'the two cases get different roots');
    eq(first.others?.length, 1, "beside the first case's root the temp folder holds one other folder, the template");
    eq(JSON.stringify(second.others), JSON.stringify(first.others), '...and the second case sees that same template, so the process built one');
    ok(fold(first.templateConfig ?? '').includes(fold(join(templateRoot, 'r', '.git', 'hooks'))),
      "the template's config names the hooks folder under the template root, as otherRepo sets an inherited core.hooksPath");
    for (const [n, c] of cases.entries()) {
      eq(norm(c.hooksPath), norm(join(c.root, 'r', '.git', 'hooks')), `case ${n + 1}'s config names the hooks folder under its own root`);
      ok(!fold(c.config).includes(fold(templateRoot)), `...and case ${n + 1}'s config names no path under the template root`);
      eq(c.shifted, n + 1, `case ${n + 1}'s a.txt was copied with an mtime the copied index does not record`);
      eq(c.staleEntries, '', `...and git diff-files finds no stale index entry in case ${n + 1}'s repo, so withFixture refreshed its index`);
    }
    const refreshLine = r.stdout.split('\n').find((line) => line.startsWith('refresh: ')) ?? '';
    ok(/git update-index --refresh failed in the copied fixture repo .*a\.txt: needs update/.test(refreshLine),
      `a copy whose a.txt differs from the template's makes withFixture throw, naming the refresh and the file: ${refreshLine}`);
    eq(readdirSync(tmp).join(', '), '', 'after the child exits its temp folder is empty, so the template and each case root are gone');
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

}
