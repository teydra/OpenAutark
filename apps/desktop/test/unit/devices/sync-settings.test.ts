// Settings as units of the version-vector sync (devices/sync/kinds/settings.ts, settings.ts), on the rig's devices: a PC
// that joins as CEO adopts the existing company's name, owner and picture even when its own devices section changes at
// the link (the live bug of 04.11.2026: the new company's empty profile overwrote the main PC's); a change in one unit
// never resets another; at the first sync an empty text never clears the joiner's name (it goes back instead), while a
// text cleared later travels and stays cleared; a section only the joiner has reaches the other PC. B-080: a key of a
// known section this PC does not know (a newer PC's) is left out of the patch and kept with the section; 22.11.2026: one
// rule across versions – the sections keep the form PCs since 0.3.13 send (pinned below), every other key is its own
// unit, and what this PC does not know is kept as it came and travels on; a kept unit this PC learns (a later version)
// moves into settings.json without a change of its own. The security section stays on each PC, as does the Audio Port of calls.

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
import { link, makePc, Net, relink, settle, type Pc } from './sync-net.ts';
import { withSettings } from './sync-kinds-rig.ts';
import { UsageCount } from '../../../src/runtime/usage/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const AVATAR = 'a'.repeat(64);
type SettingsPc = Pc & { store: { current: Settings } };

/** A device with a settings store, its sync started again so the settings kind is on. */
function withStore(net: Net, id: string, settings: Record<string, unknown>): SettingsPc {
  const pc = makePc(net, id);
  const store = withSettings(pc, settings);
  pc.restart();
  return Object.assign(pc, { store });
}
const profileOf = (pc: SettingsPc) => pc.store.current.profile as unknown as Record<string, unknown>;
/** A settings edit on `pc`, `later` ms after now (any keys: the fake store takes them like the real one's patch). */
const edit = (pc: SettingsPc, patch: Record<string, unknown>, later = 1) => { pc.h.clock.advance(later); pc.h.services.settings.update(patch as never); };
const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };
/** A unit as `from` would send it (its stamp `c`, its time `later` ms after now). */
const unit = (from: Pc, name: string, value: unknown, c: number, later: number) => ({ k: 'settings', id: name, l: c, by: from.id, at: from.h.clock.now() + later, s: { value } });
const send = (to: Pc, from: Pc, rows: unknown[]) => to.sync.receive(rows, from.id);
/** What `pc` holds of a unit (what goes on from it). */
const heldOf = async (pc: Pc, name: string) => (await pc.sync.core.kinds.get('settings')!.read(name))?.value;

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

test('two CEOs of one company are two people: each keeps their own name, picture and language, the company\'s name is shared', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex', company: 'Berger', avatarFileId: AVATAR, language: 'de', notes: 'short lines' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Mia', company: '', language: 'en' } });
  net.member('per_mia', 'Mia').role = 'ceo';
  link(a, b, 'per_mia');
  await settled();
  const alex = { name: 'Alex', company: 'Berger', avatarFileId: AVATAR, language: 'de', notes: 'short lines' };
  assert.deepEqual(profileOf(b), { name: 'Mia', company: 'Berger', language: 'en' }, 'the company\'s part only');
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
  const voice = { realtime: 'off', localStt: 'whisper', vocabulary: ['x'] };
  const net = new Net();
  const a = withStore(net, 'dev_a', { voice });
  const b = withStore(net, 'dev_b', { voice });
  link(a, b);
  await settled();
  edit(a, { voice: { localStt: '', vocabulary: null } }); // no local speech recognition, a key cleared
  await settled();
  for (const pc of [a, b]) assert.deepEqual(pc.store.current.voice, { realtime: 'off', localStt: '' }, `${pc.id}: at once`);
  edit(b, { voice: { localStt: 'whisper', vocabulary: ['x'] } }, 10);
  await settled();
  for (const pc of [a, b]) assert.deepEqual(pc.store.current.voice, voice, `${pc.id}: set again on B`);
  net.part(a, b);
  edit(a, { voice: { localStt: '', vocabulary: null } }, 100); // A clears them while B is away
  net.together(a, b);
  relink(net);
  await settled();
  for (const pc of [a, b]) assert.deepEqual(pc.store.current.voice, { realtime: 'off', localStt: '' }, `${pc.id}: after the link-up`);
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
  const notes = { profile: { name: 'Alex', notes: 'du' } } as unknown as Settings;
  assert.deepEqual(settingsPatch(notes, { 'profile.notes': '' }, true), {}, 'at the first sync an empty notes text never replaces one');
  assert.deepEqual(settingsPatch(notes, { 'profile.notes': 'Sie' }), { profile: { notes: 'Sie' } });
  assert.deepEqual(syncedSettings({ profile: { name: 'Alex', notes: 'du' } } as unknown as Settings), { profile: { name: 'Alex' }, 'profile.logoFileId': null, 'profile.notes': 'du', 'pointer.pace': null, 'ai.partsAtOnce': null, 'ai.taskSpendUsd': null,
    'calls.stopWords': null, 'calls.resumeWords': null, 'calls.floor': null, 'meetings.addresses': null }, 'B-078: the notes are a unit of their own, the profile looks as before (main 266c38ee: a section added after BASE travels as null while unset)');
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
  new KvRepo(a.h.db).set('sync.settings', 'profile.notes', { v: 'du' }, 1); // kept by an earlier version that lacked the key
  const store = withSettings(a, { profile: { name: 'Alex' } });
  a.restart();
  assert.equal((store.current.profile as unknown as { notes?: string }).notes, 'du', 'in settings.json now');
  assert.deepEqual(new KvRepo(a.h.db).list('sync.settings', ''), [], 'no longer kept');
  const before = a.sync.core.feed.get('settings', 'profile.notes');
  a.h.services.settings.update({ voice: { realtime: 'auto' } } as never);
  assert.deepEqual(a.sync.core.feed.get('settings', 'profile.notes'), before, 'the same version: no change of its own');
});

