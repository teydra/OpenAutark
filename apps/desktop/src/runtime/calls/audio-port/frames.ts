// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.9, package P4): the Audio Port's frames – reading a client's JSON
// control frame (attach / mute / end, shared/model/call-live.ts AudioPortClientFrame) strictly, and cutting PCM into the
// port's 20 ms frames (960 bytes of PCM16 LE mono 24 kHz) both ways.
// Owns: those checks and that framing. Never: sockets or calls.

import { AUDIO_PORT_FRAME_BYTES, type AudioPortClientFrame } from '../../../shared/model/call-live.ts';

const SOURCE = /^(person|app:[\w .-]{1,40}|caller:[\w .+()-]{1,40})$/;
const ID = /^[\w.:-]{1,128}$/;
const PLACE = /^[\w .+()-]{1,40}$/;

/** A client's text frame as a control frame, or a sentence why not. */
export function clientFrame(text: string): AudioPortClientFrame | string {
  if (text.length > 2_000) return 'Control frames are at most 2000 characters.';
  let value: unknown;
  try { value = JSON.parse(text); } catch { return 'A text frame must be JSON.'; }
  if (!value || typeof value !== 'object') return 'A control frame is a JSON object.';
  const frame = value as Record<string, unknown>;
  if (frame.t === 'mute') return typeof frame.on === 'boolean' ? { t: 'mute', on: frame.on } : 'mute needs on: true or false.';
  if (frame.t === 'end') return { t: 'end' };
  if (frame.t !== 'attach') return 'Unknown frame: t is attach, mute or end.';
  const chatId = typeof frame.chatId === 'string' ? frame.chatId : undefined;
  const callId = typeof frame.callId === 'string' ? frame.callId : undefined;
  if (!chatId === !callId) return 'attach needs chatId or callId (one of them).';
  if ((chatId && !ID.test(chatId)) || (callId && !ID.test(callId))) return 'attach: invalid chatId or callId.';
  // audio counts as the person's only when the client says so (review 07.12.2026 P4-1): unnamed audio is another app's
  const source = frame.source === undefined ? 'app:port' : frame.source;
  if (typeof source !== 'string' || !SOURCE.test(source)) return 'attach: source is person, app:<name> or caller:<label>.';
  // `place` names the leg in the call row, `quiet` keeps the voice silent until it is addressed: only places inside Autark send them (PortLink refuses them from a socket)
  const place = frame.place === undefined ? undefined : typeof frame.place === 'string' && PLACE.test(frame.place) ? frame.place : null;
  if (place === null) return 'attach: place is a short name.';
  if (frame.quiet !== undefined && frame.quiet !== true) return 'attach: quiet is true or left out.';
  return { t: 'attach', ...(chatId ? { chatId } : { callId }), source: source as Extract<AudioPortClientFrame, { t: 'attach' }>['source'], ...(place ? { place } : {}), ...(frame.quiet ? { quiet: true as const } : {}) };
}

/** Cuts PCM into whole 960-byte frames; the rest waits for the next push. */
export class Framer {
  private rest = new Uint8Array(0);

  push(pcm: Uint8Array): Uint8Array[] {
    const all = new Uint8Array(this.rest.byteLength + pcm.byteLength);
    all.set(this.rest, 0);
    all.set(pcm, this.rest.byteLength);
    const out: Uint8Array[] = [];
    let at = 0;
    for (; at + AUDIO_PORT_FRAME_BYTES <= all.byteLength; at += AUDIO_PORT_FRAME_BYTES) out.push(all.slice(at, at + AUDIO_PORT_FRAME_BYTES));
    this.rest = all.slice(at);
    return out;
  }
}
