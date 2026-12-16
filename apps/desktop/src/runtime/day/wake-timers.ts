// 16.12.2026: whether Windows lets timers wake this PC ("Allow wake timers" in the power plan: 0 off, 1 on, 2 important only –
// Task Scheduler's are not important), so Settings › General says it beside "Wake this PC for scheduled work" instead of the
// wake failing silently. Asked again at most once a minute when SystemInfo is read; the answer shows from the next read.
// Owns: that probe. Never: changes the power plan.

import { execFile } from '../../host/child-process.ts';
import type { SystemInfo } from '../../shared/model/system.ts';

let known: SystemInfo['wakeTimers'];
let askedAt = 0;

/** powercfg's two current indexes (the only 0x… values; its words are in the PC's language): mains first, then battery. */
export function parseWakeTimers(out: string): SystemInfo['wakeTimers'] {
  const [ac, dc] = [...out.matchAll(/0x([0-9a-f]+)\s*$/gim)].map((match) => parseInt(match[1]!, 16));
  return ac === undefined ? undefined : { ac: ac === 1, battery: dc === 1 };
}

export function wakeTimersInfo(now = Date.now()): Pick<SystemInfo, 'wakeTimers'> {
  if (process.platform === 'win32' && now - askedAt > 60_000) {
    askedAt = now;
    execFile('powercfg', ['/q', 'SCHEME_CURRENT', 'SUB_SLEEP', 'RTCWAKE'], { timeout: 5000, encoding: 'utf8' }, (error, out) => { if (!error) known = parseWakeTimers(String(out)); });
  }
  return known ? { wakeTimers: known } : {};
}
