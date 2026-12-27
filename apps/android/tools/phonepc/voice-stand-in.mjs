// A voice service that is no model: the realtime socket of a call and the transcription of a dictation, as OpenAI shapes them
// (apps/desktop/src/runtime/calls/realtime/openai.ts, runtime/voice/transcribe.ts), for voice.mjs.
// It knows a few sentences by their sound and nothing else. What reaches it is compared with them, so it writes down or answers a
// sentence only when that sentence really arrived; silence, noise and other words get no text and no answer.
// Beside it a model server that knows one request: it judges what was said to a locked phone (runtime/calls/spoken-stand-in.ts).
// Owns: that comparison, the doors, and what was heard at them (`seen`). Never: a real account, key or voice of a person.

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { dialectOf } from './dialects.mjs';
import { lowPort } from './stand-in.mjs';

export const RATE = 24_000; // PCM16 mono, both ways of a call
export const LIVE_MODEL = 'stand-in-realtime', HEARING_MODEL = 'stand-in-transcribe', JUDGING_MODEL = 'stand-in-judge';
const FRAME = RATE / 50; // 20 ms
export const LOUD = 300; // of 32768: far above a quiet room, far below speech
const QUIET_FRAMES = 40; // 800 ms without speech end a sentence
const PIECE = 30, SLIP = 5, DRIFT = 20; // frames: 0.6 s, 0.1 s and 0.4 s, see `found`
const SAME = 0.7; // how alike two sounds are when they are the same sentence; other sentences stay well below

// ---- sound --------------------------------------------------------------------------------------------------------------------

/** The samples of a PCM16 WAV as mono at RATE. */
export function wavSamples(bytes) {
  const file = Buffer.from(bytes);
  if (file.toString('latin1', 0, 4) !== 'RIFF') throw new Error('no WAV file');
  let rate = 0, channels = 1, data;
  for (let at = 12; at + 8 <= file.length;) {
    const name = file.toString('latin1', at, at + 4), size = Math.min(file.readUInt32LE(at + 4), file.length - at - 8);
    if (name === 'fmt ') { channels = file.readUInt16LE(at + 10); rate = file.readUInt32LE(at + 12); if (file.readUInt16LE(at + 22) !== 16) throw new Error('a WAV that is not PCM16'); }
    if (name === 'data') data = file.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  if (!data || !rate) throw new Error('a WAV without sound');
  const count = Math.floor(data.length / 2 / channels), out = new Int16Array(Math.floor(count * RATE / rate));
  const read = (index) => data.readInt16LE(Math.min(index, count - 1) * 2 * channels);
  for (let i = 0; i < out.length; i += 1) { const at = i * rate / RATE, low = Math.floor(at); out[i] = Math.round(read(low) + (read(low + 1) - read(low)) * (at - low)); }
  return out;
}

/** A WAV of these samples, as a recording is sent. */
export function wavOf(samples) {
  const head = Buffer.alloc(44), data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** A room nobody speaks in: never digital silence, which the app rightly calls a dead microphone. */
export const room = (ms) => Int16Array.from({ length: Math.round(ms * RATE / 1000) }, () => Math.round((Math.random() - 0.5) * 40));

export const joined = (...parts) => { const out = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length; } return out; };

const rms = (samples, from = 0, to = samples.length) => { let sum = 0; for (let i = from; i < to; i += 1) sum += samples[i] ** 2; return Math.sqrt(sum / Math.max(1, to - from)); };

/** How loud nine parts of the voice's range are, every 20 ms, on a logarithmic scale: the shape of a sentence, whatever its volume. */
function shape(samples) {
  const frames = Math.floor(samples.length / FRAME);
  return [220, 330, 500, 750, 1100, 1600, 2200, 2900, 3700].map((hz) => {
    const w = 2 * Math.PI * hz / RATE, alpha = Math.sin(w) / 6, a0 = 1 + alpha, b = alpha / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - alpha) / a0;
    const row = new Float64Array(frames);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let frame = 0; frame < frames; frame += 1) {
      let sum = 0;
      for (let i = frame * FRAME; i < (frame + 1) * FRAME; i += 1) { const x = samples[i], y = b * (x - x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; sum += y * y; }
      row[frame] = Math.log(20 + Math.sqrt(sum / FRAME));
    }
    return row;
  });
}

