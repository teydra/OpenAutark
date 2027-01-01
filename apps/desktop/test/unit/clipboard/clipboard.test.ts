// The shared clipboard on a fake clipboard (the PC's own belongs to the people working on it): no circle, nothing for a
// marked copy, the last 3 made here stay, and off means off.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { sharedClipboard, type ClipboardDeps } from '../../../src/runtime/clipboard/index.ts';
import type { ClipEvents } from '../../../src/runtime/clipboard/system.ts';
import { clipboardRead } from '../../../src/runtime/clipboard/tool.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { MAX_TEXT_CHARS } from '../../../src/runtime/tools/outputs.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

function setup(t: TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'clipboard-'));
  const file = path.join(dir, 'p.clipboard');
  const sent: string[] = [];
  const written: string[] = [];
  let take: ((incoming: { from: string; body: unknown }) => unknown) | undefined;
  const state = { online: true, watching: false, time: 0, events: undefined as ClipEvents | undefined };
  let devicesChanged = () => {};
  const own = {
    devices: () => [{ key: 'phone', online: state.online }],
    sure: () => true,
    send: async (_key: string, _kind: string, body: unknown) => { sent.push((body as { data: string }).data); return true; },
    on: (_kind: string, handler: typeof take) => { take = handler; return () => { take = undefined; }; },
    changed: (listener: () => void) => { devicesChanged = listener; return () => {}; },
  } as unknown as ClipboardDeps['own'];
  const clipboard = sharedClipboard({
    own, file, now: () => state.time,
    seal: { seal: async (plain) => Buffer.from(plain), open: async (sealed) => Buffer.from(sealed).toString() },
    system: (events) => {
      state.events = events;
      state.watching = true;
      return { write: (data, picture) => { written.push(picture ? `*${data}` : data); }, stop: () => { state.watching = false; } };
    },
  });
  t.after(() => { clipboard.stop(); rmSync(dir, { recursive: true, force: true }); });
  const settle = () => new Promise((done) => setImmediate(done));
  return {
    clipboard, file, sent, written, state, settle,
    changed: () => devicesChanged(),
    /** Time passes, then something is copied on this PC; null is what the system side says for a password. */
    async copy(text: string | null, picture = false) { state.time += 5_000; state.events!.copied(text, picture); await settle(); },
    async arrive(data: string, type = 'text') { state.time += 5_000; take!({ from: 'phone', body: { id: data, type, data } }); await settle(); },
    texts: async () => (await clipboard.kept.list()).map((one) => one.text),
  };
}

test('what arrived and is then seen on the clipboard is not sent back', async (t) => {
  const pc = setup(t);
  await pc.arrive('from the phone');
  await pc.copy('from the phone');
  assert.deepEqual(pc.written, ['from the phone']);
  assert.deepEqual(pc.sent, []);
  await pc.copy('mine');
  await pc.copy('from the phone'); // copied by the person this time
  assert.deepEqual(pc.sent, ['mine', 'from the phone']);
});

test('a marked copy is neither sent nor kept, and the file never holds a text in the clear', async (t) => {
  const pc = setup(t);
  await pc.copy(null);
  assert.deepEqual(pc.sent, []);
  assert.deepEqual(await pc.texts(), []);
  await pc.copy('plain words');
  assert.ok(!readFileSync(pc.file, 'utf8').includes('plain words'));
});

test('a picture travels like text and is not sent back; too large or no picture is not taken', async (t) => {
  const pc = setup(t);
  await pc.arrive('iVBORphone', 'image');
  await pc.copy('iVBORphone', true);
  assert.deepEqual(pc.written, ['*iVBORphone']);
  assert.deepEqual(pc.sent, []);
  await pc.copy('/9j/mine', true);
  assert.deepEqual(pc.sent, ['/9j/mine']);
  const large = `iVBOR${'A'.repeat(480 * 1024)}`;
  await pc.copy(large, true);
  await pc.arrive(large, 'image');
  await pc.arrive('iVBOR\nsecond line', 'image'); // would be a text of its own on the script's stdin
  await pc.arrive('plain words', 'image');
  assert.deepEqual(pc.sent, ['/9j/mine']);
  assert.deepEqual(pc.written, ['*iVBORphone']);
});

test('of the pictures only the newest stays kept', async (t) => {
  const pc = setup(t);
  await pc.copy('words');
  await pc.copy('iVBORone', true);
  await pc.arrive('iVBORtwo', 'image');
  assert.deepEqual(await pc.texts(), ['iVBORtwo', 'words']);
});

