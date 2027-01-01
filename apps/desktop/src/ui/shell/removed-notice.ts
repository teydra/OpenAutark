// The status line's line on a device that was removed from its company (Stanislaus 23.12.2026: the removed PC went on as if
// nothing had happened). It says so for as long as the device is out (remote.state `removed`; runtime/devices/removed-here.ts)
// and offers "Delete from this device", which asks once (company-here.ts). Only in the PC's own window: a phone that
// shows this PC is a device of its own. Was the one that took it out removed itself, it asks whether this device is still the
// person's: Keep and its one question stand in Settings › Devices (28.12.2026).
// Owns: this notice (removedNotice is pure) and its registration (StatusLine.tsx registerShellNotices).
// Never: deletes anything, or decides whether this device was removed.

import { signal } from '@preact/signals';
import type { RemoteState } from '../../shared/model/remote.ts';
import { platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice } from './notices.ts';

/** The line while this device is out of its company, or null; without `remove` (not allowed to) it only informs. `answer` opens the page that asks. */
export function removedNotice(removed: RemoteState['removed'], remove?: () => unknown, answer?: () => unknown): Notice | null {
  if (!removed) return null;
  const { ask } = removed;
  const keeps = ask !== undefined && answer !== undefined;
  const actions = [...(keeps ? [{ label: 'Keep…', run: answer, primary: true }] : []), ...(remove ? [{ label: 'Delete from this device', run: remove, ...(keeps ? {} : { primary: true }) }] : [])];
  const doubt = ask?.by && ask.other ? ` ${ask.other} removed ${ask.by}.` : '';
  return {
    id: 'removed', tone: 'warn', priority: NOTICE_PRIORITY.setup,
    text: `This device was removed from ${removed.company ?? 'the company'}${ask?.by ? ` by ${ask.by}` : ''}.${doubt} ${keeps ? 'Is it still yours?' : 'Its agents have stopped.'}`,
    ...(keeps ? { whole: true } : {}),
    ...(actions.length ? { actions } : {}),
  };
}

/** Follows the state (read again after every reconnect) and registers the line, once per app start; returns the function that removes both. */
export function registerRemovedNotice(remove: () => unknown, answer: () => unknown): () => void {
  if (platform !== 'desktop') return () => {};
  const removed = signal<RemoteState['removed']>(undefined);
  const take = (state: RemoteState) => { removed.value = state.removed; };
  // No code is on screen here: a plain read would let other devices in for a while, and ask the router at every start of a PC on its own.
  const load = () => { if (can('remote.state')) rpc.call('remote.state', { codes: false }).then(take, () => undefined); };
  const offs = [rpc.on('remote.updated', take), rpc.onOpen(load), registerNotice(() => removedNotice(removed.value, can('companies.remove') ? remove : undefined, can('devices.keep') ? answer : undefined))];
  load();
  return () => { for (const off of offs) off(); };
}
