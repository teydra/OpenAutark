// 3.1.161: Twilio's bidirectional Media Stream of one admitted call, made into the provider seam (provider.ts). The
// socket arrived through TwilioRoute.upgrade; nothing flows until START matches the slot (twilio-route.ts start). Then:
// inbound media (base64 μ-law, ≤ MAX_FRAME bytes) → onAudio; send → 'media' frames in 20 ms pieces; clear → 'clear';
// stop, close, an oversized or malformed frame, a flood, silence past IDLE_MS or MAX_CALL_MS → one end, both sides closed
// and only this call's slot freed. Twilio's call id never leaves this file; the core gets an opaque key.
// Owns: that framing and its bounds. Never: the signature (twilio-route.ts), the voice, the note.

import { randomBytes } from 'node:crypto';
import type { PhoneSession } from './provider.ts';
import type { Slot, TwilioRoute } from './twilio-route.ts';

/** The part of a ws socket the stream uses (a fake in tests). */
export interface StreamSocket {
  on(event: 'message', listener: (data: unknown, isBinary: boolean) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'error', listener: () => void): void;
  send(text: string): void;
  close(code?: number, reason?: string): void;
}

export interface StreamTimers { later(ms: number, run: () => void): { stop(): void } }

export const MAX_FRAME = 640; // 80 ms of μ-law; Twilio sends 20 ms (160 bytes)
export const MAX_MESSAGES_PER_S = 200;
export const IDLE_MS = 30_000;
export const MAX_CALL_MS = 15 * 60_000;
const OUT_PIECE = 160;
const MAX_TEXT = 8 * 1024;

const realTimers: StreamTimers = { later: (ms, run) => { const timer = setTimeout(run, ms); timer.unref?.(); return { stop: () => clearTimeout(timer) }; } };

/** Wires one upgraded socket: `onCall` gets the session once START matched; a mismatch closes the socket. */
export function attachTwilioStream(socket: StreamSocket, route: TwilioRoute, onCall: (session: PhoneSession, slot: Slot) => void, options: { now?: () => number; timers?: StreamTimers } = {}): void {
  const now = options.now ?? Date.now;
  const timers = options.timers ?? realTimers;
  let slot: Slot | undefined;
  let streamSid = '';
  let ended = false;
  let window = { at: now(), count: 0 };
  const audio: Array<(ulaw: Uint8Array) => void> = [];
  const ends: Array<(reason: string) => void> = [];
  const startBy = timers.later(5_000, () => { if (!slot) end('no-start'); });
  let idle: { stop(): void } | null = null;
  let longest: { stop(): void } | null = null;
  const touch = () => { idle?.stop(); idle = timers.later(IDLE_MS, () => end('idle')); };

  const out = (event: Record<string, unknown>) => { if (ended || !streamSid) return; try { socket.send(JSON.stringify({ ...event, streamSid })); } catch { end('send-failed'); } };

  function end(reason: string): void {
    if (ended) return;
    ended = true;
    startBy.stop(); idle?.stop(); longest?.stop();
    route.free(slot ? undefined : reason, slot?.callSid);
    try { socket.close(1000, 'call ended'); } catch { /* gone */ }
    for (const listener of ends.splice(0)) { try { listener(reason); } catch { /* the core's own */ } }
  }

  const session = (active: Slot): PhoneSession => ({
    key: `phone-${randomBytes(12).toString('base64url')}`,
    ...(active.callerNumber ? { callerNumber: active.callerNumber } : {}),
    onAudio: (listener) => { audio.push(listener); },
    onEnd: (listener) => { if (ended) listener('ended'); else ends.push(listener); },
    send: (ulaw) => { for (let at = 0; at < ulaw.byteLength; at += OUT_PIECE) out({ event: 'media', media: { payload: Buffer.from(ulaw.subarray(at, at + OUT_PIECE)).toString('base64') } }); },
    clear: () => out({ event: 'clear' }),
    end: (reason) => end(reason),
  });

  socket.on('error', () => end('socket-error'));
  socket.on('close', () => end('hung-up'));
  socket.on('message', (data, isBinary) => {
    if (ended) return;
    const t = now();
    if (t - window.at >= 1_000) window = { at: t, count: 0 };
    if (++window.count > MAX_MESSAGES_PER_S) { end('flood'); return; }
    const text = isBinary ? '' : String(data);
    if (!text || text.length > MAX_TEXT) { end('bad-frame'); return; }
    let message: Record<string, unknown>;
    try { message = JSON.parse(text) as Record<string, unknown>; } catch { end('bad-frame'); return; }
    if (!message || typeof message !== 'object') { end('bad-frame'); return; }
    switch (message.event) {
      case 'connected': return;
      case 'start': {
        if (slot) { end('second-start'); return; }
        const start = message.start as Record<string, unknown> | undefined;
        const format = start?.mediaFormat as Record<string, unknown> | undefined;
        const matched = route.start({ callSid: start?.callSid, accountSid: start?.accountSid, encoding: format?.encoding, sampleRate: format?.sampleRate, channels: format?.channels });
        const sid = typeof message.streamSid === 'string' ? message.streamSid : typeof start?.streamSid === 'string' ? start.streamSid : '';
        if (!matched || !sid) { end('start-refused'); return; }
        slot = matched;
        streamSid = sid;
        startBy.stop();
        touch();
        longest = timers.later(MAX_CALL_MS, () => end('max-duration'));
        onCall(session(matched), matched);
        return;
      }
      case 'media': {
        if (!slot) { end('media-before-start'); return; }
        const media = message.media as Record<string, unknown> | undefined;
        if (media?.track !== undefined && media.track !== 'inbound') return;
        const payload = typeof media?.payload === 'string' ? Buffer.from(media.payload, 'base64') : undefined;
        if (!payload || payload.byteLength > MAX_FRAME) { end('bad-media'); return; }
        touch();
        for (const listener of audio) { try { listener(new Uint8Array(payload)); } catch { /* the core's own */ } }
        return;
      }
      case 'stop': end('hung-up'); return;
      default: return; // mark, dtmf: nothing to do in v1
    }
  });
}
