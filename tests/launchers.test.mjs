// bin/aipg-<name>: the launchers that run an agent tool as a bare command from an enabled plugin's bin/ folder.
// A process that PowerShell starts finds no sh on its path, and bash there names WSL, so the test never runs bash.
// Git for Windows' usr/bin/sh.exe fails the launcher from such a process, and its bin/sh.exe runs it.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { REPO_ROOT, section, ok, eq } from './harness.mjs';
import * as access from '../tools/plugin-access.mjs';

const SH = process.platform === 'win32' ? 'sh.exe' : 'sh';
const slashed = (p) => p.replace(/\\/g, '/');

/** The sh on the path, else bin/sh.exe of the Git for Windows install that `git --exec-path` lies in, else null. */
function findShell() {
  const onPath = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, SH)).find((p) => existsSync(p));
  if (onPath) return onPath;
  let execPath = '';
  try {
    execPath = execFileSync('git', ['--exec-path'], { encoding: 'utf8', stdio: 'pipe' }).trim();
  } catch { return null; }
  for (let dir = execPath; dirname(dir) !== dir; dir = dirname(dir)) {
    if (existsSync(join(dir, 'bin', 'sh.exe'))) return join(dir, 'bin', 'sh.exe');
  }
  return null;
}

/** The exit code, stdout and stderr of `file` run with `args`, with this node's folder first on the path. */
function runOf(file, args) {
  const env = { ...process.env, PATH: [dirname(process.execPath), process.env.PATH ?? ''].join(delimiter) };
  const r = spawnSync(file[0], [...file.slice(1), ...args], { encoding: 'utf8', env });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error?.message };
}

const shell = findShell();
const dir = mkdtempSync(join(tmpdir(), 'aipg-launchers-'));
try {
  section('each launcher run through sh prints what its tool prints, with its arguments, exit code and stderr intact');
  if (!shell) {
    ok(true, 'skipped: no sh on the path and no Git for Windows bin/sh.exe');
  } else {
    const spaced = join(dir, 'with space');
    mkdirSync(spaced);
    const plan = join(spaced, 'plan.md');
    writeFileSync(plan, '## Plan: one - a block\nmode: feature\ngate: green\n\nBody.\n');
    const calls = [
      ...(access.LAUNCHERS ?? []).map(({ tool, command }) => ({ tool, command, args: [], what: 'a call with no argument' })),
      { tool: 'plan-block.mjs', command: 'aipg-plan-block', args: [plan, '--list'], what: 'a plan path with a space' },
      { tool: 'plan-block.mjs', command: 'aipg-plan-block', args: [join(spaced, 'gone.md'), 'one'], what: 'a missing plan path with a space' },
    ];
    for (const { tool, command, args, what } of calls) {
      const direct = runOf([process.execPath, join(REPO_ROOT, 'tools', tool)], args);
      const launched = runOf([shell, slashed(join(REPO_ROOT, 'bin', command))], args);
      const same = JSON.stringify(launched) === JSON.stringify(direct);
      ok(same, `${command} for ${what} matches node tools/${tool} (exit ${direct.code})${same ? '' : `: ${JSON.stringify(launched).slice(0, 300)}`}`);
    }
    const listed = runOf([shell, slashed(join(REPO_ROOT, 'bin', 'aipg-plan-block'))], [plan, '--list']);
    eq(listed.code, 0, 'the plan path with a space arrives as one argument, so --list exits 0');
    const failed = runOf([shell, slashed(join(REPO_ROOT, 'bin', 'aipg-plan-block'))], [join(spaced, 'gone.md'), 'one']);
    ok(failed.code === 1 && failed.stderr.includes('gone.md'), `a failing call keeps exit 1 and its stderr: ${failed.stderr.trim().slice(0, 90)}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

section('the engines name each agent tool by the command LAUNCHERS lists and bin/ holds');
// The develop and refine engines build a command-form call through workflows/shared/tool-form.mjs.
{
  const forms = await import('../workflows/shared/tool-form.mjs').catch(() => ({}));
  const call = forms.toolCall ?? (() => '');
  const launchers = access.LAUNCHERS ?? [];
  const named = launchers.map(({ tool }) => call('command', tool, `E:/x/tools/${tool}`));
  eq(named.length, 5, 'five agent tools');
  eq(JSON.stringify(named), JSON.stringify(launchers.map(({ command }) => command)), 'the command form of each agent tool is its LAUNCHERS command');
  eq(JSON.stringify([...named].sort()), JSON.stringify(readdirSync(join(REPO_ROOT, 'bin')).sort()), 'and the name of its file in bin/');
  eq(call('path', 'plan-block.mjs', 'E:/x/tools/plan-block.mjs'), "node 'E:/x/tools/plan-block.mjs'", 'the path form runs the tool at its path through node');
}
