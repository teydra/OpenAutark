// Web pushes that reach the phones of all my devices (D3, owner 06.11.2026: "das Handy mit der Firma connecten"): every
// CEO user's PC holds the push subscriptions my other PCs made, each with the VAPID key it was made under – a push
// service takes a push only when it is signed with that key – so the PC that decides a notification pushes to every
// phone itself, under the same tag everywhere (the service worker replaces a duplicate within its origin). They arrive as
// units of the version-vector sync (devices/sync/kinds/push.ts, identity-sync P6b; before, the roster carried them):
// kv 'sync.push' – endpoint → the subscription, its key and the phone's device number (numbers list) – and 'sync.vapid' –
// public key → the private part sealed with this PC's keychain. This PC's own subscriptions stay in push_subscriptions
// (pwa/push.ts) under its own key (kv 'pwa' 'vapid').
// Owns: reading the held subscriptions and keys, this PC's own as they travel, and sending to a list of subscriptions each
// under its own key (the request itself: pwa/push.ts pushOne, its signature pwa/vapid.ts). Never: logs a payload or a key,
// or decides who gets what (callers pick targets).

import type { RuntimeServices } from '../contracts.ts';
import { json, type Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import '../contracts/numbers.ts'; // services.numbers (module augmentation)
import { severalCeos } from '../company/rules.ts';
import { ownDevice } from '../devices/phones/whose.ts';
import { pushOne, type PushFetch, type PushSubscriptionData } from './push.ts';
import { vapidHeader, type KeyPair } from './vapid.ts';

/** One subscription: `key` the VAPID public key it was made under; `device` the phone's number; `person` a person's device. */
export interface HeldSub { endpoint: string; data: PushSubscriptionData; key: string; device?: number; deviceId?: string; person?: string }
type Services = Pick<RuntimeServices, 'db' | 'host' | 'clock' | 'log'>;

export const SUBS_NS = 'sync.push';
export const KEYS_NS = 'sync.vapid';

/** The subscriptions held from my other PCs. */
export function heldSubs(db: Db): HeldSub[] {
  return new KvRepo(db).list<HeldSub>(SUBS_NS, '').map(({ value }) => value).filter((sub) => Boolean(sub?.endpoint));
}

/** This PC's own VAPID public key (none before the first phone subscribed). */
export function ownPub(db: Db): string | undefined {
  return new KvRepo(db).get<{ publicKey: string }>('pwa', 'vapid')?.publicKey;
}

/** This PC's own VAPID key pair (none before the first phone subscribed). */
export async function ownKey(s: Pick<Services, 'db' | 'host'>): Promise<KeyPair | undefined> {
  const stored = new KvRepo(s.db).get<{ publicKey: string; privateCipher: string }>('pwa', 'vapid');
  if (!stored) return undefined;
  try { return { pub: stored.publicKey, priv: await s.host.decrypt(Buffer.from(stored.privateCipher, 'base64')) }; } catch { return undefined; }
}

/** The VAPID keys held from my other PCs, by public key. */
export async function heldKeys(s: Pick<Services, 'db' | 'host'>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const { key, value } of new KvRepo(s.db).list<{ cipher: string }>(KEYS_NS, '')) {
    try { out.set(key, await s.host.decrypt(Buffer.from(value.cipher, 'base64'))); } catch { /* sealed by another keychain: gone */ }
  }
  return out;
}

const LIVE_DEVICE_TOKEN = `EXISTS (SELECT 1 FROM tokens t WHERE t.device_id = p.device_id AND t.kind = 'device' AND t.revoked_at IS NULL
  AND (t.expires_at IS NULL OR t.expires_at > ?))`;

/**
 * This PC's own subscriptions (push_subscriptions) under its key, by the rule pwa/push.ts sends by: the owner's own (no
 * device) and those of a device with a live device token; a person's device (any person token, revoked or not) only
 * while its person token lives, and then it carries its person. A removed or expired device's subscription stays out.
 */
