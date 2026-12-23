// call.show (22.12.2026): an agent fills its picture in a call – a screen, a window, an area, an image or a video – and goes
// back to its look. The hidden window that captures and sends is a fake here; what it is asked, who is in the call for it,
// what the agent hears and what ends a picture are real.
// Owns: these assertions only. Never: a real window, capture or link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord, OUTSIDE_LEG } from '../../../src/shared/model/call.ts';
import { pictureLegs, PICTURE_LEG } from '../../../src/shared/model/picture-leg.ts';
import type { PictureAsk, PictureNews, PictureTell } from '../../../src/shared/model/call-picture.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { createLive, setLive } from '../../../src/runtime/calls/live/live-wiring.ts';
import { withMediaHook } from '../../../src/runtime/media/hook.ts';
import { MediaService } from '../../../src/runtime/media/service.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { callShowTools } from '../../../src/runtime/tools/builtin/call-show.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';
import { ManualTimers } from '../apps/service-fakes.ts';
import { mp4, png } from '../media/fixtures.ts';
import { MemoryLogger } from '../fakes.ts';
import { TestClient, rpcFixture, s1Table, settle } from '../rpc/s1-helpers.ts';

const show = callShowTools[0];

/** The hidden windows of this PC: what they were asked, and what each has to tell. */
class FakeWindows {
  readonly asked: PictureAsk[] = [];
  /** A source that cannot be shown. */
  refuse?: string;
  private readonly waiting = new Map<string, (news: PictureNews) => void>();
  readonly ask = async (ask: PictureAsk): Promise<PictureTell> => {
    this.asked.push(ask);
    if (ask.do === 'show') {
      if (this.refuse) throw new Error(this.refuse);
      return { shown: 'choice' in ask.source ? `the source ${Object.keys(ask.source.choice).join()}` : ask.source.name };
    }
    if (ask.do === 'news') return await new Promise<PictureNews>((tell) => this.waiting.set(ask.id, tell));
    if (ask.do === 'close') this.waiting.get(ask.id)?.({ sends: [], linked: [] });
    return {};
  };
  async tell(news: Partial<PictureNews>, nth = 0): Promise<void> {
    const id = this.shows()[nth].id;
    while (!this.waiting.has(id)) await settle();
    const tell = this.waiting.get(id)!;
    this.waiting.delete(id);
    tell({ sends: [], linked: [], ...news });
    await settle();
  }
  shows() { return this.asked.filter((ask) => ask.do === 'show'); }
  closed() { return this.asked.filter((ask) => ask.do === 'close').map((ask) => ask.id); }
}

async function setup(t: { after(fn: () => void): void }, options: { headless?: true; meeting?: true } = {}) {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  for (const name of ['Ava', 'Ben']) f.org.add(agent(`ag_${name.toLowerCase()}`, name));
  const services = f.services as RuntimeServices;
  new DevicesRepo(f.db).upsert({ id: 'dev_self', name: 'office', kind: 'pc', role: 'home', fingerprint: 'fp_self', addresses: [], caps: {}, status: 'online', self: true });
  const windows = new FakeWindows();
  if (!options.headless) services.host = { ...services.host, picture: windows.ask };
  const media = new MediaService({ services: () => services, pdfPages: async () => undefined });
  services.files = withMediaHook(services.files, (file) => media.onFileStored(file), new MemoryLogger());
  const parts = createCalls(services, { timers: new ManualTimers() });
  const live = createLive(services, parts.log);
  setLive(services, live);
  t.after(() => { live.stop(); setLive(services, undefined); stopCalls(services); });
  const chat = f.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava', ...(options.meeting ? { settings: { room: true as const } } : {}) });
  const owner = new TestClient(f.server, { kind: 'owner', person: true, desktop: true }); // the app's own window
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  live.hub.setRole(callId, 'ag_ava', 'in', 'start');
  const run = (args: Record<string, unknown> = {}, agentId = 'ag_ava') => Promise.resolve(show.run(args, {
    agent: f.org.get(agentId)!, runId: 'run_1', mode: 'general', services, signal: new AbortController().signal, status: () => undefined, conversationId: chat.id,
  }));
  /** Shows and lets the window say that a device has it. */
  const seen = async (args: Record<string, unknown>) => {
    const running = run(args);
    while (!windows.shows().length) await settle();
    await windows.tell({ linked: ['office'] });
    return await running;
  };
  const legs = () => f.chats.messages(chat.id, { limit: 50 }).flatMap((message) => { const record = callRecord(message); return record ? pictureLegs(record) : []; });
  const lines = () => f.chats.messages(chat.id, { limit: 50 }).filter((message) => message.kind === 'status').map((message) => message.body);
  const file = (name: string, bytes: Uint8Array | string) => { const at = path.join(f.paths.workspace, name); writeFileSync(at, bytes); return at; };
  return { ...f, services, parts, windows, live, chat, owner, callId, run, seen, legs, lines, file };
}

