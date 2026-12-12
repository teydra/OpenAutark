// 3.4.77a (11.12.2026, a beginner's first job on a local gemma4:12b): the first turn of a fresh company sent 20,811 prompt tokens –
// after three minutes the model had read 47 % and the tester stopped it. A model that runs on this PC (context/lean.ts) now gets a
// lean first turn; every other model gets exactly what it got before:
// - runsHere: the route's account runs on this PC (engines/provider-outage.ts localRuntime) – never a model's name or catalog tier;
// - the standard's {{^lean}} parts (How my mind works, Parts of me, Leading / Doing my part) wait, its working and writing rules stay;
// - the task, memory, team and chat-creating tools are not offered directly (tools/core-sets.ts LEAN_DEFERRED) but stay reachable:
//   "More tools" names each of them, tools.call runs them;
// - a cloud route's prompt and tool offer are unchanged.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { runsHere } from '../../../src/runtime/context/lean.ts';
import { chooseParts } from '../../../src/runtime/context/templates.ts';
import { STANDARD_FILE } from './standard-file.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { CALL_TOOL, FIND_TOOL, LEAN_DEFERRED, coreNames } from '../../../src/runtime/tools/core-sets.ts';
import { moreToolsSection } from '../../../src/runtime/tools/builtin/tools-meta.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import { ManualClock } from '../fakes.ts';
import { agent } from '../chat/harness.ts';
import { fixture, model, route, VIDEO_MODE } from './fixture.ts';
import { blockOptions } from '../../../src/runtime/context/prompt-stable.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolSpec } from '../../../src/runtime/tools/types.ts';
import type { SplitView } from '../../../src/shared/model/splits.ts';
import { splitSection } from '../../../src/runtime/context/split-section.ts';

const HTTP = { ownTools: false, via: 'native' as const };
const chars = (specs: ToolSpec[]) => specs.reduce((sum, spec) => sum + JSON.stringify(spec).length, 0);
const names = (specs: ToolSpec[]) => specs.map((spec) => spec.name);

// Vera's review 11.12.2026: where the model runs is the account's fact (localRuntime), not the catalog's tier – openrouter's
// gpt-oss-120b is tiered "local" by its name and runs in the cloud; LM Studio added as "compatible" on localhost runs here.
const ACCOUNTS: Record<string, Pick<Account, 'provider' | 'baseUrl'>> = {
  acc_1: { provider: 'codex' },
  acc_ollama: { provider: 'ollama' },
  acc_lmstudio: { provider: 'compatible', baseUrl: 'http://localhost:8080/v1' },
  acc_openrouter: { provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' },
};
const accounts = { get: (id: string) => ACCOUNTS[id] };
const on = (accountId: string, modelId = 'codex:gpt-6.1-sol') => ({ ...route(modelId), accountId });
function withAccounts() {
  const f = fixture();
  (f.services as unknown as { accounts: typeof accounts }).accounts = accounts;
  return f;
}

test('lean is the account running on this PC – a local provider or a loopback server; never a model name or tier', () => {
  assert.equal(runsHere(accounts, 'acc_ollama'), true);
  assert.equal(runsHere(accounts, 'acc_lmstudio'), true, 'a compatible server on localhost runs here');
  assert.equal(runsHere(accounts, 'acc_openrouter'), false, 'gpt-oss on openrouter runs in the cloud, whatever its tier');
  assert.equal(runsHere(accounts, 'acc_1'), false);
  assert.equal(runsHere(accounts, 'nowhere'), false);
  assert.equal(runsHere(accounts, undefined), false);
  assert.equal(runsHere({ get: () => { throw new Error('no accounts'); } }, 'x'), false);
});

test('a cloud model the catalog tiers "local" (gpt-oss-120b on openrouter) gets the full prompt; LM Studio on localhost the lean one', () => {
  const f = withAccounts();
  // the catalog's word: gpt-oss is tiered "local" (it runs on openrouter), qwen on LM Studio is "strong" (it runs here) – block options follow the account
  const models = new Map([model('openrouter:openai/gpt-oss-120b', 'local'), model('compatible:qwen', 'strong')].map((one) => [one.id, one]));
  (f.services as unknown as { catalog: unknown }).catalog = { get: (id: string) => models.get(id), list: () => [...models.values()] };
  const blocks = (r: ReturnType<typeof route>) => blockOptions(f.services, { agent: f.manager, mode: VIDEO_MODE, route: r }).tier;
  assert.equal(blocks(on('acc_openrouter', 'openrouter:openai/gpt-oss-120b')), 'full', 'a cloud model tiered local gets the full blocks');
  assert.equal(blocks(on('acc_lmstudio', 'compatible:qwen')), 'lite', 'a model on this PC gets the lite blocks, whatever its tier');
  assert.equal(blocks(route()), 'full');
  const cloud = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: route() }).stable;
  const gptOss = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: on('acc_openrouter', 'openrouter:openai/gpt-oss-120b') }).stable;
  const local = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: on('acc_lmstudio', 'compatible:qwen') }).stable;
  assert.equal(gptOss.replace('gpt-oss-120b', 'X'), cloud.replace('gpt-oss-120b', 'X'));
  assert.ok(cloud.includes('## How my mind works') && gptOss.includes('## How my mind works'));
  assert.ok(!local.includes('## How my mind works'));
});

test('the cloud standard is the file without its lean marks – pinned to the text, not to this code', () => {
  const raw = readFileSync(STANDARD_FILE, 'utf8');
  const stripped = raw.replace(/^\{\{#lean\}\}.*\{\{\/lean\}\}\n/gm, '').replaceAll('{{^lean}}', '').replace(/\{\{\/lean\}\}/g, '');
  for (const leads of ['yes', '']) for (const [trust, secure] of [['yes', ''], ['', 'yes']]) {
    const parts = { leads, trust, secure };
    assert.equal(chooseParts(raw, { ...parts, lean: '' }).replace(/<!--[\s\S]*?-->/, ''), chooseParts(stripped, parts).replace(/<!--[\s\S]*?-->/, ''));
  }
});

test('a local route reads the standard without its {{^lean}} parts; a cloud route reads all of it, unchanged', () => {
  const f = withAccounts();
  const local = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: on('acc_ollama', 'ollama:gemma') }).stable;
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
  const f = withAccounts();
  const section = (modelId?: string) => {
    const text = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: modelId ? on('acc_ollama', modelId) : route(), thread: 'split:spl_lean' }).volatile;
    const at = text.indexOf('## My part');
    return at < 0 ? '' : text.slice(at, (text.indexOf('\n\n## ', at) + 1 || text.length + 1) - 1);
  };
  assert.ok(section('ollama:gemma').startsWith('## My part'), 'a local part gets its section');
  assert.equal(section('ollama:gemma'), section(), 'the same section on a local and a cloud model');
});
