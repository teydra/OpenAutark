// B-059 (#25): learning must not churn the stable prompt. Since 19.12.2026 the skills index is not in it at all (skills are
// found when needed, the main ones named under "# Me"), so a new or retired skill leaves the stable text byte-identical and
// the native session key stays. Owns: these assertions only. Never: real models, network or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import type { SkillInfo } from '../../../src/shared/model/knowledge.ts';

const skill = (name: string): SkillInfo => ({ name, description: `${name} – how and when.`, source: 'agent', ownerAgentId: 'ag_vid', path: `/skills/${name}`, modes: [], updatedAt: 0 });

test('a new or retired skill leaves the stable prompt byte-identical', () => {
  const index: SkillInfo[] = [skill('cut-trailer')];
  const f = fixture({ skills: index });
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
  const stable = () => f.context.prompt({ agent: f.vid, conversationId: chat.id, mode: VIDEO_MODE, route: route() }).stable;
  const before = stable();
  assert.ok(!before.includes('## Skills') && !before.includes('cut-trailer'), before);
  index.push(skill('export-preset'), skill('upload-youtube'));
  assert.equal(stable(), before, 'two more skills, the same stable text');
  index.length = 0;
  assert.equal(stable(), before, 'no skill at all, the same stable text');
});
