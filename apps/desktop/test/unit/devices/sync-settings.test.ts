// Settings as units of the version-vector sync (devices/sync/kinds/settings.ts, settings.ts), on the rig's devices: a PC
// that joins as CEO adopts the existing company's name, owner and picture even when its own devices section changes at
// the link (the live bug of 04.11.2026: the new company's empty profile overwrote the main PC's), and its own profile
// change before the first sync never clears the picture there (21.12.2026: the join's company name did); a change in one unit
// never resets another; at the first sync an empty text never clears the joiner's name (it goes back instead), while a
// text cleared later travels and stays cleared; a section only the joiner has reaches the other PC. B-080: a key of a
// known section this PC does not know (a newer PC's) is left out of the patch and kept with the section; 22.11.2026: one
// rule across versions – the sections keep the form PCs since 0.3.13 send (pinned below), every other key is its own
// unit, and what this PC does not know is kept as it came and travels on; a kept unit this PC learns (a later version)
// moves into settings.json without a change of its own. The security section stays on each PC, as does the Audio Port of calls
// (what belongs to one PC or one person: sync-scope.test.ts).

import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import type { Settings } from '../../../src/shared/model/system.ts';
import { settingsPatch, syncedSettings } from '../../../src/runtime/devices/sync/settings.ts';
import { followProfile, localProfile, profileLogins, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { SECTIONS } from '../../../src/runtime/settings/schema.ts';
import { scopeOf } from '../../../src/shared/model/settings-scope.ts';
import { link, makePc, Net, relink } from './sync-net.ts';
import { edit, heldOf, send, settled, unit, withSettings, withStore, type SettingsPc } from './sync-kinds-rig.ts';
import { UsageCount } from '../../../src/runtime/usage/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const AVATAR = 'a'.repeat(64);
const profileOf = (pc: SettingsPc) => pc.store.current.profile as unknown as Record<string, unknown>;

test('a PC that joins as CEO adopts the company name, the owner and the picture – its own devices change stays', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex', company: 'Berger', avatarFileId: AVATAR }, routing: { work: 'auto' }, devices: { peerPort: 1 } });
  const b = withStore(net, 'dev_b', { profile: { name: '', company: '' }, routing: { work: 'auto' }, devices: { peerPort: 2 } });
  edit(b, { devices: { peerPort: 3, peer: 'lan' } }); // the new company's link writes its devices section
  link(a, b);
  await settled();
  assert.deepEqual(profileOf(b), { name: 'Alex', company: 'Berger', avatarFileId: AVATAR }, 'the joiner takes the company\'s profile');
  assert.deepEqual(profileOf(a), { name: 'Alex', company: 'Berger', avatarFileId: AVATAR }, 'the existing PC keeps it');
  assert.equal((b.store.current.devices as unknown as { peerPort: number }).peerPort, 3, 'its own devices section stays');
});

test('21.12.2026: a PC that joins never clears the picture the company had – its profile change before the first sync merges there; a later clear still travels', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex', company: 'Berger' } });
  edit(a, { profile: { avatarFileId: AVATAR } }); // the person's picture, set long ago
  const b = withStore(net, 'dev_b', { profile: { name: '', company: '' } });
  b.device.addedAt = a.device.addedAt + 1_000; // the accepting PC adds it at the join
  edit(b, { profile: { company: 'Berger' } }); // devices/connect.ts joinedCompany, before the first sync
  edit(b, { profile: { name: 'Alex' } }); // and finishFirstRun
  const line = (pc: SettingsPc) => pc.sync.core.feed.get('settings', 'profile')!.l;
  assert.ok(line(b) > line(a), 'the joiner\'s change outranks the company\'s (live: its feed began later, feed.ts notes rows at their own time)');
  link(a, b);
  await settled();
  const alex = { name: 'Alex', company: 'Berger', avatarFileId: AVATAR };
  assert.deepEqual(profileOf(a), alex, 'the existing PC keeps its picture');
  assert.deepEqual(profileOf(b), alex, 'and the joiner gets it');
  edit(b, { profile: { avatarFileId: null } }, 10); // the person takes it out later, on the new PC
  await settled();
  for (const pc of [a, b]) assert.deepEqual(profileOf(pc), { name: 'Alex', company: 'Berger' }, `${pc.id}: the later clear travels`);
});

