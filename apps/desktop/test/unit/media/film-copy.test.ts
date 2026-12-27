// A film or sound an agent looks at by its path is copied into the store for an hour. The same bytes can be stored
// to stay in that time, by a person or an agent, and then they are no longer the copy's to take away.
// Owns: real storage and clean-up, fake time. Never: decoding or a real host.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { withMediaHook } from '../../../src/runtime/media/hook.ts';
import { MediaService } from '../../../src/runtime/media/service.ts';
import { COPY_HOLD_MS, mediaCopy } from '../../../src/runtime/tools/builtin/media-file.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, FakeTimers } from '../chat/harness.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';
import { mp4, wav } from './fixtures.ts';

const DAY = 86_400_000;

const KINDS = [
  { name: 'film.mp4', mime: 'video/mp4', verb: 'view', data: mp4({ durationMs: 250, video: { width: 32, height: 24 } }) },
  { name: 'mix.wav', mime: 'audio/wav', verb: 'listen to', data: wav(250) },
] as const;

function setup(t: TestContext, kind: (typeof KINDS)[number]) {
  const h = rpcFixture();
  const { db, services: s, clock, paths } = h;
  const timers = new FakeTimers();
  const files = new Blobs({ db, clock, blobs: paths.blobs, timers, log: s.log });
  t.after(() => { files.cleanup.dispose(); h.cleanup(); });
  const media = new MediaService({ services: () => s });
  s.media = media;
  s.files = withMediaHook(files, (file, ctx) => media.onFileStored(file, ctx), s.log);
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const ctx = { agent: h.org.require('ag_ava'), services: s, conversationId: chat.id, runId: 'run_copy', mode: 'general', signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
  const file = path.join(paths.workspace, kind.name);
  writeFileSync(file, kind.data);
  const id = createHash('sha256').update(kind.data).digest('hex');
  const store = () => s.files.put(kind.data, 'saved-' + kind.name, kind.mime, chat.id);
  const look = async () => {
    const copy = await mediaCopy(ctx, file, kind.mime, kind.verb);
    assert.ok('info' in copy, 'the copy can be looked at');
    assert.equal(copy.info.fileId, id);
    await media.idle();
    await files.cleanup.idle();
  };
  const later = async (ms: number) => {
    clock.advance(ms);
    if (timers.only()) timers.fire();
    await files.cleanup.idle();
  };
  /** Runs `first` once the copy has begun, before its own bytes are in the store. */
  const during = (first: () => Promise<unknown>) => {
    const { putPath, putTemporary } = s.files;
    s.files.putPath = async (...args) => { await first(); return putPath(...args); };
    s.files.putTemporary = async (...args) => { await first(); return putTemporary!(...args); };
  };
  return { files, file, id, store, look, later, during, bytes: () => existsSync(files.path(id)) };
}

for (const kind of KINDS) {
  test(`${kind.name}: only the copy goes, once its time is over`, async (t) => {
    const { files, file, id, look, later, bytes } = setup(t, kind);
    await look();
    await later(COPY_HOLD_MS - 1000);
    assert.ok(files.get(id) && bytes(), 'still there for more looks');
    await later(DAY);
    assert.equal(files.get(id), undefined);
    assert.ok(!bytes());
    assert.ok(existsSync(file), 'the file it was made from stays');
  });

  test(`${kind.name}: the same bytes stored while the copy is made stay`, async (t) => {
    const { files, id, store, look, later, during, bytes } = setup(t, kind);
    let stored = false;
    during(async () => { if (!stored) { stored = true; await store(); } });
    await look();
    assert.ok(stored);
    await later(2 * DAY);
    assert.ok(files.get(id) && bytes());
  });

  test(`${kind.name}: the same bytes stored while the copy waits for its end stay`, async (t) => {
    const { files, id, store, look, later, bytes } = setup(t, kind);
    await look();
    await later(60_000);
    await store();
    await later(2 * DAY);
    assert.ok(files.get(id) && bytes());
    await look();
    await later(2 * DAY);
    assert.ok(files.get(id) && bytes(), 'a look after that takes nothing away either');
  });

  test(`${kind.name}: a copy that was already here for one use does not stay because of a look`, async (t) => {
    const { files, id, look, later, bytes } = setup(t, kind);
    const held = await files.putTemporary(kind.data, kind.name, kind.mime, 60_000);
    await later(1000);
    await look();
    held.release();
    await later(2 * DAY);
    assert.equal(files.get(id), undefined);
    assert.ok(!bytes());
  });
}
