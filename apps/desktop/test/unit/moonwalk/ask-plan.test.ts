// Moonwalk's model line over a plan: one kept conversation for the job's work.
// Owns: what the plan's program is told, when its conversation goes on or ends, and what a plan costs on the bill.
// Never: the real Claude Code or Codex.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeAccount, claudeSetup } from '../engines/claude-fixture.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { openMoonLine } from '../../../src/runtime/moonwalk/ask.ts';
import type { MoonQuestion } from '../../../src/runtime/moonwalk/types.ts';
import { bills, company, noPause, plan, program, question, silent, speaks } from './ask-company.ts';

const claude = plan('acc_claude', 'claude');
const kept = { session: { ref: 'kept', generation: 1 } };
const code = (expected: string) => (error: unknown) => error instanceof WorkforceError && error.code === expected;
const first: MoonQuestion['messages'] = [{ role: 'user', content: 'Page one.' }];
const second: MoonQuestion['messages'] = [...first, { role: 'assistant', content: 'click 1' }, { role: 'user', content: 'Page two.' }];

async function line(play: Parameters<typeof program>[1], accounts = [claude], options: { paid?: boolean } = {}) {
  const h = await company(accounts, options);
  const claudeCode = program(h.engine('claude'), play);
  const used: string[] = [];
  const moon = openMoonLine(h.services, { pause: noPause, onUsage: ({ account }) => used.push(account.id) });
  const lines: string[] = [];
  const bill = bills();
  const ask = (patch: Partial<MoonQuestion> = {}) => moon.ask(question({ onLine: (one) => lines.push(one), ...patch }), bill);
  return { h, ...claudeCode, moon, used, lines, bill, ask };
}

test('a Codex worker also requests only completed results, not discarded commands', async () => {
  const h = await company([plan('acc_codex', 'codex')]);
  const { turns } = program(h.engine('codex'), (turn) => speaks(turn, ['123'], { text: '124' }));
  const moon = openMoonLine(h.services, { pause: noPause });
  try {
    const lines: string[] = [];
    assert.equal(await moon.ask(question({ onLine: (one) => lines.push(one) }), bills()), '124');
    assert.equal(turns[0].finalResultOnly, true);
    assert.deepEqual(lines, ['124']);
  } finally { moon.close(); }
});

test('the work goes on in one conversation: a step says only its new message', async () => {
  const t = await line((turn) => speaks(turn, ['cli', 'ck 1'], kept));
  assert.equal(await t.ask({ messages: first }), 'click 1');
  await t.ask({ messages: second });
  assert.deepEqual([t.heard(1), t.heard(2)], ['Page one.', 'Page two.']);
  assert.deepEqual([t.turns[0].keep, t.turns[0].session, t.turns[1].session], [true, undefined, kept.session]);
  assert.equal(t.turns[0].model, 'claude-sonnet-5-6');
  assert.equal(t.turns[0].effort, 'low');
  assert.deepEqual(t.turns[0].tools, []);
  assert.deepEqual(t.ended, []);
  t.moon.close();
  assert.deepEqual(t.ended, ['kept'], 'the program ends with the job');
});

test('a conversation that no longer fits ends, and a new one hears everything', async () => {
  const t = await line((turn, at) => speaks(turn, ['click 1'], { session: { ref: `talk${at}`, generation: 1 } }));
  await t.ask({ messages: first });
  await t.ask({ messages: [{ role: 'user', content: 'Another page.' }, { role: 'assistant', content: 'click 9' }, { role: 'user', content: 'Now this.' }] });
  assert.deepEqual(t.ended, ['talk1']);
  assert.equal(t.turns[1].session, undefined);
  assert.equal(t.heard(2), 'Earlier in this conversation, in order:\n\nAnother page.\n\nI answered:\nclick 9\n\nAnd now:\n\nNow this.');
});

test('a program that ended between two steps is told the whole conversation, once', async () => {
  const t = await line((turn, at) => (at === 2 ? { text: '', stop: 'error', error: { code: 'conflict', message: 'gone' } } : speaks(turn, ['click 1'], kept)));
  await t.ask({ messages: first });
  assert.equal(await t.ask({ messages: second }), 'click 1');
  assert.equal(t.turns.length, 3);
  assert.match(t.heard(3), /Page one\.[\s\S]*I answered:\nclick 1[\s\S]*Page two\./);
});

