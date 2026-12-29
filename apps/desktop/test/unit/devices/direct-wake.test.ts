// Closed-app protocol: real discovery on loopback and two local werift peers, no STUN or live app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { Sleeper } from '../../../src/runtime/devices/sleeper.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { parseWakeFile, wakeFpOf } from '../../../src/runtime/devices/wake-sign.ts';
import { helperWaits, sendWake, wakeFileFor, wakeKey } from '../../../src/runtime/devices/wake.ts';
import { startRelay, until } from '../rendezvous/rig.ts';
import { silentLog } from './fakes.ts';
import { idOf, linkedPair } from './mesh-nodes.ts';

test('closed PC: discover the wake key, refuse automatic start, accept manual start directly', { timeout: 45_000 }, async (t) => {
  const { a, b } = await linkedPair();
  const server = await startRelay();
  const frames: Array<Record<string, unknown>> = [];
  const socket = (url: string) => {
    const ws = new WebSocket(url);
    const send = ws.send.bind(ws);
    ws.send = ((data: string) => { frames.push(JSON.parse(data)); send(data); }) as WebSocket['send'];
    ws.on('message', (data) => frames.push(JSON.parse(data.toString())));
    return ws;
  };
  const key = wakeKey(a.db);
  const file = wakeFileFor({ relay: server.url, stun: [], key, devices: new DevicesRepo(a.db).list() });
  const starts: boolean[] = [];
  let ready = false;
  const helper = new Sleeper({
    file: parseWakeFile(JSON.stringify(file))!, socket, exit() {}, ready: () => { ready = true; },
    rests: () => false, startApp: (restOnly) => starts.push(restOnly),
  });
  const caller = new RelayClient({
    identity: b.identity, socket, log: silentLog, stun: () => [],
    events: { changed() {}, presence() {}, incoming(peer) { peer.close(); }, pair: async () => ({ ok: false }) },
  });
  t.after(async () => { caller.stop(); helper.end(); await server.close(); });
  helper.start();
  caller.configure(server.url);
  await until(() => ready && caller.state().status === 'connected', Boolean, 'wake helper and caller');
  const target = { ...new DevicesRepo(b.db).get(idOf(a))!, caps: { wakeKey: key.pub } };
  const sign = (data: Uint8Array) => b.identity.sign(data);
  assert.equal(await helperWaits(caller, target), true);
  assert.equal(frames.some((frame) => frame.t === 'intro'), false);
  await assert.rejects(sendWake(caller, target, sign, Date.now(), true), /Autark was closed/);
  assert.deepEqual(starts, []);
  await sendWake(caller, target, sign, Date.now());
  assert.deepEqual(starts, [false]);
  assert.equal(frames.filter((f) => f.t === 'hello' && f.directOnly === true).length, 2);
  assert.equal(frames.filter((f) => f.t === 'find' && f.fp === wakeFpOf(key.pub)).length, 3);
  assert.equal(frames.filter((f) => f.t === 'intro' && f.op === 'answer').length, 4);
  for (const f of frames) {
    assert.ok(['challenge', 'hello', 'ready', 'find', 'found', 'intro', 'beat', 'update'].includes(String(f.t)), String(f.t));
    assert.ok(!('c' in f || 'e' in f || 'nonce' in f || 'body' in f));
  }
});
