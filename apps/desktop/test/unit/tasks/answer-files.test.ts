// Answers carry files (F06): a recording or upload a to-do answer names by file id reaches the
// agent – attached to the person's answer line (so the chat shows it and the media library links it to
// the chat) and named "stored at <path>" in the agent's rendered context, where that line reads like one
// they wrote (B-076: no [ui-answer] tag, no wake note; the author is woken as for a typed line); the to-do
// keeps the file as evidence. Unknown ids are dropped without an error, form upload fields count, and the
// line names stored files by their names; a chat-free to-do's wake note gives "path: …" lines.
// Owns: these assertions only. Never: real engines, timers or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMessages } from '../../../src/runtime/context/render.ts';
import { MediaRepo } from '../../../src/runtime/media/repo.ts';
import { answerFileIds, answerFiles, answerLines, fileNames } from '../../../src/runtime/tasks/answer-files.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { agent } from '../chat/harness.ts';
import { mediaSetup } from '../media/setup.ts';
import { TODO_ONLY, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const UNKNOWN = 'f'.repeat(64);

/** An agent message with one ask block that became a to-do. */
function askedBy(f: { chats: ReturnType<typeof rpcFixture>['chats']; tasks: ReturnType<typeof rpcFixture>['tasks'] }, chatId: string, agentId: string, block: string) {
  const body = `Please – the launch video and its account need these from you before Friday:\n\`\`\`ui\n${block}\n\`\`\``; // A3: an ask says what it is about
  const message = f.chats.postAgentMessage(chatId, agentId, `run_${Math.random().toString(36).slice(2)}`, { body, state: 'final' });
  const blocks = uiBlocksOf(body);
  const [todo] = f.tasks.ingestBlocks(message, blocks.map((item) => item.block), blocks.map((item) => item.index));
  assert.ok(todo, 'the ask block is a to-do');
  return { message, todo };
}

test('3.1.32: a recording sent after its agent ended the to-do is not lost: it stands on the person\'s line and wakes the agent', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const { todo } = askedBy(f, chat.id, 'ag_ava', '{"type":"record","important":true,"mode":"audio","instructions":"Read the intro aloud, please."}');
  f.tasks.finish(todo.id, { status: 'done', summary: 'I read it myself' }, 'ag_ava');
  const file = await f.services.files.put(new TextEncoder().encode('fake audio take'), 'voice.webm', 'audio/webm');
  f.db.run('DELETE FROM wakes');

  await new TestClient(f.server, TODO_ONLY).call('tasks.finish', { id: todo.id, answer: { file: file.id, seconds: 3 }, clientId: 'take-1' });
  const lines = f.chats.messages(chat.id).filter((item) => item.kind === 'answer');
  assert.deepEqual(lines.map((item) => [item.authorId, item.body, item.attachments.map((held) => held.fileId)]), [[HUMAN_ID, 'Recorded 0:03', [file.id]]]);
  assert.deepEqual(f.wakeRows().map((wake) => [wake.agent_id, wake.reason]), [['ag_ava', 'message']]);
  assert.equal(f.tasks.get(todo.id)?.result?.summary, 'I read it myself', 'what its agent reported stays');
});
