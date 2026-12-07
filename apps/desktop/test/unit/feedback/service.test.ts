// Owns: what the runtime still does for feedback – redaction, the receiver file (resources/feedback/receiver.json), `feedback.status`
// (sending / receiving, receiving only for the owner) and `feedback.context` (the window's own part of a report it seals itself).
// Einfach-Runde 29.11.2026: the runtime keeps, lists, sends and resends no report – each device writes its own row (the page: ui/feedback/direct.ts,
// the agent's tool: tools/agent-feedback-report.test.ts) – so the tests of feedback.create/send/list/dismiss, the outbox of sealed letters and the
// resend timer are gone with them.
// Never: contacts Firebase, reads real keys or treats anything as delivery.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FeedbackService } from '../../../src/runtime/feedback/service.ts';
import { redactText } from '../../../src/shared/secrets/redact-text.ts';
import { RECEIVER_KEY_ID } from '../../../src/runtime/feedback/inbox.ts';
import { readReceiver } from '../../../src/runtime/feedback/receiver.ts';
import { generateReceiverKeys } from '../../../src/runtime/feedback/seal.ts';
import { register as registerApp } from '../../../src/runtime/rpc/handlers/app.ts';
import { allowedScope, HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { API_KEY, PROJECT, fakeMailbox, feedbackEnv, type Env } from './fakes.ts';

const envs: Env[] = [];
after(() => { for (const env of envs) env.cleanup(); });
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };

function setup() {
  const env = feedbackEnv();
  envs.push(env);
  const team = generateReceiverKeys();
  const receiver = { publicKey: team.publicKey, project: PROJECT, apiKey: API_KEY };
  const box = fakeMailbox();
  const service = (patch: Partial<ConstructorParameters<typeof FeedbackService>[0]> = {}) => new FeedbackService({ services: () => env.s, receiver, fetch: box.fetch, ...patch });
  return { env, team, receiver, box, service };
}

test('no report relay is left: the runtime has no feedback.create / send / list / dismiss and keeps no report', () => {
  const table = new HandlerTable(); registerApp(table);
  for (const gone of ['feedback.create', 'feedback.send', 'feedback.list', 'feedback.dismiss']) assert.equal(table.get(gone as never), undefined, gone);
  for (const kept of ['feedback.status', 'feedback.context']) assert.ok(table.get(kept as never), kept);
  const service = new FeedbackService({ services: () => feedbackEnv().s });
  for (const gone of ['create', 'send', 'list', 'dismiss', 'resendPending']) assert.equal((service as unknown as Record<string, unknown>)[gone], undefined, gone);
});

test('redaction removes keys, tokens, passwords, e-mail addresses and user names in paths', () => {
  const input = [
    'key sk-proj-AbCdEfGhIjKlMnOpQrStUv123 and ghp_abcdefghijklmnopqrstuvwxyz0123',
    'Authorization: Bearer abc.def.ghijklmnopqrstuvwxyz',
    'password = hunter2 and passwort: geheim',
    'mail me: max.mustermann@example.de',
    'C:\\Users\\alex\\AppData\\Roaming\\workforce and /home/max/.config and /Users/anna/Library',
    'https://x.test/cb?code=12345&state=ok',
    'card 4111 1111 1111 1111, order 1234567890123',
  ].join('\n');
  const out = redactText(input);
  for (const leaked of ['sk-proj-AbCd', 'ghp_abc', 'abc.def.ghij', 'hunter2', 'geheim', 'max.mustermann', 'alex', '/home/max', 'anna', '12345&', '4111 1111']) {
    assert.equal(out.includes(leaked), false, `${leaked} leaked: ${out}`);
  }
  assert.match(out, /C:\\Users\\\[user\]\\AppData/);
  assert.match(out, /state=\[redacted\]/, 'Einfach-Runde 2 point 11: one rule – an OAuth state is hidden here as in the side tabs');
  assert.match(out, /order 1234567890123/);
  assert.equal(redactText(out), out);
});

