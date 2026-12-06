// tools/plugin-access.mjs: the Read allow rule that lets the Workflow tool launch this plugin's engines,
// plus a second rule for the resolved folder when the plugin path goes through a link, and, when the
// launchers are on the path, the `Bash(<command>:*)` rule of each agent tool's launcher.
//
// The Workflow tool takes a scriptPath only when the session may already read it, and an installed
// plugin's folder sits outside every project. A plugin cannot grant itself access, so each skill runs
// `check` first and, after the user agrees, `grant`, except the develop and debug skills, whose `onboard.mjs`
// asks through `accessState` and writes through `writeSettings`. Claude Code reloads settings live, so the next
// launch in the same session passes. No rule names the version folder, so a plugin update needs no new rule.
//
//   node tools/plugin-access.mjs check    # "granted <rules> in <settings>" or "missing <missing> in <settings>"
//   node tools/plugin-access.mjs grant    # adds the missing rules and names them, a no-op when none is missing
//
// A copy whose folder holds `.orphaned_at` is a replaced plugin version, so `accessState` throws `orphanRefusal`'s
// text and the verbs above exit 1 without a write.
//
// The user settings are <$CLAUDE_CONFIG_DIR or ~/.claude>/settings.json. Ordinary Node: `node --check` applies.
//
// It also holds the launch-arg rules `blockToolPath`, `LAUNCHERS`, `launchersOnPath` and `toolForm`, so that
// `plan-edit.mjs args` and `plan-edit.mjs refine` print `blockTool` and `toolForm` from one copy.

