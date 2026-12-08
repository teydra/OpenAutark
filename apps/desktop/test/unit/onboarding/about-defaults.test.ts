// What the About card preselects (ui/onboarding/first-run-model.ts aboutDefaults; 08.12.2026, task 3.1.83): a company in
// its first ever run finds Secure and an unticked public library. An existing company keeps its mode and library setting:
// the settings' defaults are unchanged (a stored file without these keys reads as before), and "Set up team again" shows
// what is in force, so Start writes neither.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Onboarding } from '../../../src/runtime/onboarding/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { securityOf, type Settings } from '../../../src/shared/model/system.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { aboutDefaults, libraryPatch, needsSecureNote } from '../../../src/ui/onboarding/first-run-model.ts';
import { firstRunSecurity } from '../../../src/ui/settings/security-model.ts';
import { agent, harness } from '../chat/harness.ts';
import { storedSettings } from '../settings/stored.ts';

const env = { locale: 'en-US', timezone: 'UTC' };
const done = { completed: true, step: 'done' };

/** What Start would write over `settings` when the person changes nothing on the card. */
function untouchedStart(settings: Settings, chats: readonly { lastMessageAt?: number }[]) {
  const shown = aboutDefaults(settings, chats);
  return { security: firstRunSecurity(settings.security, shown.mode), library: libraryPatch(settings.library, shown.share) };
}

const EXISTING = [
  { name: 'a file without the keys', file: { onboarding: done }, mode: 'trust', publish: true },
  { name: 'a file with empty sections', file: { onboarding: done, security: {}, library: {} }, mode: 'trust', publish: true },
  { name: 'Trust AI and sharing written', file: { onboarding: done, security: securityDefaults('trust'), library: { publish: true } }, mode: 'trust', publish: true },
  { name: 'Secure and sharing off written', file: { onboarding: done, security: securityDefaults('secure'), library: { publish: false } }, mode: 'secure', publish: false },
] as const;

for (const company of EXISTING) {
  test(`an update keeps an existing company's mode and library setting: ${company.name}`, (t) => {
    const { settings, done: close } = storedSettings(company.file, env);
    t.after(close);
    const read = settings.get();
    assert.equal(securityOf(read).mode, company.mode, 'the mode in force');
    assert.equal(read.library?.publish !== false, company.publish, 'sharing in force');
    assert.deepEqual(aboutDefaults(read, []), { mode: company.mode, share: company.publish });
    assert.deepEqual(untouchedStart(read, []), { security: undefined, library: undefined });
  });
}

function companyOnThisPc() {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env });
  Object.assign(h.services, { settings, accounts: { list: () => [], detect: async () => ({}) } });
  h.org.add(agent('ag_boss', 'Manager', { mode: 'manager', template: 'manager', createdAt: 1 }));
  const onboarding = new Onboarding({ services: () => h.services as RuntimeServices });
  return { ...h, settings, onboarding };
}

test('a new company: Secure and an unticked public library are preselected, and Start writes them', () => {
  const h = companyOnThisPc();
  const fresh = h.settings.get(); // as the window gets it: filled with the defaults, so no key is ever missing
  assert.deepEqual([fresh.security?.mode, fresh.library?.publish], ['trust', true], 'the settings defaults are unchanged');
  assert.deepEqual(aboutDefaults(fresh, h.chats.list()), { mode: 'secure', share: false });
  assert.deepEqual(untouchedStart(fresh, h.chats.list()), { security: securityDefaults('secure'), library: { publish: false } });
});

test('"Set up team again" keeps an existing company\'s mode and library setting, though its settings look like a new one\'s', () => {
  const h = companyOnThisPc();
  h.onboarding.start(); // the company ran once and stayed on Trust AI with sharing on
  h.onboarding.reset();
  const again = h.settings.get();
  assert.equal(again.onboarding.completed, false, 'the flag alone cannot tell');
  assert.deepEqual(aboutDefaults(again, h.chats.list()), { mode: 'trust', share: true });
  assert.deepEqual(untouchedStart(again, h.chats.list()), { security: undefined, library: undefined });
});

test('Start with Secure preselected and untouched says once what Secure means (task 3.4.14); a chosen mode or a company that ran before starts at once', () => {
  const base = { firstRun: true, chosen: undefined, mode: 'secure' as const, noted: false };
  assert.equal(needsSecureNote(base), true, 'first run, Secure untouched: the line first');
  assert.equal(needsSecureNote({ ...base, noted: true }), false, 'said once: Start starts');
  assert.equal(needsSecureNote({ ...base, chosen: 'secure' }), false, 'Secure clicked on purpose');
  assert.equal(needsSecureNote({ ...base, chosen: 'trust', mode: 'trust' }), false, 'Trust AI chosen');
  assert.equal(needsSecureNote({ ...base, firstRun: false }), false, '"Set up again" shows the mode in force, not a preselection');
});