test('the program can start while the page loads, and the first step uses it', async () => {
  const t = await line((turn) => speaks(turn, ['done'], { session: turn.session }));
  await t.moon.warm('work', 'The rules.');
  assert.deepEqual([t.opened, t.turns.length], [['warm1'], 0]);
  await t.ask({ messages: first });
  assert.equal(t.turns[0].session?.ref, 'warm1');
  assert.equal(t.heard(1), 'Page one.');
});

test('an engine that hangs: the promise ends in time and the program is told to stop', async () => {
  const t = await line(silent);
  const started = performance.now();
  await assert.rejects(t.ask({ role: 'pick-login', onLine: undefined, timeoutMs: 80, tries: 2 }), code('timeout'));
  assert.ok(performance.now() - started < 1500);
  assert.equal(t.turns.length, 1);
  assert.equal(t.turns[0].signal.aborted, true);
});

/** Real Claude engine and event parser, with a scripted CLI in place of its binary. */
function cliLine(events: unknown[], result: string, extra: Record<string, unknown> = {}) {
  const { engine } = claudeSetup({ turn: (_call, session) => [...events, {
    type: 'result', subtype: 'success', is_error: false, session_id: session, result,
    usage: { input_tokens: 70, output_tokens: 7 }, ...extra,
  }] });
  return line((turn) => engine.run({ ...turn, account: claudeAccount() }));
}

test('a kept CLI retry with no final text cannot turn a partial number into a press', async () => {
  const t = await cliLine([
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'press 1' } } },
    { type: 'system', subtype: 'api_retry', attempt: 1 },
  ], '');
  await assert.rejects(t.ask({ tries: 1 }), code('unavailable'));
  assert.deepEqual(t.lines, []);
  assert.equal(t.ended.length, 1);
  assert.deepEqual(t.bill.map((b) => [b.in, b.out, b.cut]), [[70, 7, true]]);
  assert.equal(t.h.accounts.get(claude.id)?.state, 'ok');
});

test('the kept CLI result wins over discarded assistant text, but a truncated result never runs', async () => {
  const t = await cliLine([
    { type: 'assistant', message: { content: [{ type: 'text', text: 'press 1' }] } },
    { type: 'system', subtype: 'api_retry', attempt: 1 },
  ], 'press 12', { stop_reason: 'end_turn' });
  assert.equal(await t.ask({ tries: 1 }), 'press 12');
  assert.deepEqual(t.lines, ['press 12']);
  t.moon.close();
  const cut = await cliLine([], 'press 1', { stop_reason: 'max_tokens' });
  await assert.rejects(cut.ask({ tries: 1 }), code('unavailable'));
  assert.deepEqual(cut.lines, []);
});

/** What the CLI streams: an answer begins, says these pieces, and its text block is complete (`cut`: it breaks off before). */
const begins = { type: 'stream_event', event: { type: 'message_start', message: { model: 'claude-sonnet-5-6' } } };
const writes = (...pieces: string[]) => pieces.map((text) => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } }));
const complete = { type: 'stream_event', event: { type: 'content_block_stop', index: 0 } };
const again = { type: 'system', subtype: 'api_retry', attempt: 1 };

test('a try the CLI throws away and repeats presses nothing twice, and its half number never', async () => {
  // It said "123", began "12" of "124", broke, and said it all again.
  const same = await cliLine([begins, ...writes('123\n', '12'), again, begins, ...writes('12', '3\n124'), complete], '123\n124');
  assert.equal(await same.ask({ tries: 1 }), '123\n124');
  assert.deepEqual(same.lines, ['123', '124']);
  same.moon.close();
  // The second try wants something else: what the first one pressed is all that counts, and the program is told so next time.
  const other = await cliLine([begins, ...writes('123\n'), again, begins, ...writes('150\n160'), complete], '150\n160');
  assert.equal(await other.ask({ tries: 3, messages: first }), '123');
  assert.deepEqual(other.lines, ['123']);
  assert.deepEqual([other.turns.length, other.ended.length], [1, 1]);
});

test('a press goes out when its line is complete, not when the program has ended', async () => {
  const seen: string[][] = [];
  const t = await line((turn) => {
    const say = (event: Parameters<typeof turn.onEvent>[0]) => { turn.onEvent(event); seen.push([...t.lines]); };
    say({ type: 'answer', at: 'start' });
    say({ type: 'text', delta: '12' });
    say({ type: 'text', delta: '3\n12' });
    say({ type: 'text', delta: '4' });
    say({ type: 'answer', at: 'end' });
    return { text: '123\n124', stop: 'done', ...kept };
  });
  assert.equal(await t.ask(), '123\n124');
  assert.deepEqual(seen, [[], [], ['123'], ['123'], ['123', '124']]);
  assert.deepEqual(t.lines, ['123', '124']);
  t.moon.close();
});

