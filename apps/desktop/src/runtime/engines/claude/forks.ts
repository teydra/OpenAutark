// Claude Code native fork (B-057 S4a): a split starts as its parent – `claude -p --resume <parent> --fork-session
// --session-id <new uuid>` copies the parent's conversation into a new session with an id the app chooses; the parent's
// transcript stays as it is. Read from the 2.1.303 CLI (not run live): "--session-id can only be used with --continue or
// --resume if --fork-session is also specified"; with --fork-session and --resume <another id> a --session-id that exists
// already is refused ("Session ID … is already in use") – so the flags go only on the fork's first turn.
// fork() only reserves the new id: the engine keeps the pending fork in this process and the first turn on its ref resumes
// the parent with the fork flags (engine.ts run, target()). Claude Code replays the recorded system prompt on a resumed
// session, so the split's identity travels in the turn's live context, as on every turn (engine.ts).
// Where the parent resumes from: by its id when the split runs in the folder the parent's turns ran in (this process saw it),
// else by the absolute path of the CLI's transcript of that id (Claude Code finds a session id only in the project folder of
// the cwd, e.g. not from a split's worktree). The parent's transcript must exist before a fork is reserved (when the account
// names its home – else the CLI finds it by the cwd); none → fork() throws and the split starts fresh, instead of a first
// turn that fails.
// A pending fork ends once the CLI took it (it reported the new id, or answered at all – also an error, e.g. the parent is
// gone: that turn reports the session ended); a turn that never reached the CLI keeps it. A restart forgets it: the first
// turn then cannot resume the new id, the session is reported ended and renewed (the split loses the parent's context).
// Owns: the pending forks and where a parent resumes from. Never: writes into a home or touches the parent's transcript.

import * as path from 'node:path';
import type { EngineForkInput, EngineForkResult } from '../types.ts';
import { sameFolder } from '../shared.ts';
import { findTranscript, type FileOps } from './files.ts';

/** Pending forks kept per process (the oldest go first beyond this). */
const MAX_PENDING = 200;

/** How a turn resumes a session ref: the --resume argument, plus `fork` – the new session id on a fork's first turn. */
export interface ResumeAt { resume: string; fork?: string }

export class ClaudeForks {
  private readonly deps: { files: Pick<FileOps, 'folders' | 'size'>; uuid: () => string };
  private readonly pending = new Map<string, string>(); // the fork's session id → where its parent resumes from

  constructor(deps: { files: Pick<FileOps, 'folders' | 'size'>; uuid: () => string }) {
    this.deps = deps;
  }

  /** Reserves a fork of `input.parentRef`; `ranIn`: the folder the parent's turns ran in, when this process saw one. */
  async fork(input: EngineForkInput, ranIn: string | undefined): Promise<EngineForkResult> {
    const { parentRef: parent, account: { home }, cwd } = input;
    const sameCwd = ranIn !== undefined && cwd !== undefined && sameFolder(ranIn, cwd);
    const file = home ? await findTranscript(this.deps.files, home, parent) : undefined;
    if (!file && (home || !sameCwd)) throw new Error("the parent session's transcript was not found");
    const ref = this.deps.uuid();
    this.pending.set(ref, sameCwd ? parent : file!);
    if (this.pending.size > MAX_PENDING) this.pending.delete(this.pending.keys().next().value!);
    return { ref, generation: 1 };
  }

  /** How a turn on `ref` resumes: a pending fork's parent with the new id, else `ref` itself. */
  target(ref: string): ResumeAt {
    const parent = this.pending.get(ref);
    return parent ? { resume: parent, fork: ref } : { resume: ref };
  }

  /** Whether a fork that has not started yet reads session `ref` (the session sweep keeps it then). */
  reads(ref: string): boolean {
    return [...this.pending.values()].some((parent) => parent === ref || path.basename(parent) === `${ref}.jsonl`);
  }

  /** After a turn on `ref`: the fork is no longer pending once the CLI reported its id or answered (`answered`). */
  settle(ref: string | undefined, reported: string | undefined, answered: boolean): void {
    if (ref && (answered || reported === ref)) this.pending.delete(ref);
  }
}
