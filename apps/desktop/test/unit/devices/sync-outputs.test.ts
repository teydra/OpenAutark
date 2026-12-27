// The card of a tool's full answer stays on the PC that wrote it (16.1.9 point 4, 16.1.16): no other device gets it in the
// ordinary list, and none loses its position over it. It goes along as soon as a row that goes names it, comes when it is
// asked for by its id, and travels like any other once somebody stores the same bytes on purpose. A device that takes a row
// naming a file it has no card of asks for that card once. When an output is removed its line goes too, and nobody is told.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { agent } from '../chat/harness.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { LackingCards } from '../../../src/runtime/devices/sync/lacking-cards.ts';
import { afterPage, POSITION_NS, type Position } from '../../../src/runtime/devices/sync/position.ts';
import { whoOf, type Ask, type Page } from '../../../src/runtime/devices/sync/serve.ts';
import { keepForGood, markOutput } from '../../../src/runtime/files/tool-outputs.ts';
import { sideTabsFile, writeSideTabs } from '../../../src/runtime/root/side-tabs.ts';
import { FileRepo } from '../../../src/runtime/store/files.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { withFolders, withSettings } from './sync-kinds-rig.ts';
import { link, makePc, Net, relink, settle, type Pc } from './sync-net.ts';

const idOf = (text: string) => createHash('sha256').update(text).digest('hex');

/** A stored file's card on `pc`, as the file store writes it; `output`: marked as a tool's answer. */
function store(pc: Pc, text: string, output = false): string {
  const id = idOf(text), at = pc.h.clock.now();
  pc.h.db.tx(() => {
    pc.h.db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)', [id, output ? 'shell.exec-output.txt' : `${text}.txt`, 'text/plain', text.length, at]);
    if (output) markOutput(pc.h.db, id, '', at);
  });
  return id;
}

const has = (pc: Pc, id: string) => new FileRepo(pc.h.db).get(id) !== undefined;
const position = (pc: Pc, of: Pc) => new KvRepo(pc.h.db).get<Position>(POSITION_NS, of.id)!;
/** The cards `from` answered with, in order. */
const cards = (net: Net, from: Pc) => net.calls.filter((call) => call.method === 'rows' && call.from === from.id)
  .flatMap((call) => (call.params as Page).rows.filter((row) => row.k === 'files').map((row) => row.id));
/** How often `by` asked for the card of `id` by its id. */
const asked = (net: Net, by: Pc, id: string) => net.calls.filter((call) => call.method === PULL_METHOD && call.from === by.id
  && ((call.params as Ask).retry ?? []).some(([kind, key]) => kind === 'files' && key === id)).length;

function pair(options: { pageSize?: number } = {}) {
  const net = new Net();
  const a = makePc(net, 'dev_a', options), b = makePc(net, 'dev_b', options);
  link(a, b);
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_b' }));
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  return { net, a, b, say: (body: string, attachments: Array<{ fileId: string; name: string; mime: string; size: number }> = []) => a.h.chats.send({ conversationId: chat.id, authorId: 'human', body, attachments }) };
}

test('a tool\'s answer stays where it was written, other files go, and the position counts on over whole pages of answers', async () => {
  const { net, a, b } = pair({ pageSize: 2 });
  await settle();
  const answers = Array.from({ length: 7 }, (_, n) => store(a, `answer ${n}`, true));
  const letter = store(a, 'letter');
  const more = Array.from({ length: 5 }, (_, n) => store(a, `later answer ${n}`, true));
  await b.sync.catchUp('dev_a');
  assert.ok(has(b, letter));
  assert.deepEqual([...answers, ...more].filter((id) => has(b, id)), []);
  assert.deepEqual(cards(net, a), [letter]);
  assert.equal(position(b, a).after, a.sync.core.feed.latest(), 'past every line');
  const { epoch } = position(b, a);

  net.calls.length = 0;
  const next = store(a, 'next letter');
  await b.sync.catchUp('dev_a');
  assert.ok(has(b, next), 'what comes after them arrives');
  assert.equal(position(b, a).epoch, epoch);
  assert.deepEqual(cards(net, a), [next], 'and nothing was sent again');
});

