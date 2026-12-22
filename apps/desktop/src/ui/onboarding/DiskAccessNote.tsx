// The first run's one macOS step (2.1.90): on a Mac without Full Disk Access, the About card's foot says why macOS would keep
// asking for folders and that a small window shows the switch after Start (main/mac-rights/; words in settings/
// disk-access-view.ts). No button here: macOS restarts Autark for it, and this card keeps what was typed only until Start.
// Once it is on, one line says so. Start never waits for it.
// Owns: that block. Never: elsewhere than on a Mac, or a step of its own.

import { systemInfo } from '../lib/store.ts';
import { useDiskAccessCheck } from '../settings/DiskAccessRow.tsx';
import { diskAccessNote } from '../settings/disk-access-view.ts';

export function DiskAccessNote() {
  const note = diskAccessNote(systemInfo.value);
  useDiskAccessCheck(note !== undefined && !note.granted);
  if (!note) return null;
  return (
    <p class={note.granted ? 'first-run-note' : 'first-run-note first-run-secure-note'} role="status">
      <span>{note.text}</span>
    </p>
  );
}
