// End-to-end (Remote, 23.10.2026; identity-sync P5: "Enter a code" – a Company ID or My ID): two headless runtimes on this
// machine. B enters the My ID of A's person → found by a loopback discovery probe → B shows an 8-digit code, A the request
// (Settings › Devices – no decision to-do any more) → A's person types it there and accepts (remote.decide) → both list
// each other and connect. Then once more, declined; then with requests turned off on A nothing answers. Discovery stays on loopback
// (WORKFORCE_DISCOVERY_TARGETS: each runtime listens on its own 127.0.0.x, probes go to both).
// The request travels over the peer listeners' advertised addresses – a test profile's listener stays on 127.0.0.1 and
// advertises that (devices/connect.ts, 19.11.2026), so an Autark of the person on this PC holding the peer port on the
// LAN never answers in its place.
// Second test (B-072): the same through a meeting server – `node services/remote-relay/src/main.ts` on
// ws://127.0.0.1 – with LAN discovery off (each runtime probes only its own loopback address): the code is found
// there, the request steps travel sealed through it, Accept links both; requests off on A: "is online" names nobody.
// Run: npm run build && node --test test/e2e/runtime-remote.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptOn, connectYes, shownCode, startRuntime } from './lib/runtime-client.mjs';

const A_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2,127.0.0.3' };
const B_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.3,127.0.0.2' };
const group = (id) => `${id.slice(0, 3)} ${id.slice(3, 6)} ${id.slice(6)}`;
const RELAY_MAIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'services', 'remote-relay', 'src', 'main.ts');

/** Which device answered. Four digits stand there at once, for a company's PC in reach; a device that takes a My ID shows itself after. */
const answeredBy = (client, id) => until(() => client.call('remote.state').then((state) => state.outgoing), (one) => one?.deviceId === id, 'the device with that code to answer');

/** A request nobody answers: for as long as an answer takes many times over, no device shows itself and no one there hears of it. */
async function unanswered(asker, others) {
  await new Promise((resolve) => setTimeout(resolve, 8_000));
  const { outgoing } = await asker.call('remote.state');
  assert.deepEqual([outgoing.status, outgoing.deviceId], ['waiting', ''], 'the request goes on looking');
  for (const other of others) assert.deepEqual((await other.call('remote.state')).incoming, []);
  await asker.call('remote.cancel');
}

async function until(read, ok, what, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** The meeting server from its source on 127.0.0.1 (an ephemeral port, read from its start line). */
async function startMeeting() {
  const child = spawn(process.execPath, [RELAY_MAIN], {
    cwd: path.dirname(path.dirname(RELAY_MAIN)), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, RELAY_PORT: '0', RELAY_HOST: '127.0.0.1' },
  });
  let out = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the meeting server did not start\n${out}`)), 20_000);
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const line = out.split('\n').find((entry) => entry.includes('meeting server listening'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); }
    });
    child.stderr.on('data', (chunk) => { out += chunk; });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`the meeting server exited (${code})\n${out}`)); });
  });
  return {
    url: `ws://127.0.0.1:${port}`,
    stop: () => new Promise((resolve) => { if (child.exitCode !== null) resolve(); else { child.once('exit', resolve); child.kill('SIGTERM'); setTimeout(resolve, 5000).unref?.(); } }),
  };
}

