// 03.12.2026 (Redaktionsgrenzen, second round): the credential of a sign-in link is hidden where an agent's words are kept –
// the chat line (a <chat> block through the outbox, a run's answer, an edit, the call voice's row), the journal copies of the
// agent's own text and of a native tool's output, the subconscious's stored calls – and in the error a guest's caller reads.
// The same rule as before: a presentation rule only. A person's, an external contact's and a system line stay as written; an
// ordinary address (also an anchor) stays byte for byte; an explicit magic-link path hides its token however short.
// Owns: these assertions. Never: a real address, a real journal or a real provider – invented example.invalid values only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, tool } from './helpers.ts';
import { agent, harness } from '../chat/harness.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { VoiceRow } from '../../../src/runtime/calls/voice-row.ts';
import { Registry, maskedThrow } from '../../../src/runtime/tools/registry.ts';
import { runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { guestRunId } from '../../../src/runtime/tools/guest.ts';
import { journalTrace } from '../../../src/runtime/agents/journal-trace.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { maskLinksInText } from '../../../src/shared/secrets/secret-names.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

const VALUE = 'Qm4xT8vLk2ZrN7wBc5Hd'; // invented, no key shape
const LINK = `https://app.example.invalid/magic-link#${VALUE}`;
const MASKED = 'https://app.example.invalid/magic-link#hidden';
const ORDINARY = 'https://example.invalid/docs?lang=de#faq';

function chatRig() {
  const h = harness();
  h.org.add(agent('ag_mara', 'Mara', { mode: 'manager' }));
  h.org.add(agent('ag_tom', 'Tom', { managerId: 'ag_mara' }));
  const chat = h.chats.create({ title: 'Probe', agentIds: ['ag_tom'], createdBy: 'human' });
  return { h, chat };
}

test('the explicit magic-link shape hides its credential however short; ordinary pages and anchors stay', () => {
  const hidden = [
    ['https://app.example.invalid/magic-link/ab12', 'https://app.example.invalid/magic-link/hidden'],
    ['https://app.example.invalid/magic-link#7Kq', 'https://app.example.invalid/magic-link#hidden'],
    ['https://app.example.invalid/auth/Login_Link/x9', 'https://app.example.invalid/auth/Login_Link/hidden'],
    ['https://app.example.invalid/passwordless/482913?lang=de', 'https://app.example.invalid/passwordless/hidden?lang=de'],
    ['https://app.example.invalid/MagicLink/Zq#8', 'https://app.example.invalid/MagicLink/hidden#hidden'],
  ];
  for (const [raw, masked] of hidden) {
    const out = maskLinksInText(`open ${raw}.`);
    assert.equal(out, `open ${masked}.`, raw);
    assert.equal(maskLinksInText(out), out, 'idempotent');
  }
  const kept = [
    'https://example.invalid/login/help', 'https://example.invalid/verify/email', 'https://example.invalid/auth/callback',
    'https://example.invalid/invite/team', 'https://example.invalid/login#top', 'https://example.invalid/magic/spells',
    'https://example.invalid/docs#x9', 'https://magic-link.example.invalid/pricing#top', ORDINARY,
  ];
  for (const raw of kept) assert.equal(maskLinksInText(raw), raw, raw);
  assert.equal(maskLinksInText('https://example.invalid/login/0123456789abcdefXYZ'), 'https://example.invalid/login/hidden', 'the long-token rule of the other words stays');
});

test('chat: an agent line (send), its edit and a run answer hide the credential; a person, a contact and a status line stay as written', () => {
  const { h, chat } = chatRig();
  const body = `Login: ${LINK}\nDocs: ${ORDINARY}`;
  const line = h.chats.send({ conversationId: chat.id, body, authorId: 'ag_tom', authorKind: 'agent' });
  assert.equal(line.body, `Login: ${MASKED}\nDocs: ${ORDINARY}`);
  assert.equal(h.chats.message(line.id)!.body, line.body, 'stored masked');

  const edited = h.chats.edit(line.id, `Again: ${LINK}`, 'ag_tom');
  assert.equal(edited.body, `Again: ${MASKED}`);
  assert.ok(edited.editedAt);
  assert.ok(!JSON.stringify(h.chats.messages(chat.id)).includes(VALUE), 'no stored line holds the value');

  const answer = h.chats.postAgentMessage(chat.id, 'ag_tom', 'run_1', { body: `Done: ${LINK}` });
  assert.equal(answer.body, `Done: ${MASKED}`);

  const person = h.chats.send({ conversationId: chat.id, body: `from me: ${LINK}`, authorId: 'human', authorKind: 'human' });
  assert.equal(person.body, `from me: ${LINK}`, 'the person\'s own words are never changed');
  assert.equal(h.chats.edit(person.id, `me again: ${LINK}`, 'human').body, `me again: ${LINK}`);
  const status = h.chats.send({ conversationId: chat.id, body: `note ${LINK}`, kind: 'status', authorId: 'ag_tom', authorKind: 'agent' });
  assert.equal(status.body, `note ${LINK}`, 'a status line is no agent text');
});

test('chat: an app fence runs as written, the words around it are masked', () => {
  const { h, chat } = chatRig();
  const fence = `\`\`\`app title="Map"\n<script src="https://maps.example.invalid/js?key=${VALUE}"></script>\n\`\`\``;
  const body = `Open ${LINK}\n${fence}\nand ${LINK}\n`;
  const line = h.chats.send({ conversationId: chat.id, body, authorId: 'ag_tom', authorKind: 'agent' });
  assert.equal(line.body, `Open ${MASKED}\n${fence}\nand ${MASKED}\n`);
  // 03.12. (review): an app fence that is never closed is no exception – its rest is the message's text, so the credential is hidden.
  const open = `\`\`\`app\n<a href="${LINK}">x</a>`;
  assert.equal(h.chats.send({ conversationId: chat.id, body: open, authorId: 'ag_tom', authorKind: 'agent' }).body, `\`\`\`app\n<a href="${MASKED}">x</a>`);
  const tilde = `~~~app\n<a href="${LINK}">x</a>\n~~~\nafter ${LINK}`;
  assert.equal(h.chats.send({ conversationId: chat.id, body: tilde, authorId: 'ag_tom', authorKind: 'agent' }).body, `~~~app\n<a href="${MASKED}">x</a>\n~~~\nafter ${MASKED}`, 'a closed tilde fence hides an explicit sign-in credential too');
});

test('chat: a <chat> block through the outbox (also its to-dos) is posted masked, once', async () => {
  const { h, chat } = chatRig();
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.segment(`<chat to="${chat.id}">Here is the way in: ${LINK} and ${ORDINARY}</chat>`, true);
  await out.done();
  const lines = h.chats.messages(chat.id).filter((m) => m.authorId === 'ag_tom');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].body, `Here is the way in: ${MASKED} and ${ORDINARY}`);
  assert.deepEqual(out.posted, [chat.id]);
});

