// How the jobs of a chat stand in the piece above its composer (src/ui/chat/work-view.ts): what needs the person, up to three lines
// for the work, the rest in a few words; a question never takes the work's room.
// Owns: these assertions only. Never: a DOM, a store or a clock.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, LINES, type WorkSource } from '../../../src/ui/chat/work-view.ts';
import type { ChatJob } from '../../../src/ui/chat/jobs.ts';

const job = (key: string, patch: object = {}): ChatJob => ({ key, state: 'working', run: { agentId: key, runId: key, note: '', startedAt: 1, ...patch } } as unknown as ChatJob);
const task = (key: string, state: string): ChatJob => ({ key, state, task: { id: key, title: `Task ${key}` } } as unknown as ChatJob);
const jobs = (keys: string) => [...keys].map((key) => job(key));
const stand = (rows: ChatJob[], more: Partial<WorkSource> = {}) => {
  const out = arrange({ rows, folded: [], ...more });
  const keys = (list: ChatJob[]) => list.map((entry) => entry.key).join('');
  return { needs: keys(out.needs), lines: keys(out.lines), rest: keys(out.rest), words: out.words };
};

test('up to three jobs have a line each, in their order; more: two, and the rest as a number', () => {
  assert.equal(LINES, 3);
  assert.deepEqual(stand(jobs('a')), { needs: '', lines: 'a', rest: '', words: '' });
  assert.deepEqual(stand(jobs('abc')), { needs: '', lines: 'abc', rest: '', words: '' });
  assert.deepEqual(stand(jobs('abcd')), { needs: '', lines: 'ab', rest: 'cd', words: '2 more' });
  assert.deepEqual(stand(jobs('abcdef')), { needs: '', lines: 'ab', rest: 'cdef', words: '4 more' });
  assert.deepEqual(stand(jobs('abcdef'), { all: true }), { needs: '', lines: 'abcdef', rest: '', words: '' });
});

test('however many questions are open, the work keeps its lines (29.12.2026: "I only see Needs you, nothing else")', () => {
  const needs = ['n', 'm', 'o'].map((key) => task(key, 'needs-you'));
  assert.deepEqual(stand([...needs, ...jobs('ab')]), { needs: 'nmo', lines: 'ab', rest: '', words: '' });
  assert.deepEqual(stand([...needs, ...jobs('abcd')]), { needs: 'nmo', lines: 'ab', rest: 'cd', words: '2 more' });
});

test('a job that only waits gives way, one the person opened stays, and nothing changes places', () => {
  assert.deepEqual(stand([job('a', { waiting: true }), ...jobs('bcd')]), { needs: '', lines: 'bc', rest: 'ad', words: '2 more' });
  assert.equal(stand(jobs('abcdef'), { opened: new Set(['f']) }).lines, 'af');
  assert.equal(stand(jobs('abcdef'), { opened: new Set(['b', 'd', 'f']) }).lines, 'bdf');
});

test('what waits or is paused is told in the last line, and stands as a line once the person opens it', () => {
  const folded = [task('p', 'paused'), task('w', 'waiting')];
  assert.deepEqual(stand(jobs('a'), { folded }), { needs: '', lines: 'a', rest: 'pw', words: '1 waiting, 1 paused' });
  assert.deepEqual(stand(jobs('a'), { folded, all: true }), { needs: '', lines: 'apw', rest: '', words: '' });
  assert.equal(stand([], { folded: [folded[0]!] }).words, 'Paused: Task p');
});
