// How a plugin's folder and tool become a tool's name (plugins/tools.ts), and the hashes over its files (plugins/fingerprint.ts).
// Owns: these assertions only. Never: a file outside its own temporary folder.

import assert from 'node:assert/strict';
import { linkSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { canRun, changedFile, readCode } from '../../../src/runtime/plugins/fingerprint.ts';
import { pluginToolNames } from '../../../src/runtime/plugins/tools.ts';
import { tempDir } from '../store/helpers.ts';

const named = (...plugins: Array<[string, ...string[]]>): Record<string, string[]> => {
  const { names } = pluginToolNames(plugins.map(([id, ...tools]) => ({ id, tools: tools.map((name) => ({ name })) })));
  return Object.fromEntries([...names].map(([id, of]) => [id, [...of.values()]]));
};

test('any folder name gives a tool name', () => {
  assert.deepEqual(named(['my dice', 'roll'], ['Größe', 'Läuft'], ['time-left', 'howLong']), {
    'my dice': ['plugin.my_dice.roll'], 'Größe': ['plugin.grosse.lauft'], 'time-left': ['plugin.time_left.how_long'],
  });
  for (const [name] of Object.values(named(['天気', '予報'], ['a very long name of a folder that never ends', 'and a tool with a name that is as long as that']))) {
    assert.match(name, /^plugin\.[a-z0-9_]+\.[a-z0-9_]+$/);
    assert.equal(name.length <= 44, true, name);
  }
});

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

test('a file with a second name on the disk makes the folder unsure, and the reason says which file and what to do', async (t) => {
  const temp = tempDir('wf-links-');
  t.after(() => temp.cleanup());
  const folder = path.join(temp.dir, 'dice');
  const store = path.join(temp.dir, 'store.js');
  writeFileSync(store, '1');
  mkdirSync(folder);
  writeFileSync(path.join(folder, 'plugin.ts'), 'export default () => {};');
  assert.equal((await readCode(folder))?.unsure, undefined);
  for (const [name, cure] of [
    ['lib/roll.js', /^lib\/roll\.js has a second name .* Put a copy of the file in its place\.$/],
    ['node_modules/x/index.js', /^node_modules\/x\/index\.js has a second name .* Delete node_modules and install with npm\.$/],
    ['lib/.git/objects/ab/cd', /^lib\/\.git\/objects\/ab\/cd has a second name .* Delete lib\/\.git, or clone with --no-hardlinks\.$/],
  ] as const) {
    const at = path.join(folder, name);
    mkdirSync(path.dirname(at), { recursive: true });
    linkSync(store, at);
    assert.match((await readCode(folder))?.unsure ?? 'nothing', cure);
    rmSync(at);
    writeFileSync(at, '1'); // the copy
    assert.equal((await readCode(folder))?.unsure, undefined);
    rmSync(at);
  }
});

test('which file changed between two looks: one that runs before any other, and how', async (t) => {
  const temp = tempDir('wf-changed-');
  t.after(() => temp.cleanup());
  const write = (name: string, text: string): void => writeFileSync(path.join(temp.dir, name), text);
  write('plugin.ts', "import list from './list.json' with { type: 'json' };\nexport default () => list;");
  write('list.json', '[]');
  write('data.json', '1');
  const first = (await readCode(temp.dir))!;
  assert.equal(changedFile(first, first), undefined);
  write('data.json', '2');
  assert.deepEqual(changedFile(first, (await readCode(temp.dir))!), { name: 'data.json', how: 'changed', runs: false });
  write('list.json', '[1]');
  assert.deepEqual(changedFile(first, (await readCode(temp.dir))!), { name: 'list.json', how: 'changed', runs: true });
  write('list.json', '[]');
  write('data.json', '1');
  write('a.log', 'x');
  const more = (await readCode(temp.dir))!;
  assert.deepEqual(changedFile(first, more), { name: 'a.log', how: 'is new', runs: false });
  assert.deepEqual(changedFile(more, first), { name: 'a.log', how: 'is gone', runs: false });
  assert.equal(changedFile(undefined, first), undefined);
});
