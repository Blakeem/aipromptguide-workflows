// tools/onboard.mjs: asks every missing setup answer at once and saves the answers where each tool keeps them.
//
// What matters here is that a repo with every answer saved prints one ready line, that each missing answer shows its
// question and no other, that save writes each answer to its own file, and that a bad argument writes nothing.
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { COMMAND_RULES, REPO_ROOT, envWithPath, pathWithLaunchers, pathWithoutLaunchers, removeTree, section, ok, eq } from './harness.mjs';
import { grantDir, ruleFor } from '../tools/plugin-access.mjs';

const CLI = join(REPO_ROOT, 'tools/onboard.mjs');
const USER = 'me@example.invalid';
const toPosix = (p) => p.replace(/\\/g, '/');
// The gate's session may hold an enabled plugin's bin/ folder, so each fixture names the launchers it puts on the
// path. Both keep node and git reachable, since one environment runs git and the tool.
const CLEAN_PATH = pathWithoutLaunchers();
const LAUNCHERS_PATH = pathWithLaunchers();
const READ_RULE = ruleFor(grantDir(REPO_ROOT, 'aipg'), homedir());

function run(cmd, args, env, cwd) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', env, cwd });
  if (r.error) throw r.error;
  return { code: r.status ?? 1, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') };
}

/**
 * A repo with one commit by `author`, a state root and a user settings folder, all under one temp folder. The path
 * holds this checkout's launchers first when `launchersOnPath` is true, and no launcher otherwise.
 */
function withFixture(author, fn, launchersOnPath = false) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'aipg-onboard-')));
  const gitconfig = join(root, 'gitconfig');
  const config = join(root, 'config');
  const state = join(root, 'state');
  const repo = join(root, 'repo');
  const env = envWithPath({ ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: gitconfig, GIT_CEILING_DIRECTORIES: root, CLAUDE_CONFIG_DIR: config },
    launchersOnPath ? LAUNCHERS_PATH : CLEAN_PATH);
  const ident = { GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: author, GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: author };
  writeFileSync(gitconfig, `[safe]\n\tdirectory = *\n[user]\n\temail = ${USER}\n`);
  mkdirSync(repo);
  run('git', ['-C', repo, 'init', '-q', '-b', 'main'], env);
  run('git', ['-C', repo, 'commit', '--allow-empty', '-qm', 'c'], { ...env, ...ident });
  const fx = {
    root, repo, state,
    key: toPosix(repo),
    settingsPath: join(config, 'settings.json'),
    check: (cwd = root) => run(process.execPath, [CLI, 'check', '--root', state, '--repo', repo], env, cwd),
    save: (...flags) => run(process.execPath, [CLI, 'save', '--root', state, '--repo', repo, ...flags], env, root),
    raw: (...argv) => run(process.execPath, [CLI, ...argv], env, root),
    settings: () => JSON.parse(readFileSync(fx.settingsPath, 'utf8')),
    store: () => JSON.parse(readFileSync(join(state, 'projects.json'), 'utf8')),
  };
  try {
    fn(fx);
  } finally {
    removeTree(root);
  }
}

const questionsOf = (stdout) => [...stdout.matchAll(/^Question "([^"]+)"/gm)].map((m) => m[1]).join(', ');
const optionsOf = (stdout, flag) => [...stdout.matchAll(new RegExp(`^  --${flag} (\\w+):`, 'gm'))].map((m) => m[1]).join(' ');

