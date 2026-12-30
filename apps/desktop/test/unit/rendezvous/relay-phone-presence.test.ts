// F25 p14 (1.12.2026, relay-only): 39 times in 116 s the server ended a phone's tunnel with code 'closed', and the PC's
// log could not tell whether the phone closed only the tunnel or its whole server link went and came back (each new link
// registers anew, the server tells the PC the phone left and is online again). Owns: the one line per such change.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type WebSocket from 'ws';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { boxText, newBox } from '../../../src/shared/link/index.ts';
import { Meeting } from '../../../src/runtime/devices/rendezvous/service.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { fakeHost, memoryDb, recordingBus } from '../devices/fakes.ts';

class FakeWs extends EventEmitter {
  sent: Array<Record<string, unknown>> = [];
  bufferedAmount = 0;
  send(data: string | Buffer): void { if (typeof data === 'string') this.sent.push(JSON.parse(data)); }
  ping(): void { /* none */ }
  close(): void { this.terminate(); }
  terminate(): void { this.emit('close', 1006); }
  frame(value: Record<string, unknown>): void { this.emit('message', Buffer.from(JSON.stringify(value)), false); }
}

test("a phone's own server link going and coming back is one line each, with its device id; a PC's is none", async () => {
  const db = memoryDb();
  const me = await DeviceIdentity.load({ db, host: fakeHost(), clock: systemClock, name: 'Server' });
  const handset = await DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name: 'S9' });
  const other = await DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name: 'Notebook' });
  const repo = new DevicesRepo(db);
  const row = (id: string, kind: 'phone' | 'pc', who: DeviceIdentity): DeviceRecord =>
    ({ id, name: id, kind, role: kind === 'pc' ? 'home' : 'client', fingerprint: who.fingerprint, publicKey: b64url(who.publicKey), addresses: [], caps: {}, status: 'offline', self: false, pairedAt: 1 }) as DeviceRecord;
  repo.upsert(row('dev_phone0000001', 'phone', handset));
  repo.upsert(row('dev_notebook0001', 'pc', other));
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const log: Logger = { debug() {}, info: (message, data) => { lines.push({ message, data }); }, warn() {}, error() {} };
  const sockets: FakeWs[] = [];
  const meeting = new Meeting({
    db, bus: recordingBus().bus, log, clock: systemClock, identity: me,
    mesh: { setMeeting: () => undefined, accept: async () => undefined, online: () => true, cameOnline: () => undefined } as never,
    remote: { handle: async () => ({ ok: true }), wellKnown: () => ({ deviceId: me.deviceId, name: 'Server', fingerprint: me.fingerprint }), kinds: new Set() },
    relayUrl: () => 'ws://127.0.0.1:9', findable: () => false, port: () => undefined,
    timers: { set: () => 0, clear: () => undefined },
    socket: () => { const ws = new FakeWs(); sockets.push(ws); return ws as unknown as WebSocket; },
    phones: { acceptDirect: async () => '', closeAll: () => undefined },
  });
  meeting.start();
  const ws = sockets[0];
  assert.ok(ws, 'the PC dials the meeting server');
  ws.frame({ t: 'challenge', v: 1, n: 'n' });
  // the server's frames are handled in order through one queue (the link core's box is asynchronous WebCrypto)
  const handled = () => new Promise((resolve) => setTimeout(resolve, 50));
  await handled();
  const entry = async (who: DeviceIdentity) => { const box = (await newBox()).pub; return { fp: who.fingerprint, box, boxSig: b64url(who.sign(Buffer.from(boxText(box), 'utf8'))) }; };
  ws.frame({ t: 'ready', directOnly: true, fp: me.fingerprint, online: [await entry(handset), await entry(other)] });
  await handled();
  ws.frame({ t: 'presence', fp: handset.fingerprint, online: false }); // the phone's link ended at the server
  ws.frame({ t: 'presence', online: true, ...(await entry(handset)) }); // and its next one registered
  ws.frame({ t: 'presence', fp: other.fingerprint, online: false });
  await handled();
  const seen = lines.filter((line) => line.message === 'phone at the meeting server').map((line) => line.data);
  assert.deepEqual(seen, [
    { deviceId: 'dev_phone0000001', online: true },
    { deviceId: 'dev_phone0000001', online: false },
    { deviceId: 'dev_phone0000001', online: true },
  ]);
  assert.equal(JSON.stringify(lines).includes(handset.fingerprint), false, 'no fingerprint in the log');
  meeting.stop();
});