import {
  chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync,
  statSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { foldsCase } from './trash.mjs';

const USAGE = 'usage: node tools/plugin-access.mjs check|grant';
const VERBS = ['check', 'grant'];
const ORPHAN_MARKER = '.orphaned_at';
// The plugin folder that holds this file's tools/ folder, so a tool beside this file finds its own plugin root here.
export const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const DRIVE_RE = /^([A-Za-z]):\//;

const toPosix = (p) => p.replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
export const isJsonObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// The agent tools and their launchers in bin/, which Claude Code puts on the Bash tool's path for an enabled plugin.
export const LAUNCHERS = Object.freeze(['plan-block', 'plan-entry', 'risk-check', 'plan-pull', 'plan-save']
  .map((name) => Object.freeze({ tool: `${name}.mjs`, command: `aipg-${name}` })));
const LAUNCHER_DIR = 'bin';
// The launcher whose first folder on the path decides the form, since every run's agents call plan-block.mjs.
const PROBE_COMMAND = LAUNCHERS[0].command;

/**
 * The plan-block.mjs a launch names, spelled as the caller ran the tool `invokedScript`. A link to that FILE leaves no
 * plan-block.mjs beside that spelling, so the path then falls back to the folder this module's import resolved from.
 */
export function blockToolPath(invokedScript) {
  const invokedDir = dirname(resolve(invokedScript));
  const toolDir = existsSync(join(invokedDir, 'plan-block.mjs')) ? invokedDir : dirname(fileURLToPath(import.meta.url));
  return join(toolDir, 'plan-block.mjs').replace(/\\/g, '/');
}

/** The path text of `env`. On Windows a key matches in any case, and Node passes a child the key that sorts first. */
function pathText(env, platform) {
  if (platform !== 'win32') return env.PATH;
  const [key] = Object.keys(env).filter((name) => name.toUpperCase() === 'PATH').sort();
  return key === undefined ? undefined : env[key];
}

const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

/**
 * Whether a shell started with `env` runs the launchers of `pluginRoot` as bare commands: the first folder on the path
 * that holds `aipg-plan-block` is `<pluginRoot>/bin` after links, and it holds every launcher. Never throws.
 */
export function launchersOnPath(pluginRoot, env = process.env) {
  // Input
  const fold = foldsCase(process.platform) ? (p) => p.toLowerCase() : (p) => p;
  let text = null;
  let found = null;

  // Process
  try {
    text = pathText(env ?? {}, process.platform);
    if (typeof text !== 'string' || !text) return false;
    // An empty entry names the working folder to a POSIX shell.
    found = text.split(delimiter).map((dir) => dir || '.').find((dir) => isFile(join(dir, PROBE_COMMAND)));
    if (!found) return false;
    const sameFolder = fold(realpathSync(found)) === fold(realpathSync(join(pluginRoot, LAUNCHER_DIR)));

    // Output
    return sameFolder && LAUNCHERS.every(({ command }) => isFile(join(found, command)));
  } catch { return false; }
}

/** `command` when a shell started with `env` runs the launchers of `pluginRoot` as bare commands, else `path`. */
export const toolForm = (pluginRoot, env = process.env) => (launchersOnPath(pluginRoot, env) ? 'command' : 'path');

/** The allow rule of a launcher command, which names no folder, so it holds across plugin updates. */
const commandRule = (command) => `Bash(${command}:*)`;

/** The folder to grant. A cache install sits at <cache>/<marketplace>/<plugin>/<version>, and the
 *  version folder changes on every update, so the rule covers the plugin folder above it. */
export function grantDir(root, pluginName) {
  const parent = dirname(root);
  return basename(parent) === pluginName ? parent : root;
}

/** The permission-rule spelling of an absolute folder, measured on Windows: `~/` under home, else
 *  `//c/...` for a drive letter and `//...` for a POSIX root. */
export function ruleFor(dir, home) {
  // Input
  const folder = toPosix(dir);
  const homeFolder = toPosix(home);
  const windows = DRIVE_RE.test(folder);
  const fold = (p) => (windows ? p.toLowerCase() : p);
  let spelled = null;

  // Process
  if (folder.startsWith('//')) {
    throw new Error(`${dir} is a network path, and the Workflow tool refuses network scriptPaths`);
  }
  if (fold(folder).startsWith(`${fold(homeFolder)}/`)) spelled = `~/${folder.slice(homeFolder.length + 1)}`;
  else if (windows) spelled = folder.replace(DRIVE_RE, (_, letter) => `//${letter.toLowerCase()}/`);
  else spelled = `/${folder}`;

  // Output
  return `Read(${spelled}/**)`;
}

/** The settings with `rule` in permissions.allow, and whether it was already there. Never mutates. */
export function withRule(settings, rule) {
  // Input
  if (!isJsonObject(settings)) throw new Error('the settings file does not hold a JSON object');
  if (settings.permissions !== undefined && !isJsonObject(settings.permissions)) {
    throw new Error('permissions in the settings file is not a JSON object');
  }
  const permissions = settings.permissions ?? {};
  if (permissions.allow !== undefined && !Array.isArray(permissions.allow)) {
    throw new Error('permissions.allow in the settings file is not an array');
  }
  const allow = permissions.allow ?? [];

  // Process
  if (allow.includes(rule)) return { settings, present: true };

  // Output
  return { settings: { ...settings, permissions: { ...permissions, allow: [...allow, rule] } }, present: false };
}

/** The installed copies beside an orphaned plugin folder: the sibling folders that hold a plugin manifest and no marker. */
function installedSiblings(orphanRoot) {
  // Input
  const cache = dirname(orphanRoot);
  let names = [];

  // Process
  try {
    names = readdirSync(cache);
  } catch { return []; }

  // Output
  return names.map((name) => join(cache, name))
    .filter((dir) => existsSync(join(dir, '.claude-plugin', 'plugin.json')) && !existsSync(join(dir, ORPHAN_MARKER)));
}

/** Null when the plugin folder `pluginRoot` holds no `.orphaned_at` file. Otherwise the refusal text, which names the
 *  folder and, when exactly one installed sibling exists, that copy to run from. */
export function orphanRefusal(pluginRoot) {
  // Input
  if (!existsSync(join(pluginRoot, ORPHAN_MARKER))) return null;
  const siblings = installedSiblings(pluginRoot);

  // Output
  const runFromRoot = 'run the tool from the folder ${CLAUDE_PLUGIN_ROOT} names';
  const newSession = `${runFromRoot} in a new Claude Code session`;
  let remedy = `Restart Claude Code to start a new Claude Code session, then ${runFromRoot}.`;
  if (siblings.length === 0) remedy = `No installed copy was found beside it. Install or update the plugin, then ${newSession}.`;
  if (siblings.length === 1) remedy = `Restart Claude Code so the session's skills load ${siblings[0]}. A tool run by hand runs from ${siblings[0]}.`;
  return `${pluginRoot} is an orphaned plugin copy. Claude Code deletes an orphaned plugin version, and this copy is no `
    + `longer the installed version. ${remedy} Nothing was written.`;
}

/** The host config folder: $CLAUDE_CONFIG_DIR, else ~/.claude. */
export const defaultConfigDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');

/** The user settings file: <$CLAUDE_CONFIG_DIR or ~/.claude>/settings.json. */
export function settingsPath() {
  return join(defaultConfigDir(), 'settings.json');
}

/** The parsed settings at `path`, `{}` when the file is missing. Throws naming the cause when it does not parse. */
export function readSettings(path) {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`${path} is not valid JSON (${err.message}). Nothing was written.`);
  }
}

