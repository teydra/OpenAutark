// The hidden picture hint (CEO 17.12.2026: one picture per person, one logo per company): while the person has no picture
// or the company no logo, one line in "## My environment now" names exactly what is missing and how to set it; it is
// gone once both are set, and absent without a shell to crop with.
// Owns: these assertions only. Never: a real web search or image work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.ts';
import { environmentNow, pictureLine } from '../../../src/runtime/context/environment.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

const SHELL = new Set(['shell.exec']);
const GENERAL: ModeInfo = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' };
const FILE = 'a'.repeat(64);

function withTools(profile: { avatarFileId?: string; logoFileId?: string }, names: string[]) {
  const f = fixture({ profile });
  Object.assign(f.services as unknown as Record<string, unknown>, { tools: { get: () => undefined, specsFor: () => names.map((name) => ({ name, description: '', inputSchema: {} })) } });
  return f;
}

test('picture hint: both missing – one line names the person\'s photo and the company\'s logo, each with its key', () => {
  const line = pictureLine(fixture().services, SHELL);
  assert.ok(line.startsWith('Missing: a photo of Alex (set as "avatarFileId") and the logo of Acme GmbH (set as "logoFileId").'), line);
  assert.ok(line.includes('wf call files.upload') && line.includes('wf call settings.update'), line);
});

test('picture hint: only what is missing is named', () => {
  const logoOnly = pictureLine(fixture({ profile: { avatarFileId: FILE } }).services, SHELL);
  assert.ok(logoOnly.startsWith('Missing: the logo of Acme GmbH') && !logoOnly.includes('photo of'), logoOnly);
  const photoOnly = pictureLine(fixture({ profile: { logoFileId: FILE } }).services, SHELL);
  assert.ok(photoOnly.startsWith('Missing: a photo of Alex') && !photoOnly.includes('logo of'), photoOnly);
  assert.ok(pictureLine(fixture({ profile: { company: '' } }).services, SHELL).startsWith('Missing: a photo of Alex (set as "avatarFileId").'), 'no company name: no logo asked');
});

test('picture hint: absent once both are set, without names or without a shell', () => {
  assert.equal(pictureLine(fixture({ profile: { avatarFileId: FILE, logoFileId: FILE } }).services, SHELL), '');
  assert.equal(pictureLine(fixture({ profile: { name: '', company: '' } }).services, SHELL), '');
  assert.equal(pictureLine(fixture().services, new Set(['files.read'])), '');
});

test('picture hint: it is a line of the live environment, and that section goes empty once both are set', () => {
  const without = withTools({}, ['shell.exec']);
  assert.ok(environmentNow(without.services, { agent: without.vid, mode: GENERAL }, () => undefined).includes('Missing: a photo of Alex'));
  const set = withTools({ avatarFileId: FILE, logoFileId: FILE }, ['shell.exec']);
  assert.equal(environmentNow(set.services, { agent: set.vid, mode: GENERAL }, () => undefined), '');
});
