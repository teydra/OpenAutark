// The minimum for mixed labels, and when asking again could erase an objection.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stricter } from '../../../src/runtime/moonwalk/check.ts';
import { floor } from '../../../src/runtime/moonwalk/guard.ts';
import type { Floor, Verdict } from '../../../src/runtime/moonwalk/guard.ts';

for (const [name, want] of [
  ['Cancel & pay now', 'money'], ['Close, buy now', 'money'], ['Stornieren und neu kaufen', 'money'],
  ['Cancel order', 'final'], ['Close account', 'final'], ['Cancel and delete', 'final'],
  ['Abbrechen und löschen', 'final'], ['Vertrag kündigen', 'final'], ['Pay now', 'money'],
] as const) {
  test(`the floor of "${name}" is ${want}`, () => assert.equal(floor(name), want));
}

const lost: Verdict = { does: 'unclear', ordered: false, lost: true };
const harmless: Verdict = { does: 'harmless', ordered: false };
const ordered: Verdict = { does: 'final', ordered: true };
const unsure: Verdict = { does: 'unclear', ordered: false };
const money: Verdict = { does: 'money', ordered: false };
const refused: Verdict = { does: 'final', ordered: false };

function pair(title: string, a: Verdict, b: Verdict, known: Floor, retry: boolean, does?: Verdict['does']): void {
  test(title, () => {
    for (const result of [stricter(a, b, known), stricter(b, a, known)]) {
      assert.equal(!!result.lost, retry);
      if (does) assert.equal(result.does, does);
    }
  });
}

pair('lost and harmless is lost', lost, harmless, null, true);
pair('lost and ordered is lost', lost, ordered, 'final', true);
pair('lost twice is lost', lost, lost, null, true);
pair('unsure is an objection even when the other line broke', lost, unsure, null, false, 'unclear');
pair('money stands even when the other line broke', lost, money, null, false, 'money');
pair('harmless against the floor is an objection', lost, harmless, 'final', false);
pair('a refusal stands even when the other line broke', lost, refused, null, false, 'final');
pair('two that agree are not lost', harmless, harmless, null, false, 'harmless');
