// The iPhone web app end to end without an iPhone (identity-sync P5, the one pairing flow): the real meeting server
// (services/remote-relay via rendezvous/rig.ts), a real PC of a company (desk.ts: Company, RemoteService, PwaService,
// PhoneBridge, Meeting with protocol 2), and the hosted pairByCode() and Connection (src/ui/hosted) on Node's global
// WebSocket and WebCrypto. A Company ID join and a My ID join: the same 4 digits on both screens, Accept on the PC → the
// grant with the certificate, row, company key and the PC pinned (identity-sync P8: no token); presence → tunnel →
// handshake (the hello carries the row) → the device's interface files over the link (phone.ui, phone.uiPiece) and a session on
// the link's frames; reconnect after the server restarted; Remove ends it and the shell hears
// "unanswered"; a phone paired before re-enrols at its first channel (an error answer is ignored, the next channel asks
// again); a socket killed while the code is up (a locked iPhone) still ends with the grant; a typo and a device without a
// certificate (a PC from before, found under its own Remote ID) are refused before anything is asked; Cancel tells the PC.
// Owns: these assertions. Never: a browser (test/e2e/hosted-iphone.test.mjs) or a real iPhone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remoteIdOf } from '../../../src/runtime/remote/id.ts';
import { b64url, fromB64url, utf8 } from '../../../src/shared/bytes.ts';
import { codeLink, formatCode } from '../../../src/shared/company/index.ts';
import { sign, verify } from '../../../src/shared/link/index.ts';
import type { PhonePc } from '../../../src/shared/api/methods-phone.ts';
import type { Membership } from '../../../src/ui/hosted/company.ts';
import { Connection, UNANSWERED_TEXT } from '../../../src/ui/hosted/connection.ts';
import { fetchUi } from '../../../src/ui/hosted/pc-ui.ts';
import { PC_CACHE } from '../../../src/ui/hosted/ui-hashes.ts';
import { NOT_FOUND, pairByCode, Pairing, type Asked } from '../../../src/ui/hosted/pair.ts';
import type { WsFactory, WsLike } from '../../../src/ui/hosted/relay.ts';
import { joiningText } from '../../../src/ui/hosted/screens.ts';
import { HostedStore, memoryBackend, type Saved } from '../../../src/ui/hosted/store.ts';
import { makePc, reset, startRelay, until, type RelayHandle } from '../rendezvous/rig.ts';
import { desk, pcUi } from './desk.ts';

const rowsOf = (hello: unknown) => (hello as { rows?: unknown[] } | undefined)?.rows;

/** The worker's caches as the shell fills them (a map per cache name). */
function caches() {
  const all = new Map<string, Map<string, Response>>();
  return {
    all,
    open: async (name: string) => {
      const one = all.get(name) ?? new Map<string, Response>();
      all.set(name, one);
      return { match: async (key: string) => one.get(key)?.clone(), put: async (key: string, response: Response) => { one.set(key, response); } };
    },
  };
}

