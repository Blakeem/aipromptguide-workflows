// The record behind `node tests/run.mjs --reuse`, which leaves out the worktree test files when a record says they
// passed on the same inputs. tests/README.md lists the inputs. Each function throws on a git or disk failure, and the
// runner then runs those files. It is a module of its own because a test file that imported run.mjs would run the suite.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const GROUP_NAME = 'wt-*.test.mjs';
export const isGroupFile = (name) => /^wt-.*\.test\.mjs$/.test(name);
// Every worktree of a repo shares the git common dir, so a record written in one worktree serves the others.
const RECORD_FOLDER = 'aipg-test-reuse';
const FIXTURES = 'fixtures';

// The literal relative specifier of an import or export ... from statement, of a bare import statement and of an
// import() call. A match inside a comment or a string counts too. One that names a file adds an input, and one that
// names no file makes every --reuse run start the group until the text changes.
const IMPORT_PATTERNS = [
  /\b(?:import|export)\b[^'"`;()]*?\bfrom\s*(['"])(\.\.?\/[^'"\n]+)\1/g,
  /\bimport\s*(['"])(\.\.?\/[^'"\n]+)\1/g,
  /\bimport\s*\(\s*(['"`])(\.\.?\/[^'"`$\n]+)\1\s*\)/g,
];
// A file such as tools/trash.mjs names the script it spawns this way. Unlike a bare import specifier, a path with no
// `./` names a file beside the module, so any path counts that has no URL scheme or drive and is not absolute.
const URL_PATTERN = /\bnew\s+URL\s*\(\s*(['"`])((?![A-Za-z][A-Za-z0-9+.-]*:|[\\/])[^'"`$\n]+)\1\s*,\s*import\.meta\.url\s*\)/g;
// A new URL() may name a script such as trash-windows.ps1, where a match loads nothing, so only a module it names is
// searched, and Node 24 runs a .ts, .mts or .cts module. A file an import reaches is searched whatever its name,
// since a module hook may load any extension.
const isModule = (file) => /\.[cm]?[jt]s$/.test(file);

/** The stats of `path`, or undefined. throwIfNoEntry covers only ENOENT, and a POSIX path under a file fails with ENOTDIR. */
function statOf(path) {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if (error.code === 'ENOTDIR') return undefined;
    throw error;
  }
}

const isFile = (path) => statOf(path)?.isFile() === true;
const isFolder = (path) => statOf(path)?.isDirectory() === true;

const pathIn = (dir, file) => relative(dir, file).split(sep).join('/');

/**
 * Each file `text` loads by a literal relative path, as its path, the words that name the load in an error, and
 * whether a new URL() names it, which may name a folder, as tests/harness.mjs does, or a script.
 */
function relativeLoads(text) {
  const imports = IMPORT_PATTERNS.flatMap((pattern) => [...text.matchAll(pattern)]);
  const urls = [...text.matchAll(URL_PATTERN)];
  return [
    ...imports.map((match) => ({ path: match[2], load: `imports ${match[2]}`, byUrl: false })),
    ...urls.map((match) => ({ path: match[2], load: `names ${match[2]} in a new URL()`, byUrl: true })),
  ];
}

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const command = `git ${args.join(' ')}`;
  if (r.error) throw new Error(`${command} could not run: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${command} exited with code ${r.status}: ${String(r.stderr).trim().split('\n')[0]}`);
  return r.stdout.trim();
}

/**
 * The inputs of the group in `dir`, as sorted absolute paths: the group files, the runner `runner`, every file under
 * fixtures/, and every file those reach through imports and new URL() paths. A path that names no file throws, apart
 * from a new URL() path that names a folder.
 */
export function groupInputs(dir, runner) {
  const inputs = new Set();
  const fixtures = join(dir, FIXTURES);
  const fixtureNames = existsSync(fixtures) ? readdirSync(fixtures, { recursive: true }) : [];
  const fixtureFiles = fixtureNames.map((name) => resolve(fixtures, name)).filter(isFile);
  // A group child preloads a fixture module with `node --import`, so its imports are code the group runs.
  const fixtureModules = fixtureFiles.filter(isModule);
  const starts = [...readdirSync(dir).filter(isGroupFile).map((name) => resolve(dir, name)), resolve(runner), ...fixtureModules];
  const queue = starts.map((file) => ({ file, byUrl: false }));
  const searched = new Set();

  while (queue.length) {
    const { file, byUrl } = queue.pop();
    inputs.add(file);
    if (searched.has(file) || (byUrl && !isModule(file))) continue;
    searched.add(file);
    for (const { path, load, byUrl: targetByUrl } of relativeLoads(readFileSync(file, 'utf8'))) {
      const target = resolve(dirname(file), path);
      // A folder, such as the repo root tests/harness.mjs names, is a base for paths. Its files would put the entire
      // repo in the key, .git with the record folder included, so no record would ever match.
      if (targetByUrl && isFolder(target)) continue;
      if (!isFile(target)) throw new Error(`${pathIn(dir, file)} ${load}, which resolves to no file`);
      queue.push({ file: target, byUrl: targetByUrl });
    }
  }
  for (const file of fixtureFiles) inputs.add(file);
  return [...inputs].sort();
}

/** The key of `inputs`: a hash over each input's path in `dir` and its bytes, and the tools a group run depends on. */
export function reuseKey(dir, inputs, gitVersion) {
  const hash = createHash('sha256');
  hash.update(`${process.version}\n${gitVersion}\n${process.platform}\n${process.arch}\n`);
  for (const file of inputs) {
    const bytes = readFileSync(file);
    hash.update(`${pathIn(dir, file)}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest('hex');
}

/** The record of the group's current inputs in `dir`: its key, its path and the input paths it lists. */
export function currentRecord(dir, runner) {
  const commonDir = git(dir, ['rev-parse', '--git-common-dir']);
  const gitVersion = git(dir, ['--version']);
  const inputs = groupInputs(dir, runner);
  const key = reuseKey(dir, inputs, gitVersion);
  // The main worktree answers --git-common-dir with a relative path.
  const folder = join(isAbsolute(commonDir) ? commonDir : resolve(dir, commonDir), RECORD_FOLDER);
  return { key, path: join(folder, key), inputs: inputs.map((file) => pathIn(dir, file)) };
}

export const hasRecord = (record) => isFile(record.path);

export function writeRecord(record) {
  mkdirSync(dirname(record.path), { recursive: true });
  writeFileSync(record.path, `${record.inputs.join('\n')}\n`);
}

export const removeRecord = (record) => rmSync(record.path, { force: true });
