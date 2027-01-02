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
