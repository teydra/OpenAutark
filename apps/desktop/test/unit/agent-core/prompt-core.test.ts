// The stable prompt takes the agent's SYSTEM.md (org.instructions – the agent core's file) under "# Me" and the live
// catalogue names the agent's main skills; changing a skill never changes the stable prompt.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, route } from '../context/fixture.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { SkillInfo } from '../../../src/shared/model/knowledge.ts';
const indexed: SkillInfo = { name: 'remotion-video', description: 'Render videos with Remotion.', source: 'builtin', path: '/y', modes: [], updatedAt: 0 };

test('without an agent core, or when it fails, the instructions stand and no main skills appear', () => {
  const f = fixture({ skills: [indexed] });
  const plain = f.context.prompt({ agent: f.vid, mode: GENERAL_MODE, route: route() }).stable;
  assert.ok(plain.includes('# Me\n') && plain.includes('Prefer short cuts.'));
  assert.ok(!plain.includes('My main skills'));
  Object.assign(f.services, { agentCore: { mainSkills: () => { throw new Error('disk'); } } });
  const failing = f.context.prompt({ agent: f.vid, mode: GENERAL_MODE, route: route() }).stable;
  assert.ok(failing.includes('# Me\n') && failing.includes('Prefer short cuts.'));
  assert.ok(failing.includes('secret://sec_pw'), 'the instructions are still redacted');
  assert.ok(!failing.includes('My main skills'));
});
