// Q2 (round 04.12.2026) – giving a task away: the turn after a give gets a fresh, whole "## My quests" without the task
// ("Given away: 1 open"); volatileDelta re-sends that section whole on a resumed session (the newest copy holds); after
// forgetSent (a rebuild, a compaction) every section comes once. The give's tool answer (`given`) is in tasks/give-chain.test.ts.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { myQuestsSection } from '../../../src/runtime/context/quest-text.ts';
import { forgetSent, recordSent, sentTo, volatileDelta, type SentKey } from '../../../src/runtime/agents/volatile-delta.ts';
import type { VolatileSection } from '../../../src/runtime/context/prompt-volatile.ts';
import { center, company } from '../task-center/fixture.ts';

const NOW: VolatileSection = { name: 'now', text: '## Now\nThu 03 Dec 2026, 10:00' };

test('after a give my quests section lacks the task and counts it given; the delta sends the section whole; a rebuild sends all once', async () => {
  const h = center();
  company(h);
  const added = await h.call('ag_mara', 'tasks.add', { title: 'Cut the launch video', quest: 'new' });
  assert.equal(added.error, false, added.text);
  const id = String(added.data?.taskId);
  const quests = (): VolatileSection => ({ name: 'quests', text: myQuestsSection(h.s, 'ag_mara', 'UTC') });
  const before = quests();
  assert.match(before.text, /Cut the launch video/);
  const first = volatileDelta([NOW, before], undefined);

  const give = await h.call('ag_mara', 'tasks.update', { id, for: 'Tom', doneWhen: 'A 60 s MP4 is in the folder.' });
  assert.equal(give.error, false, give.text);
  const after = quests();
  assert.doesNotMatch(after.text, /Cut the launch video/);
  assert.match(after.text, /Given away: 1 open/);

  const delta = volatileDelta([NOW, after], first.sections);
  assert.equal(delta.text, after.text, 'the quests section comes whole, nothing else');

  const key: SentKey = { agentId: 'ag_mara', conversationId: 'main', engine: 'claude' };
  recordSent(h.db, key, 'ref_1', { sections: delta.sections }, 1);
  assert.ok(sentTo(h.db, key, 'ref_1'));
  forgetSent(h.db, key);
  const rebuilt = volatileDelta([NOW, after], sentTo(h.db, key, 'ref_1')?.sections);
  assert.equal(rebuilt.text, [NOW.text, after.text].join('\n\n'), 'every section comes once');
});
