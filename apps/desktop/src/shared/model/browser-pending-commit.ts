// A pending decision is only a building block. It is not connected to a browser driver.
// Adapters must atomically recheck their own target and payload at the actual commit boundary.
export type CommitKind = 'message' | 'publish' | 'money';
export interface CommitBinding {
  agent: string; run: string; device: string; profile: string; tab: string;
  frame: string; document: string; kind: CommitKind; target: string; payload: string;
}
const fields: readonly (keyof CommitBinding)[] = ['agent', 'run', 'device', 'profile', 'tab', 'frame', 'document', 'kind', 'target', 'payload'];

/** A single decision; no retries, even when the commit fails or its outcome is unknown. */
export class PendingBrowserCommit {
  readonly #binding: Readonly<CommitBinding>;
  readonly #expires: number;
  #pending = true;
  constructor(binding: CommitBinding, expires: number) {
    if (!Number.isFinite(expires) || fields.some((key) => typeof binding[key] !== 'string' || !binding[key])) throw new Error('Invalid binding');
    this.#binding = Object.freeze({ ...binding });
    this.#expires = expires;
  }
  invalidate(): void { this.#pending = false; }
  /** Check policy and binding again, consume synchronously before invoking the typed commit. */
  approve<T>(current: CommitBinding, now: number, policyAllows: boolean, commit: (binding: Readonly<CommitBinding>) => T): T {
    if (!this.#pending) throw new Error('Decision no longer pending');
    this.#pending = false;
    if (!Number.isFinite(now) || now >= this.#expires || !policyAllows || fields.some((key) => current[key] !== this.#binding[key])) {
      throw new Error('Decision expired or changed');
    }
    return commit(this.#binding);
  }
}
