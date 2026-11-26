// The one rule for a view that loads its own data (Fest round 22.11.2026: such views loaded once and stayed stale after
// the connection came back, while the shell's snapshots reload with store.loadAll): `useLoad(effect, deps)` is the view's
// load effect – it runs on mount, when `deps` change, and again after every (re)connect (rpc.open, also a pull-down
// refresh), each time after the previous run's cleanup, so the run's own `alive` flag drops a late answer and its event
// listeners are never doubled. What the view shows stays until the fresh answer replaces it: clearing it belongs to a
// change of `deps` (the view's own effect), never to the effect itself. Data several views show (the device list, the
// pane's people and PCs) is a `sharedLoad`: read and followed while at least one shown view uses it, let go with the
// last one – so a view once visited loads nothing on later reconnects; the last answer stays for the next view.
// Owns: when a view's own load runs. Never: polls, or retries a failed load by itself (the next connect does).

import { useEffect } from 'preact/hooks';
import type { MethodName } from '../../shared/api/methods.ts';
import { rpc } from './rpc.ts';
import { can } from './session.ts';

/** A load effect, like useEffect's: may return its cleanup. */
export type LoadEffect = () => void | (() => void);

/** Runs `effect` now and again after every `onOpen`, the previous run's cleanup first; the returned function ends both. */
export function runOnOpen(effect: LoadEffect, onOpen: (fn: () => void) => () => void): () => void {
  let cleanup = effect();
  const end = () => { if (typeof cleanup === 'function') cleanup(); };
  const off = onOpen(() => {
    end();
    cleanup = effect();
  });
  return () => {
    off();
    end();
  };
}

/** useEffect for a view's own load, run again after every (re)connect. */
export function useLoad(effect: LoadEffect, deps: readonly unknown[]): void {
  useEffect(() => runOnOpen(effect, rpc.onOpen), deps);
}

/** A load several views share (see the header). */
export interface SharedLoad {
  /** Starts it with the first holder; the returned release ends it with the last one (a second call changes nothing). */
  hold(): () => void;
  /** The hook of a view that shows it (while `wanted`). */
  use(wanted?: boolean): void;
}

/** `follow` reads (runOnOpen) and listens, and returns its stop; nothing where this session may not call `method`. */
export function sharedLoad(method: MethodName, follow: () => () => void): SharedLoad {
  let holders = 0;
  let stop: (() => void) | undefined;
  const hold = (): (() => void) => {
    if (!can(method)) return () => undefined;
    if (holders++ === 0) stop = follow();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (--holders === 0) { stop?.(); stop = undefined; }
    };
  };
  const use = (wanted = true): void => {
    const may = wanted && can(method);
    useEffect(() => (may ? hold() : undefined), [may]);
  };
  return { hold, use };
}
