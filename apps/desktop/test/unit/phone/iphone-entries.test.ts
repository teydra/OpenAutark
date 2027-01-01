// An iPhone behind phone.shortcuts and phone.open: the real tools over the real app driver, and a pretend iPhone that answers as
// PhoneUseResponder.swift does. Its list is the file the iPhone's own test holds against its code (QuickOpenTests.swift), so both ends
// agree on one shape. What iOS really brings up: apps/ios/E2E/QuickOpenUITests.swift.
// Owns: these assertions and the rig. Never: a real phone or adb.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import { AWAY, AWAY_PAGE, AWAY_UNSURE, IPHONE_HINT, IPHONE_LIMITS, iphoneEntriesOf, isIphone, NEEDS_IPHONE_APP, NO_ADB_ON_IPHONE } from '../../../src/runtime/phone/iphone-entries.ts';
import { phoneList } from '../../../src/runtime/phone/list.ts';
import type { Shortcut } from '../../../src/runtime/phone/shortcuts.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { recordingBus } from '../devices/fakes.ts';
import { ctxFor, setup } from '../tools/helpers.ts';

const BOUNDED = { timeout: 20_000 };
const IPHONE = 'dev_iphone000001';
type Args = Record<string, unknown>;
type Answer = { result?: unknown; error?: { code: string; message: string } };
interface Listed { platform: string; entries: Array<{ id: string; kind: string; title: string; package: string; words?: string }> }

const LIST = JSON.parse(readFileSync(new URL('../../../../ios/Tests/CoreTests/Fixtures/quick-open.json', import.meta.url), 'utf8')) as Listed;
const refused = (code: string, message: string): Answer => ({ error: { code, message } });

/** What the iPhone's app answers; WhatsApp is not installed there. */
function iphone({ op, args }: PhoneUseRequest): Answer {
  if (op === 'shortcuts') return { result: LIST };
  if (op !== 'open') return refused('bad_request', `Unknown step ${op}.`);
  const { shortcut, url, app } = args as { shortcut?: { id: string }; url?: string; app?: string };
  if (url) return { result: { opened: new URL(url).host, away: true } };
  const entry = LIST.entries.find((item) => (shortcut ? item.id === shortcut.id : item.title === app));
  if (!entry) return refused('not_found', 'This iPhone has no such entry.');
  return entry.title === 'WhatsApp' ? refused('unavailable', 'Nothing opened: this app is not on this iPhone.') : { result: { opened: entry.title, away: true } };
}

