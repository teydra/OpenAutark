// Shipped skills name tools directly: `wf call` runs in a shell, and in Secure mode every shell step asks the person.
// Only RPC methods that no tool covers may stay as `wf call <method>` – a new one is added here on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { RESOURCES } from '../store/helpers.ts';

const NO_TOOL = new Set([
  'accounts.add', 'accounts.detect', 'accounts.test', 'accounts.try', 'models.uses', 'models.setUse', 'models.setPolicy',
  'models.list', // only for {"refresh":true}: the tool has no refresh
  'agents.get', 'rpc.methods',
  'voice.localModels', 'voice.pullLocal',
  'todos.list', // the rows as a plugin's dashboard gets them (autark/plugins); tasks.list writes them out for an agent
  'plugins.list', // a plugin is a folder, so it has no tool of its own; this says what the app makes of it
  'plugins.look', // pictures of a dashboard for whoever builds it (autark/plugins); a plugin's calls have no tool
  'plugins.set', // what a plugin asks for (autark/plugins); in Secure mode only the person fills it in
  'agents.voices', // a tool now; stays only while team/portrait (was agent-portrait) still says `wf call` (#527 / #541 change that line)
]);

test('shipped skills and their pages call a tool directly, not through `wf call`', () => {
  const skills = path.join(RESOURCES, 'skills');
  const found: string[] = [];
  let pages = 0;
  for (const name of readdirSync(skills)) {
    if (!existsSync(path.join(skills, name, 'SKILL.md'))) continue;
    // 2.1.89: a page (a top-level .md beside SKILL.md, knowledge.open <skill>/<page>) is read the same way.
    for (const page of readdirSync(path.join(skills, name)).filter((file) => file.endsWith('.md'))) {
      if (page !== 'SKILL.md') pages++;
      for (const [, method] of readFileSync(path.join(skills, name, page), 'utf8').matchAll(/wf call ([a-z]+\.[A-Za-z_]+)/g)) {
        if (!NO_TOOL.has(method!)) found.push(`${name}/${page}: wf call ${method}`);
      }
    }
  }
  assert.ok(pages > 20, `${pages} pages read`);
  assert.deepEqual(found, []);
});
