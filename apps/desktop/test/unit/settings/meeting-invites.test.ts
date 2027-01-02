// A person's answer to "Invite people and agents who fit the topic?": asked once, so it goes with them to their
// other PCs and companies, and anything but the three answers is refused.
// Owns: these assertions. Never: the question itself or what listens (test/unit/ui/room-listening.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { scopeOf, sharedHere } from '../../../src/shared/model/settings-scope.ts';
import { edit, settled, withStore } from '../devices/sync-kinds-rig.ts';
import { link, Net } from '../devices/sync-net.ts';
import { clock, recordingBus } from '../store/helpers.ts';

test('nobody has answered at first; only the three answers are kept', () => {
  const s = new SettingsStore({ bus: recordingBus().bus, clock: clock(), env: { locale: 'en-US', timezone: 'Europe/Vienna' } });
  assert.equal(s.get().preferences.meetingInvites, 'ask');
  for (const answer of ['always', 'never', 'ask'] as const) {
    s.update({ preferences: { meetingInvites: answer } });
    assert.equal(s.get().preferences.meetingInvites, answer);
  }
  for (const wrong of ['yes', true]) assert.throws(() => s.update({ preferences: { meetingInvites: wrong } } as never), /meetingInvites/);
  assert.equal(s.get().preferences.meetingInvites, 'ask');
});

test('the answer goes to the person\'s other PCs and their other companies, so none asks again', async () => {
  assert.equal(scopeOf('preferences.meetingInvites'), 'user');
  assert.equal(sharedHere('preferences.meetingInvites'), true);
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' } });
  link(a, b);
  await settled();
  edit(a, { preferences: { meetingInvites: 'never' } });
  await settled();
  assert.equal(b.store.current.preferences.meetingInvites, 'never');
});
