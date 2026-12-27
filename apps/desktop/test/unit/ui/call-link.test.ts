// Link down (Konrad 03.12.2026, S9: the card said "Listening · 3:12" for a call the PC had ended): the call cards' link signal
// (ui/chat/call/call-link.ts) follows the page's socket at once – no grace – and the two cards read it, so what they say
// changes with it. The words themselves are pinned in call-card.test.ts.
// Owns: these assertions only. Never: a DOM, a socket or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callLinkLost } from '../../../src/ui/chat/call/call-link.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

test('the call cards\' link signal flips with the socket, with no grace', () => {
  rpc.status.value = 'open';
  assert.equal(callLinkLost.value, false);
  rpc.status.value = 'closed';
  assert.equal(callLinkLost.value, true, 'closed: lost at once');
  rpc.status.value = 'connecting';
  assert.equal(callLinkLost.value, true, 'still lost while it reconnects – the PC\'s state of the call is not known yet');
  rpc.status.value = 'open';
  assert.equal(callLinkLost.value, false, 'back: the sync brings the PC\'s state, the cards read it again');
});

test('both cards read the signal and neither writes an end of its own', () => {
  const read = (name: string) => readFileSync(new URL(`../../../src/ui/chat/call/${name}`, import.meta.url), 'utf8');
  const card = read('CallCard.tsx');
  const row = read('CallTranscript.tsx');
  assert.match(card, /callLinkLost\.value/);
  assert.match(card, /lost \? 'lost' : callPhaseOf\(/, 'the card shows the lost phase over any other');
  assert.match(card, /useLevels\(card, realtime && !lost/, 'the ring stops moving');
  assert.match(row, /const lost = callLost\(call\.id, call, now\)/, 'the item asks call-away.ts: this link, or the call\'s own PC (its cases: call-ended-page.test.ts)');
  assert.match(read('call-away.ts'), /if \(callLinkLost\.value\) return true;/, 'a link that is down counts at once, before the list is asked');
  assert.match(row, /itemHead\(call, now, lost\)/);
  for (const source of [card, row, read('call-card-model.ts'), read('call-link.ts'), read('call-away.ts')]) assert.doesNotMatch(source, /endedAt\s*=[^=]|calls\.end/, 'a lost link ends no call here – the PC writes endedAt');
});
