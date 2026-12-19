// The ids of an agent's own texts: what agents read about agents.setText names exactly ids the app takes.
// Owns: these cases. Never: real data folders or models.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setAgentText } from '../../../src/runtime/texts/blocks.ts';
import { register } from '../../../src/runtime/rpc/handlers/texts.ts';

const agent = { id: 'agt_1', name: 'Vera' };
const services = { org: { get: () => agent, instructions: () => '', update: () => agent } } as never;

/** True when the app knows no own text of this id; what a known one needs beyond this stub does not matter here. */
function refused(id: string): boolean {
  try { setAgentText(services, agent.id, id, null); return false; } catch (error) { return /own texts are/.test(String(error)); }
}

test('the tool text and the skill offer agents only text ids the app takes (HUMAN.md is gone)', () => {
  assert.ok(refused('human') && refused('nonsense'), 'an unknown id is refused');
  let description = '';
  const add = (name: string, spec: { params: { description: string } }) => { if (name === 'agents.setText') description = spec.params.description; };
  register({ add } as never);
  const tool = /– id (.+?);/.exec(description)?.[1]?.split(/, | or /) ?? [];
  const skill = readFileSync(new URL('../../../resources/skills/system-prompt/SKILL.md', import.meta.url), 'utf8');
  const line = /`agents\.setText` \(`agentId`, `id`, `text`\): `id` is ([^;]+);/.exec(skill)?.[1] ?? '';
  const named = [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  assert.ok(tool.length >= 4 && named.length >= 4, `read ${tool.length} and ${named.length} ids`);
  for (const id of [...tool, ...named]) assert.equal(refused(id.replace('<topic>', 'money')), false, `${id} is offered but refused`);
});
