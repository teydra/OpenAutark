// The memory saver's two rules beside the hidden-tab timer (workspace-discard.ts), for workspace-browser.ts:
// - at most MAX_LIVE pages stay loaded across all spaces; past that the least recently used one gives its page up;
// - 08.12.2026 memory relief (host op 'memory.relieve', runtime/agents/memory-relief.ts): while agents' turns wait for
//   memory, every page out of sight that the saver may take goes now instead of after 20 min.
// A page given up keeps its address and title and loads again when shown or used. A page the browser keeps loaded
// (`keep`: shown last, sound, muted, DevTools, a download, a watcher) stays; relief also spares one in use (`inUse`:
// shown on its slot, or an agent's page on the host).
// Owns: which loaded pages give theirs up, and in what order. Never: imports electron or touches a page itself –
// workspace-browser.ts discards it.

/** Loaded pages across all spaces; the least recently used goes first (it loads again when shown or used). */
export const MAX_LIVE = 5;

export interface LiveTabsDeps {
  /** The tabs that have a page now. */
  loaded(): string[];
  /** The page must stay loaded now. */
  keep(id: string): boolean;
  /** Shown on its slot, or an agent works in it unseen. */
  inUse(id: string): boolean;
  /** Gives the page up; true when it went. */
  discard(id: string): boolean;
}

export class LiveTabs {
  /** Loaded tabs, least recently used first. */
  private readonly recent = new Set<string>();
  private readonly deps: LiveTabsDeps;

  constructor(deps: LiveTabsDeps) { this.deps = deps; }

  /** `id` was just used; the pages over MAX_LIVE go, least recently used first. */
  used(id: string): void {
    this.recent.delete(id); this.recent.add(id);
    for (const old of [...this.recent]) {
      if (this.deps.loaded().length <= MAX_LIVE) return;
      if (old !== id && !this.deps.keep(old)) this.deps.discard(old);
    }
  }

  /** `id`'s page closed. */
  gone(id: string): void { this.recent.delete(id); }

  /** Memory relief: every loaded page neither in use nor kept goes now. Returns how many went. */
  relieve(): number {
    let count = 0;
    for (const id of this.deps.loaded()) if (!this.deps.inUse(id) && !this.deps.keep(id) && this.deps.discard(id)) count++;
    return count;
  }
}
