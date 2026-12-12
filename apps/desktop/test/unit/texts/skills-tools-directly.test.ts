// Shipped skills name tools directly: `wf call` runs in a shell, and in Secure mode every shell step asks the person.
// Only RPC methods that no tool covers may stay as `wf call <method>` – a new one is added here on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { RESOURCES } from '../store/helpers.ts';

const NO_TOOL = new Set([
  'accounts.add', 'accounts.detect', 'accounts.test', 'accounts.try', 'models.uses', 'models.setUse',
  'models.list', // only for {"refresh":true}: the tool has no refresh
  'agents.get', 'bridges.list', 'bridges.disconnect', 'chats.connectExternal', 'rpc.methods',
  'voice.localModels', 'voice.pullLocal',
  'agents.contextInspect', // the agent's own look at its latest request: the viewer's RPC, no tool
  'agents.voices', // a tool now; stays only while agent-portrait still says `wf call` (#527 / #541 change that line)
]);

test('shipped skills call a tool directly, not through `wf call`', () => {
  const skills = path.join(RESOURCES, 'skills');
  const found: string[] = [];
  for (const name of readdirSync(skills)) {
    const file = path.join(skills, name, 'SKILL.md');
    if (!existsSync(file)) continue;
    for (const [, method] of readFileSync(file, 'utf8').matchAll(/wf call ([a-z]+\.[A-Za-z_]+)/g)) {
      if (!NO_TOOL.has(method!)) found.push(`${name}: wf call ${method}`);
    }
  }
  assert.deepEqual(found, []);
});
