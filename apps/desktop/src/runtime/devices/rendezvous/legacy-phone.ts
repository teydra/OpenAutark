// Floor hint 0.3.29 (task_vmdqwmrz, 02.12.2026): a phone app from before the frames (link protocol below 3 – the Android
// app 0.3.27 and older, which speaks byte streams {t:'o'|'d'|'a'|'e', s}) shows nothing of a close: the channel ends and
// its page says "<PC> not reachable" for ever. Its page asks its PC's version first, though (0.3.27 ui/lib/rpc.ts:
// system.info over /ws) and says "Update Autark on <deviceName>" at once for one that is too old. So the phone's
// authenticated channel stays open and only this answers it: /ws gets a 101 and, for system.info, version 0.0.0 with the
// deviceName "this phone (app too old for this PC)" – the page then reads "Update Autark on this phone (app too old for
// this PC)"; every other request gets a 426 that says where the app updates. Bounded: at most LEGACY_MAX_STREAMS
// streams, a request head up to LEGACY_HEAD_MAX, and the channel ends LEGACY_IDLE_MS after its last stream.
// Owns: those answers. Never: reaches the runtime, a token or any company data – nothing here reads more than the
// request's own bytes; trust and the handshake stay phone.ts's.

import { createHash } from 'node:crypto';
import type { SecureChannel } from '../channel.ts';

export const LEGACY_MAX_STREAMS = 4;
export const LEGACY_HEAD_MAX = 32 * 1024;
export const LEGACY_IDLE_MS = 2 * 60_000;
/** What the old page shows after "Update Autark on " (it keeps 40 characters). */
export const LEGACY_DEVICE_NAME = 'this phone (app too old for this PC)';
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/** Bytes of WebSocket frames a stream may hold unparsed (the page's hello and system.info are far below). */
const WS_BUFFER_MAX = 64 * 1024;

/** RFC 6455 §1.3: the Sec-WebSocket-Accept for a Sec-WebSocket-Key. */
export const wsAccept = (key: string): string => createHash('sha1').update(key + WS_GUID).digest('base64');

/** The 426 body: the app is older than this PC, and where it updates. */
export function legacyText(pcVersion?: string): string {
  return `This Autark app is older than your PC${pcVersion ? ` (Autark ${pcVersion})` : ''}. Update the app: the Update bar at the top of the app, Google Play, or openautark.com.`;
}

/** One unmasked server frame (FIN set). */
export function wsFrame(opcode: number, payload: Buffer): Buffer {
  const head = payload.length < 126 ? Buffer.from([0x80 | opcode, payload.length]) : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 0xff]);
  return Buffer.concat([head, payload]);
}

/** The first whole client frame in `data`, unmasked: its opcode, payload and length in bytes; null while incomplete; 'bad' for one this never takes. */
export function readWsFrame(data: Buffer): { opcode: number; payload: Buffer; size: number } | null | 'bad' {
  if (data.length < 2) return null;
  const masked = (data[1]! & 0x80) !== 0;
  let length = data[1]! & 0x7f;
  let offset = 2;
  if (length === 127) return 'bad';
  if (length === 126) { if (data.length < 4) return null; length = data.readUInt16BE(2); offset = 4; }
  const size = offset + (masked ? 4 : 0) + length;
  if (data.length < size) return null;
  const payload = Buffer.from(data.subarray(size - length, size));
  if (masked) for (let i = 0; i < length; i++) payload[i] = payload[i]! ^ data[offset + (i % 4)]!;
  return { opcode: data[0]! & 0x0f, payload, size };
}

/** A text frame's JSON as a call, or null. */
function callOf(payload: Buffer): { id?: unknown; method?: unknown } | null {
  try {
    const value: unknown = JSON.parse(payload.toString('utf8'));
    return value && typeof value === 'object' ? value as { id?: unknown; method?: unknown } : null;
  } catch { return null; }
}

type Channel = Pick<SecureChannel, 'send' | 'onMessage' | 'onClose' | 'close' | 'closed'>;
interface Stream { head: Buffer; ws: Buffer | null }

