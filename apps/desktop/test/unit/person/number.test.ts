// How a device gets its number (person/number.ts, design 1.3): take, then have, and only the second yes shows it. A number
// that belongs to somebody else costs the root, everything else costs time: a lost answer, a busy or blocked server, no
// connection and a restart in the middle never make a second number.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { DEFAULT_RELAY } from '../../../src/shared/model/relay.ts';
import type { NumberReply } from '../../../src/runtime/devices/rendezvous/relay-shapes.ts';
import { Notes } from '../../../src/runtime/person/notes.ts';
import { MAX_TAKEN, takeNumber, type Took } from '../../../src/runtime/person/number.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import type { Speaker } from '../../../src/runtime/person/speaker.ts';
import { comesIn, home, until, type Home } from './homes.ts';
import { meetingServer } from './meeting-server.ts';
import { joins, pc, type Pc } from './pcs.ts';

/** A device that begins, and a server that answers what the test says; `asked` holds the command and the root it was for. */
async function taker(t: TestContext, name = 'office') {
  const one = await pc(t, name);
  await one.speaker.begin();
  return withServer(one);
}
function withServer(one: Pc) {
  const asked: string[] = [];
  const notes = new Notes(one.store.notes);
  const round = (say: (command: 'take' | 'have') => NumberReply | 'lost'): Promise<Took | undefined> => takeNumber({
    store: one.store, speaker: one.speaker, notes, clock: { now: () => one.now() } as never,
    ask: async (command) => {
      asked.push(command);
      const reply = say(command);
      if (reply === 'lost') throw new Error('closed');
      return reply;
    },
  });
  return { one, notes, asked, round, root: () => one.store.look().root! };
}
const yes: NumberReply = { yes: true };
const no: NumberReply = { yes: false };

test('take, then have: only the second yes counts, and later the device asks have alone', async (t) => {
  const { round, asked, notes, root } = await taker(t);
  assert.equal((await round((command) => (command === 'take' ? yes : no)))!.is, 'wait');
  assert.equal(notes.read().number, undefined); // not shown, though it was taken
  assert.deepEqual(await round(() => yes), { is: 'have' });
  assert.equal(notes.read().number, root());
  await round(() => yes);
  assert.deepEqual(asked, ['take', 'have', 'take', 'have', 'have']);
});

test('a lost answer is asked again for the same number', async (t) => {
  const { round, root, notes } = await taker(t);
  const mine = root();
  assert.deepEqual(await round(() => 'lost'), { is: 'wait', why: 'offline', ms: 5_000 });
  assert.deepEqual(await round((command) => (command === 'take' ? yes : 'lost')), { is: 'wait', why: 'offline', ms: 5_000 });
  assert.equal(notes.read().number, undefined);
  assert.deepEqual(await round(() => yes), { is: 'have' });
  assert.equal(root(), mine);
});

for (const code of ['busy', 'blocked', 'no_numbers']) {
  test(`"${code}" is neither yes nor no: the root stays and nothing is counted`, async (t) => {
    const { round, root, notes } = await taker(t);
    const mine = root();
    for (let i = 0; i < MAX_TAKEN + 2; i++) {
      const took = await round(() => ({ code, wait: 90 }));
      assert.deepEqual(took, { is: 'wait', why: 'soon', ms: 90_000 });
    }
    assert.equal(root(), mine);
    assert.equal(notes.read().taken, undefined);
  });
}

test('a number that belongs to somebody else: a new root each time, five at most, also over restarts, and again after a day', async (t) => {
  const { one, round, root, notes } = await taker(t);
  const roots = new Set([root()]);
  for (let i = 1; i < MAX_TAKEN; i++) {
    assert.deepEqual(await round(() => no), { is: 'other' });
    roots.add(root());
    if (i === 2) await one.restart(); // Autark ends in the middle: the count lies on the disk
  }
  assert.equal(roots.size, MAX_TAKEN);
  const after = withServer(one);
  assert.equal((await after.round(() => no))!.is, 'wait');
  assert.equal((await after.round(() => yes))!.is, 'wait');
  assert.deepEqual(after.asked, ['take']); // the last round asked nothing any more
  assert.equal(roots.has(after.root()), true); // the fifth no threw nothing away
  assert.equal(notes.read().number, undefined);
  one.day = 1.01;
  assert.equal((await after.round(() => yes))!.is, 'have');
});

test('a number that belongs to somebody else, but another device is in already: the My ID of both is not thrown away', async (t) => {
  const { one, round, root } = await taker(t);
  const laptop = await pc(t, 'laptop');
  assert.equal(await joins(laptop, one), 'in');
  const mine = root();
  assert.equal((await round(() => no))!.is, 'wait');
  assert.equal(root(), mine);
  assert.equal(one.is, 'in');
  // The one that was let in never takes the number itself, it only says that it is there.
  const other = withServer(laptop);
  assert.deepEqual(await other.round(() => yes), { is: 'have' });
  assert.deepEqual(other.asked, ['have']);
});

// ------------------------------------------------------------------ whole devices against the real server's code

