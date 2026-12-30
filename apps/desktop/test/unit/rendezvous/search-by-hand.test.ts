// The search for a company by its code at the meeting server, over the real client and a server spoken by hand (by-hand.ts):
// RelayClient.find, rendezvous/service.ts find and post, remote/find.ts and join.ts together. Whatever the server lists, a
// new PC asks devices whose certificate proves the code and the company its link names, only over sealed direct channels,
// and joins once a person there typed its code. Two companies with one number (same-number.ts), so the digits never tell.
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { codeLink } from '../../../src/shared/company/index.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { SEVERAL_COMPANIES } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';
import type { Meeting } from '../../../src/runtime/devices/rendezvous/service.ts';
import { World, acceptOn, codeFor, linkedIds, settle, type Dev } from '../company/rig.ts';
import { KEYS, NUMBER, addOf } from '../company/same-number.ts';
import { actor, byHand, meetingOf, until, type Actor, type Seat } from './by-hand.ts';

type Entry = Record<string, unknown>;
const ELSEWHERE = ['http://192.168.1.1', 'http://127.0.0.1:9229', 'http://203.0.113.9:47812'];

/** A device of each company and a new one, each in a network of its own; the server lists `list` for every search. */
async function apart(t: TestContext) {
  const server = await byHand();
  const world = new World();
  const met: { meeting?: Meeting } = {};
  const devs = [await addOf(world, 0, 'Alpha', 'http://10.0.0.1:47812'), await addOf(world, 1, 'Beta', 'http://10.0.0.2:47812')] as const;
  const fresh = await world.add('Gamma', 'http://10.0.0.3:47812', { setUp: false, meeting: (code, signal, by) => met.meeting!.find(code, signal, by) });
  await settle();
  for (const dev of devs) Object.defineProperty(dev, 'hello', { get: () => undefined, set: () => undefined });

  const meetings: Meeting[] = [];
  const join = async (dev: Dev): Promise<Seat> => { meetings.push(meetingOf(dev, server)); return server.seat(); };
  const seats = [await join(devs[0]), await join(devs[1])] as const;
  const seat = await join(fresh);
  met.meeting = meetings[2]!;
  t.after(async () => {
    fresh.remote.cancel();
    for (const meeting of meetings) meeting.stop();
    for (const dev of [...devs, fresh]) dev.mesh.close();
    await server.close();
  });

  /** What the new PC sent to whom, and every address its mesh dialled. */
  const asked: string[] = [];
  const dials: string[] = [];
  fresh.via = async (address, body) => {
    asked.push(address);
    if (!address.startsWith('relay:')) throw new Error('unreachable');
    return await met.meeting!.post(address, body, { timeoutMs: 60_000 }) as Record<string, unknown>;
  };
  const inside = world as unknown as { dial(from: Dev, target: string): Promise<unknown> };
  const dial = inside.dial.bind(world);
  inside.dial = async (from, target) => { if (from === fresh) dials.push(target); return dial(from, target); };

  // The server's part: it answers a search with `list` and introduces peers. No pairing frames on this socket.
  const state = { list: [] as Entry[], more: {} as Entry, own: undefined as Actor | undefined, reached: [] as unknown[] };
  seat.on = async (frame) => {
    if (frame.t === 'find') seat.send({ t: 'found', ref: frame.ref, entries: state.list, ...state.more });
    if (frame.t !== 'intro' || frame.op !== 'offer') return;
    const answer = (pub: unknown, sdp?: string) => {
      seat.send({ t: 'intro', ref: frame.ref, op: sdp ? 'answer' : 'no', from: frame.to, pub, sdp });
      return true;
    };
    const own = state.own;
    if (own && frame.to === own.fp) {
      // The server's own device can open a direct message sealed to its own box.
      server.rtc.answer(own.fp, {
        sdp: String(frame.sdp), reply: (sdp) => answer(own.pub, sdp),
        accept: (socket) => socket.onMessage(async (data) => {
          const { e, c } = JSON.parse(data.toString());
          const { body, reply } = await own.open(e, c);
          state.reached.push((body as { op?: unknown } | undefined)?.op);
          socket.send(JSON.stringify({ t: 'pairReply', c: await reply({ ok: true, deviceId: devs[0].identity.deviceId, fingerprint: own.fp }) }));
        }),
      });
      return;
    }
    const there = seats.find((one) => one.fp === frame.to);
    const sdp = await there?.introduce({ fp: seat.fp, pub: String(seat.hello.pub) }, String(frame.sdp)).catch(() => undefined);
    answer(there?.hello.pub, sdp);
  };
  t.after(() => {
    for (const one of [...seats, seat]) {
      assert.deepEqual(one.frames.filter(({ t }) => !['update', 'find', 'intro', 'beat'].includes(String(t))), []);
    }
  });
  /** The entry the server has for a device. */
  const entryOf = (at: 0 | 1, extra: Entry = {}): Entry => ({ pub: seats[at].hello.pub, box: seats[at].box, boxSig: seats[at].hello.boxSig, cert: devs[at].company.relay().cert, addrs: ELSEWHERE, ...extra });
  await until(() => met.meeting!.relay.state().status, (status) => status === 'connected', 'the new PC at the server');
  return { devs, fresh, state, asked, dials, entryOf };
}

const failure = (code: string, message?: string) => (error: unknown) => {
  assert.ok(error instanceof WorkforceError, String(error));
  assert.equal(error.code, code, error.message);
  if (message) assert.equal(error.message, message);
  return true;
};
const waitingAt = (dev: Dev) => dev.remote.state().incoming.length;

