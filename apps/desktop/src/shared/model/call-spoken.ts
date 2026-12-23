// Stanislaus, 22.12.2026: what the words after "Hey Autark" ask for. The phone hears them and does the deed; its PC reads
// them against the chats, rooms and open tasks this person has (runtime/calls/spoken-command.ts).
// Owns: these shapes and the method. Never: the reading itself, or the wake word (apps/android, WakeWord).

/** What ends a dictation after "Hey Autark", the same for everyone in every language: "… who has not paid yet. Mission complete."
 * How it was chosen: apps/android/hotword/README.md. The phone names it in its own texts (SpokenTurn.END_WORD). */
export const END_WORD = 'mission complete';

/** Where words go that are no call: a chat (an agent, a group) or an open task. `people`: somebody else than the person and
 * their agents is in it, so a locked phone, which anyone may be talking to, does not send there (another CEO: tasks/thread.ts othersRead). */
export interface SpokenTo { kind: 'chat' | 'task'; id: string; name: string; people?: true }
/** A question back: which of these to call, join or tell (none: nobody was named). `text`: the words it is about, which the
 * phone gives back with the answer. */
export interface SpokenAsk { action: 'call' | 'join' | 'tell'; among: string[]; text?: string }
/** `more`: nothing sure yet, go on listening; `request`: the person is quiet and it is no call – for the agents, once the
 * person says so; `send`: the end word was said; `note`: something to note, to do or to pass on that needs no end word, sent like
 * `send` once the person stays quiet. `to` and `at` (epoch ms, a reminder's moment) come only to a phone that said `places`;
 * without `to` the team's router finds who it is for. A call at the end of a longer dictation brings what was said before it
 * (`text`), so nothing is lost; so does a stop at the end of one that only the model heard, and the phone keeps it as a draft. */
export type SpokenCommand =
  | { kind: 'call' | 'join'; conversationId: string; name: string; text?: string }
  | { kind: 'ask'; action: SpokenAsk['action']; among: { conversationId: string; name: string }[]; text?: string }
  | { kind: 'send' | 'note' | 'request'; text: string; to?: SpokenTo; at?: number }
  | { kind: 'stop'; text?: string }
  | { kind: 'more' };
/** The answer to `unsure`: whether the words begin with a garbled "Hey Autark". */
export interface SpokenNamed { kind: 'named'; named: boolean }
/** The answer to `after` when the words are not for Autark. */
export interface SpokenOther { kind: 'other' }

declare module '../api/methods.ts' {
  interface Methods {
    /** The words after "Hey Autark" so far (`final`: the person is quiet; `asked`: the question they answer; `places`: this phone can send to a chat or a task).
     * `unsure`: the phone could not find the name in what a recognizer wrote, only something near it. Then nothing else is read: the answer says whether it was the name.
     * `after`: the line the phone said before them, which it listens on after without the name (at most 200 characters). */
    'calls.said': { params: { words: string; final?: boolean; asked?: SpokenAsk; places?: boolean; unsure?: boolean; after?: string }; result: SpokenCommand | SpokenNamed | SpokenOther };
  }
}
