// The phone's screen as a video track (ui/chat/call/phone-screen.ts): the question's answer, one picture per
// screen.next, the last one kept for whoever looks, and both ways it ends.
// Owns: these assertions only. Never: a real app, decoder or track.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPhoneScreen, type ScreenPort } from '../../../src/ui/chat/call/phone-screen.ts';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };
const dataOf = (picture: unknown) => (picture as { data: string } | undefined)?.data;

function app() {
  const handlers = new Map<string, (msg: Record<string, unknown>) => void>();
  const sent: string[] = [];
  const written: unknown[] = [];
  let id = '';
  const port: ScreenPort = {
    send: (msg) => { sent.push(msg.t); id = msg.id; return true; },
    on: (type, fn) => { handlers.set(type, fn); return () => { handlers.delete(type); }; },
    decode: async (data) => { if (data === 'broken') throw new Error('no picture'); return { data, close() { /* freed */ } } as unknown as ImageBitmap; },
    track: () => ({ stream: {} as MediaStream, write: async (picture) => { written.push(dataOf(picture)); } }),
  };
  const says = (t: string, more: Record<string, unknown> = {}, as = id) => handlers.get(t)?.({ t, id: as, ...more });
  return { port, sent, written, says };
}

test('pictures come one for each ask, a broken one is passed over, another share is not heard', async () => {
  const { port, sent, written, says } = app();
  const opening = openPhoneScreen(() => assert.fail('not ended'), port);
  says('screen.started');
  const screen = await opening;
  assert.deepEqual(sent, ['screen.start', 'screen.next']);
  assert.equal(screen.picture(), undefined);
  says('screen.frame', { data: 'one' });
  await flush();
  says('screen.frame', { data: 'broken' });
  await flush();
  says('screen.frame', { data: 'other' }, 'screen-old');
  await flush();
  assert.deepEqual(written, ['one']);
  assert.equal(dataOf(screen.picture()), 'one');
  assert.deepEqual(sent.slice(2), ['screen.next', 'screen.next']);
  screen.stop();
  screen.stop();
  assert.equal(sent.filter((t) => t === 'screen.stop').length, 1);
  assert.equal(screen.picture(), undefined);
});

test('a still screen goes out again for whoever joins', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const { port, written, says } = app();
  const opening = openPhoneScreen(() => undefined, port);
  says('screen.started');
  const screen = await opening;
  says('screen.frame', { data: 'one' });
  await flush();
  t.mock.timers.tick(1_000);
  t.mock.timers.tick(1_000);
  await flush();
  assert.deepEqual(written, ['one', 'one', 'one']);
  screen.stop();
  t.mock.timers.tick(5_000);
  assert.equal(written.length, 3);
});

test('the person says no: the app\'s words; Android\'s own stop ends the share', async () => {
  const no = app();
  const refused = openPhoneScreen(() => undefined, no.port);
  no.says('screen.failed', { problem: 'Android was not allowed to share the screen.' });
  await assert.rejects(refused, /not allowed to share/);
  let ended = 0;
  const yes = app();
  const opening = openPhoneScreen(() => { ended += 1; }, yes.port);
  yes.says('screen.started');
  const screen = await opening;
  yes.says('screen.stopped');
  assert.equal(ended, 1);
  screen.stop();
  assert.ok(!yes.sent.includes('screen.stop'), 'the app already stopped');
});
