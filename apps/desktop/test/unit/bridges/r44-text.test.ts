// Research round 44, A, E, F, I: the Telegram bridge reaches the chat that was named, says what the line said,
// and links one Telegram chat once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPlainText } from '../../../src/runtime/bridges/text.ts';
import { telegramTools } from '../../../src/runtime/bridges/tools.ts';
import type { TelegramToolHost } from '../../../src/runtime/bridges/tools.ts';
import { GROUP_ID, TOKEN, bridgeSetup, delivered, until } from './fake-telegram.ts';

async function connectByTool(externalChatId?: string) {
  let polls = 0;
  let chosen: string | undefined;
  const host = {
    api: { getUpdates: async () => { polls++; return [{ message: { chat: { id: 42, type: 'private', first_name: 'Ana' } } }]; } },
    connect: async (input: { externalChatId: string }) => { chosen = input.externalChatId; return { externalChatId: chosen }; },
  } as unknown as TelegramToolHost;
  const result = await telegramTools(host)[0].run({ botToken: TOKEN, externalChatId }, { conversationId: 'team' } as never);
  return { failed: !!result.isError, polls, chosen };
}

test('A: a blank destination is refused; an omitted one is discovered, a padded one trimmed', async () => {
  assert.deepEqual(await connectByTool('   '), { failed: true, polls: 0, chosen: undefined });
  assert.deepEqual(await connectByTool(undefined), { failed: false, polls: 1, chosen: '42' });
  assert.deepEqual(await connectByTool('  -100777 '), { failed: false, polls: 0, chosen: '-100777' });
});

test('E: struck-out words leave the app marked as struck out', async () => {
  const s = bridgeSetup();
  await s.bridges.connectTelegram({ conversationId: s.chat.id, botToken: TOKEN, externalChatId: String(GROUP_ID) });
  s.h.chats.send({ conversationId: s.chat.id, authorId: 'human', body: 'Pay ~~900 EUR~~ 90 EUR.' });
  await s.bridges.settled();
  assert.deepEqual(s.telegram.sent.map((sent) => sent.text), ['Sam: Pay [struck out: 900 EUR] 90 EUR.']);
  s.bridges.stop();
  assert.equal(toPlainText('**new** `~~kept~~` ~~old~~'), 'new ~~kept~~ [struck out: old]');
});

test('F: one Telegram chat is linked once per room, whatever its capitals', async () => {
  const s = bridgeSetup();
  const other = s.h.chats.create({ title: 'Other', agentIds: ['ag_ada'], createdBy: 'human' });
  const link = (externalChatId: string, conversationId = s.chat.id) => s.bridges.connectTelegram({ conversationId, botToken: TOKEN, externalChatId });
  await link('@WorkNews');
  await until(() => s.telegram.polls() >= 2);
  await assert.rejects(link('@worknews'), { code: 'conflict' });
  await delivered(s.telegram, s.bridges, { chat: { id: -123, type: 'supergroup', username: 'worknews' }, text: 'one post' });
  assert.deepEqual(s.h.chats.messages(s.chat.id).filter((m) => m.kind === 'text').map((m) => m.body), ['one post']);
  await link('@worknews', other.id);
  assert.equal(s.bridges.list().length, 2);
  s.bridges.stop();
});

test('I: Markdown clean-up leaves addresses as they are', () => {
  const url = 'https://example.org/reports/__old__/a~~b~~/*c*/results';
  assert.equal(toPlainText(`[**Build**](${url} "nightly")`), `Build (${url})`);
  assert.equal(toPlainText(`see ${url}.`), `see ${url}.`);
  assert.equal(toPlainText(`<${url}>`), `<${url}>`);
  // Marks around an address are still marks.
  assert.equal(toPlainText('**https://x.y/a_b**, __https://x.y/c__ and *https://x.y/d*.'), 'https://x.y/a_b, https://x.y/c and https://x.y/d.');
  assert.equal(toPlainText('~~https://x.y/old~~ **see https://x.y/**'), '[struck out: https://x.y/old] see https://x.y/');
  assert.equal(toPlainText('`__x__` [__label__](https://x.y/__z__)'), '__x__ label (https://x.y/__z__)');
});
