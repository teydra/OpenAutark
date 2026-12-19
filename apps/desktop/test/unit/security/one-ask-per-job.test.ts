// Permission regression tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { plainSentence } from '../../../src/shared/text/permission-words.ts';
import { questionOf } from '../../../src/runtime/tasks/approval-todo.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { maintenanceTools } from '../../../src/runtime/phone/maintenance-tools.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { parseStorage } from '../../../src/runtime/phone/maintenance.ts';
import { parseFrontApp } from '../../../src/runtime/phone/adb-state.ts';
import type { PhoneApp } from '../../../src/runtime/phone/driver.ts';

const root = path.resolve('one-ask-root');
const SERIAL = 'emulator-5554';

/** S11's calls in order (the one with invalid arguments, refused by its schema before any gate, left out). */
const S11: Array<[string, Record<string, unknown>]> = [
  ['phone.devices', {}],
  ['phone.status', {}],
  ['shell.exec', { command: 'adb -s emulator-5554 shell df -h /data; adb -s emulator-5554 shell dumpsys diskstats | head -c 6000' }],
  ['phone.open', { app: 'Settings', serial: SERIAL }],
  ['phone.open', { package: 'com.android.settings', serial: SERIAL }],
  ['phone.ui_tree', { serial: SERIAL }],
  ['phone.tap', { serial: SERIAL, x: 540, y: 2049 }],
  ['phone.ui_tree', { serial: SERIAL }],
  ['phone.swipe', { serial: SERIAL, x1: 540, y1: 2000, x2: 540, y2: 900 }],
  ['phone.ui_tree', { serial: SERIAL }],
  ['phone.key', { serial: SERIAL, key: 'home' }],
];

/** The phone as the gate asks it: the app in front (`front`, switched by the test), an open's app by package or name. */
const APPS: Record<string, PhoneApp> = {
  settings: { pkg: 'com.android.settings', label: 'Einstellungen' },
  whatsapp: { pkg: 'com.whatsapp', label: 'WhatsApp' },
  home: { pkg: 'com.sec.android.app.launcher', label: 'One UI Home', home: true },
  autark: { pkg: 'com.teydralab.autark.android', label: 'Autark' },
};
const phoneIn = (screen: { front?: string }) => ({
  appFor: async (_serial?: string, open?: { app?: string; package?: string }) => {
    if (!open) return screen.front ? APPS[screen.front] : undefined;
    return Object.values(APPS).find((app) => app.pkg === open.package || app.label === open.app) ?? APPS.settings;
  },
});

/** The real declarations with a stub run; `asOnMain`: without job kinds and the early refusal. */
function tools(asOnMain: boolean, screen: { front?: string } = { front: 'settings' }): ToolDef[] {
  const all = [...phoneTools(phoneIn(screen) as never), ...maintenanceTools({} as never), ...fileTools()];
  return all.filter((tool) => tool.name.startsWith('phone.') || tool.name === 'shell.exec').map((tool) => {
    const { worksWhen: _w, refusedNow, needs, ...rest } = tool;
    const { job: _j, ...plain } = needs ?? {};
    return { ...rest, ...(asOnMain ? { needs: needs ? plain : undefined } : { needs, ...(refusedNow ? { refusedNow } : {}) }), run: async () => ({ content: [{ type: 'text' as const, text: 'ran' }] }) } as ToolDef;
  });
}

function setup(language = 'de') {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'de-AT', timezone: 'Europe/Vienna' } });
  settings.update({ profile: { name: 'Timo', language }, security: securityDefaults('secure') } as never);
  const services = h.services as RuntimeServices;
  services.settings = settings;
  services.paths = { data: path.join(root, 'data'), workspace: path.join(root, 'Workforce'), resources: path.join(root, 'res'), temp: path.join(root, 'data', 'tmp') } as RuntimeServices['paths'];
  services.devices = { self: () => ({ id: 'dev_self', name: 'Timos-PC' }), list: () => [] } as never;
  services.secrets = { list: () => [], redact: (text: string) => text } as never;
  h.org.add(agent('ag_clara', 'Clara'));
  const chat = h.chats.create({ agentIds: ['ag_clara'], createdBy: 'human' });
  const sec = new Security({ services: () => services, waitMs: 5_000 });
  services.security = sec;
  sec.follow();
  return { ...h, services, sec, chat };
}

