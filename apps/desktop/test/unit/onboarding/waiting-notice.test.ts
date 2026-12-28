// The line on a PC whose agents are still on their way (ui/onboarding/waiting-notice.ts): it names the PCs and offers the
// way without them. Owns: that text and its button. Never: which PCs they are (test/unit/devices/agents-come.test.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitingNotice } from '../../../src/ui/onboarding/waiting-notice.ts';

test('nobody is waited for: no line', () => {
  assert.equal(waitingNotice([], () => {}), null);
});

test('the line names every PC and starts without them at a click', () => {
  let started = 0;
  const one = waitingNotice(['Office'], () => { started++; })!;
  assert.match(one.text, /^Waiting for your agents from Office\. .*two Managers later\.$/);
  assert.equal(one.whole, true, 'nothing of it is cut');
  assert.deepEqual(one.actions!.map(({ label }) => label), ['Start without them']);
  one.actions![0]!.run();
  assert.equal(started, 1);
  assert.match(waitingNotice(['A', 'B', 'C'], () => {})!.text, /from A, B or C\./);
});