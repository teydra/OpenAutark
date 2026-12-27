// A pairing request that ends around its Accept (0.3.68): cancelled on the phone before, while and after the PC stores it, and
// an answer accepted in the request's last seconds that the phone collects in many pieces. The phone speaks straight to the
// desk's handler; clock and timers are the rig's, moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { b64url, generateEd25519, rawPublic } from '../../../src/runtime/devices/keys.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { openGrant } from '../../../src/shared/company/index.ts';
import { sas } from '../../../src/shared/link/index.ts';
import { LINK_START_MS } from '../../../src/runtime/remote/profile-phone.ts';
import { DELIVERY_GRACE_MS, DELIVERY_MAX_MS, REQUEST_TTL_MS } from '../../../src/runtime/remote/requests.ts';
import { acceptOn, World, settle, shows, type Dev, type HandTimers } from './rig.ts';
import { account, handset, newKey as key } from './siblings.ts';

type Body = Record<string, unknown>;
const removals = (count: number) => Array.from({ length: count }, () => ({ key: key(), at: 1_797_000_000_000, by: key(), sig: b64url(Buffer.alloc(64, 7)) }));
const phonesOf = (dev: Dev) => dev.repo.list({ kinds: ['phone'] }).length;
const peopleOf = (dev: Dev) => dev.db.all('SELECT id FROM people').length;
const timersOf = (dev: Dev) => (dev.remote as unknown as { deps: { timers: HandTimers } }).deps.timers;
const desk = () => new World({ realNumbers: true }).add('Desk', 'http://10.0.0.1:47812');

/** A phone that asked `dev` up to the code both show: `own` with the My ID of its person, else as the new person Bea. */
async function shown(dev: Dev, own = false) {
  const keys = generateEd25519();
  const info = { id: 'dev_phone00000000000001', name: 'Pixel', kind: 'phone' as const, pub: b64url(rawPublic(keys.publicKey)), addresses: [] };
  const send = async (body: Body) => JSON.parse(JSON.stringify(await dev.remote.handle(body, { address: 'relay:1' }))) as Body;
  const eph = await sas.newEphemeral();
  const ids = dev.company.ids();
  const first = await send({ kind: 'remote1', v: 2, device: info, eph: b64url(eph.pub), code: own ? ids.myId : ids.companyId, ...(own ? { accountPhone: true } : {}) });
  assert.equal(first.ok, true, JSON.stringify(first.error));
  const transcript = await sas.transcript(first.device as never, info, sas.bytesOf(first.eph)!, eph.pub, first.commit as string, own ? `personal:${first.user}` : 'company');
  const session = first.session as string;
  const secret = await sas.sessionKey(eph.privateKey, sas.bytesOf(first.eph)!, transcript);
  const nb = sas.newNonce();
  const second = await send({ kind: 'remote2', session, nb: b64url(nb), sig: b64url(sign(null, sas.signedBytes('B', transcript), keys.privateKey)), ...(own ? {} : { name: 'Bea', new: false, mac: await sas.mac(secret, 'remote-name', session, 'Bea', false) }) });
  assert.equal(second.ok, true, JSON.stringify(second.error));
  const code = await sas.matchCode(transcript, sas.bytesOf(second.na, 16)!, nb);
  shows.set(info.id, () => code);
  return {
    id: dev.shown[0].id, secret, transcript,
    wait: async () => send({ kind: 'remote3', session, mac: await sas.mac(secret, 'remote-wait', session), parts: true }),
    part: async (n: number) => send({ kind: 'remote3', session, part: n, mac: await sas.mac(secret, 'remote-part', session, n) }),
    cancel: async () => send({ kind: 'remoteCancel', session, mac: await sas.mac(secret, 'remote-cancel', session) }),
  };
}

/** The keychain hangs: `go` lets it answer. */
function hang(dev: Dev): { go(): void; asked(): boolean } {
  const ready = dev.company.keys.ready.bind(dev.company.keys);
  let asked = false;
  let go = () => undefined as void;
  const gate = new Promise<void>((resolve) => { go = resolve; });
  dev.company.keys.ready = async () => { asked = true; await gate; return ready(); };
  return { go: () => go(), asked: () => asked };
}

test('Back on the phone during the open wait: the row goes, a later Accept adds nothing and says so', async () => {
  const dev = await desk();
  const phone = await shown(dev);
  const people = peopleOf(dev);
  const waiting = phone.wait();
  await settle(2);
  assert.equal(dev.remote.state().incoming.length, 1);
  assert.equal((await phone.cancel()).ok, true);
  assert.equal((await waiting).status, 'expired');
  assert.equal(dev.remote.state().incoming.length, 0);
  assert.throws(() => acceptOn(dev, phone.id), /no longer open/);
  assert.deepEqual([phonesOf(dev), peopleOf(dev), dev.notes], [0, people, []]);
});

