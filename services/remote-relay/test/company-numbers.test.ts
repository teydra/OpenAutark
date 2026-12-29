// The server stores only number, owner fingerprint and state. A reservation is never a directory entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LIMITS } from '../src/limits.ts';
import { companyNumberText, createNumbers, isNewCompanyNumber, isPersonNumber, newCompanyNumberOf, personNumberOf, personOf } from '../src/numbers.ts';
import { boxText, luhnDigit, remoteIdOf } from '../src/protocol.ts';
import { device } from './clients.ts';
import { offer } from './sdp.ts';
import { ask, memoryStore, person, server, type Device } from './people.ts';

const make = (store: ReturnType<typeof memoryStore>, now = Date.now) =>
  createNumbers({ store, limits: DEFAULT_LIMITS, now, log: () => undefined });
const claim = (owner = device(), number = newCompanyNumberOf(owner.fp)) =>
  ({ company: owner.pub, number, sig: owner.sign(companyNumberText(owner.pub, number)) });

test('new Company IDs, My IDs and all legacy codes are disjoint, even with identical first eight digits', () => {
  assert.equal(newCompanyNumberOf('0'.repeat(64)), '994429225');
  for (let digit = 0; digit < 10; digit++) {
    const prefix = '0000000' + digit;
    const check = Number(luhnDigit(prefix));
    for (let delta = 0; delta < 10; delta++) {
      const id = prefix + ((check + delta) % 10);
      assert.equal(isNewCompanyNumber(id), delta === 2);
      assert.equal(isPersonNumber(id), delta === 5);
    }
  }
  for (const id of ['', '12345678', 'x94429225', '9944292250']) assert.ok(!isNewCompanyNumber(id));
});

test('wrong signature, wrong key, a legacy or person number and an unrelated company number reserve nothing', async () => {
  const store = memoryStore();
  const server = make(store);
  const a = device();
  const good = claim(a);
  const other = good.number === '000000002' ? '994429225' : '000000002';
  for (const bad of [null, {}, { ...good, sig: claim().sig }, { ...good, company: device().pub },
    claim(a, remoteIdOf(a.fp)), claim(a, personNumberOf(a.fp)), claim(a, other)]) {
    assert.deepEqual(await server.company('take', bad, 'x'), { error: 'bad_request' });
  }
  assert.deepEqual(store.calls, []);
});

test('a company and a person share one store, with no device, key, signature or address written', async () => {
  const store = memoryStore(2);
  const owner = device();
  const request = claim(owner);
  assert.ok(isNewCompanyNumber(request.number));
  const me = person();
  const proof = personOf(me.proof, me.first.fp)!;
  assert.deepEqual(await make(store).company('have', request, 'x'), { yes: false });
  assert.equal(store.records.size, 0);
  assert.deepEqual(await Promise.all([make(store).company('take', request, 'x'), make(store).company('take', request, 'y'),
    make(store).take(proof, 'z')]), [{ yes: true }, { yes: true }, { yes: true }]);
  assert.deepEqual(store.records, new Map([
    [request.number, { long: owner.fp, state: 'taken' }],
    [proof.number, { long: me.root.fp, state: 'taken' }],
  ]));
  assert.deepEqual(await make(store).company('have', request, 'y'), { yes: true });
  assert.deepEqual(store.records.get(request.number), { long: owner.fp, state: 'set up' });
});

test('another owner won at create time: a cold server and its cache both refuse, never renumber or set up', async () => {
  const store = memoryStore();
  const request = claim();
  const winner = { long: device().fp, state: 'taken' as const };
  const create = store.create;
  store.create = (number, long) => {
    store.records.set(request.number, winner); // competing server committed after the request started
    return create(number, long);
  };
  const server = make(store);
  for (const action of ['take', 'take', 'have'] as const) {
    assert.deepEqual(await server.company(action, request, 'x'), { yes: false });
  }
  assert.deepEqual(store.calls, ['create', 'get']);
  assert.deepEqual([...store.records], [[request.number, winner]]);
});

test('a lost company reservation reply is busy, not a collision; retry the identical claim', async () => {
  const store = memoryStore();
  let time = Date.now();
  const server = make(store, () => time);
  const request = claim();
  store.mode = 'lost';
  assert.deepEqual(await server.company('take', request, 'x'), { error: 'busy', wait: 5 });
  store.mode = 'up';
  time += 5000;
  assert.deepEqual(await server.company('take', request, 'x'), { yes: true });
  assert.deepEqual([...store.records.keys()], [request.number]);
});

function registration(owner: Device, member: Device, n = 1) {
  const cert = { company: owner.pub, device: n, user: 1, key: member.pub,
    sig: owner.sign(`wf-cert-v1|${owner.pub}|${n}|1|${member.pub}`) };
  return { v: 2, cert };
}

function requests(owner = device()) {
  const signed = claim(owner);
  const { company, number } = signed;
  return {
    owner, number,
    take: { t: 'company', op: 'take', claim: signed },
    have: { t: 'company', op: 'have', claim: { company, number } },
    find: { t: 'find', kind: 'company', id: number },
  };
}

const empty = { t: 'found', kind: 'company', entries: [] };
const yes = { t: 'number', yes: true };
const forbidden = { t: 'error', code: 'forbidden' };

