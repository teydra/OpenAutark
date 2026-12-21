// 2.1.90 (a friend's Mac asked "Allow Autark to access …?" for one folder after another, again and again): the words for
// Full Disk Access on a Mac – Settings › General's row (DiskAccessRow.tsx) and the first run's last card (onboarding/
// DiskAccessNote.tsx). SystemInfo.diskAccess comes from the runtime's probe (host/mac-disk-access.ts), which asks nobody.
// The button opens System Settings at that list; only the Mac's own window has it (a phone says where to turn it on).
// Owns: those words and when they show. Never: reads signals or opens anything.

import type { SystemInfo } from '../../shared/model/system.ts';

export const DISK_ACCESS_OPEN = 'Open System Settings';
/** Where the switch is, in System Settings' own words. */
export const DISK_ACCESS_PLACE = 'Privacy & Security › Full Disk Access';
/** Why, in one line: what the person saw, and that Autark's own rules still decide. */
export const DISK_ACCESS_WHY = 'Without it, macOS keeps asking before agents open files in your folders. Your security mode still decides what agents may do.';
/** macOS's own button after the switch: Full Disk Access counts only from Autark's next start. */
const REOPEN = 'Quit & Reopen';

export interface DiskAccessView {
  label: string;
  hint: string;
  /** The button to System Settings: missing, and on the Mac's own window. */
  open: boolean;
  granted: boolean;
}

/** The row for a Mac (nothing elsewhere, or while the probe could not tell). `ownWindow`: this is the Mac's own window. */
export function diskAccessView(info: Pick<SystemInfo, 'diskAccess'> | null | undefined, ownWindow: boolean): DiskAccessView | undefined {
  const state = info?.diskAccess;
  if (state === 'granted') return { label: 'Full Disk Access', hint: 'On – macOS no longer asks when agents open files', open: false, granted: true };
  if (state !== 'missing') return undefined;
  const where = ownWindow ? `Turn on Autark once in System Settings › ${DISK_ACCESS_PLACE}` : `Turn on Autark once on the Mac, in System Settings › ${DISK_ACCESS_PLACE}`;
  return { label: 'Full Disk Access is off', hint: `${DISK_ACCESS_WHY} ${where}, then choose ${REOPEN}.`, open: ownWindow, granted: false };
}

/** The first run's lines: the same reason, one step to take (macOS restarts Autark for it, so it may wait until after Start),
 *  and the thanks once it is on. */
export function diskAccessNote(info: Pick<SystemInfo, 'diskAccess'> | null | undefined, ownWindow: boolean): { text: string; open: boolean; granted: boolean } | undefined {
  const view = diskAccessView(info, ownWindow);
  if (!view) return undefined;
  if (view.granted) return { text: 'Full Disk Access is on – macOS will not ask again when agents open files.', open: false, granted: true };
  return { text: `Allow file access once. ${view.hint} You can also do it after Start, in Settings › General.`, open: view.open, granted: false };
}
