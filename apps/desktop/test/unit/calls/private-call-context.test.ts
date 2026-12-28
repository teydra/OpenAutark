// Private incoming calls: a caller's name belongs in the person's meeting list, never a turn label or a plugin hook.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatTitleFor } from '../../../src/runtime/chat/titles.ts';
import { chatOverview } from '../../../src/runtime/context/chat-overview.ts';
import { renderContext } from '../../../src/runtime/context/delta.ts';
import { roomTitle } from '../../../src/runtime/context/plugin-lines.ts';
import { lineLabel } from '../../../src/runtime/context/render.ts';
import { askPlugins } from '../../../src/runtime/plugins/turn-lines.ts';
import { fixture } from '../context/fixture.ts';

test('private call titles are generic in agent chat lists and line labels but stay named for people', () => {
  const { services, chats, vid } = fixture();
  for (const kind of ['phone', 'whatsapp', 'discord', 'other'] as const) {
    const chat = chats.create({
      title: 'Caller-supplied text', createdBy: 'human', agentIds: [vid.id],
      settings: { meeting: 'restricted', temporary: true, source: { kind } },
    });
    const line = chats.send({ conversationId: chat.id, authorId: 'human', body: 'Please answer.' });
    assert.match(chatTitleFor(services, chat.id, 'human'), /Caller-supplied text/);
    assert.equal(chatTitleFor(services, chat.id, vid.id), 'Private phone call');
    assert.equal(roomTitle(services, chat.id, chat.title), '"Private phone call"');
    const label = lineLabel(renderContext(services, vid.id), line);
    assert.match(label, /"Private phone call"/);
    assert.doesNotMatch(label, /Caller-supplied text/);
  }
  const overview = chatOverview(services, vid.id);
  assert.match(overview, /"Private phone call"/);
  assert.doesNotMatch(overview, /Caller-supplied text/);
});

test('turn hooks get neither unseen lines nor fallback notes of a private call, but still run in other meetings', async () => {
  const { services, chats, vid } = fixture();
  const asked: unknown[] = [];
  services.pluginCode = {
    offers: () => [{ id: 'demo', title: 'Demo', turn: true, tools: [], methods: [], providers: [], stays: false }],
    ask: async (_id, _kind, _name, input) => { asked.push(input); return ''; },
    onChange: () => () => {},
  };
  const base = { createdBy: 'human', agentIds: [vid.id] };
  const source = { kind: 'other' as const };
  const call = chats.create({ ...base, title: 'Caller', settings: { meeting: 'restricted', temporary: true, source } });
  const planned = { agent: vid, reason: 'message' as const, conversationId: call.id, notes: [{ text: 'Private note' }] };
  const line = chats.send({ conversationId: call.id, authorId: 'human', body: 'Private message' });
  assert.equal(askPlugins(services, { ...planned, unseen: [line] }), undefined);
  assert.equal(askPlugins(services, { ...planned, unseen: [] }), undefined);
  assert.deepEqual(asked, []);

  const shared = chats.create({ ...base, title: 'Shared call', settings: { room: true, temporary: true, source } });
  const ordinary = chats.create({ ...base, title: 'Planning', settings: { meeting: 'restricted' } });
  for (const chat of [shared, ordinary]) {
    assert.ok(chatTitleFor(services, chat.id, vid.id).includes(chat.title));
    await askPlugins(services, { agent: vid, reason: 'message', conversationId: chat.id, notes: [], unseen: [] });
  }
  assert.equal(asked.length, 2);
});
