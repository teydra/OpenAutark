// 2.1.90 (a friend's Mac asked "Allow Autark to access …?" for one folder after another, again and again): the words for
// Full Disk Access on a Mac – Settings › General's row (DiskAccessRow.tsx) and the first run's last card (onboarding/
// DiskAccessNote.tsx). SystemInfo.diskAccess comes from the runtime's probe (host/mac-disk-access.ts), which asks nobody.
// The button opens System Settings (at that list, or on macOS 27.3+ at Privacy & Security, where the list is); only Settings
// in the Mac's own window has it (a phone says where to turn it on). The first run has no button: Quit & Reopen restarts
// Autark, and the About card keeps what was typed only until Start, so there it only says where to do it after Start.
// Owns: those words and when they show. Never: reads signals or opens anything.

import type { SystemInfo } from '../../shared/model/system.ts';

export const DISK_ACCESS_OPEN = 'Open System Settings';
/** Where the switch is, in System Settings' own words. */
export const DISK_ACCESS_PLACE = 'Privacy & Security › Full Disk Access';
/** Why, in one line: what the person saw, and that Autark's own rules still decide. */
export const DISK_ACCESS_WHY = 'Without it, macOS keeps asking before agents open files in your folders. Your security mode still decides what agents may do.';
/** macOS's own button after the switch: Full Disk Access counts only from Autark's next start. */
const REOPEN = 'Quit & Reopen';
/** macOS 27.3+: Autark may be missing from the list, and the question offers single folders first. */
const ADD = 'If Autark is not in the list, add it with +; if macOS asks how much to allow, choose full access, not single folders';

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
  return { label: 'Full Disk Access is off', hint: `${DISK_ACCESS_WHY} ${where}. ${ADD}, then choose ${REOPEN} (Autark restarts).`, open: ownWindow, granted: false };
}

/** The first run's lines: the same reason and where to do it after Start (Quit & Reopen restarts Autark, and this card
 *  keeps what was typed only until Start, so no button here), and the thanks once it is on. */
export function diskAccessNote(info: Pick<SystemInfo, 'diskAccess'> | null | undefined, ownWindow: boolean): { text: string; open: boolean; granted: boolean } | undefined {
  const view = diskAccessView(info, ownWindow);
  if (!view) return undefined;
  if (view.granted) return { text: 'Full Disk Access is on – macOS will not ask again when agents open files.', open: false, granted: true };
  return { text: `${DISK_ACCESS_WHY} After Start, turn on Full Disk Access once in Settings › General.`, open: false, granted: false };
}
