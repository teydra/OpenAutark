// The accepted answer of a pairing request: real loopback discovery, then a direct RTC channel for each exchange.
// Grants made by the real Accept of real companies – one, and an account with several. Found 18.12.2026: from about
// three used companies on, the answer needed a frame over the server's 16 KB (22,555 bytes for 3, 44,667 for 6), the server
// dropped it and the phone kept showing the code. A phone and a PC of 0.3.68 collect it in pieces; an older one hears at once.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { RtcSocket } from '../../../src/runtime/devices/rendezvous/rtc-socket.ts';
import { b64url, fingerprintOf, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { openGrant } from '../../../src/shared/company/index.ts';
import { sas } from '../../../src/shared/link/index.ts';
import { startRelay, until } from '../rendezvous/rig.ts';
import { acceptOn, World, linkedIds, settle, shows, type Dev, type HandTimers } from './rig.ts';

type Body = Record<string, unknown>;
type Grant = { company: { name: string }; companies?: Array<{ company: { name: string } }> };
interface Size { people: number; pcs: number; removed: number }
const SMALL: Size = { people: 2, pcs: 2, removed: 1 };
const USED: Size = { people: 4, pcs: 4, removed: 6 };
const FRAME_MAX = 16 * 1024; // direct text limit (rtc-socket.ts)
const NOT_LINKED = 'pairing request not linked';
/** So many signed removals make a grant longer than the 400,000 sealed characters openGrant takes. */
const HUGE = 1_450;
const key = () => b64url(rawPublic(generateEd25519().publicKey));
const removals = (count: number) => Array.from({ length: count }, () => ({ key: key(), at: 1_797_000_000_000, by: key(), sig: b64url(Buffer.alloc(64, 7)) }));

/** A company as it looks after some use: people, PCs with two addresses, signed removals. */
async function company(n: number, size: Size): Promise<Dev> {
  const dev = await new World({ realNumbers: true }).add(`Firma ${n}`, `http://10.0.${n}.1:47812`);
  for (let i = 0; i < size.people; i++) {
    const id = `per_${n}00000000${i}`;
    dev.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, ?, 'invited', '{}', 1, 1)`, [id, `Maria Musterfrau ${i}`]);
    giveUser(dev.db, id, 'human', 1);
  }
  for (let i = 0; i < size.pcs; i++) {
    const pub = key();
    dev.repo.upsert({
      id: `dev_pc${n}0000000000000${i}`, name: `Arbeitsplatz ${i}`, kind: 'pc', role: 'home', fingerprint: fingerprintOf(Buffer.from(pub, 'base64url')), publicKey: pub,
      addresses: [`http://192.168.1.${i + 10}:47812`, `http://100.100.1.${i + 10}:47812`], caps: {}, status: 'offline', self: false, pairedAt: 1, user: dev.numbers.self()!.user,
    });
  }
  new KvRepo(dev.db).set('company', 'removals', removals(size.removed), 1);
  return dev;
}
const account = (count: number, size: Size) => Promise.all(Array.from({ length: count }, (_, i) => company(i + 1, size)));
const phonesOf = (dev: Dev) => dev.repo.list({ kinds: ['phone'] }).length;
const peopleOf = (dev: Dev) => dev.db.all('SELECT id FROM people').length;

