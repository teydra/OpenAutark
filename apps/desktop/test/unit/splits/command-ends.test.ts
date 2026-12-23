// 6.1.6 (23.12.2026): no end of a part's background command gets lost when many parts return at once. An end counts as read
// only when its own line stood in the text its origin read (splits/commands.ts seen), so whatever that text had no room for
// comes with the next one; a command's output takes no room from the parts' answers (splits/bounded.ts renderBounded).
// Owns: these checks over the real split service (fixture.ts), the commands told as background.ts tells them. Never: a shell.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { CHAT, part, splitAndEnd, world, type World } from './fixture.ts';

const LIMIT = 24_000;
const LOGS = 'C:\\data\\logs\\background';
const idOf = (nr: number) => `bg_${String(nr).padStart(8, '0')}`;
const lineOf = (nr: number) => `My background command "npm run test:${nr}" (${idOf(nr)}) ended – exit ${nr}`;
/** The last 20 lines of a talkative command, about 1,700 characters (background.ts). */
const OUTPUT = Array.from({ length: 20 }, (_, index) => `line ${index + 1} ${'of the test run '.repeat(5)}`.trimEnd()).join('\n');

/** `count` parts that are done while the commands of each (`each`, one after another in number) still run. */
function finished(count: number, { answer = (nr: number) => `Part ${nr} stands.`, each = 1 } = {}): { w: World; end: (nr: number, output?: string) => void } {
  const w = world({ partsAtOnce: count });
  splitAndEnd(w, Array.from({ length: count }, (_, index) => part(`Page ${index + 1}`, { brief: 'Check the page.' })));
  const ids = [...w.lanes.started];
  assert.equal(ids.length, count);
  ids.forEach((id, index) => {
    for (const nr of all(each).map((n) => index * each + n)) w.splits.commandStarted(id, { id: idOf(nr), command: `npm run test:${nr}`, log: `${LOGS}\\${idOf(nr)}.log`, stop: () => {} });
    w.lanes.end(id, 'done', { answer: `Finished: ${answer(index + 1)}` });
  });
  return { w, end: (nr, output = OUTPUT) => { w.splits.commandEnded(ids[Math.ceil(nr / each) - 1], idOf(nr), `${lineOf(nr)}${output ? `\n${output}` : ''}`); } };
}

/** What the origin's next turns read, each ended well, until nothing is left. */
function turns(w: World): string[] {
  const texts: string[] = [];
  for (let next = w.splits.pendingResults('ag_ava', CHAT); next; next = w.splits.pendingResults('ag_ava', CHAT)) {
    texts.push(next.text);
    w.splits.markGathered(`run_next_${texts.length}`, next.splitIds);
    assert.ok(texts.length < 10, 'it comes to an end');
  }
  return texts;
}
const all = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

for (const { parts, each, name } of [
  { parts: 20, each: 1, name: '20 parts, each with a long command end' },
  { parts: 40, each: 1, name: '40 parts, each with a long command end' },
  { parts: 40, each: 7, name: '40 parts, each with seven, whose lines alone are more than one text holds' },
]) {
  test(`${name}: the origin reads every end once, whole lines, bounded texts`, (t) => {
    const count = parts * each;
    const { w, end } = finished(parts, { each, answer: (nr) => `answer ${nr} ${'word '.repeat(600)}` });
    for (const nr of all(count)) end(nr);
    const texts = turns(w);
    const inFirst = all(count).filter((nr) => texts[0].includes(`${lineOf(nr)}\n`)).length;
    t.diagnostic(`${name}: ${inFirst} ends in the first turn, ${texts.length} turn(s), ${texts.map((text) => text.length).join(' + ')} characters`);
    const lost = all(count).filter((nr) => !texts.some((text) => `${text}\n`.includes(`${lineOf(nr)}\n`)));
    assert.deepEqual(lost, [], 'no end is lost');
    const twice = all(count).filter((nr) => texts.filter((text) => `${text}\n`.includes(`${lineOf(nr)}\n`)).length > 1);
    assert.deepEqual(twice, [], 'none comes twice');
    for (const text of texts) assert.ok(text.length <= LIMIT, `${text.length} characters`);
    assert.ok(texts[0].includes(`its log has it whole: ${LOGS}\\<its id>.log`), 'where the output is that had no room');
  });
}

test('an end the text had no room for stays through a restart', () => {
  const { w, end } = finished(40, { each: 7 });
  for (const nr of all(280)) end(nr);
  const first = w.splits.pendingResults('ag_ava', CHAT)!;
  w.splits.markGathered('run_next', first.splitIds);
  const again = w.restart();
  const rest = again.splits.pendingResults('ag_ava', CHAT)?.text ?? '';
  assert.ok(!first.text.includes(lineOf(280)), 'the text was too short for all');
  assert.deepEqual(all(280).filter((nr) => !`${first.text}\n${rest}\n`.includes(`${lineOf(nr)}\n`)), []);
});

