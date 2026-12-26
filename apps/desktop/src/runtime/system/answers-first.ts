// The runtime's own place in the line for the processor. Its one thread answers the window, the linked devices and every tool
// call of the engines, and needs little for it; on a full PC it still waited behind the builds and shells its agents had
// started. 25.12.2026 (6.1.50): with 40 to 140 threads in line for 8 processors it came to its turn up to 14 s late, while
// it used less of the processor than usual. One step above normal, Windows lets it go first.
// Only Windows: there a program started from here begins at normal again. Elsewhere raising needs root, and every engine
// would inherit it.
// Owns: the priority of this one process. Never: lowers what it starts (28.11.2026, system/supervisor.ts: below normal, one
// emulator held every turn for 2.5 hours), nor throws – a PC that refuses leaves the runtime at normal.

import os from 'node:os';

const { PRIORITY_ABOVE_NORMAL } = os.constants.priority;

/** Whether this process goes first now. */
export function answersFirst(platform: string = process.platform, raise: (priority: number) => void = (priority) => os.setPriority(priority)): boolean {
  if (platform !== 'win32') return false;
  try { raise(PRIORITY_ABOVE_NORMAL); return true; } catch { return false; }
}
