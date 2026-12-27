// One provider, one colour (26.12.2026, owner; it replaces 2.1.118's colour per login): every plan of a provider takes the
// same – the rail's badge and the bars in Settings › Models both ask lib/plan-ink.ts – and the plans' names tell them apart.
// 2.1.62: every provider has a colour of its own, and every class it can return is drawn in shell.css from a token every
// theme defines.
// Owns: these assertions. Never: measures contrast or distance (styles/login-colours.test.ts does), or numbers look-alike
// names (quota-rail.test.ts does).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { usageSummaries } from '../../../src/runtime/accounts/monitor.ts';
import type { Account, ProviderId } from '../../../src/shared/model/providers.ts';
import { planInk } from '../../../src/ui/lib/plan-ink.ts';

const STYLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/styles');
const PLANS = ['claude', 'codex', 'gemini-cli', 'antigravity', 'copilot', 'kimi-cli', 'grok-cli'];

test('every provider has a colour of its own', () => {
  const inks = PLANS.map((plan) => planInk(plan));
  assert.equal(new Set(inks).size, PLANS.length, inks.join(' '));
  assert.equal(planInk('claude'), 'ink-claude');
  assert.equal(planInk('codex'), 'ink-codex');
});

test('several plans of one provider have one colour, and their names tell them apart', () => {
  const plan = (id: string, provider: ProviderId, email: string): Account => ({ id, provider, label: provider === 'codex' ? 'Codex' : 'Claude Code', email, auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0 });
  const list = usageSummaries([plan('acc_a', 'claude', 'studio@example.org'), plan('acc_b', 'claude', 'atelier@example.org'), plan('acc_c', 'codex', 'labor@example.org')], 0);
  assert.deepEqual(list.map((entry) => planInk(entry.provider)), ['ink-claude', 'ink-claude', 'ink-codex']);
  assert.deepEqual(list.map((entry) => entry.name), ['studio', 'atelier', 'labor']);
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
  for (const ink of new Set(ids.map(planInk))) {
    const rule = new RegExp(`\\.${ink} \\{ --plan: var\\(--provider-([a-z0-9-]+)\\); --plan-bar: var\\(--provider-([a-z0-9-]+)\\); \\}`).exec(shell);
    assert.ok(rule, `shell.css draws .${ink}`);
    for (const token of [rule[1], rule[2]]) {
      // base :root, explicit dark and system dark (the Light theme falls back to base)
      const defined = tokens.match(new RegExp(`--provider-${token}:`, 'g'))?.length ?? 0;
      assert.ok(defined >= 3, `--provider-${token} in every theme (${defined})`);
    }
  }
});
