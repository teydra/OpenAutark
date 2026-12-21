// 09.12.2026 (task 3.4.14, a tester's manual test on 0.3.40 with a real Codex engine: 0 of 4 held answers named Secure mode;
// after the switch to Trust AI the work got done but the "Allow once" to-dos stayed under Needs you):
// (1) a step Secure mode holds says so on the request's own to-do – the person does not depend on the model; every other
//     hold keeps its old line; (2) the refusal the model reads names Secure mode first, with the app's English labels;
// (3) a settings change that opens a held step ends its request and to-do and wakes the agent once (carefully: it may have
//     done the step already), and never switches anything itself (21.12.2026: Trust AI mode leaves no step asking).
// (4) 10.12.2026: its card offers "Switch to Trust AI" only for a step Secure mode alone holds.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { SECURITY_LABELS, securityDefaults, type SecurityMode, type SecuritySettings } from '../../../src/shared/model/security-settings.ts';
import { securityOf } from '../../../src/shared/model/system.ts';
import { offersTrust } from '../../../src/ui/settings/security-model.ts';
import { approvalNotes } from '../../../src/runtime/tasks/approval-todo.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const root = path.resolve('secure-card-release-root');

function setup(mode: SecurityMode, security: Partial<SecuritySettings> = {}, waitMs = 10) {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ profile: { name: 'Mia' }, security: { ...securityDefaults(mode), ...security } } as never);
  const services = h.services as RuntimeServices;
  services.settings = settings;
  services.paths = { data: path.join(root, 'data'), workspace: path.join(root, 'Workforce'), resources: path.join(root, 'res'), temp: path.join(root, 'data', 'tmp') } as RuntimeServices['paths'];
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_eva', 'Eva'));
  const sec = new Security({ services: () => services, waitMs });
  services.security = sec;
  const switchTo = (to: SecurityMode) => settings.update({ security: { ...securityOf(settings.get()), mode: to } } as never);
  const later = () => new Promise((resolve) => setImmediate(resolve)); // the review runs one microtask after a settings change
  return { ...h, settings, sec, switchTo, later };
}

type Req = Parameters<Security['gate']>[0];
const step = (extra: Partial<Req> = {}): Req => ({ agentId: 'ag_tom', capability: 'commands', summary: 'Run: npm install', fingerprint: `fp_${Math.random()}`, ...extra });
const textOf = async (sec: Security, req: Req) => { const result = await sec.gate(req); assert.equal(result.ok, false); return (result as { text: string }).text; };
const notesOf = (h: ReturnType<typeof setup>): string[] => h.tasks.todos(50).map((todo) => todo.notes);

test('a hold Secure mode causes: the to-do says Secure mode is the reason, in one line – where to switch stands behind the card\'s "More"', async () => {
  const h = setup('secure', { commands: 'ask' });
  await textOf(h.sec, step());
  const [notes] = notesOf(h);
  // 11.12.2026 (task 24.1.16): the card shows Allow once, No, More; "Switch to Trust AI" is behind More, so no Settings line
  assert.equal(notes, 'Secure mode is on for your computer, so Autark asks you first.');
  const push = h.notified.find((n) => n.kind === 'todo');
  assert.ok(push?.body?.includes('Secure mode is on for your computer') && !push.body.includes('Settings › Security'), 'the push says the reason only: ' + push?.body);
});

// 2.1.82 (CEO 21.12.2026): the switch to Trust AI takes Trust's Yes on money, publishing and messages (enterMode), so an Ask
// there in Secure mode is Secure mode's own hold. 3.1.17 (CEO 21.12.2026: "Da gibt's kein Allow Once … Das ist automatisch
// immer erlaubt"): an Ask still stored from earlier holds nothing in Trust AI mode – no request, no to-do.
test('an Ask in Secure mode is Secure mode\'s hold; the same Ask stored in Trust AI mode holds nothing', async () => {
  const secure = setup('secure', { message: 'ask' });
  await textOf(secure.sec, step({ capability: 'message', summary: 'Send a mail to Anna' }));
  assert.deepEqual(notesOf(secure), ['Secure mode is on for your computer, so Autark asks you first.']);
  const trust = setup('trust', { message: 'ask', publish: 'ask', money: 'ask' });
  for (const capability of ['message', 'publish', 'money'] as const) assert.equal((await trust.sec.gate(step({ capability, summary: 'Send it' }))).ok, true, capability);
  assert.deepEqual([notesOf(trust), trust.sec.requests()], [[], []]);
});

