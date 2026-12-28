// What the phone's voice tests keep of a call: every sentence as the stand-in's recogniser got it. On 26 Dec 2026 a question scored 0.59
// instead of about 0.9, once, and only the number was left to look at.
// Owns: that the kept file gives the same score again and no answer, through the real doors of both stand-ins, on made sounds.
// Never: a phone, a browser, WebRTC, a voice or the limit itself (.github/workflows/phone-pc.yml has the calls).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket, { WebSocketServer } from 'ws';

const TOOLS = '../../../../android/tools/phonepc';
const { joined, keeper, RATE, recogniser, room, voiceStandIn, wavSamples } = await import(`${TOOLS}/voice-stand-in.mjs`);
const { inventedLogin, liveStandIn } = await import(`${TOOLS}/live-stand-in.mjs`);
const { lowPort } = await import(`${TOOLS}/stand-in.mjs`);

const HZ = [220, 330, 500, 750, 1100, 1600, 2200, 2900, 3700];

/** A made sentence: every tenth of a second two other parts of the voice's range. `slow` stretches it in time and leaves its pitch. */
function made(seed: number, seconds: number, slow = 1): Int16Array {
  let now = seed;
  const next = () => HZ[(now = now * 16_807 % 2_147_483_647) % HZ.length]!;
  const steps = Array.from({ length: seconds * 10 }, () => [next(), next()]);
  return Int16Array.from({ length: Math.round(seconds * RATE * slow) }, (_, i) => {
    const step = steps[Math.min(steps.length - 1, Math.floor(i / (RATE / 10 * slow)))]!;
    return Math.round(4000 * step.reduce((sum, hz) => sum + Math.sin(2 * Math.PI * hz * i / RATE), 0));
  });
}

const question = made(7, 2.4), bent = made(7, 2.4, 1.4); // the same words, stretched further than a slow network ever made them
const sentences = [{ text: 'What is on my list?', samples: question, answer: { text: 'One thing.', samples: made(23, 0.5) } }];
const said = joined(room(400), bent, room(1200), question, room(1200)) as Int16Array;
const pieces = Array.from({ length: Math.ceil(said.length / 2400) }, (_, no) => { const part = said.slice(no * 2400, (no + 1) * 2400); return Buffer.from(part.buffer).toString('base64'); });

type Heard = { s: number; loud: number; like: number; text: string; file: string };
const until = async (there: () => boolean) => { for (let left = 400; !there(); left -= 1) { assert.ok(left, 'it did not come within 10 s'); await new Promise((resolve) => setTimeout(resolve, 25)); } };

/** The bent question got no text and no answer, the right one both; and each kept file is judged again just as it was in the call. */
function check(folder: string, mine: { sentences: Heard[]; answered: number }, transcripts: string[]) {
  const [low, good] = mine.sentences as [Heard, Heard];
  assert.ok(low.like > 0.2 && low.like < 0.7, `the bent question scored ${low.like}`);
  assert.ok(good.like > 0.9, `the question itself scored ${good.like}`);
  assert.deepEqual([low.text, good.text, transcripts, mine.answered], ['', sentences[0]!.text, [sentences[0]!.text], 1]);
  assert.deepEqual(readdirSync(folder).sort(), ['heard-1.wav', 'heard-2.wav']);
  for (const { file, ...what } of mine.sentences) {
    const again = recogniser(sentences)(wavSamples(readFileSync(path.join(folder, file))));
    assert.deepEqual(again.what, what);
    assert.equal(Boolean(again.one), what.text !== '');
  }
}

test('a call over a key: the question that scored too low lies there as it arrived, and scores the same again', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'heard-')), log: string[] = [];
  const service = await voiceStandIn({ sentences, WebSocketServer, key: 'made-up', log: (line: string) => log.push(line), keep: keeper(folder) });
  try {
    const events: { type: string; transcript?: string }[] = [], ws = new WebSocket(`ws://127.0.0.1:${service.port}/v1/realtime`, { headers: { authorization: 'Bearer made-up' } });
    ws.on('message', (data) => events.push(JSON.parse(String(data))));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    for (const audio of pieces) ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio }));
    await until(() => events.some(({ type }) => type === 'response.done'));
    check(folder, service.seen.calls[0], events.filter(({ type }) => type.endsWith('transcription.completed')).map(({ transcript }) => transcript!));
    assert.ok(log.some((line) => line.includes('"text":"","file":"heard-1.wav"')), 'the log names the file beside its score');
  } finally { service.close(); rmSync(folder, { recursive: true, force: true }); }
});

test('a call over the ChatGPT login keeps the same', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'heard-')), login = inventedLogin(), port = await lowPort(), before = process.env.CHROME;
  process.env.CHROME = 'no-browser-here'; // this test is the page at the other end
  const page = async (): Promise<WebSocket> => new Promise((resolve) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/peer`); ws.once('open', () => resolve(ws)); ws.once('error', () => setTimeout(() => resolve(page()), 50)); });
  const starting = liveStandIn({ sentences, WebSocketServer, login, profile: folder, log: () => undefined, port, keep: keeper(folder) });
  const peer = await page(), service = await starting;
  try {
    let id = '';
    peer.on('message', (data) => { const told = JSON.parse(String(data)); if (told.t === 'offer') { id = told.id; peer.send(JSON.stringify({ t: 'answer', id, sdp: 'v=0' })); } });
    const headers = { authorization: `Bearer ${login.token}`, 'chatgpt-account-id': login.account, 'content-type': 'application/json' };
    assert.equal((await fetch(`http://127.0.0.1:${port}/backend-api/codex/realtime/calls`, { method: 'POST', headers, body: JSON.stringify({ sdp: 'm=audio', session: {} }) })).status, 201);
    const events: { type: string; turn?: { role: string; transcript?: string } }[] = [], control = new WebSocket(`ws://127.0.0.1:${port}/v1/live/${id}`, { headers });
    control.on('message', (data) => events.push(JSON.parse(String(data))));
    await new Promise((resolve, reject) => { control.once('open', resolve); control.once('error', reject); });
    peer.send(JSON.stringify({ t: 'state', id, of: 'peer', is: 'connected' }));
    for (const pcm of pieces) peer.send(JSON.stringify({ t: 'sound', id, pcm }));
    const done = (role: string) => events.filter(({ type, turn }) => type === 'turn.done' && turn?.role === role).map(({ turn }) => turn!.transcript!);
    await until(() => done('assistant').length > 0 && service.seen.calls[0].answered > 0);
    check(folder, service.seen.calls[0], done('user'));
  } finally { if (before === undefined) delete process.env.CHROME; else process.env.CHROME = before; service.close(); rmSync(folder, { recursive: true, force: true }); }
});
