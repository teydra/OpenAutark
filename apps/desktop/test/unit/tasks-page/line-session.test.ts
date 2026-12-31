// The Tasks field over the page's real session and link: words given while the page still thinks it is connected wait on this
// device, and another pairing finds an empty field. What the line does itself: line-sync.test.ts.
// Owns: these assertions. Never: a socket or a device's data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';

const { bytes, wait } = await import('./line-rig.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession, sessionConfirmed } = await import('../../../src/ui/lib/session.ts');
const { activeLineSync, saveLineNow, startLineSync } = await import('../../../src/ui/tasks/line-sync.ts');
const { lineOf, waitingLines } = await import('../../../src/ui/tasks/page-state.ts');

const given: string[] = [];
Object.assign(rpc, { call: async (method: string, params: { text: string }) => {
  if (method === 'tasks.addLine') given.push(params.text);
  return { tasks: [], failed: [] };
} });
const back = async (device: string) => {
  rpc.status.value = 'open';
  await loadSession(async () => ({ kind: 'device', device, allowedMethods: ['tasks.addLine', 'files.upload'], secure: true }) as SessionInfo);
  await wait();
};
const line = lineOf('main');

test('given on a closed link: it waits here and goes with the next link, once', async () => {
  startLineSync();
  await back('a');
  rpc.status.value = 'closed';
  assert.ok(sessionConfirmed(), 'losing the link does not take the confirmation back');
  line.text.value = 'buy milk';
  void activeLineSync()!.give({ files: [] });
  assert.equal(line.text.peek(), '');
  await wait(1_600);
  assert.deepEqual([waitingLines.peek().map((entry) => entry.text), given], [['buy milk'], []]);
  await back('a');
  assert.deepEqual([waitingLines.peek(), given], [[], ['buy milk']]);
});

test('another pairing finds an empty field and sends nothing of the one before; that one finds its words again', async () => {
  line.text.value = 'mine';
  await saveLineNow();
  rpc.status.value = 'closed';
  const before = activeLineSync();
  await back('b');
  assert.notEqual(activeLineSync(), before);
  assert.equal(line.text.peek(), '');
  await back('a');
  assert.equal(line.text.peek(), 'mine');
  assert.ok([...bytes.map.keys()].some((key) => key.startsWith('taskdraft:')));
});
