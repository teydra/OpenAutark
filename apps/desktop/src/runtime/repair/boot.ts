// Guarded start of the runtime utility process (23.10.2026): asks the start guard first; with a
// problem pinned for this version (or the crash loop earlier starts made) it starts the repair
// runtime instead of the real one. A start that fails with an UpgradeError goes to the repair
// runtime in the same process (the database is closed, nothing else ran), as does an unavailable
// device identity key or a backup that could not be opened as a new company; any other failure is
// recorded and rethrown, so the process exits and main starts it again with backoff – the start
// after MAX_ATTEMPTS failures shows the repair screen in a fresh process. A runtime that answered
// ready is marked up, and stable STABLE_MS later (one unref'd timer, no polling).
// 3.1.128: a Linux keyring that does not answer waits for the person (locked, or a new one wants its password). The repair
// screen says so and the start goes on the moment it answers – the process never ends for it (that began the same wait again).
// Owns: that decision. Never: builds either runtime itself (injected) or swallows a failure.

import { WorkforceError } from '../../shared/errors.ts';
import type { StartProblem } from '../../shared/model/repair.ts';
import { isUpgradeError } from '../db/upgrade.ts';
import { STABLE_MS, type BootJournal } from './journal.ts';

export interface GuardedBootDeps<R, P> {
  journal: BootJournal;
  version: string;
  /** Linux desktop only: OS storage is checked before the database or boot journal is opened. */
  keyring?: {
    /** Main's storage.ready: it answers once the keyring did. `deadlineMs` 0 waits however long that takes. */
    check(deadlineMs?: number): Promise<{ available: true } | { available: false; reason: string }>;
    /** A keyring that kept the start waiting has answered, with yes or no: start again, and that start finds out which. */
    answered(): void;
  };
  /** Builds the full runtime (createRuntime). */
  start(): Promise<R>;
  /** Builds the repair runtime for `problem`. */
  repair(problem: StartProblem): P;
  /** One-shot timer for the stable mark (default: an unref'd setTimeout). */
  later?(fn: () => void, ms: number): void;
}

export type BootOutcome<R, P> = { kind: 'runtime'; runtime: R } | { kind: 'repair'; repair: P; problem: StartProblem };

function defaultLater(fn: () => void, ms: number): void {
  const handle = setTimeout(fn, ms);
  handle.unref?.();
}

/** Why OS storage cannot be used now; undefined when it can. */
async function keyringProblem(keyring: NonNullable<GuardedBootDeps<unknown, unknown>['keyring']>): Promise<Pick<StartProblem, 'code' | 'detail'> | undefined> {
  try {
    const storage = await keyring.check();
    return storage.available ? undefined : { code: 'keyring_unavailable', detail: storage.reason };
  } catch (error) {
    if (!(error instanceof WorkforceError && error.code === 'timeout')) throw error;
    void keyring.check(0).then(() => keyring.answered(), () => undefined); // rejects only when the app closes
    return { code: 'keyring_locked' };
  }
}

export async function guardedBoot<R, P>(deps: GuardedBootDeps<R, P>): Promise<BootOutcome<R, P>> {
  const keyring = deps.keyring && await keyringProblem(deps.keyring);
  if (keyring) {
    // Environmental, not a crash. Do not pin it in the journal; the next start checks anew.
    const problem: StartProblem = { ...keyring, version: deps.version, at: Date.now() };
    return { kind: 'repair', repair: deps.repair(problem), problem };
  }
  const begun = deps.journal.begin(deps.version);
  if (begun.problem) return { kind: 'repair', repair: deps.repair(begun.problem), problem: begun.problem };
  let runtime: R;
  try {
    runtime = await deps.start();
  } catch (error) {
    const problem = deps.journal.failed(error, deps.version);
    if (problem && (isUpgradeError(error) || problem.code === 'device_key_unavailable' || problem.code === 'backup_not_opened')) return { kind: 'repair', repair: deps.repair(problem), problem };
    throw error;
  }
  deps.journal.up();
  (deps.later ?? defaultLater)(() => deps.journal.stable(), STABLE_MS);
  return { kind: 'runtime', runtime };
}
