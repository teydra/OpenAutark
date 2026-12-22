// Research item 12 (16.12.2026): a sign-in code sent to the phone reaches the agent as secret://phone-code, never as digits –
// the detector (notifications.ts codeIn), the masking in phone.notifications and the watch's note, and phone.code itself
// (fresh only, not twice, `from` words, the one vault entry it overwrites).
// Owns: these assertions only. Never: a real phone (the live check is in the report).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notificationTools, CODE_ID } from '../../../src/runtime/phone/notification-tools.ts';
import { CODE_MASK, codeIn, hideCode, noticeLine, type NoticePhone, type PhoneNotice } from '../../../src/runtime/phone/notifications.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const S9 = '414537364e473098';
const notice = (key: string, text: string, extra: Partial<PhoneNotice> = {}): PhoneNotice =>
  ({ key, at: Date.now(), app: 'com.samsung.android.messaging', label: 'Messages', title: 'Google', text, actions: [], ...extra });

test('the detector finds the code beside a code word and nothing in ordinary messages', () => {
  assert.equal(codeIn(notice('a', 'G-482913 is your Google verification code.')), '482913');
  assert.equal(codeIn(notice('b', 'Your code: 482 913')), '482913');
  assert.equal(codeIn(notice('c', 'Ihr Bestätigungscode lautet 5521')), '5521');
  assert.equal(codeIn(notice('d', '73920144', { title: 'Your sign-in code' })), '73920144', 'the code word may stand in the title');
  assert.equal(codeIn(notice('e', 'Dinner at 8? Table for 4, room 1204')), undefined, 'no code word: no code');
  assert.equal(codeIn(notice('f', 'Your code expires on 2026-12-16 at 09:45')), undefined, 'a date or time is no code');
  assert.equal(codeIn(notice('g', 'Call +43 664 1234567 for your code')), undefined, 'a phone number is no code');
});

test('phone.notifications and the watch show a code masked, other text as it is', () => {
  const line = JSON.parse(noticeLine(notice('a', 'G-482913 is your Google verification code.', { big: 'G-482913 is your Google verification code. Do not share it.' })));
  assert.equal(line.text, `G-${CODE_MASK} is your Google verification code.`);
  assert.doesNotMatch(JSON.stringify(line), /482913/);
  const plain = notice('b', 'Dinner at 8?');
  assert.equal(hideCode(plain), plain);
});

function rig(list: PhoneNotice[]) {
  const saved: Array<Record<string, unknown>> = [];
  const driver: NoticePhone = { notices: async () => ({ serial: S9, notices: list }) };
  const ctx = {
    deviceId: 'pc_self', status() {}, signal: new AbortController().signal, runId: 'run_1', agent: { id: 'ag_a', name: 'Anton' },
    services: { secrets: { save: async (input: Record<string, unknown>) => { saved.push(input); return { id: input.id }; } } },
  } as unknown as ToolContext;
  const tool = notificationTools(driver).find((t) => t.name === 'phone.code')!;
  const run = async (args: Record<string, unknown>) => { const r = await tool.run({ wait: 0, ...args }, ctx); return { error: r.isError === true, text: String((r.content[0] as { text: string }).text) }; };
  return { saved, run };
}

test('phone.code stores the newest fresh code as secret://phone-code and returns only the handle and its source', async () => {
  const { saved, run } = rig([
    notice('old', 'Your code is 111111', { at: Date.now() - 10 * 60_000 }),
    notice('n1', 'G-482913 is your Google verification code.'),
    notice('n2', 'Your Amazon OTP is 909090', { title: 'AMAZON', label: 'Messages' }),
  ]);
  const got = await run({ from: 'google' });
  assert.equal(got.error, false);
  assert.match(got.text, /stored as secret:\/\/phone-code/);
  assert.match(got.text, /Messages \(sender "Google"/);
  assert.doesNotMatch(got.text, /482913/, 'the code never reaches the agent');
  assert.deepEqual([saved[0].id, saved[0].value, saved[0].kind], [CODE_ID, '482913', 'password']);
  const again = await run({ from: 'google' });
  assert.equal(again.error, true, 'a code handed out once is not handed out again');
  assert.equal((await run({})).error, false);
  assert.equal(saved[1].value, '909090', 'without from: the newest fresh one not taken yet');
  assert.equal((await run({})).error, true, 'a code older than 3 minutes is never taken');
});

test('phone.code: the phone was locked and Android kept the words back – it names the app and what helps, never a code that is not there', async () => {
  const silent = (key: string, extra: Partial<PhoneNotice> = {}) => notice(key, '', { title: '', locked: true, ...extra });
  const { saved, run } = rig([silent('l1'), silent('l2', { app: 'com.whatsapp', label: 'WhatsApp' }), silent('l3')]);
  const got = await run({ from: 'google' });
  assert.equal(got.error, true);
  assert.match(got.text, /matching "google": the phone was locked when notifications came from Messages, WhatsApp, and Android keeps all or most of their words back/);
  assert.match(got.text, /With the phone unlocked/);
  assert.equal(saved.length, 0);
  const old = rig([silent('l1', { at: Date.now() - 10 * 60_000 })]);
  assert.match((await old.run({})).text, /No new one-time code/, 'an older one is not the reason');
  const whole = rig([silent('l1'), notice('w1', 'G-482913 is your Google verification code.', { title: '', locked: true })]);
  assert.equal((await whole.run({})).error, false, 'the line the app speaks may hold the code: then it is taken');
  assert.equal(whole.saved[0].value, '482913');
});

test('phone.code without an Autark app phone says so', async () => {
  const tool = notificationTools({}).find((t) => t.name === 'phone.code')!;
  assert.equal((await tool.run({}, {} as ToolContext)).isError, true);
});
