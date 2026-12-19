// Owns: the cases both sides of the one unsent task line share (T123): the phone's DraftMergeTest.java runs the same file.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type DraftBody, mergeDraft } from '../../../src/shared/model/task-draft.ts';

type Side = [text: string, files: string[]];
interface Case { name: string; base: Side; mine: Side; theirs: Side; out: Side }

const { cases } = JSON.parse(readFileSync(new URL('../../fixtures/task-draft-merge.json', import.meta.url), 'utf8')) as { cases: Case[] };
const body = ([text, files]: Side): DraftBody<{ fileId: string }> => ({ text, attachments: files.map((fileId) => ({ fileId })) });

test('the shared cases are all there', () => assert.ok(cases.length >= 22));

for (const one of cases) {
  test(`mergeDraft: ${one.name}`, () => {
    assert.deepEqual(mergeDraft(body(one.base), body(one.mine), body(one.theirs)), body(one.out));
  });
}

test('mergeDraft: the two sides agree after one round, whoever saves first', () => {
  for (const one of cases) {
    const first = mergeDraft(body(one.base), body(one.mine), body(one.theirs)); // saved by this side
    const other = mergeDraft(body(one.theirs), body(one.theirs), first); // the other side hears it, unchanged since
    assert.deepEqual(other, first, one.name);
  }
});
