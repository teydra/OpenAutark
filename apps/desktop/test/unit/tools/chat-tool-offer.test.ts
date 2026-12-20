// The chat as a tool call (Beta, agents/chat-tool.ts – CEO 20.12.2026) in the engine's offer: with the Beta mode on, chat.send
// is offered directly in every shipped mode, described as Autark's own company chat, with its `done` field; without Beta the
// offer stays as it was – chat.send only beyond it, with its own description and no `done`.
// Owns: these assertions only. Never: the core lists themselves (tools-core.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import { CHAT_SEND } from '../../../src/runtime/tools/core-sets.ts';
import { ManualClock } from '../fakes.ts';
import { agent } from '../chat/harness.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolSpec } from '../../../src/runtime/tools/types.ts';

const CLAUDE = { ownTools: true, via: 'mcp' as const, id: 'claude' };
const HTTP = { ownTools: false, via: 'native' as const, id: 'http' };

function rig(beta: boolean) {
  const services = {
    org: { list: () => [], get: () => undefined },
    log: { debug() {}, info() {}, warn() {}, error() {} },
    settings: { get: () => ({ preferences: { betaVersions: beta } }) },
  } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  for (const tool of builtinTools()) registry.register(tool);
  const modes = new ModeLibrary({ resources: path.resolve('resources'), clock: new ManualClock() });
  return { registry, modes };
}

const send = (specs: ToolSpec[]) => specs.find((spec) => spec.name === CHAT_SEND);
const fields = (spec: ToolSpec | undefined) => Object.keys((spec?.inputSchema.properties ?? {}) as object);

test('Beta: chat.send is offered directly in every shipped mode, as the company chat, with done', () => {
  const { registry, modes } = rig(true);
  for (const mode of modes.list()) {
    const tom = agent(`ag_${mode.key}`, 'Tom', { mode: mode.key });
    for (const engine of [CLAUDE, HTTP]) {
      const spec = send(registry.offerFor(tom, modes.get(mode.key), engine));
      assert.ok(spec, `${mode.key}/${engine.id}: chat.send is direct`);
      assert.match(spec.description, /Autark/, `${mode.key}: Autark's own company chat`);
      assert.ok(fields(spec).includes('done'), `${mode.key}: done ends the turn`);
    }
  }
});

test('without Beta the offer stays as it was: chat.send beyond it, its own description, no done', () => {
  const off = rig(false);
  const on = rig(true);
  const general = off.modes.get('general');
  const tom = agent('ag_general', 'Tom', { mode: 'general' });
  assert.equal(send(off.registry.offerFor(tom, general, CLAUDE)), undefined, 'not direct');
  const listed = send(off.registry.specsFor(tom, general));
  const beta = send(on.registry.specsFor(tom, general));
  assert.ok(listed && beta);
  assert.notEqual(listed.description, beta.description, 'the Beta face only on Beta');
  assert.ok(!fields(listed).includes('done'), 'done is a Beta field');
  assert.deepEqual(fields(listed), fields(beta).filter((key) => key !== 'done'), 'every other field unchanged');
});