test('a message that names an answer brings its card ahead of itself, as an attachment and in its text', async () => {
  const { net, a, b, say } = pair();
  const attached = store(a, 'attached', true), written = store(a, 'written about', true), unnamed = store(a, 'unnamed', true);
  await settle();
  await b.sync.catchUp('dev_a');
  assert.deepEqual([attached, written, unnamed].filter((id) => has(b, id)), []);

  const first = say('here it is', [{ fileId: attached, name: 'shell.exec-output.txt', mime: 'text/plain', size: 8 }]);
  const second = say(`the full text is ${written}`);
  await settle();
  await b.sync.catchUp('dev_a');
  assert.deepEqual([first.id, second.id].map((id) => b.h.chats.message(id)?.id), [first.id, second.id]);
  assert.deepEqual([attached, written, unnamed].map((id) => has(b, id)), [true, true, false]);
  for (const call of net.calls.filter((one) => one.method === 'rows' && one.from === 'dev_a')) {
    const order = (call.params as Page).rows.map((row) => row.id);
    for (const [message, card] of [[first.id, attached], [second.id, written]]) if (order.includes(message!)) assert.ok(order.indexOf(card!) < order.indexOf(message!), 'the card is there when the message arrives');
  }
  assert.equal(asked(net, b, attached) + asked(net, b, written), 0, 'an app that never asks for a card gets it as well');
});

test('one answer\'s card comes when it is asked for by its id', async () => {
  const { a, b } = pair();
  const wanted = store(a, 'wanted', true), other = store(a, 'other', true);
  await settle();
  await b.sync.catchUp('dev_a');
  const { after, epoch } = position(b, a);
  const page = await a.sync.core.serve({ after, epoch, retry: [['files', wanted]], who: whoOf(a.sync.core.peer('dev_b')!, b.sync.core.peer('dev_a')!) } satisfies Ask, 'dev_b');
  assert.deepEqual(page.rows.map((row) => row.id), [wanted]);
  assert.equal(await b.sync.receive(page.rows, 'dev_a').then(() => has(b, wanted)), true);
  assert.equal(has(b, other), false);
});

/** As an app with another rule might: the cards a row names do not come with it, only those asked for by their id. */
function sendsNoCardAlong(pc: Pc) {
  const serve = pc.handlers.get(PULL_METHOD)!;
  pc.handlers.set(PULL_METHOD, async (params, from) => {
    const page = await serve(params, from) as Page;
    const retry = ((params as Ask).retry ?? []).map(([, id]) => id);
    return { ...page, rows: page.rows.filter((row) => row.k !== 'files' || retry.includes(row.id)) };
  });
}

test('a row naming a file whose card did not come: the card is asked for by its id, once, and the asking ends', async () => {
  const { net, a, b, say } = pair();
  await settle();
  sendsNoCardAlong(a);
  const report = store(a, 'report', true), nothing = idOf('a hash that is no file');
  const sent = say(`see ${report}, checksum ${nothing}`);
  await settle();
  await b.sync.catchUp('dev_a');
  assert.ok(b.h.chats.message(sent.id));
  assert.ok(has(b, report));
  assert.deepEqual([asked(net, b, report), asked(net, b, nothing)], [1, 1]);
  assert.deepEqual(position(b, a).retry, [], 'nothing stays to be asked for');
  net.calls.length = 0;
  await b.sync.catchUp('dev_a');
  assert.equal(asked(net, b, nothing), 0);
});

test('a row naming more cards than one request asks for: all of them come, in one run', async () => {
  const { net, a, b, say } = pair({ pageSize: 2 });
  await settle();
  await b.sync.catchUp('dev_a');
  sendsNoCardAlong(a);
  net.up = false; // nothing is taken before the run that is looked at
  const reports = Array.from({ length: 9 }, (_, n) => store(a, `report ${n}`, true));
  say(`see ${reports.join(', ')}`);
  await settle();
  net.up = true;
  await b.sync.catchUp('dev_a');
  assert.deepEqual(reports.filter((id) => !has(b, id)), []);
  assert.deepEqual(position(b, a).retry, []);
});

