// A phone that answers the 'shell' contract (shared/api/methods-phone.ts) over the bus, and an adb that really comes to the port or file it is
// told – for the tests of ADB through the Autark app (app-shell.ts). `device` is what the helper on the phone does with adb's bytes.

import { connect, type Socket } from 'node:net';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { recordingBus } from '../devices/fakes.ts';

type Told = Record<string, unknown>;
type Say = (data: Buffer) => void;
type Answer = { result?: unknown; error?: { code: string; message: string } };

export interface PhoneShell {
  asked: Array<{ do: string; seq?: number }>;
  /** Answers instead of the usual; `error` refuses. */
  answer: (args: Told) => Answer | undefined;
  say: Say;
  /** The helper ends the stream. */
  end(): void;
  streams: Set<string>;
}

/** The phone's app and helper: reads are filled strictly in seq order, writes must come in theirs. */
export function phoneShell(bus: ReturnType<typeof recordingBus>['bus'], deviceId: string, device: (data: Buffer, say: Say) => void = () => {}): PhoneShell {
  const reads = new Map<number, string>();
  let filled = 0;
  let written = 0;
  let out: Buffer[] = [];
  let ended = false;
  const reply = (id: string, answer: Answer) => queueMicrotask(() => bus.emit('phoneUse.reply', { deviceId, id, ...answer } as never));
  const fill = () => {
    for (let id = reads.get(filled); id !== undefined && (out.length || ended); id = reads.get(filled)) {
      reads.delete(filled++);
      const data = out.shift();
      reply(id, { result: data ? { data: data.toString('base64') } : { end: true } });
      if (!data) return;
    }
  };
  const phone: PhoneShell = { asked: [], answer: () => undefined, say: (data) => { out.push(data); fill(); }, end: () => { ended = true; fill(); }, streams: new Set() };
  bus.on('phoneUse.request', (request: PhoneUseRequest) => {
    if (request.deviceId !== deviceId || request.op !== 'shell') return;
    const args = request.args as { do: string; stream: string; seq: number; data?: string };
    phone.asked.push({ do: args.do, seq: args.seq });
    const own = phone.answer(args);
    if (own) return reply(request.id, own);
    if (args.do === 'state') return reply(request.id, { result: { state: 'on' } });
    if (args.do === 'open') {
      phone.streams.add(args.stream);
      filled = written = 0; out = []; ended = false; reads.clear();
      return reply(request.id, { result: { maxData: 1 << 20 } });
    }
    if (args.do === 'close') { phone.streams.delete(args.stream); return reply(request.id, { result: {} }); }
    if (!phone.streams.has(args.stream)) return reply(request.id, { error: { code: 'not_found', message: 'No such stream.' } });
    if (args.do === 'read') { reads.set(args.seq, request.id); return fill(); }
    if (args.seq !== written++) return reply(request.id, { error: { code: 'conflict', message: 'Out of order.' } });
    device(Buffer.from(String(args.data), 'base64'), phone.say);
    reply(request.id, { result: {} });
  });
  return phone;
}

/** An adb whose `connect` dials the address; `got` is what came back to it. */
export function dialingAdb() {
  const sockets = new Map<string, Socket>();
  const adb = {
    here: true, dialed: [] as string[], gone: [] as string[], got: Buffer.alloc(0), others: [] as Array<{ serial: string; state: string; model?: string }>,
    available: async () => adb.here,
    devices: async () => {
      if (!adb.here) throw new WorkforceError('unavailable', 'adb (Android platform tools) is not installed on this PC.');
      return [...adb.others, ...[...sockets].filter(([, socket]) => !socket.destroyed).map(([serial]) => ({ serial, state: 'device', model: 'Pixel_6' }))];
    },
    connect: async (address: string) => {
      adb.dialed.push(address);
      const [host, port] = address.split(':');
      await new Promise<void>((resolve, reject) => {
        const socket = host === 'localfilesystem' ? connect({ path: address.slice(host.length + 1) }, resolve) : connect(Number(port), host, resolve);
        socket.on('data', (data) => { adb.got = Buffer.concat([adb.got, data]); });
        socket.on('error', reject);
        sockets.set(address, socket);
      });
      return { address, already: false };
    },
    disconnect: async (serial: string) => { adb.gone.push(serial); sockets.get(serial)?.destroy(); sockets.delete(serial); return { serial, was: true }; },
    socket: (serial: string) => sockets.get(serial)!,
  };
  return adb;
}

export async function until(ready: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 600; i++) { if (ready()) return; await new Promise((resolve) => setTimeout(resolve, 5)); }
  throw new Error(`Never came: ${what}`);
}
