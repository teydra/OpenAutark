// Settings audit 23.10.: every phone changes preferences and notifications. The PC's own preferences (login item,
// keeping it awake) change the PC: owner 12.11.2026 – my securely paired phone reaches all my settings; a
// plain-LAN device does not. B-084 / Einfach-Runde 2 (owner 30.11.2026: the rules apply to everyone): on a secure
// transport (my phone app) a device writes every section like the owner; on plain LAN only the look and notifications.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { record } from '../devices/sync-net.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { OWNER, TestClient, rpcFixture } from './s1-helpers.ts';

const phoneScope: ClientScope = { kind: 'device', deviceId: 'dev_keys', secure: true };

test('a plain-LAN device may not change the PC preferences; the secure phone and the owner may; other preferences stay open', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const lan = new TestClient(f.server, { ...phoneScope, deviceId: 'dev_lan_prefs', secure: false });
  const phone = new TestClient(f.server, phoneScope);
  const before = f.services.settings.get().preferences;
  for (const key of ['openAtLogin', 'keepPcAwake', 'wakeForWork', 'closeUnused', 'relistCodexOnQuickRestart'] as const) {
    const refused = await lan.request('settings.update', { preferences: { theme: 'dark', [key]: !before[key] } });
    assert.equal(refused.error?.code, 'forbidden', key);
    assert.equal((refused.error?.details as { key?: string } | undefined)?.key, key);
  }
  assert.deepEqual(f.services.settings.get().preferences, before, 'nothing of a refused patch is stored');
  const pc = await phone.call<Settings>('settings.update', { preferences: { openAtLogin: !before.openAtLogin } });
  assert.equal(pc.preferences.openAtLogin, !before.openAtLogin, 'my secure phone changes the PC preferences');
  const changed = await phone.call<Settings>('settings.update', { preferences: { theme: 'dark', enterSends: false }, notifications: { sound: false } });
  assert.equal(changed.preferences.theme, 'dark');
  assert.equal(changed.preferences.enterSends, false);
  assert.equal(changed.notifications.sound, false);
  const owner = new TestClient(f.server, OWNER);
  const mine = await owner.call<Settings>('settings.update', { preferences: { openAtLogin: true } });
  assert.equal(mine.preferences.openAtLogin, true);
});

test('B-084: a secure device (my phone app) may write routing, voice, devices – every section; a LAN device may not', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const before = f.services.settings.get();
  const patch = { routing: { allowPaidFallback: !before.routing.allowPaidFallback }, voice: { realtime: before.voice.realtime === 'auto' ? 'off' : 'auto' }, devices: { findable: before.devices.findable === false } };
  const lan = new TestClient(f.server, { ...phoneScope, deviceId: 'dev_lan', secure: false });
  for (const [section, value] of Object.entries(patch)) {
    const refused = await lan.request('settings.update', { [section]: value });
    assert.equal(refused.error?.code, 'forbidden', `LAN ${section}`);
    assert.match(refused.error?.message ?? '', /Open the HTTPS address/);
    assert.equal(refused.error?.details?.needsSecure, true);
  }
  assert.equal((await lan.request('settings.update', { profile: { name: 'X' } })).error?.code, 'forbidden');
  assert.deepEqual(f.services.settings.get(), before, 'nothing of a refused patch is stored');
  assert.equal((await lan.call<Settings>('settings.update', { notifications: { sound: false } })).notifications.sound, false, 'notifications stay open on LAN');
  const phone = new TestClient(f.server, phoneScope);
  const changed = await phone.call<Settings>('settings.update', patch);
  assert.equal(changed.routing.allowPaidFallback, patch.routing.allowPaidFallback);
  assert.equal(changed.voice.realtime, patch.voice.realtime);
  assert.equal(changed.devices.findable, patch.devices.findable);
  assert.equal((await phone.call<Settings>('settings.update', { library: { publish: false } })).library?.publish, false, 'every section from the secure phone (Einfach-Runde 2)');
  assert.equal((await phone.call<Settings>('settings.update', { preferences: { openAtLogin: true } })).preferences.openAtLogin, true, 'the secure phone sets the PC login item');
  assert.equal((await lan.request('settings.update', { preferences: { openAtLogin: false } })).error?.code, 'forbidden', 'plain LAN does not');
  assert.equal((await phone.call<Settings>('settings.update', { pointer: { pace: 0.5 } })).pointer?.pace, 0.5, 'the secure phone sets the pointer speed (Settings › General)');
  assert.equal((await lan.request('settings.update', { pointer: { pace: 2 } })).error?.code, 'forbidden', 'plain LAN does not set the pointer speed');
});

test('on a current PC the phone reads the picked call voice and its own pick saves (voice.engine, calls)', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  f.services.settings.update({ voice: { engine: 'codex-live' } }); // ChatGPT chosen on the PC
  const phone = new TestClient(f.server, phoneScope);
  assert.equal((await phone.call<Settings>('settings.get', {})).voice.engine, 'codex-live', 'the phone shows the PC\'s pick, not Auto');
  assert.equal((await phone.call<Settings>('settings.update', { voice: { engine: 'gpt-live' } })).voice.engine, 'gpt-live');
  assert.equal(f.services.settings.get().voice.engine, 'gpt-live', 'the phone\'s pick is the PC\'s');
  const calls = await phone.call<Settings>('settings.update', { calls: { floor: { mode: 'off' } } });
  assert.deepEqual(calls.calls?.floor, { mode: 'off' });
  assert.equal((await phone.call<Settings>('settings.update', { ai: { taskSpendUsd: 3 } })).ai?.taskSpendUsd, 3, 'and Settings › AI');
});

