// Permission regression tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { plainSentence } from '../../../src/shared/text/permission-words.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { maintenanceTools } from '../../../src/runtime/phone/maintenance-tools.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { parseStorage } from '../../../src/runtime/phone/maintenance.ts';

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

/** The real declarations with a stub run; `asOnMain`: without job kinds and the early refusal. */
function tools(asOnMain: boolean): ToolDef[] {
  const all = [...phoneTools({} as never), ...maintenanceTools({} as never), ...fileTools()];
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
    'Ich möchte für diese Aufgabe auf dein Handy schauen – nur lesen, ich tippe nichts an.',
    'Ich möchte für diese Aufgabe dein Handy bedienen: Apps öffnen, tippen und wischen.',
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
  assert.equal(asks[0], 'I want to look at your phone for this job – only read, I tap nothing.');
  assert.equal(asks[1], 'I want to use your phone for this job: open apps, tap and swipe.');
  assert.ok(asks.slice(2).every((sentence) => sentence === 'I want to use your phone.'));
});

test('operating covers looking: a run that first operates is not asked again to look', async () => {
  const h = setup('en');
  const { asks } = await replay(h, tools(false), [['phone.open', { package: 'com.android.settings' }], ['phone.ui_tree', {}], ['phone.key', { key: 'back' }]]);
  assert.equal(asks.length, 1);
});

test('the job\'s own button: "Allow for this job", not "Allow once"', () => {
  const h = setup('de');
  void h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'Read the phone screen', fingerprint: 'job:phone:look', job: 'look', runId: 'run_btn' });
  return new Promise<void>((resolve) => setTimeout(() => {
    const widget = h.tasks.todos(10)[0].widget as unknown as { options: Array<{ value: string; label: string }> };
    assert.equal(widget.options[0].label, 'Für diese Aufgabe erlauben');
    assert.equal(plainSentence({ capability: 'phone', job: 'use' }, 'en'), 'I want to use your phone for this job: open apps, tap and swipe.');
    h.bus.emit('run.upserted', { id: 'run_btn', status: 'done' } as never);
    resolve();
  }, 5));
});

test('an ask whose run ended leaves Needs you: its to-do ends quietly, no wake, its call hears it waits no more', async () => {
  const h = setup('de');
  const woken: unknown[] = [];
  h.services.wakes = { wake: (w: unknown) => { woken.push(w); } } as never;
  const held = h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'Read the phone screen', fingerprint: 'fp_1', runId: 'run_gone', chatId: h.chat.id });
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

test('after a restart: asks kept from before end with their to-dos; one of a run still running stays', async () => {
  const h = setup('en');
  h.services.runs = { get: (id: string) => (id === 'run_live' ? { id, status: 'running' } : { id, status: 'interrupted' }) } as never;
  void h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'old', fingerprint: 'fp_old', runId: 'run_old' });
  void h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'none', fingerprint: 'fp_none' });
  void h.sec.gate({ agentId: 'ag_clara', capability: 'phone', summary: 'live', fingerprint: 'fp_live', runId: 'run_live' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(h.sec.requests().length, 3);
  assert.equal(h.sec.reconcile(), 2);
  assert.deepEqual(h.sec.requests().map((request) => request.summary), ['live']);
  const open = h.tasks.todos(10).filter((todo) => todo.status === 'open');
  assert.equal(open.length, 1);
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
