// Calls rebuilt (DESIGN.md 07.12.2026 §9.4, package P4): a real codex-live call by hand – the runtime's WebRTC leg plays
// a clip, the voice answers, a `tell` line is spoken. Needs AUTH_FILE (a Codex login's auth.json, ChatGPT mode – read,
// never printed) and CLIP (a mono 24 kHz WAV of someone saying hello). Optional REPLY_WAV: where the answer is written.
// Opt-in: WORKFORCE_LIVE=1; skipped without them. Prints transcripts and timings only.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { CodexLive } from '../../src/runtime/calls/voice/voice-engines.ts';
import { realConnect, realFetch, runCall, wavPcm } from './calls-harness.ts';

const auth = process.env.AUTH_FILE;
const clip = process.env.CLIP;

test('codex-live: a real call hears a clip, answers, and speaks a told line', { skip: process.env.WORKFORCE_LIVE !== '1' || !auth || !clip ? 'live: set WORKFORCE_LIVE=1, AUTH_FILE and CLIP' : false, timeout: 90_000 }, async () => {
  const engine = new CodexLive({ provider: 'codex', home: path.dirname(auth!) }, { fetch: realFetch, connect: realConnect });
  const result = await runCall(engine, wavPcm(clip!), { listenMs: 6_000, tell: 'Status from the agent: the build is finished. Tell the person, and include the code word PINEAPPLE.', replyWav: process.env.REPLY_WAV });
  console.log(JSON.stringify({ createMs: result.createMs, firstVoiceMs: result.firstVoiceMs, replySeconds: +(result.replyBytes / 48_000).toFixed(1), heard: result.heard, said: result.said, delegated: result.delegated, errors: result.errors }, null, 1));
  assert.ok(result.heard.length > 0, 'the voice heard the clip');
  assert.ok(result.said.length > 0, 'the voice answered');
  assert.ok(result.replyBytes > 48_000, 'answer audio came back on the leg');
  assert.ok(result.said.some((line) => /pineapple/i.test(line)), 'the told line was spoken');
});
