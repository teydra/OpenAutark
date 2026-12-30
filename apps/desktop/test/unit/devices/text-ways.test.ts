// Texts between two devices that share no company and never get a link (rendezvous/text-ways.ts), as friends write: only their two
// keys, a file for what waits, and local relays.
// Owns: these assertions. Never: what a friend may say (that reader's own test).

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MINUTE, Net, SECOND } from '../link/find-net.ts';
import { AppFinder } from '../../../src/runtime/devices/finding.ts';
import { fileTexts } from '../../../src/runtime/devices/rendezvous/text-store.ts';
import { Texts, type Msg, type Read } from '../../../src/runtime/devices/rendezvous/texts.ts';
import { TextWays } from '../../../src/runtime/devices/rendezvous/text-ways.ts';
import { silentLog } from './fakes.ts';
import { linkedPair, type Node } from './mesh-nodes.ts';

const line = (id: string, body = id): Msg => ({ kind: 'friend', id, body });

/** One person's app: its key, its file, and whom it writes with. */
function person(net: Net, name: string, at: Node, file: string) {
  const start = (pairs: string[], read: (msg: Msg) => Read = () => 'kept') => {
    const finding = new AppFinder({ on: () => true, open: () => net.finder(name), log: silentLog });
    const texts = new Texts({ store: fileTexts(file), seconds: () => finding.seconds(), log: silentLog }), got: Msg[] = [];
    texts.reads('friend', (_from, msg) => { const said = read(msg); if (said === 'kept') got.push(msg); return said; });
    const ways = new TextWays({ finding, identity: at.identity, texts, pairs: () => pairs, log: silentLog });
    return { finding, texts, ways, got, close: () => { ways.close(); finding.stop(); } };
  };
  return { key: Buffer.from(at.identity.publicKey).toString('base64url'), file, start };
}
async function friends(t: TestContext) {
  const folder = mkdtempSync(path.join(tmpdir(), 'texts-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { low, high } = await linkedPair({ connectOnPair: false }), net = new Net();
  t.after(() => net.stop());
  return { net, anna: person(net, 'Anna', low, path.join(folder, 'anna.json')), ben: person(net, 'Ben', high, path.join(folder, 'ben.json')) };
}
const ids = (got: readonly Msg[]): unknown[] => got.map((msg) => msg.id);

test('lines wait in the file while the friend is off, and go out in order soon after that app opens', async (t) => {
  const { net, anna, ben } = await friends(t);
  const first = anna.start([ben.key]);
  for (const id of ['a', 'b', 'c']) assert.ok(first.texts.send(ben.key, id, line(id)));
  await net.time.advance(3 * MINUTE);
  first.close();
  assert.equal(Object.keys(JSON.parse(readFileSync(anna.file, 'utf8')) as object).length, 3);
  const again = anna.start([ben.key]);
  await net.time.advance(5 * MINUTE);
  const other = ben.start([anna.key]);
  await net.time.advance(40 * SECOND);
  assert.deepEqual(ids(other.got), ['a', 'b', 'c']);
  assert.deepEqual(again.texts.waiting(ben.key), []);
});

test('a ring does not wait behind lines, and is worth nothing after its time', async (t) => {
  const { net, anna, ben } = await friends(t);
  const mine = anna.start([ben.key]), at = mine.finding.seconds();
  mine.texts.send(ben.key, 'held', line('held'));
  mine.texts.send(ben.key, 'old', line('old'), { until: at + 30 });
  await net.time.advance(MINUTE);
  const other = ben.start([anna.key], (msg) => (msg.id === 'held' ? 'later' : 'kept'));
  await net.time.advance(20 * SECOND);
  assert.deepEqual(other.got, [], 'its 30 seconds were over before that app opened');
  assert.deepEqual(mine.texts.waiting(ben.key), ['held']);
  assert.ok(mine.texts.send(ben.key, 'ring', line('ring', 'x'.repeat(6_000)), { until: mine.finding.seconds() + 30 }));
  await net.time.advance(15 * SECOND);
  assert.deepEqual(ids(other.got), ['ring']);
  await other.texts.take(anna.key, { w: 'text', msg: { ...line('late'), until: other.finding.seconds() - 1 } });
  assert.deepEqual(ids(other.got), ['ring'], 'the reader does not see what came too late');
});

test('who is not among the pairs is not heard, and a removed friend is not written to', async (t) => {
  const { net, anna, ben } = await friends(t);
  const pairs = [ben.key], mine = anna.start(pairs), other = ben.start([]);
  mine.texts.send(ben.key, 'a', line('a'));
  await net.time.advance(MINUTE);
  assert.deepEqual(other.got, []);
  mine.texts.forget(ben.key);
  pairs.length = 0;
  mine.ways.look();
  assert.deepEqual(mine.texts.waiting(ben.key), []);
});

test('a file that cannot be read goes aside, and new texts are kept', async (t) => {
  const { anna, ben } = await friends(t);
  writeFileSync(anna.file, '{"half');
  const mine = anna.start([ben.key]);
  assert.ok(mine.texts.send(ben.key, 'a', line('a')));
  assert.deepEqual(mine.texts.waiting(ben.key), ['a']);
  assert.ok(existsSync(`${anna.file}.unreadable`));
});
