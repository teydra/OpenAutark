// A model that runs on this PC (3.4.77a, context/prompt-stable.ts) – a tester's first job on a local gemma4:12b once sent 20,811 prompt
// tokens. Since 14.12.2026 every model gets the same short prompt (standard ≤ 8 KB, ~17 direct tools, "More tools" one line),
// so the lean rule only chooses the short block prompt:
// - runsHere: the route's account runs on this PC (engines/provider-outage.ts localRuntime) – never a model's name or tier;
// - a local and a cloud route read the same standard; the direct offer is small for both.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { runsHere } from '../../../src/runtime/context/prompt-stable.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { CALL_TOOL, FIND_TOOL } from '../../../src/runtime/tools/core-sets.ts';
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
  assert.equal(gptOss.replace('gpt-oss-120b', 'X'), cloud.replace('gpt-oss-120b', 'X'));
});

test('a local route reads the same standard as a cloud route', () => {
  const f = withAccounts();
  const local = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: on('acc_ollama', 'ollama:gemma') }).stable;
  const cloud = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: route() }).stable;
  const how = (text: string) => text.slice(text.indexOf('# How I work'), text.indexOf('## Where things are'));
  assert.ok(how(cloud).length > 1000);
  assert.equal(how(local), how(cloud));
  assert.doesNotMatch(local, /\{\{|\n\n\n/, 'no placeholder or empty line is left');
});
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
  assert.ok(names(offer).includes(FIND_TOOL) && names(offer).includes(CALL_TOOL) && names(offer).includes('files.write') && names(offer).includes('tasks.add'));
  assert.ok(names(offer).length <= 24, `direct: ${names(offer).join(', ')}`);
  const usable = registry.specsFor(tom, mode, HTTP);
  assert.ok(chars(offer) < chars(usable) / 3, `schemas ${chars(offer)} of ${chars(usable)} characters`);
  const more = moreToolsSection(usable, new Set(names(offer)), 'compatible');
  assert.ok(more.startsWith('## More tools') && more.split('\n').length === 3, more);
  assert.ok(more.includes('browser') && !more.includes('browser.open'), 'kinds, not names');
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
