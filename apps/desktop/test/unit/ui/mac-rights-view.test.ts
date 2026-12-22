// The Mac's rights inside the app (22.12.2026; ui/settings/mac-rights-view.ts, ui/shell/mac-rights-notice.ts): Settings' row
// and the status line's line once an agent's work stopped at a right the person had left off.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MacRight, MacRightsStatus } from '../../../src/shared/model/mac-rights.ts';
import { macRightsRow } from '../../../src/ui/settings/mac-rights-view.ts';
import { macRightsNotice } from '../../../src/ui/shell/mac-rights-notice.ts';
import { NOTICE_PRIORITY } from '../../../src/ui/shell/notices.ts';

const status = (rights: Partial<MacRightsStatus['rights']> = {}, needed?: MacRight): MacRightsStatus => ({ rights: { control: 'on', screen: 'on', files: 'on', ...rights }, ...(needed ? { needed } : {}) });

test('Settings › General: no row off a Mac, no button once all are on, else what agents cannot do yet', () => {
  assert.equal(macRightsRow(null), null);
  assert.deepEqual(macRightsRow(status()), { hint: 'All on – macOS doesn’t ask while agents work', open: false });
  assert.deepEqual(macRightsRow(status({ control: 'off', screen: 'off', files: 'restart' })),
    { hint: 'Agents can’t use the mouse and keyboard, see the screen or open every file without macOS asking or refusing', open: true });
  assert.deepEqual(macRightsRow(status({ files: 'restart' })), { hint: 'On after Autark restarts', open: true });
});

test('the status line: only while work stopped at a right, one button to the window, dismissed for that right', () => {
  const did: string[] = [];
  const notice = (state: MacRightsStatus | null, away: MacRight[] = []) => macRightsNotice(state, away, () => { did.push('open'); }, right => { did.push(`away ${right}`); });
  assert.equal(notice(null), null);
  assert.equal(notice(status({ control: 'off' })), null, 'off, but nothing needed it: no line');
  const line = notice(status({ control: 'off' }, 'control'))!;
  assert.equal(line.text, 'An agent can’t use the mouse and keyboard yet: macOS needs a switch for it');
  assert.equal(line.priority, NOTICE_PRIORITY.setup);
  assert.deepEqual(line.actions?.map(action => action.label), ['Turn on']);
  line.actions![0].run();
  line.onDismiss!();
  assert.deepEqual(did, ['open', 'away control']);
  assert.equal(notice(status({ control: 'off' }, 'control'), ['control']), null);
  assert.ok(notice(status({ screen: 'off' }, 'screen'), ['control']), 'another right is another matter');
});
