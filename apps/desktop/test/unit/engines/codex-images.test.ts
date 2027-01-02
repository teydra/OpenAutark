// Codex image generation reaches the chat (MM2): a scripted app-server emits imageGeneration
// items; the turn result carries them as EngineTurnResult.files (base64 or data: URL, failed
// items dropped), and ChatServiceImpl.postAgentMessage stores the files and attaches them
// before the message is announced, linked in the media library. B-044: such an attachment of a run with
// image_generation is the agent's own portrait source (tools/builtin/agent-avatar.ts madeByRun).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Paths } from '../../../src/runtime/contracts.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { png } from '../media/fixtures.ts';
import { mediaSetup } from '../media/setup.ts';
import { fakeFinder, fakeSpawn, testSupervisor, turnInput, type FakeChild } from './fakes.ts';

/** A minimal app-server: one thread, and `onTurn` scripts what follows turn/start. */
function appServer(onTurn: (child: FakeChild, threadId: string) => void) {
  return fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (msg.id !== undefined && !msg.method) return;
      if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'fake' } });
      else if (msg.method === 'thread/start') child.send({ id: msg.id, result: { thread: { id: 'thr_1' } } });
      else if (msg.method === 'turn/start') {
        child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
        onTurn(child, msg.params.threadId);
      } else if (msg.id !== undefined) child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
    };
  });
}

const item = (threadId: string, method: 'item/started' | 'item/completed', body: Record<string, unknown>) =>
  ({ method, params: { threadId, turnId: 'turn_1', item: { type: 'imageGeneration', ...body } } });

test('codex: completed imageGeneration items become EngineTurnResult.files; failed ones are dropped', async () => {
  const image = png(64, 48);
  const base64 = Buffer.from(image).toString('base64');
  const fake = appServer((child, threadId) => {
    child.send(item(threadId, 'item/started', { id: 'ig_1', status: 'inProgress', result: '' }));
    child.send(item(threadId, 'item/completed', { id: 'ig_1', status: 'completed', result: base64, revisedPrompt: 'a chart' }));
    child.send(item(threadId, 'item/completed', { id: 'ig_2', status: 'completed', result: `data:image/webp;base64,${base64}` }));
    child.send(item(threadId, 'item/completed', { id: 'ig_3', status: 'failed', result: '', failure: { message: 'refused' } }));
    child.send({ method: 'item/completed', params: { threadId, turnId: 'turn_1', item: { id: 'm1', type: 'agentMessage', text: 'Here you go' } } });
    child.send({ method: 'turn/completed', params: { threadId, turn: { id: 'turn_1', status: 'completed' } } });
  });
  const engine = new CodexEngine({ supervisor: testSupervisor(fake.spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0' });
  const { input, events } = turnInput();
  const result = await engine.run(input);
  assert.equal(result.stop, 'done');
  assert.equal(result.text, 'Here you go');
  assert.deepEqual(result.files, [
    { name: 'generated-image-1.png', mime: 'image/png', dataBase64: base64 },
    { name: 'generated-image-2.png', mime: 'image/webp', dataBase64: `data:image/webp;base64,${base64}` },
  ]);
  assert.ok(events.some((event: any) => event.type === 'tool_start' && event.name === 'image_generation' && event.own));
  await engine.dispose();
});

test('postAgentMessage stores engine files and attaches them before announcing the message', async () => {
  const s = mediaSetup();
  try {
    const workspace = path.join(s.temp.dir, 'workspace');
    s.h.services.paths = { workspace, accounts: path.join(s.temp.dir, 'accounts') } as Paths;
    const image = png(64, 48);
    const announced = new Promise<Message>((resolve) => { const off = s.h.bus.on('message.created', (message) => { if (message.runId === 'run_1') { off(); resolve(message); } }); });
    const posted = s.h.chats.postAgentMessage(s.chat.id, 'ag_ada', 'run_1', {
      body: 'Here you go',
      files: [
        { name: 'generated-image-1.png', mime: 'image/png', dataBase64: Buffer.from(image).toString('base64') },
        { name: 'elsewhere.png', path: path.join(s.temp.dir, 'elsewhere.png') }, // outside the workspace: not stored
      ],
    }).id;
    const message = await announced;
    const id = createHash('sha256').update(image).digest('hex');
    assert.deepEqual(message.attachments.map((file) => [file.fileId, file.name, file.mime, file.width, file.height]), [[id, 'generated-image-1.png', 'image/png', 64, 48]]);
    assert.deepEqual(s.h.chats.message(posted)!.attachments.map((file) => file.fileId), [id], 'persisted');
    assert.equal(s.media.get(id)!.conversationId, s.chat.id, 'shown under the chat in the media library');
    await s.media.idle();
  } finally { s.temp.cleanup(); }
});
