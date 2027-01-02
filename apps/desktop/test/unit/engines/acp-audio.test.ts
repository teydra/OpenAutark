// B-058 T6 (G7): ACP agents that declare the `audio` prompt capability get recordings as ACP audio blocks
// { type: 'audio', mimeType, data } (agentclientprotocol.com/protocol/content); others keep the file link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptBlocks } from '../../../src/runtime/engines/acp/turn.ts';
import type { TurnInputItem } from '../../../src/runtime/engines/types.ts';

test('promptBlocks: audio blocks when declared, the link otherwise; unreadable or too large recordings degrade', async () => {
  const bytes = Buffer.from('RIFF....WAVEfmt ');
  const item: TurnInputItem = { type: 'audio', path: 'C:/blobs/take.wav', name: 'take.wav', mime: 'audio/wav', text: 'Listen closely.' };
  const read = async () => bytes;
  assert.deepEqual(await promptBlocks([item], true, undefined, read, true), [
    { type: 'audio', mimeType: 'audio/wav', data: bytes.toString('base64') },
    { type: 'text', text: 'Listen closely.' },
  ]);
  const plain: TurnInputItem = { ...item, text: undefined };
  const [link] = await promptBlocks([plain], true, undefined, read);
  assert.equal(link.type, 'resource_link');
  assert.deepEqual(await promptBlocks([plain], true, undefined, async () => { throw new Error('gone'); }, true), [{ type: 'text', text: '[audio unavailable: take.wav]' }]);
  const [large] = await promptBlocks([plain], true, undefined, async () => new Uint8Array(20 * 1024 * 1024 + 1), true);
  assert.equal(large.type, 'resource_link', 'over 20 MB: the file link (Gemini CLI reads at most 20 MB per file)');
});

test('2.1.84 review: a recording whose sound does not go – unreadable, a link, an agent without audio – brings its full words', async () => {
  const words = '(recording 1, #4: its sound did not come along – what was said:)\nRuf bitte den Vermieter an';
  const item: TurnInputItem = { type: 'audio', path: 'C:/blobs/take.wav', name: 'take.wav', mime: 'audio/wav', text: '(recording 1, #4: the voice message itself)', instead: words };
  assert.deepEqual(await promptBlocks([item], true, undefined, async () => { throw new Error('gone'); }, true), [{ type: 'text', text: '[audio unavailable: take.wav]' }, { type: 'text', text: words }]);
  const big = await promptBlocks([item], true, undefined, async () => new Uint8Array(20 * 1024 * 1024 + 1), true);
  assert.deepEqual(big.map((block) => block.type), ['resource_link', 'text']);
  assert.equal((big[1] as { text: string }).text, words);
  assert.deepEqual(await promptBlocks([item], true, undefined, async () => Buffer.from('RIFF')), [{ type: 'text', text: `[file: take.wav (audio/wav) at C:/blobs/take.wav]\n${words}` }], 'an agent that declares no audio');
  const heard = await promptBlocks([item], true, undefined, async () => Buffer.from('RIFF'), true);
  assert.deepEqual(heard.map((block) => block.type), ['audio', 'text']);
  assert.equal((heard[1] as { text: string }).text, '(recording 1, #4: the voice message itself)', 'sent as sound: the note, never the words');
});