/** Runs the calls like Timo: every ask that shows up he answers with its first button. Returns the asks and each call's result text. */
async function replay(h: ReturnType<typeof setup>, list: ToolDef[], calls: Array<[string, Record<string, unknown>]>, runId = 'run_s11') {
  const registry = new Registry({ services: () => h.services });
  for (const tool of list) registry.register(tool);
  const ctx: ToolContext = { agent: h.org.require('ag_clara'), runId, conversationId: h.chat.id, mode: 'general', services: h.services, signal: new AbortController().signal, status: () => {} };
  const asks: string[] = [];
  const results: string[] = [];
  for (const [i, [name, args]] of calls.entries()) {
    const call = registry.call(name, args, ctx, `call_${i}`);
    let done = false;
    void call.finally(() => { done = true; });
    while (!done) {
      for (const request of h.sec.requests()) { asks.push(request.sentence); h.sec.answer(request.id, 'once'); }
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    const out = await call;
    results.push(out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'));
  }
  return { asks, results };
}

test('S11 as main declares it: 11 asks for one read-only phone question, one of them for a command that can never run', async () => {
  const h = setup();
  const { asks } = await replay(h, tools(true), S11);
  assert.equal(asks.length, 11);
});

test('S11 now: one ask to look, one to operate, none for the adb command – and the command is refused with its rule', async () => {
  const h = setup();
  const { asks, results } = await replay(h, tools(false), S11);
  assert.deepEqual(asks, [
    'I want to look at your phone for this job – only read, I tap nothing in your apps.',
    'Clara wants to tap and swipe in Einstellungen.',
  ]);
  assert.match(results[2], /adb from the shell is off for agents/);
  assert.ok(!results[2].includes('permission'), 'no ask, no "waited for permission" note on a refused rule');
  assert.equal(h.tasks.todos(50).filter((todo) => todo.status === 'open').length, 0, 'nothing left under Needs you');
});

test('the read-only question as the fixed phone.status answers it: devices and status – one ask', async () => {
  const h = setup();
  const { asks } = await replay(h, tools(false), [['phone.devices', {}], ['phone.status', { serial: SERIAL }], ['phone.apps', { serial: SERIAL, action: 'list' }]]);
  assert.equal(asks.length, 1);
});

test('a job grant is for that run only, and what is not a job kind still asks for itself', async () => {
  const h = setup('en');
  const list = tools(false);
  assert.equal((await replay(h, list, [['phone.ui_tree', {}]], 'run_a')).asks.length, 1);
  assert.equal((await replay(h, list, [['phone.ui_tree', {}]], 'run_b')).asks.length, 1, 'a new job asks again');
  // looking does not allow operating; typing, a link, Enter, uninstall, a setting change and copying files each ask on their own
  const { asks } = await replay(h, list, [
    ['phone.screenshot', {}], ['phone.tap', { x: 1, y: 1 }], ['phone.type', { text: 'hi' }], ['phone.open', { url: 'https://wa.me/1' }],
    ['phone.key', { key: 'enter' }], ['phone.apps', { action: 'uninstall', package: 'com.example' }],
    ['phone.setting', { action: 'put', namespace: 'global', key: 'k', value: 'v' }],
  ], 'run_c');
  assert.equal(asks.length, 7);
  assert.equal(asks[0], 'I want to look at your phone for this job – only read, I tap nothing in your apps.');
  assert.equal(asks[1], 'Clara wants to tap and swipe in Einstellungen.');
  assert.ok(asks.slice(2).every((sentence) => sentence === 'I want to use your phone.'));
});

test('operating covers looking: a run that first operates is not asked again to look', async () => {
  const h = setup('en');
  const { asks } = await replay(h, tools(false), [['phone.open', { package: 'com.android.settings' }], ['phone.ui_tree', {}], ['phone.key', { key: 'back' }]]);
  assert.equal(asks.length, 1);
});

test('using is allowed per app: the same app once, another app asks, going back does not', async () => {
  const h = setup('en');
  const screen = { front: 'whatsapp' };
  const list = tools(false, screen);
  const tap: [string, Record<string, unknown>] = ['phone.tap', { x: 1, y: 1 }];
  assert.deepEqual((await replay(h, list, [tap, ['phone.swipe', { x1: 1, y1: 9, x2: 1, y2: 1 }], tap], 'run_a')).asks, ['Clara wants to tap and swipe in WhatsApp.']);
  screen.front = 'settings';
  assert.deepEqual((await replay(h, list, [tap], 'run_a')).asks, ['Clara wants to tap and swipe in Einstellungen.']);
  screen.front = 'whatsapp';
  assert.equal((await replay(h, list, [tap, ['phone.key', { key: 'back' }]], 'run_a')).asks.length, 0);
  assert.equal((await replay(h, list, [tap], 'run_b')).asks.length, 1, 'a new job asks again');
  assert.equal(questionOf({ agentName: 'Clara', sentence: 'Clara wants to tap and swipe in WhatsApp.' }), 'Clara wants to tap and swipe in WhatsApp.', 'the to-do names the agent once');
});

test('an open is a use in the app it opens, and covers the taps there', async () => {
  const h = setup('de');
  const screen = { front: 'home' };
  const list = tools(false, screen);
  const first = await replay(h, list, [['phone.open', { app: 'WhatsApp' }]], 'run_open');
  assert.deepEqual(first.asks, ['Clara wants to tap and swipe in WhatsApp.']);
  screen.front = 'whatsapp';
  assert.equal((await replay(h, list, [['phone.tap', { x: 1, y: 1 }], ['phone.open', { package: 'com.whatsapp' }]], 'run_open')).asks.length, 0);
});

test('the home screen passes as a look: a tap there, home and recents need no ask of their own', async () => {
  const h = setup('en');
  const screen = { front: 'home' };
  const list = tools(false, screen);
  const { asks } = await replay(h, list, [['phone.ui_tree', {}], ['phone.tap', { x: 1, y: 1 }], ['phone.swipe', { x1: 1, y1: 9, x2: 1, y2: 1 }]], 'run_home');
  assert.deepEqual(asks, ['I want to look at your phone for this job – only read, I tap nothing in your apps.']);
  screen.front = 'whatsapp';
  assert.equal((await replay(h, list, [['phone.key', { key: 'home' }], ['phone.key', { key: 'recents' }]], 'run_home')).asks.length, 0, 'leaving an app presses nothing in it');
});

test('an unknown app, Autark\'s own app and Autark\'s overlay are asked every time', async () => {
  const h = setup('en');
  const screen: { front?: string } = {};
  const list = tools(false, screen);
  const tap: [string, Record<string, unknown>] = ['phone.tap', { x: 1, y: 1 }];
  assert.deepEqual((await replay(h, list, [tap, tap], 'run_x')).asks, ['I want to use your phone.', 'I want to use your phone.']);
  screen.front = 'autark';
  assert.equal((await replay(h, list, [tap, tap, ['phone.open', { app: 'Autark' }]], 'run_x')).asks.length, 3);
  screen.front = 'whatsapp';
  assert.equal((await replay(h, list, [tap, ['phone.tap', { x: 1, y: 1, bubble: true }]], 'run_x')).asks.length, 2);
});

test('the app changed while the tap waited for the answer: nothing is tapped, the yes stays for the app it named', async () => {
  const h = setup('en');
  const screen = { front: 'whatsapp' };
  const registry = new Registry({ services: () => h.services });
  for (const tool of tools(false, screen)) registry.register(tool);
  const ctx: ToolContext = { agent: h.org.require('ag_clara'), runId: 'run_moved', conversationId: h.chat.id, mode: 'general', services: h.services, signal: new AbortController().signal, status: () => {} };
  const text = (out: Awaited<ReturnType<Registry['call']>>) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  const held = registry.call('phone.tap', { x: 1, y: 1 }, ctx, 'call_1');
  await new Promise((resolve) => setTimeout(resolve, 10));
  screen.front = 'autark'; // Timo answers on the phone itself
  h.sec.answer(h.sec.requests()[0].id, 'once');
  const refused = text(await held);
  assert.match(refused, /^BLOCKED/);
  assert.match(refused, /WhatsApp/);
  screen.front = 'whatsapp';
  assert.equal(text(await registry.call('phone.tap', { x: 1, y: 1 }, ctx, 'call_2')), 'phone.tap is now phone.act.\nran'); // old name, same gate (step 5b)
  assert.equal(h.sec.requests().length, 0);
});

test('the job\'s own button: "Allow for this job", not "Allow once"', () => {
  const h = setup('de');
  void h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'Read the phone screen', fingerprint: 'job:phone:look', job: 'look', runId: 'run_btn' });
  return new Promise<void>((resolve) => setTimeout(() => {
    const widget = h.tasks.todos(10)[0].widget as unknown as { options: Array<{ value: string; label: string }> };
    assert.equal(widget.options[0].label, 'Allow for this job', 'English whatever the profile language (CEO 14.12.2026)');
    assert.equal(plainSentence({ capability: 'phone', job: 'use', app: 'WhatsApp', who: 'Sara' }), 'Sara wants to tap and swipe in WhatsApp.');
    h.bus.emit('run.upserted', { id: 'run_btn', status: 'done' } as never);
    resolve();
  }, 5));
});