test('a discarded engine retry cannot send a command twice', async () => {
  const t = await line((turn) => speaks(turn, ['click 1\n', 'click 1\n'], { text: 'click 1', ...kept }));
  assert.equal(await t.ask(), 'click 1');
  assert.deepEqual(t.lines, ['click 1']);
  t.moon.close();
});

test('a provisional command from a failed engine turn never runs', async () => {
  const t = await line((turn) => speaks(turn, ['click 1\n'], { text: '', stop: 'interrupted', ...kept }));
  await assert.rejects(t.ask({ tries: 1 }), code('unavailable'));
  assert.deepEqual(t.lines, []);
  assert.deepEqual(t.ended, ['kept']);
});

test('a delta past the limit stops the turn and even complete commands are discarded', async () => {
  const t = await line((turn) => {
    speaks(turn, ['click 1\npress 2\nclick 3\n']);
    return { text: '', stop: turn.signal.aborted ? 'interrupted' : 'done', ...kept };
  });
  await assert.rejects(t.ask({ max: 5, tries: 1 }), code('unavailable'));
  assert.equal(t.turns[0].signal.aborted, true);
  assert.deepEqual(t.lines, []);
  assert.deepEqual(t.ended, ['kept']);
});

test('even a final-only answer must fit; a cut session cannot continue', async () => {
  const t = await line(() => ({ text: 'click 1\nclick 2', stop: 'done', ...kept }));
  await assert.rejects(t.ask({ max: 2, tries: 1 }), code('unavailable'));
  assert.deepEqual(t.lines, []);
  assert.deepEqual(t.ended, ['kept']);
});

test('an engine that names its text only at the end is heard all the same', async () => {
  const t = await line(() => ({ text: 'click 1\ndone', stop: 'done' }));
  assert.equal(await t.ask(), 'click 1\ndone');
  assert.deepEqual(t.lines, ['click 1', 'done']);
  assert.equal(t.bill.length, 1, 'without a count of its own the bill is an estimate');
  assert.ok(t.bill[0].in > 0 && t.bill[0].out > 0);
  assert.deepEqual(t.used, ['acc_claude'], 'report the same estimate, exactly once');
});

test('a used-up plan hands the job to another plan, which hears the whole conversation', async () => {
  const t = await line((turn, at) => (at === 2 ? { text: '', stop: 'limit', error: { code: 'rate_limited', message: 'used up' } } : speaks(turn, ['click 1'], kept)), [claude, plan('acc_second', 'claude')]);
  await t.ask({ messages: first });
  assert.equal(await t.ask({ messages: second }), 'click 1');
  const [one, two, three] = t.turns.map((turn) => turn.account.id);
  assert.equal(two, one);
  assert.notEqual(three, one);
  assert.equal(t.h.accounts.get(one)?.state, 'cooling');
  assert.match(t.heard(3), /Page one\.[\s\S]*Page two\./);
});

test('a plan has tokens on the bill and no dollars, and its use is reported once per call', async () => {
  const t = await line((turn) => speaks(turn, ['done'], { usage: { inputTokens: 1000, cacheReadTokens: 800, cacheWriteTokens: 150, outputTokens: 7, costUsd: 3 } }));
  await t.ask();
  const { first: _first, ms: _ms, ...rest } = t.bill[0];
  assert.deepEqual(rest, { model: 'claude-sonnet-5-6', in: 50, write: 150, read: 800, out: 7 });
  assert.equal(t.bill.length, 1);
  assert.deepEqual(t.used, ['acc_claude']);
});

test('a plan whose included use is gone is not touched while paid use is off', async () => {
  const gone = plan('acc_claude', 'claude', { limits: { readAt: claude.createdAt, windows: [{ name: 'week', windowMinutes: 10080, usedPercent: 100 }] } });
  const t = await line((turn) => speaks(turn, ['done']), [gone], { paid: false });
  await assert.rejects(t.ask(), code('unavailable'));
  await t.moon.warm('work', 'The rules.');
  assert.deepEqual([t.turns.length, t.opened.length], [0, 0]);
});
