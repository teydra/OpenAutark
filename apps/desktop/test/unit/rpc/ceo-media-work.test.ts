// A file an agent stores for one CEO while it runs on the other CEO's PC: its very first library event has the chat.
// Owns: the storage paths through the real hook, library, RPC events and lists. Never: real devices or models.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { postLine } from '../../../src/runtime/agents/chat-line.ts';
import { isOutput } from '../../../src/runtime/files/tool-outputs.ts';
import { withMediaHook } from '../../../src/runtime/media/hook.ts';
import { MediaRepo } from '../../../src/runtime/media/repo.ts';
import { MediaService } from '../../../src/runtime/media/service.ts';
import { storeForRun } from '../../../src/runtime/tools/builtin/media-common.ts';
import { mediaCopy } from '../../../src/runtime/tools/builtin/media-file.ts';
import { mediaView } from '../../../src/runtime/tools/builtin/media-view.ts';
import { MAX_TEXT_CHARS } from '../../../src/runtime/tools/outputs.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { MediaInfo } from '../../../src/shared/model/media.ts';
import { FIRST, MARA, OTTO, pc, SECOND } from './ceo-pc.ts';
import { mp4, wav } from '../media/fixtures.ts';
import { halves, SVG } from '../media/vision-image-fixture.ts';
import { settle } from './s1-helpers.ts';

const rows = 'a row\n'.repeat(Math.ceil(MAX_TEXT_CHARS / 6) + 1);

async function setup(t: TestContext, user: 1 | 2, users = [FIRST, SECOND]) {
  const at = pc(t, user, users);
  const { services, mine, theirs, window, phone } = at;
  const media = new MediaService({ services: () => services });
  services.files = withMediaHook(services.files, (file, ctx) => media.onFileStored(file, ctx), services.log);
  at.extras.media = media;
  const events: MediaInfo[] = [];
  t.after(at.bus.on('media.upserted', (row) => { events.push(row); }));
  for (const client of [window, phone]) await client.call('events.subscribe', { topics: ['chats', `chat:${mine.id}`] });
  const ctx: ToolContext = {
    agent: at.org.require(OTTO), services, conversationId: theirs.id, runId: 'run_files',
    mode: 'general', signal: new AbortController().signal, status: () => {},
  };
  services.runs.start({ id: ctx.runId, agentId: OTTO, trigger: 'message', conversationId: theirs.id });
  const registry = new Registry({ services: () => services });
  registry.register({
    name: 'test.rows', description: 'Read rows.', category: 'read', inputSchema: { type: 'object', properties: {} },
    run: async () => ({ content: [
      { type: 'text', text: rows },
      { type: 'text', text: 'end' },
      { type: 'image', mime: 'image/tiff', dataBase64: Buffer.from('test conversion').toString('base64') },
    ] }),
  });
  const check = async (count: number) => {
    await media.idle();
    await settle();
    assert.equal(new Set(events.map((row) => row.fileId)).size, count);
    assert.ok(events.every((row) => row.conversationId === theirs.id), 'already in that chat at the first event');
    const repo = new MediaRepo(at.db);
    for (const row of events) {
      assert.equal(repo.visibleTo(row.fileId, OTTO), true);
      assert.equal(repo.visibleTo(row.fileId, MARA), false);
    }
    const local = await storeForRun({ ...ctx, conversationId: mine.id }, Buffer.from('local'), 'local.txt');
    await media.idle();
    await settle();
    for (const client of [window, phone]) {
      assert.deepEqual(client.events('media.upserted').map((frame) => (frame.data as MediaInfo).fileId), [local.row.fileId]);
      assert.deepEqual((await client.call<MediaInfo[]>('media.list')).map((row) => row.fileId), [local.row.fileId]);
    }
  };
  return { ...at, registry, ctx, events, media, check };
}