test('cancelled after Accept while the keychain still hangs: no phone, no person, no notice', async () => {
  const dev = await desk();
  const phone = await shown(dev);
  const people = peopleOf(dev);
  const keychain = hang(dev);
  acceptOn(dev, phone.id);
  const waiting = phone.wait();
  await settle(4);
  assert.ok(keychain.asked(), 'storing has begun');
  await phone.cancel();
  keychain.go();
  assert.equal((await waiting).status, 'expired');
  assert.deepEqual([phonesOf(dev), peopleOf(dev), dev.notes], [0, people, []]);
});

test('a request that ends while the keychain hangs stores nothing either, and its person hears it', async () => {
  const dev = await desk();
  const phone = await shown(dev);
  const people = peopleOf(dev);
  const keychain = hang(dev);
  acceptOn(dev, phone.id);
  const waiting = phone.wait();
  await settle(4);
  dev.clock.advance(REQUEST_TTL_MS + 1);
  keychain.go();
  assert.equal((await waiting).status, 'declined');
  assert.deepEqual([phonesOf(dev), peopleOf(dev), dev.notes.map((note) => note.title)], [0, people, ['Pixel was not added']]);
});

test('an Accept after the end is refused, also when neither a timer nor a request has ended it yet', async () => {
  const dev = await desk();
  const phone = await shown(dev);
  dev.clock.advance(REQUEST_TTL_MS + 1);
  assert.throws(() => acceptOn(dev, phone.id), /no longer open/);
  assert.equal((await phone.wait()).status, 'expired');
  assert.equal(phonesOf(dev), 0);
});

test('an Accept at the very end of one wait still leaves the phone time for a company that starts slowly', async () => {
  const PHONE_LISTENS_MS = 70_000; // RemotePair of both phone apps: one remote3, and Android does not ask again after it
  const SLOW_LINK_MS = 5_000 + LINK_START_MS + 5_000 + 8_000; // linkProfile at worst: a look, the start, a last look, the call
  const SPARE_MS = 5_000; // what the PC stores before it, and the way there and back
  const dev = await desk();
  const phone = await shown(dev, true);
  const { pending } = timersOf(dev);
  const waiting = phone.wait();
  for (let i = 0; i < 40 && pending.size < 2; i++) await settle(1);
  // The first wait replaces the short initial deadline with the full request lifetime.
  const timers = [...pending];
  assert.equal(timers.filter(([, timer]) => timer.ms === REQUEST_TTL_MS).length, 1, 'one request expiry');
  const held = timers.filter(([, timer]) => timer.ms !== REQUEST_TTL_MS);
  assert.equal(held.length, 1, 'the wait is held by one timer');
  const [[id, { fn, ms }]] = held;
  assert.ok(ms + SLOW_LINK_MS + SPARE_MS <= PHONE_LISTENS_MS, `held for ${ms / 1000} s`);
  pending.delete(id);
  fn();
  assert.equal((await waiting).status, 'pending', 'and then the phone asks again');
  await acceptOn(dev, phone.id, { accountLink: async () => [] });
  assert.equal((await phone.wait()).status, 'accepted');
});

test('cancelled once its company has stored it: the phone stays there, and the account adds it nowhere else', async () => {
  const dev = await desk();
  const phone = await shown(dev, true);
  let opened = () => undefined as void;
  const opening = new Promise<void>((resolve) => { opened = resolve; });
  let wanted: boolean | undefined;
  acceptOn(dev, phone.id, { accountLink: async (_info, still) => { await opening; wanted = still?.(); return []; } });
  const waiting = phone.wait();
  for (let i = 0; i < 40 && !phonesOf(dev); i++) await settle(1);
  await phone.cancel();
  opened();
  await waiting;
  assert.equal(wanted, false, 'the siblings hear that nobody wants it any more');
  assert.deepEqual([phonesOf(dev), dev.notes.length], [1, 1], 'stored before the cancel: in Settings > Devices, removable there');
});

test('cancelled while a sibling company waits for its own keychain: not stored there, and no notice', async (t) => {
  const dev = await desk();
  const { link, redeemed } = await account(t, dev);
  const keychain = hang(dev);
  let wanted = true;
  const linking = link(handset(), () => wanted);
  // until the sibling waits for its keychain; on the old code it had redeemed its ticket by then
  for (let i = 0; i < 400 && !keychain.asked(); i++) await new Promise((resolve) => { setTimeout(resolve, 5); });
  assert.ok(keychain.asked(), 'the sibling has begun');
  wanted = false;
  keychain.go();
  assert.deepEqual(await linking, [null]);
  assert.deepEqual([phonesOf(dev), dev.notes, redeemed()], [0, [], 1], 'asked its issuer once, after the wait');
});

