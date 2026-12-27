// Conversion can meet the same bytes again, even after this PC stopped showing the attachment.
// Owns: real storage and expiry, fake analyzer and time. Never: real media or a live device.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { removeOldLines } from '../../../src/runtime/chat/old-lines.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { withMediaHook } from '../../../src/runtime/media/hook.ts';
import { visionFile, visionPart } from '../../../src/runtime/media/vision-image.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, FakeTimers } from '../chat/harness.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';
import { halves, SVG } from './vision-image-fixture.ts';

const id = createHash('sha256').update(SVG).digest('hex');
const mime = 'image/svg+xml';
const day = 86_400_000;

function fixture(t: TestContext, source: 'path' | 'tool') {
  const h = rpcFixture();
  const { db, services: s, clock, paths } = h;
  const timers = new FakeTimers();
  const files = new Blobs({ db, clock, blobs: paths.blobs, timers, log: s.log });
  t.after(() => { files.cleanup.dispose(); h.cleanup(); });
  const chats: string[] = [];
  s.files = withMediaHook(files, (_, chat) => chats.push(chat?.conversationId ?? ''), s.log);
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const file = path.join(paths.workspace, 'chart.svg');
  writeFileSync(file, SVG);
  const save = () => s.files.put(SVG, 'saved.svg', mime, chat.id);
  const convert = async (during?: () => Promise<void>) => {
    let calls = 0;
    s.host = { ...s.host, media: {
      keyframes: async () => { throw new Error('unused'); },
      image: async () => {
        calls++;
        await during?.();
        return { data: halves(40, 20), mime: 'image/png', width: 40, height: 20 };
      },
    } };
    if (source === 'path') assert.ok((await visionFile(s, file, chat.id)).converted);
    else assert.equal((await visionPart(s, { mime, dataBase64: Buffer.from(SVG).toString('base64') }, chat.id)).type, 'image');
    assert.equal(calls, 1);
    await files.cleanup.idle();
    clock.advance(day);
    if (timers.only()) timers.fire();
    await files.cleanup.idle();
  };
  return { h, files, convert, save, chat, chats, file };
}

for (const source of ['path', 'tool'] as const) {
  test(`image from ${source}: an attachment stays available after local expiry and conversion`, async t => {
    const { h, files, convert, save, chat } = fixture(t, source);
    const ref = await save();
    const line = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'chart', attachments: [{ fileId: ref.id, name: ref.name, mime, size: ref.size }] });
    for (let n = 0; n < 10; n++) {
      h.clock.advance(day);
      h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: String(n) });
    }
    h.clock.advance(60 * day);
    await removeOldLines(h.services);
    assert.ok(!h.db.get('SELECT 1 FROM messages WHERE id = ?', [line.id]));
    assert.equal(files.cleanup.queued(), 0);
    await convert();
    assert.deepEqual(files.get(id), ref);
    assert.deepEqual(await files.read(id), SVG);
  });

  test(`image from ${source}: a normal upload during conversion keeps the same bytes`, async t => {
    const { files, convert, save } = fixture(t, source);
    await convert(async () => { await save(); });
    assert.ok(files.get(id));
    assert.deepEqual(await files.read(id), SVG);
  });

  test(`image from ${source}: only the new working copy goes`, async t => {
    const { files, convert, chats, chat, file } = fixture(t, source);
    await convert();
    assert.deepEqual(chats, [chat.id]);
    assert.equal(files.get(id), undefined);
    assert.ok(!existsSync(files.path(id)));
    assert.ok(existsSync(file));
  });
}
