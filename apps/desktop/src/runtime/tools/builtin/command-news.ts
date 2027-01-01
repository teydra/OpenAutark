// What whoever started a command hears of it while it still runs (2.1.204, 23.12.2026), and in which words:
// - quiet: it shows no sign of work (agents/quiet-commands.ts). A call that waits on it answers with that at once. Else a
//   background command's word goes the way its end goes (background.ts), and a held one's waits for the next call about it.
// - went: the usual time limit, which nobody chose, came while it still worked, so it goes on. That ends no wait: the
//   answer of a call that waits now says it.
// Owns: who of those hears a word, the words, and the note of a command its time limit ended. Never: decides that a command is
// quiet, or ends one.

import { QUIET_MS, type Silence } from '../../agents/quiet-commands.ts';
import type { ToolOutput } from '../types.ts';

/** `went`: the usual limit it passed, and the one that ends it now, both in seconds from the same start. */
export type Word = { quiet: Silence } | { went: { after: number; most: number } };

export class News {
  /** Set once it is a background command: takes a word no call waits for. */
  taker?: (word: Word) => void;
  /** Of a command that has fallen silent: its last line, masked, when no line break ended it – most questions. Its log has whole lines only. */
  open: () => string = () => '';
  private unread: Word[] = [];
  private readonly hearing = new Set<(word: Word) => void>();

  say(word: Word): void {
    if ('quiet' in word && this.hearing.size) for (const hear of [...this.hearing]) hear(word);
    else if (this.taker && !this.hearing.size) this.taker(word);
    else this.unread.push(word);
  }

  /** It works again: that it was quiet need not be said any more. */
  again(): void { this.unread = this.unread.filter((word) => !('quiet' in word)); }

  /** The words nobody has read yet; they are read then. */
  take(): Word[] {
    const words = this.unread;
    this.unread = [];
    return words;
  }

  /** The end of its command, for `ms` at most. Word that it is quiet ends the wait early; `words` is all there is to say then. */
  async wait(done: Promise<ToolOutput>, ms: number, signal?: AbortSignal): Promise<{ end?: ToolOutput | 'aborted'; words: Word[] }> {
    let hear: (word: Word) => void = () => {};
    const heard = new Promise<{ words: Word[] }>((resolve) => {
      hear = (word) => resolve({ words: [word] });
      if (this.unread.some((word) => 'quiet' in word)) resolve({ words: [] }); // not read yet; an end that is there already comes first
    });
    this.hearing.add(hear);
    try {
      const came = await within(Promise.race([done, heard]), ms, signal);
      if (came && came !== 'aborted' && 'words' in came) return { words: [...this.take(), ...came.words] };
      return came ? { end: came, words: [] } : { words: this.take() };
    } finally { this.hearing.delete(hear); }
  }
}

/** The promise's value, or undefined after ms, or 'aborted' when the signal ends the wait first. */
export async function within<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | undefined | 'aborted'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort = () => {};
  try {
    return await Promise.race([promise, new Promise<undefined | 'aborted'>((resolve) => {
      timer = setTimeout(() => resolve(undefined), ms);
      onAbort = () => resolve('aborted');
      if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
    })]);
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}

const minutes = (ms: number): string => `${Math.max(1, Math.floor(ms / 60_000))} min`;

/** A sentence or more that follows the name of the command: "… shows no sign of work: …". */
export function wordText(word: Word): string {
  if ('went' in word) return `still worked when its usual time limit of ${word.went.after} s came. Nobody had chosen that limit, so it goes on, up to ${word.went.most} s at most.`;
  const { ms, processes, data } = word.quiet;
  return `shows no sign of work: for ${minutes(ms)} no output, next to no processor time${data ? ', next to no data read, written or sent' : ''} and no new process (${processes === 1 ? 'its one process was' : `all its ${processes} processes were`} looked at). Nothing was stopped. It may hang: on a question it asks, a lock, a connection that is gone. If it asks something, nobody answers it here: I stop it and run it again so that it asks nothing, with a flag such as -y or its input given. Leaving it is right for a server, a watcher or a place in a line, and when its work runs where this PC cannot see it (WSL, SSH, a container). This is the only word of it until it ends, or works again and then falls silent for twice as long.`;
}

/** Where a command runs whose agent sits elsewhere, and the argument that leads a call there. */
export const AWAY = { pc: { where: 'on that PC', arg: 'device' }, company: { where: 'in that company', arg: 'company' } } as const;

/** When its limit ends a command a call waits on, in the question of command.ts. `most`: nobody chose that limit, so it goes on while it works. */
export function limitText(left: number, most: number | undefined, from?: keyof typeof AWAY): string {
  const ends = most === undefined ? `Its time limit ends it in ${left} s` : `Its time limit comes in ${left} s; if it still works then, it goes on, up to ${most} s in all`;
  if (from) return `${ends}. It runs ${AWAY[from].where}: wait and stop go there with the same ${AWAY[from].arg}.`;
  return `${ends}${most === undefined ? '; so does the end of my turn' : '. The end of my turn ends it'}. In the background it outlasts both.`;
}

/** What the result says when the limit ended the command (B-072: the app stopped it, nobody declined it). `quiet`: the usual
 *  limit, and it showed no sign of work – one that did would have gone on. */
export function commandCapNote(seconds: number, longer: string, quiet: boolean): string {
  return `The app stopped the command after its time limit of ${seconds} s${quiet ? `, because it had shown no sign of work for ${minutes(QUIET_MS)},` : ''} and ended its process tree – nobody declined it. What it did until then stays done: I check that before running it again. A longer job: ${longer}.`;
}
