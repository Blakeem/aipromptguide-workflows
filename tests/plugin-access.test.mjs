// tools/plugin-access.mjs: the Read rule that lets an installed plugin's skills launch its engines, and the
// command rules of the agent tools' launchers.
//
// The rule spellings `~/...` and `//c/...` were measured against the Workflow tool's scriptPath check
// (Claude Code 2.1.285). What matters here is that each install layout gets the right folder, and that
// grant never damages the user's settings file.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync, lstatSync,
  symlinkSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { COMMAND_RULES, REPO_ROOT, envWithPath, pathWithLaunchers, pathWithoutLaunchers, section, ok, eq } from './harness.mjs';
import * as access from '../tools/plugin-access.mjs';
import { grantDir, orphanRefusal, ruleFor, withRule } from '../tools/plugin-access.mjs';
import { foldsCase } from '../tools/trash.mjs';

const CLI = join(REPO_ROOT, 'tools/plugin-access.mjs');
// The gate's session may hold an enabled plugin's bin/ folder, so each case names the launchers it puts on the path.
const CLEAN_PATH = pathWithoutLaunchers();
const LAUNCHERS_PATH = pathWithLaunchers();

/** The CLI at `script` under the path `pathText` with its settings in `configDir`: `{ stdout, stderr, code }`, never throwing. */
function cliWith(pathText, script, configDir, ...argv) {
  try {
    const stdout = execFileSync(process.execPath, [script, ...argv],
      { encoding: 'utf8', stdio: 'pipe', env: envWithPath({ ...process.env, CLAUDE_CONFIG_DIR: configDir }, pathText) });
    return { stdout, stderr: '', code: 0 };
  } catch (e) {
    return { stdout: String(e.stdout || ''), stderr: String(e.stderr || ''), code: e.status ?? 1 };
  }
}

const cliAt = (script, configDir, ...argv) => cliWith(CLEAN_PATH, script, configDir, ...argv);
const cli = (configDir, ...argv) => cliAt(CLI, configDir, ...argv);

/** The message from a call that should throw, or '' if it wrongly succeeded. */
function failsWith(fn) {
  try {
    fn();
    return '';
  } catch (e) { return e.message; }
}

/** symlinkSync, or false with a logged note when the host lacks the symlink privilege (EPERM on Windows). */
function linked(target, path) {
  try {
    symlinkSync(target, path, 'file');
    return true;
  } catch (e) {
    if (e.code !== 'EPERM') throw e;
    console.log('      note: symlinkSync raised EPERM (no symlink privilege), linked-settings case skipped');
    return false;
  }
}

section('a cache install grants the plugin folder above the version, so updates keep the rule');
eq(grantDir('C:/Users/b/.claude/plugins/cache/aipromptguide/aipg/976fbab91d86', 'aipg'),
  'C:/Users/b/.claude/plugins/cache/aipromptguide/aipg', 'the version folder is dropped');
eq(grantDir('E:/aipromptguide-workflows', 'aipg'), 'E:/aipromptguide-workflows',
  'a directory-marketplace or checkout install grants its own root');

section('the rule is spelled the way the permission matcher reads it');
eq(ruleFor('C:\\Users\\b\\.claude\\plugins\\cache\\aipromptguide\\aipg', 'C:\\Users\\b'),
  'Read(~/.claude/plugins/cache/aipromptguide/aipg/**)', 'under home: ~/ with forward slashes');
eq(ruleFor('c:\\users\\B\\x', 'C:\\Users\\b'), 'Read(~/x/**)', 'a Windows home matches case-insensitively');
eq(ruleFor('E:\\aipromptguide-workflows\\', 'C:\\Users\\b'), 'Read(//e/aipromptguide-workflows/**)',
  'another drive: //<letter>/..., trailing separator dropped');
