// The desk of a meeting's relay (runtime/calls/relay/relay-desk.ts) with pretended PCs: only devices in the call and guests
// who were let in get logins, each their own, and they end with them; the PC people outside reach best relays, another one
// takes over when it drops out, and guests never learn an address of the home network. The firewall's rules are read in
// firewall.ts, the method between the PCs in relay-wiring.ts.
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { allowed, firewallAsksNobody } from '../../../../src/runtime/calls/relay/firewall.ts';
import { RelayDesk, type RelayOp } from '../../../../src/runtime/calls/relay/relay-desk.ts';
import type { Word } from '../../../../src/runtime/calls/relay/turn.ts';

const ME = 'pc-me/device:pc';
const MIA = 'pc-mia/device:pc';
const CALL = { conversationId: 'ch_1', callId: 'call-1' };

interface Fake { up: boolean; offer?: object; proven?: boolean; relays?: boolean }
function rig(t: TestContext, pcs: Record<string, Fake>) {
  const state = { now: 1_000_000, legs: [ME, MIA] as string[] | undefined };
  const held = new Map<string, Map<string, Word[]>>(); // pc → meeting → words
  const asked: string[] = [];
  const desk = new RelayDesk({
    log: () => ({ info() {}, warn() {}, error() {}, debug() {} }) as never,
    now: () => state.now,
    pcs: () => Object.keys(pcs),
    legs: (conversationId, callId) => (conversationId === CALL.conversationId && callId === CALL.callId ? state.legs : undefined),
    wait: async () => undefined,
    ask: async (pc: string, op: RelayOp, params: object) => {
      asked.push(`${pc} ${op}`);
      const fake = pcs[pc];
      if (!fake?.up) throw new Error('away');
      const { meeting, words } = params as { meeting: string; words: Word[] };
      if (op === 'offer') return fake.offer ?? { proven: fake.proven ?? false, mapped: false };
      if (op === 'end') { held.get(pc)?.delete(meeting); return { ok: true }; }
      if (fake.relays === false) return { no: 'unreachable' };
      held.set(pc, (held.get(pc) ?? new Map()).set(meeting, words));
      return { outside: [`turn:${pc}.example:47814?transport=udp`], inside: ['turn:192.168.178.20:47814?transport=udp'], proven: fake.proven ?? false };
    },
  });
  t.after(() => desk.stop());
  const names = (pc: string) => (held.get(pc)?.get(CALL.callId) ?? []).map(({ name }) => name);
  return { desk, state, pcs, asked, names };
}
const hosts = (servers: ReadonlyArray<{ urls: string[] }> | undefined) => servers?.flatMap(({ urls }) => urls.map((url) => url.split(':')[1]));

test('a login for each device in the call and for each guest let in, and for nobody else', async (t) => {
  const { desk, state, names } = rig(t, { 'pc-me': { up: true } });
  assert.equal(await desk.login({ ...CALL, leg: 'pc-eve/device:pc' }), undefined, 'a device that is not in the call');
  assert.equal(await desk.login({ ...CALL, callId: 'call-2', leg: ME }), undefined, 'a call that does not run here');
  assert.deepEqual(names('pc-me'), []);
  const own = await desk.login({ ...CALL, leg: ME, guests: ['guest-ada1', 'guest-ben2', 'not a guest!'] });
  const mia = await desk.login({ ...CALL, leg: MIA });
  const users = [own?.servers[0].username, own?.guests?.['guest-ada1'][0].username, own?.guests?.['guest-ben2'][0].username, mia?.servers[0].username];
  assert.equal(new Set(users).size, 4, 'everybody their own');
  assert.deepEqual(Object.keys(own?.guests ?? {}), ['guest-ada1', 'guest-ben2']);
  assert.deepEqual(names('pc-me').sort(), users.map(String).sort());
  assert.equal(mia?.guests, undefined);

  const ada = own?.guests?.['guest-ada1'][0].username;
  await desk.login({ ...CALL, leg: ME, guests: ['guest-ben2'] }); // Ada was put out
  assert.ok(!names('pc-me').includes(String(ada)), 'her login is gone at the relay');
  assert.ok(names('pc-me').includes(String(users[2])), 'Ben keeps his');
  state.legs = [ME]; // Mia left
  await desk.login({ ...CALL, leg: ME, guests: ['guest-ben2'] });
  assert.ok(!names('pc-me').includes(String(mia?.servers[0].username)));
  await desk.end(CALL.callId);
  assert.deepEqual(names('pc-me'), []);
});