test('a job\'s ask whose run ended leaves Needs you: its to-do ends quietly, no wake, its call hears it waits no more', async () => {
  const h = setup('de');
  const woken: unknown[] = [];
  h.services.wakes = { wake: (w: unknown) => { woken.push(w); } } as never;
  const held = h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'Read the phone screen', fingerprint: 'job:phone:look', job: 'look', runId: 'run_gone', chatId: h.chat.id });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(h.sec.requests().length, 1);
  const [todo] = h.tasks.todos(10);
  assert.equal(todo.status, 'open');
  h.bus.emit('run.upserted', { id: 'run_other', status: 'done' } as never);
  assert.equal(h.sec.requests().length, 1, 'another run\'s end leaves it');
  h.bus.emit('run.upserted', { id: 'run_gone', status: 'running' } as never);
  assert.equal(h.sec.requests().length, 1, 'a run still running keeps it');
  h.bus.emit('run.upserted', { id: 'run_gone', status: 'done' } as never);
  assert.equal(h.sec.requests().length, 0);
  const result = await held;
  assert.equal(result.ok, false);
  const after = h.tasks.get(todo.id)!;
  assert.equal(after.status, 'dropped');
  assert.equal(woken.length, 0);
});

test('after a restart: a job\'s ask from before ends with its to-do; a plain one stays a day; one of a run still running stays', async () => {
  const h = setup('en');
  h.services.runs = { get: (id: string) => (id === 'run_live' ? { id, status: 'running' } : { id, status: 'interrupted' }) } as never;
  void h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'old', fingerprint: 'job:phone:look', job: 'look', runId: 'run_old' });
  void h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'none', fingerprint: 'fp_none' });
  void h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'live', fingerprint: 'fp_live', runId: 'run_live' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(h.sec.requests().length, 3);
  assert.equal(h.sec.reconcile(), 1);
  assert.deepEqual(h.sec.requests().map((request) => request.summary).sort(), ['live', 'none']);
  h.clock.advance(25 * 3600_000);
  assert.equal(h.sec.reconcile(), 1, 'after a day the plain one ends too');
  assert.deepEqual(h.sec.requests().map((request) => request.summary), ['live']);
  const open = h.tasks.todos(10).filter((todo) => todo.status === 'open');
  assert.equal(open.length, 1);
});

