// The status line's line on a device that was removed from its company (src/ui/shell/removed-notice.ts): there for as long
// as the device is out, with the company's name and "Delete from this device".
// Owns: these assertions. Never: the question behind the button (settings/company-here.ts), or when a device is out (company/removed-pc.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTICE_PRIORITY } from '../../../src/ui/shell/notices.ts';
import { removedNotice } from '../../../src/ui/shell/removed-notice.ts';

test('a removed device says so, with the company\'s name and one way on', () => {
  let asked = 0;
  const notice = removedNotice({ at: 1, company: 'Side Shop' }, () => { asked++; });
  assert.equal(notice?.text, 'This device was removed from Side Shop. Its agents have stopped.');
  assert.equal(notice?.tone, 'warn');
  assert.equal(notice?.priority, NOTICE_PRIORITY.setup);
  assert.equal(notice?.onDismiss, undefined, 'it stays while the device is out');
  assert.deepEqual(notice?.actions?.map((action) => action.label), ['Delete from this device']);
  notice?.actions?.[0].run();
  assert.equal(asked, 1);
});

test('no line on a device that is in its company; without a name or the right to delete it still reads', () => {
  assert.equal(removedNotice(undefined, () => undefined), null);
  const notice = removedNotice({ at: 1 });
  assert.equal(notice?.text, 'This device was removed from the company. Its agents have stopped.');
  assert.equal(notice?.actions, undefined);
});
