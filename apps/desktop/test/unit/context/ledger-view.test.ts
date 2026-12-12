// B-048 E1: the ledger view (what the next native rebuild contains) with condensed and hidden marks and the
// verbatim restore stamp; marks (pins hold against the gardener, a condensed mark needs text); needsRebuild /
// rebuilt (what the native session holds).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mid, ledgerSetup } from './ledger-fixture.ts';
import { restoreItems } from '../../../src/runtime/context/ledger/restore.ts';

function filled() {
  const t = ledgerSetup();
  const asked = t.say('Fix the login bug, keep port 8443.');
  const run = t.turn(asked.seq);
  t.journal.item(run, { kind: 'reasoning', data: { summary: 'Look at auth.ts first.', live: false }, effectStatus: 'none' });
  t.ourCall(run, 'shell.exec', { command: 'npm install' }, 'added 812 packages\n'.repeat(50), 'c1');
  t.ourCall(run, 'files.read', { path: 'src/auth.ts' }, 'export function login() {}', 'c2');
  t.journal.item(run, { kind: 'note', name: 'Answer', data: { answer: true, text: 'Fixed: the token check.' }, effectStatus: 'none' });
  return { ...t, asked, run };
}

test('view: originals in order, hidden left out, condensed text with the stamp appended verbatim', () => {
  const t = filled();
  try {
    const { ledger, tom, chat, asked } = t;
    const before = ledger.view(tom.id, 'main');
    assert.deepEqual(before.map((item) => [item.itemId, item.role]), [[mid(t.db, asked), 'user'], ['r1', 'assistant'], ['t2', 'tool'], ['f3', 'tool'], ['a4', 'assistant']]);
    assert.match(before[0].text, /· Alex \(CEO\) · \d\d:\d\d #\d+\] Fix the login bug, keep port 8443\./, 'a chat line as the agent reads it');
    assert.deepEqual(before[2].call, { name: 'shell.exec', args: { command: 'npm install' }, callId: 'c1', output: 'added 812 packages\n'.repeat(50) });
    assert.equal(before[3].call?.name, 'files.read');
    assert.equal(before[2].origin.engine, 'codex');

    const tokens = ledger.items(tom.id, 'main').find((item) => item.itemId === 't2')!.tokens;
    ledger.mark(tom.id, 'main', [
      { itemId: 't2', state: 'condensed', condensed: 'npm install: 812 packages added', reason: 'install log', by: 'subconscious' },
      { itemId: 'r1', state: 'hidden', reason: 'superseded', by: 'subconscious' },
      { itemId: 'f3', state: 'condensed', reason: 'no text given', by: 'subconscious' },
      { itemId: 'x9', state: 'hidden', reason: 'unknown id', by: 'subconscious' },
    ]);
    const after = ledger.view(tom.id, 'main');
    assert.deepEqual(after.map((item) => item.itemId), [mid(t.db, asked), 't2', 'f3', 'a4'], 'hidden r1 is left out');
    const stamp = `{"compacted":"t2","was":"${tokens} tokens","restore":"context.restore"}`;
    assert.equal(after[1].stamp, stamp);
    assert.equal(after[1].text, `npm install: 812 packages added\n${stamp}`);
    assert.equal(after[1].call?.output, after[1].text, 'the call stays paired; its output is the condensed text');
    assert.equal(after[1].state, 'condensed');
    assert.equal(after[2].state, 'keep', 'a condensed mark without any text is skipped');
    const item = ledger.items(tom.id, 'main').find((entry) => entry.itemId === 't2')!;
    assert.equal(item.markedBy, 'subconscious');
    assert.equal(item.markReason, 'install log');
    assert.equal(ledger.original(tom.id, 'main', 't2')!.text, 'added 812 packages\n'.repeat(50), 'the original stays restorable');
  } finally { t.cleanup(); }
});

test('needsRebuild names the first changed order and the savings; rebuilt applies marks up to an order', () => {
  const t = filled();
  try {
    const { ledger, tom, chat } = t;
    assert.equal(ledger.needsRebuild(tom.id, 'main'), undefined, 'a live session holds everything as captured');
    const items = ledger.items(tom.id, 'main');
    const t2 = items.find((item) => item.itemId === 't2')!;
    const a4 = items.find((item) => item.itemId === 'a4')!;
    ledger.mark(tom.id, 'main', [
      { itemId: 't2', state: 'hidden', reason: 'log', by: 'subconscious' },
      { itemId: 'a4', state: 'condensed', condensed: 'Fixed token check', reason: 'short', by: 'subconscious' },
    ]);
    const need = ledger.needsRebuild(tom.id, 'main')!;
    assert.equal(need.since, t2.order);
    assert.equal(need.reason, '1 condensed, 1 hidden since the last rebuild');
    assert.ok(need.saves > t2.tokens - 30 && need.saves < t2.tokens, `${need.saves}: the hidden log saves its tokens, the stamped short answer costs a little`);
    ledger.rebuilt(tom.id, 'main', t2.order);
    assert.equal(ledger.needsRebuild(tom.id, 'main')!.since, a4.order, 'only the marks up to upTo were applied');
    ledger.rebuilt(tom.id, 'main', a4.order);
    assert.equal(ledger.needsRebuild(tom.id, 'main'), undefined);
    ledger.mark(tom.id, 'main', [{ itemId: 't2', state: 'keep', reason: 'context.restore', by: 'restore' }]);
    const back = ledger.needsRebuild(tom.id, 'main')!;
    assert.equal(back.reason, '1 restored since the last rebuild');
    assert.ok(back.saves < 0, 'a restore brings tokens back');
  } finally { t.cleanup(); }
});

test("pins: a restore pins for 3 turns, then the pin ends; the subconscious marks it on the main AI's word (v1 14.11.: no tidying of its own is left)", () => {
  const t = filled();
  try {
    const { ledger, tom, chat } = t;
    ledger.mark(tom.id, 'main', [{ itemId: 't2', state: 'keep', reason: 'context.restore', by: 'restore' }]);
    const pinned = ledger.items(tom.id, 'main').find((item) => item.itemId === 't2')!;
    assert.equal(pinned.pinnedUntil, 1 + 3, 'turn 1 plus 3');
    for (let turn = 0; turn < 3; turn++) t.ledger.record(tom.id, 'main', { kind: 'assistant', runId: t.turn(), ref: `item:extra_${turn}`, text: 'more' });
    assert.ok(ledger.items(tom.id, 'main').find((item) => item.itemId === 't2')!.pinnedUntil, 'still pinned in turn 4');
    t.ledger.record(tom.id, 'main', { kind: 'assistant', runId: t.turn(), ref: 'item:extra_last', text: 'more' });
    assert.equal(ledger.items(tom.id, 'main').find((item) => item.itemId === 't2')!.pinnedUntil, undefined, 'expired after 3 more turns');
    ledger.mark(tom.id, 'main', [{ itemId: 't2', state: 'hidden', reason: 'old', by: 'subconscious' }]);
    assert.equal(ledger.items(tom.id, 'main').find((item) => item.itemId === 't2')!.state, 'hidden');
  } finally { t.cleanup(); }
});

test('the person\'s edit retitles the message item; a deleted message keeps none of its words and leaves the view', () => {
  const t = filled();
  try {
    const { ledger, tom, chat, asked } = t;
    const id = mid(t.db, asked);
    t.chats.edit(asked.id, 'Fix the signup bug instead.', 'human');
    let item = ledger.items(tom.id, 'main').find((entry) => entry.itemId === id)!;
    assert.equal(item.title, 'Fix the signup bug instead.');
    assert.equal(ledger.original(tom.id, 'main', id)!.text, 'Fix the signup bug instead.', 'the original is the current text');
    t.chats.removeMessage(asked.id, 'human');
    item = ledger.items(tom.id, 'main').find((entry) => entry.itemId === id)!;
    assert.equal(item.title, '[Earlier message unavailable: its source was deleted.]');
    assert.equal(item.state, 'hidden');
    assert.equal(item.pruned, true);
    assert.deepEqual(ledger.original(tom.id, 'main', id), { text: '[Earlier message unavailable: its source was deleted.]', pruned: true, gone: true });
    assert.ok(!ledger.view(tom.id, 'main').some((entry) => entry.itemId === id));
    assert.match(ledger.needsRebuild(tom.id, 'main')!.reason, /1 hidden/, 'a rebuild drops it from the native session too');
  } finally { t.cleanup(); }
});

test('a chat line whose source row is gone (a wait replaced by a path the ledger never heard of) reads as one neutral marker in the view, the item and a restore – never its stale title or condensed words', () => {
  const t = ledgerSetup();
  try {
    const { ledger, tom, chat } = t;
    const first = t.say('Waiting on Ava Berger for the invoice, due Monday.');
    const second = t.say('Still waiting on Ava Berger – no invoice yet.');
    t.turn(second.seq); // capture: both lines become ledger items
    const a = mid(t.db, first);
    const b = mid(t.db, second);
    ledger.mark(tom.id, 'main', [{ itemId: a, state: 'condensed', condensed: 'Ava Berger owes the invoice', reason: 'Ava Berger owes the invoice', by: 'subconscious' }]);
    const live = ledger.items(tom.id, 'main').find((entry) => entry.itemId === a)!;
    assert.equal(live.markReason, 'Ava Berger owes the invoice');
    assert.equal(live.condensed, 'Ava Berger owes the invoice');
    const before = ledger.view(tom.id, 'main');
    assert.match(before.find((entry) => entry.itemId === a)!.text, /Ava Berger owes the invoice\n\{"compacted"/, 'while the source stands, the condensed text shows');
    assert.match(before.find((entry) => entry.itemId === b)!.text, /Still waiting on Ava Berger/);

    // The lifecycle replaces the waits: the old rows vanish with no bus event (synced, swept or deleted behind the ledger's back).
    t.db.run('DELETE FROM messages WHERE id IN (?, ?)', [first.id, second.id]);
    t.say('Invoice arrived; nothing is waiting.');

    const after = ledger.view(tom.id, 'main');
    const marker = '[Earlier message unavailable: its source was deleted.]';
    for (const id of [a, b]) {
      const entry = after.find((item) => item.itemId === id)!;
      assert.equal(entry.text, marker, `${id} is only the marker`);
      assert.equal(entry.role, 'user');
      assert.equal(entry.stamp, undefined, 'no way back that is not there');
    }
    assert.doesNotMatch(JSON.stringify(after), /\bAva\b|Berger|invoice|compacted/i, 'no stale title, no condensed words, no stamp anywhere in the view');
    assert.equal(JSON.stringify(ledger.traceView?.(tom.id, 'main', 10) ?? []).includes('Ava'), false);

    const items = ledger.items(tom.id, 'main');
    assert.doesNotMatch(JSON.stringify(items), /Ava Berger|invoice/i, 'no stale free text in serialized items');
    for (const id of [a, b]) {
      const item = items.find((entry) => entry.itemId === id)!;
      assert.equal(item.title, marker);
      assert.equal(item.condensed, undefined);
      assert.deepEqual(ledger.original(tom.id, 'main', id), { text: marker, pruned: true, gone: true });
    }
    const restored = restoreItems(t.services, tom.id, 'main', { ids: [a, b] });
    assert.doesNotMatch(restored, /\bAva\b|Berger|invoice/i, 'a restore says nothing of the deleted words either');
    assert.match(restored, /Nothing restored\./);
    assert.ok(restored.includes(`[${a}] ${marker}`) && restored.includes(`[${b}] ${marker}`));
    assert.equal(ledger.view(tom.id, 'main').find((entry) => entry.itemId === a)!.state, 'condensed', 'a restore of a gone item changes no mark');
  } finally { t.cleanup(); }
});

test('retention-pruned messages redact missing sources but retain their normal fallback while present', () => {
  const t = ledgerSetup();
  try {
    const { ledger, tom } = t;
    const gone = t.say('Secret missing title');
    const present = t.say('Present source title');
    t.turn(present.seq);
    const a = mid(t.db, gone), b = mid(t.db, present);
    for (const id of [a, b]) ledger.mark(tom.id, 'main', [{ itemId: id, state: 'condensed', condensed: `retained words ${id}`, reason: `private reason ${id}`, by: 'subconscious' }]);
    t.db.run('UPDATE context_items SET pruned_at = ? WHERE agent_id = ? AND conversation_id = ? AND item_id IN (?, ?)', [123, tom.id, 'main', a, b]);
    const before = ledger.items(tom.id, 'main').find((item) => item.itemId === b)!;
    assert.equal(before.condensed, `retained words ${b}`);
    assert.equal(before.markReason, `private reason ${b}`);
    assert.deepEqual(ledger.original(tom.id, 'main', b), { text: `retained words ${b}`, pruned: true });
    t.db.run('DELETE FROM messages WHERE id = ?', [gone.id]);
    const item = ledger.items(tom.id, 'main').find((entry) => entry.itemId === a)!;
    const marker = '[Earlier message unavailable: its source was deleted.]';
    assert.equal(item.title, marker);
    assert.equal(item.pruned, true);
    assert.deepEqual(Object.keys(item).sort(), ['agentId', 'conversationId', 'createdAt', 'itemId', 'kind', 'markedBy', 'order', 'origin', 'pruned', 'state', 'title', 'tokens'].sort());
    assert.doesNotMatch(JSON.stringify(item), /Secret missing|retained words|private reason/);
    assert.deepEqual(ledger.original(tom.id, 'main', a), { text: marker, pruned: true, gone: true });
    assert.equal(ledger.view(tom.id, 'main').find((entry) => entry.itemId === a)!.text, marker);
    const restored = restoreItems(t.services, tom.id, 'main', { ids: [a] });
    assert.doesNotMatch(restored, /Secret missing|retained words|private reason/);
    assert.ok(restored.includes(marker));
    assert.match(restored, /Nothing restored/);
    assert.equal(ledger.items(tom.id, 'main').find((entry) => entry.itemId === a)!.state, 'condensed');
    assert.equal(ledger.items(tom.id, 'main').find((entry) => entry.itemId === b)!.condensed, `retained words ${b}`);
  } finally { t.cleanup(); }
});