const numberOf = (one: Home) => until('its number', async () => (await one.get()).number);

test('the server\'s database loses its answer, then is down, and Autark and the server start again in between: one number in the end', async (t) => {
  const at = await meetingServer(t);
  at.store.mode = 'lost';
  const office = await home(t, 'Office', at);
  await office.service.start();
  await until('the first take', () => at.calls.includes('create'));
  const root = office.pc.store.look().root;
  assert.equal(at.records.size, 1); // it is written down, only nobody heard so
  const through = (server: { url: string }) => office.restart({ relay: { url: server.url, random: () => 0 } });
  const waits = async () => {
    const now = await office.get();
    assert.equal(now.is, 'in');
    assert.ok(now.number, 'the number shows without the server');
    assert.equal(new Notes(office.pc.store.notes).read().number, undefined, 'but the server has not said yes');
    assert.equal(office.pc.store.look().root, root);
  };
  const down = await meetingServer(t, { records: at.records });
  down.store.mode = 'down';
  await through(down);
  await until('it asks again', () => down.calls.length);
  await waits();
  const up = await meetingServer(t, { records: at.records });
  await through(up);
  const number = await numberOf(office);
  await until('the yes of the server', () => new Notes(office.pc.store.notes).read().number === root);
  assert.equal(at.records.size, 1);
  assert.equal(office.pc.store.look().root, root);
  await office.restart();
  assert.equal((await office.get()).number, number); // shown at once, before any answer
});
/** A server of the first hour: it says hello as told and writes down what it hears. */
async function listener(t: TestContext, challenge: object): Promise<{ url: string; heard: Record<string, unknown>[]; came(): number }> {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  t.after(() => { for (const one of server.clients) one.terminate(); server.close(); });
  const heard: Record<string, unknown>[] = [];
  let came = 0;
  server.on('connection', (ws) => {
    came++;
    ws.on('message', (data) => heard.push(JSON.parse(String(data)) as Record<string, unknown>));
    ws.send(JSON.stringify({ t: 'challenge', v: 1, n: Buffer.alloc(32, 7).toString('base64url'), max: 2, ...challenge }));
  });
  await new Promise((resolve) => server.once('listening', resolve));
  return { url: `ws://127.0.0.1:${(server.address() as { port: number }).port}`, heard, came: () => came };
}

test('a server that gives out no numbers hears nothing: no key, no signature, no name', async (t) => {
  const { url, heard, came } = await listener(t, {});
  const office = await home(t, 'Office', { url } as never);
  await office.service.start();
  await until('it was there twice', () => came() > 1);
  assert.deepEqual(heard, []);
  assert.equal((await office.get()).is, 'in');
  assert.ok((await office.get()).number); // and on the screen nothing went wrong
});

test('the person\'s own connection says hello with the person\'s key and names no company and no device', async (t) => {
  const { url, heard } = await listener(t, { numbers: 1 });
  const office = await home(t, 'Office', { url } as never);
  await office.service.start();
  const hello = await until('hello', () => heard[0]);
  assert.equal(hello.pub, office.pc.me);
  assert.deepEqual(Object.keys(hello).sort(), ['box', 'boxSig', 'directOnly', 'findable', 'peers', 'pub', 'sig', 't', 'v']);
  assert.deepEqual([hello.peers, hello.findable], [[], false]);
  assert.doesNotMatch(JSON.stringify(heard), /Office|company-of/);
});

test('it goes to our own meeting server, whatever server the person has set for their companies', async (t) => {
  const urls: string[] = [];
  const office = await home(t, 'Office', undefined, { relay: { random: () => 0, socket: (url) => { urls.push(url); throw new Error('not in a test'); } } });
  await office.service.start(); // the service is given no setting at all: there is nothing it could read another address from
  await until('it tries', () => urls.length);
  assert.deepEqual([...new Set(urls)], [DEFAULT_RELAY]);
  assert.ok((await office.get()).number, 'its number needs no server');
});

test('two devices of one person have one number, and the second one never takes one', async (t) => {
  const at = await meetingServer(t);
  const [office, laptop] = [await home(t, 'Office', at), await home(t, 'Laptop', at)];
  await office.service.start();
  const number = await numberOf(office);
  await comesIn(laptop, office);
  assert.equal(await numberOf(laptop), number);
  assert.equal((await office.get()).number, number);
  /** What a device asks a server that says yes to everything, on its first connection. */
  const asks = async ({ pc: { store } }: Home) => {
    const asked: string[] = [];
    const notes = new Notes(store.notes + '.empty');
    const speaker = { proof: () => ({}), begin: () => Promise.reject(new Error('no new one')) } as unknown as Speaker;
    assert.deepEqual(await takeNumber({ store, speaker, notes, clock: { now: Date.now } as MyIdDeps['clock'], ask: (command) => { asked.push(command); return Promise.resolve({ yes: true }); } }), { is: 'have' });
    return asked;
  };
  assert.deepEqual([await asks(office), await asks(laptop)], [['take', 'have'], ['have']]);
});
