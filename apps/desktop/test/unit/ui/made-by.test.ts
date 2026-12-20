// b4 G1 (person: "Mit welchen KI-Modellen wurden diese Anfragen gemacht?"): an agent's message says, visibly beside its
// time, the model its turn really ran on (meta.model from turn-finish.ts), its title the full name and effort.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { madeBy } from '../../../src/ui/chat/live-text.ts';

test('the model that made a message, short beside the time and whole in its title', () => {
  const made = madeBy({ model: 'Claude Opus 5.5', effort: 'high' });
  assert.ok(made);
  assert.equal(made.title, 'Made by Claude Opus 5.5 · High');
  assert.ok(made.text.length > 0 && made.text.length <= 'Claude Opus 5.5'.length);
  assert.equal(madeBy({ model: 'GPT-6-Luna' })?.title, 'Made by GPT-6-Luna');
});

test('a message no model made shows nothing', () => {
  assert.equal(madeBy({}), undefined);
  assert.equal(madeBy({ model: '  ' }), undefined);
  assert.equal(madeBy({ model: 42 }), undefined);
});

test("the chat shows it on others' messages, not in a hover only", () => {
  const source = readFileSync(new URL('../../../src/ui/chat/MessageItem.tsx', import.meta.url), 'utf8');
  assert.match(source, /props\.own \? undefined : madeBy\(message\.meta\)/);
  assert.match(source, /<span class="message-model" title=\{made\.title\}>\{made\.text\}<\/span>/);
});