function rig(options: { answers?: (request: PhoneUseRequest) => Answer; ready?: boolean } = {}) {
  const h = setup();
  h.settings.update({ profile: { name: 'Mia' }, security: securityDefaults('trust') } as never);
  const { bus } = recordingBus();
  const phones = new AppPhones({ bus, devices: () => [{ id: IPHONE, name: 'My iPhone' } as never] });
  const asked: Array<{ op: string; args: unknown }> = [];
  bus.on('phoneUse.request', (request) => {
    asked.push({ op: request.op, args: request.args });
    setImmediate(() => bus.emit('phoneUse.reply', { deviceId: IPHONE, id: request.id, ...(options.answers ?? iphone)(request) } as never));
  });
  bus.emit('phoneUse.attached', { deviceId: IPHONE, on: true, model: 'iPhone16,1', ready: options.ready ?? false });
  const never = async () => { throw new Error('adb has no part in this'); };
  const adb = { available: async () => false, devices: async () => [], discover: async () => [], entries: never, open: never } as unknown as Parameters<typeof mergedPhones>[0];
  const phone = mergedPhones(adb, phones);
  const security = new Security({ services: () => h.services as never, waitMs: 5_000 });
  (h.services as unknown as Args).security = security;
  const registry = new Registry({ services: () => h.services });
  for (const tool of phoneTools(phone as never)) registry.register({ ...tool, worksWhen: undefined });
  let calls = 0;
  const call = async (name: string, args: Args) => {
    const out = await registry.call(name, args, ctxFor(h, { mode: 'computer' }), `call_${++calls}`);
    return { told: (out.structured ?? {}) as Args, text: out.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n') };
  };
  const ids = async (args: Args) => (((await call('phone.shortcuts', args)).told.entries ?? []) as Shortcut[]).map((entry) => entry.id);
  return { phone, asked, call, ids };
}

test('an iPhone tells its known apps and the settings pages Apple opens; the limits stand in one line', BOUNDED, async () => {
  const { call, ids, asked } = rig();
  const all = (await call('phone.shortcuts', {})).told;
  const of = (kind: string) => LIST.entries.filter((entry) => entry.kind === kind).length;
  assert.ok(of('app') > 20 && of('settings') > 5);
  assert.deepEqual(all.counts, { app: of('app'), settings: of('settings'), shortcut: 0, place: 0 }, 'no home screen, no notifications, no app shortcuts');
  assert.equal(all.iphone, IPHONE_LIMITS);
  assert.deepEqual(asked, [{ op: 'shortcuts', args: {} }]);
  assert.equal((await ids({ find: 'default browser' }))[0], 'settings:defaultApps');
  assert.equal((await ids({ find: 'Kurzbefehle' }))[0], 'app:com.apple.shortcuts', 'by its German name');
  assert.deepEqual(await ids({ find: 'whatsapp' }), ['app:net.whatsapp.WhatsApp'], 'no page about one app is offered');
  const found = (await call('phone.shortcuts', { find: 'passwords' })).told;
  assert.deepEqual((found.entries as Shortcut[])[0], { id: 'settings:passwords', title: 'AutoFill & passwords', kind: 'settings', package: 'com.apple.Preferences' });
  assert.equal(found.iphone, undefined, 'the limits only where they help');
  const none = (await call('phone.shortcuts', { find: 'bluetooth' })).told;
  assert.deepEqual([none.entries, none.iphone], [[], IPHONE_LIMITS], 'what Apple does not open is not offered');
});

test('phone.open sends an iPhone the entry\'s id alone, asks it for nothing it does not know, and says that Autark is behind now', BOUNDED, async () => {
  const { call, asked } = rig();
  const page = (await call('phone.open', { shortcut: 'settings:passwords' })).told;
  assert.deepEqual([page.opened, page.away, page.note], ['AutoFill & passwords', true, AWAY_PAGE]);
  assert.deepEqual(asked.at(-1), { op: 'open', args: { shortcut: { id: 'settings:passwords' } } });
  assert.equal((await call('phone.open', { url: 'https://example.org/a?b=c' })).told.note, AWAY);
  assert.deepEqual(asked.at(-1), { op: 'open', args: { url: 'https://example.org/a?b=c' } });
  const spotify = (await call('phone.open', { app: 'Spotify' })).told;
  assert.deepEqual([spotify.opened, spotify.note], ['Spotify', AWAY]);
  assert.deepEqual([...new Set(asked.map((request) => request.op))].sort(), ['open', 'shortcuts']);
});

test('an open that iOS never confirmed is no sure one', BOUNDED, async () => {
  const { call } = rig({ answers: () => ({ result: { opened: 'Slack', away: true, unsure: true } }) });
  const told = (await call('phone.open', { app: 'Slack' })).told;
  assert.deepEqual([told.opened, told.away, told.unsure, told.note], ['Slack', true, true, AWAY_UNSURE]);
});

test('with its control part running an iPhone is a phone like any other: every step goes there and nothing is out of sight', BOUNDED, async () => {
  const answers = (request: PhoneUseRequest): Answer => {
    if (request.op === 'tap') return { result: {} };
    return request.op === 'state' ? { result: { interactive: true, locked: false, biometric: false, pkg: 'com.apple.mobilesafari' } } : iphone(request);
  };
  const { phone, call, asked } = rig({ ready: true, answers });
  assert.equal((await phone.devices())[0]?.state, 'device');
  const page = (await call('phone.open', { shortcut: 'settings:passwords' })).told;
  assert.deepEqual([page.opened, page.away], ['AutoFill & passwords', undefined]);
  await call('phone.tap', { x: 10.4, y: 20 });
  assert.deepEqual(asked.at(-1), { op: 'tap', args: { x: 10, y: 20 } });
});

test('what cannot open says so: an app that is not there, an id the iPhone does not list, an app too old for it', BOUNDED, async () => {
  const { call, asked } = rig();
  assert.match((await call('phone.open', { shortcut: 'app:net.whatsapp.WhatsApp' })).text, /not on this iPhone/);
  const before = asked.filter((request) => request.op === 'open').length;
  assert.match((await call('phone.open', { shortcut: 'settings:bluetooth' })).text, /lists no such entry/);
  assert.equal(asked.filter((request) => request.op === 'open').length, before, 'nothing was sent');
  const old = rig({ answers: ({ op }) => refused('bad_request', `Unknown step ${op}.`) });
  for (const [name, args] of [['phone.shortcuts', {}], ['phone.open', { url: 'https://example.org' }]] as const) assert.ok((await old.call(name, args)).text.includes(NEEDS_IPHONE_APP), name);
});

test('only what has the shape is taken from an iPhone\'s answer', () => {
  const good = { id: 'app:org.example.chat', kind: 'app', title: ' Parrot\nChat ', package: 'org.example.chat' };
  assert.deepEqual(iphoneEntriesOf({ entries: [good, good, null, 7, { ...good, id: 'app:a b' }, { ...good, id: 'place:home' }, { ...good, id: 'app:x', title: '' }, { ...good, id: 'app:y', package: 'a/b' }] }),
    [{ id: 'app:org.example.chat', kind: 'app', title: 'Parrot Chat', package: 'org.example.chat' }]);
  for (const bad of [undefined, null, 'x', {}, { entries: {} }]) assert.deepEqual(iphoneEntriesOf(bad), []);
  assert.deepEqual(iphoneEntriesOf(LIST), LIST.entries, 'the app\'s own list comes through whole');
  assert.deepEqual(['iPhone16,1', 'iPhone', 'iPad14,1', 'Pixel 8', undefined].map(isIphone), [true, true, true, false, false]);
});

test('an iPhone is no ADB phone, and phone.status says what works there instead of asking for a switch it does not have', async () => {
  const { phone } = rig();
  assert.deepEqual(await phone.adbLink!(IPHONE), { shown: IPHONE, why: NO_ADB_ON_IPHONE });
  const ctx = { status: () => undefined, runId: 'run_1', services: { paths: { data: '' }, devices: { list: () => [] } } } as unknown as ToolContext;
  const out = await phoneList({ available: async () => true, devices: phone.devices, discover: async () => [] } as never, ctx);
  const body = out.content.map((part) => ('text' in part ? part.text : '')).join('');
  assert.ok(body.startsWith(`- ${IPHONE} · Autark app · iPhone16,1`) && body.includes(IPHONE_HINT), body);
  assert.doesNotMatch(body, /adb link|phone\.ask_use/);
});