/** The pointer speed of a device (main 266c38ee: an optional section added after BASE, it travels as the unit pointer.pace). */
const paceOn = (pc: SettingsPc) => (pc.store.current as unknown as { pointer?: { pace?: number } }).pointer?.pace;

test('the pointer speed follows to the other PC, and "Default" (the speed cleared) clears it there too', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' } });
  link(a, b);
  await settled();
  edit(a, { pointer: { pace: 0.5 } });
  await settled();
  assert.equal(paceOn(b), 0.5);
  edit(a, { pointer: { pace: null } }, 10);
  await settled();
  assert.equal(paceOn(b), undefined, 'cleared there');
  assert.equal(paceOn(a), undefined, 'and the old speed does not come back');
});

test('a joining PC keeps a pointer speed only it had', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' }, pointer: { pace: 0.7 } });
  link(a, b);
  await settled();
  assert.equal(paceOn(b), 0.7, 'the joiner keeps it');
  assert.equal(paceOn(a), 0.7, 'and it travels back');
});
/**
 * 22.11.2026: the form of each section as PCs since 0.3.13 send it (frozen: devices/sync/settings.ts BASE). Every other
 * key of a section travels as its own unit without an entry anywhere – today profile.notes and notifications.computerUse.
 */
const SECTION_FORM: Record<string, string[]> = {
  profile: ['name', 'company', 'avatarFileId', 'language', 'timezone'],
  preferences: ['theme', 'enterSends', 'openAtLogin'], // the window layout never travels
  notifications: ['enabled', 'sound', 'quietHours', 'pushFor'],
  voice: ['vocabulary', 'realtime', 'localStt'], // BASE in sync/settings.ts still names ttsVoice and localTts (retired 17.12.2026): kept frozen, they just never occur here (nor does its feedback section)
  routing: ['work', 'decision', 'voice', 'stt', 'tts', 'speech', 'image', 'video', 'music', 'sound', 'costMode', 'allowPaidFallback'],
  day: ['workStart', 'workEnd', 'bufferMin', 'planAt', 'aiHelps'],
  calendar: ['googleClientId', 'googleSecretId'],
  lifecycle: ['retention'],
  library: ['publish'],
  onboarding: ['completed', 'step'],
};
const LOCAL_PREFERENCE_KEYS = ['sidebarOpen', 'sidebarWidth', 'workspaceOpen', 'workspaceWidth', 'relistCodexOnQuickRestart'];