/** A phone finds the desk by its Personal ID on the loopback meeting server. */
async function meet(t: TestContext, desk: Dev) {
  // Space successive searches on the discovery clock only. Keep real ICE and exchange deadlines.
  let at = Date.now();
  const now = () => at;
  const relay = await startRelay(0, { now });
  const network = { now, stun: () => [] };
  const warned: string[] = [];
  const log = { debug: () => undefined, info: () => undefined, error: () => undefined, warn: (message: string) => { warned.push(message); } } as never;
  (desk.remote as unknown as { target: { deps: { log: unknown } } }).target.deps.log = log;
  const quiet = { changed: () => undefined, presence: () => undefined, incoming: () => undefined };
  const deskClient = new RelayClient({
    ...network, identity: desk.identity, log,
    events: { ...quiet, pair: async (_from, message, source) => desk.remote.handle((message as { body: Body }).body, { address: `relay:${source}` }) }, // as rendezvous/service.ts pairIn
  });
  const keys = generateEd25519();
  const phoneClient = new RelayClient({ ...network, identity: { publicKey: rawPublic(keys.publicKey), sign: (data) => signEd25519(keys.privateKey, data) }, log, events: { ...quiet, pair: async () => ({}) } });
  t.after(async () => { deskClient.stop(); phoneClient.stop(); await relay.close(); });
  deskClient.setPeers([], true, undefined, desk.company.relay());
  for (const client of [deskClient, phoneClient]) client.configure(relay.url);
  for (const client of [deskClient, phoneClient]) await until(() => client.state().status, (s) => s === 'connected', 'registered');
  const code = await until(() => desk.company.ids().myId, Boolean, 'My ID');
  const [entry] = await phoneClient.find(code!);
  assert.equal(entry?.fp, desk.identity.fingerprint);
  const send = async (body: Body) => {
    const reply = await phoneClient.request(entry.fp, entry.box, { op: 'pair', body }, { timeoutMs: 12_000 });
    at += 10_000;
    return reply as Body;
  };
  return { send, warned, keys };
}

/** A phone's remote1 and remote2 with the desk's My ID, then Accept there for the account's other companies too. */
async function accepted(t: TestContext, [desk, ...others]: Dev[], siblings?: () => Promise<unknown[]>) {
  const line = await meet(t, desk);
  const info = { id: 'dev_phone00000000000001', name: 'Samsung SM-S918B', kind: 'phone' as const, pub: b64url(rawPublic(line.keys.publicKey)), addresses: [] };
  const eph = await sas.newEphemeral();
  const first = await line.send({ kind: 'remote1', v: 2, accountPhone: true, device: info, eph: b64url(eph.pub), code: desk.company.ids().myId });
  const transcript = await sas.transcript(first.device, info, sas.bytesOf(first.eph)!, eph.pub, first.commit as string, `personal:${first.user}`);
  const session = first.session as string;
  const secret = await sas.sessionKey(eph.privateKey, sas.bytesOf(first.eph)!, transcript);
  const nb = sas.newNonce();
  const second = await line.send({ kind: 'remote2', session, nb: b64url(nb), sig: b64url(sign(null, sas.signedBytes('B', transcript), line.keys.privateKey)) });
  assert.equal(second.ok, true);
  const code = await sas.matchCode(transcript, sas.bytesOf(second.na, 16)!, nb);
  shows.set(info.id, () => code);
  const wait = async (more: Body = {}) => line.send({ kind: 'remote3', session, mac: await sas.mac(secret, 'remote-wait', session), ...more });
  const part = async (n: number, mac?: string) => line.send({ kind: 'remote3', session, part: n, mac: mac ?? await sas.mac(secret, 'remote-part', session, n) });
  /** The answer as a phone of 0.3.68 collects it. */
  const collect = async () => {
    const reply = await wait({ parts: true });
    let sealed = reply.grant as string | undefined;
    if (reply.parts) { sealed = ''; for (let n = 0; n < (reply.parts as number); n++) sealed += (await part(n)).grant as string; }
    return { reply, sealed, grant: await openGrant(secret, transcript, sealed) as Grant | undefined };
  };
  assert.equal((await part(0)).status, 'expired', 'no piece before a person accepts');
  acceptOn(desk, desk.shown[0].id, siblings ? { accountLink: siblings } : others.length ? { accountLink: async (phone) => Promise.all(others.map((other) => other.remote.linkPhone(phone))) } : {});
  return { ...line, wait, part, collect, secret, transcript, session };
}

