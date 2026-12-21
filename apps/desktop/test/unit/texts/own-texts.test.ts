// The ids of an agent's own texts: what agents read about agents.setText names exactly ids the app takes.
// Owns: these cases. Never: real data folders or models.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setAgentText } from '../../../src/runtime/texts/blocks.ts';
import { register } from '../../../src/runtime/rpc/handlers/texts.ts';

const agent = { id: 'agt_1', name: 'Vera' };
const services = { org: { get: () => agent, instructions: () => '', update: () => agent } } as never;

/** The app's refusal when it knows no own text of this id ('' when it takes it); what a known one needs beyond this stub does not matter here. */
function refusal(id: string): string {
  try { setAgentText(services, agent.id, id, null); return ''; } catch (error) { return /own texts are/.test(String(error)) ? String(error) : ''; }
}

test('the tool text and the skill offer agents only text ids the app takes (HUMAN.md is gone)', () => {
  assert.ok(refusal('human') && refusal('nonsense'), 'an unknown id is refused');
  const taken = /own texts are (.+?)\./.exec(refusal('nonsense'))?.[1]?.split(/, | and /) ?? [];
  let description = '';
  const add = (name: string, spec: { params: { description: string } }) => { if (name === 'agents.setText') description = spec.params.description; };
  register({ add } as never);
  const offered = /– id (.+?);/.exec(description)?.[1] ?? '';
  assert.ok(taken.length >= 4, `the app takes ${taken.join(', ')}`);
  for (const id of taken) assert.equal(refusal(id.replace('<topic>', 'money')), '', `${id}: the app takes it`);
  for (const id of taken) assert.ok(new RegExp(`(?<![\\w/])${id.replace(/[/<>]/g, '\\$&')}(?![\\w/])`).test(offered), `${id} is named in the tool text: ${offered}`);
  assert.doesNotMatch(description, /\bhuman\b|HUMAN\.md/, 'the tool text offers no HUMAN.md');
  const skill = readFileSync(new URL('../../../resources/skills/team/system-md.md', import.meta.url), 'utf8'); // system-prompt is the page team/system-md since 2.1.89
  const named = [...skill.matchAll(/`agents\.setText` \([^)]*`id: "([^"]+)"/g)].map((match) => match[1]!);
  assert.ok(named.length >= 1, 'the skill names the id it changes');
  for (const id of named) assert.equal(refusal(id), '', `${id} is offered in the skill but refused`);
  assert.doesNotMatch(skill, /`human`|HUMAN\.md/, 'the skill offers no HUMAN.md');
});
