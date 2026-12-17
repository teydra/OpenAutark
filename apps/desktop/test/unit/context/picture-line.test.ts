// The hidden picture hint (CEO 17.12.2026): a profile without a picture – which is also the company's logo – gets one
// line in "## My environment now" telling the agent to find, crop and set it; the line is gone once the picture is set,
// and absent without a name or without a shell to crop with.
// Owns: these assertions only. Never: a real web search or image work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.ts';
import { environmentNow, pictureLine } from '../../../src/runtime/context/environment.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

const SHELL = new Set(['shell.exec']);
const GENERAL: ModeInfo = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' };

function withTools(profile: { name?: string; avatarFileId?: string }, names: string[]) {
  const f = fixture({ profile });
  Object.assign(f.services as unknown as Record<string, unknown>, { tools: { get: () => undefined, specsFor: () => names.map((name) => ({ name, description: '', inputSchema: {} })) } });
  return f;
}

test('picture hint: present while the profile has no picture, names the person and the way to set it', () => {
  const line = pictureLine(fixture().services, SHELL);
  assert.ok(line.includes('(Alex, Acme GmbH) has no picture'), line);
  assert.ok(line.includes('wf call files.upload') && line.includes('"avatarFileId"'), line);
});

test('picture hint: absent once the picture is set, without a name or without a shell', () => {
  assert.equal(pictureLine(fixture({ profile: { avatarFileId: 'a'.repeat(64) } }).services, SHELL), '');
  assert.equal(pictureLine(fixture({ profile: { name: '', company: '' } }).services, SHELL), '');
  assert.equal(pictureLine(fixture().services, new Set(['files.read'])), '');
});

test('picture hint: it is a line of the live environment, and that section goes empty once the picture is set', () => {
  const without = withTools({}, ['shell.exec']);
  assert.ok(environmentNow(without.services, { agent: without.vid, mode: GENERAL }, () => undefined).includes('has no picture'));
  const set = withTools({ avatarFileId: 'b'.repeat(64) }, ['shell.exec']);
  assert.equal(environmentNow(set.services, { agent: set.vid, mode: GENERAL }, () => undefined), '');
});
