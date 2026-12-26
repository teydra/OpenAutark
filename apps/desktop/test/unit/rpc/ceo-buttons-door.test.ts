// Two CEOs of one company, at the door of one PC: the buttons, mini-apps and voice lines an agent put into the other CEO's own
// chat, its export and a draft for it. Nobody answers for the other one; the first CEO may look, as at the chat itself, and
// for a later CEO there is nothing to look at.
// Owns: who may press and who may look (rpc/actor.ts mayAct, others) in rpc/handlers/blocks.ts, voice-retry.ts,
// chat-files.ts and system.ts, through the real server. Never: what an answer does (s1-chats.test.ts), or the chat's own calls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { type At, code, OTTO, pc } from './ceo-pc.ts';

const ASK = 'Need your OK:\n```ui\n{"type":"approve","id":"pay-canva","action":"Buy Canva Pro","important":true,"why":"The launch posts need its brand kit this week."}\n```';
const APP = 'Here:\n```app title="Take" todo=true\n<button>Done</button>\n```';

/** Otto asks in the chat `id` for an OK and puts a mini-app there. */
function asks(at: At, id: string): { ask: string; app: string } {
  const post = (body: string, run: string) => at.chats.postAgentMessage(id, OTTO, run, { body, state: 'final' });
  const [ask, app] = [post(ASK, `run_ask_${id}`), post(APP, `run_app_${id}`)];
  at.tasks.ingestBlocks(ask, uiBlocksOf(ASK).map((entry) => entry.block));
  at.tasks.ingestBlocks(app, [], []);
  return { ask: ask.id, app: app.id };
}
const presses = ({ ask, app }: { ask: string; app: string }): [string, Record<string, unknown>][] => [
  ['blocks.answer', { messageId: ask, blockIndex: 0, answer: { approved: true } }],
  ['blocks.state', { messageId: app, blockIndex: 0, state: { page: 2 } }],
  ['blocks.event', { messageId: app, blockIndex: 0, name: 'done', data: { n: 1 } }],
  ['blocks.file', { messageId: app, blockIndex: 0, fileId: 'a'.repeat(64) }],
  ['voice.retranscribe', { messageId: ask }],
];

for (const user of [1, 2] as const) {
  const refused = user === 1 ? 'forbidden' : 'not_found';

  test(`CEO ${user}: nothing an agent asks in the other CEO's chat can be answered from here`, async (t) => {
    const at = pc(t, user);
    const [mine, theirs] = [asks(at, at.mine.id), asks(at, at.theirs.id)];
    at.db.run('DELETE FROM wakes');
    const open = () => at.db.all<{ status: string }>('SELECT status FROM tasks ORDER BY id').map((row) => row.status);
    const before = open();
    assert.ok(before.length >= 2, 'control: both chats have a to-do');
    for (const [method, params] of presses(theirs)) {
      const { error } = await at.window.request(method, params);
      assert.deepEqual([method, error?.code], [method, refused]);
      assert.match(error!.message, user === 1 ? /another CEO's own chat/ : /^Chat not found\.$/, method);
    }
    for (const [method, params] of presses(theirs).slice(0, 3)) assert.deepEqual([method, await code(at.phone, method, params)], [method, refused], 'phone');
    assert.deepEqual([open(), at.wakeRows().length], [before, 0], 'nothing stored, nobody woken');
    assert.equal(at.db.get(`SELECT 1 AS found FROM kv WHERE ns = 'block_state' AND key LIKE ?`, [`${theirs.app}%`]), undefined);

    // Control: in their own chat the rule holds nothing back. Two have an older no of their own: no such file, no voice line.
    const olderNo: Record<string, string> = { 'blocks.file': 'File not found.', 'voice.retranscribe': '' };
    for (const [method, params] of presses(mine)) {
      const { error } = await at.window.request(method, params);
      if (!(method in olderNo)) assert.deepEqual([method, error], [method, undefined]);
      else assert.ok(error && !/CEO|Chat not found/.test(error.message) && error.message.includes(olderNo[method]), `${method}: ${error?.message}`);
    }
    assert.ok(at.wakeRows().length > 0);
  });

  test(`CEO ${user}: ${user === 1 ? 'he may look at a mini-app in her chat' : 'a mini-app in his chat does not exist for her'}`, async (t) => {
    const at = pc(t, user);
    const [mine, theirs] = [asks(at, at.mine.id), asks(at, at.theirs.id)];
    for (const method of ['blocks.state', 'blocks.appHtml', 'blocks.sandboxUrl', 'blocks.sandboxDoc']) {
      const codes = [];
      for (const { app } of [mine, theirs]) codes.push(await code(at.window, method, { messageId: app, blockIndex: 0 }));
      assert.deepEqual([method, codes], [method, [undefined, user === 1 ? undefined : 'not_found']]);
    }
  });

  test(`CEO ${user}: ${user === 1 ? 'her chat can be exported and drafted in' : 'his chat can neither be exported nor drafted in'} by its id`, async (t) => {
    const at = pc(t, user);
    const exported = (ids: string[]) => code(at.window, 'chats.export', { conversationIds: ids, dir: 'not/a/full/path' });
    const past = await exported([at.mine.id]); // the folder is no full path: it stops there, after the rule
    assert.ok(past && past !== 'not_found', String(past));
    assert.equal(await exported([at.theirs.id]), user === 1 ? past : 'not_found');
    assert.equal(await exported([at.mine.id, at.theirs.id]), user === 1 ? past : 'not_found', 'also as one of several');
    const draft = (id: string) => code(at.window, 'ui.saveDraft', { conversationId: id, text: 'Later' });
    assert.deepEqual([await draft(at.mine.id), await draft(at.theirs.id)], [undefined, user === 1 ? undefined : 'not_found']);
  });
}
