// Settings › General, Behavior (task_ss5jx8n6): one line when no bash runs on this Windows PC – Smart App Control blocks
// Git Bash (or it fails, or none is installed) and WSL has no Linux distribution. Agents then run their commands in
// PowerShell, which needs nothing from the person; the line only says so. SystemInfo.posixShell comes from the runtime's
// probe (runtime/engines/posix-shell.ts).
// Owns: the row's words. Never: offers a switch – there is nothing to turn on.

import type { SystemInfo } from '../../shared/model/system.ts';

export function bashRowView(info: Pick<SystemInfo, 'platform' | 'posixShell'> | null | undefined): { label: string; hint: string } | undefined {
  const shell = info?.platform === 'win32' ? info.posixShell : undefined;
  if (shell?.kind !== 'none') return undefined;
  const why = shell.gitBash === 'blocked' ? 'Smart App Control blocks Git Bash'
    : shell.gitBash === 'failed' ? 'Git Bash does not start'
      : 'Neither Git Bash';
  const wsl = shell.gitBash === 'missing' ? 'nor a WSL Linux distribution is installed' : 'and WSL has no Linux distribution';
  return { label: 'No bash on this PC', hint: `${why} ${wsl} – agents run their commands in PowerShell` };
}
