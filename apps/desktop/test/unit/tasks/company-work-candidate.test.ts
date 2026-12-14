import assert from 'node:assert/strict';
import { test } from 'node:test';
import { companyWorkCandidate as copy } from '../../../src/runtime/context/company-work-candidate.ts';

test('company work stays with AI and only personal actions go to people', () => {
  assert.match(copy.standard, /Keep company work with the AI/);
  for (const text of [copy.standard, copy.add]) {
    assert.match(text, /they alone can take/);
    assert.match(text, /verb.*one line.*at most 60 characters/);
    assert.match(text, /Explain why in chat/);
  }
});

test('external deadlines and one outcome per finished row', () => {
  assert.match(copy.standard, /external commitment.*deadline.*one-line result/);
  assert.ok(copy.standard.includes(copy.at));
  assert.match(copy.at, /Omit "at" for AI work and quests/);
  assert.match(copy.at, /Only an external commitment.*notes with its source.*exact due time.*just the date/);
  assert.match(copy.result, /outcome in one line.*without repeating its steps/);
});