test('a Company ID join, then the device\'s UI and a session on the link\'s frames through the meeting server with the row in the hello; reconnect; Remove ends it', async (t) => {
  let relay: RelayHandle = await startRelay();
  const port = relay.port;
  t.after(() => relay.close());
  const uiPort = await pcUi(t);
  const pc = await desk(() => relay.url, uiPort);
  t.after(() => pc.stop());
  await until(() => pc.meeting.state().status, (status) => status === 'connected', 'the PC at the meeting server');
  const companyId = pc.company.ids().companyId!;

  // ── pairing: the same code on both screens, Accept on the PC
  const shown: Asked[] = [];
  const paired = pairByCode({ relay: relay.url, code: formatCode(companyId), name: 'iPhone', pairing: new Pairing(), shown: (asked) => shown.push(asked) });
  const request = await until(() => pc.remote.state().incoming[0], Boolean, 'the request on the PC');
  await until(() => shown.length, (n) => n === 1, 'the code on the phone');
  assert.equal(request.kind, 'company');
  assert.equal(request.deviceKind, 'phone');
  assert.equal(request.name, 'iPhone');
  assert.equal(request.code, shown[0].match, 'both screens show the same code');
  assert.equal(joiningText(shown[0]), 'Joining Desk Co.');
  pc.remote.decide(request.id, true, { user: 1 });
  const result = await paired;
  const mine = b64url(result.key.pub);
  assert.equal(result.key.privateKey.extractable, false);
  assert.equal(pc.repo.get(result.deviceId)?.kind, 'phone');
  assert.equal('token' in result, false, 'no token: the link names the phone (identity-sync P8)');
  assert.deepEqual(result.pcs.map((row) => row.fingerprint), [pc.identity.fingerprint], 'the company\'s PC is pinned');
  assert.equal(result.company.companyId, companyId);
  assert.equal(result.company.pub, pc.company.keys.pub());
  assert.equal(result.company.name, 'Desk Co');
  assert.equal(result.company.cert.key, mine, 'the certificate is for this phone\'s key');
  assert.equal(result.company.row.by, b64url(pc.identity.publicKey), 'the row is signed by the PC that accepted');
  assert.deepEqual(result.company.me, { user: 1, device: pc.numbers.deviceByKey(mine)!.n });
  assert.equal(result.company.privateKey.extractable, false, 'the company key stays inside WebCrypto');
  assert.ok(await verify(fromB64url(result.company.pub), utf8('x'), await sign(result.company.privateKey, utf8('x'))), 'it signs for the company key');

  // ── storage round trip (what the shell keeps in IndexedDB)
  const store = new HostedStore(memoryBackend());
  await store.save({ key: result.key, deviceId: result.deviceId, relay: result.relay, pcs: result.pcs, company: result.company });
  const loaded = (await store.load())!;
  assert.equal(loaded.deviceId, result.deviceId);
  assert.equal(loaded.company?.companyId, companyId);

  // ── the connection: presence → tunnel → handshake (with the row) → the interface over the link, a session on frames
  const statuses: string[] = [];
  const connection = new Connection({ saved: loaded, status: (text) => statuses.push(text), rtc: null });
  t.after(() => connection.stop());
  connection.start();
  const channel = await connection.awaitChannel(10_000);
  assert.ok(channel, `a channel came up (${statuses.join(' | ')})`);
  assert.deepEqual(rowsOf(pc.hellos[0]), [result.company.row], 'the hello carries the phone\'s signed row');
  const store2 = caches();
  const scope = 'https://app.example/app/';
  assert.deepEqual(await fetchUi(connection.link, store2, scope), { css: 'main.css', js: 'main.js' }, 'the marker check passes');
  const files = store2.all.get(PC_CACHE)!;
  assert.equal((await files.get(`${scope}main.js`)!.clone().text()).length, 'export const ui = 1;\n'.length * 80_000, 'main.js came whole, in pieces');
  assert.ok(files.has(`${scope}ui-hashes.json`), 'the list is kept for the worker');
  const socket = connection.link.socket();
  assert.equal(socket.frames, true);
  const reply = await new Promise<unknown>((resolve, reject) => {
    socket.onopen = () => socket.send({ id: 7, method: 'session.info' });
    socket.onmessage = (event) => resolve(event.data);
    socket.onclose = (event) => reject(new Error(`closed ${event.code}`));
  });
  assert.deepEqual(reply, { id: 7, result: { scope: 'device' } });
  assert.deepEqual((await connection.link.call('phone.pcs') as { pcs: Array<{ fingerprint: string }> }).pcs.map((row) => row.fingerprint), [pc.identity.fingerprint], 'the shell\'s own call on the same channel');
  assert.ok(statuses.includes('Connected to Desk.'));
  assert.deepEqual(pc.enrols, [], 'a phone with a certificate does not re-enrol');

  // ── the meeting server drops and comes back: the phone reconnects
  await relay.close();
  await until(() => connection.channel, (value) => value === undefined, 'the channel ends with the server');
  relay = await startRelay(port);
  pc.meeting.nudge();
  connection.nudge(Number.MAX_SAFE_INTEGER);
  assert.ok(await connection.awaitChannel(20_000), 'back after the server restarted');

  // ── Remove on the PC: the pin ends, the tunnel goes, no new one opens
  await pc.pwa.revoke(result.deviceId);
  await until(() => connection.channel, (value) => value === undefined, 'the channel ends after Remove', 10_000);
  await until(() => relay.stats().tunnels, (n) => n === 0, 'no tunnel at the server');
  connection.nudge(Number.MAX_SAFE_INTEGER);
  assert.equal(await connection.awaitChannel(3_000), undefined, 'a removed phone gets no channel');
  socket.close();

  // ── a removed phone hears nothing (its pin is gone): after the window the shell learns it, with the honest line
  const heard: boolean[] = [];
  const after: string[] = [];
  const removed = new Connection({ saved: loaded, unansweredMs: 400, unanswered: (on) => heard.push(on), status: (text) => after.push(text) });
  t.after(() => removed.stop());
  removed.start();
  await until(() => heard.length, (n) => n === 1, 'unanswered after the window', 5_000);
  assert.deepEqual(heard, [true]);
  assert.equal(after.at(-1), UNANSWERED_TEXT);
});

