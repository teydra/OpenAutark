// 26.11.2026 (owner): the agent page's model choice (src/ui/team/agent-model.ts, Profile.tsx). The .tsx cannot be
// imported by node --test, so its wiring is read from the source; the rules live in the .ts file and are asserted directly.
// 16.12.2026: one click, no "Now" and no confirm – the pick is asked of the agent (runtime agents/model-ask.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { switchRequest } from '../../../src/ui/team/agent-model.ts';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');

const OPUS = 'claude:claude-opus-5-5';
const SOL = 'codex:gpt-6.1-sol';

test('a pick sends the start model alone; the other fields stay; Auto drops it', () => {
  assert.deepEqual(switchRequest('ag_1', undefined, OPUS), { agentId: 'ag_1', policy: { pin: OPUS } });
  // who set the start model (pinBy) is the runtime's to write
  const current = { pin: OPUS, pinBy: { name: 'Manager', at: 5 }, effort: 'high' as const, avoid: [SOL] };
  assert.deepEqual(switchRequest('ag_1', current, SOL), { agentId: 'ag_1', policy: { effort: 'high', avoid: [SOL], pin: SOL } });
  assert.deepEqual(switchRequest('ag_1', current, ''), { agentId: 'ag_1', policy: { effort: 'high', avoid: [SOL] } });
  assert.deepEqual(switchRequest('ag_1', undefined, OPUS, 'msg_1'), { agentId: 'ag_1', policy: { pin: OPUS }, failed: 'msg_1' }, 'the "too small" card names its answer');
});

test('one click: no second menu, no "Switch now?" pop-up, no `now`', () => {
  const page = read('team/AgentModelPicker.tsx');
  assert.match(page, /rpc\.call\('models\.setPolicy', switchRequest\(agentId, agent\.modelPolicy, model\?\.id \?\? '', props\.failed\)\)/);
  assert.doesNotMatch(page, /Switch now|now: true|setPicked/);
  assert.match(read('team/Profile.tsx'), /switchRequest\(agent\.id, agent\.modelPolicy, model\)/);
});