test('two runtimes connect with a My ID; the target\'s person accepts with the same code', { timeout: 240_000 }, async (t) => {
  const a = await startRuntime({ env: A_ENV });
  t.after(() => a.stop());
  const b = await startRuntime({ env: B_ENV });
  t.after(() => b.stop());
  for (const runtime of [a, b]) await runtime.client.call('events.subscribe', { topics: ['system', 'tasks'] });
  const peer = await until(() => a.client.call('remote.state').then(() => a.client.call('system.info')).then((info) => info.peer), (state) => state?.status === 'open', 'A to accept requests');
  if (!peer.addresses.length) { t.skip('this machine has no LAN or tailnet address for the peer listener'); return; }

  const aState = await a.client.call('remote.state');
  assert.match(aState.self.myId, /^\d{9}$/);
  assert.equal(aState.self.findable, true, 'requests are on by default');
  const aId = aState.self.deviceId;
  const bId = (await b.client.call('remote.state')).self.deviceId;

  // 1. By the My ID (typed with spaces).
  const started = Date.now();
  const out = await connectYes(b.client, group(aState.self.myId));
  assert.equal(out.status, 'waiting', JSON.stringify(out));
  await answeredBy(b.client, aId);
  const code = await shownCode(b.client);
  assert.match(code, /^\d{8}$/, 'after typed digits B shows eight');
  assert.equal(out.check, undefined, 'and has nothing to type');
  const incoming = await until(() => a.client.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 'the request on A');
  assert.equal('code' in incoming[0], false, 'A shows no code to copy');
  assert.equal(incoming[0].digits, 8);
  assert.equal(incoming[0].deviceId, bId);
  const id = incoming[0].id;
  await assert.rejects(a.client.call('remote.decide', { id, accept: true }), /^Error: Type the code .+ shows\.$/, 'no Accept without it');
  await assert.rejects(a.client.call('remote.decide', { id, accept: true, code: `${(Number(code[0]) + 1) % 10}${code.slice(1)}` }), /That is not the code .+ shows\. 2 tries left\./);
  assert.equal((await a.client.call('todos.list')).filter((task) => task.title.includes('asks to join')).length, 0, 'no decision to-do');
  await acceptOn(a.client, b.client, id);
  await until(() => b.client.call('remote.state').then((state) => state.outgoing?.status), (status) => status === 'accepted', 'B to hear the acceptance');
  await until(() => a.client.call('devices.list').then((list) => list.find((device) => device.id === bId)?.status), (status) => status === 'online', 'A to list B online');
  await until(() => b.client.call('devices.list').then((list) => list.find((device) => device.id === aId)?.status), (status) => status === 'online', 'B to list A online');
  t.diagnostic(`My ID → accepted → both online: ${Date.now() - started} ms`);
  const allow = (await a.client.call('devices.list')).find((device) => device.id === bId).allow ?? {};
  assert.ok(!Object.values(allow).some(Boolean), 'a new connection allows nothing yet');
  await b.client.call('remote.cancel'); // closes the outcome

  // 2. Again by the My ID after an unlink (connecting by name went – Umbau Einfachheit), declined this time.
  await a.client.call('devices.revoke', { id: bId });
  await b.client.call('devices.revoke', { id: aId }).catch(() => undefined); // A's unlink may have reached B already
  await connectYes(b.client, aState.self.myId);
  await answeredBy(b.client, aId);
  const second = await until(() => a.client.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 'the second request on A');
  await a.client.call('remote.decide', { id: second[0].id, accept: false });
  await until(() => b.client.call('remote.state').then((state) => state.outgoing?.status), (status) => status === 'declined', 'B to hear the decline');

  // 3. Requests off on A: it hears nothing of the request, and no device answers it.
  await a.client.call('settings.update', { devices: { findable: false } });
  await b.client.call('remote.cancel');
  await connectYes(b.client, aState.self.myId);
  await unanswered(b.client, [a.client]);
});

test('through a local meeting server with LAN discovery off: found by its code, accepted, linked', { timeout: 240_000 }, async (t) => {
  const meeting = await startMeeting();
  t.after(() => meeting.stop());
  // Each runtime probes only its own loopback address: the other one is never found on "this network".
  const a = await startRuntime({ env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.7' } });
  t.after(() => a.stop());
  const b = await startRuntime({ env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.8' } });
  t.after(() => b.stop());
  for (const runtime of [a, b]) await runtime.client.call('settings.update', { devices: { relay: meeting.url } });
  for (const [name, runtime] of [['A', a], ['B', b]]) {
    await until(() => runtime.client.call('remote.relay').then((state) => state.status), (status) => status === 'connected', `${name} at the meeting server`);
  }

  const aState = await a.client.call('remote.state');
  const aId = aState.self.deviceId;
  const bId = (await b.client.call('remote.state')).self.deviceId;
  const started = Date.now();
  const out = await connectYes(b.client, group(aState.self.myId));
  assert.equal(out.status, 'waiting', JSON.stringify(out));
  await answeredBy(b.client, aId);
  const incoming = await until(() => a.client.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 'the request on A');
  assert.match(String(incoming[0].address ?? ''), /^relay:[0-9a-f]{16}$/, 'it came through the meeting server');
  await acceptOn(a.client, b.client, incoming[0].id);
  await until(() => b.client.call('remote.state').then((state) => state.outgoing?.status), (status) => status === 'accepted', 'B to hear the acceptance');
  await until(() => a.client.call('devices.list').then((list) => list.find((device) => device.id === bId)?.status), (status) => status === 'online', 'A to list B online');
  await until(() => b.client.call('devices.list').then((list) => list.find((device) => device.id === aId)?.status), (status) => status === 'online', 'B to list A online');
  const relayed = (await b.client.call('remote.relay')).relayed;
  t.diagnostic(`meeting server: My ID → accepted → both online in ${Date.now() - started} ms (${relayed.length ? 'through the tunnel' : 'direct'})`);
  await b.client.call('remote.cancel');

  // Requests off on A: the server no longer finds it, and the request stays without an answer. B is in
  // A's company now (identity-sync P5: a device in a company joins another only as a new company folder), so a third,
  // fresh device asks – and B, a device of the person whose My ID it is, would answer for it too: requests go off there as well.
  const c = await startRuntime({ env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.9' } });
  t.after(() => c.stop());
  await c.client.call('settings.update', { devices: { relay: meeting.url } });
  await until(() => c.client.call('remote.relay').then((state) => state.status), (status) => status === 'connected', 'C at the meeting server');
  for (const runtime of [a, b]) await runtime.client.call('settings.update', { devices: { findable: false } });
  await connectYes(c.client, aState.self.myId);
  await unanswered(c.client, [a.client, b.client]);
});
