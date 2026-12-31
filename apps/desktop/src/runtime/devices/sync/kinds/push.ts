// Push subscriptions and their VAPID keys as kinds of the version-vector sync (identity-sync P6b; D3, owner 06.11.2026:
// the phone belongs to the company, not to one PC), between the CEO users' PCs only – like secrets (access.ts):
// - 'push': one unit per subscription, keyed by its endpoint – the subscription, the VAPID public key it was made under
//   and the phone's device number from the numbers list (a person's device carries its person). This PC's own
//   subscriptions (push_subscriptions, pwa/push.ts) travel while they reach someone (pwa/held.ts localSubs: a live device
//   token, the owner's own, a person's live token); one that stops is a removal. Arriving ones are held in kv 'sync.push'
//   (pwa/held.ts), so the PC that decides a notification pushes to every phone (devices/sync/notify.ts, calls/ring.ts,
//   pwa/read-clear.ts).
// - 'vapid': one unit per key pair, keyed by its public key – the private part read and written through the keychain
//   (sealed at rest, in kv 'pwa' for this PC's own and 'sync.vapid' for the others'), never logged; a key pair never
//   changes, so only its presence counts.
// - 'ringtoken': one unit per iPhone that rings through Apple's call screen, keyed by the phone's public key – its token
//   from Apple (pwa/ring-tokens.ts). It needs no keychain, so it travels where the push kinds cannot.
// Owns: these units. Never: sends a push, or logs a key, a token or a subscription's keys.

import type { RuntimeServices } from '../../../contracts.ts';
import { KvRepo } from '../../../store/kv.ts';
import { parseSubscription } from '../../../pwa/push.ts';
import { heldSubs, KEYS_NS, localSubs, ownPub, SUBS_NS, type HeldSub } from '../../../pwa/held.ts';
import '../../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { ringKeys, ringToken, ringTokenOf, RING_NS } from '../../../pwa/ring-tokens.ts';
import type { Changed, Kind, State } from './kind.ts';
import { errorText } from '../../basics.ts';

/** A subscription as it travels. */
const stateOf = (sub: Pick<HeldSub, 'data' | 'key' | 'device' | 'person'>): State =>
  ({ data: sub.data, key: sub.key, ...(sub.device !== undefined ? { device: sub.device } : {}), ...(sub.person ? { person: sub.person } : {}) } as unknown as State);

/** This PC's own subscriptions as they travel: with the phone's number; a device without one stays here (it could be anyone's). */
function ownSubs(s: RuntimeServices): Map<string, State> {
  const pub = ownPub(s.db);
  const out = new Map<string, State>();
  if (!pub) return out;
  for (const sub of localSubs(s.db, pub, s.clock.now())) {
    const device = sub.deviceId ? s.numbers?.deviceByRef(sub.deviceId)?.n : undefined;
    if (sub.deviceId && device === undefined) continue;
    out.set(sub.endpoint, stateOf({ ...sub, device }));
  }
  return out;
}