test('mobile owner settings: secure settings device edits profile/day, other callers do not acquire owner authority', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const patch = { profile: { name: 'Mobile owner', company: 'Example' }, day: { workStart: '08:00', workEnd: '17:00', planAt: '07:30' }, preferences: { keepPcAwake: false } };
  for (const scope of [
    { ...phoneScope, secure: false },
    { kind: 'person', personId: 'per_example', deviceId: 'dev_person', tokenId: 'token_example', secure: true } as ClientScope,
  ]) {
    const before = f.services.settings.get();
    const client = new TestClient(f.server, scope);
    assert.equal((await client.request('settings.update', patch)).error?.code, 'forbidden');
    assert.deepEqual(f.services.settings.get(), before, 'refused patch has no partial effect');
  }
  const phone = new TestClient(f.server, phoneScope);
  const saved = await phone.call<Settings>('settings.update', patch);
  assert.equal(saved.profile.name, patch.profile.name);
  assert.equal(saved.profile.company, patch.profile.company);
  assert.equal(saved.day?.workStart, '08:00');
  assert.equal(saved.preferences.keepPcAwake, false);
  assert.equal((await phone.request('settings.update', { day: { keepAwake: true } })).error?.code, 'bad_request', 'the legacy key is not writable');
  const before = f.services.settings.get();
  const lan = new TestClient(f.server, { ...phoneScope, deviceId: 'dev_lan_host', secure: false });
  assert.equal((await lan.request('settings.update', { preferences: { theme: 'dark', openAtLogin: !before.preferences.openAtLogin } })).error?.code, 'forbidden');
  assert.equal((await lan.request('settings.update', { preferences: { keepPcAwake: true } })).error?.code, 'forbidden');
  assert.deepEqual(f.services.settings.get(), before, 'a plain-LAN PC preference refuses the whole patch');
});

test('a paired phone can still edit my profile, but not the company card after this PC joins as a seat', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const phone = new TestClient(f.server, phoneScope);
  const card = { company: 'Northlight', logoFileId: 'a'.repeat(64) };
  await phone.call('settings.update', { profile: { ...card, name: 'Alex' } });
  const before = f.services.settings.get().profile;
  const repo = new DevicesRepo(f.db);
  repo.upsert(record('dev_here', { self: true }));
  repo.upsert(record('dev_company', { joinedAs: 'employee', pairedAt: f.clock.now(), status: 'offline' }));

  for (const profile of [{ company: 'Old name', name: 'Sam' }, { company: null }, { logoFileId: 'b'.repeat(64) }, { logoFileId: null }, null]) {
    const reply = await phone.request('settings.update', { profile });
    assert.equal(reply.error?.code, 'forbidden', JSON.stringify(profile));
    assert.deepEqual(f.services.settings.get().profile, before, 'a refused patch changes nothing');
  }
  await phone.call('settings.update', { profile: { ...card, name: 'Sam' } });
  assert.deepEqual(f.services.settings.get().profile, { ...before, name: 'Sam' }, 'the phone may send the unchanged card back');
  const photo = 'c'.repeat(64);
  await phone.call('settings.update', { profile: { avatarFileId: photo } });
  assert.equal(f.services.settings.get().profile.avatarFileId, photo);

  // The card itself writes through the store. A phone can echo an absent logo as null.
  f.services.settings.update({ profile: { logoFileId: null as unknown as undefined } });
  const saved = await phone.call<Settings>('settings.update', { profile: { logoFileId: null, name: 'Sam Lee' } });
  assert.equal(saved.profile.name, 'Sam Lee');
  assert.equal(saved.profile.logoFileId, undefined);
});

test("the global cost mode is the owner's and his secure phone's (like settings.update's routing, B-084); a plain LAN browser keeps agent costs and the other global fields", async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const phone = new TestClient(f.server, phoneScope);
  const lan = new TestClient(f.server, { ...phoneScope, deviceId: 'dev_lan', secure: false });
  const refused = await lan.request('models.setPolicy', { policy: { costMode: 'best', effort: 'high' } });
  assert.equal(refused.error?.code, 'forbidden', 'a plain LAN browser does not set the global cost mode');
  assert.equal(f.extras.policyStore.size, 0, 'nothing of the refused policy is stored');
  await phone.call('models.setPolicy', { policy: { costMode: 'economy' } });
  assert.equal(f.extras.policyStore.get('|')?.costMode, 'economy', 'B-083/B-084: the secure phone with settings sets it like settings.update routing');
  await phone.call('models.setPolicy', { policy: { effort: 'high' } });
  await phone.call('models.setPolicy', { agentId: 'ag_01jab3k9z7mx2c4q', policy: { costMode: 'economy' } });
  assert.deepEqual(f.extras.policyStore.get('ag_01jab3k9z7mx2c4q|'), { costMode: 'economy' });
  await new TestClient(f.server, OWNER).call('models.setPolicy', { policy: { costMode: 'best' } });
  assert.equal(f.extras.policyStore.get('|')?.costMode, 'best', 'the owner may (policies.ts moves it into routing)');
});

test('my secure phone shows the PC behaviour rows under the PC\'s name, not as its own', () => {
  const source = readFileSync(new URL('../../../src/ui/settings/PcBehavior.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('const mine = !!bridge || canEditOwnerSettings();'), 'the PC\'s window or an owner-capable phone');
  assert.ok(source.includes("title={PLACE === 'pc' ? 'Behavior' : pcTitle(pc)}"), 'on the phone the group is headed with the PC');
  assert.ok(source.includes("systemInfo.value?.platform === 'win32'"), 'the label follows the PC, not the phone');
});
