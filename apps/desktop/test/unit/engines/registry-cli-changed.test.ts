// EngineRegistry.cliChanged(id) (22.12.2026, engines/cli-update.ts: a provider program was updated while Autark runs):
// it reaches the engine already built for that id – also through the redacting wrapper, with its own `this` – and does
// nothing for an engine not built yet (it will start the new program anyway) or one without the hook.
// Owns: these assertions only. Never: a real engine or CLI (scripted factories).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EngineRegistry, type EngineFactories } from '../../../src/runtime/engines/registry.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';

function factories(hooked: EngineId[]) {
  const built: string[] = [];
  const changed: string[] = [];
  const make = (id: EngineId) => () => {
    built.push(id);
    const engine: Record<string, unknown> = {
      id, caps: { sessions: true, dynamicTools: false, mcp: true, images: false, rebase: false, structured: false, ownTools: true },
      run: async () => ({ text: '', stop: 'done' }), listModels: async () => [], checkAccount: async () => ({ state: 'ok' }), dispose: async () => undefined,
    };
    if (hooked.includes(id)) engine.cliChanged = async function (this: { id: string }) { await Promise.resolve(); changed.push(this.id); };
    return engine as unknown as Engine;
  };
  return { built, changed, map: { claude: make('claude'), codex: make('codex'), acp: make('acp') } satisfies EngineFactories };
}

for (const redacted of [false, true]) {
  test(`registry: cliChanged reaches only a built engine with the hook${redacted ? ' (behind the redactor)' : ''}`, async () => {
    const { built, changed, map } = factories(['claude', 'codex']);
    const registry = redacted ? new EngineRegistry(map, () => (text: string) => text) : new EngineRegistry(map);
    await registry.cliChanged('codex');
    assert.deepEqual(built, [], 'an engine not built yet is not built for it: its first turn starts the new program anyway');
    assert.deepEqual(changed, []);
    registry.get('claude');
    registry.get('acp');
    await registry.cliChanged('claude');
    assert.deepEqual(changed, ['claude'], 'the hook ran on its own engine and was awaited');
    await registry.cliChanged('acp'); // built, but without the hook
    await registry.cliChanged('codex'); // hooked, but not built
    assert.deepEqual(changed, ['claude']);
    assert.deepEqual(built, ['claude', 'acp']);
    await registry.dispose();
  });
}
