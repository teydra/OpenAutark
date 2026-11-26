// Phone traffic (18.11.2026): one phone took ~1 GB a day through the meeting server, ~870 KB per agent turn – nearly all
// of it agent.upserted with the agent's whole SYSTEM.md (~27 KB) at every step note of every turn. Schlank 26.11.2026:
// an agent never carries its SYSTEM.md – no list, no event, for the owner's window and a phone alike; the agent page
// reads it with agents.instructions, and 'agentCore.changed' tells a phone with 'chat' to read it again.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { OWNER, PHONE, TODO_ONLY, TestClient, rpcFixture, settle } from './s1-helpers.ts';

const SYSTEM_MD = `# Ava\n${'Works carefully and says what she found. '.repeat(700)}`; // ~28 KB like a real SYSTEM.md

test('no agent list or event carries a SYSTEM.md; agents.instructions reads it; agentCore.changed reaches a phone with chat', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add({ ...agent('ag_ava', 'Ava'), instructions: SYSTEM_MD });
  const owner = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, PHONE);
  const todo = new TestClient(f.server, TODO_ONLY);
  for (const client of [owner, phone, todo]) await client.call('events.subscribe', { topics: ['org', 'system'] });

  for (const client of [owner, phone]) {
    const listed = await client.call<Agent[]>('agents.list');
    assert.ok(listed.length === 1 && !('instructions' in listed[0]), 'the list: the agent without its SYSTEM.md');
    assert.equal((await client.call<{ text: string }>('agents.instructions', { id: 'ag_ava' })).text, SYSTEM_MD, 'read where it is shown');
  }

  for (const note of ['reading', 'editing']) f.bus.emit('agent.upserted', { ...f.org.require('ag_ava'), status: 'working', statusNote: note });
  f.bus.emit('agentCore.changed', { agentId: 'ag_ava' }); // SYSTEM.md edited: the page reads it again
  await settle();
  for (const client of [owner, phone]) {
    const frames = client.events('agent.upserted');
    assert.equal(frames.length, 2);
    assert.ok(frames.every((frame) => !('instructions' in (frame.data as object))));
    assert.ok(JSON.stringify(frames).length < 2_000, `${JSON.stringify(frames).length} B for two status changes`);
    assert.deepEqual(client.events('agentCore.changed').map((frame) => frame.data), [{ agentId: 'ag_ava' }]);
  }
  assert.equal(todo.events('agentCore.changed').length, 0, 'a device without chat reads no agent page');
});