for (const user of [1, 2] as const) {
  test(`CEO ${user}: a part's files use its working chat; tool text stays out of both libraries`, async (t) => {
    const { ctx, mine, registry, check, db, services, events, media } = await setup(t, user);
    ctx.split = { splitId: 's', groupId: 'g', idx: 1, of: 1, title: 'work', parentRunId: 'parent', parentThread: 'main', parentConversationId: mine.id, context: 'brief', firstTurn: true };
    await storeForRun(ctx, Buffer.from('generated'), 'made.txt');
    const result = await registry.call('test.rows', {}, ctx, 'one');
    assert.ok(!result.isError);
    await check(2); // generated file and image for conversion
    for (const text of [rows, rows + '\nend']) {
      const id = createHash('sha256').update(text).digest('hex');
      assert.ok(services.files.get(id));
      assert.equal(new TextDecoder().decode(await services.files.read(id)), text);
      assert.ok(isOutput(db, id));
      assert.equal(media.get(id), undefined);
      assert.ok(!events.some((row) => row.fileId === id));
    }
  });

  test(`CEO ${user}: temporary audio and video copies use the working chat before decoding`, async (t) => {
    const { ctx, paths, check } = await setup(t, user);
    for (const [name, mime, verb] of [['mix.wav', 'audio/wav', 'listen to'], ['clip.mp4', 'video/mp4', 'view']] as const) {
      const file = path.join(paths.workspace, name);
      writeFileSync(file, mime === 'audio/wav' ? wav(250) : mp4({ durationMs: 250, video: { width: 32, height: 24 } }));
      const copy = await mediaCopy(ctx, file, mime, verb);
      assert.ok('info' in copy);
      assert.equal(copy.info.kind, mime === 'audio/wav' ? 'audio' : 'video');
    }
    await check(2);
  });

  test(`CEO ${user}: a file stored for image conversion uses the working chat`, async (t) => {
    const { ctx, paths, services, check } = await setup(t, user);
    writeFileSync(path.join(paths.workspace, 'chart.svg'), SVG);
    services.host = { ...services.host, media: {
      keyframes: async () => { throw new Error('unused'); },
      image: async () => ({ data: halves(40, 20), mime: 'image/png', width: 40, height: 20 }),
    } };
    const result = await mediaView.run({ path: 'chart.svg' }, ctx);
    assert.ok(!result.isError);
    await check(1);
  });

  test(`CEO ${user}: a chat attachment, a block and both forms of engine file have the destination chat from the start`, async (t) => {
    const { services, theirs, paths, ctx, check } = await setup(t, user);
    for (const name of ['sent.txt', 'block.txt', 'engine.txt']) writeFileSync(path.join(paths.workspace, name), name);
    const target = { conversationId: theirs.id, taskRoom: false };
    const line = await postLine(services, { agentId: OTTO, runId: ctx.runId, to: theirs.id, target, level: 'normal', body: 'sent', files: ['sent.txt'] });
    assert.deepEqual(line.fileErrors, []);
    const done = new Promise<void>((resolve) => {
      const off = services.bus.on('message.created', (message) => { if (message.runId === ctx.runId) { off(); resolve(); } });
    });
    services.chats.postAgentMessage(theirs.id, OTTO, ctx.runId, {
      body: '```ui\n{"type":"file","path":"block.txt"}\n```',
      files: [{ name: 'engine.txt', path: 'engine.txt' }, { name: 'inline.txt', dataBase64: Buffer.from('inline').toString('base64') }],
    });
    await done;
    await check(4);
  });
}

test('a part assigned to a chat before it stays there stores there; the first link survives reuse and a shared message shows the file', async (t) => {
  const { ctx, mine, theirs, media, window, chats, services, events } = await setup(t, 2);
  ctx.conversationId = undefined;
  ctx.split = { splitId: 's', groupId: 'g', idx: 1, of: 1, title: 'work', parentRunId: 'parent', parentThread: 'main', parentConversationId: mine.id, chat: theirs.id, context: 'brief', firstTurn: true };
  const bytes = Buffer.from('made');
  const { row } = await storeForRun(ctx, bytes, 'made.txt');
  assert.equal(row.conversationId, theirs.id);
  await storeForRun({ ...ctx, conversationId: mine.id }, bytes, 'again.txt');
  assert.equal(media.get(row.fileId)?.conversationId, theirs.id);
  assert.equal(events.length, 1);
  const group = chats.create({ agentIds: [OTTO, MARA], createdBy: 'human' });
  await postLine(services, { agentId: OTTO, runId: ctx.runId, to: group.id, target: { conversationId: group.id, taskRoom: false }, level: 'normal', body: 'shared', files: [row.fileId] });
  assert.deepEqual((await window.call<MediaInfo[]>('media.list')).map((one) => one.fileId), [row.fileId]);
  await media.idle();
});

test('an incidental copy of existing unlinked bytes keeps their audience; new copies get the chat', async (t) => {
  const { ctx, media, services, registry, theirs, events } = await setup(t, 1);
  const known = await services.files.put(Buffer.from(rows), 'earlier.txt');
  await registry.call('test.rows', {}, ctx, 'one');
  await media.idle();
  assert.ok(media.get(known.id));
  assert.equal(media.get(known.id)?.conversationId, undefined);
  const added = events.filter((one) => one.fileId !== known.id);
  assert.equal(new Set(added.map((one) => one.fileId)).size, 1);
  assert.ok(added.every((one) => one.conversationId === theirs.id));
});

for (const user of [1, 2] as const) {
  for (const invited of ['the first CEO', 'only the later CEO'] as const) {
    test(`CEO ${user}: an incidental copy made in an invite-only meeting with ${invited} stays with the meeting`, async (t) => {
      const { ctx, chats, db, registry, events, media } = await setup(t, user);
      // The fixture registers both CEOs in numbers. Explicit invitations also require a person in the organisation.
      db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', 0, 0)", [SECOND.ref, SECOND.name]);
      const seats = invited === 'the first CEO' ? {} : { humans: false, people: [SECOND.ref], createdBy: OTTO };
      const meeting = chats.create({ agentIds: [OTTO], createdBy: 'human', ...seats, settings: { meeting: 'restricted' } });
      ctx.conversationId = meeting.id;
      await registry.call('test.rows', {}, ctx, 'one');
      await media.idle();
      assert.ok(events.length);
      assert.ok(events.every((row) => row.conversationId === meeting.id));
    });
  }
}

test('a shared chat, no chat or one CEO: incidental tool copies stay unlinked', async (t) => {
  for (const users of [[FIRST, SECOND], [FIRST]]) {
    const { registry, ctx, mine, chats, events, media } = await setup(t, 1, users);
    const group = chats.create({ agentIds: [OTTO, MARA], createdBy: 'human' });
    ctx.conversationId = users.length === 1 ? mine.id : group.id;
    await registry.call('test.rows', {}, ctx, 'one');
    await storeForRun({ ...ctx, conversationId: undefined }, Buffer.from('no chat'), 'free.txt');
    await media.idle();
    assert.equal(new Set(events.map((row) => row.fileId)).size, 2);
    assert.ok(events.every((row) => row.conversationId === undefined));
  }
});
