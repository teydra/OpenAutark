// What an open dashboard keeps (wf.state), and the news of it: wf.on('state', fn) hears the value when somebody else wrote it,
// the plugin's own code, an agent or the same dashboard in another window. The event names only the plugin
// (runtime/plugins/kept.ts), so the value is read here.
// One frame has one of these. It knows the value its page has, by the page's own reading, writing or the last news, and tells
// only another one, so a page does not hear its own write. Readings go one after the other: no older value overtakes a newer.
// Owns: which value is news to a page. Never: how it gets into the frame (workspace/PageFrame.tsx).

import type { PageFrameProps } from '../workspace/PageFrame.tsx';
import { runOnOpen } from '../lib/use-load.ts';
import { rpc } from '../lib/rpc.ts';

const textOf = (state: unknown): string => JSON.stringify(state ?? null);

export function liveState(id: string): PageFrameProps['state'] {
  /** The value the page has, as text; undefined: none yet. */
  let has: string | undefined;
  /** The page's own writes: how many ever began, and how many are under way. */
  let writes = 0;
  let writing = 0;
  let line: Promise<unknown> = Promise.resolve();
  const read = (): Promise<unknown> => {
    const next = line.then(() => rpc.call('plugins.state', { id })).then((kept) => kept.state ?? undefined);
    line = next.catch(() => undefined);
    return next;
  };

  /** Set while somebody listens. */
  let look: (() => void) | undefined;
  const follow = (tell: (state: unknown) => void): (() => void) => {
    let on = true;
    let looking = false;
    let again = false;
    const run = async (): Promise<void> => {
      if (looking || writing) { again = true; return; } // a write under way looks once it is through
      looking = true;
      again = false;
      const before = writes;
      try {
        const state = await read();
        if (!on) return;
        if (writes !== before) again = true; // read before the page's own write, perhaps: it says nothing now
        else if (textOf(state) !== has) { has = textOf(state); tell(state); }
      } catch { /* no connection, or the plugin has just gone: the next word or connection looks again */ } finally { looking = false; }
      if (on && again) void run();
    };
    look = () => { if (again) void run(); };
    const off = rpc.on('plugins.kept', (kept) => { if (kept.id === id) void run(); });
    let first = true; // the page reads for itself when it opens; after a lost connection a word may have been missed
    const end = runOnOpen(() => { if (first) first = false; else void run(); }, rpc.onOpen);
    return () => { on = false; look = undefined; off(); end(); };
  };

  return {
    async get() {
      const before = writes;
      const state = await read();
      if (writes === before) has = textOf(state);
      return state;
    },
    async set(state) {
      const had = has;
      const mine = textOf(state);
      has = mine;
      writes += 1;
      writing += 1;
      try { return await rpc.call('plugins.keep', { id, state }); } catch (error) {
        if (has === mine) has = had;
        throw error;
      } finally {
        writing -= 1;
        if (!writing) look?.();
      }
    },
    on: follow,
  };
}
