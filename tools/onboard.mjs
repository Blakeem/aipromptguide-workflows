// tools/onboard.mjs: every setup answer develop and debug need from the user for a repo and its root.
//
// The answers live where each tool already keeps them: the plugin's allow rules and the attribution setting in the user
// settings, the repo's change policy and commit choice in <root>/projects.json, and the root's store answer in
// <root>/aipg-store.offer. So check reads them every time and prints one `ready` line once nothing is missing, which is
// what lets a skill call it before every run.
//
//   node tools/onboard.mjs check --root <dir> --repo <dir> [--access session]
//       # "ready <key> policy=<p> delivery=<commit|stage>[ store=preview]", or "ask <key>" and the questions to ask
//   node tools/onboard.mjs save --root <dir> --repo <dir> [--access allow|session] [--policy focused|proactive|auto]
//       [--delivery commit|stage] [--attribution hide|keep] [--store later|preview]   # then prints what check prints
//
// The access question is skipped when no rule is missing, when the working directory holds the plugin folder and no
// command rule is missing, since the session can then read it, and when `--access session` says the user declined it
// and ran /add-dir for this session, which writes nothing.
// The store question is asked once per root, not per repo, and only once no other question is open, since one
// AskUserQuestion call holds four questions at most. It asks whether to preview a move of the root to the state store,
// of a root that holds a folder runs, plans or backlog, no marker aipg-store.mode and no offer file, on a Node that can
// open a store. `save --store` writes the answer and the UTC date to the offer file. While the offer file's first word
// is `preview`, the root holds no marker and the Node can open a store, the ready line ends with ` store=preview`.
// Removing the file asks again.
// The attribution question rides with the delivery question, so a repo asks it at most once. Every failure exits 1
// with its cause on stderr. check writes nothing, and save writes each answer idempotently, so a save run again after a
// failure finishes it. Ordinary Node: `node --check` applies.

import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { shownKeys, withHidden } from './attribution.mjs';
import { accessState, writeSettings } from './plugin-access.mjs';
import { POLICIES, checkPolicy, recommendedPolicy, repoSettings, saveRepoSettings } from './project-settings.mjs';
import { nodeVersionProblem, readMarker } from './store-mode.mjs';
import { foldsCase, isWithin } from './trash.mjs';

const CHOICES = {
  access: ['allow', 'session'],
  policy: POLICIES,
  delivery: ['commit', 'stage'],
  attribution: ['hide', 'keep'],
  store: ['later', 'preview'],
};
// check writes nothing, so of the answers it takes only the access answer that writes nothing.
const VERBS = { check: { access: ['session'] }, save: CHOICES };
const USAGE = 'usage: node tools/onboard.mjs check --root <dir> --repo <dir> [--access session]'
  + ' | save --root <dir> --repo <dir> [--access allow|session] [--policy focused|proactive|auto] [--delivery commit|stage] [--attribution hide|keep]'
  + ' [--store later|preview]';
const FOLDS_CASE = foldsCase(process.platform);
const OFFER_FILE = 'aipg-store.offer';
// The folders of a root that holds file state, which a move to the store would import.
const STATE_FOLDERS = ['runs', 'plans', 'backlog'];
// The errors that mean a path is absent. A file where a folder belongs gives ENOTDIR on Linux and macOS.
const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR']);

const POLICY_OPTIONS = {
  proactive: 'Takes ownership of code quality and fixes defects near the task, with a low-risk fix of each defect noticed in'
    + ' the code a block\'s changes connect to. It also builds every ready entry in the project\'s backlog on each run'
    + ' once no block is left to build, apart from the files a blocked block\'s text names, so it fixes issues across'
    + ' the codebase over time. It fits code'
    + ' the user leads that is new or actively developed, with time to test. It uses more tokens per run, and fewer in'
    + ' total than reaching the same code quality later.',
  focused: 'A light touch. Each change stays on its task. Outside its task, a feature or section block fixes a defect it'
    + ' did not cause only in the code its change connects to inside a function or method that the task changes, when'
    + ' the fix is low risk. It fits production fixes that ship fast, legacy'
    + ' code, code other developers own, and experiments such as A/B tests. It uses fewer tokens.',
  auto: 'Claude picks per run: focused when money or user data is at stake with little time to test, when the code is old'
    + ' and due for replacement, or when others own it, and proactive when the user is the main developer, the code is'
    + ' new or active, and there is time to test. It asks when unsure.',
};
const DELIVERY_OPTIONS = {
  commit: 'Each accepted block becomes one commit with the block\'s title as its message, and the run\'s commits land on'
    + ' the current branch when the run finishes. The repo\'s commit hooks run. It fits a repo where Claude commits.',
  stage: 'The run\'s accepted work lands staged on the current branch when the run finishes, for the user to review and'
    + ' commit. It fits a repo where the user reviews every change before it is committed.',
};
const STORE_OPTIONS = {
  later: `Keep the root in file mode and ask no more. Removing the file ${OFFER_FILE} from the root asks again.`,
  preview: 'Show what a move would hold, then ask whether to move the root now or later.',
};

