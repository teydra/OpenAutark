// Why wanted versions could not be brought or placed here, path by path, and how long a file rests whose placement failed: a
// folder that became read-only, a full drive or a phone that refuses one file fails the same way each time, and every try may
// fetch its content anew.
// Owns: these reasons and rests. Never: tries anything itself (engine.ts).

import { RETRY_MS } from './bring.ts';

/** The longest rest: whoever repairs the cause waits no longer than this. */
const MOST_MS = 10 * 60_000;

export class Troubles extends Map<string, string> {
  private readonly failed = new Map<string, { sha: string; why: string; wait: number; until: number }>();

  /** Keeps why a file waits. Returns whether that is new. */
  news(rel: string, why: string): boolean {
    const before = this.get(rel);
    this.set(rel, why);
    return before !== why;
  }

  /** The version `sha` could not be placed. The first time it is tried again at once, then after 30 s, and from there after twice as long each time. Returns whether the log does not have this yet. */
  fail(rel: string, sha: string, why: string): boolean {
    const before = this.failed.get(rel);
    const wait = before ? Math.min(Math.max(RETRY_MS, 2 * before.wait), MOST_MS) : 0;
    this.failed.set(rel, { sha, why, wait, until: performance.now() + wait });
    return before?.why !== why;
  }

  /** Why it is not this file's turn yet. */
  rest(rel: string): string | undefined {
    const one = this.failed.get(rel);
    return one && performance.now() < one.until ? one.why : undefined;
  }

  /** Forgets the reasons of files that are not `due`, and the failures of versions that are not `wanted` any more: a newer one starts from the beginning, one that is only looked at in between has still failed. */
  keep(due: ReadonlySet<string>, wanted: ReadonlyMap<string, string>): void {
    for (const rel of this.keys()) if (!due.has(rel)) this.delete(rel);
    for (const [rel, { sha }] of this.failed) if (wanted.get(rel) !== sha) this.failed.delete(rel);
  }

  /** The whole folder was away, which may be why they failed: each is tried at once. */
  again(): void { this.failed.clear(); }

  /** What every device is told of them. */
  said(): { stuck?: { files: number; why: string } } {
    const [why] = this.values();
    return why ? { stuck: { files: this.size, why: why.slice(0, 300) } } : {};
  }
}
