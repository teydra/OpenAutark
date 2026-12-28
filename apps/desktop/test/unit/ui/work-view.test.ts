// How the jobs of a chat stand in its work view (src/ui/chat/work-view.ts): what needs the person first, one lead that keeps its place,
// a few lines, the rest in one sentence – with the helper's choice and without it.
// Owns: these assertions only. Never: a DOM, a store or a clock.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, LINES, LINES_PHONE, type WorkSource } from '../../../src/ui/chat/work-view.ts';
import type { ChatJob } from '../../../src/ui/chat/jobs.ts';
import type { RunGlance } from '../../../src/shared/model/runs.ts';

const HERE = 'chat_here';
const job = (key: string, glance?: Omit<RunGlance, 'chatId'>, patch: object = {}): ChatJob => ({
  key, state: 'working', run: { agentId: key, runId: key, note: '', startedAt: 1, chats: [HERE], ...(glance ? { glances: [{ chatId: HERE, ...glance }] } : {}), ...patch },
} as unknown as ChatJob);
const task = (key: string, state: string): ChatJob => ({ key, state, task: { id: key, title: `Task ${key}` } } as unknown as ChatJob);
const stand = (rows: ChatJob[], more: Partial<WorkSource> = {}) => {
  const out = arrange({ chatId: HERE, rows, folded: [], lines: LINES, nameOf: (entry) => entry.key.toUpperCase(), ...more });
  const keys = (list: ChatJob[]) => list.map((entry) => entry.key).join(' ');
  return { needs: keys(out.needs), lead: out.lead?.key, lines: keys(out.lines), rest: keys(out.rest), words: out.words };
};

test('one job leads alone; a few stand under it, with no last line', () => {
  assert.deepEqual(stand([job('a')]), { needs: '', lead: 'a', lines: '', rest: '', words: '' });
  assert.deepEqual(stand([job('a'), job('b'), job('c')]), { needs: '', lead: 'a', lines: 'b c', rest: '', words: '' });
});

test('without the helper: the one that led keeps its place, else one that shows how far it is, else the first that does not wait', () => {
  assert.equal(stand([job('a'), job('b', { done: 1, total: 4 })]).lead, 'b');
  assert.equal(stand([job('a'), job('b', { done: 1, total: 4 })], { lead: 'a' }).lead, 'a', 'nothing changes places under the person\'s eyes');
  assert.equal(stand([job('a', undefined, { waiting: true }), job('b')]).lead, 'b');
  assert.equal(stand([job('a', undefined, { waiting: true })]).lead, 'a');
  assert.equal(stand([job('a'), job('b', { place: 'lead' })], { lead: 'a' }).lead, 'b', 'the helper chose');
});

test('what needs the person stands first, takes a line\'s room and is never told only in the last line', () => {
  const out = stand([task('n', 'needs-you'), job('a'), job('b'), job('c'), job('d'), job('e')]);
  assert.deepEqual([out.needs, out.lead, out.lines], ['n', 'a', 'b c']);
  assert.equal(out.words, '2 more: D, E');
});

test('much work: a few lines, the rest by name; one job too many takes the last line itself', () => {
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((key) => job(key));
  assert.deepEqual(stand(six), { needs: '', lead: 'a', lines: 'b c d', rest: 'e f', words: '2 more: E, F' });
  assert.equal(stand(six, { lines: LINES_PHONE }).lines, 'b c');
  assert.deepEqual(stand(six.slice(0, 5)), { needs: '', lead: 'a', lines: 'b c d e', rest: '', words: '' });
  assert.equal(stand([...six, ...six.map((entry) => job(`${entry.key}2`))]).words, '8 more: E, F, A2, B2 …');
});

test('the helper\'s sentence stands only for exactly the jobs it was written for', () => {
  const sum = { place: 'sum', sum: 'Two are filling the product pages.', of: 2 } as const;
  const rows = [job('a'), job('b'), job('c', sum), job('d', sum)];
  assert.deepEqual(stand(rows), { needs: '', lead: 'a', lines: 'b', rest: 'c d', words: 'Two are filling the product pages' });
  assert.deepEqual(stand(rows.slice(0, 3)), { needs: '', lead: 'a', lines: 'b c', rest: '', words: '' }, 'one ended: the other stands for itself');
  assert.equal(stand([...rows, job('e'), job('f'), job('g')]).words, 'Two are filling the product pages\u00a0· Also G');
});

test('what waits or is paused is told in the last line, and stands as a line once the person opens it', () => {
  const folded = [task('p', 'paused'), task('w', 'waiting')];
  assert.deepEqual(stand([job('a')], { folded }), { needs: '', lead: 'a', lines: '', rest: 'p w', words: '2 more: 1 waiting, 1 paused' });
  assert.deepEqual(stand([job('a')], { folded, all: true }), { needs: '', lead: 'a', lines: 'p w', rest: '', words: '' });
  assert.equal(stand([], { folded: [folded[0]] }).words, 'Paused: Task p');
});

test('a job the person opened stays in sight and keeps its order', () => {
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((key) => job(key));
  assert.equal(stand(six, { opened: new Set(['f']) }).lines, 'b c f');
});
