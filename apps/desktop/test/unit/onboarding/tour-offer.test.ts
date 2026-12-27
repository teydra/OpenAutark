// The tour of Autark (14.1.58): the Manager's first message offers it, by call only when a live call can start now
// (calls/voice/wiring.ts liveCallNow), its private brief names the skill `tour` in both security modes, app.status says
// the same about calls – and every tool, page and skill the tour names exists, so it shows nobody something that is gone.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { liveCallNow, stopVoice, wireVoice } from '../../../src/runtime/calls/voice/wiring.ts';
import { APP_STATUS_HEADER, collectSetupFacts, renderSetupFacts } from '../../../src/runtime/context/setup-facts.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { setupBrief, setupLines } from '../../../src/runtime/onboarding/brief.ts';
import { Onboarding } from '../../../src/runtime/onboarding/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { securityDefaults, type SecurityMode } from '../../../src/shared/model/security-settings.ts';
import { RESOURCES, fixture } from '../context/fixture.ts';

const plan = (extra: Partial<Account> = {}): Account => ({ id: 'acc_plan', provider: 'codex', label: 'ChatGPT', auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: true, createdAt: 0, home: '/home/alex/.codex', ...extra });
const CALL = /say "call me", and I ring you/;
const WRITTEN = /I'll show it to you here, one thing at a time, and you try it as we go\./;