const textOf = (out: ToolOutput) => out.content.map((part) => part.type === 'text' ? part.text : '').join('\n');
const said = (out: ToolOutput) => { assert.equal(out.isError, undefined, textOf(out)); return JSON.parse(textOf(out)) as { ok: boolean; shown: string; seenBy?: string[]; note?: string }; };
const refused = (out: ToolOutput, why: RegExp) => { assert.equal(out.isError, true, textOf(out)); assert.match(textOf(out), why); };

test('a screen, a window and an area reach the window as they were named, and the answer says what is shown and who has it', async (t) => {
  const f = await setup(t);
  assert.deepEqual(said(await f.seen({ window: 'Budget' })), { ok: true, shown: 'the source window', seenBy: ['office'] });
  assert.equal(f.legs().length, 1, 'its picture is one leg of the call');
  assert.equal(said(await f.run({ screen: 1 })).shown, 'the source screen');
  said(await f.run({ area: { x: 10, y: 20, width: 300, height: 200 } }));
  const shows = f.windows.shows();
  assert.deepEqual(shows.map((ask) => ask.source), [{ choice: { window: 'Budget' } }, { choice: { screen: 1 } }, { choice: { area: { x: 10, y: 20, width: 300, height: 200 } } }]);
  assert.equal(new Set(shows.map((ask) => ask.id)).size, 1, 'the next source takes the place of the last in the same window');
  assert.equal(f.legs().length, 1);
  assert.deepEqual(f.lines().filter((line) => line.startsWith('Ava')).sort(), ['Ava shows the source area.', 'Ava shows the source screen.', 'Ava shows the source window.'], 'a line for each, and none that the agent joined');
});

test('without a source the agent is back at its look: the window closes and the leg is gone', async (t) => {
  const f = await setup(t);
  assert.deepEqual(said(await f.run()), { ok: true, shown: 'my look', note: 'I showed nothing else.' });
  assert.equal(f.windows.asked.length, 0, 'the look costs no window');
  await f.seen({ screen: 0 });
  assert.deepEqual(said(await f.run()), { ok: true, shown: 'my look' });
  await settle();
  assert.deepEqual(f.windows.closed(), [f.windows.shows()[0].id]);
  assert.equal(f.legs().length, 0);
  assert.deepEqual(f.lines().filter((line) => line.startsWith('Ava')).sort(), ['Ava shows its look again.', 'Ava shows the source screen.'], 'the agent did not leave');
});

test('an image and a video from this PC or from the stored files; what is neither is refused', async (t) => {
  const f = await setup(t);
  const film = mp4({ durationMs: 2_000, video: { width: 64, height: 36 } });
  assert.equal(said(await f.seen({ file: f.file('plan.png', png(8, 8)) })).shown, 'plan.png');
  said(await f.run({ file: f.file('film.bin', film), loop: true }));
  const stored = await f.services.files.put(png(9, 9), 'made.png', 'image/png');
  f.chats.send({ conversationId: f.chat.id, body: 'made', authorId: HUMAN_ID, attachments: [{ fileId: stored.id, name: stored.name, mime: stored.mime, size: stored.size }] });
  assert.equal(said(await f.run({ file: stored.id })).shown, 'made.png');
  const sources = f.windows.shows().map((ask) => 'file' in ask.source ? { mime: ask.source.mime, name: ask.source.name, loop: ask.source.loop } : undefined);
  assert.deepEqual(sources, [
    { mime: 'image/png', name: 'plan.png', loop: undefined },
    { mime: 'video/mp4', name: 'film.bin', loop: true }, // its bytes say what it is, not its name
    { mime: 'image/png', name: 'made.png', loop: undefined },
  ]);
  refused(await f.run({ file: f.file('notes.txt', 'only words') }), /no image or video I can show/);
  refused(await f.run({ file: path.join(f.paths.workspace, 'gone.png') }), /gone\.png|not found|no file/i);
  refused(await f.run({ file: 'a'.repeat(64) }), /not in the media library/);
  assert.equal(f.windows.shows().length, 3, 'nothing refused reached the window');
});