test('16.12.2026: a plain ask outlives its run – the morning "once" grants the next identical step and wakes the agent', async () => {
  const h = setup('en');
  const woken: unknown[] = [];
  h.services.wakes = { wake: (w: unknown) => { woken.push(w); } } as never;
  const held = h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'Read the phone screen', fingerprint: 'fp_night', runId: 'run_night', chatId: h.chat.id });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const [todo] = h.tasks.todos(10);
  h.bus.emit('run.upserted', { id: 'run_night', status: 'done' } as never);
  assert.equal(h.sec.requests().length, 1, 'it stays for the morning');
  assert.equal(h.tasks.get(todo.id)!.status, 'open');
  assert.equal((await held).ok, false, 'the ended run\'s call stops waiting');
  h.sec.answer(h.sec.requests()[0].id, 'once');
  assert.equal(h.sec.requests().length, 0);
  assert.equal(woken.length, 1, 'the agent is woken');
  const next = await h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'Read the phone screen', fingerprint: 'fp_night', runId: 'run_morning', chatId: h.chat.id });
  assert.equal(next.ok, true, 'the next identical step goes through');
});

test('over ADB: the app in front and whether it is the home screen', () => {
  const focus = (what: string) => `  mCurrentFocus=Window{1a2b u0 ${what}}\n`;
  const home = 'priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false\ncom.sec.android.app.launcher/.activities.LauncherActivity\n';
  assert.deepEqual(parseFrontApp(focus('com.whatsapp/com.whatsapp.Main') + home), { pkg: 'com.whatsapp' });
  assert.deepEqual(parseFrontApp(focus('com.sec.android.app.launcher/com.sec.android.app.launcher.activities.LauncherActivity') + home), { pkg: 'com.sec.android.app.launcher', home: true });
  assert.equal(parseFrontApp(focus('NotificationShade') + home), undefined, 'lock screen or shade: not known');
});

