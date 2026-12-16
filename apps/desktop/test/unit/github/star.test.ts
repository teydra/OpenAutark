// Task 3.1.152: a star for teydra/OpenAutark only after the person's own yes, in every mode (Konrad 09.12.2026). The one
// call that stars makes no network call without a recorded yes; the offered card carries the same block in every language
// (id "autark-star", "todo": true, values yes/no); the person's click on that to-do is read by code –
// yes stars once (or opens the page without a sign-in), no records no and nothing happens, a removed to-do records
// nothing; a second block changes nothing. Every PC reads the synced answer, only the Manager's home PC acts.
// Owns: these assertions only. Never: the network (fetch is a fake).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { answerStar, isStarTodo, starConsent, starState, startStar, starOpenAutark, type StarDeps } from '../../../src/runtime/github/star.ts';
import { saidYes } from '../../../src/runtime/tasks/consent-answer.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { STAR_BLOCK_ID, STAR_REPO_URL } from '../../../src/shared/model/github.ts';
import { renderTemplate } from '../../../src/runtime/context/templates.ts';
import { BRIEF_MAX } from '../../../src/runtime/onboarding/brief.ts';
import { agent, harness, tick } from '../chat/harness.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';

const RESOURCES = path.join(import.meta.dirname, '../../../resources');