/** Serves an old phone app's streams on its authenticated `channel` with the update hint only (see the top). */
export function serveLegacyPhone(channel: Channel, options: { app?: string; idleMs?: number } = {}): void {
  const streams = new Map<number, Stream>();
  let idle: ReturnType<typeof setTimeout> | undefined;
  const send = (message: unknown) => { if (!channel.closed) void channel.send(message); };
  const out = (s: number, bytes: Buffer) => send({ t: 'd', s, b: bytes.toString('base64') });
  const arm = () => {
    clearTimeout(idle);
    if (streams.size || channel.closed) return;
    idle = setTimeout(() => channel.close(), options.idleMs ?? LEGACY_IDLE_MS);
    idle.unref?.();
  };
  const end = (s: number, tell: boolean) => {
    if (!streams.delete(s)) return;
    if (tell) send({ t: 'e', s });
    arm();
  };
  const upgrade = (s: number, stream: Stream, head: string, rest: Buffer) => {
    const lines = head.split('\r\n');
    const field = (name: string) => { const line = lines.slice(1).find((each) => each.slice(0, each.indexOf(':')).trim().toLowerCase() === name); return line?.slice(line.indexOf(':') + 1).trim(); };
    const key = field('sec-websocket-key');
    if (!/^GET \/ws(\?\S*)? HTTP\/1\.1$/.test(lines[0] ?? '') || field('upgrade')?.toLowerCase() !== 'websocket' || !key) return false;
    out(s, Buffer.from(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${wsAccept(key)}\r\n\r\n`, 'latin1'));
    stream.ws = Buffer.alloc(0);
    frames(s, stream, rest);
    return true;
  };
  const frames = (s: number, stream: Stream, data: Buffer) => {
    stream.ws = Buffer.concat([stream.ws!, data]);
    if (stream.ws.length > WS_BUFFER_MAX) return end(s, true);
    for (;;) {
      const frame = readWsFrame(stream.ws);
      if (frame === 'bad') return end(s, true);
      if (!frame) return;
      stream.ws = stream.ws.subarray(frame.size);
      if (frame.opcode === 0x8) { out(s, wsFrame(0x8, Buffer.from([0x03, 0xe8]))); return end(s, true); }
      if (frame.opcode === 0x9) { out(s, wsFrame(0xa, frame.payload)); continue; }
      if (frame.opcode !== 0x1) continue;
      const call = callOf(frame.payload);
      if (typeof call?.id !== 'number' || call.method !== 'system.info') continue;
      out(s, wsFrame(0x1, Buffer.from(JSON.stringify({ id: call.id, result: { version: '0.0.0', deviceName: LEGACY_DEVICE_NAME } }))));
      out(s, wsFrame(0x8, Buffer.from([0x03, 0xe8])));
      return end(s, true);
    }
  };
  const refuse = (s: number) => {
    const body = Buffer.from(legacyText(options.app), 'utf8');
    out(s, Buffer.concat([Buffer.from(`HTTP/1.1 426 Upgrade Required\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${body.length}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n`, 'latin1'), body]));
    end(s, true);
  };
  channel.onMessage((value) => {
    const message = value as { t?: unknown; s?: unknown; b?: unknown } | null;
    const s = message?.s;
    if (!Number.isInteger(s) || (s as number) < 0) return;
    const id = s as number;
    const stream = streams.get(id);
    if (message?.t === 'o') {
      if (stream || streams.size >= LEGACY_MAX_STREAMS) { send({ t: 'e', s: id }); return; }
      streams.set(id, { head: Buffer.alloc(0), ws: null });
      arm();
    } else if (message?.t === 'e') end(id, false);
    else if (message?.t === 'd' && stream && typeof message.b === 'string') {
      const data = Buffer.from(message.b, 'base64');
      send({ t: 'a', s: id, n: data.length }); // the app sends at most its window unacknowledged
      if (stream.ws) return frames(id, stream, data);
      stream.head = Buffer.concat([stream.head, data]);
      const at = stream.head.indexOf('\r\n\r\n');
      if (at < 0) { if (stream.head.length > LEGACY_HEAD_MAX) end(id, true); return; }
      if (at + 4 > LEGACY_HEAD_MAX) return end(id, true);
      if (!upgrade(id, stream, stream.head.subarray(0, at).toString('latin1'), stream.head.subarray(at + 4))) refuse(id);
    }
  });
  channel.onClose(() => { clearTimeout(idle); streams.clear(); });
  arm();
}
