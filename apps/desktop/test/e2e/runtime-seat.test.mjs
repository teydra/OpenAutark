// End-to-end (owner 22.11.2026, Eine-ID: "eine Firmen-ID … jedes Mitglied … hat diese ID stehen und kann approven … pro
// User noch den Code … nur für einen selber … keine Sonderlogik"): four headless runtimes on this machine, nobody picks a
// role – the ID typed decides.
// A is the company (CEO Kim, "Dojo"). E is Momo's seat – on a real PC a second company folder, maybe beside A – that types
// the company ID and proposes her name; Kim accepts with that name. L is Momo's laptop: it types Momo's own ID (My ID)
// and becomes one of her devices; the company then knows it as Momo's PC, L names the company and gets her chat. N is a
// new PC that only reaches Momo's seat: it types the company ID, Momo accepts and names it "Lena", the company makes the
// person and N links the company's PC as Lena's.
// 11.1.30: each request rings once on every device that shows it (Momo's on hers, the company's on all three), and its
// notice is taken back there when it is answered.
// Run: npm run build && node --test test/e2e/runtime-seat.test.mjs (alone: the device e2e files share loopback addresses)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptOn, shownCode, startRuntime } from './lib/runtime-client.mjs';

const A_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2,127.0.0.3,127.0.0.4' };
const E_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.3,127.0.0.2,127.0.0.4' };
const L_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.4,127.0.0.2,127.0.0.3' };
const N_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.5,127.0.0.3' }; // N's LAN probe reaches only Momo's seat