test('a pair link reaches the company it names, over the sealed way, and nothing the server adds to the answer', { timeout: 60_000 }, async (t) => {
  const { devs, fresh, state, asked, dials, entryOf } = await apart(t);
  state.list = [entryOf(1), entryOf(0)];
  state.more = { several: false };
  await fresh.remote.connect({ code: codeLink(NUMBER, KEYS[0]), name: 'Jamie' });
  const row = (await until(() => devs[0].shown, (shown) => shown.length === 1, 'the request at the company\'s device'))[0]!;
  await until(() => fresh.remote.state().outgoing?.code, Boolean, 'the code to type there');
  assert.deepEqual([linkedIds(devs[0]), fresh.company.keys.pub()], [[], undefined], 'a request alone changes nothing on either side');
  const right = codeFor(devs[0], row.id);
  await assert.rejects(async () => devs[0].remote.decide(row.id, true, { code: right === '1234' ? '4321' : '1234' }), WorkforceError, 'another code than the one the new PC shows');
  assert.deepEqual([linkedIds(devs[0]), fresh.company.keys.pub()], [[], undefined]);

  await acceptOn(devs[0], row.id);
  await until(() => fresh.remote.state().outgoing?.status, (status) => status === 'accepted', 'the yes of the person there');
  await until(() => dials.length, Boolean, 'the new PC dialling its company');
  const alpha = `relay:${devs[0].identity.fingerprint}`;
  assert.deepEqual([fresh.company.keys.pub(), linkedIds(fresh), linkedIds(devs[1]), waitingAt(devs[1])], [KEYS[0], [devs[0].identity.deviceId], [], 0]);
  assert.deepEqual([...new Set(asked)], [alpha], 'the other company\'s device was asked nothing');
  assert.deepEqual([...new Set(dials)], [devs[0].address], 'dialled: what the device told itself');
  assert.ok(!fresh.repo.list().some((record) => record.addresses.some((address) => ELSEWHERE.includes(address))), 'and nothing else is kept');
});

test('a company that is not in the answer is not replaced by another one with its number', { timeout: 60_000 }, async (t) => {
  const { devs, fresh, state, asked, entryOf } = await apart(t);
  state.list = [entryOf(1)];
  await assert.rejects(fresh.remote.connect({ code: codeLink(NUMBER, KEYS[0]) }), failure('not_found'));
  assert.deepEqual([asked, waitingAt(devs[1]), fresh.company.keys.pub()], [[], 0, undefined]);
  await fresh.remote.connect({ code: codeLink(NUMBER, KEYS[1]) }); // the control: the same answer, asked for that company
  await until(() => waitingAt(devs[1]), (count) => count === 1, 'the request at the company the link names');
});

test('a certificate counts for the key it names, a box key for the device that signed it', { timeout: 60_000 }, async (t) => {
  const { devs, fresh, state, asked, entryOf } = await apart(t);
  const own = state.own = await actor();
  const ask = () => fresh.remote.connect({ code: codeLink(NUMBER, KEYS[0]) });
  state.list = [entryOf(0, { pub: own.pub, box: own.box, boxSig: own.boxSig })];
  await assert.rejects(ask(), failure('not_found'), 'another key beside the company device\'s certificate');
  assert.deepEqual([state.reached, asked], [['wellKnown'], []], 'it says who it is and hears no request');
  for (const box of [{ box: own.box }, { box: own.box, boxSig: own.boxSig }, { boxSig: own.boxSig }]) {
    state.list = [entryOf(0, box)];
    await assert.rejects(ask(), failure('not_found'), `a box key the device did not sign: ${Object.keys(box).join()}`);
  }
  assert.deepEqual([state.reached.length, asked, waitingAt(devs[0])], [1, [], 0]);
  state.list = [entryOf(0)];
  await ask();
  await until(() => waitingAt(devs[0]), (count) => count === 1, 'the request at the genuine device');
});

test('typed digits that fit two companies ask neither, whether the server says so or not', { timeout: 60_000 }, async (t) => {
  const { devs, fresh, state, asked, entryOf } = await apart(t);
  state.list = [entryOf(0), entryOf(1)];
  await assert.rejects(fresh.remote.connect({ code: NUMBER }), failure('conflict', SEVERAL_COMPANIES), 'the answer holds both');
  state.list = [entryOf(1)];
  state.more = { several: true };
  await assert.rejects(fresh.remote.connect({ code: NUMBER }), failure('conflict', SEVERAL_COMPANIES), 'the server says there are several');
  assert.deepEqual([asked, ...devs.map(waitingAt)], [[], 0, 0]);
});

test('typed digits that fit one company require all eight digits before acceptance', { timeout: 60_000 }, async (t) => {
  const { devs, fresh, state, entryOf } = await apart(t);
  state.list = [entryOf(1)];
  await fresh.remote.connect({ code: NUMBER, name: 'Jamie' }); // one company in the answer: its device is asked, and eight digits show
  const row = (await until(() => devs[1].shown, (shown) => shown.length === 1, 'the request'))[0]!;
  assert.match(await until(() => fresh.remote.state().outgoing?.code ?? '', Boolean, 'the code to type there'), /^\d{8}$/);
  await assert.rejects(async () => devs[1].remote.decide(row.id, true, { code: fresh.remote.state().outgoing!.code.slice(0, 4) }), WorkforceError);
  await settle();
  assert.deepEqual([fresh.company.keys.pub(), linkedIds(fresh), linkedIds(devs[1])], [undefined, [], []], 'only the person at both devices can give the yes');
  await acceptOn(devs[1], row.id);
  await until(() => fresh.remote.state().outgoing?.status, (status) => status === 'accepted', 'the yes with all eight digits');
  assert.equal(fresh.company.keys.pub(), KEYS[1]);
});
