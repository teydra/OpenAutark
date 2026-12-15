// 15.12.2026 (owner: "keine Modellwahl mehr … nicht im Chat"): a chat has no model picker. The model is the agent's own
// (its profile: modelPolicy.pin); the AI changes it itself (model.set, a part's model field). This file owns the checks
// that nothing of the old per-chat choice is left: the UI, the RPC surface and the chat's settings.
// (A chat run on the agent's own model: routing/chat-run-model.test.ts.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agent } from '../chat/harness.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { OWNER, TestClient, rpcFixture } from './s1-helpers.ts';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');
const read = (file: string) => readFileSync(path.join(src, file), 'utf8');

function setup() {
  const f = rpcFixture();
  f.org.add(agent('ag_ava', 'Ava'));
  return { ...f, owner: new TestClient(f.server, OWNER) };
}

test('the composer has no model picker: no chip, no /model command, no effort or temperature rows', () => {
  assert.equal(existsSync(path.join(src, 'ui/chat/composer/ModelChip.tsx')), false);
  assert.equal(existsSync(path.join(src, 'ui/lib/model-picker.ts')), false);
  const composer = read('ui/chat/Composer.tsx');
  assert.doesNotMatch(composer, /ModelChip|openModelMenu|modelSignal/);
  assert.doesNotMatch(read('ui/chat/composer/slash.ts'), /openModelMenu|name: 'model'|case 'model'/);
  assert.doesNotMatch(read('ui/styles/composer.css'), /temperature-row|effort-row|model-entry/);
  // nothing in the chat views names a chat's model choice either
  for (const file of readdirSync(path.join(src, 'ui/chat')).filter((name) => /\.tsx?$/.test(name))) {
    assert.doesNotMatch(read(`ui/chat/${file}`), /modelHint|ModelTag|ModelChip/, file);
  }
});

test('a chat carries no model choice: chats.update refuses the old settings, messages.send the old fields', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  for (const settings of [{ models: { ag_ava: 'x:y' } }, { efforts: { ag_ava: 'low' } }, { modelHints: { ag_ava: 'x:y' } }, { temperatures: { ag_ava: 0.2 } }]) {
    assert.equal((await f.owner.request('chats.update', { id: chat.id, settings })).error?.code, 'bad_request', JSON.stringify(settings));
  }
  for (const extra of [{ model: 'x:y' }, { effort: 'low' }, { pin: true }]) {
    assert.equal((await f.owner.request('messages.send', { conversationId: chat.id, body: 'Hi', ...extra })).error?.code, 'bad_request', JSON.stringify(extra));
  }
  const line = await f.owner.call<Message>('messages.send', { conversationId: chat.id, body: 'Hi' });
  assert.equal('modelHint' in line.meta, false);
  assert.deepEqual(Object.keys(f.chats.get(chat.id)!.settings).filter((key) => /model|effort|temperature|suggest/i.test(key)), []);
});

test('the agent\'s own model is still settable (profile) – models.setPolicy takes an agent or the global scope, no chat', () => {
  assert.match(read('shared/api/methods-providers.ts'), /'models\.setPolicy'[^\n]*agentId\?: string; policy: ModelPolicy/);
  assert.doesNotMatch(read('shared/api/methods-providers.ts'), /'models\.setPolicy'[^\n]*conversationId/);
  assert.doesNotMatch(read('runtime/routing/policies.ts'), /conversationId|chatChoice/);
  assert.match(read('ui/team/AgentModelPicker.tsx'), /models\.setPolicy/);
});