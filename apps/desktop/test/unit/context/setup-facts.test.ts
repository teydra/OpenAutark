// Live setup facts (O2): no turn carries them (E1: they read like a setup checklist) – the app.status tool (G1: was
// setup.status) returns the whole '## App status (live)' text: agents, accounts, strong models, the models for
// decisions and search by name, the app's switches; no account secrets (email, home, base URL, secret id, limits),
// failing sources skipped; offered by the registry in every mode through tools.call (KI-Runde 17.11.2026), never a core tool.
// B-080: an account names what holds it – its return time or cooling (09.11.2026: each one its own; every plan takes turns).

import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import type { EngineId } from '../../../src/shared/model/providers.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { fixture, model, route } from './fixture.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { collectSetupFacts, renderSetupFacts } from '../../../src/runtime/context/setup-facts.ts';
import { appStatusTools } from '../../../src/runtime/tools/builtin/app-status.ts';
import { TokenService } from '../../../src/runtime/pwa/tokens.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { Settings } from '../../../src/shared/model/system.ts';

const SECRET_BITS = ['alex@example.com', '/home/alex/.codex', 'http://10.0.0.5:11434/v1', 'sec_abc123', 'weekly-opus', 'five-hour-window', 'usedPercent'];

function account(id: string, extra: Partial<Account> = {}): Account {
  return {
    id, provider: 'codex', label: 'Codex', auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: true, createdAt: 0, ...extra,
  };
}

function pc(id: string, name: string, extra: Partial<Device> = {}): Device {
  return { id, name, kind: 'pc', role: 'home', fingerprint: 'f', addresses: [], caps: {}, status: 'online', self: false, ...extra };
}

/** The context fixture plus full settings, accounts, devices and one paired phone. */
function setup(options: { accounts?: Account[]; devices?: Device[] } = {}) {
  const f = fixture();
  const s = f.services as unknown as Record<string, unknown>;
  const settings = {
    profile: f.profile, onboarding: { completed: false, step: 'done' },
    routing: { costMode: 'balanced', decisionBackend: 'auto', allowPaidFallback: false, functions: {}, embeddingBackend: 'auto' },
    pwa: { bind: 'lan' },
  } as unknown as Settings;
  const accounts = options.accounts ?? [
    account('acc_1', { label: 'Codex · alex@example.com', email: 'alex@example.com', home: '/home/alex/.codex', plan: 'pro',
      limits: { windows: [{ name: 'weekly-opus', windowMinutes: 10080, usedPercent: 40 }, { name: 'five-hour-window', windowMinutes: 300, usedPercent: 10 }], readAt: 0 } }),
    account('acc_2', { provider: 'ollama', label: 'Ollama', auth: 'local', baseUrl: 'http://10.0.0.5:11434/v1', home: 'http://10.0.0.5:11434/v1' }),
    account('acc_3', { provider: 'openai', label: 'OpenAI key', auth: 'api_key', secretId: 'sec_abc123', state: 'needs_login', enabled: false }),
  ];
  const devices = options.devices ?? [pc('dev_self', 'This desk', { self: true }), pc('dev_a', 'Laptop'), pc('dev_b', 'Office', { status: 'offline' }), pc('dev_c', 'Old', { status: 'revoked', revokedAt: 1 })];
  Object.assign(s, {
    settings: { get: () => settings, update: () => { throw new Error('read-only'); } },
    accounts: { list: () => accounts, candidates: (engine: EngineId, name?: string) => selectCandidates(accounts, engine, f.clock.now(), name) },
    devices: { list: () => devices, online: (id: string) => id === 'dev_a', self: () => devices[0] },
    catalog: { get: (id: string) => f.models.get(id), list: () => [model('codex:gpt-6.1-sol', 'frontier', 'GPT-6.1 Sol'), model('ollama:gemma', 'local', 'Gemma')] },
  });
  const boss = f.org.add(agent('ag_boss', 'Mara', { mode: 'manager', role: 'Manager', spaceId: 'sp_co' }));
  const chat = f.chats.create({ agentIds: [boss.id], createdBy: 'human' });
  const tokens = new TokenService(f.db, f.clock);
  tokens.issueDevice('dev_phone', 'Pixel');
  return { ...f, boss, chat, settings };
}

const promptOf = (f: ReturnType<typeof setup>, who = f.boss, conversationId: string | undefined = f.chat.id) =>
  f.context.prompt({ agent: who, conversationId, mode: GENERAL_MODE, route: route() }).volatile;

/** What app.status says now. */
const status = (f: ReturnType<typeof setup>): string => renderSetupFacts(collectSetupFacts(f.services));

test('no account email, home, base URL, secret id or limit detail reaches the prompt or the tool', async () => {
  const f = setup();
  const volatile = promptOf(f);
  const result = await appStatusTools[0].run({}, { agent: f.vid, services: f.services, runId: 'run_1', mode: 'general' } as unknown as ToolContext);
  for (const text of [volatile, result.content.map((part) => (part.type === 'text' ? part.text : '')).join(''), JSON.stringify(result.structured)]) {
    for (const bit of SECRET_BITS) assert.ok(!text.includes(bit), `leaked ${bit}`);
  }
});

test('a throwing source is skipped; nothing readable means no section', () => {
  const f = setup();
  const s = f.services as unknown as Record<string, unknown>;
  s.accounts = { list: () => { throw new Error('accounts store locked'); } };
  s.devices = undefined;
  const facts = status(f);
  assert.ok(facts.includes('- Agents:') && facts.includes('- Strong model:'), facts);
  assert.ok(!facts.includes('- Accounts:'));
  assert.equal(collectSetupFacts(f.services).accounts, undefined);

  const broken = () => { throw new Error('down'); };
  Object.assign(s, { settings: { get: broken }, org: { list: broken, spaces: broken, get: () => undefined }, catalog: { list: broken, get: () => undefined }, permissions: { settings: broken }, db: undefined });
  assert.equal(renderSetupFacts(collectSetupFacts(f.services)), '');
});
