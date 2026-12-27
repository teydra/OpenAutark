// Rebuild B step 1 (12.12.2026, cross-check #13): the default 1:1 is made when it is first used, never at a hire or a
// start (runtime/chat/direct.ts). Found by (viewer, agent); the first open (rpc chats.direct) or first line makes it,
// quiet: no line, nothing unread, nobody woken. What stays: the first run's Manager chat (firstDirect), an older untitled
// chat of the two adopted, chats that exist, and the archive follow (direct-archived.test.ts).
// Owns: these assertions. Never: the UI's order of such chats (test/unit/ui/chat-list-order.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { harness, tick } from './harness.ts';
import { FakeNumbers, OWNER as FIRST } from '../devices/sync-net.ts';
import { COMPANY_ROOM_ID } from '../../../src/runtime/chat/company-room.ts';
import { findDirect, findOrCreateDirect, firstDirect, isDirect, keepArchivedDirects } from '../../../src/runtime/chat/direct.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { Onboarding } from '../../../src/runtime/onboarding/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const ANNA = 'per_anna000000';

/** The chat harness (real chats, delivery, wakes) with the real org on the same database and bus. */
function setup() {
  const h = harness();
  const org = new Org({ db: h.db, bus: h.bus, clock: h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  (h.services as { org: unknown }).org = org;
  h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Anna Berg', 'active', 0, 0)`, [ANNA]);
  return { ...h, org, services: h.services as RuntimeServices };
}

const allChats = (h: ReturnType<typeof setup>) => h.chats.list({ includeHidden: true });

/** The 1:1 of `viewerId` with `agentId` is there, untitled and empty, and asks nothing of anyone. */
function assertQuietDefault(h: ReturnType<typeof setup>, viewerId: string, agentId: string): string {
  const id = findDirect(h.services, viewerId, agentId);
  assert.ok(id, `a default 1:1 of ${viewerId} with ${agentId}`);
  const chat = h.chats.get(id)!;
  assert.equal(isDirect(chat), true);
  assert.equal(chat.title, '', 'untitled: the list names it after the agent');
  assert.deepEqual(h.chats.members(id).map((m) => m.memberId).sort(), [viewerId, agentId].sort());
  assert.equal(h.chats.messages(id).length, 0, 'no line – not even a status line');
  const summary = h.chats.summary(id);
  assert.equal(summary.unread, 0);
  assert.equal(summary.last, undefined);
  return id;
}

test('a hire makes no 1:1 – a sub-agent and an agent\'s own hire too; nobody is woken, nobody notified', async () => {
  const h = setup();
  const off = keepArchivedDirects(h.services);
  const manager = h.org.ensureSeed()!;
  const mira = h.org.create({ name: 'Mira', role: 'Research', createdBy: HUMAN_ID });
  h.org.create({ name: 'Ben', managerId: mira.id, createdBy: HUMAN_ID });
  h.org.create({ name: 'Ada', createdBy: manager.id });
  await tick();
  assert.equal(allChats(h).length, 0, 'no chat is made by a hire or a start');
  assert.deepEqual(h.wakeRows(), []);
  assert.deepEqual(h.notified, []);
  off();
});

test('first open makes the viewer\'s 1:1 – the owner\'s and a person\'s, each their own; the second open finds it; quiet', () => {
  const h = setup();
  const mira = h.org.create({ name: 'Mira', createdBy: HUMAN_ID });
  const tom = h.org.create({ name: 'Tom', createdBy: HUMAN_ID });
  assert.equal(findDirect(h.services, HUMAN_ID, mira.id), undefined, 'not there before the first open');

  const owner = findOrCreateDirect(h.services, HUMAN_ID, mira.id, { createdBy: HUMAN_ID });
  assertQuietDefault(h, HUMAN_ID, mira.id);
  assert.equal(findOrCreateDirect(h.services, HUMAN_ID, mira.id), owner, 'found, not doubled');

  // A person who joined later gets one with every agent – also with the ones hired before them – on first use.
  const anna = findOrCreateDirect(h.services, ANNA, mira.id, { createdBy: ANNA });
  assert.notEqual(anna, owner, 'Anna\'s 1:1 with Mira is her own chat, not the owner\'s');
  assertQuietDefault(h, ANNA, mira.id);
  assert.equal(findDirect(h.services, ANNA, tom.id), undefined, 'one open makes one chat');
  assert.equal(findDirect(h.services, HUMAN_ID, tom.id), undefined);
  assert.equal(allChats(h).length, 2);
  assert.deepEqual(h.wakeRows(), [], 'an empty 1:1 wakes nobody');
});

test('first open adopts an older untitled chat of the two, never a chat named after a topic', () => {
  const h = setup();
  const mira = h.org.create({ name: 'Mira', createdBy: HUMAN_ID });
  const tom = h.org.create({ name: 'Tom', createdBy: HUMAN_ID });
  const topic = h.chats.create({ title: 'Video editing', agentIds: [mira.id], createdBy: HUMAN_ID });
  h.clock.advance(1000);
  const older = h.chats.create({ agentIds: [tom.id], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: older.id, body: 'Can you check the invoice?', authorId: HUMAN_ID, authorKind: 'human' });
  assert.equal(findOrCreateDirect(h.services, HUMAN_ID, tom.id), older.id, 'adopted, not doubled');
  const miraDirect = findOrCreateDirect(h.services, HUMAN_ID, mira.id);
  assert.notEqual(miraDirect, topic.id, 'a topic chat stays a topic chat');
  assert.equal(allChats(h).length, 3, 'topic, Tom\'s adopted chat, the one new chat with Mira');
});

test('a company made to connect (no Manager seeded) that becomes one of its own instead: Start makes the Manager and its 1:1', () => {
  const h = setup();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  Object.assign(h.services, {
    settings, accounts: { list: () => [], detect: async () => ({}) },
    prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')),
  });
  const { conversationId } = new Onboarding({ services: () => h.services }).start();
  const team = h.org.list();
  assert.deepEqual(team.map((agent) => agent.template), ['manager']);
  assert.equal(findDirect(h.services, HUMAN_ID, team[0]!.id), conversationId);
  assert.equal(settings.get().onboarding.step, 'done');
});

test('Start on the second CEO\'s PC greets her in her own chat with the Manager, never in the first CEO\'s', () => {
  const h = setup();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  Object.assign(h.services, {
    settings, accounts: { list: () => [], detect: async () => ({}) },
    prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')),
  });
  const manager = h.org.ensureSeed()!;
  const his = findOrCreateDirect(h.services, HUMAN_ID, manager.id, { createdBy: HUMAN_ID }); // from before she came
  const numbers = new FakeNumbers(h.bus, { user: 2, device: 2 });
  for (const entry of [FIRST, { ...FIRST, n: 2, name: 'Lena', ref: 'per_lena000001' }]) numbers.know({ list: 'users', entry });
  h.services.numbers = numbers;
  const start = () => new Onboarding({ services: () => h.services }).start().conversationId;
  const hers = start();
  assert.notEqual(hers, his);
  assert.equal(h.chats.get(hers)!.settings.ownOf, 'per_lena000001');
  h.clock.advance(60_000);
  h.chats.send({ conversationId: his, body: 'Good morning', authorId: HUMAN_ID, authorKind: 'human', deliver: false });
  assert.equal(start(), hers, 'asked again, with his chat the newer one');
  assert.deepEqual(h.chats.messages(his).map((line) => line.body), ['Good morning']);
});

test('first run: firstDirect makes the Manager\'s 1:1 – onboarding.start uses it, no second chat; idempotent; never throws', () => {
  const h = setup();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  Object.assign(h.services, {
    settings, accounts: { list: () => [], detect: async () => ({}) },
    prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')),
  });
  const manager = h.org.ensureSeed()!; // main.ts: ensureSeed, then firstDirect
  const deps = { ...h.services, org: h.org } as unknown as Parameters<typeof firstDirect>[0];
  const first = firstDirect(deps, manager.id)!;
  assertQuietDefault(h, HUMAN_ID, manager.id);
  assert.equal(firstDirect(deps, manager.id), first, 'idempotent');
  const { conversationId } = new Onboarding({ services: () => h.services }).start();
  assert.equal(conversationId, first);
  assert.deepEqual(allChats(h).map((chat) => chat.id).filter((id) => id !== COMPANY_ROOM_ID), [first], 'no duplicate first-run chat beside the company\'s meeting');

  const warnings: string[] = [];
  const failing = { ...deps, log: { warn: (message: string) => warnings.push(message) },
    chats: Object.assign(Object.create(h.chats) as typeof h.chats, { create: () => { throw new Error('disk full'); } }) } as unknown as Parameters<typeof firstDirect>[0];
  assert.equal(firstDirect(failing, 'ag_nobody'), undefined, 'a failure is logged, not thrown');
  assert.deepEqual(warnings, ['first chat with the Manager not made']);
});