test('a My ID join by the QR\'s link; a phone paired before re-enrols at its first channel and an error answer is ignored', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.close());
  const uiPort = await pcUi(t);
  const pc = await desk(() => relay.url, uiPort);
  t.after(() => pc.stop());
  await until(() => pc.meeting.state().status, (status) => status === 'connected', 'the PC at the meeting server');
  const myId = await until(() => pc.company.ids().myId, Boolean, 'My ID');
  await new Promise((resolve) => setTimeout(resolve, 100)); // the meeting server hears the Personal IDs
  const shown: Asked[] = [];
  const paired = pairByCode({ relay: relay.url, code: codeLink(myId!), name: 'iPhone', pairing: new Pairing(), shown: (asked) => shown.push(asked) });
  const request = await until(() => pc.remote.state().incoming[0], Boolean, 'the request on the PC');
  await until(() => shown.length, (n) => n === 1, 'the code on the phone');
  assert.equal(request.kind, 'personal');
  assert.deepEqual(request.user, { n: 1, name: 'Owner' });
  assert.equal(joiningText(shown[0]), 'Joining Desk Co as a device of Owner.');
  pc.remote.decide(request.id, true);
  const result = await paired;
  assert.equal(result.company.me.user, 1, 'one of that person\'s devices');

  // ── as if paired before this release: the pins, no certificate
  const before: Saved = { key: result.key, deviceId: result.deviceId, relay: result.relay, pcs: result.pcs };
  const kept: Array<{ company: Membership; pcs: PhonePc[] }> = [];
  pc.control.enrolFails = 1;
  const connection = new Connection({ saved: before, enrolled: (company, pcs) => kept.push({ company, pcs }) });
  t.after(() => connection.stop());
  connection.start();
  assert.ok(await connection.awaitChannel(10_000), 'a channel came up');
  await until(() => pc.enrols.length, (n) => n === 1, 'the first channel asks for the certificate');
  assert.equal(rowsOf(pc.hellos[0]), undefined, 'no row to show yet');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(kept.length, 0, 'an error answer is ignored');
  connection.nudge(Number.MAX_SAFE_INTEGER); // the next channel asks again
  await until(() => kept.length, (n) => n === 1, 'the enrolled answer is kept', 10_000);
  assert.deepEqual(pc.enrols, [result.deviceId, result.deviceId]);
  assert.equal(kept[0].company.cert.key, b64url(result.key.pub));
  assert.equal(kept[0].company.companyId, pc.company.ids().companyId);
  assert.deepEqual(kept[0].pcs.map((row) => row.fingerprint), [pc.identity.fingerprint], 'the pins follow the devices list');
  connection.nudge(Number.MAX_SAFE_INTEGER);
  await until(() => pc.hellos.length, (n) => n === 3, 'a third channel');
  assert.deepEqual(rowsOf(pc.hellos[2]), [kept[0].company.row], 'from now on the hello carries the row');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(pc.enrols.length, 2, 'an enrolled phone does not ask again');
});

test('the iPhone locks while the code is up: the wait registers the same key again and still gets the grant', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.close());
  const uiPort = await pcUi(t);
  const pc = await desk(() => relay.url, uiPort);
  t.after(() => pc.stop());
  await until(() => pc.meeting.state().status, (status) => status === 'connected', 'the PC at the meeting server');
  const sockets: WebSocket[] = [];
  const socket: WsFactory = (url) => { const ws = new WebSocket(url); sockets.push(ws); return ws as unknown as WsLike; };
  let shown = false;
  const paired = pairByCode({ relay: relay.url, code: pc.company.ids().companyId!, name: 'iPhone', pairing: new Pairing(), socket, shown: () => { shown = true; } });
  const request = await until(() => pc.remote.state().incoming[0], Boolean, 'the request on the PC');
  await until(() => shown, Boolean, 'the code on the phone');
  await new Promise((resolve) => setTimeout(resolve, 100)); // remote3 is waiting at the PC
  sockets.at(-1)!.close(); // iOS froze the page and killed its socket
  await until(() => sockets.length, (n) => n === 2, 'a second registration with the same key');
  pc.remote.decide(request.id, true, { user: 1 });
  const result = await paired;
  assert.equal(pc.repo.get(result.deviceId)?.kind, 'phone', 'the grant arrived after the reconnect');
  assert.equal(pc.repo.list({ kinds: ['phone'] }).length, 1, 'one phone row, not one per retry');
});

test('a typo and a device without a certificate are refused before anything is asked; Cancel tells the PC', async (t) => {
  reset();
  const relay = await startRelay();
  t.after(() => relay.close());
  const uiPort = await pcUi(t);
  const pc = await desk(() => relay.url, uiPort);
  t.after(() => pc.stop());
  await until(() => pc.meeting.state().status, (status) => status === 'connected', 'the PC at the meeting server');
  const id = pc.company.ids().companyId!;
  const typo = id.slice(0, 8) + String((Number(id[8]) + 1) % 10);
  await assert.rejects(pairByCode({ relay: relay.url, code: typo, name: 'iPhone', pairing: new Pairing(), shown: () => undefined }), /typo/);
  // a PC from before (protocol 1, no certificate) is found under its own Remote ID – and answers no code
  const old = await makePc('Old', relay.url);
  t.after(() => { old.meeting.stop(); old.mesh.close(); });
  old.meeting.start();
  await until(() => old.meeting.state().status, (status) => status === 'connected', 'the old PC at the meeting server');
  await assert.rejects(pairByCode({ relay: relay.url, code: remoteIdOf(old.identity.fingerprint), name: 'iPhone', pairing: new Pairing(), shown: () => undefined }), (error: Error) => error.message === NOT_FOUND);
  assert.deepEqual(old.handled, [], 'the old PC was never asked');
  const pairing = new Pairing();
  await assert.rejects(pairByCode({ relay: relay.url, code: id, name: 'iPhone', pairing, shown: () => pairing.cancel() }), /Cancelled/);
  await until(() => pc.remote.state().incoming.length, (n) => n === 0, 'the request is gone on the PC');
});
