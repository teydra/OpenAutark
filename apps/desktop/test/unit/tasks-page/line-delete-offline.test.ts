// 2.1.263 (25.12.2026): what he deletes on one side while the PC is away leaves the other side at once, over the app's bridge
// alone – the whole line, its words, one recording of two – and stays gone when the PC is back. What was written since stays, a
// field emptied to write anew is no deletion yet, and a sent line is never told as a deleted one.
// The sides: line-rig.ts. Owns: these assertions only. Never: the bridge's messages (unsent-tasks.test.ts) or the bubble's half
// (apps/android/test/phoneuse/DraftSyncTest.java).

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { connected, pc, rec, side, storage, typed, wait } = await import('./line-rig.ts');

type Side = ReturnType<typeof side>;
/** Longer than an emptied field needs to count as cleared. */
const rested = () => wait(1_700);
const shown = (here: Side) => [here.line.text.peek(), here.files().join(' ')];
const state = (server: ReturnType<typeof pc>) => ({ store: server.line.store, rev: server.line.rev });

/** A page that agreed on this line with the PC and then lost it; the bubble listens. */
async function away(text: string, files: string[], server = pc(), kv = storage()) {
  await connected();
  const here = side(server, kv);
  await here.sync.begin();
  here.line.files.value = files.map(rec);
  here.type(text); await typed();
  assert.deepEqual([server.line.text, server.line.attachments.map((file) => file.fileId)], [text, files]);
  here.online(false);
  here.bubble.listens = true; here.sync.bubble(); await wait(20);
  assert.deepEqual(here.bubble.dropped, [], 'nothing is deleted yet');
  return { here, server, kv, agreed: state(server) };
}
/** Two sides of one phone: what one deletes the other hears, as over the bridge. */
async function phone(text: string, files: string[]) {
  const { here: page, server } = await away(text, files);
  const bubble = side(server);
  await bubble.sync.begin();
  bubble.online(false);
  assert.deepEqual(shown(bubble), shown(page));
  bubble.bubble.listens = true;
  const pass = async () => {
    for (const [from, to] of [[page, bubble], [bubble, page], [page, bubble]] as const) { to.bubble.gone = from.bubble.dropped.at(-1); to.sync.bubble(); await wait(20); }
  };
  return { page, bubble, server, pass, close: () => { page.crash(); bubble.crash(); } };
}

test('words and a recording deleted without the PC: the bubble hears it, and again each time it begins to listen', async () => {
  const { here, agreed } = await away('Buy milk', ['a']);
  here.type(''); here.line.files.value = [];
  await rested();
  assert.deepEqual(here.bubble.dropped.at(-1), { ...agreed, text: true, files: ['a'] });
  const told = here.bubble.dropped.length;
  here.type('Call Ben'); await typed();
  assert.equal(here.bubble.dropped.length, told, 'the same is told once');
  here.sync.bubble(); await wait(20);
  assert.deepEqual(here.bubble.dropped.slice(told), [{ ...agreed, text: true, files: ['a'] }], 'new words are other words');
  here.crash();
});

test('one recording of two is deleted: that one goes, the words and the other one are not named', async () => {
  const { here, agreed } = await away('Buy milk', ['a', 'b']);
  here.line.files.value = [rec('b')];
  await rested();
  assert.deepEqual(here.bubble.dropped, [{ ...agreed, files: ['a'] }]);
  here.crash();
});

test('a field emptied to write anew is no deletion; one left empty is, at once when the page goes out of sight', async () => {
  const { here, agreed } = await away('Buy milk', []);
  here.type(''); await wait(300);
  here.type('Buy bread'); await rested();
  assert.deepEqual(here.bubble.dropped, []);
  here.type(''); await wait(20);
  assert.deepEqual(here.bubble.dropped, []);
  here.sync.rest();
  assert.deepEqual(here.bubble.dropped, [{ ...agreed, text: true }]);
  here.crash();
});

test('a deletion before the page closed is told by the next one, and never while its line is not loaded', async () => {
  const { here, server, kv, agreed } = await away('Buy milk', ['a']);
  here.bubble.listens = false;
  here.type(''); here.line.files.value = []; await wait(60);
  here.crash();
  const next = side(server, kv);
  next.state.open = false; next.bubble.listens = true;
  next.sync.bubble(); next.sync.rest();
  assert.deepEqual(next.bubble.dropped, [], 'not loaded');
  await next.sync.begin(); await rested();
  assert.deepEqual(next.bubble.dropped.at(-1), { ...agreed, text: true, files: ['a'] });
  next.crash();
});

test('with the PC there, and for a line that was sent, nothing is told as deleted', async () => {
  const { here, agreed } = await away('Buy milk', ['a']);
  await here.sync.give('Buy milk', here.line.files.peek(), { files: [] });
  await rested();
  assert.deepEqual([here.bubble.took, here.bubble.dropped], [[agreed], []]);
  here.crash();

  const server = pc(), open = side(server);
  await open.sync.begin();
  open.bubble.listens = true;
  open.line.files.value = [rec('a')]; open.type('Buy milk'); await typed();
  open.bubble.gone = { ...state(server), text: true, files: ['a'] };
  open.sync.bubble(); await wait(40);
  assert.deepEqual(shown(open), ['Buy milk', 'a'], 'the PC says what the line is');
  open.type(''); open.line.files.value = []; await rested();
  assert.deepEqual([open.bubble.dropped, server.line.text, server.line.attachments], [[], '', []]);
  open.crash();
});

