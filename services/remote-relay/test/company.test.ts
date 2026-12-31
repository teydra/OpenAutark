// identity-sync P5, protocol 2 (company.ts, relay.ts): a device that registers with its company certificate sees every
// device of its company online (with key and certificate) without pins, a device of another company sees nothing, a
// device is found under the Company ID and the Personal IDs it names (`as` says whose), a device that another device of the
// company names removed gets no presence, is found under no ID and cannot initiate contact, and a certificate for another key
// or signed by a stranger proves nothing. The challenge says `max: 2`; protocol 1 is served as before.
// Owns: these assertions only.

import { answer, offer } from './sdp.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay, remoteIdOf, fingerprintOf } from '../src/relay.ts';
import { MAX_CONTROL_BYTES, MAX_PEERS, MAX_REGISTRATION_BYTES } from '../src/protocol.ts';
import { MAX_REMOVED, MAX_USERS, personalIdOf } from '../src/company.ts';
import { connect, device } from './clients.ts';

type Device = ReturnType<typeof device>;
const certOf = (company: Device, member: Device, n: number, user: number) =>
  ({ company: company.pub, device: n, user, key: member.pub, sig: company.sign(`wf-cert-v1|${company.pub}|${n}|${user}|${member.pub}`) });
const companyIdOf = (company: Device) => remoteIdOf(company.fp);

async function v2(port: number, me: Device, cert: unknown, extra: Record<string, unknown> = {}) {
  return connect(port, { me, findable: true, extra: { v: 2, cert, users: [], removed: [], ...extra } });
}

test('protocol 2: presence by company without pins, nothing across companies, the challenge says max 2', async () => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  try {
    const company = device();
    const [a, b] = [device(), device()];
    const ca = await v2(relay.port, a, certOf(company, a, 1, 1));
    await ca.next('ready');
    const cb = await v2(relay.port, b, certOf(company, b, 2, 1));
    const ready = await cb.next('ready');
    assert.deepEqual(ready.online.map((entry: { fp: string }) => entry.fp), [a.fp], 'b sees a at once');
    assert.equal(ready.online[0].pub, a.pub, 'with its key');
    assert.equal(ready.online[0].cert.device, 1, 'and its certificate');
    const seen = await ca.next('presence', (frame) => frame.fp === b.fp);
    assert.equal(seen.online, true, 'a hears b come online');
    const other = device();
    const stranger = device();
    const cs = await v2(relay.port, stranger, certOf(other, stranger, 1, 1));
    assert.deepEqual((await cs.next('ready')).online, [], 'a device of another company sees nobody');
    for (const client of [ca, cb, cs]) client.ws.close();
  } finally { await relay.close(); }
});

test('protocol 2: found under the Company ID and the Personal IDs it names – never under a Remote ID of its own', async () => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  try {
    const company = device();
    const [ceo, member, asker] = [device(), device(), device()];
    const cc = await v2(relay.port, ceo, certOf(company, ceo, 1, 1), { users: [1, 2, 5] });
    const cm = await v2(relay.port, member, certOf(company, member, 2, 5));
    await cc.next('ready');
    await cm.next('ready');
    const q = await connect(relay.port, { me: asker });
    await q.next('ready');
    q.send({ t: 'find', id: companyIdOf(company), ref: 1 });
    const byCompany = await q.next('found');
    assert.deepEqual(byCompany.entries.map((entry: { pub: string }) => entry.pub).sort(), [ceo.pub, member.pub].sort());
    assert.ok(byCompany.entries.every((entry: { cert?: unknown; as?: unknown }) => entry.cert && entry.as === undefined), 'each with its certificate, no `as` for the Company ID');
    q.send({ t: 'find', id: personalIdOf(company.pub, 5), ref: 2 });
    const byPerson = await q.next('found');
    assert.deepEqual(byPerson.entries.map((entry: { pub: string; as: number }) => [entry.pub, entry.as]), [[member.pub, 5], [ceo.pub, 5]], 'that person\'s own device first, then the CEO\'s that answers for it');
    q.send({ t: 'find', id: remoteIdOf(ceo.fp), ref: 3 });
    assert.deepEqual((await q.next('found')).entries, [], 'no device Remote ID');
    for (const client of [cc, cm, q]) client.ws.close();
  } finally { await relay.close(); }
});

test('protocol 2: a device named removed by its company gets no presence, is found under no ID and cannot initiate contact', async () => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  try {
    const company = device();
    const [a, b, gone] = [device(), device(), device()];
    const cg = await v2(relay.port, gone, certOf(company, gone, 3, 2));
    await cg.next('ready');
    const ca = await v2(relay.port, a, certOf(company, a, 1, 1), { removed: [gone.fp] });
    const readyA = await ca.next('ready');
    assert.deepEqual(readyA.online, [], 'a does not see the removed device');
    const cb = await v2(relay.port, b, certOf(company, b, 2, 1));
    const readyB = await cb.next('ready');
    assert.deepEqual(readyB.online.map((entry: { fp: string }) => entry.fp), [a.fp], 'b sees a only: a named the other one removed');
    cg.send(offer(b.fp, 7));
    assert.equal((await cg.next('error', (frame) => frame.ref === 7)).code, 'unavailable', 'no introduction for the removed device');
    cb.send({ t: 'find', id: companyIdOf(company), ref: 8 });
    assert.deepEqual((await cb.next('found')).entries.map((entry: { pub: string }) => entry.pub), [a.pub], 'found under no ID');
    for (const client of [ca, cb, cg]) client.ws.close();
  } finally { await relay.close(); }
});

