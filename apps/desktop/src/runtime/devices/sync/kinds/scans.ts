// The passes through a root's files (kinds/files.ts): one runs, at most one waits behind it. When Windows loses the names
// of what changed, the watcher says "check everything", again each second while files keep changing. A pass of its own for
// each of these made a line of 46 passes in a minute (25.12.2026), and whatever was asked for later stood behind it: the
// look after a link-up, and with it each pull between two PCs.
// Whoever asks joins the pass that waits, never the one that runs: that one may be past the file already. So the pass they
// wait for began after they asked, and finds what was saved until then.
// Owns: which roots a pass takes, their order, and who hears of what is found there. Never: reads a file (`scan` does).

import type { Changed } from './kind.ts';

/** Looks at everything under `root` and tells `changed` of each change as it finds it. */
export type Scan = (root: string, changed: Changed) => Promise<void>;

const below = (rel: string, root: string) => rel.startsWith(`${root}/`);

/** Asks for a pass over `roots`; what it finds goes to `changed`. The answer comes when that pass is over. */
export function scanLine(scan: Scan): (roots: readonly string[], changed: Changed) => Promise<void> {
  let last: Promise<void> = Promise.resolve();
  let waiting: { roots: Map<string, Changed>; over: Promise<void> } | undefined;

  /** Every root, also behind one that failed: others asked for them. Then the first failure is thrown. */
  const run = async (roots: ReadonlyMap<string, Changed>): Promise<void> => {
    const failed: unknown[] = [];
    for (const [root, changed] of roots) {
      try { await scan(root, changed); } catch (error) { failed.push(error); }
    }
    if (failed.length) throw failed[0];
  };

  const queue = () => {
    const roots = new Map<string, Changed>();
    const over = last.then(() => { waiting = undefined; return run(roots); });
    last = over.catch(() => undefined); // the next pass runs all the same
    return { roots, over };
  };

  return (roots, changed) => {
    const next = waiting ??= queue();
    for (const root of roots) {
      const held = [...next.roots.keys()];
      if (held.some((other) => other === root || below(root, other))) continue; // looked at there; who asked first hears of it
      for (const other of held) if (below(other, root) && next.roots.get(other) === changed) next.roots.delete(other);
      next.roots.set(root, changed);
    }
    return next.over;
  };
}
