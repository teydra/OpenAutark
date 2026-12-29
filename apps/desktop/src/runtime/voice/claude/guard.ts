// The hidden Claude Code must not outlive the app: ended hard in the middle of a dictation, the app could press no key any
// more, and the microphone would stay open. On Windows the program does live on when its terminal and pipes are gone (seen with
// the real one, 29.12.2026). So a tiny waiting program stands beside it: it reads from a pipe only the app holds, and once that
// pipe closes, whatever ended the app, it ends Claude Code.
// Owns: which processes these are and that waiting command. Never: starts it (hidden.ts does), or ends anything while the app runs.

import { listProcesses, type UsageRow } from '../../system/pc-usage.ts';
import type { Program } from './start.ts';

/** What runs inside this Windows terminal: its direct children, no older than itself. Empty when they could not be listed. */
export async function insideTerminal(terminal: number, list: () => Promise<UsageRow[] | undefined> = listProcesses): Promise<number[]> {
  const rows = await list() ?? [];
  const since = rows.find((row) => row.pid === terminal)?.created ?? 0;
  return rows.filter((row) => row.parent === terminal && row.pid !== terminal && (row.created ?? 0) >= since).map((row) => row.pid);
}

/**
 * Says with an empty line that it stands, waits until its input ends, then ends these processes. Windows ends
 * the app's own children together with the app, but not theirs: so there the one that waits is a child of a child.
 */
export function endsWithUs(pids: readonly number[], platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Program {
  if (platform !== 'win32') return { command: '/bin/sh', args: ['-c', `echo; read -r end; kill -KILL ${pids.join(' ')}`] };
  const shell = `${env.SystemRoot ?? 'C:\\Windows'}\\System32\\cmd.exe`;
  return { command: shell, args: ['/d', '/c', shell, '/d', '/s', '/c', `echo.& set /p end=& taskkill /F /T ${pids.map((pid) => `/PID ${pid}`).join(' ')} >nul 2>nul`] };
}
