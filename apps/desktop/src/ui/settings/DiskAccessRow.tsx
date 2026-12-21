// Settings › General › Behavior on a Mac (2.1.90): whether Autark has Full Disk Access, and while it has not, the button that
// opens System Settings there (disk-access-view.ts says why). The answer is read again whenever the window comes back to the
// front; macOS counts the grant only from Autark's next start (Quit & Reopen), so the row turns to "on" after that.
// Owns: that row and the re-read on focus (useDiskAccessCheck, also the first run's). Never: changes the grant.

import { useEffect } from 'preact/hooks';
import { bridge } from '../lib/platform.ts';
import { loadSystemInfo, systemInfo } from '../lib/store.ts';
import { act, ActionButton, Row } from './controls.tsx';
import { DISK_ACCESS_OPEN, diskAccessView } from './disk-access-view.ts';

/** Reads SystemInfo again now and each time the window gets the focus back (from System Settings), while `on`. */
export function useDiskAccessCheck(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    let live = true;
    const read = () => void loadSystemInfo(() => live);
    read();
    window.addEventListener('focus', read);
    return () => { live = false; window.removeEventListener('focus', read); };
  }, [on]);
}

/** Opens System Settings at Full Disk Access (macOS 27.3+: at Privacy & Security), the Mac's own window only. */
export const openDiskAccess = () => act(async () => bridge?.openSystemSettings?.('disk-access'), 'Could not open System Settings');

export function DiskAccessRow() {
  const ownWindow = Boolean(bridge?.openSystemSettings);
  const view = diskAccessView(systemInfo.value, ownWindow);
  useDiskAccessCheck(view !== undefined && !view.granted);
  if (!view) return null;
  return (
    <Row label={view.label} hint={view.hint}>
      {view.open && <ActionButton label={DISK_ACCESS_OPEN} onClick={() => void openDiskAccess()} />}
    </Row>
  );
}
