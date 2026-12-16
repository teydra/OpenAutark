// Research 44, C + D + J (bridges/route.ts, service.ts): no incoming Telegram word is lost to one failed chat write, no
// line written while the bridges resume after a restart is lost, and no bot is read for a removed bridge.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GROUP_ID, OWNER_TG, TOKEN, bridgeSetup, delivered, until } from './fake-telegram.ts';

const OTHER_GROUP = -100888;

async function linked(externalChatId = String(GROUP_ID)) {
  const s = bridgeSetup();
  const link = (chatId: string, conversationId = s.chat.id) => s.bridges.connectTelegram({ conversationId, botToken: TOKEN, externalChatId: chatId });
  const row = await link(externalChatId);
  await until(() => s.telegram.polls() >= 2);
  const say = (body: string) => s.h.chats.send({ conversationId: s.chat.id, authorId: 'human', body });
  const lines = (conversationId = s.chat.id) => s.h.chats.messages(conversationId).filter((m) => m.kind === 'text').map((m) => m.body);
  return { ...s, row, link, say, lines };
}

/** The chat write fails as `fails` says; `after` = the row is already stored when it throws. Returns the tries. */
function failing(s: Awaited<ReturnType<typeof linked>>, fails: (body: string, conversationId: string, nth: number) => boolean, after = false): string[] {
  const send = s.h.chats.send.bind(s.h.chats);
  const tries: string[] = [];
  s.h.chats.send = (input) => {
    if (input.meta?.via !== 'bridge') return send(input); // the "Added ..." line of a new contact
    tries.push(input.body);
    const broken = fails(input.body, input.conversationId, tries.filter((body) => body === input.body).length);
    if (broken && !after) throw new Error('write failed');
    const message = send(input);
    if (broken) throw new Error('write failed after the insert');
    return message;
  };
  return tries;
}

for (const after of [false, true]) {
  test(`C: one failed chat write ${after ? 'after' : 'before'} the insert keeps the incoming line, once and in order`, async () => {
    const s = await linked();
    try {
      const tries = failing(s, (body, _chat, nth) => body === 'first' && nth === 1, after);
      await delivered(s.telegram, s.bridges, { text: 'first' }, { text: 'second' });
      assert.deepEqual(tries, ['first', 'first', 'second']);
      assert.deepEqual(s.lines(), ['first', 'second']);
      assert.equal(s.bridges.list()[0].status, 'connected');
    } finally {
      s.bridges.stop();
    }
  });
}

test('C: the owner\'s line is tried again too', async () => {
  const s = await linked(String(OWNER_TG.id)); // a private chat with the bot is the owner's own
  try {
    failing(s, (_body, _chat, nth) => nth === 1);
    await delivered(s.telegram, s.bridges, { text: 'from the owner', from: OWNER_TG, chatId: OWNER_TG.id });
    assert.deepEqual(s.lines(), ['from the owner']);
  } finally {
    s.bridges.stop();
  }
});

test('C: a write that keeps failing is tried twice, shows on the bridge and stops nothing else', async () => {
  const s = await linked();
  try {
    const other = s.h.chats.create({ title: 'Other', agentIds: ['ag_ada'], createdBy: 'human' });
    await s.link(String(GROUP_ID), other.id);
    const tries = failing(s, (body, conversationId) => body === 'first' && conversationId === s.chat.id);
    await delivered(s.telegram, s.bridges, { text: 'first' }, { text: 'second' });
    assert.equal(tries.filter((body) => body === 'first').length, 3, 'twice here, once in the other chat');
    assert.deepEqual(s.lines(), ['second']);
    assert.deepEqual(s.lines(other.id), ['first', 'second']);
    await delivered(s.telegram, s.bridges, { text: 'third' }); // a later clean poll does not hide it
    const [here] = s.bridges.list(s.chat.id);
    assert.equal(here.status, 'error');
    assert.equal(here.error, 'A Telegram message could not be added to this chat.');
    assert.equal(s.bridges.list(other.id)[0].status, 'connected');
  } finally {
    s.bridges.stop();
  }
});

test('D: lines written while the bridges resume are sent, in order', async () => {
  const s = await linked();
  s.bridges.stop();
  const again = s.make();
  try {
    again.start();
    s.say('early');
    s.say('early too');
    await again.settled();
    s.say('late');
    await again.settled();
    assert.deepEqual(s.telegram.sent.map((m) => m.text), ['Sam: early', 'Sam: early too', 'Sam: late']);
  } finally {
    again.stop();
  }
});

test('D: a link disconnected during resume gets nothing, a new one nothing from before it', async () => {
  const s = await linked();
  await s.link(String(OTHER_GROUP));
  s.bridges.stop();
  const again = s.make();
  try {
    again.start();
    s.say('early');
    again.disconnect(s.row.id);
    await again.connectTelegram({ conversationId: s.chat.id, botToken: TOKEN, externalChatId: '-100999' });
    await again.settled();
    assert.deepEqual(s.telegram.sent.map((m) => [m.chatId, m.text]), [[String(OTHER_GROUP), 'Sam: early']]);
  } finally {
    again.stop();
  }
});

test('J: the only link disconnected during resume leaves no reader', async () => {
  const s = await linked();
  s.bridges.stop();
  const again = s.make();
  try {
    const before = s.telegram.polls();
    again.start();
    again.disconnect(s.row.id); // before the vault answered
    await again.settled();
    s.telegram.push({ text: 'nobody listening' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(s.telegram.polls() - before, 0);
  } finally {
    again.stop();
  }
});

test('J: with another link of the same bot the one reader goes on', async () => {
  const s = await linked();
  await s.link(String(OTHER_GROUP));
  s.bridges.stop();
  const again = s.make();
  try {
    const before = s.telegram.polls();
    again.start();
    again.disconnect(s.row.id);
    await again.settled();
    await until(() => s.telegram.polls() > before);
    assert.equal(s.telegram.polls() - before, 1, 'one shared long poll');
    await delivered(s.telegram, again, { text: 'still here', chatId: OTHER_GROUP });
    assert.deepEqual(s.lines(), ['still here']);
  } finally {
    again.stop();
  }
});
