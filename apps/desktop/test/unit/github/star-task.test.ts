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