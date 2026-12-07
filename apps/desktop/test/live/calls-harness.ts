// Calls rebuilt (workspace DESIGN.md 07.12.2026 §9.4, package P4): the live timing harness – one real voice call without
// a device: the runtime's own WebRTC leg (audio-port/rtc-leg.ts) plays a WAV clip (PCM16 mono 24 kHz) into an engine,
// records the answer as a WAV and measures the first voice after the clip's end. By hand only (it uses a real login or
// key and real minutes); test/live/calls-codex-live.test.ts runs it. Never prints a token or an account id: the events it
// keeps are transcripts and timings.
// Owns: that run. Never: product code paths beyond the engine's open().

import { readFileSync, writeFileSync } from 'node:fs';
import WebSocket from 'ws';
import type { LiveVoiceEngine, LiveVoiceEvents, LiveVoiceSession } from '../../src/shared/model/call-live.ts';
import type { EngineSocket } from '../../src/runtime/calls/realtime/engine.ts';
import { RuntimeLeg } from '../../src/runtime/calls/audio-port/rtc-leg.ts';
import type { LiveFetch } from '../../src/runtime/calls/voice/live-webrtc.ts';

export const realFetch: LiveFetch = (url, init) => fetch(url, init as RequestInit) as unknown as ReturnType<LiveFetch>;
export const realConnect = (url: string, headers: Record<string, string>) => new WebSocket(url, { headers, followRedirects: false, maxPayload: 4 * 1024 * 1024 }) as unknown as EngineSocket;

/** PCM16 mono samples of a 24 kHz WAV (the data chunk). */
export function wavPcm(file: string): Uint8Array {
  const bytes = readFileSync(file);
  if (bytes.readUInt32LE(24) !== 24_000 || bytes.readUInt16LE(22) !== 1) throw new Error('The clip must be mono 24 kHz PCM16.');
  let at = 12;
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32LE(at + 4);
    if (bytes.toString('ascii', at, at + 4) === 'data') return new Uint8Array(bytes.subarray(at + 8, at + 8 + size));
    at += 8 + size + (size % 2);
  }
  throw new Error('The clip has no data chunk.');
}

export function writeWav(file: string, pcm: Uint8Array): void {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.byteLength, 4); head.write('WAVE', 8); head.write('fmt ', 12);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(24_000, 24);
  head.writeUInt32LE(48_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.byteLength, 40);
  writeFileSync(file, Buffer.concat([head, Buffer.from(pcm)]));
}

const level = (pcm: Uint8Array): number => {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let sum = 0;
  for (let at = 0; at + 1 < pcm.byteLength; at += 2) sum += view.getInt16(at, true) ** 2;
  return Math.sqrt(sum / Math.max(1, pcm.byteLength / 2));
};

export interface HarnessResult {
  heard: string[];
  said: string[];
  delegated: string[];
  errors: string[];
  /** ms from the clip's last sample sent to the first loud answer packet after it (full duplex: earlier answers came during the clip). */
  firstVoiceMs?: number;
  createMs: number;
  replyBytes: number;
  told?: string;
}

/** One call: open the engine on the leg's offer, play the clip, wait `listenMs`, optionally `tell` a line and wait again. */
export async function runCall(engine: LiveVoiceEngine, clip: Uint8Array, options: { listenMs: number; tell?: string; replyWav?: string; instructions?: string }): Promise<HarnessResult> {
  const result: HarnessResult = { heard: [], said: [], delegated: [], errors: [], createMs: 0, replyBytes: 0 };
  const reply: Uint8Array[] = [];
  let clipEnd = 0;
  const leg = new RuntimeLeg({ onAudio: (pcm) => {
    reply.push(pcm);
    if (clipEnd && Date.now() >= clipEnd && result.firstVoiceMs === undefined && level(pcm) > 500) result.firstVoiceMs = Date.now() - clipEnd;
  } });
  const events: LiveVoiceEvents = {
    heardPartial: () => undefined,
    heard: (text) => { result.heard.push(text); },
    said: (text) => { result.said.push(text); },
    speechStarted: () => undefined, answerStarted: () => undefined, answerDone: () => undefined,
    delegated: (text) => { result.delegated.push(text); },
    toolCall: async () => 'not available',
    usage: () => undefined,
    error: (message) => { result.errors.push(message); },
    closed: () => undefined,
  };
  let session: LiveVoiceSession | undefined;
  try {
    const offer = await leg.offer();
    const started = Date.now();
    const opened = await engine.open({ engine: engine.id, model: '', instructions: options.instructions ?? 'You are a friendly voice in a test call. Answer in one short sentence. When a context note asks you to say something, say it.', context: '', history: [], tools: false }, events, { offer });
    result.createMs = Date.now() - started;
    session = opened.session;
    await leg.answer(opened.answer ?? '');
    await new Promise((resolve) => setTimeout(resolve, 1_000)); // the media connects
    leg.send(clip);
    clipEnd = Date.now() + leg.pendingMs;
    await new Promise((resolve) => setTimeout(resolve, leg.pendingMs + options.listenMs));
    if (options.tell) { result.told = options.tell; session.tell(options.tell); await new Promise((resolve) => setTimeout(resolve, options.listenMs * 2)); }
  } finally {
    session?.close();
    leg.close();
  }
  const all = Buffer.concat(reply.map((piece) => Buffer.from(piece)));
  result.replyBytes = all.byteLength;
  if (options.replyWav) writeWav(options.replyWav, all);
  return result;
}