test('phone.status storage: free space and the biggest kinds and apps from diskstats', () => {
  const dump = [
    'Data-Free: 3183592K / 16252928K total = 19% free',
    'App Size: 2400000000', 'App Data Size: 900000000', 'App Cache Size: 100000000',
    'Photos Size: 300000000', 'Videos Size: 1400000000', 'Audio Size: 0', 'Downloads Size: 900000000', 'System Size: 5000000000', 'Other Size: 200000000',
    'Package Names: ["com.whatsapp","com.google.android.youtube","bad name"]',
    'App Sizes: [100000000,200000000,1]', 'App Data Sizes: [740000000,10000000,1]', 'Cache Sizes: [0,5000000,1]',
  ].join('\n');
  assert.deepEqual(parseStorage(dump), {
    freeGB: 3.3, totalGB: 16.6,
    biggest: [{ kind: 'system', GB: 5 }, { kind: 'apps', GB: 3.4 }, { kind: 'videos', GB: 1.4 }, { kind: 'downloads', GB: 0.9 }, { kind: 'photos', GB: 0.3 }, { kind: 'other', GB: 0.2 }],
    biggestApps: [{ package: 'com.whatsapp', GB: 0.8 }, { package: 'com.google.android.youtube', GB: 0.2 }],
    measured: 'free space now; kinds and app sizes as Android last measured them (about once a day)',
  });
  assert.equal(parseStorage('nothing here'), undefined);
});


test('late job yes authorizes nothing; the resumed step asks once, then runs', async () => {
  const h = setup('en');
  const notes: string[] = [];
  h.services.wakes = { wake: ({ note }: { note: string }) => { notes.push(note); } } as never;
  const controller = new AbortController();
  const registry = new Registry({ services: () => h.services });
  for (const tool of tools(false)) registry.register(tool);
  const ctx: ToolContext = { agent: h.org.require('ag_clara'), runId: 'run_old', conversationId: h.chat.id, mode: 'general', services: h.services, signal: controller.signal, status: () => {} };
  const first = registry.call('phone.tap', { x: 1, y: 1 }, ctx, 'first');
  while (!h.sec.requests().length) await new Promise((resolve) => setTimeout(resolve, 2));
  const id = h.sec.requests()[0].id;
  controller.abort();
  const stopped = await first;
  assert.ok(!JSON.stringify(stopped).includes('ran'));
  h.sec.answer(id, 'once');
  assert.equal(notes.length, 1);
  assert.match(notes[0], /The old Yes did not run or authorize the step\. I ask again only if I still need it\./);
  const { asks, results } = await replay(h, tools(false), [['phone.tap', { x: 1, y: 1 }], ['phone.tap', { x: 2, y: 2 }]], 'run_new');
  assert.equal(asks.length, 1);
  assert.ok(results.every((result) => result.includes('ran')));
});

test('unknown app: a late yes cannot tap; a new ask with an on-time yes taps exactly once', async () => {
  const h = setup('en');
  const notes: string[] = [];
  h.services.wakes = { wake: ({ note }: { note: string }) => { notes.push(note); } } as never;
  const controller = new AbortController();
  const registry = new Registry({ services: () => h.services });
  let actions = 0;
  for (const tool of tools(false, {})) registry.register(tool.name === 'phone.tap'
    ? { ...tool, run: async () => { actions++; return { content: [{ type: 'text' as const, text: 'ran' }] }; } }
    : tool);
  const ctx: ToolContext = { agent: h.org.require('ag_clara'), runId: 'run_unknown', conversationId: h.chat.id, mode: 'general', services: h.services, signal: controller.signal, status: () => {} };
  const waitForAsk = async () => {
    for (let i = 0; i < 250 && !h.sec.requests().length; i++) await new Promise((resolve) => setTimeout(resolve, 2));
    assert.equal(h.sec.requests().length, 1, 'exactly one pending ask');
    return h.sec.requests()[0];
  };

  const first = registry.call('phone.tap', { x: 1, y: 1 }, ctx, 'unknown_first');
  const old = await waitForAsk();
  assert.equal(old.sentence, 'I want to use your phone.');
  controller.abort();
  await first;
  h.sec.answer(old.id, 'once');
  assert.equal(notes.length, 1);
  assert.match(notes[0], /The old Yes did not run or authorize the step\. I ask again only if I still need it\./);
  assert.equal(actions, 0, 'late approval cannot perform the abandoned tap');

  const resumed = registry.call('phone.tap', { x: 1, y: 1 }, { ...ctx, runId: 'run_unknown_resumed', signal: new AbortController().signal }, 'unknown_resumed');
  const fresh = await waitForAsk();
  assert.notEqual(fresh.id, old.id, 'the resumed tap needs a new approval');
  h.sec.answer(fresh.id, 'once');
  const result = await resumed;
  assert.ok(JSON.stringify(result).includes('ran'));
  assert.equal(actions, 1, 'on-time approval performs exactly one tap');
  assert.equal(h.sec.requests().length, 0, 'no extra ask remains');
});
