// 2.1.62 (20.12.2026, owner: every login's usage in that login's own colour, for every kind of plan): each plan kind
// has a colour of its own – the rail's badge and the bars in Settings › Models both take it from lib/plan-ink.ts – and
// every class it can return is drawn in shell.css from a token every theme defines. 2.1.118: several logins of one kind each
// have their own, the first the kind's.
// Owns: these assertions. Never: measures contrast or distance (styles/login-colours.test.ts does).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planInk, TONES } from '../../../src/ui/lib/plan-ink.ts';

const STYLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/styles');
const PLANS = ['claude', 'codex', 'gemini-cli', 'antigravity', 'copilot', 'kimi-cli', 'grok-cli'];

test('every plan kind has a colour of its own', () => {
  const inks = PLANS.map((plan) => planInk(plan));
  assert.equal(new Set(inks).size, PLANS.length, inks.join(' '));
  assert.equal(planInk('claude'), 'ink-claude');
  assert.equal(planInk('codex'), 'ink-codex');
});

test('further logins of one plan each have a colour of their own, the first keeps the kind\'s', () => {
  for (const plan of ['claude', 'codex']) {
    const inks = [0, 1, 2, 3, 4, 5].map((tone) => planInk(plan, tone));
    assert.equal(new Set(inks).size, 6, inks.join(' '));
    assert.equal(inks[0], planInk(plan), 'one login looks as before');
    assert.equal(planInk(plan, 6), inks[0], 'past the last one it starts over');
  }
  assert.equal(planInk('copilot', 1), planInk('copilot'), 'one sign-in per PC: one colour');
  assert.equal(planInk('some-new-cli', 3), planInk('some-new-cli'));
});

test("a maker's key shares its plan's colour", () => {
  assert.equal(planInk('anthropic'), planInk('claude'));
  assert.equal(planInk('openai'), planInk('codex'));
  assert.equal(planInk('google'), planInk('gemini-cli'));
  assert.equal(planInk('xai'), planInk('grok-cli'));
});

test('a provider named nowhere keeps one palette colour', () => {
  assert.match(planInk('some-new-cli'), /^ink-other-[0-4]$/);
  assert.equal(planInk('some-new-cli'), planInk('some-new-cli'));
});

test('every colour class is drawn from a token of every theme', () => {
  const shell = readFileSync(path.join(STYLES, 'shell.css'), 'utf8');
  const tokens = readFileSync(path.join(STYLES, 'tokens.css'), 'utf8');
  const ids = [...PLANS, 'anthropic', 'openai', 'google', 'xai', 'openrouter', 'deepseek', 'groq', 'ollama', 'a', 'ab', 'abc', 'abcd', 'abcde'];
  const inks = ids.flatMap((id) => Array.from({ length: Math.max(1, ...Object.values(TONES)) }, (_, tone) => planInk(id, tone)));
  for (const ink of new Set(inks)) {
    const rule = new RegExp(`\\.${ink} \\{ --plan: var\\(--provider-([a-z0-9-]+)\\); --plan-bar: var\\(--provider-([a-z0-9-]+)\\); \\}`).exec(shell);
    assert.ok(rule, `shell.css draws .${ink}`);
    for (const token of [rule[1], rule[2]]) {
      // base :root, explicit dark and system dark (the Light theme falls back to base)
      const defined = tokens.match(new RegExp(`--provider-${token}:`, 'g'))?.length ?? 0;
      assert.ok(defined >= 3, `--provider-${token} in every theme (${defined})`);
    }
  }
});