test('deleted in the bubble: it leaves the field, what was added since stays, and another state touches nothing', async () => {
  const { here, server, kv, agreed } = await away('Buy milk', ['a', 'b']);
  here.type('Buy milk\nCall Ben'); here.add('c');
  here.bubble.gone = { ...agreed, rev: agreed.rev + 1, text: true, files: ['a', 'b'] };
  here.sync.bubble(); await wait(40);
  assert.deepEqual(shown(here), ['Buy milk\nCall Ben', 'a b c']);
  here.bubble.gone = { ...agreed, files: ['a'] };
  here.sync.bubble(); await wait(40);
  assert.deepEqual(shown(here), ['Buy milk\nCall Ben', 'b c'], 'only that recording');
  here.bubble.gone = { ...agreed, text: true, files: ['a'] };
  here.sync.bubble(); await wait(40);
  assert.deepEqual(shown(here), ['Call Ben', 'b c']);
  here.type('Buy milk'); here.sync.bubble(); await wait(40);
  assert.deepEqual(shown(here), ['Buy milk', 'b c'], 'the same words written anew are new ones');
  here.crash();

  const next = side(server, kv); // the page closed and opened: it still knows
  next.state.open = false; next.bubble.gone = { ...agreed, text: true, files: ['a'] };
  await next.sync.begin(); next.sync.bubble(); await wait(40);
  assert.deepEqual(shown(next), ['Buy milk', 'b c']);
  next.online(true); await typed();
  assert.deepEqual([server.line.text, server.line.attachments.map((file) => file.fileId)], ['Buy milk', ['b', 'c']]);
  next.crash();
});

for (const first of ['page', 'bubble'] as const) {
  test(`the PC is back, the ${first} first: deleted stays deleted, and words written anew on one side stay whole`, async () => {
    for (const [again, files] of [['', ['a']], ['Buy milk', ['a']], ['Buy milk', []], ['Buy milk tomorrow', ['a']], ['Call Ben', []]] as Array<[string, string[]]>) {
      for (const writer of ['page', 'bubble'] as const) {
        const all = await phone('Buy milk', files);
        all.page.type(''); all.page.line.files.value = []; all.page.sync.rest();
        await all.pass();
        assert.deepEqual([shown(all.page), shown(all.bubble)], [['', ''], ['', '']], 'gone on both at once');
        all[writer].type(again); await wait(20);
        await all.pass();
        all[first].online(true); await typed();
        all[first === 'page' ? 'bubble' : 'page'].online(true); await typed(); await typed();
        assert.deepEqual([shown(all.page), shown(all.bubble)], [[again, ''], [again, '']], `“${again}” in the ${writer}, ${files.length} recordings`);
        assert.deepEqual([all.server.line.text, all.server.line.attachments], [again, []]);
        all.close();
      }
    }
  });
}

test('a window that never heard of it adds a recording: that one comes, the deleted words do not, the same words written anew stay', async () => {
  for (const again of ['', 'Buy milk']) {
    for (const [first, second] of [['page', 'bubble'], ['bubble', 'page']] as const) {
      const all = await phone('Buy milk', ['a']);
      all.page.type(''); all.page.line.files.value = []; all.page.sync.rest();
      await all.pass();
      all.bubble.type(again);
      const desk = side(all.server);
      await desk.sync.begin(); desk.add('b'); await typed();
      all[first].online(true); await typed(); all[second].online(true); await typed(); await typed();
      assert.deepEqual([shown(all.page), shown(all.bubble), shown(desk)], [[again, 'b'], [again, 'b'], [again, 'b']], `“${again}”, the ${first} first`);
      desk.crash(); all.close();
    }
  }
});

test('a window that never heard of it writes on to the deleted words: what it wrote stays, the deleted words do not', async () => {
  for (const [written, left] of [['Buy milk and bread', 'and bread'], ['Buy milk\nCall Ben', 'Call Ben']] as const) {
    for (const [first, second] of [['page', 'bubble'], ['bubble', 'page']] as const) {
      const all = await phone('Buy milk', []);
      all.page.type(''); all.page.sync.rest();
      await all.pass();
      const desk = side(all.server);
      await desk.sync.begin(); desk.type(written); await typed();
      assert.equal(all.server.line.text, written);
      all[first].online(true); await typed(); all[second].online(true); await typed(); await typed();
      assert.deepEqual([shown(all.page), shown(all.bubble), shown(desk)], [[left, ''], [left, ''], [left, '']], `“${written}”, the ${first} first`);
      assert.equal(all.server.line.text, left);
      desk.crash(); all.close();
    }
  }
});