section('a fresh repo asks every question in one ask block, the recommended option first, and writes nothing');
withFixture(USER, (fx) => {
  const r = fx.check();
  eq(r.code, 0, 'check exits 0');
  ok(r.stdout.startsWith(`ask ${fx.key}\n`), 'the first line is ask and the repo key');
  eq(questionsOf(r.stdout), 'Plugin access, Change policy, Delivery, Attribution', 'all four questions, in order');
  eq(optionsOf(r.stdout, 'policy'), 'proactive focused auto', 'the user\'s own repo recommends proactive');
  eq(optionsOf(r.stdout, 'delivery'), 'commit stage', '...and commit');
  const optionLine = (flag) => r.stdout.split('\n').find((l) => l.startsWith(`  --policy ${flag}:`)) ?? '';
  ok(optionLine('proactive').includes('also builds every ready entry in the project\'s backlog on each run once no block is left to build, apart from the files a blocked block\'s text names'), 'the proactive option says which runs build the backlog');
  ok(optionLine('proactive').includes('more tokens per run, and fewer in total than reaching the same code quality later'), '...and what that costs and saves');
  ok(!optionLine('focused').includes('backlog'), 'the focused option does not claim it');
  ok(/one AskUserQuestion call/.test(r.stdout), 'the operator is told to ask them in one call');
  ok(r.stdout.includes(`Save: node "${CLI}" save --root "${fx.state}" --repo "${fx.repo}" <flags>`), 'the save command names the tool, root and repo');
  ok(!existsSync(fx.settingsPath) && !existsSync(fx.state), 'check writes nothing');
});

section('a repo with other authors recommends focused and stage');
withFixture('someone-else@example.invalid', (fx) => {
  const r = fx.check();
  eq(optionsOf(r.stdout, 'policy'), 'focused proactive auto', 'focused comes first');
  eq(optionsOf(r.stdout, 'delivery'), 'stage commit', 'stage comes first');
});

section('save writes each answer to its own file, and check then prints one ready line');
withFixture(USER, (fx) => {
  const r = fx.save('--access', 'allow', '--policy', 'proactive', '--delivery', 'commit', '--attribution', 'hide');
  eq(r.code, 0, `save exits 0 (${r.stderr.trim()})`);
  eq(r.stdout, `ready ${fx.key} policy=proactive delivery=commit\n`, 'save prints the ready line');
  ok(fx.settings().permissions.allow.some((rule) => rule.startsWith('Read(')), 'the Read rule is in the user settings');
  eq(JSON.stringify(fx.settings().attribution), JSON.stringify({ commit: '', pr: '', sessionUrl: false }), 'attribution is hidden');
  eq(JSON.stringify(fx.store()[fx.key]), JSON.stringify({ changePolicy: 'proactive', commit: true }), 'the store holds the policy and commit');
  eq(fx.check().stdout, `ready ${fx.key} policy=proactive delivery=commit\n`, 'check prints the same ready line');
});

section('a partial answer leaves only the open questions, and attribution goes with the delivery question');
withFixture(USER, (fx) => {
  eq(fx.save('--access', 'allow', '--delivery', 'stage').code, 0, 'save of access and delivery exits 0');
  const r = fx.check();
  eq(questionsOf(r.stdout), 'Change policy', 'only the policy question is left, with no attribution question');
  ok(!existsSync(fx.settingsPath) || fx.settings().attribution === undefined, 'attribution was never written');
  eq(fx.save('--policy', 'auto').stdout, `ready ${fx.key} policy=auto delivery=stage\n`, 'the last answer makes it ready');
});

section('a save whose settings write fails leaves the delivery unsaved, so the next check asks its questions again');
withFixture(USER, (fx) => {
  const answers = ['--policy', 'proactive', '--delivery', 'commit', '--attribution', 'hide'];
  mkdirSync(join(fx.root, 'config'));
  // A junction to a missing folder needs no privilege on Windows, and writeSettings refuses a dangling link.
  symlinkSync(join(fx.root, 'missing'), fx.settingsPath, 'junction');
  const failed = fx.save(...answers);
  ok(failed.code === 1 && /which does not exist\. Nothing was written\./.test(failed.stderr), `save exits 1 on the settings write: ${failed.stderr.trim()}`);
  eq(questionsOf(fx.check().stdout), 'Plugin access, Change policy, Delivery, Attribution', 'and the next check still asks Delivery and Attribution');
  ok(!existsSync(join(fx.state, 'projects.json')), 'since no answer was stored');
  unlinkSync(fx.settingsPath);
  eq(fx.save(...answers).code, 0, 'the same save run again finishes');
  eq(JSON.stringify(fx.settings().attribution), JSON.stringify({ commit: '', pr: '', sessionUrl: false }), 'with the attribution hidden');
});

