// Stanislaus, 22.12.2026: what the words after "Hey Autark" ask for. The phone hears them and does the deed; its PC reads
// them against the chats and rooms this person has (runtime/calls/spoken-command.ts).
// Owns: these shapes and the method. Never: the reading itself, or the wake word (apps/android, WakeWord).

/** What ends a dictation after "Hey Autark", the same for everyone in every language: "… who has not paid yet. Mission complete."
 * How it was chosen: apps/android/hotword/README.md. The phone names it in its own texts (SpokenTurn.END_WORD). */
export const END_WORD = 'mission complete';

/** A question back: which of these to call or join (none: nobody was named). */
export interface SpokenAsk { action: 'call' | 'join'; among: string[] }
/** `more`: nothing sure yet, go on listening; `request`: the person is quiet and it is no call – for the agents, once the
 * person says so; `send`: the end word was said; `note`: a thought to note, sent like it once the person stays quiet. A call at the end of a longer dictation brings what was said before it (`text`), so nothing is lost. */
export type SpokenCommand =
  | { kind: 'call' | 'join'; conversationId: string; name: string; text?: string }
  | { kind: 'ask'; action: 'call' | 'join'; among: { conversationId: string; name: string }[] }
  | { kind: 'send' | 'note' | 'request'; text: string }
  | { kind: 'stop' | 'more' };

declare module '../api/methods.ts' {
  interface Methods {
    /** The words after "Hey Autark" so far (`final`: the person is quiet; `asked`: the question they answer). */
    'calls.said': { params: { words: string; final?: boolean; asked?: SpokenAsk }; result: SpokenCommand };
  }
}
