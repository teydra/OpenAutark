// A note into one of this agent's parts, whoever writes it: agents.split_tell, and the outbox with words for a chat where a part
// stays (chat-out-stay.ts). A working part reads it at its next step (dispatcher.tell on its lane), any other at its next
// start (SplitService.noteFor, which starts a part that rests at once).
// Owns: this way, and that a note does not get lost when the turn ends without it. Never: words, or who may write to whom.

import type { RuntimeServices } from '../contracts.ts';
// SplitService.noteFor (splits/service.ts) and Dispatcher.tell (dispatch-lanes.ts) are module augmentations there.

/** Gives part `splitId` the note – again when its turn ends without it. When it reads it; undefined: nobody took it. */
export async function notePart(services: Pick<RuntimeServices, 'dispatcher' | 'splits'>, agentId: string, splitId: string, note: string): Promise<string | undefined> {
  const { dispatcher, splits } = services;
  const lane = dispatcher.splitLanes?.(agentId).find((item) => item.splitId === splitId);
  const lost = () => { void notePart(services, agentId, splitId, note); }; // a retry's lane, else its start; an ended part has its result instead
  if (lane && (await dispatcher.tell?.(agentId, lane.runId, note, lost) ?? 'held') !== 'held') return 'it reads it at its next step';
  return splits?.noteFor?.(splitId, note) ? 'it reads it when it starts' : undefined;
}
