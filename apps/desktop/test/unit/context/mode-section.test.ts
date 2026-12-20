// The text of a mode a person made (context/company-page.ts modeSection): its instructions without their own heading, else
// its description, and nothing at all for a mode whose file holds only its heading – the prompt never carries an empty
// "## Mode:" heading. A mode of Autark's adds no text: its tools and its model are its effect.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import { modeSection } from '../../../src/runtime/context/company-page.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

const BARE: ModeInfo = { ...VIDEO_MODE, source: 'user', key: 'bare', name: 'Bare', description: '  ', instructions: '# Bare mode\n\n' };

test('S2 fix: a mode whose file has only a heading shows nothing in the prompt; its description or body stands under the heading', () => {
  assert.equal(modeSection(BARE), '', 'only a heading: no mode part');
  assert.equal(modeSection({ ...BARE, description: 'Plain work.' }), '## Mode: Bare\nPlain work.');
  assert.equal(modeSection({ ...BARE, instructions: '# Bare mode\r\n\r\nKeep it plain.' }), '## Mode: Bare\nKeep it plain.');

  const f = fixture();
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
  const prompt = f.context.prompt({ agent: f.vid, conversationId: chat.id, mode: BARE, route: route() });
  assert.ok(!prompt.stable.includes('## Mode:'), 'the stable prompt has no empty mode heading');
  const made = f.context.prompt({ agent: f.vid, conversationId: chat.id, mode: { ...BARE, description: 'Plain work.' }, route: route() });
  assert.ok(made.stable.includes('# What we settled here\n## Mode: Bare\nPlain work.'), made.stable.slice(-400));
  assert.equal(modeSection({ ...VIDEO_MODE, source: 'builtin' } as ModeInfo), '', 'a shipped mode adds no text');
});

test('only a heading that repeats the mode title is dropped: an instruction written as the first heading reaches the prompt', () => {
  const body = (instructions: string) => modeSection({ ...BARE, key: 'writing', name: 'Editorial', instructions }).replace('## Mode: Editorial\n', '');
  for (const title of ['# Editorial mode', '# Editorial', '# Writing mode', '#  writing MODE  ']) {
    assert.equal(body(`${title}\n\nUse the house style.`), 'Use the house style.', title);
  }
  for (const rule of ['# Never send drafts to clients', '# Writing mode for clients', '## Editorial mode', '#Editorial']) {
    assert.equal(body(`${rule}\nUse the house style.`), `${rule}\nUse the house style.`, rule);
  }
  assert.equal(body('# Never send drafts to clients'), '# Never send drafts to clients', 'a single line is an instruction too');
});
