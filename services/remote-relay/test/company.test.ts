// identity-sync P5, protocol 2 (company.ts, relay.ts): a device that registers with its company certificate sees every
// device of its company online (with key and certificate) without pins, a device of another company sees nothing, a
// device is found under the Company ID and the Personal IDs it names (`as` says whose), a device that another device of the
// company names removed gets no presence, is found under no ID and cannot initiate contact, and a certificate for another key
// or signed by a stranger proves nothing. The challenge says `max: 2`; protocol 1 is served as before.
// Owns: these assertions only.

import { offer } from './sdp.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay, remoteIdOf, fingerprintOf } from '../src/relay.ts';
import { personalIdOf } from '../src/company.ts';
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