// 3.1.230 (a tester's 0.3.52 on a Linux PC: "Secure mode is on for <host name>, so Autark asks you first"): the to-do's text
// is one stored line every device shows, so one computer says "your computer"; the name stays where it tells PCs apart.
const pc = (name: string, self: boolean, extra: Record<string, unknown> = {}) => ({ id: `dev_${name}`, name, kind: 'pc', self, status: self ? 'online' : 'offline', ...extra });
const withPcs = (h: ReturnType<typeof setup>, ...devices: ReturnType<typeof pc>[]) => {
  (h.services as { devices: unknown }).devices = { self: () => devices.find((d) => d.self), list: () => devices, online: () => false };
};

test('Secure card: the person\'s one computer is "your computer", never its host name (3.1.230)', async () => {
  const h = setup('secure', { commands: 'ask' });
  withPcs(h, pc('my-pc-1234', true), { ...pc('S23', false), kind: 'phone' } as never, pc('old-laptop', false, { status: 'revoked' }),
    pc('gone-laptop', false, { revokedAt: 1 }), pc('new-laptop', false, { status: 'pairing' })); // a PC still pairing is not linked yet (Vera #640)
  await textOf(h.sec, step());
  const [notes] = notesOf(h);
  assert.match(notes, /^Secure mode is on for your computer, so Autark asks you first\./);
  assert.doesNotMatch(notes, /my-pc-1234/);
});

test('Secure card: with another PC linked the PC keeps its name – it is what tells them apart (3.1.230)', async () => {
  const h = setup('secure', { commands: 'ask' });
  withPcs(h, pc('my-pc-1234', true), pc('my-pc-5678', false));
  await textOf(h.sec, step());
  assert.match(notesOf(h)[0], /^Secure mode is on for my-pc-1234, so Autark asks you first\./);
  // a hold that is not Secure mode's keeps its old line with the name (21.12.2026: Trust AI mode itself holds no step any more)
  assert.equal(approvalNotes({ capability: 'message' }, 'my-pc-1234', false), `${SECURITY_LABELS.message} is closed on my-pc-1234 until you answer.`);
});

test('Secure card stays English (CEO 14.12.2026): "your computer" for the one computer', async () => {
  const h = setup('secure', { commands: 'ask' });
  withPcs(h, pc('my-pc-1234', true));
  await textOf(h.sec, step());
  assert.match(notesOf(h)[0], /^Secure mode is on for your computer, so Autark asks you first\./);
});

test('the answer the model reads while the ask waits names Secure mode first and where to change it, and the request is still the quick way', async () => {
  const h = setup('secure', { commands: 'ask' });
  const text = await textOf(h.sec, step());
  assert.ok(text.startsWith('BLOCKED – not executed. Why: Secure mode holds'), text);
  assert.ok(text.indexOf('Secure mode') < text.indexOf('to-dos'), 'the reason comes before the sentence about the to-dos');
  assert.match(text, /that Secure mode is why \(the words "Secure mode"\), with where to change it for good: Settings › Security/); // 11.12.2026: the agent's text names the place too
  assert.match(text, /also after my turn – when they tap "Allow once"/); // 16.12.2026: a plain ask outlives the turn
  assert.match(text, /that it goes on once Mia taps "Allow once" in their to-dos/);
  assert.match(text, /I never report it as done/);
});

test('a step Secure mode closes with no ask names Secure mode and the English labels', async () => {
  const h = setup('secure');
  const text = await textOf(h.sec, step({ capability: 'money', summary: 'Pay 20 € at shop.example' }));
  assert.match(text, /that Secure mode is why \(the words "Secure mode"\), with where to change it for good: Settings › Security \(Trust AI, or this one switch\)\. Those names stay in English, exactly as the app shows them, also when I write in another language/);
  assert.match(text, /Trust AI mode does not close it/);
});

