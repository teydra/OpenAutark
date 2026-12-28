// Owns: video startup ordering. Never: makes a connection.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offerSight } from '../../../src/ui/chat/call/offer-sight.ts';
import type { LegPeer, LegChannel } from '../../../src/ui/chat/call/leg-peer.ts';
import type { VoiceSight } from '../../../src/ui/chat/call/voice-sight.ts';

for (const order of ['answer first', 'started first', 'superseded']) {
  test('video waits for a current session and an answer: ' + order, () => {
    const channel = {} as LegChannel;
    const used: string[] = [];
    const sender = {};
    const sight = { line: () => sender, use: (track: unknown, answer: string) => {
      assert.equal(track, sender);
      used.push(answer);
    } } as unknown as VoiceSight;
    const answered = offerSight(sight, {} as LegPeer, channel, () => order !== 'superseded');
    const message = (data: string) => channel.onmessage?.(new MessageEvent('message', { data }));
    if (order !== 'started first') answered('answer');
    message('not JSON');
    message('{"type":"turn.created"}');
    assert.deepEqual(used, []);
    message('{"type":"session.started"}');
    if (order === 'started first') {
      assert.deepEqual(used, []);
      answered('answer');
    }
    message('{"type":"session.started"}');
    assert.deepEqual(used, order === 'superseded' ? [] : ['answer']);
  });
}