function pushKind(s: RuntimeServices): Kind {
  const kv = new KvRepo(s.db);
  const ownRow = (endpoint: string) => Boolean(s.db.get('SELECT 1 FROM push_subscriptions WHERE endpoint = ?', [endpoint]));
  const held = (endpoint: string) => kv.get<HeldSub>(SUBS_NS, endpoint);
  return {
    name: 'push',
    read: (endpoint) => {
      if (ownRow(endpoint)) return ownSubs(s).get(endpoint);
      const sub = held(endpoint);
      return sub && stateOf(sub);
    },
    has: (endpoint) => ownRow(endpoint) || Boolean(held(endpoint)),
    keys: () => [...ownSubs(s).keys(), ...heldSubs(s.db).map((sub) => sub.endpoint)],
    retract: true, // an own subscription that stops reaching anyone (its token revoked) goes for the others
    write: (endpoint, state) => {
      if (ownRow(endpoint)) return; // this PC's own wins
      const data = parseSubscription({ endpoint, keys: (state.data as { keys?: unknown } | undefined)?.keys });
      const key = state.key;
      const device = state.device;
      if (typeof key !== 'string' || key.length > 200 || key === ownPub(s.db)) throw new Error('not a push subscription');
      if (device !== undefined && !Number.isSafeInteger(device)) throw new Error('not a push subscription');
      const deviceId = typeof device === 'number' ? s.numbers?.device(device)?.ref : undefined;
      kv.set(SUBS_NS, endpoint, {
        endpoint, data, key, ...(typeof device === 'number' ? { device } : {}), ...(deviceId ? { deviceId } : {}),
        ...(typeof state.person === 'string' && state.person.length <= 64 ? { person: state.person } : {}),
      } satisfies HeldSub, s.clock.now());
    },
    drop: (endpoint) => { kv.delete(SUBS_NS, endpoint); },
    emit: () => {},
    listen: (changed: Changed) => {
      const look = () => {
        try {
          const known = s.db.all<{ id: string }>("SELECT id FROM feed WHERE kind = 'push' AND gone = 0").map((row) => row.id);
          for (const endpoint of new Set([...ownSubs(s).keys(), ...known])) changed('push', endpoint, !ownRow(endpoint) && !held(endpoint));
        } catch (error) {
          s.log.warn('push subscriptions not looked at', { error: errorText(error) });
        }
      };
      const offs = [s.bus.on('pwa.updated', look), s.bus.on('device.upserted', look)];
      return () => { for (const off of offs) off(); };
    },
  };
}

function vapidKind(s: RuntimeServices): Kind {
  const kv = new KvRepo(s.db);
  const ownCipher = (pub: string) => {
    const stored = kv.get<{ publicKey: string; privateCipher: string }>('pwa', 'vapid');
    return stored?.publicKey === pub ? stored.privateCipher : undefined;
  };
  const cipherOf = (pub: string) => ownCipher(pub) ?? kv.get<{ cipher: string }>(KEYS_NS, pub)?.cipher;
  return {
    name: 'vapid',
    async: true,
    read: async (pub) => {
      const cipher = cipherOf(pub);
      if (!cipher) return undefined;
      try { return { priv: await s.host.decrypt(Buffer.from(cipher, 'base64')) }; } catch { return undefined; } // sealed by another keychain
    },
    compared: () => ({}), // a key pair never changes: only that it is here counts
    has: (pub) => Boolean(cipherOf(pub)),
    keys: () => [...(ownPub(s.db) ? [ownPub(s.db)!] : []), ...kv.list(KEYS_NS, '').map(({ key }) => key)],
    write: async (pub, state) => {
      if (ownCipher(pub)) return;
      if (typeof state.priv !== 'string' || state.priv.length > 200 || pub.length > 200) throw new Error('not a push key');
      kv.set(KEYS_NS, pub, { cipher: Buffer.from(await s.host.encrypt(state.priv)).toString('base64') }, s.clock.now());
    },
    drop: (pub) => { if (!ownCipher(pub)) kv.delete(KEYS_NS, pub); },
    emit: () => {},
    listen: (changed: Changed) => s.bus.on('pwa.updated', () => { const pub = ownPub(s.db); if (pub) changed('vapid', pub); }), // the first phone made this PC's key
  };
}

export function ringTokenKind(s: RuntimeServices): Kind {
  const kv = new KvRepo(s.db);
  return {
    name: 'ringtoken',
    read: (key) => { const held = ringTokenOf(s, key); return held && ({ token: held.token, env: held.env } as unknown as State); },
    has: (key) => Boolean(ringTokenOf(s, key)),
    keys: () => ringKeys(s),
    write: (key, state) => {
      const entry = ringToken(state.token, state.env);
      if (!entry || key.length > 200) throw new Error('not a ring token');
      kv.set(RING_NS, key, entry, s.clock.now());
    },
    drop: (key) => { kv.delete(RING_NS, key); },
    emit: () => {},
    listen: (changed: Changed) => s.bus.on('phone.ringToken', ({ key }) => changed('ringtoken', key, !ringTokenOf(s, key))),
  };
}

/** The push kinds, keys first. */
export function pushKinds(s: RuntimeServices): Kind[] {
  return [vapidKind(s), pushKind(s)];
}
