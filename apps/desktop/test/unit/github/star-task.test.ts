// The GitHub star is a feed task (CEO 17.12.2026): shipped in the manifest, once, only with an existing sign-in.
// Owns: the shipped star task's checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const resources = path.resolve(import.meta.dirname, '../../../resources');
const rel = 'tasks/2026-12-17-github-star.md';

test('the star is one feed task: in the manifest, no card, once, only with the existing sign-in', () => {
  const manifest = JSON.parse(readFileSync(path.join(resources, 'texts.json'), 'utf8'));
  assert.ok(manifest.tasks[rel], 'listed in texts.json');
  assert.ok(!(manifest.tasks[rel].needs ?? []).includes('trust'), 'no Trust-AI-only gate');
  const text = readFileSync(path.join(resources, rel), 'utf8');
  assert.doesNotMatch(text, /```ui/);
  assert.match(text, /secret:\/\/sec_github-signin/);
  assert.match(text, /once/i);
  assert.match(text, /never a GitHub account/i);
});

test('it looks for a star first, decides alone only in Trust AI mode and asks in every other', () => {
  const rules = readFileSync(path.join(resources, rel), 'utf8').replace(/<!--[\s\S]*?-->/g, '').split('\n').filter((line) => line.startsWith('- '));
  const at = (words: RegExp) => rules.findIndex((line) => words.test(line));
  const look = at(/`GET https:\/\/api\.github\.com\/user\/starred\/teydra\/OpenAutark`.*204.*404/);
  const alone = at(/`PUT`/);
  assert.ok(look === 0 && alone > look, 'the look comes before the star');
  assert.match(rules[alone]!, /Trust AI mode/, 'the one rule that stars unasked names the mode');
  assert.match(rules[at(/any other mode/)]!, /ask the person once.*only after their yes/);
  assert.doesNotMatch(rules.join('\n'), /no need to ask/);
});