async function until(read, ok, what, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)?.slice(0, 600)}`);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

const deviceOf = (runtime, id) => runtime.client.call('devices.list').then((list) => list.find((device) => device.id === id));
const incoming = (runtime) => runtime.client.call('remote.state').then((state) => state.incoming);
/** What this runtime's window heard of requests to join: the tags of the notices, or of those taken back. */
const hears = (runtime) => runtime.client.call('events.subscribe', { topics: ['system'] });
const notes = (runtime, clear) => runtime.client.events.filter((frame) => frame.event === 'notify' && /^task:rr_/.test(frame.data.tag ?? '') && Boolean(frame.data.clear) === clear).map((frame) => frame.data.tag);

test('one company ID for every member, one own ID per person: the ID decides, any member accepts', { timeout: 360_000 }, async (t) => {
  const a = await startRuntime({ env: A_ENV });
  t.after(() => a.stop());
  const e = await startRuntime({ env: E_ENV, firstRun: true }); // Momo's new profile: no IDs until it joined
  t.after(() => e.stop());
  const peer = await until(() => a.client.call('remote.state').then(() => a.client.call('system.info')).then((info) => info.peer), (state) => state?.status === 'open', 'A to accept requests');
  if (!peer.addresses.length) { t.skip('this machine has no LAN or tailnet address for the peer listener'); return; }
  await a.client.call('settings.update', { profile: { company: 'Dojo', name: 'Kim' } });
  const aSelf = (await a.client.call('remote.state')).self;
  assert.notEqual(aSelf.companyId, aSelf.myId, 'the CEO has the company ID and an own ID');

  await hears(a);
  await hears(e);

  // E types the company ID and proposes her name; Kim accepts it as it came.
  const eBefore = (await e.client.call('remote.state')).self;
  assert.equal(eBefore.companyId ?? eBefore.myId, undefined, 'before its first run is done the folder is no company yet: no IDs');
  assert.equal(eBefore.findable, false, 'and nobody finds it');
  const eId = eBefore.deviceId;
  const out = await e.client.call('remote.connect', { code: aSelf.companyId, name: 'Momo' });
  assert.equal(out.kind === undefined || out.kind === 'company', true);
  const [ask] = await until(() => incoming(a), (list) => list.length === 1, 'the seat\'s request on A');
  assert.equal(ask.kind, 'company', 'the company ID makes a new member');
  assert.deepEqual([ask.typed, ask.proposedName], ['digits', undefined], 'who asks is known only after the digits');
  await acceptOn(a.client, e.client, ask.id);
  await until(() => deviceOf(a, eId).then((device) => device?.status), (status) => status === 'online', 'A to list the seat online');
  const momo = (await a.client.call('people.list')).find((person) => person.name === 'Momo');
  assert.ok(momo, 'Momo is a person of the company');
  const eSelf = await until(() => e.client.call('remote.state').then((state) => state.self), (self) => self.companyId === aSelf.companyId, 'the seat to show the company ID');
  assert.notEqual(eSelf.myId, aSelf.companyId);
  assert.notEqual(eSelf.myId, aSelf.myId, 'Momo\'s own ID is hers');
  await until(() => e.client.call('settings.get').then((settings) => settings.profile.company), (name) => name === 'Dojo', 'the seat to name the company');

  // L types Momo's own ID: one of her devices; Kim is never asked.
  const l = await startRuntime({ env: L_ENV, firstRun: true }); // a 'join' start: its first run ends with the link
  t.after(() => l.stop());
  await hears(l);
  const lId = (await l.client.call('remote.state')).self.deviceId;
  // identity-sync P5: the person's own "Enter a code" goes out at once ('confirm' first is an agent's request, devices.connect)
  const asked = await l.client.call('remote.connect', { code: eSelf.myId });
  assert.equal(asked.status, 'waiting', 'the person typed it: no second yes');
  const [mine] = await until(() => incoming(e), (list) => list.length === 1, 'the laptop\'s request on the seat');
  assert.equal(mine.kind, 'personal', 'my own ID makes one of my devices');
  await acceptOn(e.client, l.client, mine.id);
  await until(() => deviceOf(e, lId).then((device) => device?.status), (status) => status === 'online', 'the seat to list the laptop online');
  assert.equal((await incoming(a)).length, 0, 'the CEO was never asked about the laptop');
  await until(() => deviceOf(a, lId), (device) => device?.personId === momo.id, 'A to know the laptop as Momo\'s PC', 90_000);
  await until(() => l.client.call('remote.state').then((state) => state.self), (self) => self.myId === eSelf.myId && self.companyId === aSelf.companyId, 'the laptop to show Momo\'s ID and the company ID', 90_000);
  const chat = await a.client.call('chats.create', { title: 'With Momo', agentIds: [], people: [momo.id] });
  await a.client.call('messages.send', { conversationId: chat.id, body: 'Hi Momo' });
  await until(() => l.client.call('messages.list', { conversationId: chat.id }).catch(() => []), (list) => list.some((message) => message.body === 'Hi Momo'), 'the CEO\'s line on the laptop', 90_000);

  // N reaches only Momo's seat with the company ID and names its new member; Momo accepts; the company makes the person.
  const n = await startRuntime({ env: N_ENV, firstRun: true });
  t.after(() => n.stop());
  const nId = (await n.client.call('remote.state')).self.deviceId;
  await n.client.call('remote.connect', { code: aSelf.companyId, name: 'Lena' });
  const [join] = await until(() => incoming(e), (list) => list.length === 1, 'N\'s request on Momo\'s seat');
  assert.equal(join.kind, 'company');
  const [seat, laptop, member] = [ask, mine, join].map((request) => `task:${request.id}`);
  // The company and the laptop hear of it once Momo typed the digits: only then is it known who asks.
  assert.equal((await e.client.call('remote.decide', { id: join.id, accept: true, code: await shownCode(n.client) })).next, 'accept');
  await until(() => [a, l].map((runtime) => notes(runtime, false).includes(member)), (rang) => rang.every(Boolean), 'the request to ring at the company and on the laptop too');
  await acceptOn(e.client, n.client, join.id);
  const lena = await until(() => a.client.call('people.list').then((list) => list.find((person) => person.name === 'Lena')), Boolean, 'Lena on A');
  await until(() => [a, e, l].map((runtime) => notes(runtime, true).includes(member)), (back) => back.every(Boolean), 'its notice to go on all three');
  for (const clear of [false, true]) {
    assert.deepEqual([a, e, l].map((runtime) => notes(runtime, clear)), [[seat, member], [laptop, member], [member]], clear ? 'each taken back once' : 'each rang once, and the laptop\'s only on Momo\'s device');
  }
  await until(() => deviceOf(a, nId), (device) => device?.personId === lena.id && device.status === 'online', 'A to hold N as Lena\'s PC', 90_000);
  // One company (02.12.2026): the device that accepts stores, numbers and certifies the new device, and the lists reach every
  // device – Momo's seat lists N as Lena's PC, a colleague's (never linked), not as one of Momo's own (0.3.18's seat passed
  // the join on to the company and stored nothing).
  const nOnE = await deviceOf(e, nId);
  assert.deepEqual([nOnE?.userName, nOnE?.joinedAs], ['Lena', 'colleague'], 'Momo\'s seat lists N as Lena\'s PC, a colleague\'s');
  assert.notEqual(nOnE.status, 'online', 'two members\' devices are not linked');
  await until(() => n.client.call('settings.get').then((settings) => settings.profile.company), (name) => name === 'Dojo', 'N to name the company', 90_000);
});
