// The first chat's opening lines (runtime/onboarding/service.ts start(), brief.ts, resources/prompts/onboarding.md, the
// onboarding.start RPC in rpc/handlers/app.ts). F07 (owner 15.11.2026): Start posts the start line in the person's voice
// (it says the app sent it) and B-090's fixed Manager line right below it, both written by the app – nobody wakes, no
// turn runs, the startup sweep finds nothing to answer. The person's answer is an ordinary message: one 'message' wake,
// exactly one Manager turn, routed as a person's request. onboarding.start takes no params.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Onboarding } from '../../../src/runtime/onboarding/service.ts';
import { BRIEF_MAX, cardsText, setupLines } from '../../../src/runtime/onboarding/brief.ts';
import { groupWakes } from '../../../src/runtime/agents/dispatch-groups.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { register as registerChats } from '../../../src/runtime/rpc/handlers/chats.ts';
import { register as registerApp } from '../../../src/runtime/rpc/handlers/app.ts';
import { parseMessage } from '../../../src/shared/blocks/parse.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { agent, harness } from '../chat/harness.ts';
import { flush, setup as dispatcherSetup } from '../dispatcher/fakes.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
/** App text is English only (CEO 13.12.2026): one greeting per mode – the tour (14.1.58), a first job (typed or spoken),
 *  then the optional points in one short paragraph; the Manager answers in the person's language from its first turn. */