type Call = { url: string; method?: string; auth?: string };
function fakeFetch(status = 204) {
  const calls: Call[] = [];
  const fetch = (async (url: string | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(url), method: init?.method, auth: headers.authorization });
    return new Response(null, { status });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

function setup(options: { token?: string } = {}) {
  const h = harness();
  h.org.add(agent('ag_lena', 'Lena', { template: 'manager' }));
  const opened: string[] = [];
  const s = { ...h.services, host: { ...(h.services.host as object), openExternal: async (url: string) => { opened.push(url); } } } as unknown as Parameters<typeof startStar>[0];
  const net = fakeFetch();
  const deps: StarDeps = { token: async () => ('token' in options ? options.token : 'gho_test'), fetch: net.fetch };
  const chat = h.chats.create({ title: 'Start', agentIds: ['ag_lena'], createdBy: HUMAN_ID });
  /** Lena posts `body`; its ask blocks become the person's to-dos (as tasks/human.ts does for every agent line). */
  const post = (body: string, conversationId = chat.id) => {
    const message = h.chats.send({ conversationId, body, authorId: 'ag_lena', authorKind: 'agent' });
    const blocks = uiBlocksOf(body);
    return h.tasks.ingestBlocks(message, blocks.map((item) => item.block), blocks.map((item) => item.index));
  };
  return { h, s, deps, net, opened, post };
}

/** The star block of a text, as JSON. */
function starBlocks(text: string): Array<Record<string, unknown>> {
  return uiBlocksOf(text).map((item) => item.block as Record<string, unknown>).filter((block) => block.id === STAR_BLOCK_ID);
}

/** The cards (onboarding.md {{#cards}}) the app offers one at a time (offers/offers.ts); `cards: false` is the greeting itself. */
function greeting(lang: 'de' | 'fr' | 'es' | 'en' = 'en', cards = true): string {
  const template = readFileSync(path.join(RESOURCES, 'prompts/onboarding.md'), 'utf8').replace(/<!--[\s\S]*?-->/, '');
  return renderTemplate(template, { name: 'Alex', company: 'Acme', secure: '', start: '', cards: cards ? 'yes' : '', lang_de: lang === 'de' ? 'yes' : '', lang_fr: lang === 'fr' ? 'yes' : '', lang_es: lang === 'es' ? 'yes' : '', lang_en: lang === 'en' ? 'yes' : '' });
}

test('no star call without a recorded yes – nothing recorded, or a recorded no', async () => {
  const { h, deps, net } = setup();
  assert.equal(await starOpenAutark(h.services, deps), 'no-consent');
  new KvRepo(h.db).set('github', 'star-consent', { answer: 'no', at: 1 }, 1);
  assert.equal(await starOpenAutark(h.services, deps), 'no-consent');
  new KvRepo(h.db).set('github', 'star-consent', { answer: 'maybe', at: 1 }, 1); // anything but "yes" is no
  assert.equal(await starOpenAutark(h.services, deps), 'no-consent');
  assert.deepEqual(net.calls, [], 'GitHub is never called');
});

test('with a recorded yes: one PUT for teydra/OpenAutark with the sign-in, then never again', async () => {
  const { h, deps, net } = setup();
  new KvRepo(h.db).set('github', 'star-consent', { answer: 'yes', at: 1 }, 1);
  assert.equal(await starOpenAutark(h.services, deps), 'starred');
  assert.deepEqual(net.calls, [{ url: 'https://api.github.com/user/starred/teydra/OpenAutark', method: 'PUT', auth: 'Bearer gho_test' }]);
  assert.equal(await starOpenAutark(h.services, deps), 'already');
  assert.equal(net.calls.length, 1);
});

test('the greeting asks in every language with the same block', () => {
  for (const lang of ['de', 'fr', 'es', 'en'] as const) {
    const text = greeting(lang);
    assert.ok(text.length <= BRIEF_MAX, `${lang}: ${text.length} characters fit one line`);
    const blocks = starBlocks(text);
    assert.equal(blocks.length, 1, lang);
    const [block] = blocks;
    assert.equal(block.type, 'choice');
    assert.equal(block.todo, true);
    assert.deepEqual((block.options as Array<{ value: string }>).map((option) => option.value), ['yes', 'no'], lang);
    assert.equal(starBlocks(text.replace(/```ui\n\{"type":"choice","id":"autark-star"[^\n]*\n```/, '')).length, 0, 'the password question stays its own block');
  }
});

test('09.12.2026: the greeting itself carries no card – both questions wait for the first useful answer', () => {
  for (const lang of ['de', 'fr', 'es', 'en'] as const) {
    const text = greeting(lang, false);
    assert.equal(uiBlocksOf(text).length, 0, lang + ': no block before the person has had an answer');
    assert.ok(text.trim().length > 100, lang + ': the greeting stays');
  }
});

test('the person clicks yes on the greeting\'s block: one star, recorded; a later block changes nothing', async (t) => {
  const { h, s, deps, net, post } = setup();
  const stop = startStar(s, deps);
  t.after(stop);
  const todo = post(greeting()).find((item) => (item.widget as { id?: string } | undefined)?.id === STAR_BLOCK_ID)!;
  assert.ok(todo, 'the block became the person\'s to-do');
  assert.equal(todo.assigneeKind, 'human');
  await tick();
  assert.equal(net.calls.length, 0, 'asking stars nothing');
  h.tasks.answer({ taskId: todo.id, answer: { choice: 'yes' }, by: HUMAN_ID });
  await tick(); await tick();
  assert.equal(starConsent(h.services)?.answer, 'yes');
  assert.equal(net.calls.length, 1, 'starred once');
  assert.ok(starConsent(h.services)?.starredAt);
  const [again] = post(greeting());
  const second = h.tasks.list().find((item) => item.id !== todo.id && (item.widget as { id?: string } | undefined)?.id === STAR_BLOCK_ID) ?? again;
  h.tasks.answer({ taskId: second.id, answer: { choice: 'yes' }, by: HUMAN_ID });
  await tick(); await tick();
  assert.equal(net.calls.length, 1, 'never a second star');
});

test('no, a decline or typed words: recorded as no, no call, never asked into a star later', async (t) => {
  const answers: Array<unknown> = [{ choice: 'no' }, { declined: true }, { text: 'yes please' }];
  for (const answer of answers) {
    const { h, s, deps, net, post } = setup();
    const stop = startStar(s, deps);
    t.after(stop);
    const todo = post(greeting()).find((item) => (item.widget as { id?: string } | undefined)?.id === STAR_BLOCK_ID)!;
    await tick();
    if ((answer as { declined?: boolean }).declined) h.tasks.answer({ taskId: todo.id, answer: {}, by: HUMAN_ID, decline: true });
    else h.tasks.answer({ taskId: todo.id, answer, by: HUMAN_ID });
    await tick(); await tick();
    assert.equal(starConsent(h.services)?.answer, 'no', JSON.stringify(answer));
    assert.equal(net.calls.length, 0, JSON.stringify(answer));
    new KvRepo(h.db).set('github', 'star-consent', { ...starConsent(h.services)!, answer: 'no' }, 2);
    assert.equal(await starOpenAutark(h.services, deps), 'no-consent');
  }
});

test('a legacy no without completed_at stays first after updated_at changes', async (t) => {
  const { h, s, deps, net, post } = setup();
  const first = post(greeting()).find(isStarTodo)!;
  h.tasks.answer({ taskId: first.id, answer: { choice: 'no' }, by: HUMAN_ID });
  h.clock.advance(1000);
  const second = post(greeting()).find(isStarTodo)!;
  h.tasks.answer({ taskId: second.id, answer: { choice: 'yes' }, by: HUMAN_ID });
  h.db.run('UPDATE tasks SET completed_at = NULL, updated_at = ? WHERE id = ?', [h.clock.now() + 1000, first.id]);
  t.after(startStar(s, deps));
  await tick();
  assert.equal(starConsent(s)?.taskId, first.id);
  assert.equal(starConsent(s)?.answer, 'no');
  assert.deepEqual(net.calls, []);
});

test('a synced first yes repairs a cached later no and stars only once', async (t) => {
  const { h, s, deps, net, post } = setup();
  const later = post(greeting()).find(isStarTodo)!;
  h.clock.advance(1000);
  const other = h.chats.create({ title: 'Other', agentIds: ['ag_lena'], createdBy: HUMAN_ID });
  const first = post(greeting(), other.id).find(isStarTodo)!;
  assert.notEqual(first.id, later.id);
  h.tasks.answer({ taskId: first.id, answer: { choice: 'yes' }, by: HUMAN_ID });
  h.clock.advance(1000);
  h.tasks.answer({ taskId: later.id, answer: { choice: 'no' }, by: HUMAN_ID });
  const cache = new KvRepo(h.db);
  cache.set('github', 'star-consent', { answer: 'no', taskId: later.id, at: h.clock.now() }, 1);
  t.after(startStar(s, deps));
  t.after(startStar(s, deps));
  await tick();
  assert.equal(starConsent(s)?.answer, 'yes');
  assert.equal(starConsent(s)?.taskId, first.id);
  assert.equal(net.calls.length, 1);
  cache.delete('github', 'star-consent');
  assert.equal(await starOpenAutark(s, deps), 'already');
  assert.ok(starConsent(s)?.starredAt);
  assert.equal(net.calls.length, 1);
});

test('an open synced star to-do blocks a stale cached yes', async () => {
  const { h, s, deps, net, post } = setup();
  post(greeting());
  new KvRepo(h.db).set('github', 'star-consent', { answer: 'yes', at: 1 }, 1);
  assert.equal(await starOpenAutark(s, deps), 'no-consent');
  assert.equal(starState(s), 'shown');
  assert.deepEqual(net.calls, []);
});

test('an earlier no arriving during sign-in cancels the pending star', async () => {
  const source = setup();
  const first = source.post(greeting()).find(isStarTodo)!;
  source.h.tasks.answer({ taskId: first.id, answer: { choice: 'no' }, by: HUMAN_ID });
  const table = TABLE.get('tasks')!;
  const row = readRow(source.h.services, table, first.id, 'dev_source');
  assert.ok(row);
  const { h, s, deps, net, post } = setup();
  h.clock.advance(1000);
  const second = post(greeting()).find(isStarTodo)!;
  h.tasks.answer({ taskId: second.id, answer: { choice: 'yes' }, by: HUMAN_ID });
  new KvRepo(h.db).set('github', 'star-consent', { answer: 'yes', taskId: second.id, at: h.clock.now() }, 1);
  const pending = starOpenAutark(s, deps);
  table.write!(row, { s: h.services, first: false }, false);
  assert.equal(await pending, 'no-consent');
  assert.equal(starConsent(s)?.answer, 'no');
  assert.deepEqual(net.calls, []);
});

test('a dropped star to-do still decides when a later yes arrives after takeover', async (t) => {
  const { h, s, deps, net, opened, post } = setup();
  new DevicesRepo(h.db).upsert({ id: 'dev_tower', name: 'Tower', kind: 'pc', role: 'home', fingerprint: 'fp_tower', addresses: [], caps: {}, status: 'online', self: false });
  h.org.add(agent('ag_lena', 'Lena', { template: 'manager', deviceId: 'dev_tower' }));
  t.after(startStar(s, deps));
  const first = post(greeting()).find(isStarTodo)!;
  assert.equal(starState(s), 'shown');
  h.tasks.answer({ taskId: first.id, answer: {}, by: HUMAN_ID, decline: true });
  await tick();
  assert.equal(starConsent(s), undefined);
  assert.equal(starState(s), 'no');

  h.org.add(agent('ag_lena', 'Lena', { template: 'manager' }));
  h.clock.advance(1000);
  const next = post(greeting()).find(isStarTodo)!;
  assert.notEqual(next.id, first.id);
  h.tasks.answer({ taskId: next.id, answer: { choice: 'yes' }, by: HUMAN_ID });
  await tick(); await tick();
  assert.equal(starConsent(s)?.taskId, first.id);
  assert.equal(starConsent(s)?.answer, 'no');
  new KvRepo(h.db).set('github', 'star-consent', { answer: 'yes', taskId: next.id, at: 1 }, 1);
  assert.equal(starState(s), 'no');
  assert.equal(await starOpenAutark(s, deps), 'no-consent', 'a stale local yes cannot override the first answer');
  assert.equal(starConsent(s)?.answer, 'no');
  assert.deepEqual([net.calls, opened], [[], []]);
});

test('a removed to-do: nothing recorded, so nothing is starred', async (t) => {
  const { h, s, deps, net, opened, post } = setup();
  t.after(startStar(s, deps));
  const todo = post(greeting()).find((item) => (item.widget as { id?: string } | undefined)?.id === STAR_BLOCK_ID)!;
  h.tasks.remove(todo.id, HUMAN_ID);
  await tick(); await tick();
  assert.equal(starConsent(h.services), undefined);
  assert.equal(await starOpenAutark(h.services, deps), 'no-consent');
  assert.deepEqual([net.calls, opened], [[], []]);
});

test('a PC that is not the Manager\'s home: records nothing, stars nothing, opens no page – live and at start', async (t) => {
  for (const token of ['gho_test', undefined]) {
    const { h, s, deps, net, opened, post } = setup({ token });
    new DevicesRepo(h.db).upsert({ id: 'dev_tower', name: 'Tower', kind: 'pc', role: 'home', fingerprint: 'fp_tower', addresses: [], caps: {}, status: 'online', self: false });
    h.org.add(agent('ag_lena', 'Lena', { template: 'manager', deviceId: 'dev_tower' }));
    t.after(startStar(s, deps));
    const todo = post(greeting()).find((item) => (item.widget as { id?: string } | undefined)?.id === STAR_BLOCK_ID)!;
    h.tasks.answer({ taskId: todo.id, answer: { choice: 'yes' }, by: HUMAN_ID });
    await tick(); await tick();
    t.after(startStar(s, deps));
    await tick(); await tick();
    assert.equal(starConsent(h.services), undefined);
    assert.equal(starState(s), 'yes');
    new KvRepo(h.db).set('github', 'star-consent', { answer: 'yes', at: 1 }, 1);
    assert.equal(await starOpenAutark(s, deps), 'no-consent', 'a cached yes cannot authorize this PC');
    assert.deepEqual([net.calls, opened], [[], []]);
  }
});

test('yes without a GitHub sign-in: the repository page opens, no call', async () => {
  const { h, s, deps, net, opened, post } = setup({ token: undefined });
  const todo = post(greeting()).find(isStarTodo)!;
  const answered = h.tasks.answer({ taskId: todo.id, answer: { choice: 'yes' }, by: HUMAN_ID });
  assert.ok(answered);
  await answerStar(s, deps, answered);
  new KvRepo(h.db).set('github', 'star-consent', { answer: 'no', at: 1 }, 1);
  await answerStar(s, deps, answered);
  assert.equal(starConsent(h.services)?.answer, 'yes');
  assert.ok(starConsent(s)?.openedAt);
  assert.deepEqual(net.calls, []);
  assert.deepEqual(opened, [STAR_REPO_URL]);
});

test('an answer given while this PC was off is read at the next start', async () => {
  const { h, s, deps, net, post } = setup();
  const todo = post(greeting()).find((item) => (item.widget as { id?: string } | undefined)?.id === STAR_BLOCK_ID)!;
  h.tasks.answer({ taskId: todo.id, answer: { choice: 'yes' }, by: HUMAN_ID });
  const stop = startStar(s, deps);
  await tick(); await tick();
  stop();
  assert.equal(starConsent(h.services)?.answer, 'yes');
  assert.equal(net.calls.length, 1);
});

test('one consent rule for every question: only the value, once', () => {
  assert.equal(saidYes({ choice: 'yes' }), true);
  assert.equal(saidYes({ choices: ['yes'] }), true);
  assert.equal(saidYes({ choices: ['yes', 'no'] }), false);
  assert.equal(saidYes({ choice: 'Yes, give a star' }), false, 'a label is not the value');
  assert.equal(saidYes({ text: 'yes' }), false, 'typed words are not a click');
  assert.equal(saidYes({ declined: true, choice: 'yes' }), false);
});
