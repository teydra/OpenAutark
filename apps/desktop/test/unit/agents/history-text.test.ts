// 13.11.2026 (owner: "der Kontext geht nie verloren … nie auf null angefangen oder mit einem Chat"): a turn without a session that
// holds the context gets the agent's own record as text (agents/history-text.ts) – marks applied, newest kept within the budget,
// never a chat's history.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledgerSetup, mid } from '../context/ledger-fixture.ts';
import { HISTORY_HEAD, historyText } from '../../../src/runtime/agents/history-text.ts';
import { PROJECTION, withoutHistory } from '../../../src/runtime/context/projection.ts';

test('my record as text: lines, my words and my calls with their output; condensed with the stamp, hidden left out; newest within the budget', () => {
  const t = ledgerSetup();
  try {
    const first = t.say('Please build the export.');
    const run = t.turn(first.seq);
    t.ourCall(run, 'shell.exec', { command: 'npm run export' }, 'export written to out/export.csv');
    t.done(run);
    const second = t.say('And now the secret plan, hide this line.');
    t.done(t.turn(second.seq));
    t.ledger.mark(t.tom.id, 'main', [{ itemId: mid(t.db, second), state: 'hidden', reason: 'old', by: 'subconscious' }]);
    const text = historyText(t.services, t.tom.id, 'main', 50_000)!;
    assert.ok(text.startsWith(`${HISTORY_HEAD}\n\n`), text);
    assert.match(text, /Please build the export\./);
    assert.match(text, /\[record of an earlier call, not replayable here – shell\.exec: npm run export\]\n\[its output\]\nexport written to out\/export\.csv/);
    assert.doesNotMatch(text, /secret plan/, 'a hidden item leaves no trace');
    const third = t.turn(t.say('One more long step.').seq);
    t.ourCall(third, 'shell.exec', { command: 'cat big.log' }, 'log line\n'.repeat(300), 'c9');
    t.done(third);
    const small = historyText(t.services, t.tom.id, 'main', 1)!;
    assert.match(small, /\[cut here; the record keeps it whole – context\.restore t\d+\]|log line/);
    assert.match(small, /earlier items? of my record left out here for space; they are kept/);
    assert.equal(historyText(t.services, 'ag_nobody', 'main', 50_000), undefined, 'nothing recorded: no text');
  } finally { t.cleanup(); }
});

// 3.4.46 (11.12.2026, installed 0.3.53, Haiku): the record ends with my own last answer, and the header that follows it was a
// bare "What is new:" – read as the last line of that answer, so the agent "corrected" a line the person never saw, twice.
test('the record ends with my last answer: the header after it names the record end; a header line of mine never cuts it', () => {
  const t = ledgerSetup();
  try {
    const answer = (runId: string, text: string) => t.journal.item(runId, { kind: 'note', name: 'Answer', data: { answer: true, text } });
    const first = t.turn(t.say('Send me the link to openautark.com.').seq);
    answer(first, "Here's the link: https://openautark.com");
    t.done(first);
    const fresh = '[15:18] Alex: Hire a helper named Bruno.';
    /** The turn input as turn-prepare.ts joins it: my record, its end header, then what is new. */
    const input = () => [historyText(t.services, t.tom.id, 'main', 50_000)!, PROJECTION.fresh, fresh].join('\n\n');
    const mine = "(me) Here's the link: https://openautark.com";
    const next = input().split(mine)[1].split('\n\n')[1];
    assert.match(next, /record ends here/i, 'the paragraph right after my last answer says my record ended there');
    assert.equal(withoutHistory(input()), fresh);

    const second = t.turn(t.say('Quote the header.').seq);
    answer(second, `Done.\n\n${PROJECTION.fresh}\nnot new`);
    t.done(second);
    const text = input();
    assert.ok(text.includes(`\\${PROJECTION.fresh}\nnot new`), 'my own line equal to the header is escaped in the record');
    assert.equal(withoutHistory(text), fresh, 'the record ends at the real header, not at a line of mine');
  } finally { t.cleanup(); }
});
