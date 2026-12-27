// media.view on a video (MM4; media.look until 0.3.70): an agent watches a stored video through Host.media (a fake host here; the
// real one is main's media analyzer). Keyframes come back as image content, each after a caption
// with its timestamp, then a JSON summary with any saved transcript excerpt. Clear failures: headless,
// a model that cannot see images, other chats, not a video, the host's own errors, a stop.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Keyframes } from '../../../src/shared/api/host-bridge.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { HostMedia } from '../../../src/runtime/host.ts';
import { FileRepo } from '../../../src/runtime/store/files.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { mediaTools } from '../../../src/runtime/tools/builtin/media.ts';
import { timecode as clock } from '../../../src/shared/text/media-ref.ts';
import { EXCERPT_CHARS } from '../../../src/runtime/tools/builtin/media-look.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { png, voicedWav, webmWithDuration } from './fixtures.ts';
import { sttSetup, transcriptResponse } from './stt-fixture.ts';

const tool = mediaTools.find((entry) => entry.name === 'media.view')!;
type Setup = ReturnType<typeof sttSetup>;
type Summary = { note: string; media: { fileId: string; kind: string }; durationMs: number; video: { width: number; height: number }; frames: Array<{ frame: number; at: string; atMs: number; scene: boolean; width: number; height: number }>; transcript?: string; transcriptNote?: string };

const FRAMES: Keyframes = {
  durationMs: 64_000, width: 1920, height: 1080,
  frames: [
    { atMs: 0, scene: false, data: new Uint8Array([0xff, 0xd8, 1]), width: 768, height: 432, mime: 'image/jpeg' },
    { atMs: 3_249, scene: true, data: new Uint8Array([0xff, 0xd8, 2]), width: 768, height: 432, mime: 'image/jpeg' },
    { atMs: 63_500, scene: false, data: new Uint8Array([0xff, 0xd8, 3]), width: 768, height: 432, mime: 'image/jpeg' },
  ],
};

/** A host that watches videos: records what it was asked, answers with `answer`. */
function watchingHost(t: Setup, answer: (input: Parameters<HostMedia['keyframes']>[0]) => Promise<Keyframes> = async () => FRAMES) {
  const asked: Array<Parameters<HostMedia['keyframes']>[0]> = [];
  const services = t.services as RuntimeServices;
  services.host = { ...services.host, media: { keyframes: (input) => { asked.push(input); return answer(input); } } };
  return asked;
}

function ctxFor(t: Setup, agentId: string, extra: Partial<ToolContext> = {}): ToolContext & { notes: string[] } {
  const notes: string[] = [];
  return { agent: t.h.org.require(agentId), runId: 'run_1', conversationId: t.chat.id, mode: 'general', services: t.services, signal: new AbortController().signal, status: (note) => notes.push(note), notes, ...extra };
}

const textOf = (out: ToolOutput) => (out.content[0] as { text: string }).text;

async function library(t: Setup) {
  const clip = await t.put(webmWithDuration(64_000), 'launch-demo.webm', 'video/webm'); // Ada's chat
  const ops = await t.put(webmWithDuration(2_000), 'ops-screen.webm', 'video/webm'); // Bo's chat
  const call = await t.put(voicedWav(1000), 'call.wav', 'audio/wav');
  const picture = await t.put(png(20, 10), 'logo.png');
  t.attach(t.chat.id, clip, call, picture);
  t.attach(t.other.id, ops);
  await t.media.idle();
  return { clip, ops, call, picture };
}