test('21.12.2026: a clear made on the joiner hours later reaches a PC that was away at the join – its first sync with the joiner brings nothing back', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex', company: 'Berger' } });
  const c = withStore(net, 'dev_c', { profile: { name: 'Alex', company: 'Berger' } });
  edit(a, { profile: { avatarFileId: AVATAR } });
  link(a, c);
  await settled();
  assert.equal(profileOf(c).avatarFileId, AVATAR);
  net.part(a, c); // C is away
  const b = withStore(net, 'dev_b', { profile: { name: '', company: '' } });
  b.device.addedAt = a.device.addedAt + 1_000;
  edit(b, { profile: { company: 'Berger', name: 'Alex' } });
  link(a, b);
  await settled();
  edit(b, { profile: { avatarFileId: null } }, 2 * 3_600_000); // the person takes the picture out, hours after the join
  await settled();
  link(b, c); // C comes back and meets the joiner first
  await settled();
  const cleared = { name: 'Alex', company: 'Berger' };
  for (const pc of [a, b, c]) assert.deepEqual(profileOf(pc), cleared, `${pc.id}: the clear stands`);
  net.together(a, c);
  relink(net);
  await settled();
  for (const pc of [a, b, c]) assert.deepEqual(profileOf(pc), cleared, `${pc.id}: after A and C meet again`);
});

test('a change in one unit never resets another: the later routing and the later name both win', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' }, routing: { work: 'auto' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' }, routing: { work: 'auto' } });
  link(a, b);
  await settled();
  net.part(a, b);
  edit(a, { profile: { name: 'Alex Berger' } }, 100);
  edit(b, { routing: { work: 'acc_1:gpt' } }, 900);
  net.together(a, b);
  relink(net);
  await settled();
  for (const pc of [a, b]) {
    assert.equal(profileOf(pc).name, 'Alex Berger', `${pc.id}: A's name stays`);
    assert.equal((pc.store.current.routing as unknown as { work: string }).work, 'acc_1:gpt', `${pc.id}: B's routing arrives`);
  }
});

test('two CEOs of one company are two people: each keeps their own name and picture, the company\'s name is shared', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex', company: 'Berger', avatarFileId: AVATAR, notes: 'short lines' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Mia', company: '' } });
  net.member('per_mia', 'Mia').role = 'ceo';
  link(a, b, 'per_mia');
  await settled();
  const alex = { name: 'Alex', company: 'Berger', avatarFileId: AVATAR, notes: 'short lines' };
  assert.deepEqual(profileOf(b), { name: 'Mia', company: 'Berger' }, 'the company\'s part only');
  assert.deepEqual(profileOf(a), alex, 'and nothing of Mia comes back');
  edit(a, { profile: { name: 'Alex Berger' } }, 100);
  await settled();
  assert.equal(profileOf(b).name, 'Mia');
  edit(b, { profile: { company: 'Berger Lab' } }, 100);
  await settled();
  assert.deepEqual(profileOf(a), { ...alex, name: 'Alex Berger', company: 'Berger Lab' }, 'a later company name still arrives');
});

