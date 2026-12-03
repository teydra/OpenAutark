// In-process consent for one waiting Browser Ask call. Not a tool/API or a durable grant.
// Only trusted driver code may request; only a future authenticated UI may answer.
import { randomUUID } from 'node:crypto';
import type { CommitBinding } from '../../shared/model/browser-pending-commit.ts';

const MAX_WAIT_MS = 120_000;
const MAX_PENDING = 32;
type Card = Readonly<{ id: string; binding: Readonly<CommitBinding>; expiresAt: number }>;
type Waiting = { card: Card; finish: (allow: boolean) => void };

export class BrowserConsent {
  readonly #pending = new Map<string, Waiting>();
  #closed = false;
  readonly #now: () => number;

  constructor(now: () => number = () => performance.now()) { this.#now = now; }

  request(binding: Readonly<CommitBinding>, expiresAt: number, signal?: AbortSignal): Promise<boolean> {
    const now = this.#now();
    if (this.#closed || signal?.aborted || this.#pending.size >= MAX_PENDING ||
        !Number.isFinite(expiresAt) || !Number.isFinite(now) || expiresAt <= now) return Promise.resolve(false);
    const card = Object.freeze({ id: randomUUID(), binding: Object.freeze({ ...binding }), expiresAt: Math.min(expiresAt, now + MAX_WAIT_MS) });
    return new Promise<boolean>((resolve) => {
      const finish = (allow: boolean) => {
        if (!this.#pending.delete(card.id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(allow && !signal?.aborted && !this.#closed && this.#now() < card.expiresAt);
      };
      const onAbort = () => finish(false);
      const timer = setTimeout(onAbort, Math.max(0, card.expiresAt - now));
      timer.unref();
      this.#pending.set(card.id, { card, finish });
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Internal pending cards. Do not expose directly: a trusted UI must redact before display. */
  pending(): readonly Card[] { return [...this.#pending.values()].map(({ card }) => card); }

  /** True means a live waiting request was answered, not that any effect has executed. */
  answer(id: string, allow: boolean): boolean {
    const waiting = this.#pending.get(id);
    if (!waiting || typeof allow !== 'boolean') return false;
    if (!(this.#now() < waiting.card.expiresAt)) { waiting.finish(false); return false; }
    waiting.finish(allow);
    return true;
  }

  close(): void {
    this.#closed = true;
    for (const waiting of this.#pending.values()) waiting.finish(false);
  }
}
