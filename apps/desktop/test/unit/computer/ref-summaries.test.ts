// What the journal remembers of an element ref (computer/seen.ts RefLabels): a name that ends in a
// backslash (a drive root) and an automation id with spaces keep their full text; plain labels stay.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RefLabels } from '../../../src/runtime/computer/seen.ts';

function label(line: string): string | undefined {
  const labels = new RefLabels();
  labels.learn(line, 42);
  return labels.get('e1');
}

test('a drive root keeps its name although it ends in a backslash', () => {
  assert.equal(label('- button "C:\\" [ref=e1] (invoke) @10,10'), 'button "C:\\"');
});

test('embedded quotes and inner backslashes stay in the name', () => {
  assert.equal(label('- button "say \\"hi\\" in D:\\x" [ref=e1]'), 'button "say "hi" in D:\\x"');
});

test('an unnamed button keeps its whole spaced id, up to the next marker', () => {
  assert.equal(label('- button [ref=e1] #Save As (invoke) @10,10'), 'button #Save As');
  assert.equal(label('- edit [ref=e1] #Folder Name = "x"'), 'edit #Folder Name');
  assert.equal(label('- button [ref=e1] #Save As [disabled]'), 'button #Save As');
  assert.equal(label('- button [ref=e1] #Save As'), 'button #Save As');
});

test('ordinary labels stay as they were', () => {
  assert.equal(label('- button "Save" [ref=e1] #saveBtn (invoke) @1,1'), 'button "Save" #saveBtn');
  assert.equal(label('- button "Bestellen" [ref=e1]'), 'button "Bestellen"');
});