test('a link lost on the first request for nine cards: a restart keeps every batch, not just the first', async () => {
  const { net, a, b, say } = pair({ pageSize: 2 });
  await settle();
  await b.sync.catchUp(a.id);
  sendsNoCardAlong(a);
  net.up = false;
  const reports = Array.from({ length: 9 }, (_, n) => store(a, `report ${n}`, true));
  const sent = say(`see ${reports.join(', ')}`);
  await settle();

  const serve = a.handlers.get(PULL_METHOD)!;
  a.handlers.set(PULL_METHOD, async (params, from) => {
    if ((params as Ask).retry?.some(([kind]) => kind === 'files')) net.up = false;
    return serve(params, from);
  });
  net.up = true;
  assert.equal(await b.sync.catchUp(a.id), false);
  assert.ok(b.h.chats.message(sent.id));
  assert.deepEqual(reports.filter((id) => has(b, id)), []);
  assert.equal(position(b, a).retry.length, 2);

  a.handlers.set(PULL_METHOD, serve);
  b.restart();
  net.calls.length = 0;
  net.up = true;
  relink(net);
  await settle();
  await b.sync.catchUp(a.id);
  assert.deepEqual(reports.filter((id) => !has(b, id)), []);
  for (const id of reports) assert.equal(asked(net, b, id), 1);
  for (const call of net.calls) if (call.method === PULL_METHOD) assert.ok(((call.params as Ask).retry ?? []).length <= 2);
  assert.deepEqual(position(b, a).retry, []);
});

test('a profile, a logo and a media tab without their cards: ask by file id, not for a hash in a web address', async (t) => {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  const one = withFolders(a), two = withFolders(b);
  t.after(() => { a.detach(); b.detach(); one.done(); two.done(); });
  const picture = store(a, 'picture', true), logo = store(a, 'logo', true), media = store(a, 'media', true);
  const checksum = idOf('not a file');
  withSettings(a, { profile: { name: 'Alex', avatarFileId: picture, logoFileId: logo } });
  withSettings(b, { profile: { name: 'Alex' } });
  writeSideTabs(sideTabsFile(one.data), { global: { tabs: [
    { id: `media:${media}`, panel: 'media', fileId: media },
    { id: 'web-a1', url: `https://example.test/${checksum}` },
  ] } });
  a.restart();
  b.restart();
  sendsNoCardAlong(a);
  link(a, b);
  await settle();
  await b.sync.catchUp(a.id);
  for (const id of [picture, logo, media]) {
    assert.ok(has(b, id));
    assert.equal(asked(net, b, id), 1);
  }
  assert.equal(asked(net, b, checksum), 0);
});

test('a full page of failed retries cannot keep a waiting file card out of every request after restart', async () => {
  const { net, a, b } = pair({ pageSize: 2 });
  await settle();
  const report = store(a, 'waiting report', true);
  await b.sync.catchUp(a.id);
  assert.ok(!has(b, report));
  const kv = new KvRepo(b.h.db), at = b.h.clock.now();
  const blocked: Position['retry'] = [['files', idOf('blocked one')], ['files', idOf('blocked two')]];
  kv.set(POSITION_NS, a.id, { ...position(b, a), retry: blocked }, at);
  kv.set(POSITION_NS, 'cards/' + a.id + '/' + report, true, at);
  const serve = a.handlers.get(PULL_METHOD)!;
  let calls = 0;
  a.handlers.set(PULL_METHOD, async (params, from) => {
    if (++calls > 30) throw new Error('retried without backing off');
    const page = await serve(params, from) as Page;
    const unread = ((params as Ask).retry ?? []).filter(([, id]) => blocked.some(([, key]) => key === id));
    return { ...page, skipped: [...(page.skipped ?? []), ...unread] };
  });
  net.calls.length = 0;
  b.restart();
  relink(net);
  await settle();
  for (let turn = 0; turn < 3; turn++) await b.sync.catchUp(a.id);
  assert.ok(has(b, report), 'the waiting file card arrives');
  assert.equal(asked(net, b, report), 1);
  assert.deepEqual(position(b, a).retry.slice().sort(), blocked.slice().sort());
  assert.ok(calls <= 30, 'backs off between pulls');
  a.handlers.set(PULL_METHOD, serve);
  await b.sync.catchUp(a.id);
  assert.deepEqual(position(b, a).retry, []);
  assert.equal(position(b, a).batches, undefined);
});

test('a new unread card after a full page of unread retries is still named when the position moves past it', async () => {
  const { net, a, b } = pair({ pageSize: 2 });
  await settle();
  await b.sync.catchUp(a.id);
  net.up = false;
  const first = store(a, 'first'), second = store(a, 'second');
  const after = a.sync.core.feed.latest();
  const third = store(a, 'third');
  const files = a.sync.core.kinds.get('files')!;
  const read = files.read.bind(files);
  files.read = (key) => { if ([first, second, third].includes(key)) throw new Error('temporarily unavailable'); return read(key); };
  const who = whoOf(a.sync.core.peer(b.id)!, b.sync.core.peer(a.id)!);
  const retry: Position['retry'] = [['files', first], ['files', second]];
  const page = await a.sync.core.serve({ who, after, epoch: position(b, a).epoch, relist: true, retry }, b.id);
  assert.ok(page.next >= a.sync.core.feed.get('files', third)!.seq);
  assert.deepEqual(page.skipped, [...retry, ['files', third]]);
});

