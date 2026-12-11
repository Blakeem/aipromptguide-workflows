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

/** Whether `path` is a file. throwIfNoEntry covers only ENOENT, and a POSIX path under a file fails with ENOTDIR. */
function isFile(path) {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
  } catch (error) {
    if (error.code === 'ENOTDIR') return false;
    throw error;
  }
}

const pathIn = (dir, file) => relative(dir, file).split(sep).join('/');

function relativeImports(text) {
  return IMPORT_PATTERNS.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[2]));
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
 * fixtures/, and every file those reach through imports. An import that resolves to no file throws.
 */
export function groupInputs(dir, runner) {
  const inputs = new Set();
  const fixtures = join(dir, FIXTURES);
  const fixtureNames = existsSync(fixtures) ? readdirSync(fixtures, { recursive: true }) : [];
  const fixtureFiles = fixtureNames.map((name) => resolve(fixtures, name)).filter(isFile);
  // A group child preloads a fixture module with `node --import`, so its imports are code the group runs.
  const fixtureModules = fixtureFiles.filter((file) => file.endsWith('.mjs'));
  const queue = [...readdirSync(dir).filter(isGroupFile).map((name) => resolve(dir, name)), resolve(runner), ...fixtureModules];

  while (queue.length) {
    const file = queue.pop();
    if (inputs.has(file)) continue;
    inputs.add(file);
    for (const specifier of relativeImports(readFileSync(file, 'utf8'))) {
      const target = resolve(dirname(file), specifier);
      if (!isFile(target)) throw new Error(`${pathIn(dir, file)} imports ${specifier}, which resolves to no file`);
      queue.push(target);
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
