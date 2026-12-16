// "What <the person> and I agreed" (owner 19.11.2026): the texts are files or defaults, secrets redacted. "My environment
// now" names the engines connected in the Autark system (signed-in accounts that run turns, by provider), "## Now" the one
// this turn runs in; the stable part says the agent lives in the Autark system.
// Owns: these assertions only.

import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import { enginesLine } from '../../../src/runtime/context/environment.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

const account = (id: string, provider: Account['provider'], state: Account['state'] = 'ok', enabled = true) =>
  ({ id, provider, label: provider, auth: 'cli', state, enabled, priority: 0, createdAt: 0 }) as unknown as Account;

function setup() {
  const f = fixture({});
  Object.assign(f.services, {
    agentCore: {
      mainSkills: () => [],
      folder: (id: string) => `/data/agents/${id}`,
    },
    accounts: { list: () => [account('acc_1', 'claude'), account('acc_2', 'claude'), account('acc_3', 'codex'), account('acc_4', 'openai', 'needs_login'), account('acc_5', 'elevenlabs'), account('acc_6', 'anthropic', 'ok', false)] },
  });
  return f;
}

test('owner 19.11.2026: "What Alex and I agreed" the texts are files or defaults, secrets redacted', () => {
  const f = setup();
  const data = mkdtempSync(path.join(tmpdir(), 'wf-agreed-'));
  try {
    mkdirSync(path.join(data, 'security', 'trust'), { recursive: true });
    writeFileSync(path.join(data, 'security', 'trust', 'money.md'), 'Key hunter2 buys nothing.\n');
    Object.assign(f.services.paths, { data });
    const { stable } = f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route() });
    const at = stable.indexOf('## What Alex and I agreed\nAlex runs this PC in Trust AI mode');
    assert.ok(at > 0, stable.slice(-600));
    assert.ok(stable.includes('I run inside the Autark system on it'), 'the agent lives in the Autark system, not the app');
    assert.doesNotMatch(stable, /^## From /m);
    assert.match(stable, /### Spending money\nKey secret:\/\/sec_pw buys nothing\./, 'its own file, redacted');
    assert.match(stable, /### Bot checks \("I'm not a robot"\)\nI don't solve checks like "I'm not a robot", picture puzzles or sliders to drag – anything that tests whether I am human\.\n/, 'the default text');
    assert.ok(!stable.includes('{{name}}'));
  } finally { rmSync(data, { recursive: true, force: true }); }
});

test('the engines of the system in "My environment now", the turn\'s own in "## Now"', () => {
  const f = setup();
  assert.equal(enginesLine(f.services), 'Engines connected in this Autark system: Claude Code (2 accounts), Codex.');
  const { volatile } = f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: { ...route('claude:opus', 'high'), engine: 'claude', accountId: 'acc_2' } });
  assert.ok(volatile.includes('Engines connected in this Autark system: Claude Code (2 accounts), Codex.'), volatile);
  assert.match(volatile, /I run on [^\n]+ · effort high, in Claude Code\./);
});