const GREETING = [/^Hi Lena Hess, I'm your Manager/, /Shall I show you everything Autark can do/, /microphone/, /do you use it too/, /not to interrupt/, /private/, /set everything up/, /saved browser logins/, /stored PC password/];
const SECURE_GREETING = [/^Hi Lena Hess, I'm your Manager – your right hand in Autark\.\n\nShall I show you everything Autark can do/, /\n\nOr give me a first job/, /microphone/, /how independently we should work/, /human names or role names/, /Whatever stays open, I decide\./];

/** The chat harness (real chats, delivery, wakes) with real settings and the shipped prompts – as service.test.ts. */
function withServices<H extends ReturnType<typeof harness>>(h: H) {
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  Object.assign(h.services, {
    settings, accounts: { list: () => [], detect: async () => ({}) },
    prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')),
  });
  const services = h.services as RuntimeServices;
  const manager = h.org.add(agent('ag_boss', 'Manager', { mode: 'manager', template: 'manager', createdAt: 1 }));
  settings.update({ profile: { name: 'Lena Hess', company: 'Hess GmbH' } });
  return { ...h, services, settings, manager, onboarding: new Onboarding({ services: () => services }) };
}

/** The Manager's lines in a chat. */
const managerLines = (h: ReturnType<typeof withServices>, conversationId: string) => h.chats.messages(conversationId).filter((message) => message.authorId === h.manager.id);
/** The person's lines in a chat. */
const personLines = (h: ReturnType<typeof withServices>, conversationId: string) => h.chats.messages(conversationId).filter((message) => message.authorId === HUMAN_ID);
/** What the shipped start line begins with: it says the app sent it. */
const START = /^Sent by Autark when I clicked Start: /;

test("start(): the start line as the person's, the Manager's greeting right below it, in English for a German profile too; nobody wakes", () => {
  const h = withServices(harness());
  const { conversationId } = h.onboarding.start();

  const lines = h.chats.messages(conversationId).filter((message) => message.kind === 'text');
  assert.equal(lines.length, 2);
  const [opener, greeting] = lines;
  assert.equal(opener.authorId, HUMAN_ID, "the start line is the person's");
  assert.equal(opener.authorKind, 'human');
  assert.equal(opener.meta.via, 'start', 'marked: the chat shows it as a small note, the agent still reads it as the person\'s line');
  assert.match(opener.body, START, 'it says the app sent it at Start');
  assert.ok(opener.body.length < 200, 'a short line: the plan is the Manager\'s');
  assert.equal(greeting.seq, opener.seq + 1, 'the greeting directly below it');
  assert.equal(greeting.authorId, h.manager.id, "the Manager's own message");
  assert.equal(greeting.authorKind, 'agent');
  for (const point of GREETING) assert.match(greeting.body, point);
  assert.match(greeting.body, /set everything up/, 'whole PC: the full setup offer');
  assert.doesNotMatch(greeting.body, START, 'the start line is not repeated in the greeting');
  assert.equal(h.wakeRows().length, 0, 'no turn at Start');
  assert.equal(h.delivery.recover(), 0, 'the startup sweep finds nothing to answer either');
  const managerCursor = h.chats.members(conversationId).find((member) => member.memberId === h.manager.id)?.readSeq ?? 0;
  assert.ok(managerCursor < opener.seq, 'the Manager has not read the start line yet: its first turn reads both lines');
  assert.deepEqual(h.settings.get().onboarding, { completed: true, step: 'done', deviceSetup: true });
  assert.equal(greeting.meta.setupGreeting, true);
  assert.equal(cardsText(h.services), '', 'no second setup question after the Trust greeting');
  for (const line of lines) assert.doesNotMatch(line.body, /profile\.deviceUse|not the person's words/);
});

test('asked twice: the two lines once; after "Set up team again" with an answer in between, both again', () => {
  const h = withServices(harness());
  const first = h.onboarding.start();
  assert.deepEqual(h.onboarding.start(), first, 'the same chat again');
  assert.equal(managerLines(h, first.conversationId).length, 1, 'never posted twice');
  assert.equal(personLines(h, first.conversationId).length, 1, 'the start line neither');
  h.chats.send({ conversationId: first.conversationId, body: 'Später.', authorId: HUMAN_ID, authorKind: 'human' });
  h.wakes.done(h.wakes.claim(h.manager.id).map((wake) => wake.id)); // the answer's own wake is not this test's
  h.onboarding.reset();
  h.onboarding.start();
  assert.equal(managerLines(h, first.conversationId).length, 2, 'the person answered: the first message is the newest line again');
  assert.deepEqual(h.chats.messages(first.conversationId).slice(-2).map((message) => message.authorId), [HUMAN_ID, h.manager.id], 'start line, then greeting');
  assert.equal(h.wakeRows().length, 0, 'the second start wakes nobody either');
});

const PASSWORD_IMPORT = [/^Shall I import the passwords saved in your browser\? They go unread/, 'Yes, import passwords', 'No, skip passwords'] as const;

test('real dispatcher: no turn at Start; the answer gives exactly ONE Manager turn, no notes', async () => {
  const h = withServices(dispatcherSetup());
  h.dispatcher.start();
  const { conversationId } = h.onboarding.start();
  await flush();
  assert.equal(h.executor.calls.length, 0, 'the first message is no turn');
  h.chats.send({ conversationId, body: 'Leg los.', authorId: HUMAN_ID, authorKind: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 1, 'one turn');
  const turn = h.executor.last().request;
  assert.equal(turn.agentId, h.manager.id);
  assert.equal(turn.conversationId, conversationId);
  assert.equal(turn.reason, 'message');
  assert.deepEqual(turn.notes, []);
  h.executor.last().finish();
  await flush();
  assert.equal(h.executor.calls.length, 1, 'no second turn');
  assert.equal(h.wakeRows().length, 0, 'nothing left in the queue');
});

test('"Set up team again" while a Manager task waits on the person: the first message wakes nobody, the answer in our 1:1 carries the task', async () => {
  const h = withServices(dispatcherSetup());
  const chat = h.chats.get(findOrCreateDirect(h.services as RuntimeServices, HUMAN_ID, h.manager.id, { createdBy: HUMAN_ID }))!; // the Manager's first chat: the owner's 1:1 with it (rebuild tasks P2: a waiting task ties a line in our 1:1 or in its room)
  const task = h.tasks.create({ conversationId: chat.id, title: 'Book the venue', assigneeKind: 'agent', assigneeId: h.manager.id, createdBy: HUMAN_ID });
  h.tasks.update(task.id, { status: 'waiting' as const, waitingOn: { on: 'who' as const, who: 'human', why: 'Which date?' } }, h.manager.id);
  h.wakes.done(h.wakes.claim(h.manager.id).map((wake) => wake.id)); // what the task itself queued is not this test's
  h.dispatcher.start();
  const { conversationId } = h.onboarding.start();
  assert.equal(conversationId, chat.id);
  assert.equal(h.chats.get(chat.id)?.title, chat.title, 'the start line names no chat');
  await flush();
  assert.equal(h.executor.calls.length, 0, 'the first message is no turn');
  h.chats.send({ conversationId, body: 'Am Freitag.', authorId: HUMAN_ID, authorKind: 'human' });
  // B-089: a wait set outside its own turn plans its re-check a day later (tasks/transitions.ts) – that one stands beside the message wake
  const rows = h.wakeRows().filter((row) => row.agent_id === h.manager.id && row.reason !== 'review');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].task_id, task.id);
  assert.equal(rows[0].note ?? null, null); // the person's line itself is the news
  await flush();
  assert.equal(h.executor.calls.length, 1);
  h.executor.last().finish();
  await flush();
  assert.equal(h.executor.calls.length, 1, 'no second Manager turn');
});