for (const [count, size, pieces] of [[1, SMALL, false], [1, USED, false], [3, SMALL, false], [3, USED, true], [6, SMALL, true], [6, USED, true]] as const) {
  test(`a phone gets the whole account over a direct channel: ${count} ${size === USED ? 'used' : 'small'}`, async (t) => {
    const devs = await account(count, size);
    const phone = await accepted(t, devs);
    const wire = t.mock.method(RtcSocket.prototype, 'send');
    const first = await phone.collect();
    assert.equal(first.reply.status, 'accepted');
    assert.equal(first.reply.parts !== undefined, pieces);
    assert.equal(first.reply.mac, await sas.mac(phone.secret, 'remote-accept', first.reply.device, b64url(phone.transcript)));
    assert.equal(first.grant?.company.name, 'Firma 1 Co');
    assert.deepEqual(first.grant?.companies?.map((entry) => entry.company.name) ?? [], devs.slice(1).map((dev) => `${dev.name} Co`));
    const sent = wire.mock.calls.map((call) => call.arguments[0])
      .filter((data) => typeof data === 'string' && JSON.parse(data).t === 'pairReply')
      .map((data) => Buffer.byteLength(data));
    assert.equal(sent.length, 1 + Number(first.reply.parts ?? 0), 'one direct reply to the wait and to each part request');
    assert.ok(Math.max(...sent) <= FRAME_MAX, `frames ${sent.join(', ')}`);
    t.diagnostic(`sealed grant ${first.sealed!.length} characters, longest frame ${Math.max(...sent)} of ${FRAME_MAX}`);
    const again = await phone.collect();
    assert.equal(again.sealed, first.sealed, 'a repeated wait gets the same answer');
    assert.deepEqual(devs.map(phonesOf), devs.map(() => 1), 'each company linked it once');
    assert.deepEqual(devs.map((dev) => dev.notes.length), devs.map(() => 1));
    assert.deepEqual(phone.warned, []);
  });
}

test('a piece goes to the session key only; past the end there is none', async (t) => {
  const phone = await accepted(t, await account(3, USED));
  const parts = (await phone.wait({ parts: true })).parts as number;
  assert.ok(parts > 1);
  assert.equal((await phone.part(0, 'x')).status, 'expired');
  assert.equal((await phone.part(1, await sas.mac(phone.secret, 'remote-part', phone.session, 0))).status, 'expired', 'the MAC names its piece');
  assert.equal((await phone.part(0, await sas.mac(phone.secret, 'remote-wait', phone.session))).status, 'expired');
  for (const n of [parts, -1, 0.5]) assert.equal((await phone.part(n)).status, 'expired');
  assert.equal((await phone.part(0)).status, 'part');
});

test('a phone from before 0.3.68 gets a small account whole, of a big one its main company at once – and the same again', async (t) => {
  const small = await accepted(t, await account(3, SMALL));
  const whole = await openGrant(small.secret, small.transcript, (await small.wait()).grant) as Grant;
  assert.equal(whole.companies?.length, 2);
  assert.deepEqual(small.warned, []);
  const phone = await accepted(t, await account(3, USED));
  const reply = await phone.wait();
  assert.deepEqual([reply.status, reply.parts], ['accepted', undefined]);
  const grant = await openGrant(phone.secret, phone.transcript, reply.grant) as Grant;
  assert.deepEqual([grant.company.name, grant.companies], ['Firma 1 Co', undefined]);
  assert.deepEqual(phone.warned, ['pairing answer shortened to its main company']);
  assert.equal((await phone.wait()).grant, reply.grant);
});

/** Nothing of the pairing stays at `dev`: no phone, no person, no "is now in the company" – and its person hears the phone's reason, once. */
function keptOut(dev: Dev, reason: unknown, people: number): void {
  assert.equal(phonesOf(dev), 0, 'no device in the list');
  assert.equal(peopleOf(dev), people, 'no new person');
  assert.deepEqual(dev.notes, [{ title: 'Samsung SM-S918B was not added', body: reason }]);
}

test('when not even the main company fits, an older phone is not stored and hears why, as the PC does; a new one still gets it', async (t) => {
  const big = { people: 10, pcs: 8, removed: 40 };
  const devs = await account(1, big);
  const phone = await accepted(t, devs);
  for (let i = 0; i < 2; i++) {
    const reply = await phone.wait();
    assert.equal(reply.status, 'declined');
    keptOut(devs[0], reply.reason, big.people);
    assert.match(String(reply.reason), /Update Autark on it/);
  }
  assert.deepEqual(phone.warned, [NOT_LINKED]);
  const updated = await accepted(t, await account(1, big));
  assert.equal((await updated.collect()).grant?.company.name, 'Firma 1 Co');
  assert.deepEqual(updated.warned, []);
});

