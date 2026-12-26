// The setup of the tests about a call in a held chat (stay-mail-call.test.ts, stay-mail-call-once.test.ts): the call's world of
// calls/live-fixture.ts, in it a part of Ava that stays in the chat of the call and works there now. The split service is a
// stand-in on the real stays.ts. Owns no assertion about the product, only that its own start worked.

import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import type { SplitService } from '../../../src/runtime/contracts.ts';
import { UTTERANCE_QUIET_MS } from '../../../src/runtime/calls/live/bridge.ts';
import { beginStay, quietAt, startStay, stayOf, stays } from '../../../src/runtime/splits/stays.ts';
import { VOICE, fakeSession, liveSetup } from '../calls/live-fixture.ts';

export const AVA = 'ag_ava';
export const PART = 'sp_report';

/**
 * A call runs in Ava's chat `call`, and a part of her stays in that chat; its first turn there works now.
 * `stayFirst`: the call begins during that turn. `said`: these words of the person came before the stay; `main`: into a turn of the main part.
 */
export async function heldCall(t: TestContext, options: { stayFirst?: boolean; main?: boolean; said?: string } = {}) {
  const s = liveSetup();
  t.after(() => s.dispatcher.stop());
  const { services, dispatcher } = s;
  const pump = () => { for (const stay of stays(s.db)) if (!quietAt(s.db, stay)) dispatcher.startSplit({ agentId: stay.agentId, splitId: stay.splitId }); };
  services.splits = {
    turnFor: (splitId: string) => stayOf(s.db, splitId) && {
      splitId, groupId: 'sg_1', idx: 1, of: 1, title: 'The report', parentRunId: 'run_parent', parentThread: MAIN_THREAD, parentConversationId: s.call, context: 'brief', firstTurn: false,
    },
    inputFor: (splitId: string) => startStay(services, splitId),
    pump, get: () => undefined, onSplitRunEnd() {}, afterParentTurn() {}, stop: () => 0,
  } as unknown as SplitService;
  const call = () => { s.startCall(); return s.hub.attachVoice('call_1', fakeSession(), VOICE); };
  const early = options.stayFirst ? undefined : call();
  if (options.main) await s.turn(s.call, '@Ava please build it');
  if (options.said) {
    early!.heard(options.said, 'person-mic');
    s.timers.advance(2 * UTTERANCE_QUIET_MS);
    await s.flush();
  }
  beginStay(services, { splitId: PART, agentId: AVA, conversationId: s.call });
  assert.equal(dispatcher.startSplit({ agentId: AVA, splitId: PART }), 'started');
  await s.flush();
  const part = s.executor.last();
  assert.equal(part.request.split?.splitId, PART);
  return { ...s, voice: early ?? call(), part };
}
