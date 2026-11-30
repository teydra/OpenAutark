// Test rig for the iPhone web app's tunnel stack: the phone's end and the PC's end of a relay tunnel (both the link core's
// Tunnel, shared/link – identity-sync P3) joined the way the meeting server joins two ends – frames in, frames out, each
// delivered on a later microtask – with the tunnel seal derived as both sides do it (toBox ↔ fromSender), a phone key and
// the phone's dial to its pinned PC.
// Owns: these fixtures. Never: assertions.

import { same } from '../../../src/shared/bytes.ts';
import { dial, fromSender, newBox, newDeviceKey, signerOf, toBox, Tunnel, TUNNEL_INFO, type DeviceKey, type SecureChannel, type Wire } from '../../../src/shared/link/index.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { fakeHost, memoryDb } from '../devices/fakes.ts';

export interface TunnelPair {
  hosted: Tunnel;
  runtime: Tunnel;
  /** Frames the hosted side sent towards the PC (binary, header included). */
  toPc: Uint8Array[];
  /** Feeds a frame to the hosted side as if the relay delivered it. */
  inject(frame: Uint8Array): void;
}

export async function tunnelPair(): Promise<TunnelPair> {
  const box = await newBox();
  const sealed = await toBox(box.pub, TUNNEL_INFO);
  const cipher = (await fromSender(box, sealed.e, TUNNEL_INFO))!;
  const toPc: Uint8Array[] = [];
  let runtime!: Tunnel;
  const hosted = new Tunnel(7, 'pc', {
    send: (frame) => { toPc.push(frame); const copy = Buffer.from(frame); queueMicrotask(() => runtime.receive(copy)); },
    close: () => queueMicrotask(() => runtime.ended()),
  }, sealed.cipher);
  runtime = new Tunnel(7, 'phone', {
    send: (frame) => { const copy = new Uint8Array(frame); queueMicrotask(() => hosted.receive(copy)); },
    close: () => queueMicrotask(() => hosted.ended()),
  }, cipher);
  return { hosted, runtime, toPc, inject: (frame) => hosted.receive(frame) };
}

export const pcIdentity = (name = 'PC'): Promise<DeviceIdentity> => DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name });

export const phoneKey = (): Promise<DeviceKey> => newDeviceKey();

/** The phone's dial to the PC with key `pcPub` (connection.ts does the same). */
export const phoneDial = (wire: Wire, key: DeviceKey, deviceId: string, pcPub: Uint8Array, timeoutMs = 15_000): Promise<SecureChannel> =>
  dial(wire, signerOf(key, deviceId), { expect: (pub) => same(pub, pcPub), signal: AbortSignal.timeout(timeoutMs) });

export async function until<T>(read: () => T, ok: (value: T) => boolean, what: string, timeoutMs = 8_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
