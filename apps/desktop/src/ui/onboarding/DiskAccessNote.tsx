// The first run's one macOS step (2.1.90): on a Mac without Full Disk Access, the About card's foot says why macOS would keep
// asking for folders and that it is turned on after Start in Settings › General (settings/DiskAccessRow.tsx, words in
// settings/disk-access-view.ts). No button here: Quit & Reopen restarts Autark, and this card keeps what was typed only until
// Start. Once it is on, one line says so. Start never waits for it.
// Owns: that block. Never: elsewhere than on a Mac, or a step of its own.

import { bridge } from '../lib/platform.ts';
import { systemInfo } from '../lib/store.ts';
import { useDiskAccessCheck } from '../settings/DiskAccessRow.tsx';
import { diskAccessNote } from '../settings/disk-access-view.ts';

export function DiskAccessNote() {
  const note = diskAccessNote(systemInfo.value, Boolean(bridge?.openSystemSettings));
  useDiskAccessCheck(note !== undefined && !note.granted);
  if (!note) return null;
  return (
    <p class={note.granted ? 'first-run-note' : 'first-run-note first-run-secure-note'} role="status">
      <span>{note.text}</span>
    </p>
  );
}
