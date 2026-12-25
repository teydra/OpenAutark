// The emulator's microphone and loudspeaker through its own control port (emulator -grpc 8554), without any sound device on the machine:
// the host's PulseAudio gives an emulator without a window nothing, and one with a window I/O errors in both directions.
// The messages are AudioFormat and AudioPacket of the SDK's emulator_controller.proto, written by hand: two methods need no gRPC package.
// Owns: sound in and out. Never: taps, or what the sound means.

import { connect } from 'node:http2';
import { sleep } from './stand-in.mjs';

const PORT = 8554, SERVICE = '/android.emulation.control.EmulatorController/';
const STEP_MS = 20, AHEAD_MS = 100, FREE_MS = 10_000, LATE_MS = 15_000;

function varint(value) {
  const bytes = [];
  for (let left = value; ; left = Math.floor(left / 128)) { if (left < 128) return Buffer.from([...bytes, left]); bytes.push(left % 128 + 128); }
}
const part = (tag, bytes) => Buffer.concat([Buffer.from([tag]), varint(bytes.length), bytes]);
/** samplingRate = 1, channels = 2 (mono is 0, left out), format = 3 (AUD_FMT_S16 is 1). */
const formatOf = (rate) => Buffer.concat([Buffer.from([0x08]), varint(rate), Buffer.from([0x18, 1])]);
export const packetOf = (rate, pcm) => Buffer.concat([part(0x0a, formatOf(rate)), part(0x1a, pcm)]);
/** The sound in an AudioPacket (audio = 3). */
export function audioIn(message) {
  const read = () => { let value = 0, by = 1; for (;;) { const byte = message[at++]; if (byte === undefined) throw new Error('an audio packet that breaks off'); value += (byte & 127) * by; by *= 128; if (byte < 128) return value; } };
  let at = 0;
  while (at < message.length) {
    const tag = read(), size = read(); // a number, or the length of what follows
    if ((tag & 7) === 0) continue;
    if (tag === 0x1a) return message.subarray(at, at + size);
    at += size;
  }
  return Buffer.alloc(0);
}
const framed = (message) => { const head = Buffer.alloc(5); head.writeUInt32BE(message.length, 1); return Buffer.concat([head, message]); };

/** One gRPC call: `stream` to write to, `over` its end as { code, why }, `cancel()`. */
function call(method, onMessage) {
  const line = connect(`http://127.0.0.1:${PORT}`);
  const stream = line.request({ ':method': 'POST', ':path': SERVICE + method, 'content-type': 'application/grpc', te: 'trailers' });
  let held = Buffer.alloc(0), end = { code: '', why: 'the emulator closed the line' };
  const status = (headers) => { if (headers['grpc-status'] !== undefined) end = { code: String(headers['grpc-status']), why: decodeURIComponent(headers['grpc-message'] ?? '') }; };
  const broken = (error) => { if (!end.code) end = { code: 'broken', why: `${error.message}: does the emulator run with -grpc ${PORT}?` }; };
  line.on('error', broken); stream.on('error', broken);
  stream.on('response', status); stream.on('trailers', status);
  stream.on('data', (some) => {
    held = Buffer.concat([held, some]);
    while (held.length >= 5 && held.length >= 5 + held.readUInt32BE(1)) {
      const size = 5 + held.readUInt32BE(1);
      onMessage?.(held.subarray(5, size)); held = held.subarray(size);
    }
  });
  const call = { stream, ended: false, cancel: () => { stream.close(); line.destroy(); } };
  call.over = new Promise((resolve) => stream.once('close', () => { call.ended = true; line.close(); resolve(end); }));
  return call;
}

/** Said into the phone's microphone as fast as somebody speaks; back when the phone has taken in the last of it. The emulator holds
 *  sound back until something on the phone records, so a phone that does not listen is an error here and no silence. */
export async function say(samples, rate) {
  const pcm = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength), step = 2 * rate * STEP_MS / 1000;
  const free = Date.now() + FREE_MS;
  for (;;) {
    const mouth = call('injectAudio'), began = Date.now(), late = began + pcm.length / 2 / rate * 1000 + LATE_MS;
    for (let at = 0; at < pcm.length && !mouth.ended && Date.now() < late; at += step) {
      if (!mouth.stream.write(framed(packetOf(rate, pcm.subarray(at, at + step))))) await Promise.race([new Promise((resolve) => mouth.stream.once('drain', resolve)), mouth.over, sleep(LATE_MS)]);
      await sleep(Math.max(0, (at + step) / 2 / rate * 1000 - (Date.now() - began) - AHEAD_MS));
    }
    if (!mouth.ended) mouth.stream.end();
    const end = await Promise.race([mouth.over, sleep(Math.max(0, late - Date.now())).then(() => undefined)]);
    if (end?.code === '0') return;
    mouth.cancel();
    // 9: a sentence before this one still has the microphone, which the emulator lets go of a moment later.
    if (end?.code === '9' && Date.now() < free) { await sleep(300); continue; }
    throw new Error(end ? `the emulator’s microphone took no sound: ${end.code} ${end.why}` : 'nothing on the phone was recording: the emulator still holds the sentence');
  }
}

/** What leaves the phone's loudspeaker from now until the returned function is called. */
export function ear(rate) {
  const parts = [], heard = call('streamAudio', (message) => parts.push(audioIn(message)));
  heard.stream.end(framed(formatOf(rate)));
  return () => {
    heard.cancel();
    const all = Buffer.concat(parts);
    return new Int16Array(Uint8Array.from(all.subarray(0, all.length & ~1)).buffer);
  };
}
