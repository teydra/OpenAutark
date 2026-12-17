// Round 85 I+J: a hire keeps its template body and the standard's "What I have here" tail.
// I: whitespace-only agent-supplied instructions count as absent – the template's body is used.
// J: a "## What I have here" line inside a fenced code block is an example, not a section; a real one still wins.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentTemplate } from '../../../src/shared/model/org.ts';
import { hiredAgent, type HireFacts } from '../../../src/runtime/org/hire.ts';

const template = { key: 'writer', role: 'Writer', mode: 'general', skills: [], instructions: 'Check sources.' } as unknown as AgentTemplate;
const facts: HireFacts = {
  template: () => template,
  checkRoom: () => {},
  requireActive: (id) => ({ id }) as never,
  now: () => 1,
  newId: () => 'kim',
  nameTaken: () => false,
  uniqueName: (name) => name,
  space: () => undefined,
  spaceForKind: () => undefined,
  systemMd: () => '# How I work\nStandard.\n## My role\nWriter.\n## What I have here\nUse our style guide.',
};

const hire = (instructions: string): string => hiredAgent({ name: 'Kim', createdBy: 'lead', template: 'writer', instructions }, facts).instructions;

test('I: whitespace-only instructions keep the template body', () => {
  for (const blank of ['   ', '\n\t \n']) {
    const text = hire(blank);
    assert.ok(text.includes('Check sources.'), JSON.stringify(blank));
    assert.ok(text.includes('Use our style guide.'), JSON.stringify(blank));
  }
});

test('J: a heading inside a code fence does not stand for the own "What I have here"', () => {
  for (const fence of ['```', '~~~']) {
    const text = hire(`Explain this sample:\n${fence}md\n## What I have here\n${fence}`);
    assert.ok(text.includes('Check sources.'), fence);
    assert.ok(text.includes('Use our style guide.'), fence);
  }
});

test('J: a real own "What I have here" still replaces the standard one', () => {
  const text = hire('## What I have here\nOwn notes.');
  assert.ok(text.includes('Own notes.'));
  assert.ok(!text.includes('Use our style guide.'));
  const after = hire('Sample:\n```md\n## What I have here\n```\n\n## What I have here\nOwn notes.');
  assert.ok(after.includes('Own notes.'));
  assert.ok(!after.includes('Use our style guide.'));
});
