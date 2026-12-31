// Stanislaus, 22.12.2026: what the words after "Hey Autark" ask for. The phone hears them and does the deed; its PC reads
// them against the chats, rooms and open tasks this person has (runtime/calls/spoken-command.ts).
// Owns: these shapes and the method. Never: the reading itself, or the wake word (apps/android, WakeWord).

/** What ends a dictation after "Hey Autark", the same for everyone in every language: "… who has not paid yet. Mission complete."
 * How it was chosen: apps/android/hotword/README.md. The phone names it in its own texts (SpokenTurn.END_WORD). */
export const END_WORD = 'mission complete';

/** Where words go that are no call: a chat (an agent, a group) or an open task. `people`: somebody else than the person and
 * their agents is in it, so the phone sends no picture of its screen there (another CEO: tasks/thread.ts othersRead). */
export interface SpokenTo { kind: 'chat' | 'task'; id: string; name: string; chatRef?: string; taskCreatedAt?: number; people?: true }
/** A question back: which of these to call, join or tell (none: nobody was named). `text`: the words it is about, which the
 * phone gives back with the answer. `chatRefs` and `names`: identities and exact labels offered, one per entry of `among`, in the same order. */
export interface SpokenAsk { action: 'call' | 'join' | 'tell'; among: string[]; chatRefs?: string[]; names?: string[]; text?: string }
/** `more`: nothing sure yet, go on listening; `request`: the person is quiet and it is no call – for the agents, once the
 * person says so; `send`: the end word was said; `note`: something to note, to do or to pass on that needs no end word, sent like
 * `send` once the person stays quiet. `to` and `at` (epoch ms, a reminder's moment) come only to a phone that said `places`;
 * without `to` the team's router finds who it is for. A call at the end of a longer dictation brings what was said before it
 * (`text`), so nothing is lost; so does a stop at the end of one that only the model heard, and the phone keeps it as a draft.
 * `done` on a `note` or `more`: whether the person has said all of it; absent when nobody could say. A longer request stays `more` until the
 * end word, and with `done: true` it brings what a `send` would, so the phone can let it go after a short quiet.
 * `hold` comes on what could go out (`send`, `note`, a `more` that is done), and only to a phone that said `locked`: these words do
 * not go by themselves, they wait for the person. Only an app from before the one lock-screen setting says it.
 * `byModel`: the answer to a question back may say more than whom, so the waiting draft keeps its words. */
export type SpokenCommand =
  | { kind: 'moonwalk'; text: string; browser?: true }
  | { kind: 'call' | 'join'; conversationId: string; chatRef?: string; name: string; text?: string; byModel?: true }
  | { kind: 'ask'; action: SpokenAsk['action']; among: { conversationId: string; name: string; chatRef?: string }[]; text?: string; byModel?: true }
  | { kind: 'send' | 'note' | 'request'; text: string; tasks?: true; to?: SpokenTo; at?: number; done?: boolean; hold?: true; byModel?: true }
  | { kind: 'stop'; text?: string }
  | { kind: 'more'; done?: false }
  | { kind: 'more'; done: true; text: string; to?: SpokenTo; at?: number; hold?: true };
/** Whether words in which the phone could not make out its name were said to it. */
export type SpokenMeant = 'yes' | 'no' | 'unsure';
/** The answer to `doubt` has `meant`. Only with a yes is it what the words ask for; else it is `request` with all of them after a `final`, or `more`: nothing in it acts. */
export type SpokenJudged = SpokenCommand & { meant?: SpokenMeant; closing?: true };
/** The answer to `unsure`: whether the words begin with a garbled "Hey Autark". */
export interface SpokenNamed { kind: 'named'; named: boolean }
/** The answer to `after` when the words are not for Autark. */
export interface SpokenOther { kind: 'other' }

declare module '../api/methods.ts' {
  interface Methods {
    /** The words after "Hey Autark" so far (`final`: the person is quiet; `asked`: the question they answer; `places`: this phone can send to a chat or a task).
     * `unsure`: the phone could not find the name in what a recognizer wrote, only something near it. Then nothing else is read: the answer says whether it was the name.
     * `doubt`: it could not make out its name, but somebody speaks. `words` then start where the take does, with what the recognizer made of the name.
     * `called`: it knows its name by the sound, but `words`, which start where the take does, hold only what a recognizer made of it, or have lost it.
     * `locked`: the phone was locked, so anybody may have spoken; only an older app says it, and what it says then gets `hold`.
     * `amid`: somebody is still speaking, so the words are cut off somewhere, and an order may stand in the middle of them.
     * `closingOnly`: deliberate mic dictation. Only a confirmed closing order can act (`closing: true`); `tasks: true` overrides the chosen chat (on wake only with `tasksDestination`). With `draft` the phone has a visible draft, and a send order alone can send that (`text: ''`). On a wake turn (`tasksDestination`, unlocked) only "send to Tasks" alone does: a `note` with `text: ''`, `tasks` and `done`. While a question is open its words come in `text`: the phone's draft does not hold them (a PC takes them out again).
     * `after`: the line the phone said before them, which it listens on after without the name (at most 200 characters). */
    'calls.said': { params: { words: string; final?: boolean; asked?: SpokenAsk; places?: boolean; tasksDestination?: boolean; moonwalk?: boolean; unsure?: boolean; doubt?: boolean; called?: boolean; locked?: boolean; amid?: boolean; closingOnly?: boolean; draft?: boolean; after?: string }; result: SpokenJudged | SpokenNamed | SpokenOther };
  }
}
