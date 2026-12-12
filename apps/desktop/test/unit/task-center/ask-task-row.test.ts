// The ask lives in its own message (rebuild B item 6, 12.12.2026): no strip above the composer; the message names its
// task with one chip (src/ui/tasks/ask-task-row.ts). Owns: these assertions only. Never: the DOM or rpc.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { askTaskIds } from '../../../src/ui/tasks/ask-task-row.ts';
import { lineRoomOf } from '../../../src/ui/tasks/ask-strip-model.ts';

const root = path.resolve(import.meta.dirname, '../../../src/ui');
const ask = (patch: Record<string, unknown> = {}) => ({ id: 't1', messageId: 'm1', assigneeKind: 'human' as const, widget: { type: 'choice' }, ...patch }) as never;

test('an ask message names each task once: its parent, else the to-do', () => {
  assert.deepEqual(askTaskIds([ask()], 'm1', 'ch_a'), ['t1']);
  assert.deepEqual(askTaskIds([ask({ parentId: 't0' }), ask({ id: 't2', parentId: 't0' }), ask({ id: 't3' })], 'm1', 'ch_a'), ['t0', 't3']);
});

test('no chip in the task’s own room, for another message, a mini-app or a colleague’s to-do', () => {
  assert.deepEqual(askTaskIds([ask()], 'm1', 't1'), [], 'the room is the task');
  assert.deepEqual(askTaskIds([ask({ parentId: 't0' })], 'm1', 't0'), []);
  assert.deepEqual(askTaskIds([ask()], 'm2', 'ch_a'), []);
  assert.deepEqual(askTaskIds([ask({ widget: { type: 'app' } })], 'm1', 'ch_a'), []);
  assert.deepEqual(askTaskIds([ask({ assigneeKind: 'agent' })], 'm1', 'ch_a'), []);
});

test('lineRoomOf: the message\'s chat, else the task\'s room', () => {
  assert.equal(lineRoomOf({ id: 't', conversationId: 'ch' }), 'ch');
  assert.equal(lineRoomOf({ id: 'p', parentId: 't' }), 't');
  assert.equal(lineRoomOf({ id: 't' }), 't');
});

test('the strip is gone from the chat; the ask message draws the chip', () => {
  assert.equal(existsSync(path.join(root, 'chat/AskStrip.tsx')), false);
  assert.doesNotMatch(readFileSync(path.join(root, 'chat/ChatView.tsx'), 'utf8'), /AskStrip/);
  assert.match(readFileSync(path.join(root, 'blocks/MessageBody.tsx'), 'utf8'), /askTaskIds/);
});

test('the held-step card keeps its stylesheet imported (its width rule fits the phone)', () => {
  const css = readFileSync(path.join(root, 'styles/held-step.css'), 'utf8');
  assert.match(css, /\.held-step \{[^}]*width: min\(/);
  assert.match(css, /\.mobile-shell \.held-step \{ width: auto;/);
  assert.match(readFileSync(path.join(root, 'styles/index.css'), 'utf8'), /@import "\.\/held-step\.css"/);
});