test('one account on both PCs: a new name from the person\'s own PC renames their account here, its photo stays', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'autark-account-'));
  try {
    const first = path.join(dir, 'Autark');
    const app = { dataDir: first, companies: { first, dir: first + ' Companies' } };
    mkdirSync(first, { recursive: true });
    writeFileSync(path.join(first, 'settings.json'), JSON.stringify({ profile: { name: 'Alex' } }));
    profileLogins(app); // the start binds it
    saveProfile(app, 'Alex', 'data:image/jpeg;base64,abcd');
    const net = new Net();
    const a = withStore(net, 'dev_a', { profile: { name: 'Alex', company: 'Berger' } });
    const b = withStore(net, 'dev_b', { profile: { name: 'Alex', company: 'Berger' } });
    Object.assign(b.h.services, { host: { ...b.h.services.host, app } });
    link(a, b);
    await settled();
    edit(a, { profile: { name: 'Alex Berger' } }, 100);
    await settled();
    assert.equal(profileOf(b).name, 'Alex Berger');
    assert.deepEqual([localProfile(app)?.name, localProfile(app)?.photo], ['Alex Berger', 'data:image/jpeg;base64,abcd']);
    followProfile(app, (name) => assert.equal(name, 'Alex Berger', 'the next start keeps the new name'), assert.fail)();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('at the first sync an empty name never clears the joiner\'s name – it goes back; a section only the joiner has reaches the other', async () => {
  const net = new Net();
  const provider = { prv_1: { kind: 'openai', label: 'OpenAI', secretId: 'sec_1' } };
  const a = withStore(net, 'dev_a', { profile: { name: '', company: '' }, routing: { work: 'auto' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex', company: 'Berger' }, routing: { work: 'auto' }, providers: provider });
  link(a, b);
  await settled();
  assert.deepEqual(profileOf(b), { name: 'Alex', company: 'Berger' }, 'the joiner keeps its texts');
  assert.deepEqual(profileOf(a), { name: 'Alex', company: 'Berger' }, 'what it kept went back');
  for (const pc of [a, b]) assert.deepEqual(pc.store.current.providers, provider, `${pc.id}: the joiner's API connection`);
});

test('a text cleared later travels like any change and stays cleared on the PC that cleared it', async () => {
  const profile = { name: 'Alex', company: 'Berger', timezone: 'Europe/Vienna' };
  const cleared = { name: 'Alex', company: '' };
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile });
  const b = withStore(net, 'dev_b', { profile });
  link(a, b);
  await settled();
  edit(a, { profile: { company: '', timezone: null } }); // a text emptied, a key cleared
  await settled();
  for (const pc of [a, b]) assert.deepEqual(profileOf(pc), cleared, `${pc.id}: at once`);
  edit(b, { profile: { company: 'Berger', timezone: 'Europe/Vienna' } }, 10);
  await settled();
  for (const pc of [a, b]) assert.deepEqual(profileOf(pc), profile, `${pc.id}: set again on B`);
  net.part(a, b);
  edit(a, { profile: { company: '', timezone: null } }, 100); // A clears them while B is away
  net.together(a, b);
  relink(net);
  await settled();
  for (const pc of [a, b]) assert.deepEqual(profileOf(pc), cleared, `${pc.id}: after the link-up`);
});

test('a retired voice key (the reading voice, 17.12.2026) an older PC still sends is left out of the patch; the rest of its voice section arrives', () => {
  const local = { voice: { realtime: 'off' } } as unknown as Settings;
  assert.deepEqual(settingsPatch(local, { voice: { realtime: 'auto', ttsVoice: 'anna' } }), { voice: { realtime: 'auto' } });
  assert.deepEqual(settingsPatch(local, { voice: { realtime: 'off', ttsVoice: '5' } }), {}, 'nothing else changed: no patch');
});

test('the patch: a later copy makes the section equal; at the first sync the joiner merges and an empty text never replaces its own', () => {
  const local = { profile: { name: 'Lena', company: 'Berger', timezone: 'Europe/Vienna' }, voice: { vocabulary: ['y'], realtime: 'off' }, devices: { peerPort: 1 } } as unknown as Settings;
  const incoming = { profile: { name: '', company: null }, voice: { realtime: 'auto' } };
  assert.deepEqual(settingsPatch(local, incoming), { profile: { name: '', company: null, timezone: null }, voice: { vocabulary: null, realtime: 'auto' } }, 'a cleared text and a key the copy lacks follow');
  assert.deepEqual(settingsPatch(local, incoming, true), { voice: { realtime: 'auto' } }, 'merging: the texts and what only this PC has stay');
  assert.deepEqual(settingsPatch(local, { profile: { name: 'Lena Berg' } }), { profile: { name: 'Lena Berg', company: null, timezone: null } }, 'a set text replaces one');
  assert.deepEqual(settingsPatch(local, { devices: { peerPort: 9 } }), {}, 'this PC\'s own sections never change');
  const notes = { profile: { name: 'Alex', notes: 'du', deviceUse: 'Shared PC' } } as unknown as Settings;
  assert.deepEqual(settingsPatch(notes, { 'profile.deviceUse': '' }, true), {}, 'a joining PC has no advice yet');
  assert.deepEqual(settingsPatch(notes, { profile: { name: 'Alex' } }), {}, 'an older profile cannot erase the separate device note');
  assert.deepEqual(settingsPatch(notes, { 'profile.notes': '' }, true), {}, 'at the first sync an empty notes text never replaces one');
  assert.deepEqual(settingsPatch(notes, { 'profile.notes': 'Sie' }), { profile: { notes: 'Sie' } });
  assert.deepEqual(syncedSettings({ profile: { name: 'Alex', notes: 'du' } } as unknown as Settings), { profile: { name: 'Alex' }, 'profile.logoFileId': null, 'profile.notes': 'du', 'profile.deviceUse': null, 'profile.companyNote': null, 'ai.taskSpendUsd': null,
    'calls.floor': null, 'calls.roomDefaults': null, 'meetings.addresses': null, 'moonwalk.instructions': null, 'moonwalk.minutes': null, 'moonwalk.model': null, 'moonwalk.panel': null, 'moonwalk.pointer': null, 'moonwalk.slow': null, 'moonwalk.speed': null }, 'B-078: the notes are a unit of their own, the profile looks as before (main 266c38ee: a section added after BASE travels as null while unset)');
});

test('2.1.100: the person\'s own texts for models travel, one taken out goes everywhere; at the first link both PCs\' texts stay', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' }, routing: { work: 'auto', notes: { opus: 'code' } } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' }, routing: { work: 'auto', notes: { astra: 'songs' } } });
  const notesOf = (pc: SettingsPc) => pc.store.current.routing.notes;
  link(a, b);
  await settled();
  for (const pc of [a, b]) assert.deepEqual(notesOf(pc), { opus: 'code', astra: 'songs' }, `${pc.id}: both`);
  edit(b, { routing: { notes: { opus: null, astra: 'songs and films' } } }, 10);
  await settled();
  for (const pc of [a, b]) assert.deepEqual(notesOf(pc), { astra: 'songs and films' }, `${pc.id}: the one taken out does not come back`);
});

