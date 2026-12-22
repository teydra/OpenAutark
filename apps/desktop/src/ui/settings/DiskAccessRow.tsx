// Settings › General › Behavior seen from a phone or browser (2.1.90): whether Autark has Full Disk Access on that Mac
// (disk-access-view.ts says why). The Mac's own window has all three rights with a button instead (MacRightsRow.tsx).
// Owns: that row and the re-read on focus (useDiskAccessCheck, also the first run's). Never: changes the grant.

import { useEffect } from 'preact/hooks';
import { loadSystemInfo, systemInfo } from '../lib/store.ts';
import { Row } from './controls.tsx';
import { diskAccessView } from './disk-access-view.ts';

/** Reads SystemInfo again now and each time the window gets the focus back, while `on`. */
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

export function DiskAccessRow() {
  const view = diskAccessView(systemInfo.value);
  useDiskAccessCheck(view !== undefined && !view.granted);
  return view ? <Row label={view.label} hint={view.hint} /> : null;
}