section('a save over an unreadable projects.json exits 1 before it writes the user settings');
withFixture(USER, (fx) => {
  mkdirSync(fx.state);
  writeFileSync(join(fx.state, 'projects.json'), '{ not json');
  const r = fx.save('--policy', 'proactive', '--delivery', 'commit', '--attribution', 'hide');
  ok(r.code === 1 && r.stderr.includes('projects.json'), `save exits 1 and names the store: ${r.stderr.trim()}`);
  ok(!existsSync(fx.settingsPath), 'and no settings file was written');
});

section('the access question is skipped when the working directory holds the plugin folder');
withFixture(USER, (fx) => {
  eq(questionsOf(fx.check(REPO_ROOT).stdout), 'Change policy, Delivery, Attribution', 'a session in the plugin checkout is not asked for access');
});

section('with the launchers on the path, a session in the plugin folder is still asked for a missing command rule');
withFixture(USER, (fx) => {
  const accessLine = (stdout) => stdout.split('\n').find((l) => l.startsWith('Question "Plugin access"')) ?? '';
  const allowOf = (rules) => writeFileSync(fx.settingsPath, `${JSON.stringify({ permissions: { allow: rules } })}\n`);
  mkdirSync(join(fx.root, 'config'));

  const fresh = fx.check();
  eq(questionsOf(fresh.stdout), 'Plugin access, Change policy, Delivery, Attribution', 'outside the plugin folder with every rule missing it asks');
  ok(accessLine(fresh.stdout).includes(`This adds the rules ${[READ_RULE, ...COMMAND_RULES].join(' ')} to ${fx.settingsPath}.`),
    `the question names every missing rule: ${accessLine(fresh.stdout)}`);
  ok(accessLine(fresh.stdout).includes('May every session launch the AIPG workflows and run the AIPG agent tool commands?'),
    'and asks for both uses');
  eq(questionsOf(fx.check(REPO_ROOT).stdout), 'Plugin access, Change policy, Delivery, Attribution',
    'inside the plugin folder with a command rule missing it asks');

  allowOf([READ_RULE]);
  const readOnly = fx.check();
  eq(questionsOf(readOnly.stdout).split(', ')[0], 'Plugin access', 'a holder of the Read rule alone is asked once more');
  ok(accessLine(readOnly.stdout).includes(`This adds the rules ${COMMAND_RULES.join(' ')} to`),
    'and the question names only the command rules');
  ok(accessLine(readOnly.stdout).includes('May every session run the AIPG agent tool commands?'),
    'and asks only to run the agent tool commands');
  eq(questionsOf(fx.check(REPO_ROOT).stdout).split(', ')[0], 'Plugin access', 'inside the plugin folder too');
  eq(fx.save('--access', 'session').code, 0, 'save --access session exits 0');
  eq(JSON.stringify(fx.settings().permissions.allow), JSON.stringify([READ_RULE]), 'and writes nothing');
  eq(fx.save('--access', 'allow').code, 0, 'save --access allow exits 0');
  eq(JSON.stringify(fx.settings().permissions.allow), JSON.stringify([READ_RULE, ...COMMAND_RULES]), 'and adds every missing rule');
  eq(questionsOf(fx.check().stdout), 'Change policy, Delivery, Attribution', 'the next check asks no access question');

  allowOf(COMMAND_RULES);
  eq(questionsOf(fx.check(REPO_ROOT).stdout), 'Change policy, Delivery, Attribution',
    'inside the plugin folder with no command rule missing it skips the question');
  const readMissing = fx.check();
  eq(questionsOf(readMissing.stdout).split(', ')[0], 'Plugin access', 'outside the plugin folder with the Read rule missing it asks');
  ok(accessLine(readMissing.stdout).includes(`May every session launch the AIPG workflows? This adds the rules ${READ_RULE} to`),
    'and asks only to launch the workflows, naming the Read rule alone');
}, true);