test('the receiver file: resources/feedback/receiver.json, checked; the test override only for an unpackaged app', () => {
  const { env, team } = setup();
  assert.equal(readReceiver(env.s), undefined, 'absent: not set up');
  const file = path.join(env.resources, 'feedback', 'receiver.json');
  writeFileSync(file, '');
  assert.equal(readReceiver(env.s), undefined, 'empty: not set up');
  for (const bad of [{ publicKey: 'x', project: PROJECT, apiKey: API_KEY }, { publicKey: team.publicKey, project: 'Bad_Project', apiKey: API_KEY },
    { publicKey: team.publicKey, project: PROJECT, apiKey: 'short' }, { publicKey: team.publicKey, project: PROJECT, apiKey: API_KEY, endpoint: 'https://evil.example' }]) {
    writeFileSync(file, JSON.stringify(bad));
    assert.equal(readReceiver(env.s), undefined, JSON.stringify(bad));
  }
  writeFileSync(file, JSON.stringify({ publicKey: team.publicKey, project: PROJECT, apiKey: API_KEY }));
  assert.deepEqual(readReceiver(env.s), { publicKey: team.publicKey, project: PROJECT, apiKey: API_KEY });
  assert.deepEqual(new FeedbackService({ services: () => env.s }).status(), { sending: true, receiving: false });
  const other = path.join(env.data, 'other-receiver.json');
  mkdirSync(path.dirname(other), { recursive: true });
  writeFileSync(other, JSON.stringify({ publicKey: team.publicKey, project: 'other-project', apiKey: API_KEY, endpoint: 'http://127.0.0.1:4545' }));
  const previous = process.env.WORKFORCE_FEEDBACK_RECEIVER;
  try {
    process.env.WORKFORCE_FEEDBACK_RECEIVER = other;
    assert.equal(readReceiver(env.s)?.endpoint, 'http://127.0.0.1:4545');
    env.setPackaged(true);
    assert.equal(readReceiver(env.s)?.project, PROJECT, 'a packaged app reads only its shipped file');
  } finally {
    if (previous === undefined) delete process.env.WORKFORCE_FEEDBACK_RECEIVER; else process.env.WORKFORCE_FEEDBACK_RECEIVER = previous;
  }
});

test('feedback.status: sending with a receiver; receiving only with the team key – and only ever for the owner', async () => {
  const { env, service, team } = setup();
  assert.deepEqual(service().status(), { sending: true, receiving: false });
  assert.deepEqual(service({ receiver: null }).status(), { sending: false, receiving: false });
  await env.vault.save({ id: RECEIVER_KEY_ID, label: 'Feedback team key', kind: 'token', value: team.privateKey });
  assert.deepEqual(service().status(), { sending: true, receiving: true });
  const table = new HandlerTable(); registerApp(table);
  const entry = table.get('feedback.status')!;
  assert.equal(allowedScope(entry.rule, PHONE), true);
  const ctx = (feedback: unknown, scope: ClientScope) => ({ scope, services: env.s, extras: { feedback }, topics: new Set(), signal: new AbortController().signal }) as unknown as HandlerContext;
  assert.deepEqual(await entry.handler(undefined as never, ctx(service(), { kind: 'owner' })), { sending: true, receiving: true });
  assert.deepEqual(await entry.handler(undefined as never, ctx(service(), PHONE)), { sending: true, receiving: false }, 'a phone never learns of the inbox');
  assert.deepEqual(await entry.handler(undefined as never, ctx({ list: () => [] }, { kind: 'owner' })), { sending: false, receiving: false }, 'a service without status never claims sending');
});


test('feedback.context: the vault\'s and pattern redaction, never the runtime log (03.12.2026) – for a chat device; a service without it answers the words as they are', async () => {
  const { env, service } = setup();
  env.setDiagnostics(true); // the old "include diagnostics" switch no longer brings the log back
  const feedback = service();
  const context = feedback.context('The list jumps. password = hunter2');
  assert.match(context.text, /The list jumps/);
  assert.doesNotMatch(context.text, /hunter2/);
  assert.equal('diagnostics' in context, false, 'no log excerpt in the answer');
  assert.doesNotMatch(JSON.stringify(context), /engine failed|sk-proj|alex/, 'nothing of the runtime log (it holds a warning here) is in it');
  const table = new HandlerTable(); registerApp(table);
  const entry = table.get('feedback.context')!;
  assert.equal(allowedScope(entry.rule, PHONE), true);
  const ctx = (extra: unknown) => ({ scope: PHONE, services: env.s, extras: { feedback: extra }, topics: new Set(), signal: new AbortController().signal }) as unknown as HandlerContext;
  const answer = await entry.handler({ text: 'token: abc' } as never, ctx(feedback)) as { text: string };
  assert.ok(answer.text.length > 0);
  assert.deepEqual(await entry.handler({ text: 'plain words' } as never, ctx({ list: () => [] })), { text: 'plain words' });
  await assert.rejects(Promise.resolve().then(() => entry.handler({ text: 'x', other: 1 } as never, ctx(feedback))), /other/);
});
