// The first run's one macOS step (2.1.90): on a Mac without Full Disk Access, the About card's foot says why macOS would keep
// asking for folders and offers the button to System Settings; once it is on, one line says so. Start never waits for it, and
// Settings › General keeps the same row for later (settings/DiskAccessRow.tsx, words in settings/disk-access-view.ts).
// Owns: that block. Never: elsewhere than on a Mac, or a step of its own.

import { Button } from '../lib/ui.tsx';
import { bridge } from '../lib/platform.ts';
import { systemInfo } from '../lib/store.ts';
import { openDiskAccess, useDiskAccessCheck } from '../settings/DiskAccessRow.tsx';
import { DISK_ACCESS_OPEN, diskAccessNote } from '../settings/disk-access-view.ts';

export function DiskAccessNote() {
  const note = diskAccessNote(systemInfo.value, Boolean(bridge?.openSystemSettings));
  useDiskAccessCheck(note !== undefined && !note.granted);
  if (!note) return null;
  return (
    <p class={note.granted ? 'first-run-note' : 'first-run-note first-run-secure-note'} role="status">
      <span>{note.text}</span>
      {note.open && <Button variant="secondary" onClick={() => void openDiskAccess()}>{DISK_ACCESS_OPEN}</Button>}
    </p>
  );
}