test('guests learn the outside address only; the relaying PC\'s own window goes the short way', async (t) => {
  const { desk } = rig(t, { 'pc-me': { up: true } });
  const own = await desk.login({ ...CALL, leg: ME, guests: ['guest-ada1'] });
  assert.deepEqual(hosts(own?.servers), ['192.168.178.20']);
  assert.deepEqual(hosts(own?.guests?.['guest-ada1']), ['pc-me.example']);
  assert.deepEqual(hosts((await desk.login({ ...CALL, leg: MIA }))?.servers), ['pc-me.example', '192.168.178.20']);
});

test('the PC somebody already reached from outside goes first, then the next that really relays', async (t) => {
  const { desk } = rig(t, { 'pc-me': { up: true }, 'pc-office': { up: true, proven: true }, 'pc-old': { up: false }, 'pc-shy': { up: true, offer: { no: 'off' } } });
  await desk.login({ ...CALL, leg: ME });
  assert.equal(desk.relayOf(CALL.callId), 'pc-office');
  const second = rig(t, { 'pc-me': { up: true }, 'pc-office': { up: true, proven: true, relays: false } });
  await second.desk.login({ ...CALL, leg: ME });
  assert.equal(second.desk.relayOf(CALL.callId), 'pc-me');
});

test('the relaying PC drops out: the next ask gets the logins at another one', async (t) => {
  const { desk, state, pcs, names } = rig(t, { 'pc-me': { up: true }, 'pc-office': { up: true, proven: true } });
  const before = await desk.login({ ...CALL, leg: ME, guests: ['guest-ada1'] });
  pcs['pc-office'].up = false;
  assert.deepEqual((await desk.login({ ...CALL, leg: ME, guests: ['guest-ada1'] }))?.guests, before?.guests, 'asked a moment ago: believed');
  state.now += 11_000;
  const after = await desk.login({ ...CALL, leg: ME, guests: ['guest-ada1'] });
  assert.equal(desk.relayOf(CALL.callId), 'pc-me');
  assert.deepEqual(hosts(after?.guests?.['guest-ada1']), ['pc-me.example']);
  assert.equal(names('pc-me').length, 2);
  pcs['pc-me'].up = false;
  state.now += 11_000;
  assert.equal(await desk.login({ ...CALL, leg: ME }), undefined, 'nobody relays: said as it is');
});

test('a PC that dropped out is asked again as soon as no other one relays, not only after its pause', async (t) => {
  const { desk, state, pcs, asked } = rig(t, { 'pc-me': { up: true, proven: true }, 'pc-office': { up: true } });
  await desk.login({ ...CALL, leg: ME });
  pcs['pc-me'].offer = { no: 'off' }; // switched off by its person, and on again a moment later
  pcs['pc-me'].relays = false;
  state.now += 11_000;
  await desk.login({ ...CALL, leg: ME });
  assert.equal(desk.relayOf(CALL.callId), 'pc-office');
  pcs['pc-me'] = { up: true, proven: true };
  state.now += 11_000;
  await desk.login({ ...CALL, leg: ME });
  assert.equal(desk.relayOf(CALL.callId), 'pc-office', 'while another one relays it keeps its pause');
  pcs['pc-office'].up = false;
  state.now += 11_000;
  asked.length = 0;
  assert.ok(await desk.login({ ...CALL, leg: ME }), 'the meeting is not left without a relay');
  assert.equal(desk.relayOf(CALL.callId), 'pc-me');
  assert.deepEqual(asked, ['pc-office hold', 'pc-office end', 'pc-me offer', 'pc-me hold'], 'the one that just failed is not asked twice');
});

test('a PC nobody reached from outside makes room for the next, once', async (t) => {
  const { desk, state, pcs, names } = rig(t, { 'pc-me': { up: true }, 'pc-office': { up: true } });
  await desk.login({ ...CALL, leg: ME });
  assert.equal(desk.relayOf(CALL.callId), 'pc-me');
  state.now += 50_000;
  await desk.login({ ...CALL, leg: ME });
  assert.equal(desk.relayOf(CALL.callId), 'pc-office');
  assert.deepEqual(names('pc-me'), [], 'the first one was told');
  state.now += 50_000;
  await desk.login({ ...CALL, leg: ME });
  assert.equal(desk.relayOf(CALL.callId), 'pc-me', 'the other one had its chance too');
  state.now += 50_000;
  await desk.login({ ...CALL, leg: ME });
  assert.equal(desk.relayOf(CALL.callId), 'pc-me', 'and then it stays');

  const alone = rig(t, { 'pc-me': { up: true } });
  await alone.desk.login({ ...CALL, leg: ME });
  alone.state.now += 50_000;
  assert.ok(await alone.desk.login({ ...CALL, leg: ME }), 'without another one it goes on relaying');
  assert.ok(pcs);
});

