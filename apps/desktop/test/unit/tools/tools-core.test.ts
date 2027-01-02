// What an engine is offered directly, over the real shipped modes and tool groups: one without own tools gets ours for
// files, shell and web; one with its own reaches them through tools.find and tools.call.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { rankTools } from '../../../src/runtime/tools/builtin/tools-meta.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import { ManualClock } from '../fakes.ts';
import { agent } from '../chat/harness.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolSpec } from '../../../src/runtime/tools/types.ts';

const CODEX = { ownTools: true, via: 'native' as const };
const HUB = { ownTools: true, via: 'mcp' as const };
const HTTP = { ownTools: false, via: 'native' as const };
/** Direct only for an engine without its own file and web tools (Claude Code and Codex bring theirs). */
const OWN_ENGINE_HAS = ['files.read', 'files.search', 'web.search'];

function rig() {
  const stub = new Proxy({}, { get: () => () => undefined }) as never;
  const services = { org: { list: () => [], get: () => undefined }, log: { debug() {}, info() {}, warn() {}, error() {} } } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  for (const tool of [...builtinTools(), ...deviceTools({ computer: stub, browser: stub, phone: stub })]) registry.register(tool);
  const modes = new ModeLibrary({ resources: path.resolve('resources'), clock: new ManualClock() });
  const agentIn = (mode: string) => agent(`ag_${mode}`, 'X', { mode });
  return { registry, modes, agentIn, services };
}

const names = (specs: ToolSpec[]) => specs.map((spec) => spec.name);

test('offerFor: the engine decides the execution core (every engine reaches the rest)', () => {
  const { registry, modes, agentIn } = rig();
  const general = modes.get('general');
  const tom = agentIn('general');
  const codex = names(registry.offerFor(tom, general, CODEX));
  const hub = names(registry.offerFor(tom, general, HUB));
  const http = names(registry.offerFor(tom, general, HTTP));
  assert.ok(!codex.includes('files.write') && codex.includes('shell.exec'), 'Codex brings its own file tools; shell.exec is in the base core (a linked PC, a stored secret – KI-Runde 17.11.2026)');
  assert.ok(!hub.includes('files.write'), 'the hub engine brings its own tools too');
  assert.ok(http.includes('files.write') && http.includes('shell.exec') && http.includes('files.list'), 'an engine without own tools gets ours');
  for (const name of OWN_ENGINE_HAS) {
    assert.ok(http.includes(name), `HTTP: ${name} direct`);
    assert.ok(!codex.includes(name) && !hub.includes(name), `Claude/Codex: ${name} only through tools.call (they read, search and browse with their own)`);
  }
  // 04.11.2026: a linked PC's terminal for every engine – direct since KI-Runde 17.11.2026 (25 lookups by name).
  // B-080 (exec-env-gaps): files.write too – a screenshot's bytes leave a Codex script through it, not the command line.
  const reachable = registry.specsFor(tom, general);
  assert.ok(names(reachable).includes('shell.exec') && names(reachable).includes('files.write'), 'shell.exec and files.write reachable');
  assert.equal(rankTools(reachable, 'run a command in the terminal of my linked pc', 1)[0]?.name, 'shell.exec', 'tools.find finds it');
  assert.equal(rankTools(reachable, 'save a screenshot image to a file', 1)[0]?.name, 'files.write', 'tools.find finds files.write for bytes');
  for (const query of ['run a command', 'terminal command', 'run a powershell script']) assert.equal(rankTools(reachable, query, 1)[0]?.name, 'shell.exec', query);
  assert.ok(!codex.includes('calendar.list') && names(registry.specsFor(tom, general)).includes('calendar.list'), 'the calendar is reachable, not direct');

  const writing = names(registry.offerFor(agentIn('writing'), modes.get('writing'), CODEX));
  assert.ok(!writing.includes('ui.help') && !writing.includes('agents.handoff'), 'writing has no general essentials');
});
