// B-050 in the wf terminal client: `wf export <chat…> [--dir]` resolves chats by name or id and calls
// chats.export with an absolute folder; `wf send --silent` posts quietly and is refused together with
// --important; help lists export (there is no import command any more).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fakeRuntime, launch, notes, wf } from './fake-runtime.ts';

test('export: chats by name or id, --dir made absolute; human and --json output', async (t) => {
  const runtime = await fakeRuntime({
    'chats.export': (params) => ({ dir: (params as { dir?: string }).dir ?? '/data/exports/chats-1', chats: 2, messages: 7, files: 1 }),
  });
  t.after(() => runtime.stop());
  const human = await wf(['export', 'Launch', notes.id, launch.id, '--dir', 'out'], { runtime });
  assert.equal(human.code, 0, human.err);
  const params = runtime.calls.filter((call) => call.method === 'chats.export').map((call) => call.params as { conversationIds: string[]; dir?: string });
  assert.deepEqual(params[0], { conversationIds: [launch.id, notes.id], dir: path.resolve('out') });
  assert.equal(human.out, `Exported 2 chats, 7 messages and 1 file to ${path.resolve('out')}\n`);
  const json = await wf(['export', 'Notes', '--json'], { runtime });
  assert.deepEqual(JSON.parse(json.out), { dir: '/data/exports/chats-1', chats: 2, messages: 7, files: 1 });
  assert.equal('dir' in (runtime.calls.filter((call) => call.method === 'chats.export')[1].params as object), false);
  assert.equal((await wf(['export'], { runtime })).code, 2, 'a chat is needed');
  assert.equal((await wf(['export', 'Nobody'], { runtime })).code, 4);
});
