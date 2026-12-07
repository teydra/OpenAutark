// Owner 07.12.2026 ("ein Feld im AI-Teil … es sollte praktisch im Prompt stehen"): the company's own lines on how agents
// work (Settings › AI, settings.json `ai.how`) stand under "# How I work" in every agent's prompt and add to the standard;
// empty = only the standard. The store keeps the text with its line breaks and refuses one that is too long.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import { companyHow } from '../../../src/runtime/context/prompt-stable.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { aiOf, MAX_AI_HOW } from '../../../src/shared/model/system.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';

const LINES = 'Opus leads; parts go to Codex while its week has quota.\nEvery invoice total is checked twice.';

function withHow(services: RuntimeServices, how: string | undefined): void {
  const settings = services.settings as { get: () => unknown };
  const before = settings.get.bind(settings);
  settings.get = () => ({ ...(before() as object), ...(how === undefined ? {} : { ai: { how } }) });
}

test('the company\'s own lines stand under How I work in the SYSTEM.md section, before My environment', () => {
  const f = fixture();
  withHow(f.services, `  ${LINES}  `);
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
  const { stable } = f.context.prompt({ agent: f.vid, conversationId: chat.id, mode: VIDEO_MODE, route: route() });
  const at = stable.indexOf(`## How we work here (Alex, Settings › AI)\n${LINES}`);
  assert.ok(at > stable.indexOf('# My SYSTEM.md'), 'inside my standing text, trimmed');
  assert.ok(at > stable.indexOf('## Parts of me'), 'after the standard');
  assert.ok(at < stable.indexOf('## My environment'), 'before the environment');
});

test('no own lines: no section, the standard alone', () => {
  for (const how of [undefined, '', '   ']) {
    const f = fixture();
    withHow(f.services, how);
    assert.equal(companyHow(f.services, 'Alex'), '');
    const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
    assert.ok(!f.context.prompt({ agent: f.vid, conversationId: chat.id, mode: VIDEO_MODE, route: route() }).stable.includes('## How we work here'));
  }
});

test('settings keep ai.how with its line breaks next to ai.language and refuse a text that is too long', () => {
  const settings = new SettingsStore({ db: memoryDb(), bus: recordingBus().bus, clock: clock(), env: { locale: 'de-DE', timezone: 'Europe/Berlin' } });
  assert.equal(aiOf(settings.get()).how, '');
  settings.update({ ai: { language: 'english' } });
  const saved = settings.update({ ai: { how: LINES } });
  assert.deepEqual(aiOf(saved), { language: 'english', how: LINES }, 'one key changes, the other stays');
  assert.throws(() => settings.update({ ai: { how: 'x'.repeat(MAX_AI_HOW + 1) } }), /ai\.how/);
  assert.throws(() => settings.update({ ai: { how: 'a\u0007b' } }), /ai\.how/);
  assert.equal(aiOf(settings.update({ ai: { how: '' } })).how, '', 'cleared');
});