/** The fs.Stats of `file`, following a link, or null when nothing is at that path. */
function statOrNull(file) {
  try {
    return statSync(file);
  } catch (err) {
    if (ABSENT_CODES.has(err.code)) return null;
    throw new Error(`cannot read ${file}: ${err.message}`, { cause: err });
  }
}

/**
 * Whether the store question is open for `root`, and whether the ready line ends with ` store=preview`. A root with the
 * marker gets neither, and so does a Node that cannot open a store. A saved answer closes the question. Otherwise the
 * question opens for a root with file state.
 */
function storeOffer(root) {
  // Input
  const rootDir = resolve(root);
  const offerFile = join(rootDir, OFFER_FILE);
  const marked = readMarker(rootDir) !== null;
  const offerText = statOrNull(offerFile)?.isFile() ? readFileSync(offerFile, 'utf8') : null;
  const holdsFileState = STATE_FOLDERS.some((name) => statOrNull(join(rootDir, name))?.isDirectory() === true);
  const nodeOpensStore = nodeVersionProblem(process.versions.node) === '';

  // Output
  if (marked) return { ask: false, preview: false };
  // store-admin.mjs stops on a Node below the floor, so the field that sends a session to its preview needs a Node that
  // can open a store.
  if (offerText !== null) return { ask: false, preview: nodeOpensStore && offerText.trimStart().split(/\s/)[0] === 'preview' };
  return { ask: holdsFileState && nodeOpensStore, preview: false };
}

/**
 * Writes `answer` and today's UTC date to the offer file of `root`, through a temporary file and a rename. A folder at
 * the offer file's name is refused by name, since a rename onto it fails with a code that reads as a permission fault.
 */
function writeOffer(root, answer) {
  const rootDir = resolve(root);
  const file = join(rootDir, OFFER_FILE);
  const temp = `${file}.${process.pid}.tmp`;

  if (statOrNull(file)?.isDirectory()) throw new Error(`cannot write ${file}: a folder sits at that name. Remove it and save again`);
  mkdirSync(rootDir, { recursive: true });
  try {
    writeFileSync(temp, `${answer} ${new Date().toISOString().slice(0, 10)}\n`);
    renameSync(temp, file);
  } catch (err) {
    rmSync(temp, { force: true });
    throw new Error(`cannot write ${file}: ${err.message}`, { cause: err });
  }
}

/** `<verb> --flag value...`, validated against the verb's flags and each flag's choices. Nothing is coerced. */
function parseArgv(argv) {
  // Input
  const [verb, ...rest] = argv;
  if (!verb || !Object.hasOwn(VERBS, verb)) throw new Error(`${verb ? `unknown verb "${verb}"` : 'no verb given'}. ${USAGE}`);
  const choices = VERBS[verb];
  const flags = ['root', 'repo', ...Object.keys(choices)];
  const opt = {};

  // Process
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i].startsWith('--') ? rest[i].slice(2) : null;
    const value = rest[i + 1];
    if (name === null) throw new Error(`unexpected argument "${rest[i]}". Every value follows its own flag. ${USAGE}`);
    if (!flags.includes(name)) throw new Error(`unknown flag "--${name}" for ${verb}, which takes ${flags.map((f) => `--${f}`).join(' ')}`);
    if (Object.hasOwn(opt, name)) throw new Error(`--${name} was given twice`);
    if (value === undefined || value.trim() === '' || value.startsWith('--')) throw new Error(`--${name} needs a value`);
    if (name === 'policy') checkPolicy(value);
    else if (Object.hasOwn(choices, name) && !choices[name].includes(value)) {
      throw new Error(`--${name} "${value}" is none of ${choices[name].join(' | ')}`);
    }
    opt[name] = value;
  }
  const missing = ['root', 'repo'].filter((f) => !Object.hasOwn(opt, f));
  if (missing.length) throw new Error(`${verb} needs ${missing.map((f) => `--${f}`).join(' ')}. ${USAGE}`);
  if (verb === 'save' && !Object.keys(VERBS.save).some((f) => Object.hasOwn(opt, f))) {
    throw new Error(`save needs at least one of ${Object.keys(VERBS.save).map((f) => `--${f}`).join(' ')}. ${USAGE}`);
  }

  // Output
  return { verb, opt };
}

/** The options of a question in the order shown, the recommended one first. */
const ordered = (choices, recommended) => [recommended, ...choices.filter((c) => c !== recommended)];

