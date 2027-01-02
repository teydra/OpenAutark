// B-078 agent tools for sub-chats (chat.update parent, chat-rooms.ts chat.open parent): an agent puts a chat it is in under
// another one and back on top, gets a first-person refusal it can act on, and chat.open takes a parent; the tool texts speak
// as the agent. Rebuild tasks P6: message threads are gone – no chat.thread tool.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { chatUpdateTools } from '../../../src/runtime/tools/builtin/chat-update.ts';
import { chatRoomTools } from '../../../src/runtime/tools/builtin/chat-rooms.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { agent, harness } from '../chat/harness.ts';

const TOOLS: ToolDef[] = [...chatUpdateTools, ...chatRoomTools];

function setup() {
  const h = harness();
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Sam', timezone: 'UTC' } }) } });
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const ctx = (agentId = 'ag_ava', conversationId?: string) => ({
    agent: h.org.get(agentId)!, runId: `run_${agentId}`, conversationId, mode: 'general',
    services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {},
  }) as ToolContext;
  const run = async (name: string, args: Record<string, unknown>, context = ctx()) => {
    const out = await TOOLS.find((item) => item.name === name)!.run(args as never, context);
    const text = (out.content[0] as { text: string }).text;
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(text); } catch { /* a plain line */ }
    return { failed: out.isError === true, text, data };
  };
  return { ...h, ctx, run };
}

test('chat.update parentId: under a chat I am in and back on top; refusals in my words', async () => {
  const h = setup();
  const main = h.chats.create({ title: 'Launch', agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID });
  const side = h.chats.create({ title: 'Venue', agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const out = await h.run('chat.update', { chat: side.id, parent: main.id });
  assert.equal(out.failed, false, out.text);
  assert.equal(h.chats.get(side.id)!.settings.parentId, main.id);
  const deeper = await h.run('chat.update', { chat: h.chats.create({ title: 'X', agentIds: ['ag_ava'], createdBy: HUMAN_ID }).id, parent: side.id });
  assert.match(deeper.text, /^Nothing was changed\. That chat is itself a sub-chat; I put this one under its top chat instead/);
  assert.equal((await h.run('chat.update', { chat: side.id, parent: '' })).data.parentId, null, 'parentId "": back on top');
  assert.equal(h.chats.get(side.id)!.settings.parentId, undefined);
  assert.equal((await h.run('chat.update', { chat: main.id, parent: side.id }, h.ctx('ag_ben'))).failed, true, 'Ben is not in Venue');
});
