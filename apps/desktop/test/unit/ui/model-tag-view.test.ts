// B-050 K6 round 3 (src/ui/chat/model-tag-view.ts): the model tag under a message – a person's message
// that asked for a model and an agent's that recommended one show "Suggested: <short name>" (0.3.42 finding 24.4.34: a bare name read as the model that answered); Auto, an external author's meta, a status line and an unknown name show nothing;
// the tooltip says "Suggested" and the effort – B-083: also for an older stamp marked pinned (every pick is a tip);
// the model a message was written on (meta.model) is no tag.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answeredTag, answersFor, messageModelTag } from '../../../src/ui/chat/model-tag-view.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { Row } from '../../../src/ui/chat/message-rows.ts';

const names: Record<string, string> = { 'claude:claude-opus-5-5': 'Opus 5.5', 'codex:gpt-6.1-sol': 'GPT-6.1 Sol' };
const nameOf = (id: string) => names[id] ?? id.split(':').pop();
const message = (authorKind: Message['authorKind'], meta: Message['meta'], kind: Message['kind'] = 'text') => ({ authorKind, kind, meta });

test('a person\'s and an agent\'s message show the model they named; Auto, external authors and status lines show nothing', () => {
  assert.deepEqual(messageModelTag(message('human', { modelHint: { modelId: 'claude:claude-opus-5-5', effort: 'high' } }), nameOf),
    { name: 'Opus 5.5', label: 'Suggested: Opus 5.5', pinned: false, title: 'Suggested: Opus 5.5 · High – a tip for the agent; the reply\'s time shows the model that wrote it' });
  assert.deepEqual(messageModelTag(message('human', { modelHint: { modelId: 'claude:claude-opus-5-5', pinned: true } }), nameOf),
    { name: 'Opus 5.5', label: 'Suggested: Opus 5.5', pinned: false, title: 'Suggested: Opus 5.5 – a tip for the agent; the reply\'s time shows the model that wrote it' }, 'B-083: an older pinned stamp reads as a suggestion');
  assert.deepEqual(messageModelTag(message('agent', { modelHint: { modelId: 'codex:gpt-6.1-sol' } }), nameOf),
    { name: 'GPT-6.1 Sol', label: 'Suggested: GPT-6.1 Sol', pinned: false, title: 'Suggested: GPT-6.1 Sol – a tip for the agent; the reply\'s time shows the model that wrote it' }, 'an agent\'s recommendation (chat.send model) shows under its message');
  assert.equal(messageModelTag(message('agent', { model: 'codex:gpt-6.1-sol' }), nameOf), undefined, 'the model it was written on is no tag');
  assert.equal(messageModelTag(message('human', { modelHint: { modelId: 'auto' } }), nameOf), undefined);
  assert.equal(messageModelTag(message('human', {}), nameOf), undefined);
  assert.equal(messageModelTag(message('external', { modelHint: { modelId: 'codex:gpt-6.1-sol' } }), nameOf), undefined, 'untrusted meta');
  assert.equal(messageModelTag(message('agent', { modelHint: { modelId: 'codex:gpt-6.1-sol' } }, 'status'), nameOf), undefined);
  assert.equal(messageModelTag(message('agent', { modelHint: { modelId: 'codex:gpt-6.1-sol' } }), () => undefined), undefined, 'no name, no tag');
});

test('a reply on another model than the picked one says which model answered; a match, no pick, no model or a status line say nothing', () => {
  const pick = { modelId: 'claude:claude-haiku-5-5' };
  const names2 = (id: string) => ({ 'claude:claude-haiku-5-5': 'Haiku 5.5', 'anthropic:claude-opus-5-5': 'Opus 5.5', 'anthropic:claude-haiku-5-5': 'Haiku 5.5' } as Record<string, string>)[id];
  assert.deepEqual(answeredTag(message('agent', { model: 'anthropic:claude-opus-5-5' }), pick, names2),
    { name: 'Opus 5.5', label: 'Answered by Opus 5.5', pinned: false, title: 'Answered by Opus 5.5, not Haiku 5.5 – a pick is a tip for the agent, which chooses its own model' }, '0.3.42 finding 24.4.34');
  assert.equal(answeredTag(message('agent', { model: 'anthropic:claude-haiku-5-5' }), pick, names2), undefined, 'same model by name: nothing to say');
  assert.equal(answeredTag(message('agent', { model: 'anthropic:claude-opus-5-5' }), undefined, names2), undefined, 'no pick');
  assert.equal(answeredTag(message('agent', { model: 'anthropic:claude-opus-5-5' }), { modelId: 'auto' }, names2), undefined, 'Auto');
  assert.equal(answeredTag(message('agent', {}), pick, names2), undefined, 'no model recorded');
  assert.equal(answeredTag(message('agent', { model: 'anthropic:claude-opus-5-5' }, 'status'), pick, names2), undefined);
  assert.equal(answeredTag(message('human', { model: 'anthropic:claude-opus-5-5' }), pick, names2), undefined, 'only an agent answers');
});

test('answersFor: the first visible reply after a person\'s pick takes it – status rows, quiet lines and later replies do not (Vera, #468)', () => {
  const haiku = { modelId: 'claude:claude-haiku-5-5' };
  const line = (id: string, authorKind: Message['authorKind'], meta: Message['meta'], extra: Partial<Message> = {}): Row =>
    ({ kind: 'message', message: { id, authorKind, kind: 'text', meta, silent: false, ...extra } as Message });
  const status = (id: string): Row => ({ kind: 'status', messages: [{ id, authorKind: 'agent', kind: 'status', meta: { model: 'anthropic:claude-opus-5-5' }, silent: false } as Message] });
  const opus = { model: 'anthropic:claude-opus-5-5' };
  const rows: Row[] = [
    line('p1', 'human', { modelHint: haiku }),
    status('s1'),
    line('q1', 'agent', opus, { silent: true }),
    line('r1', 'agent', opus),
    line('r2', 'agent', opus),
    line('p2', 'human', {}),
    line('r3', 'agent', opus),
    line('p3', 'human', { modelHint: haiku }),
    line('r4', 'agent', { model: 'anthropic:claude-haiku-5-5' }),
  ];
  const answers = answersFor(rows);
  assert.deepEqual([...answers.keys()], ['r1', 'r4'], 'status row and quiet line pass by; only the first reply; a later line without a pick sets none');
  assert.deepEqual(answers.get('r1'), haiku);
  const names2 = (id: string) => ({ 'claude:claude-haiku-5-5': 'Haiku 5.5', 'anthropic:claude-opus-5-5': 'Opus 5.5', 'anthropic:claude-haiku-5-5': 'Haiku 5.5' } as Record<string, string>)[id];
  const reply = (id: string) => (rows.find((row) => row.kind === 'message' && row.message.id === id) as { message: Message }).message;
  assert.equal(answeredTag(reply('r1'), answers.get('r1'), names2)?.label, 'Answered by Opus 5.5');
  assert.equal(answeredTag(reply('r4'), answers.get('r4'), names2), undefined, 'same model: nothing to say');
  assert.equal(answeredTag(reply('q1'), haiku, names2), undefined, 'a quiet line never says it');
});
