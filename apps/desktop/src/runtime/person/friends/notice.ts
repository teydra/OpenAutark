// The PC's own notices for friends (29.12.2026): a new line, a call, somebody who asks. They come from the window that speaks for My
// ID; while that window is in front the system only gives a sound (main/host-services.ts). A click brings it up and opens the chat.
// - Whoever asks to be a friend is a stranger: the notice says that somebody asks, never a word of theirs.
// Owns: these words and taking them back. Never: when it rings (calls.ts, asked.ts), what the page shows then.

import type { Host } from '../../host.ts';
import { hashOf } from './store.ts';

const ASKS = 'friend-asks';
const lineTag = (friend: string): string => `friend:${hashOf(friend)}`;
const callTag = (friend: string): string => `friend-call:${hashOf(friend)}`;
/** What fits into the system's notice. */
const cut = (text: string, most: number): string => { const all = [...text]; return all.length > most ? `${all.slice(0, most - 1).join('')}…` : text; };

export class FriendNotice {
  readonly #host: Pick<Host, 'notify' | 'unnotify'> | undefined;
  readonly #show: (friend?: string) => void;
  #asks = false;
  constructor(host: Pick<Host, 'notify' | 'unnotify'> | undefined, show: (friend?: string) => void) { this.#host = host; this.#show = show; }

  line({ id, name }: { id: string; name: string }, text: string): void { this.#tell({ title: cut(name, 60), body: cut(text, 200), tag: lineTag(id) }, id); }
  /** The chat was opened. */
  read(friend: string): void { this.#back(lineTag(friend)); }

  rings({ id, name }: { id: string; name: string }): void { this.#tell({ title: cut(name, 60), body: 'is calling you', tag: callTag(id) }, id); }
  quiet({ id, name }: { id: string; name: string }, missed: boolean): void {
    this.#back(callTag(id));
    if (missed) this.#tell({ title: cut(name, 60), body: 'Missed call', silent: true, tag: lineTag(id) }, id);
  }

  asks(): void {
    this.#asks = true;
    this.#tell({ title: 'Somebody wants to be your friend', body: '', tag: ASKS });
  }
  /** After every change: nobody asks any more. */
  asksOver(): void {
    if (!this.#asks) return;
    this.#asks = false;
    this.#back(ASKS);
  }

  #tell(notice: { title: string; body: string; silent?: boolean; tag: string }, friend?: string): void {
    void this.#host?.notify(notice).then((clicked) => { if (clicked) this.#show(friend); }, () => {});
  }
  #back(tag: string): void { void this.#host?.unnotify?.(tag).catch(() => {}); }
}
