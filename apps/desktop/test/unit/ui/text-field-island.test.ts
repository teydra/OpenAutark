// Einfach-Runde 2, point 29 (30.11.2026): one text field island (src/ui/lib/field/) for the chat composer, a message's edit,
// the Tasks page's input line and the feedback form – the field's height (fitHeight, border counted, capped), the system's file
// picker (pickFiles: one call, an input that is never part of the page) and the waveform's bars (barHeights) exist once, and no
// view keeps a copy of its own any more (the class "fixed in one, still wrong in three" is gone).
// Owns: these assertions. Never: a real DOM (a fake textarea and a fake document).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fitHeight } from '../../../src/ui/lib/field/auto-height.ts';
import { pickFiles } from '../../../src/ui/lib/field/pick-files.ts';
import { barHeights, WAVE_FIELD, waveWidth } from '../../../src/ui/lib/field/wave-bars.ts';

/** A textarea as layout sees it: its text's height, its border and what the stylesheet gives. */
function area(scrollHeight: number, border = 0) {
  return { style: { height: 'stale' }, scrollHeight, offsetHeight: 40 + border, clientHeight: 40 } as unknown as HTMLTextAreaElement & { style: { height: string } };
}

test('fitHeight: the text\'s height with the border, up to the cap; 40 % of the window for the composers; not laid out: the stylesheet\'s', () => {
  const field = area(120, 2);
  fitHeight(field);
  assert.equal(field.style.height, '122px', 'border counted (the feedback form\'s field has one)');
  fitHeight(field, 100);
  assert.equal(field.style.height, '100px', 'the Tasks line\'s cap');
  (globalThis as Record<string, unknown>).innerHeight = 200;
  fitHeight(field, 'window');
  assert.equal(field.style.height, '80px', '~40 % of the window');
  const hidden = area(0);
  fitHeight(hidden);
  assert.equal(hidden.style.height, '', 'an overlay not laid out yet keeps the stylesheet\'s height');
});

test('fitHeight keepPage (Settings › Security\'s texts, review of PR 920): no cap, and the parent holds its height while the field is measured', () => {
  const held: string[] = [];
  const parent = { style: { minHeight: '12px' }, offsetHeight: 300 };
  const style = { minHeight: '', set height(value: string) { held.push(`${value}|${parent.style.minHeight}`); }, get height() { return held.at(-1)?.split('|')[0] ?? ''; } };
  const field = { style, scrollHeight: 900, offsetHeight: 42, clientHeight: 40, parentElement: parent } as unknown as HTMLTextAreaElement;
  fitHeight(field, Infinity, true);
  assert.deepEqual(held, ['|300px', '902px|300px'], 'measured and set while the parent keeps its 300 px – a page scrolled to its end does not jump');
  assert.equal(parent.style.minHeight, '12px', 'the parent\'s own min-height comes back');
  fitHeight(field);
  assert.equal(held.at(-1), '902px|12px', 'without keepPage the parent is left alone');
});

test('pickFiles: one input made for the pick with the asked accept, multiple and capture; it answers with the chosen files, [] on cancel', async () => {
  const made: Array<EventTarget & Record<string, unknown>> = [];
  let answer: 'change' | 'cancel' = 'change';
  const file = new File(['x'], 'notes.txt');
  (globalThis as Record<string, unknown>).document = {
    createElement: (tag: string) => {
      const input = Object.assign(new EventTarget(), { tag, type: '', accept: '', multiple: false, files: [file], attrs: {} as Record<string, string> }) as unknown as EventTarget & Record<string, unknown>;
      input.setAttribute = (name: string, value: string) => { (input.attrs as Record<string, string>)[name] = value; };
      input.click = () => { queueMicrotask(() => input.dispatchEvent(new Event(answer))); };
      made.push(input);
      return input;
    },
  };
  try {
    assert.deepEqual(await pickFiles({ accept: 'image/*', multiple: true, capture: 'environment' }), [file]);
    assert.deepEqual([made[0].tag, made[0].type, made[0].accept, made[0].multiple, made[0].attrs], ['input', 'file', 'image/*', true, { capture: 'environment' }]);
    answer = 'cancel';
    assert.deepEqual(await pickFiles(), [], 'cancelled: nothing');
    assert.equal(made[1].multiple, false);
  } finally { delete (globalThis as Record<string, unknown>).document; }
});

test('barHeights: the newest levels, oldest first; a quiet bar keeps a 2 px dot', () => {
  assert.deepEqual(barHeights(null, { bars: 3, height: 18 }), [2, 2, 2], 'starting: quiet dots');
  assert.deepEqual(barHeights([0.5, 1, 2], { bars: 2, height: 10 }), [10, 10], 'the newest two, capped');
  assert.deepEqual(barHeights([0.5], { bars: 3, height: 10 }), [2, 2, 5], 'the newest on the right');
  assert.equal(waveWidth(WAVE_FIELD), 56, 'the composer\'s spacer slot');
});

test('no view keeps its own copy: one file picker, one height rule, one mic cell, one wave drawer', () => {
  const root = new URL('../../../src/ui/', import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file)).map((file) => file.replaceAll('\\', '/'));
  const offenders = (pattern: RegExp, allowed: string) => files.filter((file) => file !== allowed && pattern.test(readFileSync(new URL(file, root), 'utf8')));
  assert.deepEqual(offenders(/type="file"|createElement\('input'\)/, 'lib/field/pick-files.ts'), [], 'every picker is lib/field/pick-files.ts');
  assert.deepEqual(offenders(/style\.height = `\$\{Math\.min\([a-z]+\.scrollHeight/i, 'lib/field/auto-height.ts'), [], 'every growing field is lib/field/auto-height.ts');
  assert.deepEqual(offenders(/dictationLevels\.list\(\)/, 'lib/field/Wave.tsx'), [], 'every waveform is lib/field/Wave.tsx');
  assert.deepEqual(offenders(/class=[^\n]*dictation-busy/, 'lib/field/MicCell.tsx'), [], 'every mic cell is lib/field/MicCell.tsx');
});
