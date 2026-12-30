// Devices that a company already links come to one My ID by themselves (person/linked.ts): whole apps on PCs of their own, which
// share a company. The company's line between them is the test's; what goes over it, the lists and the server are the real ones.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { MyIdLinked } from '../../../src/shared/model/my-id.ts';
import { LINKED } from '../../../src/runtime/person/linked.ts';
import type { MyIdStart } from '../../../src/runtime/person/start.ts';
import { PersonStore } from '../../../src/runtime/person/store.ts';
import { first, second, type Seed } from '../numbers/rig.ts';
import { ANNA, open, root, type Company } from './app.ts';
import { until } from './homes.ts';
import { LIMITS, quick } from './joining-homes.ts';
import { meetingServer, type Server } from './meeting-server.ts';
import { pc, seal, sent } from './pcs.ts';

const PHONE = 'dev_phone1';
const seed = (self: string, people = false): Seed =>
  ({ self, people, pcs: [{ id: first, name: 'Tower' }, { id: second, name: 'Notebook' }], phones: [{ id: PHONE, name: 'Galaxy', pairedAt: 1 }] });

/** The lines of one company: a PC is on it while its app runs. `old`: it runs an Autark that does not know the method. */
function lines() {
  type Mesh = NonNullable<MyIdStart['mesh']>;
  const on = new Map<string, Parameters<Mesh['register']>[1] | 'old'>();
  const asked: Array<[string, string]> = [];
  const mesh = (self: string): Mesh => ({
    online: (id) => on.has(id),
    call: (async (id: string, method: string, params: unknown) => {
      const there = on.get(id);
      asked.push([self, (params as { what: string }).what]);
      if (!there || there === 'old' || method !== LINKED) throw new Error('unknown method');
      return sent(await there(sent(params), self, new AbortController().signal));
    }) as Mesh['call'],
    register: (_method, handler) => { on.set(self, handler); },
  });
  return { on, asked, mesh };
}
type Lines = ReturnType<typeof lines>;

function runs(t: TestContext, line: Lines, self: string, server: Server, people = false): Company {
  const app = open(t, root(t), { seed: seed(self, people), server, start: { timers: quick, mesh: line.mesh(self) } });
  app.s.devices = { self: () => ({ name: self === first ? 'Tower' : 'Notebook' }) } as never;
  app.bus.emit('link.up', { deviceId: self === first ? second : first });
  return app;
}
const isIn = (app: Company) => until('it is in', async () => { const now = await app.get(); return now.is === 'in' && now.number ? now : undefined; }, 60_000);
const rest = () => new Promise((resolve) => { setTimeout(resolve, 700); });

for (const order of ['the first PC, then the other', 'the other, then the first PC', 'both at once']) {
  test(`one number, and nobody is asked: ${order}`, { timeout: 120_000 }, async (t) => {
    const server = await meetingServer(t, { limits: LIMITS });
    const line = lines();
    const [a, b] = order.startsWith('the other') ? [second, first] : [first, second];
    line.on.set(b, 'old');
    const one = runs(t, line, a, server);
    if (order !== 'both at once') {
      if (a === first) await isIn(one);
      else {
        const waits = await until('it says whom it waits for', async () => { const now = await one.get(); return now.from ? now : undefined; });
        assert.deepEqual([waits.is, waits.number, waits.from], ['ask', undefined, { name: 'Tower' }]);
        await rest();
        assert.equal(server.records.size, 0, 'the other PC takes no number, however long the first one is away');
      }
    }
    const two = runs(t, line, b, server);
    one.bus.emit('link.up', { deviceId: b });
    const [here, there] = [await isIn(one), await isIn(two)];
    assert.equal(here.number, there.number);
    assert.equal(server.records.size, 1);
    await until('both know both', async () => (await one.get()).devices.length === 2 && (await two.get()).devices.length === 2, 40_000);
    assert.equal(here.from ?? there.from, undefined);
  });
}

test('one that has its My ID already is joined, also by the PC that would begin', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const line = lines();
  const notebook = runs(t, line, second, server);
  await notebook.call('myId.first'); // the person's own press, because the tower was away
  const { number } = await isIn(notebook);
  const tower = runs(t, line, first, server);
  assert.equal((await isIn(tower)).number, number);
  assert.equal(server.records.size, 1);
});

test('two that both have a real My ID keep them, and each says so', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const line = lines();
  const notebook = runs(t, line, second, server);
  await notebook.call('myId.first');
  const heard = line.on.get(second)!;
  line.on.delete(second); // they do not hear of each other
  const tower = runs(t, line, first, server);
  await tower.call('myId.first');
  const [a, b] = [await isIn(tower), await isIn(notebook)];
  assert.notEqual(a.number, b.number);
  line.on.set(second, heard);
  tower.bus.emit('link.up', { deviceId: second });
  const twin = (app: Company) => until('it says so', async () => { const one = await app.get(); return one.twin ? [one.twin, one.number, one.devices.length] : undefined; });
  assert.deepEqual([await twin(tower), await twin(notebook)], [['Notebook', a.number, 1], ['Tower', b.number, 1]]);
  assert.equal(line.asked.some(([, what]) => what === 'join'), false);
});

