// Pages the app shows on a slot while their size belongs to someone who watches them from another device
// (side-driver/cast-share.ts decides when): such a page draws on the off-screen host with the watcher's box, its slot
// stays empty, and it keeps its place there through loads and navigations until it goes home.
// Owns: which pages are lent. Never: decides whose turn it is, or keeps a page nobody watches.

export interface LentHooks {
  /** The page stands on a slot of a window on screen (not on the host already). */
  painted(id: string): boolean;
  /** The page moves to the off-screen host; false when it is not loaded. */
  take(id: string): boolean;
  /** The page moves back to its slot, when it still has one. */
  back(id: string): void;
}

export class LentPages {
  private readonly ids = new Set<string>();
  private readonly hooks: LentHooks;

  constructor(hooks: LentHooks) { this.hooks = hooks; }

  /** `on`: to the watcher (true: it is theirs now); else back to its slot when it was lent. */
  lend(id: string, on: boolean): boolean {
    if (!on) { if (this.ids.delete(id)) this.hooks.back(id); return false; }
    if (this.ids.has(id)) return true;
    if (!this.hooks.painted(id) || !this.hooks.take(id)) return false;
    this.ids.add(id);
    return true;
  }

  /** Its slot is laid out again: true when it stays lent; `newly` shown there means somebody is at the PC. */
  stays(id: string, newly: boolean): boolean {
    if (newly) this.ids.delete(id);
    return this.ids.has(id);
  }

  /** The page closed (`id`), or every page goes its own way. */
  clear(id?: string): void { if (id === undefined) this.ids.clear(); else this.ids.delete(id); }
}