test('the security section stays on each PC; units of an older PC for it change nothing here and travel on as they came', async () => {
  const trust = { mode: 'trust', read: 'all', readFolders: [], money: 'yes' };
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' }, security: trust });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' }, security: trust });
  link(a, b);
  await settled();
  edit(a, { security: { mode: 'secure', read: 'chosen', readFolders: ['C:\\Docs'] } });
  edit(a, { profile: { name: 'Alexa' } });
  await settled();
  assert.deepEqual(b.store.current.security, trust, 'each PC keeps its own mode');
  assert.equal(profileOf(b).name, 'Alexa', 'the other sections still travel');
  await send(b, a, [unit(a, 'security', { mode: 'trust' }, 900, 99_000), unit(a, 'profile.pcAccess', 'careful', 901, 99_000)]);
  assert.deepEqual(profileOf(b), { name: 'Alexa' }, 'nothing of the old keys arrives');
  assert.equal((b.store.current.security as unknown as { mode: string }).mode, 'trust');
  assert.equal(await heldOf(b, 'profile.pcAccess'), 'careful', 'an unknown unit is kept as it came: it travels on for a PC that knows it');
});

test('B-080 and 22.11.2026: a newer PC\'s key in a known section is kept with it; an unknown unit is kept, replaced by a newer copy, never by an older one', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' }, voice: { realtime: 'off' }, routing: { work: 'auto' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' }, voice: { realtime: 'off' }, routing: { work: 'auto' } });
  link(a, b);
  await settled();
  const update = b.h.services.settings.update.bind(b.h.services.settings);
  b.h.services.settings.update = ((patch: Record<string, unknown>) => {
    if (JSON.stringify(patch).includes('dictation')) throw new Error('Invalid setting voice.dictation: expected a known key.'); // as the real store
    return update(patch as never);
  }) as typeof b.h.services.settings.update;
  await send(b, a, [unit(a, 'voice', { realtime: 'auto', dictation: 'local' }, 900, 9_000), unit(a, 'routing', { work: 'acc_1:gpt' }, 901, 9_000)]);
  assert.equal((b.store.current.voice as unknown as { realtime: string }).realtime, 'auto');
  assert.equal('dictation' in (b.store.current.voice as unknown as Record<string, unknown>), false);
  assert.equal((b.store.current.routing as unknown as { work: string }).work, 'acc_1:gpt', 'the other unit applies too');
  assert.deepEqual(await heldOf(b, 'voice'), { realtime: 'auto', dictation: 'local' }, 'the key this PC lacks travels on with the section');

  await send(b, a, [unit(a, 'voice.dictation', 'local', 910, 9_000)]);
  await settled();
  assert.deepEqual(b.store.current.voice, { realtime: 'auto' }, 'nothing of it in settings.json');
  assert.equal(await heldOf(b, 'voice.dictation'), 'local', 'kept');
  await send(b, a, [unit(a, 'voice.dictation', 'cloud', 911, 9_500)]);
  assert.equal(await heldOf(b, 'voice.dictation'), 'cloud', 'the newer copy');
  await send(b, a, [unit(a, 'voice.dictation', 'local', 905, 9_100)]);
  assert.equal(await heldOf(b, 'voice.dictation'), 'cloud', 'an older one never wins');
});

