// The first-run window side (src/ui/onboarding): which agent is the Manager and which chat is its first
// chat (the chat the first run opens); first-run.ts – the layer shows only for the owner while its step is
// not 'done' and a card change writes the step together with the card's own choice; the removed setup-chip
// and setup-notice files stay removed. About you asks only the name and the company (kept in the card's draft over
// a remount), there is no permission question, and Start calls onboarding.start without params. The AI card's
// Continue always goes on, and says "without AI" while nothing can answer (01.01.2027): there is no Skip; B-085: it has Back (to the choice), and the About card's
// security mode rows are checked in security-model.test.ts and security-mode.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { managerAgent, managerFirstChat } from '../../../src/shared/text/manager-chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { settings } from '../../../src/ui/lib/store.ts';
import { route } from '../../../src/ui/lib/router.ts';

// first-run.ts calls through rpc: answered here, never sent anywhere.
const calls: Array<{ method: string; params: unknown }> = [];
(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;
(rpc as unknown as { call: unknown }).call = async (method: string, params: unknown) => {
  calls.push({ method, params });
  return method === 'settings.update' ? settings.value : method === 'onboarding.start' ? { conversationId: 'cv_first' } : method === 'chats.get' ? null : { ok: true };
};
const { finishFirstRun, firstRunActive, goStep } = await import('../../../src/ui/onboarding/first-run.ts');
const root = path.resolve(import.meta.dirname, '..', '..', '..');

function agent(id: string, extra: Partial<Agent> = {}): Agent {
  return { id, name: id, mode: 'general', createdAt: 1, ...extra } as unknown as Agent;
}

function chat(id: string, createdAt: number, agentIds: Array<string | { id: string; left: true }>, extra: Partial<ConversationSummary> = {}): ConversationSummary {
  const members = [
    { memberId: 'human', kind: 'human' },
    ...agentIds.map((entry) => (typeof entry === 'string'
      ? { memberId: entry, kind: 'agent' }
      : { memberId: entry.id, kind: 'agent', leftAt: 5 })),
  ];
  return { id, title: id, createdAt, settings: {}, members, ...extra } as unknown as ConversationSummary;
}

test('the layer is active for the owner while the step is not done; a card writes its step with its choice', async () => {
  settings.value = { onboarding: { completed: false, step: 'ai' }, profile: { name: '', company: '' } } as unknown as Settings;
  session.value = { kind: 'owner', allowedMethods: [], capabilities: [] } as unknown as SessionInfo;
  assert.equal(firstRunActive(), true);
  session.value = { kind: 'device', allowedMethods: ['messages.send'], capabilities: ['chat'] } as unknown as SessionInfo;
  assert.equal(firstRunActive(), false, 'a phone shows Home');
  session.value = { kind: 'owner', allowedMethods: [], capabilities: [] } as unknown as SessionInfo;

  await goStep('about', { profile: { name: 'Ada' } });
  assert.deepEqual(calls.at(-1), { method: 'settings.update', params: { profile: { name: 'Ada' }, onboarding: { step: 'about' } } });
  settings.value = { ...settings.value!, onboarding: { completed: false, step: 'done' } };
  assert.equal(firstRunActive(), false, 'done: Home again');
});

test('Start calls onboarding.start without params and opens the Manager\'s chat', async () => {
  // The router writes the hash in a window: a small stand-in (as task-jump.test.ts).
  const hashes = ['#/home'];
  Object.assign(globalThis, {
    location: { get hash() { return hashes[hashes.length - 1]; } },
    history: {
      pushState: (_state: unknown, _title: string, hash: string) => { hashes.push(hash); },
      replaceState: (_state: unknown, _title: string, hash: string) => { hashes[hashes.length - 1] = hash; },
    },
  });
  calls.length = 0;
  await finishFirstRun();
  assert.deepEqual(calls.filter((call) => call.method === 'onboarding.start'), [{ method: 'onboarding.start', params: undefined }]);
  assert.deepEqual(route.value, { view: 'chat', id: 'cv_first' }, "the Manager's chat opens");
});

test('the AI card has no Skip and no dead end: Continue always goes on, and says when that is without AI', () => {
  const card = readFileSync(path.join(root, 'src/ui/onboarding/AiCard.tsx'), 'utf8');
  assert.match(card, /const without = continueWithoutAi\(models\.value, accounts\.value\)/);
  assert.match(card, /disabled=\{busy !== null\} onClick=\{\(\) => move\('next'\)\}>\{without \? CONTINUE_WITHOUT_AI : 'Continue'\}/);
  assert.doesNotMatch(card, /Skip/);
});