test('a step Secure mode holds offers "Switch to Trust AI" on its card; in Trust AI mode the same step makes no card', async () => {
  const h = setup('secure', { commands: 'ask', message: 'ask' });
  await textOf(h.sec, step());
  await textOf(h.sec, step({ capability: 'message', summary: 'Send a mail to Anna' }));
  const [commands, message] = h.tasks.todos(50);
  assert.equal(offersTrust(h.sec.requests(), commands.id), true);
  // 21.12.2026: the switch to Trust AI takes Trust's own message, publish and money switches (security-settings.ts
  // enterMode), so Secure's Ask on messages is no reason for Trust AI to ask: the card offers it.
  assert.equal(offersTrust(h.sec.requests(), message.id), true, 'Trust AI mode opens this message');
  assert.deepEqual(h.sec.requests().map((r) => [r.todoId, r.trustOpens]), [[commands.id, true], [message.id, true]]);
  const trust = setup('trust', { message: 'ask' }); // an old Ask stored from earlier (CEO 21.12.2026)
  assert.equal((await trust.sec.gate(step({ capability: 'message', summary: 'Send a mail to Anna' }))).ok, true);
  assert.deepEqual([trust.sec.requests(), trust.tasks.todos(50)], [[], []], 'Trust AI mode holds nothing');
});

test('switching to Trust AI ends every held request (to-do done, quiet), also one whose switch still stores an Ask', async () => {
  const h = setup('secure', { commands: 'ask', message: 'ask' });
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const stop = h.sec.follow();
  await textOf(h.sec, step({ chatId: chat.id }));
  await textOf(h.sec, step({ chatId: chat.id, capability: 'message', summary: 'Send a mail to Anna' }));
  const [commands, message] = h.tasks.todos(50);
  assert.equal(h.sec.requests().length, 2);
  h.switchTo('trust');
  await h.later();
  assert.deepEqual(h.sec.requests(), [], 'Trust AI mode asks before nothing (CEO 21.12.2026)');
  for (const todo of [commands, message]) {
    assert.equal(h.tasks.get(todo.id)?.status, 'done');
    assert.equal(h.tasks.get(todo.id)?.result?.summary, 'Trust AI allows it');
  }
  assert.equal(securityOf(h.settings.get()).message, 'ask', 'the stored Ask is left as it was');
  assert.equal(securityOf(h.settings.get()).mode, 'trust', 'closing a to-do never changes a setting');
  stop();
});

test('a held request the settings open wakes its agent once, and the note says not to repeat what is already done', async () => {
  const h = setup('secure', { commands: 'ask' });
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.sec.follow();
  await textOf(h.sec, step({ chatId: chat.id, summary: 'Run: npm install', fingerprint: 'fp_install' }));
  await textOf(h.sec, step({ chatId: chat.id, summary: 'Run: npm test' }));
  h.switchTo('trust');
  await h.later();
  const wakes = h.wakeRows();
  assert.equal(wakes.length, 1, 'both steps of one chat: one wake');
  assert.equal(wakes[0].agent_id, 'ag_tom');
  assert.equal(wakes[0].conversation_id, chat.id);
  assert.match(wakes[0].note ?? '', /"Run: npm install", "Run: npm test"/);
  assert.match(wakes[0].note ?? '', /If I already did them since, or they are no longer needed, I do not run them again/);
  // no "once" grant is left behind: back in Secure mode the same step asks again
  h.switchTo('secure');
  const again = await h.sec.gate(step({ chatId: chat.id, summary: 'Run: npm install', fingerprint: 'fp_install' }));
  assert.equal(again.ok, false);
});