/** From the first loud frame to the last one. */
function spoken(samples) {
  let first = -1, last = -1;
  for (let at = 0; at + FRAME <= samples.length; at += FRAME) if (rms(samples, at, at + FRAME) > LOUD) { if (first < 0) first = at; last = at + FRAME; }
  return first < 0 ? samples.subarray(0, 0) : samples.subarray(first, last);
}

/** How alike `part` is to the best place in `whole`: 1 the same, about 0 nothing in common. */
export const alike = (part, whole) => found(part, whole).like;

/** The same, and how long and how loud (of 32768) that place is: `alike` alone goes by the shape, whatever the volume. */
export function heardIn(part, whole) {
  const { like, at } = found(part, whole), from = Math.max(0, at - 10) * FRAME, there = whole.subarray(from, from + spoken(part).length);
  return { like, s: there.length / RATE, loud: Math.round(rms(there)) };
}

/** The same with that place, in frames. A call's sound comes over a network: where the machine was slow for a moment, the receiving end
 *  stretches or shortens it (a passed call had 0.3 s more, spread over 3.5 s). So every PIECE may lie up to SLIP from where the one
 *  before it was, DRIFT in all. Other sentences gain nothing by that. */
function found(part, whole) {
  const own = shape(spoken(part)), other = shape(whole), length = own[0].length;
  if (length < 15 || other[0].length < length * 0.9) return { like: 0, at: 0 };
  const edge = 10 + DRIFT; // before and after it: silence
  const padded = other.map((row) => { const out = new Float64Array(row.length + 2 * edge).fill(Math.log(20)); out.set(row, edge); return out; });
  const apart = (from, to, by) => own.reduce((sum, row, band) => { for (let i = from; i < to; i += 1) sum += Math.abs(row[i] - padded[band][i + by]); return sum; }, 0);
  let best = { like: 0, at: 0 };
  for (let shift = DRIFT; shift + length + DRIFT <= padded[0].length; shift += 1) {
    const at = new Int32Array(length);
    for (let from = 0, by = 0; from < length; from += PIECE) {
      const to = Math.min(length, from + PIECE);
      let nearest = Infinity, next = by;
      for (let off = from ? Math.max(-DRIFT, by - SLIP) : 0; off <= (from ? Math.min(DRIFT, by + SLIP) : 0); off += 1) { const far = apart(from, to, shift + off); if (far < nearest) { nearest = far; next = off; } }
      by = next;
      for (let i = from; i < to; i += 1) at[i] = i + shift + by;
    }
    let sum = 0;
    own.forEach((row, band) => {
      let ma = 0, mb = 0, ab = 0, aa = 0, bb = 0;
      for (let i = 0; i < length; i += 1) { ma += row[i]; mb += padded[band][at[i]]; }
      ma /= length; mb /= length;
      for (let i = 0; i < length; i += 1) { const a = row[i] - ma, b = padded[band][at[i]] - mb; ab += a * b; aa += a * a; bb += b * b; }
      sum += aa && bb ? ab / Math.sqrt(aa * bb) : 0;
    });
    if (sum / own.length > best.like) best = { like: sum / own.length, at: shift - edge + 10 };
  }
  return best;
}

/** Any recording as samples: a WAV here, everything else through ffmpeg. */
export async function decoded(bytes) {
  if (bytes.toString('latin1', 0, 4) === 'RIFF') return wavSamples(bytes);
  const child = spawn('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const out = [];
  child.stdout.on('data', (chunk) => out.push(chunk));
  child.stdin.on('error', () => undefined); child.stdin.end(bytes);
  await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code) => (code ? reject(new Error(`ffmpeg ended with ${code}`)) : resolve())); });
  const all = Buffer.concat(out);
  return new Int16Array(Uint8Array.from(all.subarray(0, all.length - all.length % 2)).buffer);
}

/** What of the known `sentences` ([{ text, samples, answer? }]) is in a recording: `what` for the log (seconds, how loud, how alike, the
 *  text of every known one in the order they were said), `one` the one to answer. */