test('chat: the call voice row (native direct chat) stores its words masked, streaming and final', () => {
  const { h, chat } = chatRig();
  const services = h.services as RuntimeServices;
  services.secrets = { redact: (text: string) => text } as unknown as RuntimeServices['secrets'];
  const row = new VoiceRow(() => services, { conversationId: chat.id, agentId: 'ag_tom', callId: 'call_1', name: 'Tom' });
  row.write(`I sent ${LINK}`);
  assert.equal(row.message!.body, 'I sent', 'an address still being written is held back');
  row.write(`I sent ${LINK} and`);
  assert.equal(row.message!.body, `I sent ${MASKED} and`, 'a finished address is masked in the stream');
  const final = row.close(`I sent ${LINK} and ${ORDINARY}`, 'm1')!;
  assert.equal(final.body, `I sent ${MASKED} and ${ORDINARY}`);
  assert.ok(!JSON.stringify(h.chats.messages(chat.id)).includes(VALUE));
});

const GENERAL = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' } as unknown as ModeInfo;

test('guest: a throw reaches its caller masked, with its class, code, retry time and details kept', async () => {
  const h = setup();
  const services = h.services as RuntimeServices;
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  services.runs = runs as unknown as RuntimeServices['runs'];
  services.modes = { get: () => GENERAL } as unknown as RuntimeServices['modes'];
  services.devices = { self: () => ({ id: 'dev_desk', name: 'Desk' }), list: () => [{ id: 'dev_desk', name: 'Desk', kind: 'pc', status: 'online', self: true, n: 1 }, { id: 'dev_note', name: 'Notebook', kind: 'pc', status: 'online', self: false, n: 2 }] } as unknown as RuntimeServices['devices'];
  const registry = new Registry({ services: () => services });
  services.tools = registry;
  registry.register(tool('probe.fetch', 'read', {
    remote: true,
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    run: async (args) => { throw new WorkforceError('rate_limited', `slow down at ${String(args.url)}`, { retryAfterMs: 4000, details: { limit: 3 } }); },
  }));
  const call = { name: 'probe.fetch', args: { url: LINK }, agentId: 'ag_far', agentName: 'Lena', runId: 'run_far', callId: 'g1', mode: 'general' };
  await assert.rejects(runRemoteTool(services, call, 'dev_note', new AbortController().signal), (error: unknown) => {
    assert.ok(error instanceof WorkforceError, 'still the same class');
    assert.equal(error.code, 'rate_limited');
    assert.equal(error.retryAfterMs, 4000);
    assert.deepEqual(error.details, { limit: 3 });
    assert.equal(error.message, `slow down at ${MASKED}`);
    assert.ok(!String(error.stack).includes(VALUE), 'no part of the value stays in the stack text');
    return true;
  });
  const items = JSON.stringify(runs.items(guestRunId({ runId: 'run_far' }, { kind: 'pc', id: 'dev_note' })));
  assert.ok(!items.includes(VALUE), "the guest run's journal holds no value either");
});

