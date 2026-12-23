// The status line's line on a device that was removed from its company (Stanislaus 23.12.2026: the removed PC went on as if
// nothing had happened). It says so for as long as the device is out (remote.state `removed`; runtime/devices/removed-here.ts)
// and offers "Delete from this device", which asks once (settings/company-here.ts). Only in the PC's own window: a phone that
// shows this PC is a device of its own.
// Owns: this notice (removedNotice is pure) and its registration (StatusLine.tsx registerShellNotices).
// Never: deletes anything, or decides whether this device was removed.

import { signal } from '@preact/signals';
import type { RemoteState } from '../../shared/model/remote.ts';
import { platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice } from './notices.ts';

/** The line while this device is out of its company, or null; without `remove` (not allowed to) it only informs. */
export function removedNotice(removed: RemoteState['removed'], remove?: () => unknown): Notice | null {
  if (!removed) return null;
  return {
    id: 'removed', tone: 'warn', priority: NOTICE_PRIORITY.setup,
    text: `This device was removed from ${removed.company ?? 'the company'}. Its agents have stopped.`,
    ...(remove ? { actions: [{ label: 'Delete from this device', run: remove, primary: true }] } : {}),
  };
}

/** Follows the state (read again after every reconnect) and registers the line, once per app start; returns the function that removes both. */
export function registerRemovedNotice(remove: () => unknown): () => void {
  if (platform !== 'desktop') return () => {};
  const removed = signal<RemoteState['removed']>(undefined);
  const take = (state: RemoteState) => { removed.value = state.removed; };
  const load = () => { if (can('remote.state')) rpc.call('remote.state').then(take, () => undefined); };
  const offs = [rpc.on('remote.updated', take), rpc.onOpen(load), registerNotice(() => removedNotice(removed.value, can('companies.remove') ? remove : undefined))];
  load();
  return () => { for (const off of offs) off(); };
}
