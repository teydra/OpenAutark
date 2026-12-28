// End to end over werift, with loopback discovery and synthetic identities. No external ICE or number store.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { answerTalk, openJson, openTalk, sealJson } from '../../../src/shared/link/index.ts';
import { longOf, personNumberOf, proofOf } from '../../../src/shared/person/index.ts';
import { fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import type { Knock } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';
import { remoteIdOf } from '../../../src/runtime/remote/id.ts';
import { silentLog } from '../devices/fakes.ts';
import { key, listOf, open, type Key } from '../person/people.ts';
import { startRelay, until } from './rig.ts';

const noop = () => {};
const identity = (k: Key) => ({
  publicKey: Buffer.from(k.pub, 'base64url'),
  sign: (data: Uint8Array) => Buffer.from(k.sign(Buffer.from(data).toString('utf8')), 'base64url'),
});

async function session(t: TestContext, numbersOnly: boolean) {
  const relay = await startRelay(0, { numbers: { get: async () => undefined, create: async () => true, setUp: async () => {} } });
  const frames: string[] = [];
  const socket = (url: string) => {
    const ws = new WebSocket(url);
    const send = ws.send.bind(ws);
    ws.send = ((data: string) => { frames.push(JSON.parse(data).t); send(data); }) as WebSocket['send'];
    return ws;
  };
  const invited = key('direct joining'), known = key('direct owner');
  const knock = Promise.withResolvers<Knock>();
  const paired: Array<{ from: string; source?: string }> = [];
  const events = {
    changed: noop, presence: noop, incoming: noop,
    pair: async (from: string, echo: unknown, source?: string) => { paired.push({ from, source }); return { echo }; },
    ask: knock.resolve,
  };
  const make = (k: Key) => new RelayClient({ log: silentLog, identity: identity(k), socket, stun: () => [], numbersOnly, events });
  const owner = make(known), caller = make(invited);
  t.after(async () => { caller.stop(); owner.stop(); await relay.close(); });
  owner.setPeers([], true);
  owner.configure(relay.url);
  caller.configure(relay.url);
  for (const client of [owner, caller]) await until(() => client.state().status, (s) => s === 'connected', 'registered');
  return { owner, caller, known, invited, frames, knock, paired };
}

test('direct RTC pairing: find once, two sealed requests, new grant each time', { timeout: 30_000 }, async (t) => {
  const { caller, known, invited, frames, paired } = await session(t, false);
  const fp = fingerprintOf(identity(known).publicKey);
  const [entry] = await caller.find(remoteIdOf(fp));
  assert.equal(entry?.fp, fp);
  for (const step of [1, 2]) {
    const body = { step, message: 'private'.repeat(step === 1 ? 1 : 1650) };
    assert.deepEqual(await caller.request(fp, entry.box, body, { timeoutMs: 12_000 }), { echo: body });
  }
  assert.equal(paired.length, 2);
  for (const { from, source } of paired) {
    assert.equal(from, fingerprintOf(identity(invited).publicKey));
    assert.match(source!, /^[a-f0-9]{16}$/);
  }
  assert.equal(frames.filter((t) => t === 'find').length, 2);
  assert.equal(frames.filter((t) => t === 'intro').length, 4);
  assert.ok(frames.every((t) => ['hello', 'update', 'find', 'intro'].includes(t)), frames.join(','));
});

test('direct RTC My ID: signed discovery, sealed ask and multi-frame reply, end', { timeout: 30_000 }, async (t) => {
  const { owner, caller, known, invited, frames, knock } = await session(t, true);
  const root = key('direct root');
  const proof = proofOf(listOf([open(root, known)]), known.pub)!;
  for (const command of ['take', 'have'] as const) assert.equal((await owner.number(command, proof)).yes, true);
  const person = await caller.findPerson(await personNumberOf(await longOf(root.pub)));
  const device = person?.devices[0];
  assert.ok(device);
  const { cipher, e } = await openTalk(device.box);
  const first = { v: 1, kind: 'pc', ask: { key: invited.pub } };
  const talk = await caller.askPerson(device.fp, { e, c: await sealJson(cipher, first) });
  const asked = await knock.promise;
  const theirs = await answerTalk(await owner.ownBox, asked.e);
  assert.ok(theirs);
  assert.deepEqual(await openJson(theirs, asked.c), first);
  const words: string[] = [];
  const done = Promise.withResolvers<string | undefined>();
  talk.hear({ word: (c) => words.push(c), end: done.resolve });
  const part = 'a'.repeat(7000);
  for (let i = 0; i < 3; i++) asked.talk.say(await sealJson(theirs, part));
  asked.talk.end('done');
  assert.equal(await done.promise, 'done');
  assert.equal(words.length, 3);
  for (const c of words) assert.equal(await openJson(cipher, c), part);
  assert.equal(frames.filter((t) => t === 'intro').length, 2);
  assert.ok(frames.every((t) => ['hello', 'update', 'take', 'have', 'find', 'intro'].includes(t)), frames.join(','));
});
