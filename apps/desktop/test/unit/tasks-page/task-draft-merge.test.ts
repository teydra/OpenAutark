// Owns: the cases both sides of the one unsent task line share (T123): the phone's DraftMergeTest.java runs the same file.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type DraftBody, mergeDraft } from '../../../src/shared/model/task-draft.ts';

type Side = [text: string, files: string[]];
interface Case { name: string; base: Side; said?: string; mine: Side; theirs: Side; out: Side; apart?: Side }

const { cases } = JSON.parse(readFileSync(new URL('../../fixtures/task-draft-merge.json', import.meta.url), 'utf8')) as { cases: Case[] };
const body = ([text, files]: Side): DraftBody<{ fileId: string }> => ({ text, attachments: files.map((fileId) => ({ fileId })) });
const merged = (one: Case) => mergeDraft({ ...body(one.base), ...(one.said === undefined ? {} : { said: one.said }) }, body(one.mine), body(one.theirs));

test('the shared cases are all there', () => assert.ok(cases.length >= 40));

for (const one of cases) {
  test(`mergeDraft: ${one.name}`, () => {
    assert.deepEqual(merged(one), { ...body(one.out), ...(one.apart ? { apart: body(one.apart) } : {}) });
  });
}

test('mergeDraft: the two sides agree after one round, whoever saves first', () => {
  for (const one of cases) {
    const { text, attachments } = merged(one); // saved by this side
    const other = mergeDraft(body(one.theirs), body(one.theirs), { text, attachments }); // the other side hears it, unchanged since
    assert.deepEqual(other, { text, attachments }, one.name);
  }
});

test('mergeDraft: every word either side wrote stands somewhere, and what stands apart is a row this side wrote', () => {
  let seed = 7;
  const random = (below: number): number => (seed = (seed * 48271) % 2147483647) % below;
  const edited = (text: string, sign: string): string => {
    const now: string[] = text.match(/\s+|\S+/g) ?? [];
    for (let step = 0, steps = 1 + random(3); step < steps; step++) {
      const at = random(now.length + 1);
      if (random(3) === 0) now.splice(at, 1 + random(3));
      else now.splice(at, random(2), ...(at ? [random(2) ? ' ' : '\n'] : []), `${sign}${step}`, random(2) ? ' ' : '\n');
    }
    return now.join('');
  };
  const plain = (text: string): DraftBody<{ fileId: string }> => ({ text, attachments: [] });
  for (let round = 0; round < 4000; round++) {
    const base = ['', 'a b', 'a b\nc d', 'a b\nc d\ne'][random(4)]!;
    const mine = edited(base, 'm');
    const theirs = edited(base, 't');
    const out = mergeDraft(plain(base), plain(mine), plain(theirs));
    const apart = out.apart?.text ?? '';
    const told = JSON.stringify({ base, mine, theirs, out });
    for (const word of `${mine} ${theirs}`.match(/[mt]\d/g) ?? []) assert.ok(`${out.text}\n${apart}`.includes(word), `${word} is lost: ${told}`);
    for (const row of apart.split('\n').filter(Boolean)) assert.ok(mine.split('\n').includes(row), `a row this side did not write: ${told}`);
  }
});
