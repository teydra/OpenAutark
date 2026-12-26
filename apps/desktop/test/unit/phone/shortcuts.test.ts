// phone.shortcuts and the shortcut of phone.open: what the list says, how a few words find an entry, and that phone.open opens only what
// this phone lists. The phone is a pretend one and its apps are made up; how the list is read: phone-entries.test.ts.
// Owns: these assertions and the rig. Never: adb or a real phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import type { GateRequest } from '../../../src/runtime/security/gate-types.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { PhoneEntries, PhoneOpenTarget } from '../../../src/runtime/phone/driver.ts';
import { PhoneRouteRefused } from '../../../src/runtime/phone/entries.ts';
import { SHORTCUTS_SINCE } from '../../../src/runtime/phone/old-app.ts';
import { SETTINGS_PAGES } from '../../../src/runtime/phone/settings-pages.ts';
import { itemsOf, phoneShortcuts, search, type Shortcut } from '../../../src/runtime/phone/shortcuts.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { ctxFor, setup } from '../tools/helpers.ts';

const BOUNDED = { timeout: 20_000 };
type Args = Record<string, unknown>;

const CHAT = 'org.example.chat';
const SETTINGS = 'com.android.settings';
const NOTIFY = 'android.settings.APP_NOTIFICATION_SETTINGS';
const page = (action: string, app?: 'needs') => ({ action, package: SETTINGS, ...(app ? { app } : {}) });
const titleOf = (action: string) => SETTINGS_PAGES.find((item) => item.action === action)!.title;

const PHONE: PhoneEntries = {
  apps: [
    { package: CHAT, activity: `${CHAT}.Main`, label: 'Parrot Chat' },
    { package: 'org.example.tools', activity: 'org.example.tools.Ruler', label: 'Ruler' },
    { package: 'org.example.tools', activity: 'org.example.tools.Torch', label: 'Torch' },
    { package: 'com.sample.music', activity: 'com.sample.music.Player', label: 'Blue Music' },
  ],
  settings: [page('android.settings.SETTINGS'), page('android.settings.BLUETOOTH_SETTINGS'), page('android.settings.WIFI_SETTINGS'), page('android.settings.APPLICATION_DETAILS_SETTINGS', 'needs'), page(NOTIFY, 'needs')],
  shortcuts: [
    { package: CHAT, id: 'new_chat', label: 'New chat' },
    { package: CHAT, id: 'mia', label: 'Call Mia' },
    { package: CHAT, id: 'startVideoCall', label: 'Mia' },
    { package: CHAT, id: 'x2', label: 'Mia anrufen' },
    { package: CHAT, id: 'recent', label: 'Recent calls' },
    { package: 'com.sample.music', id: 'mix', label: 'Shuffle all' },
  ],
};

