// Redesign PR 5: the send state of a person's line written while an agent works (ui/chat/send-state.ts) –
// "Wird gleich berücksichtigt" while the agent's turn that was running goes on, "Berücksichtigt" once the receipt is
// 'seen' (the agent had it in a model call), nothing for a line sent while nobody worked, nothing after a turn that
// ended without reading it, and the agent named in the line is the one it waits for.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendStateFor } from '../../../src/ui/chat/send-state.ts';

const line = (id: string, createdAt: number, mentions: string[] = []) => ({ id, createdAt, mentions });
const anna = { agentId: 'ag_anna', startedAt: 1_000 };
const ben = { agentId: 'ag_ben', startedAt: 1_000 };

test('a line sent during a turn waits, then flips to considered when the receipt is seen', () => {
  const waited = new Map<string, string>();
  const sent = line('m1', 2_000);
  assert.deepEqual(sendStateFor(sent, 'delivered', [anna], waited), { state: 'pending', agentId: 'ag_anna' });
  assert.deepEqual(sendStateFor(sent, 'sent', [anna], waited), { state: 'pending', agentId: 'ag_anna' }, 'not on the device yet: still waits');
  // the turn ends with the line in its input: the cursor moved, the receipt says seen, no run is left
  assert.deepEqual(sendStateFor(sent, 'seen', [], waited), { state: 'done', agentId: 'ag_anna' });
});

test('a line sent while nobody worked keeps its ticks: no state, also once seen', () => {
  const waited = new Map<string, string>();
  const sent = line('m2', 500);
  assert.equal(sendStateFor(sent, 'delivered', [], waited), undefined);
  // the agent starts a turn because of this line (after it was sent): that is the normal answer, not a correction
  assert.equal(sendStateFor(sent, 'delivered', [anna], waited), undefined);
  assert.equal(sendStateFor(sent, 'seen', [], waited), undefined, 'seen without waiting first: plain ticks');
});

test('once waiting, the next turn of the same agent keeps it waiting until it is seen', () => {
  const waited = new Map<string, string>();
  const sent = line('m3', 2_000);
  sendStateFor(sent, 'delivered', [anna], waited);
  const next = { agentId: 'ag_anna', startedAt: 3_000 };
  assert.deepEqual(sendStateFor(sent, 'delivered', [next], waited), { state: 'pending', agentId: 'ag_anna' });
  assert.deepEqual(sendStateFor(sent, 'seen', [next], waited), { state: 'done', agentId: 'ag_anna' });
});

test('a turn that ended without reading the line (stopped, another PC): no state, never a guess', () => {
  const waited = new Map<string, string>();
  const sent = line('m4', 2_000);
  sendStateFor(sent, 'delivered', [anna], waited);
  assert.equal(sendStateFor(sent, 'delivered', [], waited), undefined);
});

test('a line naming one agent waits only for that agent', () => {
  const waited = new Map<string, string>();
  assert.equal(sendStateFor(line('m5', 2_000, ['ag_anna']), 'delivered', [ben], waited), undefined, 'Ben works, but the line is for Anna');
  assert.deepEqual(sendStateFor(line('m6', 2_000, ['ag_ben']), 'delivered', [anna, ben], waited), { state: 'pending', agentId: 'ag_ben' });
  assert.deepEqual(sendStateFor(line('m7', 2_000), 'delivered', [ben], waited), { state: 'pending', agentId: 'ag_ben' }, 'no name: any agent at work');
});

test('no receipt (not an own stored line): no state', () => {
  assert.equal(sendStateFor(line('m8', 2_000), undefined, [anna], new Map()), undefined);
});
