// The row beneath the new Tasks field must survive a slow local transaction, delayed audio and an offline restart.
// Owns: these races in the two directions of handoff. The device and link are in line-rig.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pc, rec, side, typed } from './line-rig.ts';

async function draft() {
  const here = side(pc());
  here.online(false);
  await here.sync.begin();
  here.type('With picture');
  here.add('a');
  here.sync.opened();
  await here.sync.settle();
  return here;
}

test('while parking a draft, no edit, deletion or Send can slip in after its snapshot', async () => {
  const here = await draft();
  const gate = Promise.withResolvers<void>(), started = Promise.withResolvers<void>();
  const write = here.kv.batch!.bind(here.kv);
  here.kv.batch = async (rows) => { started.resolve(); await gate.promise; await write(rows); };
  here.field.text.value = 'New';
  await started.promise;
  assert.equal(here.sync.moving.peek(), true);
  here.sync.editAside('Changed');
  here.sync.dropAsideFile('a');
  here.sync.removeAside();
  assert.equal(here.row(), 'With picture');
  assert.deepEqual(here.files(), ['a']);
  assert.equal(await here.sync.sendAside({ files: [] }), false);
  gate.resolve();
  await here.sync.settle();
  assert.equal(here.sync.moving.peek(), false);
  const [entry] = await here.entries();
  assert.ok(entry?.refused);
  assert.equal(entry.text, 'With picture');
  assert.equal(here.field.text.peek(), 'New');
  await here.sync.removeFile(entry.id, 'a');
  assert.deepEqual((await here.entries())[0]?.attachments, []);
  here.crash();
});

test('Send reserves the shared row before preparing its recording, even when a new task starts', async () => {
  const here = await draft();
  const gate = Promise.withResolvers<void>();
  const sent = here.sync.sendAside(async () => { await gate.promise; return { files: [rec('b')] }; });
  here.field.text.value = 'New';
  assert.equal(here.sync.moving.peek(), true);
  assert.equal(await here.sync.sendAside({ files: [] }), false);
  gate.resolve();
  assert.equal(await sent, true);
  await here.sync.settle();
  const entries = await here.entries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.sound.files[0]?.fileId, 'b');
  assert.ok(!entries[0]?.refused);
  assert.equal(here.field.text.peek(), 'New');
  here.crash();
});

test('an offline undo back to the agreed words must replace a locally stored typo before restart', async () => {
  const server = pc(), here = side(server);
  await here.sync.begin();
  here.type('Call Ben');
  await typed();
  assert.equal(server.line.text, 'Call Ben');
  here.online(false);
  here.type('Call Bea');
  await here.sync.settle();
  here.kv.fails = true;
  here.type('Call Ben');
  await assert.rejects(here.sync.settle(), /not saved/);
  here.kv.fails = false;
  await here.sync.settle();
  here.crash();
  const next = side(server, here.kv);
  next.online(false);
  await next.sync.begin();
  assert.equal(next.row(), 'Call Ben');
  next.crash();
});