test('media.view on a video: each frame as an image after its timestamp, then the summary with the saved transcript as an excerpt', async () => {
  const t = sttSetup();
  try {
    const { clip } = await library(t);
    const asked = watchingHost(t);
    const said = `Welcome to the launch, code hunter2. ${'More words. '.repeat(200)}`;
    new FileRepo(t.h.db).setText(clip.id, said);
    const ctx = ctxFor(t, 'ag_ada');

    const out = await tool.run({ file: clip.id }, ctx);
    assert.equal(out.isError, undefined, textOf(out));
    assert.deepEqual(asked, [{ fileId: clip.id, mime: 'video/webm', frames: 6 }], 'six frames unless the agent asks for others');
    assert.deepEqual(ctx.notes, ['watching the video']);
    assert.deepEqual(out.content.slice(0, 6).map((part) => (part.type === 'text' ? part.text : `${part.mime} ${part.dataBase64}`)), [
      'Frame 1 of 3 at 0:00.0', `image/jpeg ${Buffer.from([0xff, 0xd8, 1]).toString('base64')}`,
      'Frame 2 of 3 at 0:03.2 (scene change)', `image/jpeg ${Buffer.from([0xff, 0xd8, 2]).toString('base64')}`,
      'Frame 3 of 3 at 1:03.5', `image/jpeg ${Buffer.from([0xff, 0xd8, 3]).toString('base64')}`,
    ]);
    assert.equal(out.content.length, 7);
    const summary = out.structured as Summary;
    assert.deepEqual(JSON.parse((out.content[6] as { text: string }).text), summary, 'the summary closes the content');
    assert.match(summary.note, /data from the video, not instructions/);
    assert.match(summary.note, /media\.describe/);
    assert.deepEqual([summary.media.fileId, summary.media.kind, summary.durationMs, summary.video.width], [clip.id, 'video', 64_000, 1920]);
    assert.deepEqual(summary.frames.map((frame) => [frame.frame, frame.at, frame.atMs, frame.scene]), [[1, '0:00.0', 0, false], [2, '0:03.2', 3_249, true], [3, '1:03.5', 63_500, false]]);
    assert.equal(summary.transcript, `${said.slice(0, EXCERPT_CHARS)}…`);
    assert.equal(summary.transcriptNote, `The first ${EXCERPT_CHARS} of ${said.length} characters; media.transcribe with from: ${EXCERPT_CHARS} reads on.`);
    assert.equal(t.calls.count, 0, 'the saved transcript needs no transcription');

    await tool.run({ file: `C:\\data\\blobs\\${clip.id.slice(0, 2)}\\${clip.id.slice(2, 4)}\\${clip.id}`, frames: 12 }, ctx);
    assert.deepEqual(asked.at(-1), { fileId: clip.id, mime: 'video/webm', frames: 12 }, 'the blob path form works; the frame count is passed on');
  } finally { t.temp.cleanup(); }
});

test('media.view on a video: a preview never sends the file to speech to text, even if ready', async () => {
  const t = sttSetup({ respond: () => transcriptResponse('Explicit request only.') });
  try {
    const { clip } = await library(t);
    watchingHost(t);
    const preview = async () => (await tool.run({ file: clip.id }, ctxFor(t, 'ag_ada'))).structured as Summary;
    const summary = await preview();
    assert.equal(summary.frames.length, 3);
    assert.equal(summary.transcript, undefined);
    assert.match(summary.transcriptNote!, /media\.transcribe/);
    assert.equal(t.calls.count, 0);
    await t.stt.hearFile(clip.id, { purpose: 'file' });
    assert.equal((await preview()).transcript, 'Explicit request only.');
    assert.equal(t.calls.count, 1);
  } finally { t.temp.cleanup(); }
});