test('the last 3 copied here stay, however much arrives', async (t) => {
  const pc = setup(t);
  for (const text of ['a', 'b', 'c', 'd']) await pc.copy(text);
  for (let n = 0; n < 12; n++) await pc.arrive(`phone ${n}`);
  const texts = await pc.texts();
  assert.equal(texts.length, 10);
  assert.deepEqual(texts.slice(-3), ['d', 'c', 'b']);
});

test('off means off: nothing watched, sent, taken or kept', async (t) => {
  const pc = setup(t);
  await pc.copy('before');
  pc.clipboard.turn(false);
  assert.equal(pc.state.watching, false);
  await pc.copy('copied while off');
  await pc.arrive('arrived while off');
  assert.deepEqual(pc.sent, ['before']);
  assert.deepEqual(pc.written, []);
  assert.deepEqual(JSON.parse(readFileSync(pc.file, 'utf8')), { on: false });
  pc.clipboard.turn(true);
  assert.equal(pc.state.watching, true);
  assert.deepEqual(await pc.texts(), []);
});

test('a script that may not run is tried three times, then left alone', (t) => {
  const pc = setup(t);
  const fail = () => { pc.state.watching = false; pc.state.events!.gone(false); };
  // A new start needs a minute between; the switch file's look or a change of devices asks for one.
  const ask = () => { pc.state.time += 61_000; pc.changed(); };
  ask();
  for (let n = 0; n < 3; n++) { assert.equal(pc.state.watching, true); fail(); ask(); }
  assert.equal(pc.state.watching, false);
  pc.clipboard.turn(false);
  pc.clipboard.turn(true);
  assert.equal(pc.state.watching, true);
});

test('without a connected device nothing watches', (t) => {
  const pc = setup(t);
  pc.state.online = false;
  pc.clipboard.turn(false);
  pc.clipboard.turn(true);
  assert.equal(pc.state.watching, false);
});

test('in Secure mode an agent reads it only when the owner asks in their own 1:1 with it, in Trust AI mode unless another person reads along', async () => {
  const copies = [{ id: '1', text: 'x'.repeat(100_000), mine: true, at: 0 }, { id: '2', text: 'older words', mine: false, at: 0 },
    { id: '3', text: `iVBOR${'A'.repeat(100_000)}`, mine: true, at: 0, picture: true }];
  const read = async (change: { members?: string[]; settings?: object; asked?: boolean; on?: boolean; trust?: boolean } = {}) => {
    const agent = { id: 'agent' };
    const org = { get: () => agent };
    const services = {
      org,
      chats: {
        get: () => ({ id: 'chat', settings: change.settings ?? {} }),
        members: () => (change.members ?? ['human', 'agent']).map((memberId) => ({ memberId, kind: memberId === 'agent' || memberId === 'other' ? 'agent' : 'human' })),
      },
      ...(change.trust ? { security: { current: () => ({ mode: 'trust' }) } } : {}),
      clipboard: { on: () => change.on ?? true, kept: { list: async () => copies } },
    } as unknown as RuntimeServices;
    const ctx = { ...localAgentTurn(services, agent as Agent, 'run'), services, conversationId: 'chat', ownerAsked: () => change.asked ?? true };
    return await clipboardRead().run({}, ctx as unknown as ToolContext);
  };
  const said = (output: Awaited<ReturnType<typeof read>>) => (output.content[0] as { text: string }).text;

  const all = await read();
  assert.ok(!all.isError && said(all).includes('older words') && said(all).length <= MAX_TEXT_CHARS && !said(all).includes('iVBOR'));
  assert.deepEqual(all.content.slice(1), [{ type: 'image', mime: 'image/png', dataBase64: copies[2]!.text }]);
  for (const refused of [{ asked: false }, { members: ['human', 'agent', 'other'] }, { members: ['per_guest', 'agent'] },
    { settings: { room: true } }, { settings: { ownOf: 'per_second' } }, { on: false }]) {
    const output = await read(refused);
    assert.ok(output.isError && !said(output).includes('older words'), JSON.stringify(refused));
  }
  for (const free of [{ asked: false }, { asked: false, members: ['human', 'agent', 'other'] }]) assert.ok(said(await read({ ...free, trust: true })).includes('older words'), JSON.stringify(free));
  for (const refused of [{ members: ['per_guest', 'agent'] }, { settings: { room: true } }, { settings: { ownOf: 'per_second' } }, { on: false }]) assert.ok((await read({ ...refused, trust: true })).isError, JSON.stringify(refused));
  assert.equal(clipboardRead().hideResult, true);
});
