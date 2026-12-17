// Round 55 E + H. E: quiet hours accept only two clock strings, so the notification check never meets another shape.
// H: an empty settings.json (an interrupted save) is an unusable file – the values and the file stay; an explicit {} is the reset.
// Owns: these two rules only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { inQuietHours } from '../../../src/runtime/notify/service.ts';
import { aiOf } from '../../../src/shared/model/system.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { clock, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'UTC' };
const store = (dataDir: string) => new SettingsStore({ bus: recordingBus().bus, clock: clock(), env, dataDir });
const refused = (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request';

test('E: quiet hours need two clock strings; whatever is accepted, the notification check can read', (t) => {
  const temp = tempDir('wf-quiet-');
  t.after(temp.cleanup);
  const settings = store(temp.dir);
  for (const quietHours of [{ from: ['22:00'], to: '07:00' }, { from: '22:00', to: ['07:00'] }, { from: '22:00', to: 7 }, { from: '22:00', to: '7:00' }, { from: '22:00', to: null }, { from: '22:00' }]) {
    assert.throws(() => settings.update({ notifications: { quietHours } } as never), refused, JSON.stringify(quietHours));
  }
  assert.equal(settings.get().notifications.quietHours, undefined, 'a refused value is not stored');
  const quiet = settings.update({ notifications: { quietHours: { from: '22:00', to: '07:00' } } }).notifications.quietHours;
  assert.equal(inQuietHours(0, 'UTC', quiet), true, 'midnight is inside 22:00–07:00');
});

test('H: an empty settings.json keeps the values and the file; an explicit {} is the deliberate reset', (t) => {
  const temp = tempDir('wf-blank-');
  t.after(temp.cleanup);
  const file = path.join(temp.dir, 'settings.json');
  const settings = store(temp.dir);
  settings.update({ ai: { taskSpendUsd: 20 } });
  for (const blank of ['', '  \n', '// only a comment\n']) {
    writeFileSync(file, blank);
    settings.fromDisk();
    assert.equal(aiOf(settings.get()).taskSpendUsd, 20, `limit kept for ${JSON.stringify(blank)}`);
    assert.equal(readFileSync(file, 'utf8'), blank, 'the file is left as it was');
    assert.ok(settings.notice(), 'a notice says the file cannot be used');
  }
  writeFileSync(file, '{}');
  settings.fromDisk();
  assert.notEqual(aiOf(settings.get()).taskSpendUsd, 20, 'an explicit {} resets to the defaults');
  assert.equal(settings.notice(), undefined);
});
