// Who listens to what the PC sends (rpc.ts): the window's own listeners, and those of the pages of <data>/pages open in it
// (25.12.2026, workspace/PageView.tsx). A page has a connection of its own on the PC (runtime/rpc/page-client.ts): its calls
// go out marked (protocol.ts RpcRequest `page`), what comes back marked reaches the pages' listeners only, and while one of
// them listens the pages' side holds every topic the window holds.
// Owns: both lists and when the pages' topics begin and end. Never: sends a frame itself (rpc.ts) or decides what a page may
// call or hear (the PC does).

export type Listener = (data: unknown) => void;
export type TopicCall = 'events.subscribe' | 'events.unsubscribe';

export class Listeners {
  readonly #all = new Map<string, Set<Listener>>();

  /** Whether anyone listens to anything. */
  get any(): boolean { return [...this.#all.values()].some((set) => set.size > 0); }

  /** Who listens to `name` right now; one that leaves meanwhile changes nothing in this list. */
  of(name: string): Listener[] { return [...this.#all.get(name) ?? []]; }

  /** Adds a listener; the answer takes it away again. */
  add(name: string, fn: Listener): () => void {
    let set = this.#all.get(name);
    if (!set) { set = new Set(); this.#all.set(name, set); }
    set.add(fn);
    return () => { set.delete(fn); };
  }
}

/**
 * The calls and events of the pages open in this window. Names and params come from the page as they are; the PC checks them.
 * `hold` says the window's topics to the pages' side: the first listener brings them there, the last one to go takes them away.
 */
export function pageSide(pages: Listeners, call: (method: string, params?: unknown) => Promise<unknown>, hold: (method: TopicCall) => void) {
  return {
    call,
    on(event: string, fn: Listener): () => void {
      const first = !pages.any;
      const off = pages.add(event, fn);
      if (first) hold('events.subscribe');
      return () => { off(); if (!pages.any) hold('events.unsubscribe'); };
    },
  };
}
