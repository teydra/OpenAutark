// Whose turn it is to start a voice on this device. A start takes seconds – the PC opens the call, an answered ring is asked
// again, the microphone opens – and nothing is shown of it yet; a hang-up or a newer start meanwhile makes it an old one, and
// its late answer must open no voice any more. One start counts at a time: the one tapped last.
// Owns: that turn. Never: a call, a voice or a microphone (call-start.ts, realtime-call.ts ask here and do the rest).

let turn = 0;
/** The chat whose start is on its way now (null: none). */
let starting: string | null = null;

/** Runs a start of `conversationId` from its tap; `still` says whether it counts: nobody hung up and no newer start came. */
export async function inTurn<T>(conversationId: string, run: (still: () => boolean) => Promise<T>): Promise<T> {
  const mine = ++turn;
  starting = conversationId;
  try { return await run(() => turn === mine); } finally { if (turn === mine) starting = null; }
}

/** Whether the start that asks now still counts later, for a step inside it. */
export function sameTurn(): () => boolean {
  const mine = turn;
  return () => turn === mine;
}

/** A start of this chat is on its way. */
export function startsNow(conversationId: string): boolean { return starting === conversationId; }

/** A hang-up: the start on its way in `conversationId` – without one, in any chat – no longer counts. */
export function cancelStart(conversationId?: string): void {
  if (conversationId !== undefined && conversationId !== starting) return;
  turn++;
  starting = null;
}
