// tools/onboard.mjs: asks every missing setup answer at once and saves the answers where each tool keeps them.
//
// What matters here is that a repo with every answer saved prints one ready line, that each missing answer shows its
// question and no other, that save writes each answer to its own file, and that a bad argument writes nothing.
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMMAND_RULES, REPO_ROOT, envWithPath, pathWithLaunchers, pathWithoutLaunchers, section, ok, eq } from './harness.mjs';
import { noSqliteHooks } from './store-fixtures.mjs';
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
    preloaded: (preload, ...argv) => run(process.execPath, ['--import', preload, CLI, ...argv, '--root', state, '--repo', repo], env, root),
    settings: () => JSON.parse(readFileSync(fx.settingsPath, 'utf8')),
    store: () => JSON.parse(readFileSync(join(state, 'projects.json'), 'utf8')),
  };
  try {
    fn(fx);
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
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
    [['save', '--root', fx.state, '--repo', fx.repo, '--store', 'never'], /--store "never" is none of later \| preview/],
    [['check', '--root', fx.state, '--repo', fx.repo, '--store', 'later'], /unknown flag "--store" for check/],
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

const OFFER = 'aipg-store.offer';
const MARKER = 'aipg-store.mode';
const STORE_PHRASES = ['serves every repo that uses this root', 'A preview changes nothing',
  'the switch is a later step with no way back', 'move only a root whose state can be lost'];
const storeLineOf = (stdout) => stdout.split('\n').find((l) => l.startsWith('Question "State store"')) ?? '';
const saveRepoAnswers = (fx) => fx.save('--access', 'allow', '--policy', 'focused', '--delivery', 'stage');
const readyOf = (fx, field = '') => `ready ${fx.key} policy=focused delivery=stage${field}\n`;
const utcDay = () => new Date().toISOString().slice(0, 10);
const linkTo = (target, link) => symlinkSync(target, link, 'junction');
/** Whether `text` is `answer`, a space and the UTC date of a day from `before` to now, then a line feed. */
const offerHolds = (text, answer, before) => [`${answer} ${before}\n`, `${answer} ${utcDay()}\n`].includes(text);

section('a root with file state asks the store question once no other question is open, with its text and its options in order');
for (const [label, makeState] of [
  ['runs/', (state) => mkdirSync(join(state, 'runs'), { recursive: true })],
  ['plans/ alone', (state) => mkdirSync(join(state, 'plans'), { recursive: true })],
  ['backlog/ alone', (state) => mkdirSync(join(state, 'backlog'), { recursive: true })],
  ['a link named runs to a folder', (state) => {
    mkdirSync(state, { recursive: true });
    mkdirSync(join(state, '..', 'elsewhere'));
    linkTo(join(state, '..', 'elsewhere'), join(state, 'runs'));
  }],
]) {
  withFixture(USER, (fx) => {
    makeState(fx.state);
    eq(questionsOf(fx.check().stdout), 'Plugin access, Change policy, Delivery, Attribution',
      `${label}: while other questions are open, the store question waits`);
    eq(fx.save('--access', 'allow', '--delivery', 'stage').code, 0, `${label}: the save of two answers exits 0`);
    eq(questionsOf(fx.check().stdout), 'Change policy', `${label}: with the policy question open, the store question still waits`);
    const r = fx.save('--policy', 'focused');
    eq(r.code, 0, `${label}: the save of the last other answer exits 0 (${r.stderr.trim()})`);
    eq(questionsOf(r.stdout), 'State store', `${label}: ...and prints the store question as the one open question`);
    eq(optionsOf(r.stdout, 'store'), 'later preview', `${label}: its options are later, then preview`);
    const line = storeLineOf(r.stdout);
    ok(line.includes(fx.state) && STORE_PHRASES.every((p) => line.includes(p)),
      `${label}: its text names the root's absolute path and what the answer does: ${line}`);
    eq(questionsOf(fx.check().stdout), 'State store', `${label}: check asks it too`);
  });
}

section('a root whose runs is a file or a link to a missing folder holds no file state and asks no store question');
for (const [label, makeRuns] of [
  ['a file named runs', (state) => writeFileSync(join(state, 'runs'), 'x')],
  ['a link named runs to a missing folder', (state) => {
    mkdirSync(join(state, '..', 'gone'));
    linkTo(join(state, '..', 'gone'), join(state, 'runs'));
    rmSync(join(state, '..', 'gone'), { recursive: true });
  }],
]) {
  withFixture(USER, (fx) => {
    mkdirSync(fx.state);
    makeRuns(fx.state);
    eq(saveRepoAnswers(fx).stdout, readyOf(fx), `${label}: the save prints the ready line`);
  });
}

section('save --store writes the answer and the UTC date to the offer file, replaces it on a second save, and writes no other file');
withFixture(USER, (fx) => {
  const offerFile = join(fx.state, OFFER);
  const before = utcDay();
  mkdirSync(join(fx.state, 'runs'), { recursive: true });
  const later = fx.save('--store', 'later');
  eq(later.code, 0, `save --store later exits 0 (${later.stderr.trim()})`);
  ok(offerHolds(readFileSync(offerFile, 'utf8'), 'later', before), `the offer file holds later and the date: ${JSON.stringify(readFileSync(offerFile, 'utf8'))}`);
  eq(questionsOf(later.stdout), 'Plugin access, Change policy, Delivery, Attribution', '...and the save prints the repo questions');
  const preview = fx.save('--store', 'preview');
  eq(preview.code, 0, `a second save, of --store preview, exits 0 (${preview.stderr.trim()})`);
  ok(offerHolds(readFileSync(offerFile, 'utf8'), 'preview', before), `...and replaces the line: ${JSON.stringify(readFileSync(offerFile, 'utf8'))}`);
  ok(!existsSync(join(fx.state, 'projects.json')) && !existsSync(fx.settingsPath), 'neither save writes projects.json or the user settings');
});

section('save --store makes the root folder, and goes beside other answers');
withFixture(USER, (fx) => {
  const before = utcDay();
  const r = fx.save('--access', 'allow', '--policy', 'focused', '--delivery', 'stage', '--store', 'later');
  eq(r.code, 0, `save of every answer exits 0 (${r.stderr.trim()})`);
  ok(offerHolds(readFileSync(join(fx.state, OFFER), 'utf8'), 'later', before), 'the offer file holds the answer');
  eq(r.stdout, readyOf(fx), '...and the save prints the ready line');
});

section('the store question and the store=preview field follow the state of the root, row by row');
{
  const rows = [
    ['no marker, no offer file, no file state', () => {}, readyOf],
    ['no marker, an offer file of preview', (state) => writeFileSync(join(state, OFFER), 'preview 2026-12-01\n'),
      (fx) => readyOf(fx, ' store=preview')],
    ['no marker, an offer file of preview with no date and file state', (state) => {
      mkdirSync(join(state, 'runs'));
      writeFileSync(join(state, OFFER), 'preview');
    }, (fx) => readyOf(fx, ' store=preview')],
    ['no marker, an offer file of later and file state', (state) => {
      mkdirSync(join(state, 'runs'));
      writeFileSync(join(state, OFFER), 'later 2026-12-01\n');
    }, readyOf],
    ['no marker, an offer file of previewing', (state) => writeFileSync(join(state, OFFER), 'previewing 2026-12-01\n'), readyOf],
    ['no marker, an empty offer file and file state', (state) => {
      mkdirSync(join(state, 'runs'));
      writeFileSync(join(state, OFFER), '');
    }, readyOf],
    ['the marker, an offer file of preview and file state', (state) => {
      mkdirSync(join(state, 'runs'));
      writeFileSync(join(state, MARKER), `${'0'.repeat(64)}\n`);
      writeFileSync(join(state, OFFER), 'preview 2026-12-01\n');
    }, readyOf],
    ['the marker and file state, with no offer file', (state) => {
      mkdirSync(join(state, 'runs'));
      writeFileSync(join(state, MARKER), `${'0'.repeat(64)}\n`);
    }, readyOf],
  ];
  for (const [label, makeRoot, expected] of rows) {
    withFixture(USER, (fx) => {
      mkdirSync(fx.state);
      makeRoot(fx.state);
      eq(saveRepoAnswers(fx).stdout, expected(fx), `${label}: the save prints the exact ready line`);
      eq(fx.check().stdout, expected(fx), `${label}: ...and so does check`);
    });
  }
}

section('a saved answer closes the store question, removing the offer file asks again, and a folder at the marker or offer name counts as none');
withFixture(USER, (fx) => {
  mkdirSync(join(fx.state, 'runs'), { recursive: true });
  eq(saveRepoAnswers(fx).code, 0, 'the save of the repo answers exits 0');
  eq(fx.save('--store', 'later').stdout, readyOf(fx), 'save --store later prints the ready line with no field');
  rmSync(join(fx.state, OFFER));
  eq(questionsOf(fx.check().stdout), 'State store', 'with the offer file removed, check asks again');
  eq(fx.save('--store', 'preview').stdout, readyOf(fx, ' store=preview'), 'save --store preview prints the ready line with the field');
  rmSync(join(fx.state, OFFER));
  mkdirSync(join(fx.state, OFFER));
  eq(questionsOf(fx.check().stdout), 'State store', 'a folder at the offer file\'s name is no saved answer');
  rmSync(join(fx.state, OFFER), { recursive: true });
  mkdirSync(join(fx.state, MARKER));
  eq(questionsOf(fx.check().stdout), 'State store', 'a folder at the marker\'s name is no marker');
});

section('check and save load no node:sqlite on a root with file state');
withFixture(USER, (fx) => {
  mkdirSync(join(fx.state, 'runs'), { recursive: true });
  const hooks = noSqliteHooks(fx.root);
  eq(saveRepoAnswers(fx).code, 0, 'the save of the repo answers exits 0');
  const asked = fx.preloaded(hooks, 'check');
  eq(asked.code, 0, `check with node:sqlite blocked exits 0 (${asked.stderr.trim()})`);
  eq(questionsOf(asked.stdout), 'State store', '...and prints the store question');
  const saved = fx.preloaded(hooks, 'save', '--store', 'later');
  eq(saved.code, 0, `save --store later with node:sqlite blocked exits 0 (${saved.stderr.trim()})`);
  eq(saved.stdout, readyOf(fx), '...and prints the ready line');
});

section('on a Node that cannot open a store, a root with file state asks no store question, and an offer file of preview adds no field');
withFixture(USER, (fx) => {
  mkdirSync(join(fx.state, 'runs'), { recursive: true });
  const pose = join(fx.root, 'node-23.mjs');
  writeFileSync(pose, "Object.defineProperty(process.versions, 'node', { value: '23.3.0' });\n");
  eq(saveRepoAnswers(fx).code, 0, 'the save of the repo answers exits 0');
  const r = fx.preloaded(pathToFileURL(pose).href, 'check');
  eq(r.code, 0, `check posed as Node 23.3.0 exits 0 (${r.stderr.trim()})`);
  eq(r.stdout, readyOf(fx), '...and prints the ready line with no store question');
  writeFileSync(join(fx.state, OFFER), 'preview 2026-12-01\n');
  const offered = fx.preloaded(pathToFileURL(pose).href, 'check');
  eq(offered.code, 0, `check posed as Node 23.3.0 with an offer file of preview exits 0 (${offered.stderr.trim()})`);
  eq(offered.stdout, readyOf(fx), '...and prints the ready line with no store=preview field, since store-admin.mjs stops on that Node');
});

section('save --store names a folder at the offer file\'s name, a failed write leaves no temporary file, and a link loop names its path');
withFixture(USER, (fx) => {
  const offerFile = join(fx.state, OFFER);
  const tempsOf = () => readdirSync(fx.state).filter((name) => name.endsWith('.tmp'));
  const failRename = join(fx.root, 'fail-rename.mjs');
  writeFileSync(failRename, [
    "import fs from 'node:fs';",
    "import { syncBuiltinESMExports } from 'node:module';",
    'const rename = fs.renameSync;',
    "fs.renameSync = (from, to) => { if (String(to).endsWith('aipg-store.offer')) throw new Error('EIO: injected'); return rename(from, to); };",
    'syncBuiltinESMExports();',
    '',
  ].join('\n'));
  mkdirSync(offerFile, { recursive: true });
  const folder = fx.save('--store', 'later');
  eq(folder.code, 1, 'save --store later onto a folder at the offer file\'s name exits 1');
  ok(folder.stderr.includes(`cannot write ${offerFile}: a folder sits at that name`), `...and names the folder: ${folder.stderr.trim()}`);
  ok(statSync(offerFile).isDirectory() && tempsOf().length === 0, '...keeps the folder and leaves no temporary file');
  rmSync(offerFile, { recursive: true });
  const failed = fx.preloaded(pathToFileURL(failRename).href, 'save', '--store', 'later');
  eq(failed.code, 1, 'save --store later whose rename fails exits 1');
  ok(failed.stderr.includes(`cannot write ${offerFile}: EIO: injected`), `...and names the file and the cause: ${failed.stderr.trim()}`);
  ok(!existsSync(offerFile) && tempsOf().length === 0, '...and leaves neither the offer file nor a temporary file');
  linkTo(join(fx.state, 'runs'), join(fx.state, 'runs'));
  const loop = fx.check();
  eq(loop.code, 1, 'check on a root whose runs is a link to itself exits 1');
  ok(loop.stderr.includes(`cannot read ${join(fx.state, 'runs')}: ELOOP`), `...and names the path and the cause: ${loop.stderr.trim()}`);
});