test('a company too long for any device (over 400,000 sealed characters) stores no phone either: the same reason on both sides', async (t) => {
  const devs = await account(1, { ...SMALL, removed: HUGE });
  const phone = await accepted(t, devs);
  for (let i = 0; i < 2; i++) {
    const reply = await phone.wait({ parts: true });
    keptOut(devs[0], reply.reason, SMALL.people);
    assert.equal(reply.status, 'declined');
    assert.match(String(reply.reason), /too long to send/);
    assert.doesNotMatch(String(reply.reason), /Update/, 'an update would not help');
  }
  assert.deepEqual(phone.warned, [NOT_LINKED]);
});

test('an account too long for any device comes as its main company alone; a sibling too long by itself stores no phone', async (t) => {
  const phone = await accepted(t, [await company(1, SMALL), ...await Promise.all([2, 3].map((n) => company(n, { ...SMALL, removed: 800 })))]);
  const reply = await phone.wait({ parts: true });
  assert.deepEqual([reply.status, reply.parts], ['accepted', undefined]);
  const grant = await openGrant(phone.secret, phone.transcript, reply.grant) as Grant;
  assert.deepEqual([grant.company.name, grant.companies], ['Firma 1 Co', undefined]);
  assert.deepEqual(phone.warned, ['pairing answer shortened to its main company']);
  const sibling = await company(2, { ...SMALL, removed: HUGE });
  await assert.rejects(sibling.remote.linkPhone({ id: 'dev_phone00000000000001', name: 'Samsung SM-S918B', kind: 'phone', pub: key(), addresses: [] }), /too long to send/);
  assert.equal(phonesOf(sibling), 0);
});

test('siblings that fail altogether do not turn away a phone its main company has stored', async (t) => {
  const devs = await account(1, SMALL);
  const phone = await accepted(t, devs, async () => { throw new Error('siblings gone'); });
  const { reply, grant } = await phone.collect();
  assert.deepEqual([reply.status, grant?.company.name, grant?.companies], ['accepted', 'Firma 1 Co', undefined]);
  assert.equal(phonesOf(devs[0]), 1);
});

test('a new person is not made for a PC whose answer cannot be sent', async () => {
  const world = new World({ realNumbers: true });
  const desk = await world.add('Desk', 'http://10.0.0.1:47812');
  const laptop = await world.add('Laptop', 'http://10.0.0.2:47812', { setUp: false });
  await settle();
  new KvRepo(desk.db).set('company', 'removals', removals(HUGE), 1);
  await world.ask(laptop, desk.company.ids().companyId!, 'Bea');
  acceptOn(desk, desk.remote.state().incoming[0].id);
  await settle(30);
  const out = laptop.remote.state().outgoing;
  assert.equal(out?.status, 'declined');
  assert.match(out?.reason ?? '', /too long to send/);
  assert.deepEqual([linkedIds(desk), peopleOf(desk)], [[], 0]);
  assert.deepEqual(desk.notes.map((note) => note.title), ['Laptop was not added']);
});

