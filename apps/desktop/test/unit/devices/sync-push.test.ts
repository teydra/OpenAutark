// Push subscriptions and their VAPID keys as units of the version-vector sync (devices/sync/kinds/push.ts, pwa/held.ts;
// D3: the phone belongs to the company, not to one PC), on the rig's devices: the subscriptions a PC holds (its owner's
// browser, a phone with a live token – by its number in the numbers list) and the key they were made under reach my other
// PC, which can then push to them under that key; a phone whose token goes stops being one of them there too; a member's
// device gets neither; the private key is never stored or sent in the clear outside the encrypted channel. An iPhone's
// ring token (pwa/ring-tokens.ts) travels the same way.

import { test } from 'node:test';
import { createECDH } from 'node:crypto';
import assert from 'node:assert/strict';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import { VapidKeys } from '../../../src/runtime/pwa/vapid.ts';
import { heldKeys, heldSubs, ownerHeld, pushTo } from '../../../src/runtime/pwa/held.ts';
import { ringTokenOf, setRingToken } from '../../../src/runtime/pwa/ring-tokens.ts';
import { fakeHost } from './fakes.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';
const PHONE = { n: 9, user: 1, kind: 'phone' as const, name: 'Pixel', key: 'key_pixel', commOnly: false, addedAt: 1, ref: 'dev_phone0001' };
const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };
const browser = createECDH('prime256v1');
browser.generateKeys();
const keys = { p256dh: browser.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 2).toString('base64url') }; // a browser's subscription keys

/** A device with a keychain (the push kinds are on), knowing the phone's number. */
function withKeychain(net: Net, id: string): Pc {
  const pc = makePc(net, id);
  Object.assign(pc.h.services, { host: { ...pc.h.services.host, ...fakeHost() } });
  pc.numbers.know({ list: 'devices', entry: PHONE });
  pc.restart();
  return pc;
}

const subscribe = (pc: Pc, n: number, device: string | null) => pc.h.db.run('INSERT INTO push_subscriptions (id, device_id, endpoint, data, created_at) VALUES (?, ?, ?, ?, 1)',
  [`ps_${n}`, device, `https://fcm.googleapis.com/fcm/send/${n}`, JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys })]);

test('an iPhone\'s ring token reaches my other PC, not a member\'s device, and leaves with it', async () => {
  const net = new Net();
  const [a, b, e] = ['dev_a', 'dev_b', 'dev_e'].map((id) => makePc(net, id));
  link(a, b);
  link(a, e, LENA);
  const entry = { token: 'ab'.repeat(32), env: 'production' as const };
  setRingToken(a.h.services as never, PHONE.key, entry);
  await settled();
  assert.deepEqual([ringTokenOf(b.h, PHONE.key), ringTokenOf(e.h, PHONE.key)], [entry, undefined]);
  setRingToken(a.h.services as never, PHONE.key, undefined);
  await settled();
  assert.equal(ringTokenOf(b.h, PHONE.key), undefined);
});

test('a PC\'s push subscriptions and their key reach my other PC, which pushes to them under that key; a phone whose token goes leaves there too', async () => {
  const net = new Net();
  const a = withKeychain(net, 'dev_a');
  const b = withKeychain(net, 'dev_b');
  const e = withKeychain(net, 'dev_e');
  const vapid = await VapidKeys.load({ db: a.h.db, host: a.h.services.host as never, clock: a.h.clock });
  subscribe(a, 1, null); // the owner's own browser
  subscribe(a, 2, PHONE.ref);
  a.h.db.run("INSERT INTO tokens (id, device_id, kind, hash, scope, created_at) VALUES ('tok_p', ?, 'device', ?, '[]', 1)", [PHONE.ref, 'c'.repeat(64)]);
  a.h.bus.emit('pwa.updated', {} as never); // the first phone made this PC's key
  link(a, b);
  link(a, e, LENA);
  await settled();
  assert.deepEqual(heldSubs(b.h.db).map((sub) => [sub.endpoint.slice(-1), sub.key === vapid.publicKey, sub.device]).sort(), [['1', true, undefined], ['2', true, 9]], 'both, with the key and the phone\'s number');
  assert.equal(heldSubs(b.h.db).find((sub) => sub.device === 9)?.deviceId, PHONE.ref, 'its device as the numbers list names it');
  assert.equal((await heldKeys(b.h.services as never)).has(vapid.publicKey), true, 'the key it was made under, sealed here');
  assert.ok(!JSON.stringify(b.h.db.all("SELECT value FROM kv WHERE ns = 'sync.vapid'")).includes((await heldKeys(b.h.services as never)).get(vapid.publicKey)!), 'never in the clear');
  assert.deepEqual(heldSubs(e.h.db), [], 'a member\'s device gets no subscription');
  assert.equal((await heldKeys(e.h.services as never)).size, 0, 'nor a key');

  const sent: string[] = [];
  const fetch = async (_url: string, init: { headers: Record<string, string> }) => { sent.push(init.headers.Authorization); return { ok: true, status: 201 }; };
  setHolds(b.numbers, new Map([[PHONE.key, { ref: PHONE.ref }]]));
  const targets = ownerHeld(b.h.services, heldSubs(b.h.db));
  assert.deepEqual(targets.map((sub) => sub.endpoint.slice(-1)), ['1'], 'only the browser while the phone is on hold');
  assert.equal(heldSubs(b.h.db).length, 2, 'the subscription stays here');
  setHolds(b.numbers, new Map()); // Keep
  const delivered = await pushTo(b.h.services as never, ownerHeld(b.h.services, heldSubs(b.h.db)), { title: 'hi' }, { fetch });
  assert.equal(delivered, 2, 'B pushes to A\'s phones itself');
  assert.ok(sent.every((header) => header.endsWith(`k=${vapid.publicKey}`)), 'signed with the key they were made under');

  a.h.db.run("UPDATE tokens SET revoked_at = 5 WHERE id = 'tok_p'"); // the phone was removed on A
  a.h.bus.emit('pwa.updated', {} as never);
  await settled();
  assert.deepEqual(heldSubs(b.h.db).map((sub) => sub.endpoint.slice(-1)), ['1'], 'its subscription left B too');
});
