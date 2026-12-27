// A live answer across two CEOs' PCs. The phone notice stays on the writing PC.
// Owns: both orders of the answer and its hint, and a catch-up. Never: real links or notifications.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHANGED_METHOD } from '../../../src/runtime/devices/sync/notices.ts';
import { AGENT, company, LENA, lines, open, say, settled } from './ceo-net.ts';
import { link } from './sync-net.ts';

for (const user of [1, 2]) test('user ' + user + ' hears one answer on their PC, not on the answering PC or another CEO’s laptop', async (t) => {
  const { net, make } = company(t);
  const host = make('dev_host', 3 - user);
  const other = make('dev_other', 3 - user);
  const asker = make('dev_asker', user);
  link(host, asker);
  link(host, other);
  await settled();
  const chat = open(asker);
  say(asker, chat, 'Check this');
  await settled();
  const ways: unknown[] = [];
  const notifications = asker.h.services.notifications;
  const record = notifications.notify;
  notifications.notify = (note, way) => { ways.push(way); record(note); };
  say(host, chat, 'Checked', AGENT);
  await settled();
  assert.deepEqual(asker.h.notified.map(n => [n.kind, n.conversationId, n.body]), [['reply', chat, 'Checked']]);
  assert.deepEqual(ways, [{ pcOnly: true }]);
  assert.deepEqual(host.h.of('person.notice').map(n => n.personId), [user === 1 ? 'human' : LENA]);
  assert.deepEqual([host.h.notified, other.h.notified, asker.h.of('person.notice')], [[], [], []]);
  const hints = net.calls.filter(c => c.method === CHANGED_METHOD && (c.params as { answer?: unknown }).answer);
  assert.deepEqual(hints.map(c => c.to), [asker.id]);
  await asker.sync.core.notices.changed(hints[0].params, host.id);
  assert.equal(ways.length, 1, 'a duplicate hint does not ring again');

  net.part(host, asker);
  say(host, chat, 'While away', AGENT);
  await settled();
  net.together(host, asker);
  host.sync.core.online(asker.id);
  asker.sync.core.online(host.id);
  await settled();
  assert.deepEqual(lines(asker, chat).at(-1), [AGENT, 'While away']);
  assert.equal(ways.length, 1, 'history arrives without a notice');
});

test('the row can arrive first: only its live hint counts, and the receiving PC decides the title and preview', async (t) => {
  const { make } = company(t);
  const host = make('dev_host', 1);
  const asker = make('dev_asker', 2);
  link(host, asker);
  await settled();
  const chat = open(asker);
  say(asker, chat, 'How much?');
  await settled();
  const changed = asker.handlers.get(CHANGED_METHOD)!;
  let hint: unknown;
  asker.handlers.set(CHANGED_METHOD, async (params, from) => {
    if (params && typeof params === 'object' && 'answer' in params) { hint = params.answer; return { ok: true }; }
    return changed(params, from);
  });
  say(host, chat, 'Five', AGENT);
  await settled();
  assert.deepEqual(lines(asker, chat).at(-1), [AGENT, 'Five']);
  assert.equal(asker.h.notified.length, 0);
  assert.ok(hint && typeof hint === 'object');
  await changed({ answer: { ...hint, conversationId: 'missing' } }, host.id);
  await changed({ answer: { ...hint, id: [] } }, host.id);
  assert.equal(asker.h.notified.length, 0);
  await changed({ answer: { ...hint, title: 'Other', body: 'Ten' } }, host.id);
  assert.deepEqual(asker.h.notified.map(n => [n.title, n.body]), [['Otto', 'Five']]);
});

for (const why of ['expiry', 'disconnect']) test('a late row stays history after ' + why + ', even with a repeated hint', async (t) => {
  const { net, make } = company(t);
  const host = make('dev_host', 1);
  const asker = make('dev_asker', 2);
  link(host, asker);
  await settled();
  const chat = open(asker);
  say(asker, chat, 'Check this');
  await settled();
  const changed = asker.handlers.get(CHANGED_METHOD)!;
  let hint: unknown;
  asker.handlers.set(CHANGED_METHOD, async (params, from) => {
    const result = await changed(params, from);
    if (params && typeof params === 'object' && 'answer' in params) {
      hint = params;
      if (why === 'expiry') asker.h.clock.advance(120_000);
      else net.part(host, asker);
    }
    return result;
  });
  say(host, chat, 'Late', AGENT);
  await settled();
  assert.ok(hint);
  asker.handlers.set(CHANGED_METHOD, changed);
  if (why === 'disconnect') {
    net.together(host, asker);
    host.sync.core.online(asker.id);
    asker.sync.core.online(host.id);
    await settled();
  }
  assert.deepEqual(lines(asker, chat).at(-1), [AGENT, 'Late']);
  assert.equal(asker.h.notified.length, 0);
  await changed(hint, host.id);
  assert.equal(asker.h.notified.length, 0, 'a duplicate cannot restart the wait');
  say(host, chat, 'On time', AGENT);
  await settled();
  assert.deepEqual(asker.h.notified.map(n => n.body), ['On time']);
});