test('guest: maskedThrow leaves an error without a credential and a non-error exactly as they were', () => {
  const services = { secrets: { redact: (text: string) => text } } as unknown as RuntimeServices;
  const plain = new WorkforceError('not_found', `no page at ${ORDINARY}`);
  assert.equal(maskedThrow(services, plain), plain);
  const text = 'a string';
  assert.equal(maskedThrow(services, text), text);
  const typed = Object.assign(new TypeError(`bad ${LINK}`), { code: 'bad_request' });
  const copy = maskedThrow(services, typed) as TypeError & { code: string };
  assert.ok(copy instanceof TypeError);
  assert.equal(copy.code, 'bad_request');
  assert.equal(copy.message, `bad ${MASKED}`);
  assert.equal(typed.message, `bad ${LINK}`, 'the original error is not changed');
});

test('journal: the subconscious\'s stored calls hold the masked output, never the raw text', () => {
  const stored: Array<{ kind: string; data: { output?: { content: Array<{ text: string }> }; summary?: string; args?: string } }> = [];
  const services = {
    secrets: { redact: (text: string) => text },
    runs: { item: (_run: string, item: (typeof stored)[number]) => { stored.push(item); return { id: 'ri' }; } },
    log: { warn() {} },
  } as unknown as RuntimeServices;
  const plan = { trace: { calls: [{ tool: 'mail.read', args: { id: 'm1' }, output: `Your link: ${LINK} – docs: ${ORDINARY}` }] } };
  journalTrace(services, plan as never, 'run_1');
  const result = stored.find((item) => item.kind === 'tool_result')!;
  assert.equal(result.data.output!.content[0].text, `Your link: ${MASKED} – docs: ${ORDINARY}`);
  assert.ok(!JSON.stringify(stored).includes(VALUE));
});