test('every minute the meeting is renewed; a call that ended without a word, or one device alone, ends the relay', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const { desk, state, asked, names } = rig(t, { 'pc-me': { up: true, proven: true } });
  await desk.login({ ...CALL, leg: ME });
  asked.length = 0;
  t.mock.timers.tick(60_000);
  await settle();
  assert.deepEqual(asked, ['pc-me hold']);
  state.legs = [ME];
  state.now += 61_000;
  t.mock.timers.tick(60_000);
  await settle();
  assert.deepEqual(names('pc-me'), [], 'nobody to pass anything to');
  state.legs = [ME, MIA];
  await desk.login({ ...CALL, leg: ME });
  assert.equal(names('pc-me').length, 1);
  state.legs = undefined;
  t.mock.timers.tick(60_000);
  await settle();
  assert.deepEqual(names('pc-me'), []);
});

test('a login waits for the row to learn of a device on another PC', async (t) => {
  const { desk, state } = rig(t, { 'pc-me': { up: true } });
  state.legs = [ME];
  const reads = { count: 0 };
  Object.defineProperty(state, 'legs', { get: () => (++reads.count > 2 ? [ME, MIA] : [ME]) });
  assert.ok(await desk.login({ ...CALL, leg: MIA }));
});

test('the Windows firewall: only a rule that lets this very program in for UDP and TCP on every network counts', async () => {
  const exe = 'C:\\Users\\Ada\\AppData\\Local\\Programs\\Autark\\Autark.exe';
  const rule = (text: string) => `    {372efc32}    REG_SZ    v2.33|${text}|Name=Autark|\r\n`;
  assert.equal(allowed(rule(`Action=Allow|Active=TRUE|Dir=In|App=${exe}`), exe), true, 'the one the installer\'s service makes');
  const both = rule(`Action=Allow|Active=TRUE|Dir=In|Protocol=6|Profile=Private|Profile=Public|App=${exe}`) + rule(`Action=Allow|Active=TRUE|Dir=In|Protocol=17|Profile=Private|Profile=Public|App=${exe.toLowerCase()}`);
  assert.equal(allowed(both, exe), true, 'the two Windows makes after a yes');
  for (const [why, text] of Object.entries({
    'no rule': '',
    'only TCP': rule(`Action=Allow|Active=TRUE|Dir=In|Protocol=6|Profile=Private|Profile=Public|App=${exe}`),
    'only at home': rule(`Action=Allow|Active=TRUE|Dir=In|Profile=Private|App=${exe}`),
    'switched off': rule(`Action=Allow|Active=FALSE|Dir=In|App=${exe}`),
    'outgoing': rule(`Action=Allow|Active=TRUE|Dir=Out|App=${exe}`),
    'one port': rule(`Action=Allow|Active=TRUE|Dir=In|Protocol=17|LPort=5353|App=${exe}`),
    'another program': rule('Action=Allow|Active=TRUE|Dir=In|App=C:\\other\\Autark.exe'),
    'a no beside a yes': both + rule(`Action=Block|Active=TRUE|Dir=In|Protocol=17|Profile=Public|App=${exe}`),
  })) assert.equal(allowed(text, exe), false, why);

  let reads = 0;
  let now = 0;
  const asks = firewallAsksNobody({ platform: 'win32', exe, now: () => now, read: async () => { reads++; return reads > 1 ? both : ''; } });
  assert.deepEqual([await asks(), await asks(), reads], [false, false, 1]);
  now += 11 * 60_000;
  assert.deepEqual([await asks(), await asks(), reads], [true, true, 2], 'a no is read again after a while');
  let tries = 0;
  const broken = firewallAsksNobody({ platform: 'win32', exe, now: () => now, read: async () => { if (++tries === 1) throw new Error('it took too long'); return both; } });
  assert.deepEqual([await broken(), await broken(), await broken(), tries], [false, true, true, 2], 'a reading that broke off is no answer: the next ask reads again');
  assert.equal(await firewallAsksNobody({ platform: 'linux', exe })(), true);
});
