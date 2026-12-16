// Editing the marked parts of a file (media.segments): a rejected edit leaves the note as it was, and removing a part takes
// that one line only.
// Owns: these assertions. Never: a model or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { mediaSegmentTools } from '../../../src/runtime/tools/builtin/media-segments.ts';
import { str } from './fixtures.ts';
import { mediaSetup } from './setup.ts';

async function marked(run: (segments: (args: Record<string, unknown>) => Promise<{ failed: boolean; marksFile: string }>) => Promise<void>) {
  const { h, temp, chat, put, attach } = mediaSetup();
  try {
    Object.assign(h.services, { paths: { ...h.services.paths, data: temp.dir } });
    const file = await put(str('a clip'), 'clip.mp4', 'video/mp4');
    attach(chat.id, file);
    const ctx = { services: h.services, agent: { id: 'ag_ada', name: 'Ada' } } as never;
    await run(async (args) => {
      const out = await mediaSegmentTools[0].run({ fileId: file.id, ...args } as never, ctx) as { isError?: boolean; content: Array<{ text: string }> };
      return { failed: !!out.isError, marksFile: out.isError ? '' : (JSON.parse(out.content[0].text) as { marksFile: string }).marksFile };
    });
  } finally { temp.cleanup(); }
}

test('media.segments: a rejected replacement leaves the old mark', () => marked(async (segments) => {
  const { marksFile } = await segments({ text: 'Quote', start: '1', end: '2' });
  const before = readFileSync(marksFile, 'utf8');
  const unchanged = (why: string) => assert.equal(readFileSync(marksFile, 'utf8'), before, why);
  const replace = (args: Record<string, unknown>) => segments({ remove: 1, text: 'Replacement', ...args });

  assert.equal((await replace({ start: '2', end: '1' })).failed, true);
  unchanged('reversed range');
  assert.equal((await replace({ start: '2' })).failed, true);
  unchanged('half a span');
  assert.equal((await replace({})).failed, true);
  unchanged('neither span nor region');
  await assert.rejects(replace({ start: 'soon', end: '2' }), /time code/);
  unchanged('bad time code');
  await assert.rejects(replace({ region: { x: 10, y: 10, width: 5, height: 5 } }), /size of this file/);
  unchanged('pixels of a file of unknown size');

  assert.equal((await replace({ start: '3', end: '4' })).failed, false);
  assert.equal(readFileSync(marksFile, 'utf8'), before.replace('0:01.0–0:02.0 Quote', '0:03.0–0:04.0 Replacement'), 'a good replacement still replaces');
}));

test('media.segments: removing one of two equal marks takes that one only', () => marked(async (segments) => {
  const { marksFile } = await segments({ text: 'Quote', start: '1', end: '2' });
  const mark = '- 0:01.0–0:02.0 Quote';
  const head = readFileSync(marksFile, 'utf8').replace(`${mark}\n`, '');
  const note = `${head}${mark}\nSaid again later.\n${mark}\n`;

  writeFileSync(marksFile, note);
  await segments({ remove: 2 });
  assert.equal(readFileSync(marksFile, 'utf8'), `${head}${mark}\nSaid again later.\n`);

  writeFileSync(marksFile, note);
  await segments({ remove: 1 });
  assert.equal(readFileSync(marksFile, 'utf8'), `${head}Said again later.\n${mark}\n`);
}));
