// Round 52: what a mode file on disk says is what the library runs – also after a restore that keeps
// its old time, and for keys that YAML would read as something else than text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ManualClock } from '../fakes.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';

function rig() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-mode-files-'));
  const clock = new ManualClock();
  const library = () => new ModeLibrary({ resources: path.join(root, 'resources'), data: path.join(root, 'data'), clock });
  const file = (key: string) => path.join(root, 'data', 'modes', `${key}.md`);
  return { clock, library, file, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('a restored file that keeps its old time and size is read again', async () => {
  const f = rig();
  try {
    const modes = f.library();
    modes.save({ key: 'price', description: 'Client work', instructions: 'Use EUR.' });
    const stamp = new Date('2026-10-10T12:00:00Z');
    utimesSync(f.file('price'), stamp, stamp);
    f.clock.advance(3001);
    assert.equal(modes.get('price').instructions, 'Use EUR.');
    await sleep(50); // the file system's change time ticks in milliseconds
    writeFileSync(f.file('price'), readFileSync(f.file('price'), 'utf8').replace('EUR', 'USD'));
    utimesSync(f.file('price'), stamp, stamp);
    f.clock.advance(3001);
    assert.equal(modes.get('price').instructions, 'Use USD.');
  } finally { f.cleanup(); }
});

test('a key that looks like a number, a boolean or null is saved and read back as written', () => {
  const f = rig();
  try {
    for (const key of ['007', 'true', 'null']) {
      assert.equal(f.library().save({ key, description: 'Client work', instructions: 'Use EUR.' }).mode.key, key);
      assert.equal(f.library().get(key).key, key);
    }
  } finally { f.cleanup(); }
});
