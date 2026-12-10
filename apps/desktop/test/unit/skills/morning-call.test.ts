// Feature "Morning call" (Stanislaus 10.12.2026: new abilities users notice – "Sachen wie… dieses Anrufen"): the shipped
// skill morning-call teaches the Manager to set up a daily call from one sentence and to ring with a short briefing.
// The machinery is there (tasks.remind repeat, chat.call, calendar.list); these tests hold the skill to it, so a renamed
// tool or a shorter `say` limit breaks here instead of in a person's morning.
// Owns: these assertions only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseFrontMatter } from '../../../src/runtime/skills/frontmatter.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { specFromWhen } from '../../../src/runtime/schedules/when.ts';
import { RESOURCES } from '../store/helpers.ts';

const { data, body } = parseFrontMatter(readFileSync(path.join(RESOURCES, 'skills', 'morning-call', 'SKILL.md'), 'utf8'));
const tools = new Map(builtinTools().map((tool) => [tool.name, tool]));
const schemaOf = (name: string) => tools.get(name)?.inputSchema as { properties: Record<string, { maxLength?: number }> } | undefined;

test('morning-call: found by the words a person uses, in the modes that lead the person\'s day', () => {
  const description = String(data.description);
  for (const words of ['morning call', 'ruf mich jeden Morgen', 'Morgen-Anruf', 'briefing']) assert.ok(description.toLowerCase().includes(words.toLowerCase()), words);
  const modes = (data.metadata as { modes?: string[] } | undefined)?.modes ?? [];
  assert.deepEqual([...modes].sort(), ['general', 'manager', 'secretary']);
});

test('morning-call: every tool it names exists, and the briefing fits chat.call say', () => {
  for (const name of ['tasks.remind', 'chat.call', 'calendar.list', 'tasks.list']) assert.ok(tools.has(name), `${name} is a built-in tool`);
  const say = schemaOf('chat.call')?.properties.say?.maxLength;
  assert.equal(typeof say, 'number');
  const limit = /at most (\d+) characters/.exec(body)?.[1];
  assert.ok(limit && Number(limit) <= say!, `skill limit ${limit} ≤ chat.call say ${say}`);
  assert.match(body, /chat\.call \{"to": "human", "why": "Morning call"/);
});

test('morning-call: the repeat it sets up is one the scheduler takes – 07:30 on weekdays', () => {
  const json = /`tasks\.remind` with `repeat: (\{[^`]*\})`/.exec(body)?.[1];
  assert.ok(json, 'the skill shows the repeat it sets');
  const repeat = JSON.parse(json!) as { times: string[]; days: string[] };
  assert.deepEqual(repeat.times, ['07:30']);
  assert.deepEqual(repeat.days, ['mon', 'tue', 'wed', 'thu', 'fri']);
  const spec = specFromWhen({ repeat }, Date.UTC(2026, 11, 10, 11, 0), 'Europe/Vienna');
  assert.notEqual(typeof spec, 'string', `the scheduler refuses it: ${String(spec)}`);
});

test('morning-call: quiet when nothing is new, one line instead of a second ring, says back before it acts', () => {
  assert.match(body, /Nothing new this\s+morning – have a good day/);
  assert.match(body, /No answer or declined[\s\S]*no second\s+ring/);
  assert.match(body, /say back in one\s+sentence what I will do/);
  assert.match(body, /Feiertag/);
});