test('a full request of failed writes cannot displace a skipped note continuation or cause a busy loop', async () => {
  const { a, b } = pair({ pageSize: 2 });
  await settle();
  await b.sync.catchUp(a.id);
  const was = position(b, a);
  const kv = new KvRepo(b.h.db);
  const failed: Position['retry'] = [['files', idOf('failed one')], ['files', idOf('failed two')]];
  const skipped: Position['retry'] = [['memory-links', `2:${idOf('note')}:data:memory/notes.md`]];
  const save = (before: Position, errors: Position['retry'], unread: Position['retry'], more: boolean) => b.h.db.tx(() => {
    const page: Page = { rows: [], next: before.after, epoch: before.epoch, who: ['a', 'b'], more, skipped: unread };
    const result = afterPage(before, page, errors, {
      kv, peer: a.id, at: b.h.clock.now(), most: 2, lacking: new LackingCards(b.h.db, a.id, before.retry), samePerson: true,
    });
    kv.set(POSITION_NS, a.id, result.next, b.h.clock.now());
    return result;
  });

  const first = save(was, failed, skipped, true);
  assert.deepEqual(first.next.retry, failed);
  assert.equal(first.done, false);
  const second = save(position(b, a), failed, [], true);
  assert.equal(second.done, true, 'unchanged feed and all requests failed: back off even with a backlog');
  assert.deepEqual(second.next.retry, [...skipped, failed[0]]);
  const third = save(position(b, a), [], [], false);
  assert.equal(third.done, false, 'a successful batch frees a place for the remaining failure');
  assert.deepEqual(third.next.retry, [failed[1]]);
  const end = save(position(b, a), [], [], false);
  assert.equal(end.done, true);
  assert.deepEqual(end.next.retry, []);
  assert.equal(end.next.batches, undefined);
});

test('a chats-first answer keeps the whole retry request and its older batches before adding new failures', () => {
  const { db, clock } = makePc(new Net(), 'dev_b').h;
  const kv = new KvRepo(db), peer = 'dev_a';
  const save = (before: Position, most: number, chats: Page['chats'], failed: Position['retry'] = []) => db.tx(() => {
    const page: Page = { rows: [], next: 17, epoch: 'new', who: ['a', 'b'], more: false, chats };
    const result = afterPage(before, page, failed, {
      kv, peer, at: clock.now(), most, lacking: new LackingCards(db, peer, before.retry), samePerson: true,
    });
    kv.set(POSITION_NS, peer, result.next, clock.now());
    return result;
  });
  const read = () => kv.get<Position>(POSITION_NS, peer)!;
  const old: Position['retry'] = ['a', 'b', 'c', 'd', 'e'].map((name) => ['files', idOf(name)]);
  save({ after: 17, epoch: 'new', first: false, retry: [] }, 3, null, old);
  const was = { ...read(), after: 9, epoch: 'old', first: true }; // restart with a smaller request
  assert.deepEqual(was.retry, old.slice(0, 3));
  assert.ok(was.batches);

  const added: Position['retry'] = [['messages', '1.1.8']];
  const chats = { epoch: 'new', since: 17, next: null };
  assert.equal(save(was, 2, chats, added).done, false);
  const saved = read();
  assert.deepEqual(saved.retry, old.slice(0, 2));
  assert.deepEqual(saved.chats, chats);
  assert.equal(saved.others, true);
  assert.equal(saved.after, was.after);
  assert.equal(saved.epoch, was.epoch);
  assert.equal(saved.first, was.first);

  const ordinary = save(saved, 2, null);
  assert.equal(ordinary.done, false);
  assert.deepEqual(ordinary.next.retry, old.slice(3), 'the batch already waiting goes first');
  assert.equal(ordinary.next.others, undefined);
  assert.deepEqual(save(read(), 2, null).next.retry, [old[2], ...added]);
  assert.equal(save(read(), 2, null).done, true);
  assert.deepEqual(read().retry, []);
  assert.equal(read().batches, undefined);
});