/** Accept with `room` characters for the sealed answer, as requests.ts asks for it. */
const link = (dev: Dev, input: Body) => (dev.remote as unknown as { link(input: Body): Promise<Body> }).link(input);
const joiner = (kind: 'pc' | 'phone', name: string) => ({
  id: 'dev_new0000000000000001', name, kind, pub: key(), addresses: kind === 'pc' ? Array.from({ length: 8 }, (_, i) => `http://192.168.77.${i + 10}:47812`) : [],
});
test('an answer too long to send: the notice and the reason show a name\'s digits as dots', async () => {
  const world = new World({ realNumbers: true });
  const desk = await world.add('Desk', 'http://10.0.0.1:47812');
  const laptop = await world.add('Laptop 4821 1234', 'http://10.0.0.2:47812', { setUp: false });
  await settle();
  new KvRepo(desk.db).set('company', 'removals', removals(HUGE), 1);
  await world.ask(laptop, desk.company.ids().companyId!, 'Bea');
  acceptOn(desk, desk.remote.state().incoming[0].id);
  await settle(30);
  const reason = 'The company\'s lists of people and devices are too long to send to Laptop •••• ••••.';
  assert.equal(laptop.remote.state().outgoing?.reason, reason);
  assert.deepEqual(desk.notes.map(({ title, body }) => [title, body]), [['Laptop •••• •••• was not added', reason]]);
  const small = await company(1, SMALL);
  await assert.rejects(link(small, { kind: 'personal', user: 1, info: joiner('phone', 'Pixel 4821 1234'), room: 1 }), /^WorkforceError: The answer for Pixel •••• •••• is too long for its version/);
});
for (const [what, accept] of [
  ['my own phone', () => ({ kind: 'personal', user: 1, info: joiner('phone', 'Pixel') })],
  ["a new person's phone", () => ({ kind: 'company', newPerson: { name: 'Žofia "Zoë" Müller-Łukasiewicz' }, info: joiner('phone', 'Žofias Telefon 📱') })],
  ["a new person's PC", () => ({ kind: 'company', newPerson: { name: 'Bea' }, info: joiner('pc', 'Büro') })],
  ['a PC that joins again', (dev) => {
    const { id, name, publicKey, addresses } = dev.repo.get('dev_pc100000000000000')!;
    return { kind: 'personal', user: 1, info: { id, name, kind: 'pc', pub: publicKey, addresses } };
  }],
] as Array<[string, (dev: Dev) => Body]>) {
  test(`the size measured before anything is stored is never under the real one, and close to it: ${what}`, async () => {
    const alike = () => company(1, USED); // the same lengths each time, other keys
    const open = await alike();
    const real = Math.ceil((Buffer.byteLength(JSON.stringify(await link(open, accept(open)))) + 16) * 4 / 3);
    const tight = await alike();
    const before = [tight.repo.list().length, peopleOf(tight)];
    await assert.rejects(link(tight, { ...accept(tight), room: real - 1 }), /too long for its version/);
    assert.deepEqual([tight.repo.list().length, peopleOf(tight), tight.notes.length], [...before, 0]);
    const roomy = await alike();
    await link(roomy, { ...accept(roomy), room: real + 250 });
    assert.equal(roomy.notes.length, 1);
  });
}

for (const failures of [2, 99]) {
  test(`a PC joins with a long grant in pieces; ${failures === 2 ? 'a piece that fails is asked for again' : 'one that never comes ends the request'}`, async () => {
    const world = new World({ realNumbers: true });
    const desk = await world.add('Desk', 'http://10.0.0.1:47812');
    const laptop = await world.add('Laptop', 'http://10.0.0.2:47812', { setUp: false });
    await settle();
    new KvRepo(desk.db).set('company', 'removals', removals(60), 1);
    let failed = 0;
    let pieces = 0;
    laptop.via = async (address, body) => {
      if (body.part === 1 && failed < failures) { failed++; throw new Error('rate_limited'); }
      if (body.part !== undefined) pieces++;
      return world.post(laptop, address, body);
    };
    const timers = (laptop.remote as unknown as { deps: { timers: HandTimers } }).deps.timers;
    await world.ask(laptop, desk.company.ids().myId!);
    acceptOn(desk, desk.remote.state().incoming[0].id);
    for (let i = 0; i < 100 && laptop.remote.state().outgoing?.status === 'waiting'; i++) {
      await settle(2);
      for (const [id, entry] of [...timers.pending]) if (entry.ms === 2_500) { timers.pending.delete(id); entry.fn(); }
    }
    const out = laptop.remote.state().outgoing;
    if (failures === 2) {
      assert.equal(out?.status, 'accepted', out?.reason);
      assert.ok(pieces > 1, 'in pieces');
      assert.equal(laptop.company.ids().companyId, desk.company.ids().companyId);
    } else {
      assert.deepEqual([out?.status, failed], ['failed', 4]);
      assert.match(out?.reason ?? '', /did not arrive completely/);
    }
  });
}