test('an old PC that only stands in a company with other people holds back no PC that comes first in one of its own', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const at = root(t);
  const shared = open(t, at, { id: 'company-2', seed: seed(second, true), server, start: { timers: quick, mesh: lines().mesh(second) } });
  const now = await until('it says whom it waits for', async () => { const one = await shared.get(); return one.from?.name ? one : undefined; });
  await rest();
  assert.deepEqual([now.is, now.from, server.records.size], ['ask', { name: 'Tower' }, 0], 'that company alone says nothing');
  const own = open(t, at, { seed: seed(first), server, start: { timers: quick, mesh: lines().mesh(first) } });
  assert.equal((await isIn(own)).devices.length, 1);
  await until('its number stands at the server', () => server.records.size === 1 || undefined);
  const { number } = await own.get();
  // The other company of this PC reads it from the shared notes file, at its next look.
  await until('one PC, one My ID', async () => (await shared.get()).number === number);
});

test('an older Autark beside it holds nothing up and is left alone', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const line = lines();
  line.on.set(second, 'old');
  const tower = runs(t, line, first, server);
  assert.equal((await isIn(tower)).devices.length, 1);
  assert.equal(line.asked.some(([, what]) => what === 'join'), false);
});

test('where other people are in the company, an entry opens nothing: no root, no way in, and the person is told where to look', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const line = lines();
  const tower = runs(t, line, first, server, true);
  await isIn(tower);
  const notebook = runs(t, line, second, server, true);
  const now = await until('it says who has one', async () => { const one = await notebook.get(); return one.from?.there ? one : undefined; });
  assert.deepEqual([now.is, now.number, now.from], ['ask', undefined, { name: 'Tower', there: true }]);
  const told = await tower.s.myIdLinked!.hear(`key_${second}`, { what: 'look', is: 'none' });
  assert.deepEqual(told, { is: 'in', name: 'Tower' });
  // Even with the root, which it cannot know, and a good signature.
  const stranger = await pc(t, 'stranger');
  const key = await stranger.speaker.newKey();
  const { root: rootKey, me } = look(tower);
  const join = randomBytes(16).toString('base64url');
  const word = stranger.speaker.joinBy({ root: rootKey, by: me, join }) as { sig: string };
  assert.deepEqual(await tower.s.myIdLinked!.hear(`key_${second}`, { what: 'join', root: rootKey, key, join, sig: word.sig, card: { name: 'New', kind: 'pc' } }), { no: true });
  await rest();
  assert.equal((await tower.get()).devices.length, 1);
});

test('a phone asks on its own link and gets in; another person\'s phone, a browser and an unknown device do not', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t, { limits: LIMITS });
  const tower = runs(t, lines(), first, server);
  await isIn(tower);
  const scope = { kind: 'device', deviceId: PHONE, secure: true } as never;
  const phone = await pc(t, 'phone');
  const says = await tower.call<Extract<MyIdLinked, { is: string }>>('myId.linked', { what: 'look', is: 'none', name: 'Galaxy' }, scope);
  assert.deepEqual([says.is, says.name, Array.isArray(says.companies)], ['in', 'Tower', true]);
  const key = await phone.speaker.newKey();
  const join = randomBytes(16).toString('base64url');
  const word = phone.speaker.joinBy({ root: says.root!, by: says.by!, join }) as { sig: string };
  const ask = { what: 'join', root: says.root, key, join, sig: word.sig, card: { name: 'Galaxy', kind: 'phone' } };

  const forbidden = { code: 'forbidden' };
  await assert.rejects(tower.call('myId.linked', ask), forbidden, 'the window itself');
  await assert.rejects(tower.call('myId.linked', ask, { kind: 'device', deviceId: PHONE } as never), forbidden, 'a link that proved no key');
  await assert.rejects(tower.call('myId.linked', ask, { kind: 'device', deviceId: second, secure: true } as never), forbidden, 'a PC');
  await assert.rejects(tower.s.myIdLinked!.hear('key_unknown', ask), forbidden, 'a key without an entry');
  assert.equal((await tower.get()).devices.length, 1);

  const given = sent(await tower.call<{ list: unknown }>('myId.linked', ask, scope));
  assert.equal(await phone.speaker.joined(given.list), 'in');
  assert.deepEqual(sent(await tower.call('myId.linked', ask, scope)), given, 'an answer that was lost comes again');
  assert.equal((await tower.get()).devices.length, 2);
});

/** What is on the disk of this PC. */
const look = (app: Company): { root: string; me: string } => {
  const { root: rootKey, me } = new PersonStore({ dir: app.s.host.app.companies!.dir!, person: ANNA, seal, clock: { now: Date.now }, mark: async () => undefined }).look();
  return { root: rootKey!, me: me! };
};