test('an ordinary answer to a chats-first request does not consume keys that were not sent', async () => {
  const { net, a, b } = pair();
  await settle();
  await b.sync.catchUp(a.id);
  const kv = new KvRepo(b.h.db), id = idOf('missing card');
  kv.set(POSITION_NS, a.id, { ...position(b, a), retry: [['files', id]] } satisfies Position, b.h.clock.now());
  net.calls.length = 0;
  await b.sync.catchUp(a.id);
  const asks = net.calls.filter((call) => call.from === b.id && call.method === PULL_METHOD).map((call) => call.params as Ask);
  assert.ok(asks[0].chatsFirst);
  assert.deepEqual(asks[0].retry, []);
  assert.equal(asked(net, b, id), 1);
  assert.deepEqual(position(b, a).retry, []);
});

test('a checksum that many rows name is asked for once in a run, not with every page', async () => {
  const { net, a, b, say } = pair({ pageSize: 2 });
  await settle();
  await b.sync.catchUp('dev_a');
  net.up = false;
  const nothing = idOf('a hash that is no file');
  const sent = Array.from({ length: 8 }, (_, n) => say(`build ${n} has the checksum ${nothing}`));
  await settle();
  net.up = true;
  await b.sync.catchUp('dev_a');
  assert.deepEqual(sent.filter(({ id }) => !b.h.chats.message(id)), []);
  assert.equal(asked(net, b, nothing), 1);
});

test('an app that stopped between taking a row and asking for its card asks when it is back', async () => {
  const { net, a, b, say } = pair();
  await settle();
  const serve = a.handlers.get(PULL_METHOD)!;
  let lost = false;
  a.handlers.set(PULL_METHOD, async (params, from) => {
    if (((params as Ask).retry ?? []).some(([kind]) => kind === 'files')) { if (!lost) { lost = true; net.up = false; } return serve(params, from); }
    const page = await serve(params, from) as Page;
    return { ...page, rows: page.rows.filter((row) => row.k !== 'files') };
  });
  const report = store(a, 'report', true);
  say(`see ${report}`);
  await settle();
  await b.sync.catchUp('dev_a').catch(() => undefined);
  assert.equal(lost, true);
  assert.equal(has(b, report), false);
  assert.deepEqual(position(b, a).retry, [['files', report]], 'it is kept with the position');
  net.up = true;
  b.restart();
  relink(net);
  await settle();
  await b.sync.catchUp('dev_a');
  assert.ok(has(b, report));
});

test('the same bytes stored on purpose travel from then on', async () => {
  const { a, b } = pair();
  const id = store(a, 'first an answer', true);
  await settle();
  await b.sync.catchUp('dev_a');
  assert.equal(has(b, id), false);
  a.h.db.tx(() => { keepForGood(a.h.db, id); new FileRepo(a.h.db).takeOver(id, 'saved.txt', 'text/plain', a.h.clock.now()); });
  await b.sync.catchUp('dev_a');
  assert.equal(new FileRepo(b.h.db).get(id)?.name, 'saved.txt');
});

test('a removed answer takes its line with it, tells nobody and costs no device its position', async () => {
  const { net, a, b } = pair();
  const middle = store(a, 'in the middle', true);
  store(a, 'letter');
  const newest = store(a, 'the newest line', true);
  await settle();
  await b.sync.catchUp('dev_a');
  const { feed } = a.sync.core;
  const before = position(b, a);
  assert.equal(before.after, feed.latest());
  const lines = feed.count(0);
  net.calls.length = 0;

  const remove = (id: string) => a.h.db.tx(() => { a.h.db.run('DELETE FROM files WHERE id = ?', [id]); feed.forget('files', id); });
  remove(middle);
  assert.equal(feed.get('files', middle), undefined);
  assert.equal(feed.count(0), lines - 1);
  assert.equal(feed.latest(), before.after);
  remove(newest); // its number is the one B holds: the list may not end below it
  assert.ok(feed.latest() >= before.after);
  await b.sync.catchUp('dev_a');
  assert.deepEqual(net.calls.filter((call) => call.method === 'rows' && call.from === 'dev_a'), [], 'nothing to say');
  const next = store(a, 'next letter');
  await b.sync.catchUp('dev_a');
  assert.ok(has(b, next));
  assert.equal(position(b, a).epoch, before.epoch);
  assert.deepEqual(cards(net, a), [next], 'only the new one, no start from zero');
});