section('a declined access question is settled for the call by --access session, which writes nothing');
withFixture(USER, (fx) => {
  eq(optionsOf(fx.check().stdout, 'access'), 'allow session', 'the access question offers allow, then the session-only decline');
  eq(fx.save('--policy', 'focused', '--delivery', 'stage').code, 0, 'save of the policy and delivery exits 0');
  eq(questionsOf(fx.check().stdout), 'Plugin access', 'only the access question is left');
  const r = fx.raw('check', '--root', fx.state, '--repo', fx.repo, '--access', 'session');
  eq(r.code, 0, `check --access session exits 0 (${r.stderr.trim()})`);
  eq(r.stdout, `ready ${fx.key} policy=focused delivery=stage
`, '...and prints the ready line');
  ok(!existsSync(fx.settingsPath), '...writing no user settings');
});

section('save --access session with no other answer is a valid save');
withFixture(USER, (fx) => {
  const r = fx.save('--access', 'session');
  eq(r.code, 0, `save --access session exits 0 (${r.stderr.trim()})`);
  eq(questionsOf(r.stdout), 'Change policy, Delivery, Attribution', 'it settles access and prints the open questions');
  ok(!existsSync(fx.settingsPath) && !existsSync(fx.state), 'nothing was written');
});

section('a bad argument exits 1 with its cause and writes nothing');
withFixture(USER, (fx) => {
  const cases = [
    [['save', '--root', fx.state, '--repo', fx.repo], /save needs at least one of/],
    [['save', '--root', fx.state, '--repo', fx.repo, '--policy', 'strict'], /--policy "strict" is now named focused/],
    [['save', '--root', fx.state, '--repo', fx.repo, '--policy', 'lax'], /--policy "lax" is none of focused \| proactive \| auto/],
    [['check', '--root', fx.state, '--repo', fx.repo, '--access', 'allow'], /--access "allow" is none of session/],
    [['save', '--root', fx.state, '--repo', fx.repo, '--delivery', 'on'], /--delivery "on" is none of/],
    [['check', '--root', fx.state, '--repo', fx.repo, '--policy', 'auto'], /unknown flag "--policy" for check/],
    [['check', '--root', fx.state], /check needs --repo/],
    [['nope'], /unknown verb "nope"/],
    [[], /no verb given/],
  ];
  for (const [argv, cause] of cases) {
    const r = fx.raw(...argv);
    ok(r.code === 1 && cause.test(r.stderr), `${JSON.stringify(argv.filter((a) => !a.includes(fx.root)))} exits 1 with the cause: ${r.stderr.trim()}`);
  }
  ok(!existsSync(fx.settingsPath) && !existsSync(fx.state), 'nothing was written');
});

section('check and save from an orphaned plugin copy exit 1 with the refusal and write nothing');
withFixture(USER, (fx) => {
  const copy = join(fx.root, 'cache', 'aipg', '1.0.0');
  mkdirSync(join(copy, '.claude-plugin'), { recursive: true });
  cpSync(join(REPO_ROOT, 'tools'), join(copy, 'tools'), { recursive: true, filter: (src) => basename(src) !== '.cache' });
  copyFileSync(join(REPO_ROOT, '.claude-plugin', 'plugin.json'), join(copy, '.claude-plugin', 'plugin.json'));
  const script = join(copy, 'tools', 'onboard.mjs');
  const env = envWithPath({ ...process.env, CLAUDE_CONFIG_DIR: join(fx.root, 'config') }, CLEAN_PATH);
  const at = (...argv) => run(process.execPath, [script, ...argv, '--root', fx.state, '--repo', fx.repo], env, fx.root);

  eq(at('check').code, 0, 'a copy with no marker checks as before');
  writeFileSync(join(copy, '.orphaned_at'), '1');
  for (const argv of [['check'], ['save', '--policy', 'focused', '--access', 'allow']]) {
    const r = at(...argv);
    eq(r.code, 1, `${argv[0]} from the orphaned copy exits 1`);
    ok(r.stderr.includes(copy) && r.stderr.includes('orphaned plugin copy'), `and ${argv[0]} prints the refusal on stderr`);
  }
  eq(existsSync(fx.settingsPath) || existsSync(join(fx.state, 'projects.json')), false, 'and neither wrote the user settings or the store');
});