/** A new company in one mode; with `accounts` its runtime has voice calls too. */
function company(t: TestContext, mode: SecurityMode, accounts?: Account[]) {
  const f = fixture();
  t.after(() => f.db.close());
  const settings = new SettingsStore({ db: f.db, bus: f.bus, clock: f.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ security: securityDefaults(mode), profile: { name: 'Alex' } });
  Object.assign(f.services, { settings, prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')), ...(accounts ? { accounts: { list: () => accounts, candidates: () => [] } } : {}) });
  const manager = f.org.add({ ...f.manager, mode: 'manager', template: 'manager' });
  if (accounts) {
    wireVoice(f.services, { log: { onEnd: () => () => undefined, onStart: () => () => undefined } } as never);
    t.after(() => stopVoice(f.services));
  }
  return { ...f, services: f.services as RuntimeServices, settings, manager };
}

for (const mode of ['trust', 'secure'] as const) {
  test(`${mode}: the first message offers the tour, by call with a ChatGPT plan that works, else in writing`, (t) => {
    const withPlan = setupLines(company(t, mode, [plan()]).services).answer;
    assert.match(withPlan, /^Hi Alex, I'm your Manager – your right hand in Autark\.\n\nShall I show you everything Autark can do/);
    assert.match(withPlan, CALL);
    assert.match(withPlan, /Or I'll show it to you here in writing\./, 'a call is an offer, never the only way');
    for (const accounts of [undefined, [], [plan({ state: 'needs_login' })], [plan({ enabled: false })]]) {
      const { answer } = setupLines(company(t, mode, accounts).services);
      assert.match(answer, WRITTEN);
      assert.doesNotMatch(answer, /call me|ring you/, 'no call is promised that cannot start');
    }
    for (const text of [withPlan, setupLines(company(t, mode).services).answer]) assert.doesNotMatch(text, /\n{3}|[ \t]\n|\n$/, 'no gap where a part is left out');
  });

  test(`${mode}: the private brief opens the skill tour on a yes and knows whether a call can start`, (t) => {
    const ready = setupBrief(company(t, mode, [plan()]).services);
    assert.match(ready, /knowledge\.open tour/);
    assert.match(ready, /A live call can start now: .*call\.ring/);
    const not = setupBrief(company(t, mode, []).services);
    assert.match(not, /knowledge\.open tour/);
    assert.match(not, /a live call cannot start now, so I show it in writing and offer no call/);
    assert.doesNotMatch(not, /call\.ring|ChatGPT plan|key with paid use/, 'no tool to ring with, and no guessed reason');
    for (const text of [ready, not]) {
      assert.match(text, /A yes on its own means this tour and nothing else: no setup, no import, no use of their devices\./);
      assert.match(text, /before I ring, or say no to a call they ask for, I look in app\.status/);
      assert.match(text, /and no third time\.\s*$/, 'whole: nothing cut at BRIEF_MAX');
      assert.doesNotMatch(text, /\{\{|<!--|\n{3}/);
      assert.equal(/profile\.deviceUse|stored PC password/.test(text), mode === 'trust', 'the setup part belongs to Trust AI alone');
    }
  });

  test(`${mode}: Start marks the greeting for its brief; only Trust AI leaves the device question open`, (t) => {
    const f = company(t, mode);
    const { conversationId } = new Onboarding({ services: () => f.services }).start();
    const greeting = f.chats.messages(conversationId).at(-1)!;
    assert.equal(greeting.authorId, f.manager.id);
    assert.equal(greeting.meta.setupGreeting, true);
    assert.equal(greeting.body.includes('knowledge.open'), false, 'the person never sees the brief');
    assert.equal(f.settings.get().onboarding.deviceSetup === true, mode === 'trust');
  });
}

test('app.status says whether a live call can start and, if not, why; nothing where this runtime has no voice calls', (t) => {
  const status = (accounts?: Account[]) => {
    const { services } = company(t, 'trust', accounts);
    return { now: liveCallNow(services), text: renderSetupFacts(collectSetupFacts(services)) };
  };
  const ready = status([plan()]);
  assert.deepEqual(ready.now, { ready: true });
  assert.ok(ready.text.startsWith(APP_STATUS_HEADER));
  assert.match(ready.text, /^.*Live call: can start now$/m);
  const none = status([]);
  assert.equal(none.now?.ready, false);
  assert.match(none.text, /^.*Live call: cannot start now – needs a ChatGPT plan login in Settings › Models$/m);
  const bare = status();
  assert.equal(bare.now, undefined);
  assert.doesNotMatch(bare.text, /Live call/);
});

test('every tool, page and skill the tour names exists', () => {
  const skills = path.join(RESOURCES, 'skills');
  const folder = path.join(skills, 'tour');
  const pages = readdirSync(folder).filter((name) => name.endsWith('.md'));
  assert.ok(pages.includes('SKILL.md') && pages.length > 5, pages.join(', '));
  const text = pages.map((name) => readFileSync(path.join(folder, name), 'utf8')).join('\n');
  const tools = new Set(Object.keys(JSON.parse(readFileSync(path.join(import.meta.dirname, '../tools/tool-facts.table.json'), 'utf8')) as Record<string, unknown>));
  const families = new Set([...tools].map((name) => name.split('.')[0]));
  const named = [...new Set([...text.matchAll(/`([a-z]+\.(?!json`)[a-z_]+)`/g)].map((match) => match[1]))].filter((name) => families.has(name.split('.')[0]));
  assert.ok(named.length > 50, `${named.length} tools named`);
  assert.deepEqual(named.filter((name) => !tools.has(name)), [], 'tools the tour names and Autark does not have');
  const names = new Set(readdirSync(skills));
  const linked = [...new Set([...text.matchAll(/(?<![\w./-])([a-z][a-z-]*)\/([a-z][a-z-]*)(?![\w/-])/g)].filter((match) => names.has(match[1])).map((match) => `${match[1]}/${match[2]}`))];
  assert.ok(linked.length > 10, linked.join(', '));
  assert.deepEqual(linked.filter((name) => !existsSync(path.join(skills, `${name}.md`))), [], 'skill pages the tour names and that do not exist');
  const own = pages.filter((name) => name !== 'SKILL.md').map((name) => `tour/${name.slice(0, -3)}`);
  assert.deepEqual(own.filter((name) => !linked.includes(name)), [], 'pages of the tour nothing leads to');
});