eq(ruleFor('/home/b/aipg', '/home/b'), 'Read(~/aipg/**)', 'POSIX under home');
eq(ruleFor('/srv/aipg', '/home/b'), 'Read(//srv/aipg/**)', 'POSIX outside home: // absolute');
eq(ruleFor('/home/B/aipg', '/home/b'), 'Read(//home/B/aipg/**)', 'a POSIX home matches case-sensitively');
ok(/network path/.test(failsWith(() => ruleFor('\\\\server\\share\\aipg', 'C:\\Users\\b'))),
  'a network root fails loud: the Workflow tool refuses network scriptPaths anyway');

section('withRule adds the rule once and keeps everything else');
{
  const before = { model: 'opus', permissions: { defaultMode: 'auto', allow: ['Bash(ls:*)'] } };
  const { settings, present } = withRule(before, 'Read(~/p/**)');
  ok(!present, 'reported as newly added');
  eq(JSON.stringify(settings), JSON.stringify({ model: 'opus', permissions: { defaultMode: 'auto', allow: ['Bash(ls:*)', 'Read(~/p/**)'] } }),
    'appended after the existing rules, other keys intact');
  eq(before.permissions.allow.length, 1, 'the input object is not mutated');
  const again = withRule(settings, 'Read(~/p/**)');
  ok(again.present && again.settings === settings, 'a present rule is a no-op');
  eq(JSON.stringify(withRule({}, 'Read(~/p/**)').settings), '{"permissions":{"allow":["Read(~/p/**)"]}}',
    'an empty settings object gains permissions.allow');
  ok(/not an array/.test(failsWith(() => withRule({ permissions: { allow: 'x' } }, 'r'))), 'a non-array allow fails loud');
  ok(/not an array/.test(failsWith(() => withRule({ permissions: { allow: null } }, 'r'))),
    'a null allow fails loud rather than becoming [rule]');
  ok(/JSON object/.test(failsWith(() => withRule([], 'r'))), 'a non-object settings file fails loud');
  ok(/permissions in the settings file/.test(failsWith(() => withRule({ permissions: ['x'] }, 'r'))),
    'a non-object permissions fails loud');
}

section('the CLI checks, grants once, and never damages the settings file');
{
  const configDir = mkdtempSync(join(tmpdir(), 'aipg-access-'));
  const settingsPath = join(configDir, 'settings.json');
  const rule = ruleFor(grantDir(REPO_ROOT, 'aipg'), homedir());
  try {
    const missing = cli(configDir, 'check');
    eq(missing.code, 0, 'check exits 0 when the rule is missing');
    eq(missing.stdout, `missing ${rule} in ${settingsPath}\n`, 'and says missing, with the exact rule');
    ok(!existsSync(settingsPath), 'check writes nothing');

    writeFileSync(settingsPath, '{\n  "model": "opus",\n  "permissions": {\n    "defaultMode": "auto"\n  }\n}\n');
    const granted = cli(configDir, 'grant');
    eq(granted.stdout, `granted ${rule} in ${settingsPath} (added)\n`, 'grant adds the rule');
    eq(readFileSync(settingsPath, 'utf8'),
      `{\n  "model": "opus",\n  "permissions": {\n    "defaultMode": "auto",\n    "allow": [\n      ${JSON.stringify(rule)}\n    ]\n  }\n}\n`,
      'the file keeps its keys and two-space LF format');

    const regrant = cli(configDir, 'grant');
    eq(regrant.stdout, `granted ${rule} in ${settingsPath}\n`, 'a second grant reports it present');
    eq(JSON.parse(readFileSync(settingsPath, 'utf8')).permissions.allow.length, 1, 'and adds no duplicate');
    eq(cli(configDir, 'check').stdout, `granted ${rule} in ${settingsPath}\n`, 'check now says granted');

    writeFileSync(settingsPath, '{ "model": ');
    const broken = cli(configDir, 'grant');
    ok(broken.code === 1 && /not valid JSON/.test(broken.stderr), `invalid JSON exits 1 naming the file: ${broken.stderr.trim()}`);
    eq(readFileSync(settingsPath, 'utf8'), '{ "model": ', 'and leaves the file byte-identical');

    for (const argv of [[], ['nope'], ['check', 'extra']]) {
      const bad = cli(configDir, ...argv);
      ok(bad.code === 1 && /usage:/.test(bad.stderr), `argv ${JSON.stringify(argv)} exits 1 with usage`);
    }
  } finally {
    rmSync(configDir, { recursive: true, force: true });
  }
}