test('a sibling company whose keychain was slow still adds a phone that waits', async (t) => {
  const dev = await desk();
  const { link } = await account(t, dev);
  const keychain = hang(dev);
  const linking = link(handset(), () => true);
  for (let i = 0; i < 400 && !keychain.asked(); i++) await new Promise((resolve) => { setTimeout(resolve, 5); });
  keychain.go();
  const [grant] = await linking;
  assert.ok(grant, 'a grant of its own');
  assert.deepEqual([phonesOf(dev), dev.notes.length], [1, 1]);
});

/** Accepted 2 s before the request ends, with an answer of some 36 pieces. */
async function late(dev: Dev) {
  new KvRepo(dev.db).set('company', 'removals', removals(1_350), 1);
  const phone = await shown(dev);
  dev.clock.advance(REQUEST_TTL_MS - 2_000);
  acceptOn(dev, phone.id);
  const first = await phone.wait();
  assert.equal(first.status, 'accepted', String(first.reason));
  return { ...phone, parts: first.parts as number };
}

test('accepted in the last seconds, the whole of a long answer still arrives at 3 s a piece', async (t) => {
  const dev = await desk();
  const phone = await late(dev);
  assert.ok(phone.parts >= 34, `${phone.parts} pieces`);
  let sealed = '';
  for (let n = 0; n < phone.parts; n++) {
    dev.clock.advance(3_000);
    const reply = await phone.part(n);
    assert.equal(reply.status, 'part', `piece ${n} of ${phone.parts}`);
    sealed += reply.grant as string;
  }
  assert.ok(await openGrant(phone.secret, phone.transcript, sealed));
  t.diagnostic(`${phone.parts} pieces in ${phone.parts * 3} s`);
  assert.equal(timersOf(dev).pending.size, 1, 'one timer, moved along');
  dev.clock.advance(DELIVERY_GRACE_MS + 1);
  assert.equal((await phone.part(0)).status, 'expired', 'and then it ends');
});

test('collected in the last seconds while the account\'s other companies are slow, a long answer still arrives whole', async () => {
  const dev = await desk();
  new KvRepo(dev.db).set('company', 'removals', removals(1_350), 1);
  const phone = await shown(dev, true);
  acceptOn(dev, phone.id, { accountLink: async () => { dev.clock.advance(10_000); return []; } });
  dev.clock.advance(REQUEST_TTL_MS - 2_000);
  const first = await phone.wait();
  assert.equal(first.status, 'accepted', String(first.reason));
  const parts = first.parts as number;
  assert.ok(parts >= 34, `${parts} pieces`);
  let sealed = '';
  for (let n = 0; n < parts; n++) {
    const reply = await phone.part(n);
    assert.equal(reply.status, 'part', `piece ${n} of ${parts}`);
    sealed += reply.grant as string;
  }
  assert.ok(await openGrant(phone.secret, phone.transcript, sealed));
  assert.equal(timersOf(dev).pending.size, 1, 'one timer, moved along');
  dev.clock.advance(DELIVERY_GRACE_MS + 1);
  assert.equal((await phone.part(0)).status, 'expired', 'and then it ends');
});

test('asking for the same piece again does not keep an answer open', async () => {
  const dev = await desk();
  const phone = await late(dev);
  assert.equal((await phone.part(0)).status, 'part');
  for (let spent = 20_000; spent < DELIVERY_GRACE_MS; spent += 20_000) {
    dev.clock.advance(20_000);
    assert.equal((await phone.part(0)).status, 'part');
  }
  dev.clock.advance(20_001);
  assert.equal((await phone.part(0)).status, 'expired');
  assert.equal((await phone.part(1)).status, 'expired');
});

test('a piece now and then keeps an answer no longer than its upper limit', async () => {
  const dev = await desk();
  const phone = await late(dev);
  const step = DELIVERY_GRACE_MS - 1_000;
  let spent = 0;
  for (let n = 0; spent + step < DELIVERY_MAX_MS; n++) {
    dev.clock.advance(step);
    spent += step;
    assert.equal((await phone.part(n)).status, 'part', `after ${spent / 1000} s`);
  }
  dev.clock.advance(DELIVERY_MAX_MS - spent + 1);
  assert.equal((await phone.part(30)).status, 'expired', 'a new piece, but past the limit');
});