test('the ask for a file says when the call sits in an outside meeting, which hears a video\'s sound', async (t) => {
  const f = await setup(t);
  const ctx = { agent: f.org.get('ag_ava')!, runId: 'run_1', mode: 'general', services: f.services, signal: new AbortController().signal, status: () => undefined, conversationId: f.chat.id };
  const detail = (args: Record<string, unknown>) => show.describe!(args as never, ctx as never).ask?.detail;
  assert.equal(detail({ file: 'C:\\clip.mp4' }), 'Show the file “clip.mp4” in the call: C:\\clip.mp4');
  f.parts.log.joinDevice(f.chat.id, f.callId, { key: OUTSIDE_LEG, name: 'Google Meet' });
  assert.equal(detail({ file: 'C:\\clip.mp4' }), 'Show the file “clip.mp4” in the call: C:\\clip.mp4\nThe sound of a video is also heard in the Google Meet meeting.');
  assert.equal(detail({ screen: 0 }), 'Show a whole screen in the call', 'a capture has no sound');
});

test('refused: two sources, an agent that only listens, no call, a PC without windows', async (t) => {
  const f = await setup(t);
  refused(await f.run({ screen: 0, window: 'Budget' }), /Name one of/);
  f.live.hub.setRole(f.callId, 'ag_ben', 'listening', 'start');
  refused(await f.run({ screen: 0 }, 'ag_ben'), /only listen/);
  refused(await f.run({ screen: 0, call: 'cnv_none' }), /No call runs in that chat/);
  assert.equal(f.windows.asked.length, 0);
  const headless = await setup(t, { headless: true });
  refused(await headless.run({ screen: 0 }), /without a screen/);
});

test('a source that cannot be shown leaves what was shown', async (t) => {
  const f = await setup(t);
  await f.seen({ screen: 0 });
  f.windows.refuse = 'The window is minimized.';
  await assert.rejects(f.run({ window: 'Budget' }), /minimized/);
  assert.equal(f.legs().length, 1);
  assert.deepEqual(f.lines().filter((line) => line.startsWith('Ava')), ['Ava shows the source screen.']);
  assert.equal(f.windows.closed().length, 0);
});

test('in a meeting everyone has a tile: an agent that only listens there shows something too, until it leaves', async (t) => {
  const f = await setup(t, { meeting: true });
  f.live.hub.setRole(f.callId, 'ag_ava', 'listening', 'person');
  await f.seen({ screen: 0 });
  assert.equal(f.legs().length, 1);
  f.live.hub.setRole(f.callId, 'ag_ava', 'out', 'person');
  await settle();
  assert.equal(f.legs().length, 0);
});

test('a picture ends with the video, with a person\'s Stop, with the agent\'s place in the call and with the call', async (t) => {
  const f = await setup(t);
  const showing = () => f.legs().length > 0;
  const again = async () => { const nth = f.windows.shows().length; const running = f.run({ screen: 0 }); while (f.windows.shows().length === nth) await settle(); await f.windows.tell({ linked: ['office'] }, nth); await running; assert.equal(showing(), true); return nth; };

  await f.windows.tell({ over: 'played' }, await again());
  assert.equal(showing(), false);
  assert.ok(f.lines().includes('Ava has shown the source screen; it has ended.'));

  await again();
  await f.owner.call('calls.signal', { conversationId: f.chat.id, callId: f.callId, to: f.parts.log.who(`${PICTURE_LEG}ag_ava`), data: { op: 'stop' } });
  assert.equal(showing(), false);
  assert.ok(f.lines().includes('Ava was stopped from showing the source screen.'));

  await again();
  f.live.hub.setRole(f.callId, 'ag_ava', 'listening', 'person');
  await settle();
  assert.equal(showing(), false, 'who only listens is not seen');

  f.live.hub.setRole(f.callId, 'ag_ava', 'in', 'person');
  await again();
  await f.owner.call('calls.end', { callId: f.callId });
  await settle();
  assert.equal(new Set(f.windows.closed()).size, 4, 'each picture closed its window');
});