section('grant writes through a linked settings file, so a dotfiles link keeps the rule');
{
  const linkRoot = mkdtempSync(join(tmpdir(), 'aipg-access-link-'));
  const configDir = join(linkRoot, 'config');
  const dotfile = join(linkRoot, 'dot', 'settings.json');
  const settingsPath = join(configDir, 'settings.json');
  const rule = ruleFor(grantDir(REPO_ROOT, 'aipg'), homedir());
  try {
    mkdirSync(join(linkRoot, 'dot'));
    mkdirSync(configDir);
    writeFileSync(dotfile, '{"model":"opus"}\n');
    if (linked(dotfile, settingsPath)) {
      eq(cli(configDir, 'grant').code, 0, 'grant through the link exits 0');
      ok(lstatSync(settingsPath).isSymbolicLink(), 'the settings link is still a link');
      ok(JSON.parse(readFileSync(dotfile, 'utf8')).permissions?.allow?.includes(rule) === true,
        'the dotfile holds the rule');
    }
  } finally {
    rmSync(linkRoot, { recursive: true, force: true });
  }
}

section('grant refuses a dangling settings link, so the link survives for the dotfiles checkout');
{
  const linkRoot = mkdtempSync(join(tmpdir(), 'aipg-access-dangling-'));
  const configDir = join(linkRoot, 'config');
  const settingsPath = join(configDir, 'settings.json');
  try {
    mkdirSync(configDir);
    if (linked(join(linkRoot, 'dot', 'settings.json'), settingsPath)) {
      const refused = cli(configDir, 'grant');
      ok(refused.code === 1 && /which does not exist\. Nothing was written\./.test(refused.stderr),
        `grant through a dangling link exits 1 naming it: ${refused.stderr.trim()}`);
      ok(lstatSync(settingsPath).isSymbolicLink(), 'the dangling link is still a link');
      ok(!existsSync(join(linkRoot, 'dot')), 'no dotfiles folder is invented');
    }
  } finally {
    rmSync(linkRoot, { recursive: true, force: true });
  }
}