test('signed take neither advertises nor admits; only a matching, findable member can answer after have', async (t) => {
  const { relay, from, store } = await server();
  t.after(() => relay.close());
  const { owner, number, take, have, find } = requests();
  const pc = device();
  const extra = registration(owner, pc);
  const host = await from('192.0.2.1', pc, { extra });
  const guest = await from('192.0.2.2');
  const stranger = device();
  const other = await from('192.0.2.3', stranger, { extra: registration(device(), stranger) });
  assert.deepEqual(await ask(host, have), { t: 'number', yes: false });
  assert.deepEqual(await ask(guest, find), empty);
  assert.deepEqual(await ask(guest, take), yes);
  assert.deepEqual(await ask(guest, have), forbidden);
  assert.deepEqual(await ask(other, have), forbidden);
  assert.deepEqual(await ask(guest, find), empty);
  assert.deepEqual(await ask(guest, offer(pc.fp)), { t: 'error', code: 'unavailable' });
  assert.deepEqual(await ask(host, have), yes);
  assert.deepEqual(await ask(guest, find), empty);
  host.send({ t: 'update', peers: [], findable: true, cert: extra.cert });
  const legacy = { t: 'find', id: remoteIdOf(owner.fp) };
  await ask(host, legacy); // fence the update
  assert.deepEqual(await ask(guest, legacy), { t: 'found', entries: [] });
  const result = await ask(guest, find);
  assert.deepEqual(result, { t: 'found', kind: 'company', entries: [
    { pub: pc.pub, box: pc.box, boxSig: pc.sign(boxText(pc.box)), cert: extra.cert },
  ] });
  guest.send(offer(pc.fp, 50));
  const intro = await host.next('intro');
  assert.equal(intro.from, guest.fp);
  host.send({ t: 'update', peers: [], cert: registration(device(), pc).cert });
  assert.equal((await guest.next('error', (f) => f.ref === 50)).code, 'unavailable');
  assert.deepEqual(await ask(guest, find), empty);
  assert.deepEqual(store.calls, ['get', 'create', 'setUp']);
  assert.deepEqual([...store.records], [[number, { long: owner.fp, state: 'set up' }]]);
});

test('wrong lookup kind, extra fields and unsigned reservations rejected; lookups bounded without database calls', async (t) => {
  const { relay, from, store } = await server({ limits: { findsPerMinute: 1 } });
  t.after(() => relay.close());
  const { owner, take, have, find } = requests();
  const guest = await from('192.0.2.1');
  for (const bad of [{ ...find, kind: undefined }, { ...find, kind: 'person' }, { ...find, id: remoteIdOf(owner.fp) },
    { ...find, id: personNumberOf(owner.fp) }, { ...find, payload: 'no' }, { ...take, claim: have.claim },
    { ...take, claim: { ...take.claim, extra: true } }, { ...take, op: 'other' }]) {
    assert.deepEqual(await ask(guest, bad), { t: 'error', code: 'bad_request' });
  }
  assert.deepEqual(await ask(guest, find), empty);
  assert.equal((await ask(guest, find)).code, 'blocked');
  assert.deepEqual(store.calls, []);
});

test('lookup lists at most four, rotates, and excludes a removed device; a replacement must prove have again', async (t) => {
  const { relay, from } = await server();
  t.after(() => relay.close());
  const { owner, take, have, find } = requests();
  const guest = await from('192.0.2.1');
  assert.deepEqual(await ask(guest, take), yes);
  const pcs = Array.from({ length: 6 }, () => device());
  for (const [i, pc] of pcs.entries()) {
    const extra = { ...registration(owner, pc, i + 1), removed: i === 5 ? [pcs[0].fp] : [] };
    const host = await from('192.0.2.' + (10 + i), pc, { findable: true, extra });
    assert.deepEqual(await ask(host, have), yes);
  }
  const seen = new Set<string>();
  for (let i = 0; i < 2; i++) {
    const { entries } = await ask(guest, find);
    assert.equal(entries.length, 4);
    for (const entry of entries) seen.add(entry.pub);
  }
  assert.deepEqual(seen, new Set(pcs.slice(1).map((pc) => pc.pub)));
  for (const pc of pcs.slice(1)) {
    const reply = await ask(guest, { ...find, fp: pc.fp });
    assert.deepEqual(reply.entries.map((entry: { pub: string }) => entry.pub), [pc.pub]);
  }
  assert.deepEqual(await ask(guest, { ...find, fp: pcs[0].fp }), empty);
  assert.equal((await ask(guest, { ...find, fp: 'invalid' })).code, 'bad_request');
  await from('192.0.2.11', pcs[1], { findable: true, extra: registration(owner, pcs[1], 2) });
  assert.deepEqual(new Set((await ask(guest, find)).entries.map((e: { pub: string }) => e.pub)), new Set(pcs.slice(2).map((pc) => pc.pub)));
});

test('a change of company while have waits cannot transfer a listing; only one number operation at once', async (t) => {
  const { relay, from, store } = await server();
  t.after(() => relay.close());
  const { owner, number, have, find } = requests();
  store.records.set(number, { long: owner.fp, state: 'set up' });
  const pending = Promise.withResolvers<void>();
  const get = store.get;
  store.get = async (id) => { await pending.promise; return get(id); };
  const pc = device();
  const host = await from('192.0.2.1', pc, { extra: registration(owner, pc), findable: true });
  const guest = await from('192.0.2.2');
  host.send({ ...have, ref: 3 });
  host.send({ t: 'update', peers: [], cert: registration(device(), pc).cert });
  assert.equal((await ask(host, have)).code, 'busy');
  pending.resolve();
  assert.equal((await host.next('error', (f) => f.ref === 3)).code, 'forbidden');
  assert.deepEqual(await ask(guest, find), empty);
});

test('without a registry no company numbers are issued or discoverable', async (t) => {
  const { relay, from } = await server({ numbers: undefined });
  t.after(() => relay.close());
  const guest = await from('192.0.2.1');
  const { take, have, find } = requests();
  for (const request of [take, have, find]) assert.equal((await ask(guest, request)).code, 'no_numbers');
});