test('3 parts: the text is what it always was – head, command, its output, answer', () => {
  const { w, end } = finished(3);
  for (const nr of all(3)) end(nr);
  const text = w.splits.pendingResults('ag_ava', CHAT)!.text;
  const from = text.indexOf('### #1');
  const parts = text.slice(from).split(/\n(?=### #\d)/);
  assert.equal(parts.length, 3);
  for (const nr of all(3)) {
    const [head, ...rest] = parts[nr - 1].split('\n');
    assert.match(head, new RegExp(`^### #${nr} Page ${nr}`));
    const at = rest.indexOf(`Its background command: ${lineOf(nr)}`);
    assert.ok(at >= 0 && at <= 1, 'right under the head');
    assert.equal(rest.slice(at + 1).join('\n').trimEnd(), `${OUTPUT}\nFinished: Part ${nr} stands.`);
  }
  assert.doesNotMatch(text, /cut or left out/, 'nothing was cut, so nothing says so');
  w.splits.markGathered('run_next', w.splits.pendingResults('ag_ava', CHAT)!.splitIds);
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined, 'read is read');
});

test('a part that comes back into a running turn keeps its answer whole: the output gets what the answer left', () => {
  const count = 16;
  const w = world({ partsAtOnce: count });
  splitAndEnd(w, all(count).map((nr) => part(`Page ${nr}`, { brief: 'Check the page.' })));
  const offered: Array<{ read: () => string; take: () => void }> = [];
  Object.assign(w.lanes, {
    activity: (): AgentActivity[] => [{ agentId: 'ag_ava', runId: 'run_later', conversationId: CHAT, note: '', startedAt: 0 }],
    tell: async (_agentId: string, _runId: string, text: string | (() => string), _onLost?: () => void, onTold?: () => void) => {
      offered.push({ read: () => (typeof text === 'string' ? text : text()), take: () => onTold?.() });
      return 'all';
    },
  });
  w.runs.start({ id: 'run_later', agentId: 'ag_ava', conversationId: CHAT, trigger: 'message' });
  const [id] = w.lanes.started;
  const answer = `Finished: ${'a fact of the page, '.repeat(110)}and the last word.`;
  w.splits.commandStarted(id, { id: idOf(1), command: 'npm run test:1', log: `${LOGS}\\${idOf(1)}.log`, stop: () => {} });
  w.lanes.end(id, 'done', { answer });
  w.splits.commandEnded(id, idOf(1), `${lineOf(1)}\n${OUTPUT}`);
  const text = offered.map((one) => one.read()).find((one) => one.includes('### #1'))!;
  assert.ok(text.includes(answer), 'the whole answer');
  assert.ok(text.includes(`${lineOf(1)}\n`), 'how the command ended');
});

test('ends that come after their parts were read: each line whole, their output bounded, the log named', () => {
  const { w, end } = finished(20);
  assert.equal(turns(w).length, 1, 'all parts are read');
  for (const nr of all(20)) end(nr);
  const texts = turns(w);
  assert.equal(texts.length, 1);
  assert.ok(texts[0].length < 9_000, `${texts[0].length} characters`);
  assert.deepEqual(all(20).filter((nr) => !texts[0].includes(`${lineOf(nr)}\n`)), []);
  assert.ok(texts[0].includes(`${LOGS}\\<its id>.log`));
  assert.match(texts[0], /line 20 of the test run/, 'the newest lines stay');
});

// Review of 23.12.2026: a line break in the title cut the line seen() looks for, so five late ends or more came back every turn.
test('late ends of parts whose title has a line break are told once', () => {
  const w = world({ partsAtOnce: 12 });
  splitAndEnd(w, all(12).map((nr) => part(`Page ${nr}\nof the handbook`)));
  const ids = [...w.lanes.started];
  ids.forEach((id, index) => { w.splits.commandStarted(id, { id: idOf(index + 1), command: `npm run test:${index + 1}`, log: `${LOGS}\\${idOf(index + 1)}.log`, stop: () => {} }); w.lanes.end(id, 'done', { answer: 'It stands.' }); });
  w.splits.markGathered('run_1', w.splits.pendingResults('ag_ava', CHAT)!.splitIds);
  ids.forEach((id, index) => w.splits.commandEnded(id, idOf(index + 1), `${lineOf(index + 1)}\n${OUTPUT}`));
  const late = w.splits.pendingResults('ag_ava', CHAT)!;
  for (const nr of all(12)) assert.ok(late.text.includes(lineOf(nr)), `the end of #${nr}`);
  w.splits.markGathered('run_2', late.splitIds);
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined);
});
