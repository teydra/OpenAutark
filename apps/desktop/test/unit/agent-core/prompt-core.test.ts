// The stable prompt takes the agent's SYSTEM.md (org.instructions – the agent core's file) under "# Me" and the live
// catalogue names the agent's main skills; changing a skill never changes the stable prompt.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, route } from '../context/fixture.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { SkillInfo } from '../../../src/shared/model/knowledge.ts';

const main: SkillInfo = { name: 'cut-style', description: 'How we cut: tight, no fades.', source: 'agent', ownerAgentId: 'ag_vid', path: '/x', modes: [], updatedAt: 0, main: true };
const indexed: SkillInfo = { name: 'remotion-video', description: 'Render videos with Remotion.', source: 'builtin', path: '/y', modes: [], updatedAt: 0 };

test('SYSTEM.md under "# Me"; main skills are live, not part of the stable prompt', () => {
  const f = fixture({ skills: [indexed] });
  const vid = f.org.add({ ...f.vid, instructions: 'From SYSTEM.md: keep cuts short.' });
  const prompt = () => f.context.prompt({ agent: vid, mode: GENERAL_MODE, route: route() });
  const before = prompt();
  Object.assign(f.services, { agentCore: { mainSkills: () => [main] } });
  const { stable, volatile } = prompt();
  assert.equal(stable, before.stable);
  assert.doesNotMatch(stable, /cut-style/);
  assert.match(volatile, /# My skills\n[\s\S]*My main skills: cut-style\./);
  const at = ['# Me\n', 'From SYSTEM.md: keep cuts short.', '# How I work\n'].map((part) => stable.indexOf(part));
  assert.ok(at.every((index) => index >= 0), stable.slice(0, 1600));
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'in this order');
  assert.ok(!stable.includes('Prefer short cuts'), 'only what SYSTEM.md says now');
  assert.ok(!stable.includes('remotion-video'), 'every other skill is found when needed');
});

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
