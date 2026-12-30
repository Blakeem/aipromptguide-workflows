// Shared by the test files that run a rendered command or a launcher through sh.
// A process that PowerShell starts finds no sh on its path, and bash there names WSL, so no test runs bash.
// Git for Windows' usr/bin/sh.exe fails the launcher from such a process, and its bin/sh.exe runs it.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

const SH = process.platform === 'win32' ? 'sh.exe' : 'sh';

/** The sh on the path, else bin/sh.exe of the Git for Windows install that `git --exec-path` lies in, else null. */
export function findShell() {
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
