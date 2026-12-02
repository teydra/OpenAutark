// Settings' desktop broker row (ui/settings/broker-view.ts, 01.12.2026): "Broker not set up" with "Set up" while the
// broker is missing – after Later, a No, an expired prompt or a failure – and resting while a dialog or prompt is open.
// Owns: these assertions only. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brokerRowView } from '../../../src/ui/settings/broker-view.ts';

const PURPOSE = 'Lets agents in Trust AI mode operate the lock screen and Windows prompts';

test('a missing broker shows "Broker not set up" with "Set up", whichever way it got there', () => {
  for (const why of [undefined, 'later', 'declined'] as const) {
    assert.deepEqual(brokerRowView({ state: 'missing', why }), { label: 'Broker not set up', hint: PURPOSE, button: 'Set up', busy: false }, String(why));
  }
  assert.equal(brokerRowView({ state: 'missing', why: 'failed' })!.hint, `Setup failed. ${PURPOSE}.`);
});

test('the button rests while Autark\'s dialog or the Windows prompt is open', () => {
  assert.deepEqual(brokerRowView({ state: 'asking' }), { label: 'Broker not set up', hint: 'Answer in the Autark dialog', button: 'Set up', busy: true });
  const waiting = brokerRowView({ state: 'waiting' })!;
  assert.equal(waiting.busy, true);
  assert.match(waiting.hint, /Allow the Windows prompt\. If it blinks in the taskbar, click it\./);
});

test('no row where there is nothing to set up or nothing known yet', () => {
  for (const status of [undefined, { state: 'unavailable' }, { state: 'checking' }, { state: 'installed' }] as const) {
    assert.equal(brokerRowView(status), null, JSON.stringify(status));
  }
});

test('an older broker that still runs after an update shows "Broker update available" with "Update" (0.3.28)', () => {
  assert.deepEqual(brokerRowView({ state: 'missing', older: true }), { label: 'Broker update available', hint: PURPOSE, button: 'Update', busy: false });
  assert.deepEqual(brokerRowView({ state: 'missing', why: 'unanswered', older: true }), { label: 'Broker update available', hint: PURPOSE, button: 'Update', busy: false });
  assert.equal(brokerRowView({ state: 'missing', why: 'failed', older: true })!.hint, `Update failed. ${PURPOSE}.`);
  assert.deepEqual(brokerRowView({ state: 'asking', older: true }), { label: 'Broker update available', hint: 'Answer in the Autark dialog', button: 'Update', busy: true });
  assert.equal(brokerRowView({ state: 'missing' })!.label, 'Broker not set up', 'missing altogether: not set up');
});