/** The `ask` text for the questions still open, or the `ready` line when none is. `sessionAccess` settles access. */
async function report(root, repo, invokedScript, sessionAccess) {
  // Input
  const access = accessState(invokedScript);
  const { key, settings } = repoSettings(root, repo);
  const sessionReads = isWithin(access.pluginRoot, realpathSync.native(process.cwd()), FOLDS_CASE);
  // A session that reads the plugin folder still needs a missing command rule, which no folder access grants.
  const askAccess = access.missing.length > 0 && !(sessionReads && access.commandPresent) && !sessionAccess;
  const accessUses = [
    access.readPresent ? '' : 'launch the AIPG workflows',
    access.commandPresent ? '' : 'run the AIPG agent tool commands',
  ].filter(Boolean).join(' and ');
  const askPolicy = !Object.hasOwn(settings, 'changePolicy');
  const askDelivery = !Object.hasOwn(settings, 'commit');
  const askAttribution = askDelivery && shownKeys(access.settings).length > 0;
  const store = storeOffer(root);
  const askStore = store.ask && !askAccess && !askPolicy && !askDelivery;
  const questions = [];
  let policyPick = '';

  // Process
  if (!askAccess && !askPolicy && !askDelivery && !askStore) {
    return `ready ${key} policy=${settings.changePolicy} delivery=${settings.commit ? 'commit' : 'stage'}`
      + `${store.preview ? ' store=preview' : ''}\n`;
  }
  policyPick = askPolicy || askDelivery ? await recommendedPolicy(repo) : '';
  if (askAccess) {
    questions.push([
      `Question "Plugin access": May every session ${accessUses}? This adds the rules`
        + ` ${access.missing.join(' ')} to ${access.userSettings}.`,
      '  --access allow: Add the rules. Claude Code reloads settings live, with no restart.',
      `  --access session: The user declines. Tell the user to run /add-dir ${access.pluginRoot}, which allows this session only,`
        + ' and pass --access session to the save and to each later check in this session.',
    ]);
  }
  if (askPolicy) {
    questions.push([
      'Question "Change policy": How far should each change reach beyond its task?',
      ...ordered(POLICIES, policyPick).map((p) => `  --policy ${p}: ${POLICY_OPTIONS[p]}`),
    ]);
  }
  if (askDelivery) {
    questions.push([
      'Question "Delivery": How should each run\'s accepted work reach the current branch?',
      ...ordered(['commit', 'stage'], policyPick === 'proactive' ? 'commit' : 'stage').map((d) => `  --delivery ${d}: ${DELIVERY_OPTIONS[d]}`),
    ]);
  }
  if (askAttribution) {
    questions.push([
      'Question "Attribution": Should Claude stop adding its author details to the commits and pull requests it makes?',
      '  --attribution hide: Hide them. Commits a run makes carry only the block\'s title either way.',
      '  --attribution keep: Keep them.',
    ]);
  }
  if (askStore) {
    questions.push([
      `Question "State store": Preview a move of the state root ${resolve(root)} to the state store? The answer serves`
        + ' every repo that uses this root. A preview changes nothing, and the switch is a later step with no way back.'
        + ' Until the store is released, move only a root whose state can be lost.',
      ...['later', 'preview'].map((s) => `  --store ${s}: ${STORE_OPTIONS[s]}`),
    ]);
  }

  // Output
  return [
    `ask ${key}`,
    'Ask the user every question below in one AskUserQuestion call. Keep each question\'s options in the order shown,'
      + ' and mark the first one (Recommended). Then run the save command with one flag per answer.',
    '',
    ...questions.map((lines) => lines.join('\n')).join('\n\n').split('\n'),
    '',
    `Save: node "${resolve(invokedScript)}" save --root "${resolve(root)}" --repo "${resolve(repo)}" <flags>`,
    '',
  ].join('\n');
}

/** Writes the answers `opt` names. The user settings take one write for access and attribution together. */
function save(root, repo, opt, invokedScript) {
  // Input
  const access = accessState(invokedScript);
  const granted = opt.access === 'allow' ? access.granted : access.settings;
  const userSettings = opt.attribution === 'hide' ? withHidden(granted) : granted;

  // Output
  saveRepoSettings(root, repo, {
    policy: opt.policy,
    commit: opt.delivery === undefined ? undefined : opt.delivery === 'commit',
  });
  if (userSettings !== access.settings) writeSettings(access.userSettings, userSettings);
  if (opt.store !== undefined) writeOffer(root, opt.store);
}

async function main(argv) {
  // Input
  const { verb, opt } = parseArgv(argv);
  const invokedScript = process.argv[1];

  // Process
  if (verb === 'save') save(opt.root, opt.repo, opt, invokedScript);

  // Output
  return report(opt.root, opt.repo, invokedScript, opt.access === 'session');
}

// Realpath both sides, as the other tools do. A link in the script path otherwise makes the CLI a no-op.
let invokedDirectly = false;
try {
  invokedDirectly = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
} catch { invokedDirectly = false; }

if (invokedDirectly) {
  try {
    process.stdout.write(await main(process.argv.slice(2)));
  } catch (err) {
    process.stderr.write(`onboard: ${err.message}\n`);
    process.exitCode = 1;
  }
}