export const recogniser = (sentences) => (samples) => {
  const all = sentences.map((one) => ({ one, ...found(one.samples, samples) })), known = all.filter(({ like }) => like >= SAME).sort((a, b) => a.at - b.at).map(({ one }) => one);
  const what = { s: Number((samples.length / RATE).toFixed(1)), loud: Math.round(rms(samples)), like: Number(Math.max(...all.map(({ like }) => like)).toFixed(2)), text: known.map(({ text }) => text).join(' ') };
  return { what, one: known.find(({ answer }) => answer) ?? known[0] };
};

/** Keeps the sentences of the calls as the recogniser got them, for the day one scores too low: heard-1.wav and so on in `folder`, named in
 *  the log beside its score. `recogniser(sentences)(wavSamples(readFileSync(file)))` gives that very score again. */
export const keeper = (folder) => { let no = 0; return (samples) => { const file = `heard-${++no}.wav`; writeFileSync(path.join(folder, file), wavOf(samples)); return file; }; };

/** Cuts sentences out of what streams in: `began` when somebody speaks, `ended(samples)` after 800 ms without speech. `mine` counts how
 *  many milliseconds came and how many of them were loud. Returns the door for the samples, in pieces of any length. */
export function listener(mine, { began, ended }) {
  let rest = new Int16Array(0), kept = [], quiet = 0, speaking = false;
  const frame = (samples) => {
    const loud = rms(samples) > LOUD;
    mine.ms += 20; if (loud) mine.loudMs += 20;
    kept.push(samples);
    if (!speaking) {
      kept = kept.slice(-15); // 300 ms before the first loud frame belong to the sentence
      if (kept.filter((one) => rms(one) > LOUD).length >= 5) { speaking = true; began(); }
      return;
    }
    quiet = loud ? 0 : quiet + 1;
    if (quiet < QUIET_FRAMES && kept.length <= 1500) return;
    const heard = joined(...kept);
    kept = []; speaking = false; quiet = 0;
    ended(heard);
  };
  return (samples) => {
    const all = joined(rest, samples);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) frame(all.slice(at, at + FRAME));
    rest = all.slice(at);
  };
}

// ---- the service ----------------------------------------------------------------------------------------------------------------

/** `sentences`: [{ text, samples, answer?: { text, samples } }]. `WebSocketServer`: of the package ws. `key`: the one it lets in.
 *  `keep`: a keeper. `seen`: per recording and per sentence of a call what arrived (seconds, how loud, how alike) and what it was taken for. */
