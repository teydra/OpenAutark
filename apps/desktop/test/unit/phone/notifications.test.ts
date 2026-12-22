// Messages (3.1.216): phone.notifications and phone.notification_action – the schemas, the ask each one makes (look to read; "tap and
// swipe in <app>" keyed by the notification's package to act; the message switch only when a reply carries text), the answers
// bounded and marked untrusted, the link route (op names, `since`, the phone's own refusals) and the one-line refusal of an
// ADB-only phone, which never falls back.
// Owns: these assertions only. Never: a real phone, or the Android side (apps/android test/phoneuse/NoticeBufferTest.java).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import { notificationTools } from '../../../src/runtime/phone/notification-tools.ts';
import { LOCKED_NOTE, NEEDS_APP_NOTICES, noticesOf, noticesText, UNTRUSTED_NOTICES, type NoticePhone, type PhoneNotices } from '../../../src/runtime/phone/notifications.ts';
import { needFingerprint, needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { takenSchema, withDeviceArg } from '../../../src/runtime/tools/placement.ts';
import { validate } from '../../../src/runtime/tools/validate.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { recordingBus } from '../devices/fakes.ts';

const S23 = 'dev_s23000000001';
const ADB = '414537364e473098';
const signal = () => new AbortController().signal;
const tick = () => new Promise((resolve) => setImmediate(resolve));

function rig(phones: Array<{ id: string; ready: boolean }>) {
  const { bus } = recordingBus();
  const app = new AppPhones({ bus, devices: () => [] });
  const requests: PhoneUseRequest[] = [];
  bus.on('phoneUse.request', (request) => requests.push(request));
  for (const phone of phones) bus.emit('phoneUse.attached', { deviceId: phone.id, on: true, model: 'SM-S918B', ready: phone.ready });
  const stub = async () => ({} as never);
  const adb = {
    available: async () => true, devices: async () => [], screenshot: stub, state: stub, uiTree: stub, tap: stub, swipe: stub, type: stub, open: stub, key: stub, say: stub,
    pair: stub, connect: stub, disconnect: stub, discover: async () => [], attached: () => [ADB], installed: () => true,
  };
  const merged = mergedPhones(adb as never, app);
  const answer = (index: number, result: unknown) => bus.emit('phoneUse.reply', { deviceId: requests[index].deviceId, id: requests[index].id, result });
  const refuse = (index: number, code: string, message: string) => bus.emit('phoneUse.reply', { deviceId: requests[index].deviceId, id: requests[index].id, error: { code, message } });
  return { merged, requests, answer, refuse };
}

const REPLY = { label: 'Reply', takesText: true };
const READ = { label: 'Mark as read', takesText: false };
const raw = (key: string, at: number, extra: Record<string, unknown> = {}) => ({ key, at, app: 'com.whatsapp', label: 'WhatsApp', title: 'Anna', text: 'Dinner at 8?', actions: [REPLY, READ], ...extra });

const ctx = { deviceId: 'pc_self', status() {}, signal: signal(), runId: 'run_1' } as unknown as ToolContext;
const toolOf = (driver: NoticePhone, name: string): ToolDef => notificationTools(driver).find((tool) => tool.name === name)!;
const gate = (tool: ToolDef, args: Record<string, unknown>) => needsOf(tool, args, tool.describe!(args as never, ctx), { agentId: 'ag_a', deviceId: 'pc_self', skill: () => undefined, data: '/data' });
const textOf = (result: { content: unknown[] }) => String((result.content[0] as { text: string }).text);

test('the answer is shape-checked and bounded: bad entries are left out, long text is cut, oldest first, at most 50', () => {
  const found = noticesOf(S23, { notices: [raw('n3', 30), { key: '', at: 5 }, raw('n1', 10, { text: 'x'.repeat(5000), actions: [REPLY, { label: '' }, 'oops', ...Array.from({ length: 12 }, (_, i) => ({ label: `A${i}` }))] }), 'junk', raw('n0', 0), raw('n2', 20, { title: 7 })] });
  assert.deepEqual(found.notices.map((n) => n.key), ['n1', 'n2', 'n3'], 'no key, no time, or not an object: left out; sorted by time');
  assert.equal(found.notices[0].text.length, 2000);
  assert.deepEqual(found.notices[0].actions.map((a) => a.label), ['Reply', 'A0', 'A1', 'A2', 'A3', 'A4'], 'the first 8 entries are looked at; the two bad ones among them are left out');
  assert.equal(found.notices[1].title, '');
  assert.deepEqual(noticesOf(S23, null).notices, []);
  assert.equal(noticesOf(S23, { notices: Array.from({ length: 80 }, (_, i) => raw(`n${i}`, i + 1)) }).notices.length, 50);
});

test('the AI reads the notifications behind the untrusted mark, with what the key is', () => {
  const text = noticesText(noticesOf(S23, { notices: [raw('n10', 10)] }), 5);
  const lines = text.split('\n');
  assert.equal(lines[0], UNTRUSTED_NOTICES);
  assert.match(lines[1], /^1 notification on dev_s23000000001 after at=5, oldest first\. key is this buffer's own id/);
  assert.deepEqual(JSON.parse(lines[2]), { key: 'n10', at: 10, time: '1970-01-01T00:00:00.010Z', app: 'com.whatsapp', label: 'WhatsApp', title: 'Anna', text: 'Dinner at 8?', actions: [REPLY, READ] });
  assert.match(noticesText({ serial: S23, notices: [] }, 0), /^\[untrusted[^\n]*\nNo notifications on dev_s23000000001\./);
});

test('one that came while the phone was locked says so, and one line explains it; without such a one the line is not there', () => {
  const found = noticesOf(S23, { notices: [raw('n1', 10, { title: '', text: '', actions: [], locked: true }), raw('n2', 20), raw('n3', 30, { locked: 'yes' })] });
  assert.deepEqual(found.notices.map((n) => n.locked), [true, undefined, undefined], 'only the phone\'s own true counts');
  const lines = noticesText(found, 0).split('\n');
  assert.equal(lines[2], LOCKED_NOTE);
  assert.equal(JSON.parse(lines[3]).locked, true);
  assert.equal('locked' in JSON.parse(lines[4]), false);
  assert.ok(!noticesText(noticesOf(S23, { notices: [raw('n2', 20)] }), 0).includes(LOCKED_NOTE));
});

test('arguments: key and action are required, since is a whole number, nothing else is accepted', () => {
  const list = toolOf({}, 'phone.notifications');
  const act = toolOf({}, 'phone.notification_action');
  assert.deepEqual(validate({}, list.inputSchema), []);
  assert.deepEqual(validate({ since: 5 }, list.inputSchema), []);
  assert.deepEqual(validate({ since: 5, serial: S23 }, takenSchema(list)), [], 'a call with serial still goes through');
  assert.deepEqual(validate({ since: 5, device: 4 }, takenSchema(withDeviceArg(list))), []);
  assert.deepEqual(validate({ since: 5, phone: S23 }, takenSchema(list)), [], 'phone, as agents named it, still goes through');
  assert.notDeepEqual(validate({ since: -1 }, list.inputSchema), []);
  assert.notDeepEqual(validate({ since: 1.5 }, list.inputSchema), []);
  assert.notDeepEqual(validate({ handset: S23 }, takenSchema(withDeviceArg(list))), [], 'the argument is called device, like the other phone tools');
  assert.deepEqual(validate({ key: 'n1', action: 'Reply', text: 'ok' }, act.inputSchema), []);
  assert.notDeepEqual(validate({ key: 'n1' }, act.inputSchema), []);
  assert.notDeepEqual(validate({ action: 'Reply' }, act.inputSchema), []);
  assert.notDeepEqual(validate({ key: 'n1', action: 'Reply', text: '' }, act.inputSchema), []);
  assert.notDeepEqual(validate({ key: 'n1', action: 'Reply', extra: 1 }, act.inputSchema), []);
});

test('the asks: reading is the look ask; acting is the use ask for the notification\'s app; text adds the message switch', async () => {
  const driver: NoticePhone = { notices: async () => ({ serial: S23, notices: noticesOf(S23, { notices: [raw('n10', 10)] }).notices }) };
  const list = toolOf(driver, 'phone.notifications');
  const act = toolOf(driver, 'phone.notification_action');
  assert.deepEqual(gate(list, {}).map((need) => [need.capability, need.job]), [['phone', 'look']]);
  assert.equal(needFingerprint(list, gate(list, {})[0], {}), 'job:phone:look');
  assert.deepEqual(gate(act, { key: 'n10', action: 'Mark as read' }).map((need) => [need.capability, need.job]), [['phone', 'use']]);
  assert.deepEqual(gate(act, { key: 'n10', action: 'Reply', text: 'Yes' }).map((need) => [need.capability, need.job]), [['phone', 'use'], ['message', undefined]]);
  assert.deepEqual(await act.needs!.scope!({ key: 'n10', action: 'Mark as read' }, ctx), { id: 'com.whatsapp', name: 'WhatsApp' }, 'the ask names the notification\'s app');
  assert.equal(await act.needs!.scope!({ key: 'gone', action: 'Mark as read' }, ctx), undefined, 'a key the phone no longer has: the general ask, then the phone says it is gone');
  assert.equal(act.describe!({ key: 'n10', action: 'Reply', text: 'Yes' } as never, ctx).external, true);
  assert.equal(act.describe!({ key: 'n10', action: 'Mark as read' } as never, ctx).external, false);
});

test('the tools say so when no Autark app phone is set up, and pass since / key / action / text through', async () => {
  const none = toolOf({}, 'phone.notifications');
  assert.equal((await none.run({}, ctx)).isError, true);
  let seen: unknown[] = [];
  const driver: NoticePhone = {
    notices: async (serial, since) => { seen = ['notices', serial, since]; return { serial: S23, notices: [] }; },
    noticeAction: async (serial, action) => { seen = ['action', serial, action]; },
  };
  await toolOf(driver, 'phone.notifications').run({ since: 7 }, ctx);
  assert.deepEqual(seen, ['notices', undefined, 7]);
  const done = await toolOf(driver, 'phone.notification_action').run({ key: 'n1', action: 'Reply', text: 'Yes, 8 works' }, ctx);
  assert.deepEqual(seen, ['action', undefined, { key: 'n1', action: 'Reply', text: 'Yes, 8 works' }]);
  assert.match(textOf(done), /^Fired "Reply" on n1 with 12 characters of text\./);
});

test('over the link: notifications asks the app with since, an action carries key, label and text, and the phone\'s refusals arrive as they are', async () => {
  const { merged, requests, answer, refuse } = rig([{ id: S23, ready: true }]);
  const list = merged.notices(undefined, 0, { signal: signal() }) as Promise<PhoneNotices>;
  await tick();
  assert.deepEqual([requests[0].deviceId, requests[0].op, requests[0].args], [S23, 'notifications', {}]);
  answer(0, { notices: [raw('n12', 12), raw('n11', 11)] });
  const found = await list;
  assert.deepEqual([found.serial, found.notices.map((n) => n.key)], [S23, ['n11', 'n12']]);
  const next = merged.notices(S23, 12, { signal: signal() });
  await tick();
  assert.deepEqual(requests[1].args, { since: 12 });
  answer(1, { notices: [] });
  assert.deepEqual((await next).notices, []);

  const done = merged.noticeAction(undefined, { key: 'n12', action: 'Reply', text: 'Yes' }, { signal: signal() });
  await tick();
  assert.deepEqual([requests[2].op, requests[2].args], ['notification_action', { key: 'n12', action: 'Reply', text: 'Yes' }]);
  answer(2, { ok: true });
  await done;

  const gone = merged.noticeAction(undefined, { key: 'n1', action: 'Reply', text: 'Yes' }, { signal: signal() });
  await tick();
  refuse(3, 'not_found', 'That notification is gone: the phone keeps only the newest 50.');
  await assert.rejects(gone, /That notification is gone/);
});

test('an older app that does not know the step is told to update, in one line', async () => {
  const { merged, refuse } = rig([{ id: S23, ready: true }]);
  const list = merged.notices(undefined, 0, { signal: signal() });
  await tick();
  refuse(0, 'bad_request', 'Unknown step notifications');
  await assert.rejects(list, /no notifications yet – update the Autark app/);
});

test('an ADB-only phone is refused in one line and nothing is sent anywhere', async () => {
  const { merged, requests } = rig([]);
  await assert.rejects(merged.notices(ADB, 0, { signal: signal() }), (error: Error) => error.message === NEEDS_APP_NOTICES && !error.message.includes('\n'));
  await assert.rejects(merged.noticeAction(ADB, { key: 'n1', action: 'Reply', text: 'x' }, { signal: signal() }), /Autark app with Phone use on/);
  assert.deepEqual(requests, []);
});
