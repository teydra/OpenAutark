// Core sets and the engine offer, over the real shipped modes and tool groups (CEO 14.12.2026: a few tools that work):
// - every core name of every shipped mode is a real tool; each mode's direct offer is small and holds the always-list
//   (where the mode allows it) plus tools.find / tools.call;
// - offerFor keeps specsFor's order and adds the execution core for engines without own tools;
// - the prompt names the kinds of reachable tools in one line;
// - B-050 K10: chat.read and chat.open (chat.direct before the simpler tool set) are direct in every mode that allows
//   them, together under 600 tokens of spec.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { BASE_CORE, CALL_TOOL, FIND_TOOL, coreNames } from '../../../src/runtime/tools/core-sets.ts';
import { findDescription, rankTools } from '../../../src/runtime/tools/builtin/tools-meta.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import { ManualClock } from '../fakes.ts';
import { agent } from '../chat/harness.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolSpec } from '../../../src/runtime/tools/types.ts';

const CODEX = { ownTools: true, via: 'native' as const };
const HUB = { ownTools: true, via: 'mcp' as const };
const HTTP = { ownTools: false, via: 'native' as const };
const ALWAYS = ['tasks.save', 'tasks.list', 'compact', 'chat.read', 'chat.open', 'web.fetch', 'knowledge.find', 'knowledge.open'];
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
const chars = (specs: ToolSpec[]) => specs.reduce((sum, spec) => sum + JSON.stringify(spec).length, 0);

test('every core name is a real tool; each mode offers a small core with the meta tools', () => {
  const { registry, modes, agentIn } = rig();
  const keys = modes.list().map((mode) => mode.key);
  assert.ok(keys.length >= 11, 'the shipped modes');
  for (const key of keys) {
    const mode = modes.get(key);
    for (const name of coreNames(mode, HTTP)) {
      assert.ok(registry.get(name), `${key}: core tool ${name} exists`);
    }
    const all = registry.specsFor(agentIn(key), mode);
    const offer = registry.offerFor(agentIn(key), mode, CODEX);
    assert.ok(offer.length <= 27, `${key}: ${offer.length} direct tools`);
    assert.ok(chars(offer) < chars(all) / 2, `${key}: the direct offer is far smaller than everything the mode allows`);
    assert.ok(names(offer).includes(FIND_TOOL) && names(offer).includes(CALL_TOOL), `${key}: tools.find and tools.call`);
    const allowed = new Set(names(all));
    for (const name of ALWAYS) if (allowed.has(name)) assert.ok(names(offer).includes(name), `${key}: ${name} is always direct`);
    assert.deepEqual(names(offer), names(all).filter((name) => names(offer).includes(name)), `${key}: specsFor order (prompt caching)`);
  }
  for (const name of ALWAYS) assert.ok(BASE_CORE.includes(name), `${name} is in the base`);
});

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


test('tools.find names no reachable tool, only their families; its registered text names none', () => {
  const { registry, modes, agentIn, services } = rig();
  Object.assign(services, { tools: registry, paths: { workspace: 'C:/ws' }, permissions: { settings: () => ({ quarantine: 'never' }) } });
  const tom = agentIn('general');
  const general = modes.get('general');
  const usable = registry.specsFor(tom, general);
  const offered = new Set(names(usable));
  assert.ok(offered.has('calendar.connect'), 'calendar.connect is reachable (not direct)');
  const find = () => registry.offerFor(tom, general, { ...CODEX, id: 'codex' }).find((spec) => spec.name === FIND_TOOL)!.description;
  const list = find();
  assert.ok(list.includes('calendar') && list.includes('browser (web pages)') && !list.includes('calendar.connect'), list);
  assert.match(list, /is web__fetch\b/, 'how this engine writes a name');
  assert.ok(list.length < 1400, `${list.length} characters`);
  assert.equal(registry.get(FIND_TOOL)!.description, findDescription(), 'its registered text names no family');
  assert.doesNotMatch(findDescription(), /families:|two underscores/);
  assert.equal(find(), list, 'the same tools give the same text');
});
test('B-050 K10: chat.read and chat.open join the base core for less than 600 tokens of spec (chars / 4)', () => {
  const { registry } = rig();
  const specs = ['chat.read', 'chat.open'].map((name) => registry.get(name)!).map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }));
  for (const name of ['chat.read', 'chat.open']) assert.ok(BASE_CORE.includes(name), name);
  assert.ok(chars(specs) / 4 < 600, `${chars(specs)} characters`);
});

test('the first offer gives a whole job to Moonwalk without loading two large schemas on every turn', () => {
  const { registry, modes, agentIn, services } = rig();
  Object.assign(services, { phones: { adbInstalled: () => true } });
  for (const key of ['general', 'research', 'browser']) {
    const mode = modes.get(key);
    const who = agentIn(key);
    const allowed = names(registry.specsFor(who, mode));
    const offer = registry.offerFor(who, mode, CODEX);
    const call = offer.find((spec) => spec.name === CALL_TOOL)!.description;
    for (const name of ['browser.moonwalk', 'phone.moonwalk']) {
      const direct = offer.find((spec) => spec.name === name);
      assert.equal(call.includes(name), allowed.includes(name) && !direct, key + ': ' + name);
      if (allowed.includes(name)) assert.match(direct?.description ?? call, /several.*asked to use Moonwalk/);
    }
    assert.ok(call.length < 500);
  }
  assert.doesNotMatch(registry.get(CALL_TOOL)!.offered!([], 'claude'), /Moonwalk/);
});
