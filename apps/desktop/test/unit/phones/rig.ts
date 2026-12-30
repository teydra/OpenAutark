// Test rig for a phone's link (identity-sync P8): a PC with a real RPC server (the system, files and direct handler modules, a
// test method that says who calls and one that waits for its test), the phones island (devices/phones) and the phone bridge (rendezvous/phone.ts), and a
// phone that dials it over an in-memory socket pair with the real handshake and channel and speaks the one frame set –
// its calls with ids, the answers and live frames it hears, and the PC's calls it answers with its own handlers.
// Owns: these fixtures. Never: assertions.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { connectSecure, type SecureChannel } from '../../../src/runtime/devices/channel.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { PhoneBridge } from '../../../src/runtime/devices/rendezvous/phone.ts';
import { PhoneLinks, phoneGone, phoneHeld, phoneRemoved, phoneScope } from '../../../src/runtime/devices/phones/index.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { register as system } from '../../../src/runtime/rpc/handlers/system.ts';
import { register as files } from '../../../src/runtime/rpc/handlers/files.ts';
import { register as direct } from '../../../src/runtime/rpc/handlers/direct.ts';
import type { Timers } from '../../../src/runtime/flow/timers.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { isBeat, isCall, isLive, isReply } from '../../../src/shared/link/index.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { fakeHost, memoryDb, recordingBus, silentLog } from '../devices/fakes.ts';

export const PHONE_ID = 'dev_phone0000000001';

/** A stored file on disk of `size` bytes (byte i = i & 255), its row, and the end of its folder. */
function storedFile(size: number): { ref: FileRef; file: string; remove(): void } {
  const dir = mkdtempSync(path.join(tmpdir(), 'phone-link-'));
  const bytes = Buffer.from(Array.from({ length: size }, (_, i) => i & 255));
  const id = createHash('sha256').update(bytes).digest('hex');
  const file = path.join(dir, id);
  writeFileSync(file, bytes);
  return { ref: { id, name: 'clip.mp4', mime: 'video/mp4', size, createdAt: 1 } as FileRef, file, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) };
}

export async function pc(options: { beatMs?: number; fileSize?: number; timers?: Timers; numbers?: () => Numbers | undefined; out?: () => boolean; door?: () => RpcExtras['door']; mergedAway?: (key: string) => boolean } = {}) {
  const db = memoryDb();
  const { bus, events } = recordingBus();
  const identity = await DeviceIdentity.load({ db, host: fakeHost(), clock: systemClock, name: 'Desk' });
  const stored = storedFile(options.fileSize ?? 2_500_000);
  const services = {
    db, bus, log: silentLog, clock: systemClock,
    files: { get: (id: string) => (id === stored.ref.id ? stored.ref : undefined), local: async () => stored.file },
  } as unknown as RuntimeServices;
  const table = new HandlerTable();
  system(table);
  files(table);
  direct(table);
  table.add('test.who' as never, { agent: 'open', person: 'member', params: { type: 'object', properties: {} } }, (_params, ctx) => ({ scope: ctx.scope }) as never);
  const slow: Array<(answer: unknown) => void> = []; // the test.slow calls in work, each answered by its test
  table.add('test.slow' as never, { agent: 'open', person: 'member', params: { type: 'object', properties: {} } }, () => new Promise((resolve) => { slow.push(resolve); }) as never);
  const rpc = new RpcServer({ services: () => services, extras: () => ({ door: options.door?.() }) as RpcExtras, table, log: silentLog });
  const whose = { db, numbers: options.numbers ?? (() => undefined) };
  const links = new PhoneLinks({ rpc, scope: (deviceId) => phoneScope(whose, deviceId), gone: (deviceId) => phoneGone(whose, deviceId), held: (deviceId) => phoneHeld(whose, deviceId), ...(options.out ? { out: options.out } : {}), bus, log: silentLog, ...(options.beatMs ? { beatMs: options.beatMs } : {}), ...(options.timers ? { timers: options.timers } : {}) });
  const repo = new DevicesRepo(db);
  const bridge = new PhoneBridge({ identity, log: silentLog, links, phone: (fp) => repo.byFingerprint(fp), removed: (key, id) => phoneRemoved({ ...whose, mergedAway: options.mergedAway ?? (() => false) }, key, id) });
  return { db, bus, events, identity, rpc, links, repo, bridge, stored, slow, stop: () => { bridge.closeAll(); links.closeAll(); rpc.close(); stored.remove(); } };
}