export function localSubs(db: Db, key: string, now: number): HeldSub[] {
  return db.all<{ endpoint: string; data: string; device_id: string | null; person: string | null; personal: number; owner: number }>(
    `SELECT p.endpoint, p.data, p.device_id,
       (SELECT json_extract(t.scope, '$.personId') FROM tokens t WHERE t.device_id = p.device_id AND t.kind = 'person' AND t.revoked_at IS NULL LIMIT 1) AS person,
       EXISTS (SELECT 1 FROM tokens t WHERE t.device_id = p.device_id AND t.kind = 'person') AS personal,
       (p.device_id IS NULL OR ${LIVE_DEVICE_TOKEN}) AS owner
     FROM push_subscriptions p`,
    [now],
  ).flatMap((row) => {
    const data = json<PushSubscriptionData | undefined>(row.data, undefined);
    if (!data || (Number(row.personal) ? !row.person : !Number(row.owner))) return [];
    return [{ endpoint: row.endpoint, data, key, ...(row.device_id ? { deviceId: row.device_id } : {}), ...(row.person ? { person: String(row.person) } : {}) }];
  });
}

/**
 * The owner's targets among held subscriptions: no person, and a device of this PC's own user that the numbers list has
 * not removed – the same list on every PC, so a removed phone is nobody's. One without a device (a CEO's own browser)
 * does not say whose it is: it counts while the company has one CEO. `user`: another CEO's phones instead (person-push.ts).
 */
export function ownerHeld(s: Partial<Pick<RuntimeServices, 'numbers'>>, subs: HeldSub[], user = s.numbers?.self()?.user): HeldSub[] {
  const { numbers } = s;
  const several = numbers !== undefined && severalCeos(numbers);
  return subs.filter((sub) => {
    if (sub.person) return false;
    if (sub.device === undefined) return !several;
    const device = numbers?.device(sub.device);
    if (!numbers || !device || device.removedAt !== undefined || numbers.held?.(device) || numbers.user(device.user)?.role !== 'ceo') return false;
    return !several || device.user === user;
  });
}

/** Every phone and browser of the owner this PC can push to: its own subscriptions and those held from my other PCs. `user`: another CEO's, held here. */
export async function ownerSubs(s: Pick<Services, 'db' | 'host' | 'clock'> & Partial<Pick<RuntimeServices, 'numbers'>>, user?: number): Promise<HeldSub[]> {
  if (user !== undefined) return ownerHeld(s, heldSubs(s.db), user);
  const now = s.clock.now();
  const own = await ownKey(s);
  const mine = (sub: HeldSub): boolean => !sub.person && (!sub.deviceId || ownDevice({ db: s.db, numbers: () => s.numbers }, sub.deviceId));
  return [...(own ? localSubs(s.db, own.pub, now) : []).filter(mine), ...ownerHeld(s, heldSubs(s.db))];
}

/**
 * Sends `payload` to each target under its own key (a target whose key this PC does not hold is skipped); a held
 * subscription the push service no longer knows (404/410) is dropped here. Returns how many were delivered.
 * `signal`: once it fired, nothing goes out any more (a ring's: this device was removed while its keys were read).
 */
export async function pushTo(s: Services, targets: HeldSub[], payload: unknown, options: { urgent?: boolean; fetch?: PushFetch; ttl?: number; signal?: AbortSignal } = {}): Promise<number> {
  if (!targets.length) return 0;
  const keys = await heldKeys(s);
  const own = await ownKey(s);
  if (options.signal?.aborted) return 0; // the last wait before the sends
  if (own) keys.set(own.pub, own.priv);
  const send = options.fetch ?? (globalThis.fetch as unknown as PushFetch);
  const body = Buffer.from(JSON.stringify(payload));
  const gone: string[] = [];
  let delivered = 0;
  await Promise.all(targets.map(async (target) => {
    const priv = keys.get(target.key);
    if (!priv) return;
    try {
      const sent = await pushOne(send, { ...target.data, endpoint: target.endpoint }, body, { authorization: vapidHeader(target.endpoint, s.clock.now(), { pub: target.key, priv }), urgent: options.urgent, ttl: options.ttl });
      if (sent === 'gone') gone.push(target.endpoint);
      else if (sent === 'delivered') delivered++;
      else s.log.debug('held push rejected', { status: sent });
    } catch (error) {
      s.log.debug('held push failed', { error: String((error as Error)?.message ?? error) });
    }
  }));
  const kv = new KvRepo(s.db);
  for (const endpoint of gone) kv.delete(SUBS_NS, endpoint); // its own PC finds it gone too, and that removal travels
  return delivered;
}
