// Round 50 D and F: a marked span shorter than a tenth of a second keeps its times (note, listing, reference),
// and a transcript longer than one media.transcribe answer is read to its last word.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { mediaTools } from '../../../src/runtime/tools/builtin/media.ts';
import { validate } from '../../../src/runtime/tools/validate.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { storeHearing } from '../../../src/runtime/voice/hear-file.ts';
import { Transcriber } from '../../../src/runtime/voice/transcribe.ts';
import { parseMediaRef } from '../../../src/shared/text/media-ref.ts';
import { mp4 } from './fixtures.ts';
import { mediaSetup } from './setup.ts';

async function video(durationMs: number) {
  const t = mediaSetup();
  t.h.services.paths = { ...t.h.services.paths, data: t.temp.dir };
  t.h.services.stt = new Transcriber({ services: () => t.h.services });
  const file = await t.put(mp4({ durationMs, video: { width: 640, height: 480 } }), 'meeting.mp4', 'video/mp4');
  t.attach(t.chat.id, file);
  const ctx: ToolContext = { agent: t.h.org.require('ag_ada'), runId: 'run_1', conversationId: t.chat.id, mode: 'general', services: t.h.services, signal: new AbortController().signal, status() {} };
  const run = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const tool = mediaTools.find((entry) => entry.name === `media.${name}`)!;
    assert.deepEqual(validate(args, tool.inputSchema), []);
    const out = await tool.run(args, ctx);
    assert.equal(out.isError, undefined, JSON.stringify(out.content));
    return out.structured as T;
  };
  return { ...t, fileId: file.id, run };
}

interface Part { span?: string; start?: number; end?: number; ref: string }
interface Parts { marksFile: string; parts: Part[] }

test('media.segments: a span inside one tenth of a second keeps its start and end', async () => {
  const t = await video(45_000);
  try {
    const marked = await t.run<Parts>('segments', { fileId: t.fileId, text: 'Blink', start: '1.005', end: '1.045' });
    await t.run('segments', { fileId: t.fileId, text: 'Laugh', start: '12', end: '18' });
    // A note written before, or by hand, in tenths.
    writeFileSync(marked.marksFile, `${readFileSync(marked.marksFile, 'utf8')}- 0:20.5–0:21.0 Old\n`);
    const [blink, laugh, old] = (await t.run<Parts>('segments', { fileId: t.fileId })).parts;

    assert.deepEqual([blink.span, blink.start, blink.end], ['0:01.005–0:01.045', 1.005, 1.045]);
    assert.deepEqual(parseMediaRef(blink.ref), { fileId: t.fileId, startMs: 1005, endMs: 1045 });
    assert.equal(laugh.span, '0:12.0–0:18.0', 'exact tenths read as before');
    assert.deepEqual([old.start, old.end], [20.5, 21]);
    assert.match(readFileSync(marked.marksFile, 'utf8'), /^- 0:01\.005–0:01\.045 Blink$/m);
  } finally {
    t.temp.cleanup();
  }
});

interface Transcribed { transcript: string; truncated?: boolean; next?: number; characters?: number }

test('media.transcribe: a long transcript is read on from where the answer ended, to its last word', async () => {
  const t = await video(3_600_000);
  try {
    const said = `${'Discussion. '.repeat(3500)}Vote.`; // 42,005 characters: three answers
    storeHearing(t.h.services, t.fileId, said);

    const heard = await t.run<{ transcript: string; transcriptNote: string }>('listen', { fileId: t.fileId, question: 'What was decided?' });
    // no span was asked, so the text is the whole recording's (part #2's E fix adds that half)
    assert.equal(heard.transcriptNote, `The first 4000 of ${said.length} characters; media.transcribe with from: 4000 reads on. It is the whole recording's, without times.`);

    let part = await t.run<Transcribed>('transcribe', { fileId: t.fileId, from: 4000 });
    let read = heard.transcript.slice(0, 4000) + part.transcript;
    assert.deepEqual([part.truncated, part.next, part.characters], [true, 24_000, said.length]);
    while (part.next !== undefined) {
      part = await t.run<Transcribed>('transcribe', { fileId: t.fileId, from: part.next });
      read += part.transcript;
    }
    assert.equal(part.truncated, undefined);
    assert.equal(read, said);
  } finally {
    t.temp.cleanup();
  }
});
