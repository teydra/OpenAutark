// Who asks to join a meeting whose guest link another window holds – another PC, a phone or a colleague's: this window
// shows the same request, and its Let in or Decline goes there through the runtime (runtime/devices/guest-asks.ts).
// Owns: this window's copy of those requests. Never: who may answer (the runtime), the guest's channel (guest-host.ts).

import { signal } from '@preact/signals';
import type { GuestAsk } from '../../shared/model/guest-door.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';

export const awayAsks = signal<readonly GuestAsk[]>([]);
export const awayAsk = (id: string): GuestAsk | undefined => awayAsks.peek().find((ask) => ask.id === id);

/** The first answer counts; a later one hears from the runtime that somebody already answered. */
export function decideGuest(id: string, accept: boolean): void {
  void rpc.call('guests.decide', { id, accept }).catch((error: unknown) => toastError(error, 'Not answered'));
}

export function watchGuestAsks(): () => void {
  const read = () => void rpc.call('guests.waiting', {}).then(({ asks }) => { awayAsks.value = asks; }).catch(() => undefined);
  read();
  const offs = [rpc.on('guests.asks', read), rpc.onOpen(read)];
  return () => { for (const off of offs) off(); };
}