export async function voiceStandIn({ sentences, WebSocketServer, key, log, keep, host = '127.0.0.1' }) {
  const seen = { dictated: [], calls: [] };
  const recognised = recogniser(sentences);
  const allowed = (request) => request.headers.authorization === `Bearer ${key}`;

  const server = http.createServer(async (request, response) => {
    const answer = (status, body) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
    try {
      if (!allowed(request)) return answer(401, { error: { message: 'wrong key' } });
      if (request.method === 'GET' && request.url.endsWith('/models')) return answer(200, { object: 'list', data: [LIVE_MODEL, HEARING_MODEL].map((id) => ({ id, object: 'model' })) });
      if (request.method === 'POST' && request.url.endsWith('/audio/transcriptions')) {
        const form = await new Response(request, { headers: { 'content-type': request.headers['content-type'] } }).formData();
        const { what } = recognised(await decoded(Buffer.from(await form.get('file').arrayBuffer())));
        seen.dictated.push(what); log(`   the voice service got a recording: ${JSON.stringify(what)}`);
        return answer(200, { text: what.text });
      }
      log(`   the voice service was asked for ${request.method} ${request.url}, which it does not have`);
      return answer(404, { error: { message: 'nothing here' } });
    } catch (error) { log(`   the voice service failed: ${error.stack ?? error}`); return answer(500, { error: { message: 'failed' } }); }
  });

  const sockets = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    if (!allowed(request) || !new URL(request.url, 'http://x').pathname.endsWith('/realtime')) { socket.end(`HTTP/1.1 ${allowed(request) ? 404 : 401} no\r\n\r\n`); return; }
    sockets.handleUpgrade(request, socket, head, (ws) => call(ws));
  });

  /** One call: sentences are cut out of what streams in, and a known one is written down and answered with its spoken answer. */
  function call(ws) {
    const mine = { ms: 0, loudMs: 0, sentences: [], answered: 0, open: true };
    seen.calls.push(mine); log('   the voice service got a call');
    const say = (type, more = {}) => ws.send(JSON.stringify({ type, event_id: `event_${++no}`, ...more }));
    let no = 0;
    const ended = (heard) => {
      const id = `item_${++no}`, { what: is, one } = recognised(heard), what = { ...is, file: keep?.(heard) };
      mine.sentences.push(what); log(`   the voice service heard in the call: ${JSON.stringify(what)}`);
      say('input_audio_buffer.speech_stopped', { item_id: id });
      if (!one) return;
      say('conversation.item.input_audio_transcription.completed', { item_id: id, content_index: 0, transcript: what.text });
      if (one.answer) respond(one.answer);
    };
    const respond = ({ text, samples }) => {
      const response = { id: `resp_${++no}`, status: 'in_progress' }, item = { response_id: response.id, item_id: `item_${++no}`, output_index: 0, content_index: 0 };
      say('response.created', { response });
      for (let at = 0; at < samples.length; at += RATE / 10) {
        const part = samples.slice(at, at + RATE / 10);
        say('response.output_audio.delta', { ...item, delta: Buffer.from(part.buffer).toString('base64') });
      }
      say('response.output_audio_transcript.done', { ...item, transcript: text });
      say('response.done', { response: { ...response, status: 'completed', output: [] } });
      mine.answered += 1;
    };
    const hear = listener(mine, { began: () => say('input_audio_buffer.speech_started', { item_id: `item_${++no}` }), ended });
    ws.on('message', (data) => {
      const event = JSON.parse(String(data));
      if (event.type === 'input_audio_buffer.append') {
        hear(new Int16Array(Uint8Array.from(Buffer.from(event.audio, 'base64')).buffer));
      } else if (event.type === 'session.update') say('session.updated', { session: event.session });
      else if (event.type === 'response.create' && event.response?.metadata) { // who spoke, or another ask beside the call: not known here
        const response = { id: `resp_${++no}`, metadata: event.response.metadata };
        say('response.created', { response: { ...response, status: 'in_progress' } });
        say('response.done', { response: { ...response, status: 'failed', output: [] } });
      }
    });
    ws.on('error', () => undefined);
    ws.on('close', () => { mine.open = false; log(`   the call at the voice service ended: ${JSON.stringify({ ...mine, sentences: mine.sentences.length })}`); });
    say('session.created', { session: { type: 'realtime', model: LIVE_MODEL } });
  }

  const port = await lowPort();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  return { port, seen, close: () => { for (const ws of sockets.clients) ws.terminate(); server.closeAllConnections(); server.close(); } };
}

/** What the app keeps of a request when the end word after it is cut off: its last full stop goes too (runtime/calls/spoken-words.ts). */
export const bare = (sentence) => sentence.replace(/[.!?]+$/, '');

/** The model that says what a person at a locked phone wants. It knows `request`: a task without any risk. Any other words are odd to it,
 *  which the app holds back until the phone is unlocked. `seen`: what it was asked, and what it said to that. */
export async function judgeStandIn({ request: known, log, host = '127.0.0.1' }) {
  const seen = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const dialect = request.method === 'POST' && dialectOf(request.url);
      if (!dialect) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ object: 'list', data: [{ id: JUDGING_MODEL, object: 'model' }] })); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')), asks = body.response_format?.json_schema?.schema?.properties;
      let text = 'ok';
      if (asks?.want) {
        const asked = JSON.stringify(body.messages), knows = asked.includes(bare(known));
        text = JSON.stringify({ ...Object.fromEntries(Object.keys(asks).map((name) => [name, ''])), want: knows ? 'task' : 'talk', sure: 0.95, risk: knows ? 'none' : 'odd', ...(asks.meant ? { meant: knows ? 'yes' : 'no' } : {}) });
        seen.push({ knows }); log(`   the judge was asked about ${knows ? 'the request it knows' : `words it does not know: ${asked.slice(-300)}`}`);
      }
      dialect.write(response, body, { text }, `judge_${Date.now()}`);
    });
  });
  const port = await lowPort();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  return { port, seen, close: () => { server.closeAllConnections(); server.close(); } };
}
