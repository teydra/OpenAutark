// Replaying a journaled tool result (tools/journal.ts), as the run journal stores it (runs/journal.ts truncateData):
// - an image-only result keeps no output, so the registry withholds the replay instead of answering an empty success;
// - 101 short text parts are joined into one text part, so no row becomes a bare string and none is lost;
// - a normal short reply keeps its parts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journalResult, cachedResult } from '../../../src/runtime/tools/journal.ts';
import { outputText } from '../../../src/runtime/tools/outputs.ts';
import { truncateData } from '../../../src/runtime/runs/journal.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';

const text = (value: string) => ({ type: 'text' as const, text: value });

function replay(content: ToolOutput['content']): ToolOutput | undefined {
  let row = '';
  const services = {
    secrets: { redact: (value: string) => value },
    runs: { item: (_runId: string, item: { data: unknown }) => { row = JSON.stringify(truncateData(item.data)); return { id: 'row' }; } },
    db: { get: () => ({ data: row }) },
  } as unknown as RuntimeServices;
  journalResult(services, 'run', 'read', '1', 'run:1', { content }, []);
  return cachedResult(services, { id: 'row', run_id: 'run', name: 'read', idem_key: 'run:1:result', kind: 'tool_result' });
}

test('an image-only result is unavailable for replay, never an empty success', () => {
  const picture = replay([{ type: 'image', mime: 'image/png', dataBase64: 'iVBORw0KGgo=' }] as unknown as ToolOutput['content']);
  assert.equal(picture, undefined);
});

test('101 short text parts replay as one text part holding the last row', () => {
  const rows = Array.from({ length: 101 }, (_, index) => text(`row ${index + 1}`));
  const many = replay(rows)!;
  assert.ok(many.content.every((part) => part.type === 'text'));
  assert.ok(outputText(many).includes('row 101'));
});

test('a normal short reply and an empty result keep their shape', () => {
  assert.deepEqual(replay([text('one'), text('two')])!.content, [text('one'), text('two')]);
  assert.deepEqual(replay([])!.content, []);
});