section('a plugin path through a link grants both the invoked spelling and the resolved folder');
{
  // Node realpaths the main module, so import.meta.url alone names only the link's target.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aipg-access-root-')));
  const real = join(dir, 'real');
  const link = join(dir, 'link');
  const configDir = join(dir, 'config');
  let isLinked = false;
  try {
    mkdirSync(join(real, 'tools'), { recursive: true });
    mkdirSync(join(real, '.claude-plugin'));
    mkdirSync(configDir);
    for (const name of ['plugin-access.mjs', 'trash.mjs']) copyFileSync(join(REPO_ROOT, 'tools', name), join(real, 'tools', name));
    copyFileSync(join(REPO_ROOT, '.claude-plugin', 'plugin.json'), join(real, '.claude-plugin', 'plugin.json'));
    try {
      symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir');
      isLinked = true;
    } catch { isLinked = false; }

    if (isLinked) {
      const script = join(link, 'tools', 'plugin-access.mjs');
      const settingsPath = join(configDir, 'settings.json');
      const rules = [ruleFor(grantDir(link, 'aipg'), homedir()), ruleFor(grantDir(real, 'aipg'), homedir())];
      eq(cliAt(script, configDir, 'grant').stdout, `granted ${rules.join(' ')} in ${settingsPath} (added)
`,
        'grant through the link adds both rules in one write');
      eq(JSON.stringify(JSON.parse(readFileSync(settingsPath, 'utf8')).permissions.allow), JSON.stringify(rules),
        'permissions.allow holds exactly the link rule and the resolved rule');
      eq(cliAt(script, configDir, 'check').stdout, `granted ${rules.join(' ')} in ${settingsPath}
`,
        'a second check through the link says granted');
    } else {
      ok(true, 'skipped: this machine cannot create a link');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

section('an orphaned plugin copy refuses with the installed sibling named, and writes nothing');
{
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aipg-orphan-')));
  const configDir = join(dir, 'config');
  const cache = join(dir, 'aipg');
  const version = (name, { orphan = false, manifest = true } = {}) => {
    const root = join(cache, name);
    mkdirSync(join(root, '.claude-plugin'), { recursive: true });
    cpSync(join(REPO_ROOT, 'tools'), join(root, 'tools'), { recursive: true, filter: (src) => basename(src) !== '.cache' });
    if (manifest) copyFileSync(join(REPO_ROOT, '.claude-plugin', 'plugin.json'), join(root, '.claude-plugin', 'plugin.json'));
    if (orphan) writeFileSync(join(root, '.orphaned_at'), '1');
    return root;
  };
  try {
    mkdirSync(configDir);
    const old = version('1.0.0', { orphan: true });
    eq(orphanRefusal(REPO_ROOT), null, 'a folder with no marker returns null');

    const alone = orphanRefusal(old);
    ok(alone.includes('${CLAUDE_PLUGIN_ROOT}') && alone.includes('new Claude Code session') && alone.includes('No installed copy was found')
      && alone.includes('Install or update the plugin'),
      'with no installed sibling the text says to install or update, and names ${CLAUDE_PLUGIN_ROOT} and a new session');

    const fresh = version('1.1.0');
    version('0.9.0', { manifest: false });
    version('0.8.0', { orphan: true });
    const named = orphanRefusal(old);
    ok(named.includes(old) && named.includes(`load ${fresh}`) && named.includes(`by hand runs from ${fresh}`),
      'with one installed sibling the text names both folders and leads with the restart');
    ok(named.indexOf('Restart Claude Code') < named.indexOf('by hand'), 'and the restart comes before the hand-run remedy');
    ok(!named.includes('0.9.0') && !named.includes('0.8.0') && !named.includes('${CLAUDE_PLUGIN_ROOT}'),
      'a sibling with no manifest or with a marker is not named');
    ok(named.includes('no longer the installed version') && !named.includes('—'),
      'the text says the copy is replaced and holds no em dash');

    version('1.2.0');
    ok(orphanRefusal(old).includes('new Claude Code session') && !orphanRefusal(old).includes(fresh),
      'with two installed siblings the text names ${CLAUDE_PLUGIN_ROOT} and a new session');

    const script = join(old, 'tools', 'plugin-access.mjs');
    for (const verb of ['check', 'grant']) {
      const r = cliAt(script, configDir, verb);
      eq(r.code, 1, `${verb} from the orphaned copy exits 1`);
      ok(r.stderr.startsWith('plugin-access: ') && r.stderr.includes(old), `and ${verb} prints the refusal on stderr`);
    }
    eq(existsSync(join(configDir, 'settings.json')), false, 'and neither wrote the user settings');
    eq(cliAt(join(fresh, 'tools', 'plugin-access.mjs'), configDir, 'check').code, 0, 'a copy with no marker still checks as before');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

section('launchersOnPath is true only when the first folder on the path with aipg-plan-block is <plugin root>/bin with every launcher');
{
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aipg-launchers-')));
  const launchers = access.LAUNCHERS ?? [];
  /** A plugin root under `dir` whose bin/ folder holds the launchers named `commands`. */
  const pluginWith = (name, commands) => {
    const root = join(dir, name);
    mkdirSync(join(root, 'bin'), { recursive: true });
    for (const command of commands) writeFileSync(join(root, 'bin', command), '#!/bin/sh\n');
    return root;
  };
  /** launchersOnPath of `root` under `env`, or `threw: <message>` when it throws. */
  const onPath = (root, env) => {
    try {
      return access.launchersOnPath?.(root, env);
    } catch (e) { return `threw: ${e.message}`; }
  };
  const path = (...dirs) => dirs.join(delimiter);
  try {
    eq(launchers.map((l) => `${l.tool}=${l.command}`).join(','),
      'plan-block.mjs=aipg-plan-block,plan-entry.mjs=aipg-plan-entry,risk-check.mjs=aipg-risk-check,plan-pull.mjs=aipg-plan-pull,plan-save.mjs=aipg-plan-save',
      'LAUNCHERS names the five agent tools and their commands');
    ok(Object.isFrozen(launchers) && launchers.every((l) => Object.isFrozen(l)), 'and the list and each entry are frozen');

    const commands = launchers.map((l) => l.command);
    const plugin = pluginWith('plugin', commands);
    const bin = join(plugin, 'bin');
    const other = join(pluginWith('other', commands.slice(0, 1)), 'bin');
    const missing = join(dir, 'missing');
    eq(onPath(plugin, { PATH: path(bin, other) }), true, `its bin/ first on the path, holding all ${commands.length} launchers, gives true`);
    eq(onPath(plugin, { PATH: path(other, bin) }), false, 'another folder with aipg-plan-block earlier on the path gives false');
    const partial = pluginWith('partial', commands.slice(0, -1));
    eq(onPath(partial, { PATH: join(partial, 'bin') }), false, 'a bin/ with one launcher missing gives false');
    eq(onPath(plugin, {}), false, 'no path key gives false');
    eq(onPath(plugin, { PATH: '' }), false, 'an empty path gives false');
    eq(onPath(plugin, { PATH: path(missing, bin) }), true, 'an entry that does not exist before the right one is passed over');
    eq(onPath(missing, { PATH: bin }), false, 'a plugin root that does not exist gives false and throws nothing');
    const startDir = process.cwd();
    try {
      process.chdir(bin);
      eq(onPath(plugin, { PATH: path('', other) }), true, 'an empty path entry names the working folder');
    } finally {
      process.chdir(startDir);
    }

    const link = join(dir, 'link');
    let isLinked = false;
    try {
      symlinkSync(plugin, link, process.platform === 'win32' ? 'junction' : 'dir');
      isLinked = true;
    } catch { isLinked = false; }
    if (isLinked) {
      eq(onPath(link, { PATH: bin }), true, 'the plugin root reached through a link matches its real bin/');
      eq(onPath(plugin, { PATH: join(link, 'bin') }), true, 'and a path entry through the link matches too');
    } else {
      ok(true, 'skipped: this machine cannot create a link');
    }

    if (foldsCase(process.platform)) {
      eq(onPath(plugin, { PATH: bin.toUpperCase() }), true, 'the entry in another letter case matches where the platform folds case');
    }
    if (process.platform === 'win32') {
      eq(onPath(plugin, { Path: bin }), true, 'on Windows an environment whose only path key is Path is read');
      eq(onPath(plugin, { Path: bin, PATH: other }), false, 'and of two path keys the one that sorts first, PATH, is read');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

section('with the launchers on the path, the rules add each launcher\'s command rule after the Read rule');
{
  const configDir = mkdtempSync(join(tmpdir(), 'aipg-access-commands-'));
  const settingsPath = join(configDir, 'settings.json');
  const readRule = ruleFor(grantDir(REPO_ROOT, 'aipg'), homedir());
  const every = [readRule, ...COMMAND_RULES];
  const onPath = (...argv) => cliWith(LAUNCHERS_PATH, CLI, configDir, ...argv);
  const allow = () => JSON.parse(readFileSync(settingsPath, 'utf8')).permissions.allow;
  try {
    eq(onPath('check').stdout, `missing ${every.join(' ')} in ${settingsPath}\n`,
      'check on empty settings names the Read rule and the five command rules');
    eq(onPath('grant').stdout, `granted ${every.join(' ')} in ${settingsPath} (added)\n`, 'grant adds and names them');
    eq(JSON.stringify(allow()), JSON.stringify(every), 'in the order of the Read rule, then LAUNCHERS');
    eq(onPath('grant').stdout, `granted ${every.join(' ')} in ${settingsPath}\n`, 'a second grant reports every rule present');
    eq(allow().length, every.length, 'and adds nothing');

    writeFileSync(settingsPath, `${JSON.stringify({ permissions: { allow: [readRule] } })}\n`);
    eq(onPath('check').stdout, `missing ${COMMAND_RULES.join(' ')} in ${settingsPath}\n`,
      'settings that hold only the Read rule miss the five command rules alone');
    eq(onPath('grant').stdout, `granted ${COMMAND_RULES.join(' ')} in ${settingsPath} (added)\n`, 'grant names only the rules it added');
    eq(JSON.stringify(allow()), JSON.stringify(every), 'and appends them after the Read rule');
    eq(cli(configDir, 'check').stdout, `granted ${readRule} in ${settingsPath}\n`,
      'without the launchers on the path check names the Read rule alone');
  } finally {
    rmSync(configDir, { recursive: true, force: true });
  }
}

section('accessState reports the missing rules and whether every command rule is present');
{
  const configDir = mkdtempSync(join(tmpdir(), 'aipg-access-state-'));
  const savedConfig = process.env.CLAUDE_CONFIG_DIR;
  const readRule = ruleFor(grantDir(REPO_ROOT, 'aipg'), homedir());
  /** The fields of accessState under the path `pathText` with `allow` saved, or `threw: <message>`. */
  const stateWith = (pathText, allow) => {
    writeFileSync(join(configDir, 'settings.json'), JSON.stringify({ permissions: { allow } }));
    try {
      const s = access.accessState(CLI, { PATH: pathText });
      return JSON.stringify({ rules: s.rules, missing: s.missing, present: s.present, readPresent: s.readPresent,
        commandPresent: s.commandPresent, granted: s.granted?.permissions?.allow });
    } catch (e) { return `threw: ${e.message}`; }
  };
  const fields = (rules, missing, present, readPresent, commandPresent, granted) =>
    JSON.stringify({ rules, missing, present, readPresent, commandPresent, granted });
  try {
    process.env.CLAUDE_CONFIG_DIR = configDir;
    const every = [readRule, ...COMMAND_RULES];
    eq(stateWith(LAUNCHERS_PATH, []), fields(every, every, false, false, false, every),
      'empty settings miss every rule, a Read rule and a command rule among them');
    eq(stateWith(LAUNCHERS_PATH, [readRule]), fields(every, COMMAND_RULES, false, true, false, every),
      'the Read rule alone misses the command rules, and granted holds every rule');
    eq(stateWith(LAUNCHERS_PATH, COMMAND_RULES), fields(every, [readRule], false, false, true, [...COMMAND_RULES, readRule]),
      'the command rules alone miss the Read rule, and every command rule is present');
    eq(stateWith(LAUNCHERS_PATH, every), fields(every, [], true, true, true, every),
      'settings that hold every rule miss none, and every rule is present');
    const older = COMMAND_RULES.filter((rule) => rule !== 'Bash(aipg-plan-save:*)');
    eq(stateWith(LAUNCHERS_PATH, [readRule, ...older]), fields(every, ['Bash(aipg-plan-save:*)'], false, true, false, [readRule, ...older, 'Bash(aipg-plan-save:*)']),
      'settings that hold the Read rule and the four older command rules miss the plan-save rule alone');
    eq(stateWith(CLEAN_PATH, []), fields([readRule], [readRule], false, false, true, [readRule]),
      'without the launchers on the path the rules are the Read rule');
  } finally {
    if (savedConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = savedConfig;
    rmSync(configDir, { recursive: true, force: true });
  }
}
