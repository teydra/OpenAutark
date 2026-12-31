// The iPhones that ring through Apple's call screen: each phone's push token from Apple. iOS freezes the app in the
// background, so only a push from Apple wakes it, and only our meeting server can sign one (services/remote-relay
// apns.ts) – the PC that rings hands it the token and nothing about the call (calls/ring.ts, RelayClient.ring). The phone
// says its token over its own connection (rpc 'phone.ringToken'). Kept in kv 'sync.ring' under the phone's public key,
// so it is the same entry on every PC of the company: it travels between the CEO users' PCs as the web push
// subscriptions do (devices/sync/kinds/push.ts 'ringtoken'), a change or a removal on any of them.
// Which entries ring is decided when a ring starts, by whose phone it is now: a removed or held phone, a removed user's
// and a person's device ring no more.
// Owns: these entries and which of them ring for a user. Never: sends anything, or logs a token.

import type { RuntimeServices } from '../contracts.ts';
import type { RingEnv } from '../contracts/phone-ring.ts';
import { KvRepo } from '../store/kv.ts';
import { deviceRow } from '../numbers/store.ts';
import { personOf } from '../devices/phones/whose.ts';
import '../contracts/numbers.ts'; // services.numbers (module augmentation)
import '../../shared/api/methods-phone.ts'; // the bus event 'phone.ringToken' (module augmentation)

export const RING_NS = 'sync.ring';

export interface RingToken { token: string; env: RingEnv }

type Services = Pick<RuntimeServices, 'db' | 'clock' | 'bus'>;

/** A token from Apple as the phone says it (lowercase hex) and the Apple endpoint it belongs to; anything else: none. */
export function ringToken(token: unknown, env: unknown): RingToken | undefined {
  if (typeof token !== 'string' || token.length > 200 || token.length % 2 !== 0 || !/^[0-9a-f]{64,}$/.test(token)) return undefined;
  return env === 'sandbox' || env === 'production' ? { token, env } : undefined;
}

export const ringTokenOf = (s: Pick<Services, 'db'>, key: string): RingToken | undefined => new KvRepo(s.db).get<RingToken>(RING_NS, key);

/** Keeps the phone's token, or with none drops it. The same one again changes nothing: the phone says it on each connect. */
export function setRingToken(s: Services, key: string, entry: RingToken | undefined): void {
  const kv = new KvRepo(s.db);
  const held = ringTokenOf(s, key);
  if (entry?.token === held?.token && entry?.env === held?.env) return;
  if (entry) kv.set(RING_NS, key, entry, s.clock.now());
  else kv.delete(RING_NS, key);
  s.bus.emit('phone.ringToken', { key });
}

export const ringKeys = (s: Pick<Services, 'db'>): string[] => new KvRepo(s.db).list(RING_NS, '').map(({ key }) => key);

/** The iPhones that ring for this device's own user, or for `user` (another CEO), with each phone's device id here. */
export function ringPhones(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'numbers'>>, user?: number): Array<RingToken & { key: string; deviceId: string }> {
  const { numbers } = s;
  return new KvRepo(s.db).list<RingToken>(RING_NS, '').flatMap(({ key, value }) => {
    const row = deviceRow(s.db, 'public_key', key);
    if (!row || row.removedAt !== undefined) return [];
    if (user === undefined) {
      if (personOf({ db: s.db, numbers: () => numbers }, row.id) !== '') return [];
    } else {
      const entry = numbers?.deviceByKey(key);
      if (!numbers || !entry || entry.removedAt !== undefined || numbers.held?.(entry) || entry.user !== user || numbers.user(user)?.role !== 'ceo') return [];
    }
    return [{ ...value, key, deviceId: row.id }];
  });
}
