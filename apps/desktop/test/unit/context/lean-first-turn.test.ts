// A model that runs on this PC – a tester's first job on a local gemma4:12b once sent 20,811 prompt tokens. Every model gets
// the same short prompt and a small direct offer, so nothing depends on where the model runs:
// - a local and a cloud route read the same system prompt;
// - an engine without its own tools holds the small core set plus file and web tools;
// - a part on a local model learns how it comes back.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { CALL_TOOL, FIND_TOOL } from '../../../src/runtime/tools/core-sets.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import { ManualClock } from '../fakes.ts';
import { agent } from '../chat/harness.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolSpec } from '../../../src/runtime/tools/types.ts';

const HTTP = { ownTools: false, via: 'native' as const };
const chars = (specs: ToolSpec[]) => specs.reduce((sum, spec) => sum + JSON.stringify(spec).length, 0);
const names = (specs: ToolSpec[]) => specs.map((spec) => spec.name);

function rig() {
  const stub = new Proxy({}, { get: () => () => undefined }) as never;
  const services = { org: { list: () => [], get: () => undefined }, log: { debug() {}, info() {}, warn() {}, error() {} } } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  for (const tool of [...builtinTools(), ...deviceTools({ computer: stub, browser: stub, phone: stub })]) registry.register(tool);
  const modes = new ModeLibrary({ resources: path.resolve('resources'), clock: new ManualClock() });
  return { registry, mode: modes.get('general'), tom: agent('ag_general', 'X', { mode: 'general' }) };
}

test('an engine without its own tools holds the small core set plus file and web tools; the rest is one tools.call away', () => {
  const { registry, mode, tom } = rig();
  const offer = registry.offerFor(tom, mode, HTTP);
  assert.ok(names(offer).includes(FIND_TOOL) && names(offer).includes(CALL_TOOL) && names(offer).includes('files.write') && names(offer).includes('tasks.save'));
  assert.ok(names(offer).length <= 24, `direct: ${names(offer).join(', ')}`);
  const usable = registry.specsFor(tom, mode);
  assert.ok(chars(offer) < chars(usable) / 3, `schemas ${chars(offer)} of ${chars(usable)} characters`);
  const find = offer.find((spec) => spec.name === FIND_TOOL)!.description;
  assert.match(find, /everything else is here in these families: .*browser \(web pages\)/, find);
  assert.ok(!find.includes('browser.open'), 'families, not names');
});
