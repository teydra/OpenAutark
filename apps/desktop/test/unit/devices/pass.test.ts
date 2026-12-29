// The passage of two devices through a PC of the company (runtime/devices/pass.ts), with pretended PCs: the best one is
// asked, both logins fit the message that carries them, the room is renewed until it is ended and ends with this PC.
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { PassDesk, PhonePasses, type Passage } from '../../../src/runtime/devices/pass.ts';
import { VERSION, readMessage, writeMessage } from '../../../src/shared/link/find/messages.ts';

interface Held { pc: string; op: string; meeting?: string; words?: Array<{ name: string; word: string }>; link?: boolean }
const outside = (ip: string) => [`turn:${ip}:47814?transport=udp`, `turn:${ip}:47814?transport=tcp`];
const six = ['turn:[2003:db:1:2::20]:47814?transport=udp', 'turn:[2003:db:1:2::20]:47814?transport=tcp'];

function rig(t: TestContext, pcs: Record<string, { proven?: boolean; full?: boolean; away?: boolean }>) {
  const asked: Held[] = [];
  const desk = new PassDesk({
    log: () => ({ info() {}, warn() {} }) as never, now: () => 1_800_000_000_000, self: () => 'office', pcs: () => Object.keys(pcs),
    ask: async (pc, op, params) => {
      const how = pcs[pc];
      if (how.away) throw new Error('away');
      if (op === 'offer') return { proven: how.proven ?? false, mapped: false };
      asked.push({ pc, op, ...params });
      if (op === 'hold') return how.full ? { no: 'full' } : { outside: [...outside('93.184.216.34'), ...six], inside: outside('192.168.178.20'), proven: false };
      return { ok: true };
    },
  });
  t.after(() => desk.stop());
  return { desk, asked };
}

test('two logins at the PC people outside reached before, and both fit into the messages', async (t) => {
  const { desk, asked } = rig(t, { office: {}, away: { away: true }, server: { proven: true } });
  const { logins } = (await desk.get())!;
  const [hold] = asked;
  assert.deepEqual([asked.length, hold.pc, hold.link, hold.words?.length], [1, 'server', true, 2]);
  assert.match(hold.meeting!, /^[0-9a-f]{32}$/);
  assert.deepEqual(logins.map(({ user, word }) => ({ name: user, word })), hold.words);
  for (const login of logins) {
    assert.deepEqual([login.urls.length, login.until], [6, 1_800_000_600]);
    const sent = readMessage(writeMessage({ t: 'hello', v: VERSION, m: 'ab'.repeat(8), f: 'cd'.repeat(8), ts: 1_800_000_000, n: 'ef'.repeat(16), relays: 1, pass: login }), 1_800_000_000);
    assert.ok('message' in sent, JSON.stringify(sent));
  }
});

test('this PC passes on itself: its own login leads to its address at home, the other one gets both', async (t) => {
  const { desk } = rig(t, { office: {} });
  const { logins: [own, other] } = (await desk.get())!;
  assert.deepEqual(own.urls, outside('192.168.178.20'));
  assert.equal(other.urls.length, 6);
});

test('a guest learns the outside addresses only', async (t) => {
  const { desk } = rig(t, { office: {} });
  const { logins: [own, other] } = (await desk.get(true))!;
  assert.deepEqual(own.urls, outside('192.168.178.20'));
  assert.deepEqual(other.urls, [...outside('93.184.216.34'), ...six]);
});

test('a full PC: the next one; none: nothing', async (t) => {
  const { desk, asked } = rig(t, { office: { full: true }, server: {} });
  assert.ok(await desk.get());
  assert.deepEqual(asked.map(({ pc }) => pc), ['office', 'server']);
  assert.equal(await rig(t, { office: { full: true } }).desk.get(), undefined);
});

test('renewed with the same logins until it is ended', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { desk, asked } = rig(t, { office: {} });
  const passage = (await desk.get())!;
  t.mock.timers.tick(9 * 60_000);
  assert.equal(asked.length, 3, 'twice in the ten minutes');
  assert.deepEqual([asked[1], asked[2]], [asked[0], asked[0]]);
  passage.end();
  passage.end();
  t.mock.timers.tick(60 * 60_000);
  assert.deepEqual(asked.slice(3).map(({ op, meeting }) => [op, meeting]), [['end', asked[0].meeting]]);
});

test('a phone asks: its own login leads to every address, the passage lasts while it names it, and only it can', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { desk, asked } = rig(t, { office: {} });
  const phones = new PhonePasses(() => desk.get(false, false));
  const ends = () => asked.filter(({ op }) => op === 'end').length;
  const { id, logins } = await phones.ask('my phone', {});
  assert.deepEqual(logins!.map(({ urls }) => urls.length), [6, 6], 'the phone is not in this house');
  for (let minute = 0; minute < 40; minute += 4) {
    t.mock.timers.tick(4 * 60_000);
    assert.deepEqual(await phones.ask('my phone', { id }), { id });
  }
  assert.deepEqual([await phones.ask('another', { id }), await phones.ask('another', { id, end: true }), ends()], [{}, {}, 0]);
  await phones.ask('my phone', { id, end: true });
  assert.deepEqual([ends(), await phones.ask('my phone', { id })], [1, {}]);
  await phones.ask('my phone', {});
  t.mock.timers.tick(10 * 60_000);
  assert.equal(ends(), 2, 'a phone that is gone');
});

test('a phone has four passages at most; without a PC that passes on it gets none', async () => {
  const passage: Passage = { logins: [{ urls: [], user: '', word: '', until: 0 }, { urls: [], user: '', word: '', until: 0 }], end() {} };
  const phones = new PhonePasses(async () => passage);
  for (let i = 0; i < 4; i++) assert.ok((await phones.ask('my phone', {})).id);
  assert.deepEqual(await phones.ask('my phone', {}), {});
  assert.ok((await phones.ask('another', {})).id);
  phones.stop();
  assert.deepEqual(await new PhonePasses(async () => undefined).ask('my phone', {}), {});
});