// Through a temp file and a rename, so a failed write cannot leave the user's settings half-written.
// The rename lands on a link's target with the target's mode, so a dotfiles link and a 600 file survive.
export function writeSettings(path, settings) {
  // Input
  const existed = existsSync(path);
  const dangling = !existed && lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  // A rename onto a dangling link replaces the link, and writing through would invent a missing dotfiles folder.
  if (dangling) throw new Error(`${path} links to ${readlinkSync(path)}, which does not exist. Nothing was written.`);
  const target = existed ? realpathSync(path) : path;
  const mode = existed ? statSync(target).mode & 0o777 : null;
  const temp = `${target}.${process.pid}.tmp`;

  // Process
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: mode ?? 0o666 });
  // The umask can strip bits from the create mode, so the target's mode is then set exactly.
  if (mode !== null) chmodSync(temp, mode);
  renameSync(temp, target);
}

/** The plugin's rules, the user settings path, the settings as read, the rules they lack, whether every rule, every
 *  Read rule and every command rule is present, and the settings with every rule added. The rules are the Read rules, then the command rule of each
 *  launcher when `env` puts the launchers on the path. `invokedScript` is the path the caller ran, a tool in this
 *  plugin's `tools/` folder. */
export function accessState(invokedScript, env = process.env) {
  // Input
  // Node realpaths the main module, so only argv[1] keeps the ${CLAUDE_PLUGIN_ROOT} spelling through a link.
  // Whether the scriptPath gate matches that spelling or the resolved one is unmeasured, so both are granted.
  const invokedRoot = dirname(dirname(resolve(invokedScript)));
  const realRoot = PLUGIN_ROOT;
  const refusal = orphanRefusal(realRoot);
  if (refusal) throw new Error(refusal);
  const pluginName = JSON.parse(readFileSync(join(realRoot, '.claude-plugin', 'plugin.json'), 'utf8')).name;
  const userSettings = settingsPath();
  const settings = readSettings(userSettings);
  const readRules = [...new Set([invokedRoot, realRoot].map((r) => ruleFor(grantDir(r, pluginName), homedir())))];
  const commandRules = launchersOnPath(realRoot, env) ? LAUNCHERS.map(({ command }) => commandRule(command)) : [];
  const rules = [...readRules, ...commandRules];
  const missing = [];
  let granted = settings;

  // Process
  for (const rule of rules) {
    const folded = withRule(granted, rule);
    granted = folded.settings;
    if (!folded.present) missing.push(rule);
  }

  // Output
  return {
    rules,
    userSettings,
    settings,
    missing,
    present: missing.length === 0,
    readPresent: !readRules.some((rule) => missing.includes(rule)),
    commandPresent: !commandRules.some((rule) => missing.includes(rule)),
    granted,
    pluginRoot: realRoot,
  };
}

function main(argv) {
  // Input
  const [verb] = argv;
  if (argv.length !== 1 || !VERBS.includes(verb)) throw new Error(USAGE);
  const { rules, userSettings, missing, granted } = accessState(process.argv[1]);

  // Output
  if (missing.length === 0) return `granted ${rules.join(' ')} in ${userSettings}\n`;
  if (verb === 'check') return `missing ${missing.join(' ')} in ${userSettings}\n`;
  writeSettings(userSettings, granted);
  return `granted ${missing.join(' ')} in ${userSettings} (added)\n`;
}

// Realpath both sides, as the other tools do. A link in the script path otherwise makes the CLI a no-op.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

if (invokedDirectly) {
  try {
    process.stdout.write(main(process.argv.slice(2)));
  } catch (err) {
    process.stderr.write(`plugin-access: ${err.message}\n`);
    process.exit(1);
  }
}