test('a call that is still waiting goes on by itself when the settings open its step: no wake', async () => {
  const h = setup('secure', { commands: 'ask' }, 5_000);
  h.sec.follow();
  const pending = h.sec.gate(step({ chatId: h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' }).id }));
  const [todo] = h.tasks.todos(50);
  h.switchTo('trust');
  await h.later();
  assert.equal((await pending).ok, true);
  assert.equal(h.tasks.get(todo.id)?.status, 'done');
  assert.equal(h.wakeRows().length, 0);
});

test('"Always" for a switch also ends the other requests of that switch, and keeps its own answer on the to-do it was given on', async () => {
  const h = setup('secure', { commands: 'ask' });
  h.sec.follow();
  await textOf(h.sec, step({ summary: 'Run: first', fingerprint: 'fp_first' }));
  await textOf(h.sec, step({ agentId: 'ag_eva', summary: 'Run: second', fingerprint: 'fp_second' }));
  const [first, second] = h.tasks.todos(50);
  const firstRequest = h.sec.requests().find((r) => r.summary === 'Run: first')!;
  h.sec.answer(firstRequest.id, 'setting');
  await h.later();
  assert.equal(h.sec.requests().length, 0);
  assert.equal(h.tasks.get(first.id)?.result?.summary, `Always: ${SECURITY_LABELS.commands}`);
  assert.equal(h.tasks.get(second.id)?.status, 'done');
  assert.deepEqual(h.wakeRows().map((w) => w.agent_id).sort(), ['ag_eva', 'ag_tom'], 'each agent is woken once');
});

test('a held write into Autark\'s setup (its own switch) is ended when Trust AI opens setup', async () => {
  const h = setup('secure');
  h.sec.follow();
  await textOf(h.sec, step({ capability: 'write', summary: 'Edit a shared skill', path: path.join(root, 'Workforce', 'skills', 'x.md') }));
  assert.deepEqual(h.sec.requests().map((r) => r.capability), ['setup'], 'the request carries the switch that decided it');
  h.switchTo('trust');
  await h.later();
  assert.equal(h.sec.requests().length, 0);
});

test('a request saved by an older version (no stored step): Secure mode leaves it alone (never guessed at); Trust AI mode ends it, waking nobody', async () => {
  const h = setup('secure');
  const old = { id: 'apr_old', agentId: 'ag_tom', agentName: 'Tom', at: h.clock.now(), capability: 'commands', summary: 'Run: npm install', fingerprint: 'fp_old' };
  new KvRepo(h.db).set('security.approvals', 'pending', [old], h.clock.now());
  h.sec.follow();
  assert.equal(h.sec.requests().length, 1);
  assert.equal(h.sec.requests()[0].trustOpens, undefined, 'without its step nothing is offered');
  h.settings.update({ security: { ...securityOf(h.settings.get()), commands: 'yes' } } as never);
  await h.later();
  assert.equal(h.sec.requests().length, 1, 'Secure mode: still there, it expires');
  h.switchTo('trust');
  await h.later();
  assert.equal(h.sec.requests().length, 0, 'Trust AI mode holds nothing (CEO 21.12.2026)');
  assert.equal(h.wakeRows().length, 0, 'its call gave up long since: nobody is sent to redo it');
});

// review of 3.1.17 (21.12.2026): the update that brings "Trust AI holds nothing" finds the steps the older app held – no
// settings change follows it, so the start releases them
test('the start in Trust AI mode releases what an older app held: to-dos done, the agent woken once, a step-less one quietly', async () => {
  const h = setup('secure', { commands: 'ask' });
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const old = { id: 'apr_old', agentId: 'ag_tom', agentName: 'Tom', at: h.clock.now(), capability: 'money', summary: 'Pay the domain', fingerprint: 'fp_old' };
  new KvRepo(h.db).set('security.approvals', 'pending', [old], h.clock.now()); // a confirm of 20.12.2026: no stored step
  await textOf(h.sec, step({ chatId: chat.id, summary: 'Run: npm install' }));
  const [todo] = h.tasks.todos(50);
  h.switchTo('trust'); // as stored on disk before the start: nobody follows the settings yet
  await h.later();
  assert.equal(h.sec.requests().length, 2, 'held until the start looks at them');
  assert.equal(h.sec.reconcile(), 2);
  assert.deepEqual(h.sec.requests(), []);
  assert.equal(h.tasks.get(todo.id)?.status, 'done');
  assert.equal(h.tasks.get(todo.id)?.result?.summary, 'Trust AI allows it');
  const wakes = h.wakeRows();
  assert.equal(wakes.length, 1);
  assert.equal(wakes[0].conversation_id, chat.id);
  assert.match(wakes[0].note ?? '', /^Autark started again, and Trust AI mode now allows "Run: npm install" – held until now/);
  assert.doesNotMatch(wakes[0].note ?? '', /changed the security settings|Pay the domain/);
});

test('the start in Secure mode keeps what is held as before', async () => {
  const h = setup('secure', { commands: 'ask' });
  await textOf(h.sec, step({ chatId: h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' }).id }));
  assert.equal(h.sec.reconcile(), 0);
  assert.equal(h.sec.requests().length, 1);
  assert.equal(h.wakeRows().length, 0);
});