test('protocol 2: a certificate for another key or signed by a stranger proves nothing; protocol 1 is served as before', async () => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  try {
    const company = device();
    const [a, b, old] = [device(), device(), device()];
    const ca = await v2(relay.port, a, certOf(company, b, 1, 1)); // b's certificate
    await ca.next('ready');
    const forged = { ...certOf(company, b, 2, 1), company: company.pub, sig: device().sign(`wf-cert-v1|${company.pub}|2|1|${b.pub}`) };
    const cb = await v2(relay.port, b, forged);
    await cb.next('ready');
    const q = await connect(relay.port, { me: old, findable: true });
    const challenge = (await q.next('ready'));
    assert.ok(challenge, 'a protocol-1 client registers as before');
    q.send({ t: 'find', id: companyIdOf(company), ref: 1 });
    assert.deepEqual((await q.next('found')).entries, [], 'neither proves the Company ID');
    const finder = await connect(relay.port, {});
    await finder.next('ready');
    finder.send({ t: 'find', id: remoteIdOf(old.fp), ref: 2 });
    assert.deepEqual((await finder.next('found')).entries.map((entry: { pub: string }) => entry.pub), [old.pub], 'protocol 1: found under its Remote ID');
    assert.equal(fingerprintOf(Buffer.from(old.pub, 'base64url')), old.fp);
    for (const client of [ca, cb, q, finder]) client.ws.close();
  } finally { await relay.close(); }
});

test('full company hello and update both honour the last removal, pin and user lists intact', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  t.after(() => relay.close());
  const company = device(), owner = device(), gone = device(), other = device();
  const old = await v2(relay.port, gone, certOf(company, gone, 1, 1));
  await old.next('ready');
  const current = await v2(relay.port, other, certOf(company, other, 2, 2));
  await current.next('ready');
  const fp = (n: number) => n.toString(16).padStart(64, '0');
  const pin = device();
  const revoked = Array.from({ length: MAX_REMOVED - 1 }, (_, i) => fp(i));
  const registration = {
    cert: certOf(company, owner, 999999999, 999999999), port: 65535,
    peers: [...Array.from({ length: MAX_PEERS - 1 }, (_, i) => fp(i + MAX_REMOVED)), pin.fp],
    users: Array.from({ length: MAX_USERS }, (_, i) => 999999999 - i),
    removed: [...revoked, gone.fp],
  };
  const desk = await v2(relay.port, owner, registration.cert, registration);
  assert.deepEqual((await desk.next('ready')).online.map((entry: { fp: string }) => entry.fp), [other.fp]);
  desk.send({ t: 'update', ...registration, removed: [...revoked, other.fp] });
  assert.equal((await desk.next('presence', (f) => f.fp === other.fp)).online, false);
  assert.equal((await desk.next('presence', (f) => f.fp === gone.fp)).online, true);
  const caller = await connect(relay.port, { me: pin, peers: [owner.fp] });
  assert.deepEqual((await caller.next('ready')).online.map((entry: { fp: string }) => entry.fp), [owner.fp]);
  caller.send({ t: 'find', id: personalIdOf(company.pub, registration.users.at(-1)!), ref: 1 });
  assert.deepEqual((await caller.next('found')).entries.map((entry: { pub: string }) => entry.pub), [owner.pub]);
  for (const client of [desk, old, current, caller]) client.ws.close();
});

test('only registration gets extra space; even an update stays bounded', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  t.after(() => relay.close());
  for (const kind of ['find', 'intro', 'pair', 'update']) {
    const client = await connect(relay.port);
    await client.next('ready');
    const limit = kind === 'update' ? MAX_REGISTRATION_BYTES : MAX_CONTROL_BYTES;
    client.ws.send(JSON.stringify({ t: kind, peers: [] }).padEnd(limit + 1));
    assert.equal(await client.closed, 1009, kind);
  }
  assert.equal(relay.stats().introductions, 0);
});

test('a phone that found a PC and is joining goes on when a person is added, and is cut when one goes or the PC hides', async (t) => {
  const relay = await createRelay({ port: 0, host: '127.0.0.1', limits: { findsPerMinute: 1000, registrationsPerMinute: 1000 } });
  t.after(() => relay.close());
  const changes = [
    { name: 'added', update: { users: [1, 2, 3] }, cut: false },
    { name: 'other order', update: { users: [2, 1] }, cut: false },
    { name: 'removed', update: { users: [1] }, cut: true },
    { name: 'hidden', update: { users: [1, 2], findable: false }, cut: true },
  ];
  for (const { name, update, cut } of changes) for (const offered of [false, true]) {
    const [company, key] = [device(), device()];
    const cert = certOf(company, key, 1, 1);
    const pc = await v2(relay.port, key, cert, { users: [1, 2] });
    await pc.next('ready');
    const phone = await connect(relay.port, {});
    await phone.next('ready');
    phone.send({ t: 'find', id: personalIdOf(company.pub, 1), ref: 1 });
    assert.equal((await phone.next('found')).entries.length, 1);
    const change = async () => {
      pc.send({ t: 'update', peers: [], findable: true, cert, removed: [], ...update });
      pc.send({ t: 'find', id: personalIdOf(company.pub, 9), ref: 2 });
      await pc.next('found'); // the server has read the update
    };
    if (!offered) await change();
    phone.send(offer(key.fp, 7));
    if (offered || !cut) {
      const { ref } = await pc.next('intro');
      if (offered) await change();
      pc.send(answer(ref));
    }
    if (cut) assert.equal((await phone.next('error', (frame) => frame.ref === 7)).code, 'unavailable', name);
    else assert.equal((await phone.next('intro', (frame) => frame.ref === 7)).op, 'answer', name);
    phone.ws.close(); pc.ws.close();
  }
});
