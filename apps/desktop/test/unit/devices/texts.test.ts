// Texts that reach a device over the public relays while no link stands (rendezvous/texts.ts): once each, in order, also when an app
// is closed in between. Two PCs whose networks block every direct way, on local relays.
// Owns: these assertions. Never: what a kind of text does (its reader's own test).

import test from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, Net, SECOND } from '../link/find-net.ts';
import { silentLog } from './fakes.ts';
import { linkedPair, type Node } from './mesh-nodes.ts';
import { kvTexts } from '../../../src/runtime/devices/rendezvous/text-store.ts';
import { Texts, type Msg } from '../../../src/runtime/devices/rendezvous/texts.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { Air, onRelays, type Found } from './ways-rig.ts';

const keyOf = (at: Node, other: Node): string => new DevicesRepo(at.db).get(other.identity.deviceId)!.publicKey!;
const line = (n: number): Msg => ({ kind: 'test', id: `line-${n}`, body: `Text ${n}` });

interface App extends Found { texts: Texts; got: Msg[]; close(): void }
/** The app on this PC starts: what waits for others is read from its database again. */
function app(net: Net, air: Air, at: Node, read?: (msg: Msg) => 'kept' | 'refused'): App {
  const texts = new Texts({ store: kvTexts(at.db, at.clock), seconds: () => Math.floor(at.clock.now() / 1000), log: silentLog }), got: Msg[] = [];
  texts.reads('test', (_from, msg) => { const said = read?.(msg) ?? 'kept'; if (said === 'kept') got.push(msg); return said; });
  const found = onRelays(net, air, at, { texts });
  found.ways.words = async (deviceId, word) => { if (word.w === 'text') await texts.take(new DevicesRepo(at.db).get(deviceId)!.publicKey!, word); };
  return { ...found, texts, got, close: () => { found.ways.stop(); found.finding.stop(); } };
}
async function blocked(): Promise<{ net: Net; air: Air; low: Node; high: Node; to: string }> {
  const { low, high } = await linkedPair({ connectOnPair: false });
  low.down = high.down = true;
  return { net: new Net(), air: Object.assign(new Air(), { blocked: true }), low, high, to: keyOf(low, high) };
}
const numbers = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, at) => `line-${from + at}`);

test('50 texts with both apps closed in between: all there, once, in order', async () => {
  const { net, air, low, high, to } = await blocked();
  const sent: string[] = [];
  let mine = app(net, air, low);
  const first = app(net, air, high);
  mine.texts.onSent((_to, id) => { sent.push(id); });
  for (let n = 1; n <= 50; n++) assert.ok(mine.texts.send(to, `line-${n}`, line(n)));
  await net.time.advance(20 * SECOND);
  first.close();
  await net.time.advance(5 * MINUTE);
  const before = first.got.length;
  assert.ok(before > 0 && before < 50, `${before} came before it was closed`);
  mine.close();
  mine = app(net, air, low);
  mine.texts.onSent((_to, id) => { sent.push(id); });
  await net.time.advance(MINUTE);
  const second = app(net, air, high);
  await net.time.advance(6 * MINUTE);
  const ids = [...first.got, ...second.got].map((msg) => String(msg.id));
  assert.deepEqual([...new Set(ids)], numbers(1, 50));
  assert.ok(ids.length <= 51, 'at most the one under way when it closed was read twice');
  assert.deepEqual(sent, numbers(1, 50));
  assert.deepEqual(mine.texts.waiting(to), []);
  assert.equal(air.opened.length, 0);
  net.stop();
});

test('a text that is not stored now holds those behind it and comes again; a refused one does not', async () => {
  const { net, air, low, high, to } = await blocked();
  let full = true;
  const mine = app(net, air, low), other = app(net, air, high, (msg) => {
    if (msg.id === 'line-1') return 'refused';
    if (msg.id === 'line-2' && full) throw new Error('its chat is not here yet');
    return 'kept';
  });
  for (let n = 1; n <= 3; n++) mine.texts.send(to, `line-${n}`, line(n));
  await net.time.advance(30 * SECOND);
  assert.equal(other.got.length, 0);
  assert.deepEqual(mine.texts.waiting(to), ['line-2', 'line-3']);
  full = false;
  await net.time.advance(2 * MINUTE);
  assert.deepEqual(other.got.map((msg) => msg.id), ['line-2', 'line-3']);
  net.stop();
});

test('the same id waits once, a text too long for the relays is not taken, and forgotten ones go nowhere', async () => {
  const { net, air, low, high, to } = await blocked();
  const mine = app(net, air, low);
  assert.ok(mine.texts.send(to, 'line-1', line(1)));
  assert.ok(mine.texts.send(to, 'line-1', line(1)));
  assert.equal(mine.texts.send(to, 'long', { ...line(9), body: 'x'.repeat(88_000) }), false);
  assert.deepEqual(mine.texts.waiting(to), ['line-1']);
  mine.texts.forget(to);
  const other = app(net, air, high);
  await net.time.advance(2 * MINUTE);
  assert.deepEqual(other.got, []);
  net.stop();
});