test('22.11.2026: the sections keep the form PCs since 0.3.13 send; every other key – a new one too – is its own unit', () => {
  const settings = Object.fromEntries(SECTIONS.map((section) => [section.key, section.free ? { prv_1: { kind: 'openai' } } : Object.fromEntries(section.keys.map((key) => [key.key, `${section.key}.${key.key}`]))]));
  const shared = syncedSettings(settings as unknown as Settings);
  assert.equal(shared['preferences.sidebarWidth'], undefined, 'the window layout stays on each PC');
  assert.deepEqual(settingsPatch(settings as unknown as Settings, { 'preferences.relistCodexOnQuickRestart': true }), {});
  for (const key of ['calls.audioPort', 'calls.audioPortNumber', 'calls.phone']) assert.equal(shared[key], undefined, `${key}: a door into one PC stays there`);
  assert.equal(shared['ai.memoryGb'], undefined, 'the memory Autark may use is a number of one PC');
  assert.deepEqual(settingsPatch(settings as unknown as Settings, { 'ai.memoryGb': 4 }), {});
  assert.deepEqual(settingsPatch(settings as unknown as Settings, { 'calls.audioPort': true, 'calls.audioPortNumber': 5555 }), {}, "another PC's port switch is not taken");
  assert.deepEqual(settingsPatch(settings as unknown as Settings, { feedback: { includeDiagnostics: false } }), {}, 'the section an older PC still sends changes nothing here');
  const units: string[] = [];
  for (const section of SECTIONS) {
    if (['devices', 'pwa', 'security'].includes(section.key)) { assert.equal(shared[section.key], undefined, `${section.key} stays on each PC`); continue; }
    if (section.free) { assert.deepEqual(shared[section.key], { prv_1: { kind: 'openai' } }, `${section.key} travels whole`); continue; }
    assert.deepEqual(Object.keys((shared[section.key] ?? {}) as object).sort(), [...(SECTION_FORM[section.key] ?? [])].sort(), `${section.key}: the frozen form (a section added later: units only)`);
    for (const key of section.keys) if (!SECTION_FORM[section.key]?.includes(key.key) && !(section.key === 'preferences' && LOCAL_PREFERENCE_KEYS.includes(key.key)) && !(section.key === 'calls' && (key.key.startsWith('audioPort') || key.key === 'phone')) && !(section.key === 'ai' && key.key === 'memoryGb')) units.push(`${section.key}.${key.key}`);
  }
  assert.deepEqual(Object.keys(shared).filter((name) => name.includes('.')).sort(), units.sort(), 'each other key as its own unit');
  assert.ok(units.includes('profile.notes') && units.includes('notifications.computerUse'), 'the two keys older PCs know as units');
  assert.ok(units.includes('usage.count'), 'the usage switch (10.12.2026) travels as its own unit');
});

test('review 07.12.2026 P4-4: switching the Audio Port on here opens nothing on the other PC; the other call settings travel', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' } });
  link(a, b);
  await settled();
  edit(a, { calls: { audioPort: true, audioPortNumber: 5555, stopWords: ['halt'] } });
  await settled();
  assert.deepEqual((b.store.current as unknown as { calls: Record<string, unknown> }).calls, { stopWords: ['halt'] });
  await send(b, a, [unit(a, 'calls.audioPort', true, 900, 99_000)]); // a PC on an older build still sends it
  assert.equal((b.store.current as unknown as { calls: Record<string, unknown> }).calls.audioPort, undefined);
  assert.equal(await heldOf(b, 'calls.audioPort'), undefined, 'and it goes no further');
});

test('10.12.2026 (22.1.26): "Count my use anonymously" is one value – off on one PC, the other PC sends no count after the sync; AUTARK_NO_COUNT still wins', async () => {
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
  assert.equal((b.store.current as Settings).usage?.count ?? true, true, 'default: on');
  await touch();
  assert.equal(sent.length, 1, 'on (the default): b counts');
  edit(a, { usage: { count: false } });
  await settled();
  assert.equal((b.store.current as Settings).usage?.count, false, 'the choice reached the other PC');
  hours = 1;
  await touch();
  assert.equal(sent.length, 1, 'off on a, so b sends no count in the next hour');
  edit(a, { usage: { count: true } });
  await settled();
  await touch();
  assert.equal(sent.length, 2, 'on again travels too: b counts again');
  try {
    process.env.AUTARK_NO_COUNT = '1';
    hours = 2;
    await touch();
    assert.equal(sent.length, 2, 'AUTARK_NO_COUNT forces off whatever the setting says');
  } finally { delete process.env.AUTARK_NO_COUNT; rmSync(folder, { recursive: true, force: true }); }
});
