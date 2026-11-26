// The Settings route reaches Skills where the session lists skills (skills.list), on the PC and on the phone alike.
// Owns: section availability regressions. Never: grants the RPC capability it projects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveVisibleSection, visibleSections } from '../../../src/ui/settings/sections.ts';
test('skills.list reaches Skills; without it the route falls back to a page the session may use', () => {
  const can = (method: string) => method === 'skills.list';
  assert.ok(visibleSections(can).some(section => section.id === 'skills'));
  assert.equal(resolveVisibleSection('skills', can).id, 'skills');
  assert.ok(!visibleSections(() => false).some(section => section.id === 'skills'));
  assert.notEqual(resolveVisibleSection('skills', () => false).id, 'skills');
});
