// The notice that a new device asks to join (My ID, 24.12.2026). It stands on every own PC that holds the request, whichever
// company is open there, and goes on all of them once the request is over: answered on any of them, withdrawn or expired. A tap
// opens the request in the window that speaks for the key (main/host-services.ts), and that is the window it comes from.
// The windows of this PC's other companies cannot answer. They read in the notes that somebody asks, and show whose window it is.
// Owns: its words, taking it back, that one line of the notes. Never: the two digits, a word the new device wrote, when it rings
// (join/desk.ts).

import { MY_ID_TAG, type MyDeviceKind } from '../../shared/model/my-id.ts';
import type { Host } from '../host.ts';
import type { DeskState } from './join/desk.ts';
import type { Notes } from './notes.ts';

const TITLE: Record<MyDeviceKind, string> = { pc: 'A new PC wants to join', phone: 'A new phone wants to join' };

export class Notice {
  readonly #notes: Notes;
  readonly #host: Pick<Host, 'notify' | 'unnotify'> | undefined;
  #stands = false;
  /** What the notes say at the moment. */
  #said: string | undefined;

  constructor(notes: Notes, host?: Pick<Host, 'notify' | 'unnotify'>) { this.#notes = notes; this.#host = host; }

  ring(kind: MyDeviceKind): void {
    this.#stands = true;
    void this.#host?.notify({ title: TITLE[kind], body: '', tag: MY_ID_TAG }).catch(() => false);
  }

  /** After every change at the desk. A request that does not ring is not told to the other windows either. */
  look(state: DeskState | undefined): void {
    if (!state && this.#stands) {
      this.#stands = false;
      void this.#host?.unnotify?.(MY_ID_TAG).catch(() => {});
    }
    const asking = state && !state.quiet ? { count: state.count, kind: state.kind, until: state.until } : undefined;
    const said = asking && JSON.stringify(asking);
    if (said === this.#said) return;
    this.#said = said;
    // One name: the end of a request also overtakes a line that was never written.
    this.#notes.change((kept) => { if (asking) kept.asking = asking; else delete kept.asking; }, 'asking');
  }
}
