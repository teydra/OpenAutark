// One address for apps from before 0.3.77-beta.6 and those since (both.ts): old ones keep what they had, new ones get no tunnel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBoth, type Both } from '../src/both.ts';
import { settle, connect as connectNew, device, type Client } from './clients.ts';
import { connect as connectOld } from './legacy/clients.ts';
import { ask, memoryStore, person } from './people.ts';
import { answer, offer } from './sdp.ts';

async function start(t: { after(run: () => unknown): void }, options: Parameters<typeof createBoth>[0] = {}): Promise<Both> {
  const both = await createBoth({ port: 0, host: '127.0.0.1', ...options });
  t.after(() => both.close());
  return both;
}

async function pair(connect: typeof connectNew, port: number): Promise<[Client, Client, Record<string, any>]> {
  const other = device();
  const a = await connect(port, { peers: [other.fp] });
  const ready = await a.next('ready');
  const b = await connect(port, { me: other, peers: [a.fp] });
  await b.next('ready');
  await a.next('presence');
  return [a, b, ready];
}

test('two old apps get their old answer and a tunnel; two new ones are introduced and can open none', async (t) => {
  const both = await start(t);
  const [oldA, oldB, oldReady] = await pair(connectOld as typeof connectNew, both.port);
  assert.equal('directOnly' in oldReady, false);
  oldA.send({ t: 'open', ref: 1, to: oldB.fp });
  const { tid } = await oldA.next('opened');
  const frame = Buffer.concat([Buffer.alloc(5), Buffer.from('sealed')]);
  frame.writeUInt32BE(tid, 0);
  oldA.ws.send(frame);
  await settle();
  assert.equal(oldB.binary[0]?.subarray(5).toString(), 'sealed');

  const [newA, newB, newReady] = await pair(connectNew, both.port);
  assert.equal(newReady.directOnly, true);
  newA.send(offer(newB.fp));
  const got = await newB.next('intro');
  newB.send(answer(got.ref));
  assert.equal((await newA.next('intro')).op, 'answer');
  newA.send({ t: 'open', ref: 5, to: newB.fp });
  assert.deepEqual(await newA.next('error'), { t: 'error', ref: 5, code: 'direct_only' });

  const stats = both.stats();
  assert.deepEqual([stats.devices, stats.tunnels, stats.direct.devices], [2, 1, 2]);
  newA.ws.send(frame);
  assert.equal(await newA.closed, 1003);
  assert.equal((await newB.next('presence')).online, false);
  assert.equal(oldB.binary.length, 1);
});

test('an old and a new app that pinned each other do not see each other, and neither gets a way to the other', async (t) => {
  const both = await start(t);
  const me = device();
  const old = await connectOld(both.port, { peers: [me.fp] });
  await old.next('ready');
  const current = await connectNew(both.port, { me, peers: [old.fp] });
  assert.deepEqual((await current.next('ready')).online, []);
  old.send({ t: 'open', ref: 1, to: me.fp });
  assert.equal((await old.next('error')).ref, 1);
  current.send(offer(old.fp));
  assert.equal((await current.next('error')).code, 'unavailable');
  await settle();
  assert.deepEqual([old.frames, current.frames], [[], []]);
});

test('a person has one number for old and new apps', async (t) => {
  const store = memoryStore();
  const both = await start(t, { numbers: store });
  const me = person();
  const old = await connectOld(both.port, { me: me.first });
  await old.next('ready');
  assert.equal((await ask(old, { t: 'take', person: me.proof })).yes, true);
  const current = await connectNew(both.port, { me: me.first });
  await current.next('ready');
  assert.equal((await ask(current, { t: 'have', person: me.proof })).yes, true);
  assert.equal(store.records.size, 1);
});

test('a new app may register with a long hello; a wrong signature and a quiet connection are turned away as before', async (t) => {
  const both = await start(t, { limits: { helloTimeoutMs: 150 } });
  const long = await connectNew(both.port, { extra: { padding: 'x'.repeat(20 * 1024) } });
  assert.equal((await long.next('ready')).directOnly, true);
  const wrong = await connectNew(both.port, { badSig: true });
  await wrong.closed;
  await settle(250);
  assert.equal(long.ws.readyState, long.ws.OPEN); // the time to say hello, started before the hand-over, no longer counts
  assert.deepEqual([both.stats().connections, both.stats().direct.connections], [0, 1]);
  long.ws.close();
  await long.closed;
  await settle();
  assert.equal(both.stats().direct.connections, 0);
});

test('a connection handed over frees its place among the old ones; the limit per address then counts there', async (t) => {
  const both = await start(t, { limits: { maxPerIp: 2 } });
  for (let i = 0; i < 2; i++) await (await connectNew(both.port)).next('ready');
  assert.equal(await (await connectNew(both.port)).closed, 1013);
  await (await connectOld(both.port)).next('ready');
});