test('22.11.2026: a kept unit this PC knows now (a later version) moves into settings.json at the start – no change of its own goes out', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  new KvRepo(a.h.db).set('sync.settings', 'profile.deviceUse', { v: 'Shared PC' }, 1);
  new KvRepo(a.h.db).set('sync.settings', 'profile.notes', { v: 'du' }, 1); // kept by an earlier version that lacked the key
  const store = withSettings(a, { profile: { name: 'Alex' } });
  a.restart();
  assert.equal(store.current.profile.deviceUse, 'Shared PC');
  assert.equal((store.current.profile as unknown as { notes?: string }).notes, 'du', 'in settings.json now');
  assert.deepEqual(new KvRepo(a.h.db).list('sync.settings', ''), [], 'no longer kept');
  const before = a.sync.core.feed.get('settings', 'profile.notes');
  a.h.services.settings.update({ voice: { realtime: 'auto' } } as never);
  assert.deepEqual(a.sync.core.feed.get('settings', 'profile.notes'), before, 'the same version: no change of its own');
});

/**
 * 22.11.2026: the form of each section as PCs since 0.3.13 send it (frozen: devices/sync/settings.ts BASE). Every other
 * key of a section travels as its own unit – today profile.notes –, but for what belongs to one PC
 * (shared/model/settings-scope.ts 'device' and 'here').
 */
const SECTION_FORM: Record<string, string[]> = {
  profile: ['name', 'company', 'avatarFileId', 'timezone'],
  preferences: ['theme', 'enterSends'], // openAtLogin is each PC's own: only a copy as received names it
  notifications: ['enabled', 'sound', 'quietHours', 'pushFor'],
  voice: ['vocabulary', 'realtime'], // localStt is each PC's own, like openAtLogin. BASE in sync/settings.ts still names ttsVoice and localTts (retired 17.12.2026): kept frozen, they just never occur here (nor does its feedback section)
  routing: ['work', 'decision', 'voice', 'stt', 'tts', 'speech', 'image', 'video', 'music', 'sound', 'costMode', 'allowPaidFallback'],
  day: ['workStart', 'workEnd', 'bufferMin', 'planAt', 'aiHelps'],
  calendar: ['googleClientId', 'googleSecretId'],
  lifecycle: ['retention'],
  library: ['publish'],
  onboarding: ['completed', 'step'],
};
const staysHere = (path: string): boolean => ['device', 'here'].includes(scopeOf(path) ?? '');

