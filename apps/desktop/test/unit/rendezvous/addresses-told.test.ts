// Which addresses a PC dials for a linked PC (reach.ts waysTo): those that PC told itself, at the pairing or over a link;
// a presence line of the meeting server names none. And what a PC says of itself to a device that found it by a code.
// The server is spoken by hand (by-hand.ts), the dials are real sockets. Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { acceptSecure, wrapWs } from '../../../src/runtime/devices/channel.ts';
import { dialPeer } from '../../../src/runtime/compose/peer-dial.ts';
import type { Dev } from '../company/rig.ts';
import { actor, atServer, until, type Actor } from './by-hand.ts';

const BETA = 'dev_betabetabeta';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Alpha with a linked PC "Beta" it never reached; a listener `at` this PC, and every address Alpha dials. `told`: Beta told Alpha that address. */
async function withBeta(t: TestContext, told: boolean) {
  const beta = await actor();
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(wss, 'listening');
  t.after(() => { for (const client of wss.clients) client.terminate(); wss.close(); });
  const at = `http://127.0.0.1:${(wss.address() as { port: number }).port}`;
  const dials: string[] = [];
  const all = await atServer(t, (dev, world) => {
    dev.repo.upsert({ ...dev.repo.self()!, id: BETA, name: 'Beta', self: false, status: 'offline', fingerprint: beta.fp, publicKey: beta.pub, addresses: told ? [at] : [] });
    Object.assign(world, { dial: async (_from: Dev, target: string) => { dials.push(target); return dialPeer(target, 3_000); } });
  });
  /** Whoever `who` is answers at that address; how its handshake ended. */
  const answering = (who: Actor, id: string) => new Promise<unknown>((resolve) => wss.once('connection', (ws) => {
    acceptSecure(wrapWs(ws), who.signer(id), () => all.dev.identity.deviceId, 4_000).then(() => resolve('linked'), (error: Error) => resolve(error));
  }));
  return { ...all, beta, at, dials, answering };
}

test('a presence line\'s addresses are not dialled: only a direct introduction is tried', async (t) => {
  const { dev, seat, beta, at, dials } = await withBeta(t, false);
  for (let i = 0; i < 3; i++) {
    seat.present(beta, { addrs: [at, 'http://192.168.1.1', 'http://localhost:9229', 'http://[::1]:3000', 'https://router.local'] });
    const opens = await until(() => seat.frames.filter((frame) => frame.t === 'intro' && frame.op === 'offer'), (all) => dials.length > 0 || all.length > i, 'the PC requesting a direct introduction to Beta');
    assert.deepEqual(dials, [], 'an address the server named');
    assert.equal(opens.at(-1)?.to, beta.fp);
    seat.send({ t: 'presence', fp: beta.fp, online: false });
    seat.send({ t: 'error', code: 'offline', ref: opens.at(-1)!.ref }); // Beta is gone again: this dial ends
    await until(() => dev.repo.get(BETA)?.status, (status) => status === 'offline', 'the end of the dial');
    await pause(100);
  }
  assert.deepEqual(dials, []);
  assert.ok(!seat.frames.some(({ t }) => t === 'open' || t === 'pair' || t === 'turn'));
});

test('control: the address the linked PC told itself is dialled, and its own key there is linked', async (t) => {
  const { dev, seat, beta, at, dials, answering } = await withBeta(t, true);
  const answered = answering(beta, BETA);
  seat.present(beta, { addrs: ['http://192.168.1.1'] });
  assert.equal(await answered, 'linked');
  await until(() => dev.mesh.online(BETA), Boolean, 'the link');
  assert.deepEqual([...new Set(dials)], [at]);
});

test('another key answering at a linked PC\'s address gets no link', async (t) => {
  const { dev, seat, beta, answering } = await withBeta(t, true);
  const answered = answering(await actor(), BETA);
  seat.present(beta);
  assert.ok((await answered) instanceof Error, 'the PC ends the handshake with a key it did not expect');
  assert.equal(dev.mesh.online(BETA), false);
});

test('a device that found this PC by a code hears which PC it is, and nothing while it takes no requests', async (t) => {
  const { dev, seat } = await atServer(t);
  const finder = await actor();
  assert.deepEqual(await seat.pair(finder, { op: 'wellKnown' }), { ok: true, deviceId: dev.identity.deviceId, fingerprint: dev.identity.fingerprint });
  dev.findable = false;
  const hidden = await Promise.race([seat.pair(finder, { op: 'wellKnown' }), pause(1_000).then(() => ({ error: 'no answer' }))]) as { deviceId?: string };
  assert.equal(hidden.deviceId, undefined);
});
