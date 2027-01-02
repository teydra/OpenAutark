// Context.prompt(): the stable sections in reading order (Autark, Me, How I work, What we settled here) and
// their determinism, SYSTEM.md as the agent's own part (its "# How I work" in place of Autark's, no comment reaching the
// model), the live sections (time, chats, my notes within their cap, my quests – absolute times, no counters), the templates,
// and the shipped texts: the agent's own voice, each area once, their size.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import { promptKey } from '../../../src/runtime/agents/session-key.ts';
import type { SkillInfo } from '../../../src/shared/model/knowledge.ts';

const SKILL: SkillInfo = { name: 'remotion-video', description: 'Animate videos with Remotion. Use for motion graphics.', source: 'builtin', path: '/skills/remotion-video', modes: ['video'], updatedAt: 0 };
const HOW = '# How I work\nI am trusted here as a very capable colleague.';

function setup() {
  const f = fixture({ skills: [SKILL] });
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
  return { ...f, chat };
}

test('a secret value in SYSTEM.md never reaches the model: its handle stands in the prompt', () => {
  const f = setup();
  const { stable } = f.context.prompt({ agent: f.vid, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() });
  assert.ok(stable.includes('secret://') && !stable.includes('hunter2'));
});

test('an own "# How I work" in SYSTEM.md stands in place of Autark\'s, after who I am; an old standard comment stays in the file', () => {
  const f = setup();
  const own = f.org.add({ ...f.vid, instructions: '# How I work\nMy own way of working.\n\n## My role\nVideo editor.\n\n<!-- Autark standard: agent · 0123abcd\nThe standard text.\n-->' });
  const { stable } = f.context.prompt({ agent: own, mode: VIDEO_MODE, route: route() });
  assert.ok(stable.indexOf('# How I work\nMy own way of working.') > stable.indexOf('Video editor.'), 'who I am first, then how I work');
  assert.ok(!stable.includes(HOW) && !stable.includes('## Getting it done'), 'not both');
  assert.ok(!stable.includes('The standard text') && !stable.includes('<!--'));
  const bare = f.org.add({ ...f.vid, instructions: '' });
  const empty = f.context.prompt({ agent: bare, mode: VIDEO_MODE, route: route() }).stable;
  assert.ok(empty.includes('# Me\nI am Vic, Video editor.') && empty.includes(HOW), 'an empty SYSTEM.md still says who I am and how I work');
});

test('a resumed session starts fresh when who I am, an own "How I work" or the company page changed – not for Autark\'s texts', () => {
  const f = setup();
  const prompt = f.context.prompt({ agent: f.vid, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() });
  const changed = (name: string, field: 'text' | 'own' = 'text') => ({ ...prompt, stableSections: prompt.stableSections!.map((section) => (section.name === name ? { ...section, [field]: `${section[field] ?? section.text} More.` } : section)) });
  assert.notEqual(promptKey(prompt), promptKey(changed('me')), 'me');
  assert.notEqual(promptKey(prompt), promptKey(changed('how', 'own')), 'an own How I work, my kind or the mode');
  assert.notEqual(promptKey(prompt), promptKey({ ...prompt, stableSections: [...prompt.stableSections!, { name: 'company-page', text: '# What we settled here\nWe invoice on Fridays.' }] }));
  assert.equal(promptKey(prompt), promptKey(changed('identity')));
  assert.equal(promptKey(prompt), promptKey(changed('how')), 'Autark\'s How I work changed: it comes as lines');
});

test('stable prompt is deterministic; the live part carries the per-turn state', () => {
  const f = setup();
  const input = { agent: f.vid, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() };
  const first = f.context.prompt(input);
  f.clock.advance(3 * 3600_000);
  f.knowledge.memoryWrite({ folder: 'company/pinned', title: 'Brand color', text: 'Use #ff5500' });
  const second = f.context.prompt(input);
  assert.equal(second.stable, first.stable);
  assert.notEqual(second.volatile, first.volatile);
  assert.match(second.volatile, /# My notes\n[\s\S]*- Brand color: Use #ff5500 \(saved Sat 17 Oct\)/, 'a pinned note says the day it was saved, no age');
});
