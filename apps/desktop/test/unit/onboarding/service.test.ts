// First run, runtime side (runtime/onboarding/service.ts, brief.ts): start() ends the layer – step 'done'
// and completed, the Manager's first chat (made when there is none) and there F07's start line in the person's voice and
// B-090's Manager's first message below it (the shipped resources/prompts/onboarding.md, or the fallback), which wake
// nobody – the person's answer is the first turn; reset() opens the layer again at 'ai'; the company's first meeting comes once (2.1.157). The lines' own cases:
// start-line.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Onboarding } from '../../../src/runtime/onboarding/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { COMPANY_ROOM_ID } from '../../../src/runtime/chat/company-room.ts';
import { isSetUp, markSetUp } from '../../../src/runtime/devices/connect.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { agent, harness } from '../chat/harness.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');

function setup(options: { prompts?: boolean } = {}) {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  Object.assign(h.services, {
    settings,
    accounts: { list: () => [], detect: async () => ({}) },
    ...(options.prompts ? { prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')) } : {}),
  });
  Object.assign(h.org, { ensureSeed: () => undefined }); // as on a device where no agent runs: start() finds no Manager and gets none
  const services = h.services as RuntimeServices;
  const make = () => new Onboarding({ services: () => services });
  return { ...h, services, settings, make };
}

/** Passive or holding-back wording the first message must never carry. */
const PASSIVE = /facts only|no steps|not ahead of it|never change|approval|permission mode/i;
/** The Manager's lines in a chat. */
const managerLines = (h: ReturnType<typeof setup>, conversationId: string, managerId: string) => h.chats.messages(conversationId).filter((message) => message.authorId === managerId);

test('start(): step done and completed, the Manager\'s first chat and its first message there; nobody wakes – also when asked twice', () => {
  const h = setup({ prompts: true });
  const onboarding = h.make();
  assert.equal(h.settings.get().onboarding.step, 'tour', 'a new install starts with the feedback tour');
  const manager = h.org.add(agent('ag_boss', 'Manager', { mode: 'manager', template: 'manager', createdAt: 1 }));
  h.settings.update({ profile: { name: 'Lena Hess', company: '' } });

  const { conversationId } = onboarding.start();
  const chat = h.chats.list().find((entry) => entry.id === conversationId);
  assert.ok(chat, 'a chat with the Manager was made (there was none)');
  assert.equal(new KvRepo(h.db).get('company.state', 'new-number'), true);
  assert.deepEqual(chat.members.filter((member) => member.kind === 'agent').map((member) => member.memberId), [manager.id]);
  assert.deepEqual(h.settings.get().onboarding, { completed: true, step: 'done', deviceSetup: true }, 'the first run completes the onboarding itself');

  assert.equal(h.wakeRows().length, 0, 'B-090: no wake until the person answers');
  const opener = h.chats.messages(conversationId).filter((message) => message.authorId === HUMAN_ID);
  assert.equal(opener.length, 1, 'F07: one line in the person\'s name, the start line');
  assert.match(opener[0].body, /^Sent by Autark when I clicked Start: /);
  assert.equal(opener[0].meta.via, 'start', 'the mark the chat reads for the small note');
  const [line] = managerLines(h, conversationId, manager.id);
  assert.ok(line.seq > opener[0].seq, 'the greeting below it');
  assert.match(line.body, /^Hi Lena Hess, I'm your Manager – your right hand in Autark\./);
  assert.match(line.body, /just give me a first job/, 'every question is optional');
  assert.match(line.body, /when not to interrupt and what to keep private/, 'room for the person’s own limits');
  assert.equal(PASSIVE.test(line.body), false, `no passive or holding-back line: ${line.body}`);
  assert.equal(/\{\{|<!--/.test(line.body), false, 'no placeholder or maintainer note left');

  assert.deepEqual(onboarding.start(), { conversationId }, 'the same chat again');
  assert.equal(managerLines(h, conversationId, manager.id).length, 1, 'not posted twice');
  assert.equal(h.chats.messages(conversationId).length, 2, 'the start line neither');
  assert.equal(h.wakeRows().length, 0);
});

test('start() uses the Manager\'s existing first chat and refuses without a Manager; without the prompt templates the fallback text', () => {
  const h = setup();
  const onboarding = h.make();
  assert.throws(() => onboarding.start(), /no Manager/);
  const manager = h.org.add(agent('ag_boss', 'Manager', { mode: 'manager', createdAt: 1 }));
  const first = h.chats.create({ title: 'Manager', agentIds: [manager.id], createdBy: 'human' });
  assert.equal(onboarding.start().conversationId, first.id);
  const [line] = managerLines(h, first.id, manager.id);
  assert.match(line.body, /^Hi, I'm your Manager/, 'without the prompt templates the fallback text');
  assert.equal(PASSIVE.test(line.body), false, line.body);
});

test('a standalone phone is marked set up before its first Trust AI greeting', (t) => {
  const h = setup({ prompts: true });
  t.after(() => h.db.close());
  h.org.add(agent('ag_boss', 'Manager', { mode: 'manager', template: 'manager', createdAt: 1 }));
  markSetUp(h.services); // startOwn must link the phone before it can show the cards
  assert.ok(!h.settings.get().onboarding.deviceSetup);
  h.make().start();
  assert.equal(h.settings.get().onboarding.deviceSetup, true);
  assert.ok(!h.settings.get().profile.deviceUse, 'the question stays out of the shared answer');
});

test('reset(): the layer is open again at the first card; start() closes it again', () => {
  const h = setup();
  const onboarding = h.make();
  h.org.add(agent('ag_boss', 'Manager', { mode: 'manager', createdAt: 1 }));
  onboarding.start();
  assert.deepEqual(h.settings.get().onboarding, { completed: true, step: 'done' });
  onboarding.reset();
  assert.deepEqual(h.settings.get().onboarding, { completed: false, step: 'ai' });
  onboarding.start();
  assert.deepEqual(h.settings.get().onboarding, { completed: true, step: 'done' });
});

test('start() makes the meeting a company starts with, once: "Set up team again" makes no second one and brings no deleted one back', () => {
  const h = setup();
  new Feed(h.db, () => h.clock.now()).watch();
  const onboarding = h.make();
  h.org.add(agent('ag_boss', 'Manager', { mode: 'manager', createdAt: 1 }));
  const rooms = () => h.db.all<{ id: string }>("SELECT id FROM conversations WHERE json_extract(settings, '$.room') = 1").map((row) => row.id);
  onboarding.start();
  assert.deepEqual(rooms(), [COMPANY_ROOM_ID]);
  onboarding.reset();
  onboarding.start();
  assert.deepEqual(rooms(), [COMPANY_ROOM_ID], 'the same one');
  h.chats.remove(COMPANY_ROOM_ID);
  onboarding.reset();
  onboarding.start();
  assert.deepEqual(rooms(), [], 'deleted for good');
});

for (const [when, written] of [['before', false], ['after', true]] as const) {
  test(`the app ends right ${when} Start writes the settings file: the meeting is in the database already, and there is one`, () => {
    const h = setup();
    new Feed(h.db, () => h.clock.now()).watch();
    const onboarding = h.make();
    h.org.add(agent('ag_boss', 'Manager', { mode: 'manager', createdAt: 1 }));
    const save = h.settings.update;
    let stands = false;
    h.settings.update = (patch) => {
      h.db.afterCommit(() => { stands = Boolean(h.chats.get(COMPANY_ROOM_ID)); }); // at once only when no transaction is open
      assert.ok(stands, 'nothing the file says "done" about can still be taken back');
      if (written) save.call(h.settings, patch);
      throw new Error('the app is gone');
    };
    assert.throws(() => onboarding.start(), /the app is gone/);
    h.settings.update = save;
    assert.equal(isSetUp(h.services), written);
    assert.ok(h.chats.get(COMPANY_ROOM_ID));
    const { conversationId } = onboarding.start();
    assert.equal(isSetUp(h.services), true);
    assert.equal(managerLines(h, conversationId, 'ag_boss').length, 1, 'one greeting');
    assert.equal(h.db.all("SELECT id FROM conversations WHERE json_extract(settings, '$.room') = 1").length, 1);
  });
}
test('a company set up before 2.1.157 without that meeting gets none from "Set up team again"', () => {
  const h = setup();
  const onboarding = h.make();
  h.org.add(agent('ag_boss', 'Manager', { mode: 'manager', createdAt: 1 }));
  h.settings.update({ onboarding: { completed: true, step: 'done' } });
  assert.equal(isSetUp(h.services), true, 'the mark a running company has');
  onboarding.reset();
  onboarding.start();
  assert.equal(h.chats.get(COMPANY_ROOM_ID), undefined);
  assert.equal(new KvRepo(h.db).has('company.state', 'new-number'), false, 'a legacy company keeps its ID format');
});
