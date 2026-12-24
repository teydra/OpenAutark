// When this session of the PC began (12.1.3, 23.12.2026): a quit or a crash from before it is none of this session, so a company
// with open work may start again. The uptime alone does not say it on Windows – it runs on through Fast Startup's shutdown and
// through a sign-out –, so Windows' own sign-in event settles it. One answer for all who ask: the launcher start (main/index.ts)
// and the wake helper that runs as Node (runtime/devices/sleeper-main.ts); the native helper asks Windows itself (WakeHelper.cs Since).
// Owns: that lookup. Never: decides a start or throws.

import path from 'node:path';
import { spawnSync } from './child-process.ts';

/** The time of the newest sign-in in Windows' own log (Winlogon 7001, readable without admin), or undefined. */
export function windowsSignedInAt(query: () => string = newestSignIn): number | undefined {
  try {
    const at = Date.parse(/SystemTime=['"]([^'"]+)['"]/.exec(query())?.[1] ?? '');
    return Number.isFinite(at) ? at : undefined;
  } catch { return undefined; }
}

function newestSignIn(): string {
  const exe = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wevtutil.exe');
  const query = "*[System[Provider[@Name='Microsoft-Windows-Winlogon'] and EventID=7001]]";
  return String(spawnSync(exe, ['qe', 'System', `/q:${query}`, '/c:1', '/rd:true', '/f:xml'], { encoding: 'utf8', timeout: 3000, windowsHide: true }).stdout ?? '');
}

/**
 * When this session began, for a mark made at `at` (a quit, a start): the PC's start, or a sign-in after it. The log is
 * asked at most once, and only when the uptime alone would take the mark for one of this session.
 */
export function sessionStart(bootAt: number, signedInAt: () => number | undefined = windowsSignedInAt): (at: number | undefined) => number {
  let signedIn: number | undefined, asked = false;
  return (at) => {
    if (at === undefined || at < bootAt) return bootAt;
    if (!asked) { asked = true; signedIn = signedInAt(); }
    return Math.max(bootAt, signedIn ?? 0);
  };
}
