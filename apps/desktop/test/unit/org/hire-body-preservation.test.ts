// Round 85 I+J: a hire loses no text. I: whitespace-only agent-supplied instructions count as absent – the template's body is
// used. J: a heading inside a fenced code block is an example, not a section; a real "## What I have here" the one who hires
// wrote stands in the new SYSTEM.md. Owns: these assertions only.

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
  systemMd: ({ name, role, job }) => `# Me\nI am ${name}, ${role}.${job ? `\nMy job: ${job}` : ''}`, // as resources/prompts/system.md
};

const hire = (instructions: string): string => hiredAgent({ name: 'Kim', createdBy: 'lead', template: 'writer', instructions }, facts).instructions;

test('I: whitespace-only instructions keep the template body', () => {
  for (const blank of ['   ', '\n\t \n']) {
    const text = hire(blank);
    assert.ok(text.startsWith('# Me\nI am Kim, Writer.'), text);
    assert.ok(text.includes('Check sources.'), JSON.stringify(blank));
  }
});

test('J: a heading inside a code fence is an example: the template body stays beside it', () => {
  for (const fence of ['```', '~~~']) {
    const sample = `${fence}md\n## What I have here\n${fence}`;
    const text = hire(`Explain this sample:\n${sample}`);
    assert.ok(text.includes('Check sources.') && text.includes(sample), text);
  }
});

test('J: a real own "What I have here" stands in the new file, also after a fenced one', () => {
  for (const own of ['## What I have here\nOwn notes.', 'Sample:\n```md\n## What I have here\n```\n\n## What I have here\nOwn notes.']) {
    const text = hire(own);
    assert.ok(text.includes('## What I have here\nOwn notes.'), text);
  }
});