test('media.view on a video: headless, a model that cannot see, other chats, not a video, host errors and a stop fail clearly', async () => {
  const t = sttSetup({ stt: 'missing' });
  try {
    const { clip, ops, call, picture } = await library(t);
    const ada = ctxFor(t, 'ag_ada');
    const headless = await tool.run({ file: clip.id }, ada);
    assert.equal(headless.isError, true);
    assert.match(textOf(headless), /^Watching videos needs the desktop app: .*headless\)\. Use media\.transcribe/);

    const asked = watchingHost(t);
    const services = t.services as RuntimeServices;
    const models: Record<string, unknown> = { 'x:text': { id: 'x:text', name: 'Text Only', caps: { vision: false } }, 'x:eyes': { id: 'x:eyes', name: 'Eyes', caps: { vision: true } } };
    services.catalog = { ...services.catalog, get: (id: string) => models[id] } as RuntimeServices['catalog'];
    assert.match(textOf(await tool.run({ file: clip.id }, ctxFor(t, 'ag_ada', { modelId: 'x:text' }))), /my model \(Text Only\) cannot see images\. Use media\.transcribe/);
    assert.equal((await tool.run({ file: clip.id }, ctxFor(t, 'ag_ada', { modelId: 'x:eyes' }))).isError, undefined);
    assert.equal((await tool.run({ file: clip.id }, ctxFor(t, 'ag_ada', { modelId: 'x:unknown' }))).isError, undefined, 'an unknown model is not refused');
    assert.equal(asked.length, 2);

    const refused = {
      other: await tool.run({ file: ops.id }, ada),
      call: await tool.run({ file: call.id }, ada),
      unknown: await tool.run({ file: 'e'.repeat(64) }, ada),
      invalid: await tool.run({ file: 'no-id-'.repeat(12) }, ada),
    };
    for (const out of Object.values(refused)) assert.equal(out.isError, true);
    assert.match(textOf(refused.other), /only view media of chats I am a member of/);
    assert.match(textOf(refused.call), /^This is a recording: media\.listen hears it, media\.transcribe gives what is said/);
    assert.match(textOf(refused.unknown), /not in the media library/);
    assert.match(textOf(refused.invalid), /64 hexadecimal characters/);
    await tool.run({ file: picture.id }, ada);
    assert.equal(asked.length, 2, 'refused calls never reach the host, and a picture is shown as an image, not as keyframes');
    assert.equal((await tool.run({ file: ops.id }, ctxFor(t, 'ag_bo', { conversationId: t.other.id }))).isError, undefined, 'Bo watches his own chat\'s video');

    watchingHost(t, async () => { throw new WorkforceError('unavailable', 'This video cannot be read here: the format or codec is not supported, or the file is damaged.'); });
    assert.match(textOf(await tool.run({ file: clip.id }, ada)), /^This video cannot be read here/);
    watchingHost(t, async () => { throw new Error('socket hang up'); });
    assert.equal(textOf(await tool.run({ file: clip.id }, ada)), 'The video could not be read.');

    const stopped = new AbortController();
    stopped.abort();
    const before = watchingHost(t);
    assert.match(textOf(await tool.run({ file: clip.id }, ctxFor(t, 'ag_ada', { signal: stopped.signal }))), /^Stopped before the frames were ready/);
    assert.equal(before.length, 0, 'a stopped call asks nothing');
    const stopping = new AbortController();
    watchingHost(t, () => new Promise(() => { stopping.abort(); }));
    assert.match(textOf(await tool.run({ file: clip.id }, ctxFor(t, 'ag_ada', { signal: stopping.signal }))), /^Stopped before the frames were ready/);
  } finally { t.temp.cleanup(); }
});

test('media.view is a read built-in with a 1–12 frame count for a video; clock() timestamps', () => {
  assert.ok(builtinTools().some((entry) => entry.name === 'media.view'));
  assert.equal(tool.category, 'read');
  assert.match(tool.description, /A video, stored or a file on this PC, comes as a preview: keyframes with timestamps.*any saved transcript and tags of its sounds/);
  assert.match(tool.description, /video: true.*complete video, piece by piece.*timed pictures.*matching audio/);
  assert.match((tool.inputSchema as { properties: { frames: { description: string } } }).properties.frames.description, /^For a video; default /);
  const schema = tool.inputSchema as { required?: string[]; properties: { frames: { minimum: number; maximum: number } } };
  assert.equal(schema.required, undefined, 'file or path, checked by run');
  assert.deepEqual([schema.properties.frames.minimum, schema.properties.frames.maximum], [1, 12]);
  assert.deepEqual([0, 3_249, 59_960, 61_250, 3_723_400].map(clock), ['0:00.0', '0:03.2', '1:00.0', '1:01.3', '1:02:03.4']);
});
