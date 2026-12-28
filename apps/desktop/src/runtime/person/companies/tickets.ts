// The speaking process holds the actual ask. A local call with a folder name is not evidence of a tap.
// Owns: a ticket for one company, once. Never: transports a key or a grant over the person's line.

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import type { Request } from '../../remote/give-load.ts';

export const denied = (): never => { throw new WorkforceError('forbidden', 'That company request is not current.'); };

interface Held<T> { folder: string; value: T; current(): boolean }

export class Tickets<T = Request> {
  readonly #open = new Map<string, Held<T>>();

  keep(folder: string, value: T, current: () => boolean): string {
    const ticket = randomBytes(32).toString('hex');
    this.#open.set(ticket, { folder, value, current });
    return ticket;
  }

  /** A successful reply must follow a successful hand-off. Forgetting, closing and a failed take do not count. */
  offer(folder: string, value: T, current: () => boolean): { ticket: string; taken(): boolean } {
    let taken = false;
    const ticket = this.keep(folder, value, () => {
      taken = current();
      return taken;
    });
    return { ticket, taken: () => taken };
  }

  take(ticket: string, folder: string): T {
    const held = this.#open.get(ticket);
    if (!held || held.folder !== folder) return denied();
    this.#open.delete(ticket);
    return held.current() ? held.value : denied();
  }

  /** What runs changes nothing the second time, so the ticket stays until its time ends: an answer that was lost can be asked for again. */
  use(ticket: string, folder: string, run: (value: T) => void): void {
    const held = this.#open.get(ticket);
    if (!held || held.folder !== folder || !held.current()) return denied();
    run(held.value);
  }

  forget(ticket: string): void { this.#open.delete(ticket); }
  clear(): void { this.#open.clear(); }
}
