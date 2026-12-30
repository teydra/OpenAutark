// A new device that some of the person's devices refused (My ID, joining, 24.12.2026). A device that holds no request of ours and
// goes on taking digits would try ours against somebody else's, so for a typed number the digits stand only where every device
// that was refused without hearing of it holds the request by another way. A scanned code names its device and goes on as always.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fingerprintOf, fromB64url } from '../../../src/runtime/devices/keys.ts';
import { Request, type Found, type Right, type Stop } from '../../../src/runtime/person/join/request.ts';
import { Tries } from '../../../src/runtime/person/join/tries.ts';
import { until } from './homes.ts';
import { cheat, clockOf, ended, first, holds, settled, someKey, talks, type Cheat } from './join-rig.ts';
import { fakeTimers } from './timers.ts';

const NUMBER = '000000000';
const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 11, 24);
type To = ConstructorParameters<typeof Request>[0]['to'];

function asking(t: TestContext, to: To = { number: NUMBER }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'refused-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const time = fakeTimers(START);
  const request = new Request({ to, key: someKey(), kind: 'phone', tries: new Tries(path.join(dir, 'tries'), clockOf(time)), clock: clockOf(time), timers: time.timers, changed: () => {} });
  t.after(() => request.cancel());
  let over: Right | Stop | undefined;
  void request.outcome.then((outcome) => { over = outcome; });
  return { request, time, over: () => over, digits: async () => (await until('the digits', () => request.shown)).digits };
}
const calm = () => new Promise((resolve) => setTimeout(resolve, 60));
/** The server does not take the request to that device. */
const refuses = (found: Found, code: string, wait?: number): Found => ({ person: found.person, ask: async () => { throw Object.assign(new Error('no'), { details: { code, ...(wait ? { wait } : {}) } }); } });
/** The server answers for that device only once `lets` or `no` was called. */
function slow(found: Found) {
  let go!: (code?: string) => void;
  const answer = new Promise<string | undefined>((resolve) => { go = resolve; });
  return {
    lets: () => go(), no: (code: string) => go(code),
    found: { person: found.person, ask: async (...words: Parameters<Found['ask']>) => { const code = await answer; if (code) throw Object.assign(new Error('no'), { details: { code } }); return found.ask(...words); } } satisfies Found,
  };
}
const near = (found: Found): Found => ({ ...found, near: true });
async function two(): Promise<[Cheat, Cheat]> { const root = someKey(); return [await cheat(root), await cheat(root)]; }

test('no digits before the server has answered for every device', async (t) => {
  const [a, b] = await two();
  const one = asking(t);
  const waits = slow(a.found);
  one.request.add(waits.found);
  one.request.add(b.found);
  one.request.complete();
  await until('the other one was asked', () => b.asked());
  await calm();
  assert.equal(one.request.shown, undefined);
  waits.lets();
  assert.match(await one.digits(), /^\d\d$/);
});

test('one entry that names two devices of the person: the same', async (t) => {
  const [a, b] = await two();
  const one = asking(t);
  const devices = [...a.found.person.devices, ...b.found.person.devices];
  const [pub] = [a.found.person.devices[0]!.fp];
  one.request.add({ person: { root: a.found.person.root, devices }, ask: (fp, words) => (fp === pub ? refuses(a.found, 'same_address').ask(fp, words) : b.found.ask(fp, words)) });
  one.request.complete();
  await until('it is over', () => one.over());
  assert.deepEqual([one.over(), one.request.shown], [{ stop: 'full' }, undefined]);
  assert.equal(await ended(b), 'cancelled', 'the device that holds it hears that it is over');
});

for (const [code, stop] of [['update_required', { stop: 'old-app' }], ['same_address', { stop: 'full' }], ['blocked', { stop: 'busy', again: START + 30_000 }], ['rate_limited', { stop: 'busy', again: START + 30_000 }]] as const) {
  test(`${code} at one of two devices: no digits; when they stand there already, they end`, async (t) => {
    const wait = code === 'same_address' || code === 'update_required' ? undefined : 30;
    const [a, b] = await two();
    const before = asking(t);
    before.request.add(refuses(a.found, code, wait));
    before.request.add(b.found);
    before.request.complete();
    assert.deepEqual(await until('it is over', () => before.over()), stop);
    const [c, d] = await two();
    const later = asking(t);
    later.request.add(d.found);
    await later.digits();
    later.request.add(refuses(c.found, code, wait));
    assert.deepEqual(await until('it is over', () => later.over()), stop);
    assert.equal(later.request.shown, undefined);
    assert.equal(await ended(d), 'cancelled');
  });
}

test('a later refusal ends the digits without waiting for another pending reply', async (t) => {
  const [a, b] = await two();
  const c = await cheat(a.found.person.root);
  const one = asking(t);
  await one.request.add(a.found);
  one.request.complete();
  assert.ok(one.request.shown);
  const waits = slow(b.found);
  const pending = one.request.add(waits.found, true);
  await one.request.add(refuses(c.found, 'same_address'), true);
  assert.equal(one.request.shown, undefined);
  waits.lets();
  await pending;
  assert.deepEqual(one.over(), { stop: 'full' });
});