test('22.11.2026: the sections keep the form PCs since 0.3.13 send; every other key – a new one too – is its own unit', () => {
  const settings = Object.fromEntries(SECTIONS.map((section) => [section.key, section.free ? { prv_1: { kind: 'openai' } } : Object.fromEntries(section.keys.map((key) => [key.key, `${section.key}.${key.key}`]))]));
  const shared = syncedSettings(settings as unknown as Settings);
  assert.equal(shared['preferences.sidebarWidth'], undefined, 'the window layout stays on each PC');
  assert.deepEqual(settingsPatch(settings as unknown as Settings, { 'preferences.relistCodexOnQuickRestart': true }), {});
  for (const key of ['calls.audioPort', 'calls.audioPortNumber', 'calls.phone']) assert.equal(shared[key], undefined, `${key}: a door into one PC stays there`);
  assert.deepEqual(settingsPatch(settings as unknown as Settings, { 'ai.memoryGb': 4 }), {}, '19.12.2026: a setting that is gone is not taken from an older PC');
  assert.deepEqual(settingsPatch(settings as unknown as Settings, { 'calls.audioPort': true, 'calls.audioPortNumber': 5555 }), {}, "another PC's port switch is not taken");
  assert.deepEqual(settingsPatch(settings as unknown as Settings, { feedback: { includeDiagnostics: false } }), {}, 'the section an older PC still sends changes nothing here');
  const units: string[] = [];
  for (const section of SECTIONS) {
    if (['devices', 'pwa', 'security', 'pointer', 'plugins'].includes(section.key)) { assert.equal(shared[section.key], undefined, `${section.key} stays on each PC`); continue; }
    if (section.free) { assert.deepEqual(shared[section.key], { prv_1: { kind: 'openai' } }, `${section.key} travels whole`); continue; }
    assert.deepEqual(Object.keys((shared[section.key] ?? {}) as object).sort(), [...(SECTION_FORM[section.key] ?? [])].sort(), `${section.key}: the frozen form (a section added later: units only)`);
    for (const key of section.keys) if (!SECTION_FORM[section.key]?.includes(key.key) && !staysHere(`${section.key}.${key.key}`)) units.push(`${section.key}.${key.key}`);
  }
  assert.deepEqual(Object.keys(shared).filter((name) => name.includes('.')).sort(), units.sort(), 'each other key as its own unit');
  assert.ok(units.includes('profile.notes'), 'a key older PCs know as a unit');
  assert.ok(!units.includes('notifications.computerUse') && !units.includes('preferences.keepPcAwake'), 'what belongs to one PC is no unit any more');
  assert.ok(!units.some((name) => name.startsWith('usage.')), 'the usage switch is gone (20.12.2026): nothing of it travels');
  assert.ok(units.includes('notifications.ringtone'), 'the ring tone (wish 18.12.2026) is the person\'s on each of their PCs');
});

test('the beta switch follows the person to their other PC, on and off again', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' } });
  link(a, b);
  await settled();
  for (const on of [true, false]) {
    edit(a, { preferences: { betaVersions: on } });
    await settled();
    assert.equal(b.store.current.preferences.betaVersions, on);
  }
});

test('review 07.12.2026 P4-4: switching the Audio Port on here opens nothing on the other PC; the other call settings travel', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' } });
  link(a, b);
  await settled();
  edit(a, { calls: { audioPort: true, audioPortNumber: 5555, floor: { mode: 'off' } } });
  await settled();
  assert.deepEqual((b.store.current as unknown as { calls: Record<string, unknown> }).calls, { floor: { mode: 'off' } });
  await send(b, a, [unit(a, 'calls.audioPort', true, 900, 99_000)]); // a PC on an older build still sends it
  assert.equal((b.store.current as unknown as { calls: Record<string, unknown> }).calls.audioPort, undefined);
  assert.equal(await heldOf(b, 'calls.audioPort'), undefined, 'and it goes no further');
});

test('20.12.2026: every install counts – an older PC that still sends "Count my use" off changes nothing; AUTARK_NO_COUNT stays a test override', async () => {
  delete process.env.AUTARK_NO_COUNT;
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' } });
  link(a, b);
  await settled();
  // b's counter reads b's own settings, as the app's does; `sent` collects what would go to the counter
  const sent: string[] = [];
  let hours = 0;
  const folder = mkdtempSync(path.join(tmpdir(), 'usage-sync-'));
  const counter = new UsageCount({
    services: () => ({
      clock: { now: () => Date.UTC(2026, 11, 10, 12) + hours * 3_600_000 }, settings: { get: () => b.store.current },
      paths: { data: folder, resources: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../resources') }, host: { app: { packaged: true } },
    }) as unknown as RuntimeServices,
    run: (async (url: unknown) => { sent.push(String(url)); return new Response('{}', { status: 200 }); }) as typeof fetch, platform: 'win32',
  });
  const touch = async () => { counter.touch(); await new Promise((resolve) => setTimeout(resolve, 30)); };
  await touch();
  assert.equal(sent.length, 1, 'b counts');
  await send(b, a, [unit(a, 'usage.count', false, 900, 99_000)]); // a PC on an older build still sends its switch
  assert.equal('usage' in (b.store.current as object), false, 'the old switch is not taken');
  hours = 1;
  await touch();
  assert.equal(sent.length, 2, 'b counts in the next hour all the same');
  try {
    process.env.AUTARK_NO_COUNT = '1';
    hours = 2;
    await touch();
    assert.equal(sent.length, 2, 'AUTARK_NO_COUNT (dev/test) sends nothing');
  } finally { delete process.env.AUTARK_NO_COUNT; rmSync(folder, { recursive: true, force: true }); }
});
