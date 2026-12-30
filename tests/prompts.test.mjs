// tests/snapshots/<name>.prompts.md — every distinct prompt variant each engine sends, kept in git so a
// prompt edit shows in the diff under every role, mode and round it reaches. Regenerate with
// `node tools/gen-prompts.mjs` after changing any prompt text. Each role's largest prompt also stays within
// its budget in tests/prompt-budgets.json.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT, removeTree, section, ok, eq } from './harness.mjs';
import { git, hasGit, otherRepo, runCli } from './wt-helpers.mjs';
import { loadSpecs } from '../tools/gen-flows.mjs';
import { BUDGET_PATH, budgetProblems, collectCalls, readBudgets, renderSnapshot, roleSizes, snapshotPath } from '../tools/gen-prompts.mjs';
import * as genPrompts from '../tools/gen-prompts.mjs';

section('a prompt repeated per block is one variant once its per-block hash is masked');
{
  const call = (n, hash) => ({ scenario: 's', label: `developer block-${n}`, role: 'developer', schema: 'null',
    prompt: `append to t-block-${n}-${hash}.md` });
  const snapshot = renderSnapshot({ name: 'hash' }, [call(1, 'cc75ebfa'), call(2, '75fb16e3')]);
  eq(snapshot.match(/^## developer · variant /gm)?.length, 1, 'two blocks whose prompts differ only in the hash give one variant');
}

section('every committed prompt snapshot matches what the engine sends today');
const specs = await loadSpecs();
const callsBySpec = new Map();
for (const spec of specs) {
  let current = null;
  try { current = readFileSync(snapshotPath(spec.name), 'utf8'); } catch { current = null; }
  callsBySpec.set(spec.name, await collectCalls(spec));
  const fresh = renderSnapshot(spec, callsBySpec.get(spec.name));
  ok(current === fresh, `${spec.name}: ${current === null ? 'missing' : current === fresh ? 'fresh' : 'STALE'} — run \`node tools/gen-prompts.mjs ${spec.name}\` and review the diff`);
}

section('each role\'s largest prompt stays within its budget in tests/prompt-budgets.json');
{
  const budgets = readBudgets();
  for (const spec of specs) {
    const problems = budgetProblems(spec.name, roleSizes(callsBySpec.get(spec.name)), budgets);
    ok(problems.length === 0, `${spec.name}: ${problems.length ? problems.join(' | ') : 'within budget'} — review the growth, then set the budget in ${BUDGET_PATH} to the count \`node tools/gen-prompts.mjs ${spec.name}\` prints`);
  }
  const unknown = Object.keys(budgets).filter((name) => !specs.some((s) => s.name === name));
  eq(unknown.join(), '', 'every budget names a spec that gen-prompts snapshots');
}

section('budgetProblems names a role over its budget, a role with none and a budget no role uses');
{
  const calls = [{ role: 'dev', prompt: 'x'.repeat(10) }, { role: 'dev', prompt: 'x'.repeat(12) }, { role: 'qa', prompt: 'x'.repeat(5) }];
  const sizes = roleSizes(calls);
  eq(JSON.stringify([...sizes]), JSON.stringify([['dev', 12], ['qa', 5]]), 'each role counts its largest prompt');
  eq(budgetProblems('s', sizes, { s: { dev: 12, qa: 5 } }).length, 0, 'a count equal to its budget passes');
  eq(JSON.stringify(budgetProblems('s', sizes, { s: { dev: 11, qa: 5, gone: 3 } })), JSON.stringify(['s dev: 12 chars, over its budget of 11 by 1', 's gone: a budget for a role no scenario of s sends']),
    'a count over its budget and a budget for a role the spec no longer sends are each a problem');
  eq(JSON.stringify(budgetProblems('s', sizes, { s: { dev: '12' } })), JSON.stringify(['s dev: 12 chars and no whole-number budget', 's qa: 5 chars and no whole-number budget']),
    'a role with no budget, or a budget that is no whole number, is a problem');
  eq(budgetProblems('s', sizes, {}).length, 2, 'a spec with no budgets names each role');
  const dir = mkdtempSync(join(tmpdir(), 'aipg-prompt-budgets-'));
  try {
    writeFileSync(join(dir, 'bad.json'), '{ "develop": ');
    let msg = '';
    try { readBudgets(join(dir, 'bad.json')); } catch (e) { msg = e.message; }
    ok(msg.startsWith(`cannot read the prompt budgets at ${join(dir, 'bad.json')}:`), `a budgets file that does not parse fails naming the file, got: ${msg}`);
  } finally {
    removeTree(dir);
  }
}

section('an engine that throws a SyntaxError before its first call, or that no scenario drives to an agent call, throws instead of yielding an empty snapshot');
{
  const dir = mkdtempSync(join(tmpdir(), 'aipg-prompts-broken-'));
  const specFor = (file, body, scenarios) => {
    writeFileSync(join(dir, file), body);
    return { name: 'broken', engine: join(dir, file), scenarios };
  };
  const errorFrom = async (spec) => { try { await collectCalls(spec); return ''; } catch (e) { return e.message; } };
  try {
    const syntax = specFor('syntax.mjs', "export const meta = { name: 'it's broken' };\nawait agent('x', { label: 'role' });\n", [{ name: 'one' }]);
    const loadError = await errorFrom(syntax);
    ok(loadError.includes('syntax.mjs threw a SyntaxError before its first agent call in scenario "one"'), `a syntax error names the engine and the scenario, got: ${loadError}`);

    const runtime = specFor('runtime.mjs', "export const meta = { name: 'runtime' };\nconst parsed = JSON.parse(args.raw);\nawait agent('x', { label: 'role' });\n", [{ name: 'bad json', args: { raw: '{' } }]);
    ok((await errorFrom(runtime)).includes('threw a SyntaxError before its first agent call'), 'a runtime SyntaxError before the first call is reported with the same wording');

    const silent = specFor('silent.mjs', "export const meta = { name: 'silent' };\nreturn { status: 'done' };\n", [{ name: 'one' }, { name: 'two' }]);
    const silentError = await errorFrom(silent);
    ok(silentError.includes('no scenario of broken made an agent call'), `a spec whose scenarios make no call throws, got: ${silentError}`);

    const guard = specFor('guard.mjs', "export const meta = { name: 'guard' };\nif (!args.go) throw new Error('args.go is required');\nawait agent('x', { label: 'role' });\n",
      [{ name: 'no go', args: {} }, { name: 'go', args: { go: true } }]);
    eq((await collectCalls(guard)).length, 1, 'a scenario that throws before its first call by design still lets the other scenarios snapshot');
  } finally {
    removeTree(dir);
  }
}

section('removedPromptLines lists each line the prompt blocks of the old snapshot hold and those of the new one lack');
{
  // Each entry is a prompt, or a { prompt, schema } call. Each call gets its own item letter, so no two share a variant.
  const snap = (...entries) => renderSnapshot({ name: 'cmp' }, entries.map((e, i) => ({ scenario: 's', label: `role ${'abcdefgh'[i]}`, role: 'role',
    schema: 'null', ...(typeof e === 'string' ? { prompt: e } : e) })));
  const removed = (oldText, newText) => JSON.stringify(genPrompts.removedPromptLines?.(oldText, newText) ?? null);
  eq(removed(snap('KEEP\nGONE'), snap('KEEP')), JSON.stringify(['GONE']), 'a line only the old text holds is removed');
  eq(removed(snap('SHARED\nfirst', 'second'), snap('first', 'second\nSHARED')), '[]', 'a line both texts hold in different variants is not removed');
  eq(removed(snap({ prompt: 'p', schema: '"ONLY IN SCHEMA"' }), snap('p')), '[]', 'a line only a schema block of the old text holds is not removed');
  eq(removed(snap('AA', 'BBB'), snap('X', 'AA', 'BBB')), '[]', 'a heading or table row whose variant number shifted is not removed');
  eq(removed(snap('keep\n~~~~\nINNER'), snap('keep\n~~~~')), JSON.stringify(['INNER']), 'a ~~~~ line inside a prompt does not end its longer fence');
  eq(removed(snap('TRAIL   \nx'), snap('TRAIL\nx')), '[]', 'a line that differs only in trailing white space is not removed');
  eq(removed(snap('FIRST\nTWICE\nSECOND', 'TWICE'), snap('other')), JSON.stringify(['FIRST', 'TWICE', 'SECOND']), 'a line the old text holds twice is listed once, in the old text\'s order');
  eq(removed(snap('a\n\nb'), snap('a\nb')), '[]', 'an empty line is not a prompt line');
  const same = snap('one\ntwo', 'three');
  eq(removed(same, same), '[]', 'one text on both sides removes no line');
}

section('readSnapshotAt reads a snapshot at a commit, and tells no snapshot there apart from a commit or folder git cannot read');
if (!hasGit) {
  console.log('  ! SKIPPED — git is not on PATH, and these checks drive a real repo');
} else {
  const root = mkdtempSync(join(tmpdir(), 'aipg-prompts-git-'));
  const read = (repo, rev, name) => genPrompts.readSnapshotAt?.(repo, rev, name) ?? null;
  const ceiling = process.env.GIT_CEILING_DIRECTORIES;
  try {
    const repo = join(root, 'r');
    otherRepo(repo);
    git(repo, ['config', 'core.autocrlf', 'false']);
    mkdirSync(join(repo, 'tests', 'snapshots'), { recursive: true });
    writeFileSync(join(repo, 'tests', 'snapshots', 'one.prompts.md'), 'committed\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'base']);
    eq(JSON.stringify(read(repo, 'HEAD', 'one')), JSON.stringify({ kind: 'text', text: 'committed\n' }), 'a snapshot the commit holds is read as text');
    eq(JSON.stringify(read(repo, 'HEAD', 'two')), JSON.stringify({ kind: 'missing' }), 'a spec with no snapshot at the commit reads as missing');
    const badRev = read(repo, 'no-such-rev', 'one');
    ok(badRev?.kind === 'error' && String(badRev.reason).includes('no-such-rev'), `a commit git cannot read is an error naming it, got: ${JSON.stringify(badRev)}`);
    mkdirSync(join(root, 'plain'));
    // readSnapshotAt passes git the inherited environment, and the ceiling keeps git from finding a repo above the temp folder.
    process.env.GIT_CEILING_DIRECTORIES = root;
    const plain = read(join(root, 'plain'), 'HEAD', 'one');
    ok(plain?.kind === 'error', `a folder that is no git work tree is an error, got: ${JSON.stringify(plain)}`);
  } finally {
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    removeTree(root);
  }
}

section('--removed-since with no value, a value that is a flag, or beside --check or --dump is a usage error');
{
  const tool = join(REPO_ROOT, 'tools', 'gen-prompts.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'aipg-prompts-usage-'));
  const dumpTo = join(dir, 'dump.json');
  try {
    const cases = [['--removed-since'], ['--removed-since', '--check'], ['--removed-since', 'HEAD', '--check'], ['brainstorm', '--removed-since', 'HEAD', '--dump', dumpTo]];
    for (const args of cases) {
      const r = runCli(process.execPath, [tool, ...args]);
      ok(r.code === 1 && r.stderr.includes('usage: node tools/gen-prompts.mjs') && r.stderr.includes('--removed-since <rev>'),
        `${args.join(' ')} exits 1 with the usage line that names --removed-since <rev>, got ${r.code}: ${r.stderr.trim()}`);
    }
    ok(!existsSync(dumpTo), '--removed-since beside --dump writes no dump file');
  } finally {
    removeTree(dir);
  }
}

section('--dump beside --check, or with a flag as its value, is a usage error that writes no file');
{
  const tool = join(REPO_ROOT, 'tools', 'gen-prompts.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'aipg-prompts-dump-'));
  const dumpTo = join(dir, 'dump.json');
  try {
    for (const args of [['brainstorm', '--check', '--dump', dumpTo], ['brainstorm', '--dump', dumpTo, '--check'], ['brainstorm', '--dump', '--check'], ['brainstorm', '--dump', '--other']]) {
      const r = runCli(process.execPath, [tool, ...args], { cwd: dir });
      ok(r.code === 1 && r.stderr.includes('usage: node tools/gen-prompts.mjs') && r.stdout === '', `${args.join(' ')} exits 1 with the usage line, got ${r.code}: ${r.stderr.trim()}`);
    }
    eq(readdirSync(dir).join(), '', 'no dump file is written, none named after a flag either');
  } finally {
    removeTree(dir);
  }
}

const oneVariantSnapshot = (prompt) => renderSnapshot({ name: 'cmp' }, [{ scenario: 's', label: 'role', role: 'role', schema: 'null', prompt }]);

section('a write run or a --check run prints the removed line count since HEAD only when HEAD holds a snapshot that lost a line');
{
  // The second argument is the prompt the new snapshot renders.
  const headLine = (committed, prompt) => genPrompts.removedSinceHeadLine?.(committed, oneVariantSnapshot(prompt));
  eq(headLine({ kind: 'text', text: oneVariantSnapshot('KEEP\nGONE\nALSO GONE') }, 'KEEP'),
    '  removed since HEAD: 2 prompt line(s), which --removed-since HEAD lists', 'a HEAD snapshot that lost two lines gives the count line');
  eq(headLine({ kind: 'text', text: oneVariantSnapshot('KEEP') }, 'KEEP\nNEW'), null, 'a HEAD snapshot that lost no line gives no line');
  eq(headLine({ kind: 'missing' }, 'KEEP'), null, 'no snapshot at HEAD gives no line');
  eq(headLine({ kind: 'error', reason: 'not a git repository' }, 'KEEP'), null, 'a folder git cannot read gives no line');
}

section('--removed-since prints each snapshot\'s count and lines, names a snapshot missing at the commit, and exits 1 on a commit git cannot read');
{
  const rel = 'tests/snapshots/x.prompts.md';
  const report = (old, newText) => JSON.stringify(genPrompts.removedSinceReport?.(rel, 'abc123', old, newText) ?? null);
  eq(report({ kind: 'text', text: oneVariantSnapshot('KEEP\nGONE') }, oneVariantSnapshot('KEEP')),
    JSON.stringify([`${rel}: 1 prompt line(s) removed since abc123`, '  GONE']), 'a snapshot that lost a line gives its count and the line, indented');
  eq(report({ kind: 'text', text: oneVariantSnapshot('KEEP') }, oneVariantSnapshot('KEEP')),
    JSON.stringify([`${rel}: 0 prompt line(s) removed since abc123`]), 'a snapshot that lost no line gives a count of 0 and no line');
  eq(report({ kind: 'missing' }, null), JSON.stringify([`${rel}: no snapshot at abc123`]), 'a snapshot missing at the commit is named');
  // Git fails on the commit before any spec renders, inside a git work tree or outside one, so this run stays cheap.
  const r = runCli(process.execPath, [join(REPO_ROOT, 'tools', 'gen-prompts.mjs'), 'brainstorm', '--removed-since', 'no-such-rev']);
  ok(r.code === 1 && r.stderr.includes('no-such-rev') && r.stdout === '',
    `a commit git cannot read exits 1 with a reason naming it on stderr and nothing on stdout, got ${r.code}: ${r.stderr.trim()} | ${r.stdout.trim()}`);
}
