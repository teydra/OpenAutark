// 3.4.77a (11.12.2026, a beginner's first job on a local gemma4:12b): the first turn of a fresh company sent 20,811 prompt tokens –
// after three minutes the model had read 47 % and the tester stopped it. A model that runs on this PC (context/lean.ts) now gets a
// lean first turn; every other model gets exactly what it got before:
// - leanModel: a local provider or the catalog tier "local" – never a model's name;
// - the standard's {{^lean}} parts (How my mind works, Parts of me, Leading / Doing my part) wait, its working and writing rules stay;
// - the task, memory, team and chat-creating tools are not offered directly (tools/core-sets.ts LEAN_DEFERRED) but stay reachable:
//   "More tools" names each of them, tools.call runs them;
// - a cloud route's prompt and tool offer are unchanged.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { leanId, leanModel } from '../../../src/runtime/context/lean.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { CALL_TOOL, FIND_TOOL, LEAN_DEFERRED, coreNames } from '../../../src/runtime/tools/core-sets.ts';
import { moreToolsSection } from '../../../src/runtime/tools/builtin/tools-meta.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import { ManualClock } from '../fakes.ts';
import { agent } from '../chat/harness.ts';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolSpec } from '../../../src/runtime/tools/types.ts';
import type { SplitView } from '../../../src/shared/model/splits.ts';
import { splitSection } from '../../../src/runtime/context/split-section.ts';

const HTTP = { ownTools: false, via: 'native' as const };
const chars = (specs: ToolSpec[]) => specs.reduce((sum, spec) => sum + JSON.stringify(spec).length, 0);
const names = (specs: ToolSpec[]) => specs.map((spec) => spec.name);

test('lean is the model running on this PC, by provider or tier – any local model, no cloud model, no unknown one', () => {
  assert.equal(leanModel({ provider: 'ollama', tier: 'strong' }), true);
  assert.equal(leanModel({ provider: 'lmstudio', tier: 'frontier' }), true);
  assert.equal(leanModel({ provider: 'codex', tier: 'local' }), true);
  assert.equal(leanModel({ provider: 'anthropic', tier: 'frontier' }), false);
  assert.equal(leanModel({ provider: 'openrouter', tier: 'small' }), false, 'a small cloud model is not lean: it reads fast');
  assert.equal(leanModel(undefined), false);
  assert.equal(leanId({ get: () => { throw new Error('no catalog'); } }, 'x'), false);
});

test('a local route reads the standard without its {{^lean}} parts; a cloud route reads all of it, unchanged', () => {
  const f = fixture();
  const local = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: route('ollama:gemma') }).stable;
  const cloud = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: route() }).stable;
  const unknown = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: route('nowhere:model') }).stable;
  assert.equal(cloud, unknown, 'the cloud prompt is the prompt of a model the lean rule knows nothing about');
  for (const part of ['## How my mind works', '## Parts of me', '\n## Leading\n']) {
    assert.ok(cloud.includes(part), `cloud keeps ${part.trim()}`);
    assert.ok(!local.includes(part), `local leaves out ${part.trim()}`);
  }
  for (const part of ['## Getting it done', '## Writing', '## Where things are', '`<idle/>`', '<chat to="ch_…">']) assert.ok(local.includes(part), `local keeps ${part}`);
  assert.ok(local.includes('tools.call runs one by its name') && !cloud.includes('tools.call runs one by its name'), 'the lean line says where the deferred tools are');
  const unsure = "- Where I don't know, I say so and look it up, instead of guessing.";
  assert.ok(local.includes(unsure) && !cloud.includes(unsure), 'of How my mind works one line stays for a local model (Konrad 11.12.2026: a small model invents more)');
  assert.doesNotMatch(local, /\{\{|\n\n\n/, 'no placeholder or empty line is left by a hidden part');
  assert.ok(local.length < cloud.length * 0.7, `the local standing text is far shorter (${local.length} vs ${cloud.length})`);
});

function rig() {
  const stub = new Proxy({}, { get: () => () => undefined }) as never;
  const services = { org: { list: () => [], get: () => undefined }, log: { debug() {}, info() {}, warn() {}, error() {} } } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  for (const tool of [...builtinTools(), ...deviceTools({ computer: stub, browser: stub, phone: stub })]) registry.register(tool);
  const modes = new ModeLibrary({ resources: path.resolve('resources'), clock: new ManualClock() });
  return { registry, mode: modes.get('general'), tom: agent('ag_general', 'X', { mode: 'general' }) };
}

test('a local model holds a third of the tool schemas; every deferred tool stays one tools.call away; cloud offers are unchanged', () => {
  const { registry, mode, tom } = rig();
  const cloud = registry.offerFor(tom, mode, HTTP);
  const local = registry.offerFor(tom, mode, { ...HTTP, lean: true });
  assert.deepEqual(names(registry.offerFor(tom, mode, { ...HTTP, lean: false })), names(cloud), 'lean: false is the cloud offer');
  assert.deepEqual([...coreNames(mode, HTTP)], [...coreNames(mode, { ownTools: false })]);
  for (const name of Object.keys(LEAN_DEFERRED)) {
    assert.ok(!names(local).includes(name), `${name} is not direct for a local model`);
    assert.ok(registry.get(name), `${name} is a real tool`);
  }
  assert.ok(names(cloud).includes('tasks.add') && names(cloud).includes('memory.write'), 'the cloud core as before');
  assert.ok(names(local).includes(FIND_TOOL) && names(local).includes(CALL_TOOL) && names(local).includes('files.write'), 'the meta tools and the job tools stay');
  assert.ok(chars(local) < chars(cloud) / 2, `schemas ${chars(local)} vs ${chars(cloud)} characters`);
  const usable = registry.specsFor(tom, mode, HTTP);
  const more = moreToolsSection(usable, new Set(names(local)), 'compatible', true);
  const full = moreToolsSection(usable, new Set(names(local)), 'compatible');
  for (const name of Object.keys(LEAN_DEFERRED)) if (names(usable).includes(name)) assert.ok(more.includes(name), `"More tools" names ${name}`);
  assert.ok(more.length < full.length / 2, 'names only, no purpose line each – tools.find tells the rest');
});

test('a part on a local model still learns how it comes back: its own "## My part" section does not depend on the model', () => {
  // Konrad 11.12.2026: a part may run on a model on this PC (agents.split model "same" takes its origin's, or a local model by
  // name); hiding Doing my part must not cost it its way back. The return line lives in the part's section (context/split-section.ts).
  const view: SplitView = { id: 'spl_1', groupId: 'sgr_1', agentId: 'ag_1', idx: 1, of: 2, title: 'Alpha', brief: 'b', context: 'brief', after: [], worktree: false, status: 'running', attempts: 1, createdAt: 1, runs: 1 };
  assert.match(splitSection({ name: 'Mia' }, { split: view }), /When I end, my last words and what I did on the way go back to my origin on their own/);
  const f = fixture();
  const section = (modelId?: string) => {
    const text = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: route(modelId), thread: 'split:spl_lean' }).volatile;
    const at = text.indexOf('## My part');
    return at < 0 ? '' : text.slice(at, (text.indexOf('\n\n## ', at) + 1 || text.length + 1) - 1);
  };
  assert.ok(section('ollama:gemma').startsWith('## My part'), 'a local part gets its section');
  assert.equal(section('ollama:gemma'), section(), 'the same section on a local and a cloud model');
});
