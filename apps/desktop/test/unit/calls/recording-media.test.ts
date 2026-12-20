// A recording's place among the person's media (src/runtime/calls/recording-media.ts, owner 20.12.2026): the folder under the
// workspace, free names that never overwrite, a copy made again after a restart that is not there twice, and the tags.
// Owns: these assertions only. Never: the recording's way into its chat (recording.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { keepCopy, recordingsFolder } from '../../../src/runtime/calls/recording-media.ts';
import { tempDir } from '../store/helpers.ts';

test('the recordings folder is media/recordings under the workspace, none without one', () => {
  assert.equal(recordingsFolder({ workspace: path.join('C:', 'ws') }), path.join('C:', 'ws', 'media', 'recordings'));
  assert.equal(recordingsFolder({ workspace: ' ' }), undefined);
  assert.equal(recordingsFolder({}), undefined);
  assert.equal(recordingsFolder(undefined), undefined);
});

test('a copy takes the first free name, never overwrites, and the same file again is not kept twice', async () => {
  const temp = tempDir();
  try {
    const folder = path.join(temp.dir, 'media', 'recordings');
    const source = path.join(temp.dir, 'sound.webm');
    writeFileSync(source, Buffer.alloc(100, 1));
    const first = await keepCopy(folder, 'Sales 2026-12-20 10.00.webm', source);
    assert.equal(path.basename(first), 'Sales 2026-12-20 10.00.webm');
    assert.equal(await keepCopy(folder, 'Sales 2026-12-20 10.00.webm', source), first, 'finished again after a restart: the same copy');
    writeFileSync(source, Buffer.alloc(120, 2));
    const second = await keepCopy(folder, 'Sales 2026-12-20 10.00.webm', source);
    assert.equal(path.basename(second), 'Sales 2026-12-20 10.00 2.webm');
    assert.deepEqual(readFileSync(first), Buffer.alloc(100, 1), 'the first one is untouched');
    const notes = await keepCopy(folder, 'Sales 2026-12-20 10.00 transcript.md', Buffer.from('# Sales: transcript\n'));
    assert.equal(readFileSync(notes, 'utf8'), '# Sales: transcript\n');
    assert.equal(readdirSync(folder).length, 3);
  } finally { temp.cleanup(); }
});

test('another recording of the same name and the same size is not taken for the copy that is there', async () => {
  const temp = tempDir();
  try {
    const folder = path.join(temp.dir, 'media', 'recordings');
    const source = path.join(temp.dir, 'sound.webm');
    writeFileSync(source, Buffer.alloc(100, 1));
    const first = await keepCopy(folder, 'Sales 2026-12-20 10.00.webm', source);
    writeFileSync(source, Buffer.alloc(100, 2));
    const second = await keepCopy(folder, 'Sales 2026-12-20 10.00.webm', source);
    assert.equal(path.basename(second), 'Sales 2026-12-20 10.00 2.webm', 'same size, other bytes: a copy of its own');
    assert.deepEqual(readFileSync(first), Buffer.alloc(100, 1));
    assert.equal(await keepCopy(folder, 'Sales 2026-12-20 10.00.webm', source), second, 'and this one again is found under its own name');
    const notes = await keepCopy(folder, 'Sales transcript.md', Buffer.from('# Ann\n'));
    assert.notEqual(await keepCopy(folder, 'Sales transcript.md', Buffer.from('# Ben\n')), notes, 'bytes too');
    assert.equal(await keepCopy(folder, 'Sales transcript.md', Buffer.from('# Ann\n')), notes);
    assert.equal(readdirSync(folder).length, 4);
  } finally { temp.cleanup(); }
});

test('a copy a crash cut short is no file under the real name: the next try writes over its part and leaves none', async () => {
  const temp = tempDir();
  try {
    const folder = path.join(temp.dir, 'media', 'recordings');
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, '.Sales.webm.part'), Buffer.alloc(40, 9)); // what a crash in the middle left
    const source = path.join(temp.dir, 'sound.webm');
    writeFileSync(source, Buffer.alloc(100, 1));
    const kept = await keepCopy(folder, 'Sales.webm', source);
    assert.equal(path.basename(kept), 'Sales.webm', 'the part took no name');
    assert.deepEqual(readFileSync(kept), Buffer.alloc(100, 1));
    assert.equal(await keepCopy(folder, 'Sales transcript.md', Buffer.from('# Ann\n')), path.join(folder, 'Sales transcript.md'));
    assert.deepEqual(readdirSync(folder).sort(), ['Sales transcript.md', 'Sales.webm']);
  } finally { temp.cleanup(); }
});