test('before everybody was found it waits: the device may still hold the request by the own network', async (t) => {
  const { found } = await cheat(someKey());
  const one = asking(t);
  one.request.add(refuses(found, 'same_address'));
  await calm();
  assert.deepEqual([one.over(), one.request.shown], [undefined, undefined]);
  one.request.add(near(found));
  assert.match(await one.digits(), /^\d\d$/);
  one.request.complete();
  await calm();
  assert.equal(one.over(), undefined);
});

test('no place at one of two devices, and that device heard of it: this changes nothing', async (t) => {
  const [a, b] = await two();
  const one = asking(t);
  one.request.add(refuses(a.found, 'full'));
  one.request.add(b.found);
  one.request.complete();
  assert.match(await one.digits(), /^\d\d$/);
  await calm();
  assert.equal(one.over(), undefined);
});

test('no place on the own network: the digits end where that device holds the request by no other way', async (t) => {
  for (const held of [false, true]) {
    const [a, b] = await two();
    const one = asking(t);
    one.request.add(b.found);
    if (held) one.request.add(a.found);
    await one.digits();
    const here = await cheat(b.found.person.root, { key: a.key });
    one.request.add(near(here.found));
    await until('it was asked there', () => here.asked() && here.talk());
    await calm();
    here.talk().end('full');
    if (held) { await calm(); assert.equal(one.over(), undefined); } else assert.deepEqual(await until('it is over', () => one.over()), { stop: 'full' });
  }
});

test('a scanned code waits for the device even if the server already holds the request', async (t) => {
  const one = await cheat(someKey());
  const request = asking(t, { code: { number: NUMBER, device: one.found.person.devices[0]!.fp, value: new Uint8Array(16), at: [] } }).request;
  await request.add(one.found);
  request.complete();
  assert.equal(request.shown, undefined);
  one.talk().say({ t: 'here' });
  await until('the digits after confirmation', () => !!request.shown);
});

for (const answer of ['same_address', 'disconnect']) test(`a scanned code goes on after ${answer} via the server`, async (t) => {
  const rig = await first(t);
  const { value } = rig.desk.openCode();
  const one = asking(t, { code: { number: NUMBER, device: fingerprintOf(fromB64url(rig.pc.me)), value, at: [] } });
  one.request.add(answer === 'disconnect' ? { ...rig.found(), ask: async () => { throw new Error('not connected'); } } : refuses(rig.found(), 'same_address'));
  one.request.add(near(rig.found('192.168.1.7')));
  one.request.complete();
  const digits = await one.digits();
  await holds(rig, 1);
  void rig.desk.enter(digits);
  const outcome = await one.request.outcome;
  assert.equal('by' in outcome && outcome.by, rig.pc.me);
});

for (const way of ['server', 'near'] as const) {
  test(`after a handover and the loss of the remaining way, the same desk takes a new request by ${way}`, async (t) => {
    const rig = await first(t);
    const { request } = asking(t);
    await request.add((await cheat(rig.root)).found); // a second device keeps the digits standing
    const server = rig.found();
    let firstWay: Awaited<ReturnType<Found['ask']>> | undefined;
    await request.add({ ...server, ask: async (...words) => (firstWay = await server.ask(...words)) });
    request.complete();
    await holds(rig, 1);
    const [mine, theirs] = talks();
    let release!: () => void;
    const pending = new Promise<void>((done) => { release = done; });
    const address = '10.0.0.9';
    const moving = request.add({ ...server, near: true, ask: async (_fp, { e, c }) => {
      rig.desk.hear({ talk: theirs, address, e, c });
      await pending;
      return mine;
    } }, true);
    await until('the desk handed the request to the other way', () => firstWay?.over);
    let extra = 0;
    const again: Found = { ...server, ask: (...words) => { extra++; return server.ask(...words); } };
    await request.add(again, true);
    assert.equal(extra, 0, 'no second session while the new way is still answering');
    release();
    await moving;
    await request.add(again, true);
    assert.equal(extra, 0, 'no second session while it is held');
    mine.ended();
    theirs.ended();
    await holds(rig, 0);
    assert.ok(request.shown);
    await request.add(way === 'server' ? server : near(rig.found(address)), true);
    await settled(rig);
    assert.equal(rig.desk.state()?.count, 1, 'accepted, not merely sent a second time');
    assert.ok(request.shown);
  });
}

test('the hour of rest: after a clock that was set back it ends an hour from then, once, also after a restart', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rest-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const time = { at: START, now: () => time.at };
  const tries = () => new Tries(path.join(dir, 'tries'), clockOf(time));
  for (let i = 0; i < 5; i++) tries().wrong(NUMBER);
  assert.equal(tries().rest(NUMBER), START + HOUR);
  time.at -= 24 * HOUR;
  const ends = time.at + HOUR;
  assert.equal(tries().rest(NUMBER), ends);
  time.at += HOUR / 2;
  assert.equal(tries().rest(NUMBER), ends, 'the next look does not begin a new hour');
  time.at = ends;
  assert.equal(tries().rest(NUMBER), undefined);
});
