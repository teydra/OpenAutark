// How a plugin's folder and tool become a tool's name (plugins/tools.ts), and the hashes over its files (plugins/fingerprint.ts).
// Owns: these assertions only. Never: a file outside its own temporary folder.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { canRun, readCode } from '../../../src/runtime/plugins/fingerprint.ts';
import { pluginToolNames } from '../../../src/runtime/plugins/tools.ts';
import { tempDir } from '../store/helpers.ts';

test('two that become the same: the one written that way keeps the name, the other gets a hash and its author reads why', () => {
  const both = pluginToolNames([{ id: 'My Dice', tools: [{ name: 'roll' }] }, { id: 'my_dice', tools: [{ name: 'roll' }, { name: 'Roll' }] }]);
  assert.equal(both.names.get('my_dice')?.get('roll'), 'plugin.my_dice.roll');
  assert.match(both.names.get('My Dice')?.get('roll') ?? '', /^plugin\.my_dice_[0-9a-f]{6}\.roll$/);
  assert.match(both.names.get('my_dice')?.get('Roll') ?? '', /^plugin\.my_dice\.roll_[0-9a-f]{6}$/);
  assert.match(both.notes.get('My Dice')?.[0] ?? '', /the folder "my_dice" has the same name/);
  assert.match(both.notes.get('my_dice')?.[0] ?? '', /Its tool "Roll" is called/);
});

test('the mark is over every name and byte, the other hash only over what runs', async (t) => {
  const temp = tempDir('wf-mark-');
  t.after(() => temp.cleanup());
  const write = (name: string, text: string): void => {
    mkdirSync(path.dirname(path.join(temp.dir, name)), { recursive: true });
    writeFileSync(path.join(temp.dir, name), text);
  };
  assert.equal(await readCode(temp.dir), undefined);
  assert.equal(await readCode(path.join(temp.dir, 'none')), undefined);
  write('plugin.js', 'export default () => {};');
  assert.equal((await readCode(temp.dir))?.file, 'plugin.js');
  write('plugin.ts', 'export default () => {};');
  const first = (await readCode(temp.dir))!;
  assert.equal(first.file, 'plugin.ts');
  assert.deepEqual(await readCode(temp.dir), first);

  write('list.txt', 'one');
  const text = (await readCode(temp.dir))!;
  assert.notEqual(text.mark, first.mark);
  assert.equal(text.run, first.run);
  write('node_modules/x/index.js', '1');
  const deep = (await readCode(temp.dir))!;
  assert.notEqual(deep.mark, text.mark);
  assert.notEqual(deep.run, text.run);
  assert.notEqual((await readCode(temp.dir, { files: 2, bytes: 1e6 }))?.unsure, undefined);
  assert.deepEqual(['a.ts', 'a.txt', 'a.json', 'lib'].map((name) => canRun([name])), [true, false, true, true]);
});
