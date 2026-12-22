// 2.1.90 (a friend's Mac asked "Allow Autark to access …?" for one folder after another, again and again): the words for
// Full Disk Access on a Mac – Settings' row on a phone (DiskAccessRow.tsx) and the first run's last card (onboarding/
// DiskAccessNote.tsx). SystemInfo.diskAccess comes from the runtime's probe (host/mac-disk-access.ts), which asks nobody.
// Neither has a button: only the Mac's own window can open the switch, and it does so after Start (main/mac-rights/).
// Owns: those words and when they show. Never: reads signals or opens anything.

import type { SystemInfo } from '../../shared/model/system.ts';

/** Why, in one line: what the person saw, and that Autark's own rules still decide. */
const WHY = 'Without it, macOS keeps asking before agents open files in your folders. Your security mode still decides what agents may do.';

type Info = Pick<SystemInfo, 'diskAccess'> | null | undefined;

/** The row for a Mac; nothing elsewhere, or while the probe could not tell. */
export function diskAccessView(info: Info): { label: string; hint: string; granted: boolean } | undefined {
  const state = info?.diskAccess;
  if (state === 'granted') return { label: 'Full Disk Access', hint: 'On – macOS no longer asks when agents open files', granted: true };
  return state === 'missing' ? { label: 'Full Disk Access is off', hint: `${WHY} Turn it on at the Mac: Autark's Settings › General opens the switch.`, granted: false } : undefined;
}

/** The first run's line: the same reason and what comes after Start, and the thanks once it is on. */
export function diskAccessNote(info: Info): { text: string; granted: boolean } | undefined {
  const view = diskAccessView(info);
  if (!view) return undefined;
  if (view.granted) return { text: 'Full Disk Access is on – macOS will not ask again when agents open files.', granted: true };
  return { text: `${WHY} After Start, a small window shows you the switch; it also stands in Settings › General.`, granted: false };
}