/** The phone tools behind the real registry and gate. `reads`: each time the list was asked for, and whether it had to be read again. */
function rig(options: { entries?: PhoneEntries | null; cached?: boolean; later?: PhoneEntries; security?: Args; front?: string } = {}) {
  const h = setup();
  h.settings.update({ profile: { name: 'Mia' }, security: securityDefaults('trust') } as never);
  const opened: PhoneOpenTarget[] = [];
  const devices: unknown[] = [];
  const reads: boolean[] = [];
  const phone = {
    available: async () => true,
    devices: async () => [{ serial: 'S1', state: 'device' }],
    state: async () => ({ serial: 'S1', interactive: true, locked: false, biometric: false, front: { pkg: 'com.front' } }),
    appFor: async (_serial: unknown, open?: { package?: string }) => ({ pkg: open?.package ?? 'com.front' }),
    open: async (serial: unknown, target: PhoneOpenTarget) => { devices.push(serial); opened.push(target); return options.front ? { opened: SETTINGS, front: options.front } : SETTINGS; },
    ...(options.entries === null ? {} : { entries: async (_serial: unknown, _step: unknown, fresh = false) => {
      reads.push(fresh);
      return fresh ? options.later ?? options.entries ?? PHONE : { ...(options.entries ?? PHONE), ...(options.cached ? { cached: true } : {}) };
    } }),
  };
  const security = new Security({ services: () => h.services as never, waitMs: 5_000 });
  (h.services as unknown as Args).security = security;
  const gate: Array<Pick<GateRequest, 'capability' | 'job' | 'scope'>> = [];
  const asked = security.gate.bind(security);
  security.gate = (request: GateRequest) => { gate.push({ capability: request.capability, job: request.job, scope: request.scope }); return asked(request); };
  const registry = new Registry({ services: () => h.services });
  for (const tool of phoneTools(phone as never)) registry.register({ ...tool, worksWhen: undefined });
  if (options.security) h.settings.update({ security: { ...securityDefaults('secure'), ...options.security } } as never);
  let calls = 0;
  const call = async (name: string, args: Args) => {
    gate.length = 0;
    const out = await registry.call(name, args, ctxFor(h, { mode: 'computer' }), `call_${++calls}`);
    return { out, told: (out.structured ?? {}) as Args, text: out.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n') };
  };
  const find = async (args: Args) => ((await call('phone.shortcuts', args)).told.entries ?? []) as Shortcut[];
  const decline = async (): Promise<string> => {
    for (let n = 0; n < 400; n++) {
      const [request] = security.requests();
      if (request) { security.answer(request.id, 'decline'); return request.capability; }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('nobody asked');
  };
  return { registry, call, find, decline, opened, devices, reads, gate, scope: (args: Args) => registry.get('phone.open')!.needs!.scope!(args as never, ctxFor(h, { mode: 'computer' })) };
}

test('without words it counts and names the apps; a kind names its own, and app shortcuts tell only which apps have some', BOUNDED, async () => {
  const h = rig();
  const all = (await h.call('phone.shortcuts', {})).told;
  assert.deepEqual(all.counts, { app: 4, settings: 5, shortcut: 3, place: 3 });
  assert.equal(all.apps, 'Parrot Chat, Ruler, Torch, Blue Music');
  assert.equal(all.entries, undefined, 'never a list of everything');
  assert.match(String((await h.call('phone.shortcuts', { kind: 'settings' })).told.pages), /Bluetooth/);
  const own = await h.call('phone.shortcuts', { kind: 'shortcut' });
  assert.equal(own.told.shortcutsIn, 'Parrot Chat, Blue Music');
  assert.doesNotMatch(own.text, /Mia|New chat/, 'their titles may name people');
  assert.equal(h.registry.get('phone.shortcuts')!.wire!({ find: 'x' } as never)!.since, SHORTCUTS_SINCE);
});

test('a few words find the entry, best first: a page, a page about one app, an app\'s own shortcut, a place', BOUNDED, async () => {
  const h = rig();
  for (const [args, first] of [
    [{ find: 'bluetooth' }, 'settings:android.settings.BLUETOOTH_SETTINGS'],
    [{ find: 'wifi' }, 'settings:android.settings.WIFI_SETTINGS'],
    [{ find: 'notifications of Parrot' }, `settings:${NOTIFY}?package=${CHAT}`],
    [{ find: 'Benachrichtigungen von Parrot Chat' }, `settings:${NOTIFY}?package=${CHAT}`],
    [{ find: 'parrot' }, `app:${CHAT}/${CHAT}.Main`],
    [{ find: 'torch' }, 'app:org.example.tools/org.example.tools.Torch'],
    [{ find: 'new chat' }, `shortcut:${CHAT}/new_chat`],
    [{ find: 'chat', kind: 'shortcut' }, `shortcut:${CHAT}/new_chat`],
    [{ find: 'home screen' }, 'place:home'],
    [{ find: 'quick settings' }, 'place:quick_settings'],
  ] as Array<[Args, string]>) assert.equal((await h.find(args))[0]?.id, first, JSON.stringify(args));
  const [found] = await h.find({ find: 'notifications parrot' });
  assert.deepEqual(found, { id: `settings:${NOTIFY}?package=${CHAT}`, title: `${titleOf(NOTIFY)}: Parrot Chat`, kind: 'settings', package: SETTINGS });
  assert.deepEqual((await h.find({ find: titleOf(NOTIFY), kind: 'settings' })).find((item) => item.id === `settings:${NOTIFY}`)?.needs, 'package', 'without an app the page says what it lacks');
  assert.equal((await h.find({ find: 'shuffle' }))[0].acts, true, 'it does something at once');
  assert.equal((await h.call('phone.shortcuts', { find: 'x', kind: 'intent' })).out.isError, true);
});

test('at most forty entries come back, and how many more there are', BOUNDED, async () => {
  const apps = Array.from({ length: 60 }, (_, n) => ({ package: `org.example.n${n}`, activity: 'org.example.Main', label: `Sample ${n}` }));
  const h = rig({ entries: { ...PHONE, apps } });
  const { told } = await h.call('phone.shortcuts', { find: 'sample' });
  const entries = told.entries as Shortcut[];
  assert.equal(entries.length, 40);
  assert.ok(entries.every((item) => item.kind === 'app'), 'the apps themselves before the pages about them');
  assert.ok(Number(told.more) >= 20);
});

test('a shortcut that calls somebody at once is left out, whichever word says so; a list of calls is none', BOUNDED, async () => {
  const items = itemsOf(PHONE);
  assert.deepEqual(items.filter((item) => item.kind === 'shortcut').map((item) => item.id), [`shortcut:${CHAT}/new_chat`, `shortcut:${CHAT}/recent`, 'shortcut:com.sample.music/mix']);
  assert.equal(search(items, 'mia').length, 0);
  const h = rig();
  for (const id of ['mia', 'startVideoCall', 'x2']) assert.equal((await h.call('phone.open', { shortcut: `shortcut:${CHAT}/${id}` })).out.isError, true, id);
  assert.deepEqual(h.opened, []);
});

test('phone.open takes an id of the list and opens that; the page about one app carries its package', BOUNDED, async () => {
  const h = rig();
  const open = async (shortcut: string, more: Args = {}) => { const { told, text } = await h.call('phone.open', { shortcut, ...more }); assert.ok(told.opened, text); return told.opened; };
  assert.equal(await open('settings:android.settings.BLUETOOTH_SETTINGS'), titleOf('android.settings.BLUETOOTH_SETTINGS'));
  assert.equal(await open(`settings:${NOTIFY}?package=${CHAT}`), `${titleOf(NOTIFY)}: Parrot Chat`);
  await open(`shortcut:${CHAT}/new_chat`, { screen: 'main' });
  await open('place:home');
  await open(`app:${CHAT}/${CHAT}.Main`);
  await open('app:org.example.tools/org.example.tools.Torch');
  assert.deepEqual(h.opened, [
    { shortcut: { kind: 'settings', action: 'android.settings.BLUETOOTH_SETTINGS', page: SETTINGS } },
    { shortcut: { kind: 'settings', action: NOTIFY, page: SETTINGS, package: CHAT } },
    { shortcut: { kind: 'shortcut', package: CHAT, id: 'new_chat' }, screen: 'main' },
    { shortcut: { kind: 'place', place: 'home' } },
    { package: CHAT }, // one icon: the app as every version opens it
    { shortcut: { kind: 'app', package: 'org.example.tools', activity: 'org.example.tools.Torch' } },
  ]);
});

test('a shortcut opens on the phone that supplied the entry even without an explicit serial', BOUNDED, async () => {
  const h = rig({ entries: { ...PHONE, serial: 'S1' } });
  await h.call('phone.open', { shortcut: 'place:home' });
  assert.deepEqual(h.devices, ['S1']);
});

test('a shortcut into another app counts as that app, and is found by the app that offers it', BOUNDED, async () => {
  const people = 'org.example.people';
  const h = rig({ entries: { ...PHONE, apps: [...PHONE.apps, { package: people, activity: `${people}.Main`, label: 'People' }], shortcuts: [{ package: CHAT, id: 'person', label: 'New person', opens: people }] } });
  const id = `shortcut:${CHAT}/person`;
  assert.deepEqual((await h.find({ find: 'new person parrot' }))[0], { id, title: 'New person (Parrot Chat)', kind: 'shortcut', package: people });
  assert.equal((await h.call('phone.shortcuts', { kind: 'shortcut' })).told.shortcutsIn, 'Parrot Chat');
  assert.deepEqual(await h.scope({ shortcut: id }), { id: people, name: people }, 'the yes is asked for the app that opens');
  assert.ok((await h.call('phone.open', { shortcut: id })).told.opened);
  assert.deepEqual(h.opened, [{ shortcut: { kind: 'shortcut', package: CHAT, id: 'person' } }]);
});

test('a page that did not stay says which app shows instead, and why that can be', BOUNDED, async () => {
  const { told } = await rig({ front: 'org.example.home' }).call('phone.open', { shortcut: 'settings:android.settings.BLUETOOTH_SETTINGS' });
  assert.equal(told.front, 'org.example.home');
  assert.match(String(told.note), /"front" shows instead.*closed itself.*Not verified/);
  assert.doesNotMatch(String((await rig().call('phone.open', { shortcut: 'settings:android.settings.BLUETOOTH_SETTINGS' })).told.note), /instead/);
});

test('what the phone does not list opens nothing: an own intent, an unlisted page, an app that is not there, a page without its app', BOUNDED, async () => {
  const h = rig({ cached: true });
  for (const id of ['intent:#Intent;action=android.intent.action.CALL;end', 'settings:android.settings.NFC_SETTINGS', `settings:${NOTIFY}?package=org.example.gone`, `settings:android.settings.BLUETOOTH_SETTINGS?package=${CHAT}`, `app:${CHAT}/${CHAT}.Hidden`, 'place:power']) {
    h.reads.length = 0;
    const { out, text } = await h.call('phone.open', { shortcut: id });
    assert.equal(out.isError, true, id);
    assert.match(text, /lists no such entry; nothing was opened/, id);
    assert.ok(h.reads.includes(true), 'the phone was asked again before it said no');
  }
  assert.match((await h.call('phone.open', { shortcut: `settings:${NOTIFY}` })).text, /about one app; nothing was opened/);
  assert.match((await h.call('phone.open', { shortcut: 'place:home', package: CHAT })).text, /shortcut goes alone/);
  assert.match((await h.call('phone.open', {})).text, /Give url, app, package or shortcut/);
  assert.deepEqual(h.opened, []);
});

test('an app installed a moment ago is found: the list is read again when it lacks something', BOUNDED, async () => {
  const later = { ...PHONE, apps: [...PHONE.apps, { package: 'org.example.fresh', activity: 'org.example.fresh.Main', label: 'Fresh' }] };
  const h = rig({ cached: true, later });
  assert.equal((await h.find({ find: 'fresh' }))[0]?.id, 'app:org.example.fresh/org.example.fresh.Main');
  assert.deepEqual(h.reads, [false, true]);
  const none = await h.call('phone.shortcuts', { find: 'zebra' });
  assert.deepEqual([none.told.entries, /Nothing on this phone fits/.test(String(none.told.note))], [[], true]);
});

test('an app installed a moment ago is found too when others fit some of the words; what fits them all needs no second reading', BOUNDED, async () => {
  const later = { ...PHONE, apps: [...PHONE.apps, { package: 'org.example.fresh', activity: 'org.example.fresh.Main', label: 'Fresh Chat' }] };
  const h = rig({ cached: true, later });
  assert.equal((await h.find({ find: 'fresh chat' }))[0]?.id, 'app:org.example.fresh/org.example.fresh.Main');
  assert.deepEqual(h.reads, [false, true]);
  assert.equal((await h.find({ find: 'parrot chat' }))[0]?.id, `app:${CHAT}/${CHAT}.Main`);
  assert.deepEqual(h.reads, [false, true, false]);
});

test('a failed refresh keeps useful hits, not a cancellation; only that partial search can wait to try again', BOUNDED, async () => {
  const ctx = ctxFor(setup(), { mode: 'computer' });
  let now = 0;
  let reads = 0;
  let cancelled = false;
  const shortcuts = phoneShortcuts({ entries: async (serial, _step, fresh) => {
    if (!fresh) return { ...PHONE, serial: 'S1', cached: true };
    assert.equal(serial, 'S1', 'the same phone even without a serial on the first question');
    reads++;
    throw new WorkforceError(cancelled ? 'cancelled' : 'unavailable', 'interrupted');
  } }, () => now);
  const ask = async (find = 'fresh parrot') => (await shortcuts.tool.run({ find, kind: 'app' }, ctx)).structured as { entries: Shortcut[]; cut?: string };
  const first = await ask();
  assert.equal(first.entries[0].title, 'Parrot Chat');
  assert.match(String(first.cut), /did not answer everything/);
  assert.deepEqual(await ask(), first);
  assert.equal(reads, 1);
  now += 20_000;
  await ask();
  assert.equal(reads, 2);
  await assert.rejects(shortcuts.of(first.entries[0].id, undefined, {}), { code: 'unavailable' });
  cancelled = true;
  await assert.rejects(ask('other parrot'), { code: 'cancelled' });
  await assert.rejects(shortcuts.of('place:gone', undefined, {}), { code: 'cancelled' });
});

test('a refusal when refreshing a partial search is not an interrupted read', BOUNDED, async () => {
  const ctx = ctxFor(setup(), { mode: 'computer' });
  const off = new WorkforceError('unavailable', 'Phone use is off.', { details: { filesOff: true } });
  for (const reason of [off, new PhoneRouteRefused('phone use off'), new WorkforceError('forbidden', 'agents off')]) {
    const shortcuts = phoneShortcuts({ entries: async (_serial, _step, fresh) => {
      if (fresh) throw reason;
      return { ...PHONE, cached: true };
    } });
    await assert.rejects(shortcuts.tool.run({ find: 'fresh parrot', kind: 'app' }, ctx), (error) => error === reason);
  }
});

test('a refresh with a hole can keep a name for display, never for opening', BOUNDED, async () => {
  const ctx = ctxFor(setup(), { mode: 'computer' });
  let known = PHONE;
  const shortcuts = phoneShortcuts({ entries: async (_serial, _step, fresh) => {
    if (!fresh) return { ...known, cached: true };
    known = { apps: [], settings: [], shortcuts: [], cut: true };
    return known;
  } }, () => 0);
  const ask = async () => (await shortcuts.tool.run({ find: 'fresh parrot', kind: 'app' }, ctx)).structured as { entries: Shortcut[] };
  const first = await ask();
  assert.equal(first.entries[0].title, 'Parrot Chat');
  assert.deepEqual(await ask(), first);
  await assert.rejects(shortcuts.of(first.entries[0].id, undefined, {}), { code: 'unavailable' });
});

test('a complete refresh removes even a useful partial match', BOUNDED, async () => {
  const h = rig({ cached: true, later: { apps: [], settings: [], shortcuts: [] } });
  const reply = await h.call('phone.shortcuts', { find: 'fresh parrot', kind: 'app' });
  assert.deepEqual(reply.told.entries, []);
  assert.equal(reply.told.cut, undefined);
  assert.deepEqual(h.reads, [false, true]);
});

test('a list with a hole says so, and what it lacks is not called missing on the phone', BOUNDED, async () => {
  const h = rig({ entries: { ...PHONE, cut: true } });
  const found = await h.call('phone.shortcuts', { find: 'bluetooth' });
  assert.match(String(found.told.cut), /did not answer everything/);
  const none = await h.call('phone.shortcuts', { find: 'zebra' });
  assert.deepEqual(none.told.entries, []);
  assert.match(String(none.told.note), /Nothing the phone named fits.*once more.*menus/);
  const { out, text } = await h.call('phone.open', { shortcut: `shortcut:${CHAT}/gone` });
  assert.equal(out.isError, true);
  assert.match(text, /did not answer everything.*nothing was opened/);
  assert.deepEqual(h.opened, []);
});

test('a phone whose driver has no list says that its app is too old', BOUNDED, async () => {
  const h = rig({ entries: null });
  for (const [name, args] of [['phone.shortcuts', { find: 'bluetooth' }], ['phone.open', { shortcut: 'place:home' }]] as Array<[string, Args]>) {
    const { out, text } = await h.call(name, args);
    assert.equal(out.isError, true);
    assert.match(text, /needs a newer Autark app/);
  }
  assert.deepEqual(h.opened, []);
});

test('the permission is the one of the app an entry opens, as with its package; a no opens nothing', BOUNDED, async () => {
  const h = rig();
  const id = async (shortcut: string) => { const scope = await h.scope({ shortcut }); return typeof scope === 'object' ? scope.id : scope; };
  assert.equal(await id(`shortcut:${CHAT}/new_chat`), CHAT);
  assert.deepEqual(await h.scope({ shortcut: `app:${CHAT}/${CHAT}.Main` }), await h.scope({ package: CHAT }));
  assert.equal(await id(`settings:${NOTIFY}?package=${CHAT}`), SETTINGS, 'a page about an app is a page of the settings');
  assert.equal(await id('place:notifications'), 'com.front', 'the shade lies over the app in front');
  assert.equal(await id('place:home'), 'look', 'as the key home');
  assert.equal(await id('settings:android.settings.NFC_SETTINGS'), undefined, 'no kept yes for what is not there');
  await h.call('phone.open', { shortcut: `shortcut:${CHAT}/new_chat` });
  assert.deepEqual(h.gate.map((need) => [need.capability, need.job]), [['phone', 'use']]);
  await h.call('phone.shortcuts', { find: 'chat' });
  assert.deepEqual(h.gate.map((need) => [need.capability, need.job]), [['phone', 'look']], 'the list only looks');

  const strict = rig({ security: { phone: 'ask' } });
  const held = strict.call('phone.open', { shortcut: `shortcut:${CHAT}/new_chat` });
  assert.equal(await strict.decline(), 'phone');
  assert.deepEqual(strict.gate.map((need) => [need.job, need.scope?.id]), [['use', CHAT]], 'the person is asked for the app');
  assert.equal((await held).out.isError, true);
  assert.deepEqual(strict.opened, []);
});
