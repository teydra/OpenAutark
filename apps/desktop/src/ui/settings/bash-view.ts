// The PC's behavior rows (PcBehavior.tsx; task_ss5jx8n6): one line when no bash runs on this Windows PC – Smart App Control blocks
// Git Bash (or it fails) and WSL has no Linux distribution. A PC with neither Git nor WSL shows nothing: nothing is broken there. Agents then run their commands in
// PowerShell, which needs nothing from the person; the line only says so. SystemInfo.posixShell comes from the runtime's
// probe (runtime/engines/posix-shell.ts).
// Owns: the row's words. Never: offers a switch – there is nothing to turn on.

import type { SystemInfo } from '../../shared/model/system.ts';
import { thePc } from './place.ts';

export function bashRowView(info: Pick<SystemInfo, 'platform' | 'posixShell'> | null | undefined): { label: string; hint: string } | undefined {
  const shell = info?.platform === 'win32' ? info.posixShell : undefined;
  if (shell?.kind !== 'none' || shell.gitBash === 'missing') return undefined;
  const why = shell.gitBash === 'blocked' ? 'Smart App Control blocks Git Bash' : 'Git Bash does not start';
  const wsl = 'and WSL has no Linux';
  return { label: `No bash on ${thePc}`, hint: `${why} ${wsl} – agents use PowerShell` };
}