export type Pc = Awaited<ReturnType<typeof pc>>;

/** A paired phone's key and row on `desk`. */
export async function pairedPhone(desk: Pc) {
  const handset = await DeviceIdentity.load({ db: memoryDb(), host: fakeHost(), clock: systemClock, name: 'Pixel' });
  desk.repo.upsert({ id: PHONE_ID, name: 'Pixel', kind: 'phone', role: 'client', fingerprint: handset.fingerprint, publicKey: b64url(handset.publicKey), addresses: [], caps: {}, status: 'online', self: false, pairedAt: 1 });
  return handset;
}

/** The phone's end: its calls, what it heard, and its answers to the PC's calls. */
export class PhoneEnd {
  readonly channel: SecureChannel;
  readonly lives: Array<{ event: string; data: unknown }> = [];
  beats = 0;
  private next = 1;
  private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();

  readonly handlers: Record<string, (params: unknown) => Promise<unknown> | unknown>;

  constructor(channel: SecureChannel, handlers: Record<string, (params: unknown) => Promise<unknown> | unknown> = {}) {
    this.channel = channel;
    this.handlers = handlers;
    channel.onMessage((message) => {
      if (isBeat(message)) { this.beats++; return; }
      if (isLive(message)) { this.lives.push({ event: message.event, data: message.data }); return; }
      if (isCall(message)) { void this.serve(message.id, message.method, message.params); return; }
      if (isReply(message)) {
        const entry = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if ('error' in message && message.error) entry?.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
        else entry?.resolve((message as { result: unknown }).result);
      }
    });
    channel.onClose(() => { for (const entry of this.waiting.values()) entry.reject(new Error('closed')); this.waiting.clear(); });
  }

  call(method: string, params?: unknown): Promise<unknown> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      void this.channel.send(params === undefined ? { id, method } : { id, method, params });
    });
  }

  private async serve(id: number, method: string, params: unknown): Promise<void> {
    const handler = this.handlers[method];
    try {
      if (!handler) throw Object.assign(new Error(`Unknown method ${method}.`), { code: 'not_found' });
      void this.channel.send({ id, result: await handler(params) });
    } catch (error) {
      void this.channel.send({ id, error: { code: (error as { code?: string }).code ?? 'conflict', message: (error as Error).message } });
    }
  }
}

/** The phone dials `desk` (a tunnel the PC accepts for its row) and speaks frames on the channel. `inOrder`: it hears the close
 *  after every frame before it, as the app does (it opens a frame on the socket's own thread; this channel opens them beside it). */
export async function link(desk: Pc, handset: DeviceIdentity, handlers: PhoneEnd['handlers'] = {}, options: { direct?: boolean; quotaOnClose?: boolean; inOrder?: boolean } = {}): Promise<PhoneEnd> {
  const [pipe, theirs] = socketPair();
  const mine: typeof pipe = options.inOrder ? { ...pipe, onClose: (listener) => pipe.onClose((code) => { setTimeout(() => listener(code), 100); }) } : pipe;
  const record = desk.repo.get(PHONE_ID)!;
  const wire: typeof theirs = options.quotaOnClose
    ? { ...theirs, onClose: (listener) => theirs.onClose((code) => listener(code, { error: 'relay daily limit' })) } : theirs;
  const [channel] = await Promise.all([connectSecure(mine, handset, desk.identity.fingerprint),
    options.direct ? desk.bridge.acceptDirect(wire) : desk.bridge.accept(wire, record)]);
  return new PhoneEnd(channel, handlers);
}

export const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(ok: () => boolean, what: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!ok()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await settle(10);
  }
}
