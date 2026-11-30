// The one rule for a view that loads its own data (Fest round 22.11.2026: such views loaded once and stayed stale after
// the connection came back, while the shell's snapshots reload with store.loadAll): `useLoad(effect, deps)` is the view's
// load effect – it runs on mount, when `deps` change, and again after every (re)connect (rpc.open, also a pull-down
// refresh), each time after the previous run's cleanup, so the run's own `alive` flag drops a late answer and its event
// listeners are never doubled. What the view shows stays until the fresh answer replaces it: clearing it belongs to a
// change of `deps` (the view's own effect), never to the effect itself. Data several views show is a `sharedLoad`: read
// and followed while at least one shown view uses it, let go with the last one – so a view once visited loads nothing on
// later reconnects; the last answer stays for the next view.
// Einfach-Runde 2 (point 15, 30.11.2026): a list several views show is a `liveList` – declared once ({ method, upsert,
// remove, reread }), ONE signal every view reads and one use() for components: loaded with the first holder and after every
// reconnect, kept current by its events (an item replaced or added by id, an id removed, or the whole list read again –
// a burst asks once more after the answer in flight), let go with the last holder. Before, "load, merge events, reload
// after reconnect" was built by hand in each view, and two views of the same list could disagree (a renamed phone showed
// its new name in Settings › Devices and its old one on the security page until the next reconnect).
// Owns: when a view's own load runs, shared loads and live lists. Never: polls, or retries a failed load by itself (the
// next connect does).

import { effect, signal, untracked, type ReadonlySignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { EventName } from '../../shared/api/events.ts';
import type { MethodName, ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import { errorText, rpc } from './rpc.ts';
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

/**
 * `follow` reads (runOnOpen) and listens, and returns its stop; nothing where this session may not call `method`.
 * `gated` false: every holder counts, whatever the session says now – `follow` asks can() at each read itself (a liveList,
 * so a list held before the session is known reads once it is).
 */
export function sharedLoad(method: MethodName, follow: () => () => void, gated = true): SharedLoad {
  let holders = 0;
  let stop: (() => void) | undefined;
  const hold = (): (() => void) => {
    if (gated && !can(method)) return () => undefined;
    if (holders++ === 0) stop = follow();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (--holders === 0) { stop?.(); stop = undefined; }
    };
  };
  const use = (wanted = true): void => {
    const may = wanted && (!gated || can(method));
    useEffect(() => (may ? hold() : undefined), [may]);
  };
  return { hold, use };
}

/** One list several views show, declared once (see the header). */
export interface LiveListSpec<M extends MethodName, T> {
  method: M;
  /** The call's params, read at every load. */
  params?: () => ParamsOf<M>;
  /** The items of an answer – and of a `replace` event (default: the answer is the list). */
  read?: (answer: ResultOf<M>) => T[];
  /** Events that carry one item: it replaces the item with its id, or is added. */
  upsert?: readonly EventName[];
  /** Events that carry { id }: that item goes. */
  remove?: readonly EventName[];
  /** Events that carry the whole list (shaped like the answer). */
  replace?: readonly EventName[];
  /** Events after which the whole list is read again. */
  reread?: readonly EventName[];
}

export interface LiveList<T> extends SharedLoad {
  /** The method it reads (a view asks can() with it). */
  readonly method: MethodName;
  /** The list as last read and followed (empty before the first answer; the last answer stays when nobody holds it). */
  readonly items: ReadonlySignal<T[]>;
  /** An answer came at least once. */
  readonly loaded: ReadonlySignal<boolean>;
  /** Why the last read failed; null after an answer. */
  readonly error: ReadonlySignal<string | null>;
  /** The hook of a view that shows it (while `wanted`): the list. */
  use(wanted?: boolean): T[];
  /** Reads the list again now (after this window changed it). */
  reload(): void;
  /** Puts an item in at once (an answer of this window's call; its event follows). */
  put(item: T): void;
  /** Takes the item with this id out at once. */
  drop(id: string): void;
}

type Listen = (event: EventName, fn: (payload: unknown) => void) => () => void;
const idOf = (item: unknown): string => (item as { id: string }).id;

export function liveList<M extends MethodName, T = ResultOf<M> extends Array<infer I> ? I : never>(spec: LiveListSpec<M, T>): LiveList<T> {
  const items = signal<T[]>([]);
  const loaded = signal(false);
  const error = signal<string | null>(null);
  const read = (answer: unknown): T[] => (spec.read ? spec.read(answer as ResultOf<M>) : answer as T[]);
  let asking = false;
  let again = false;
  const reload = (): void => {
    if (!can(spec.method)) return;
    if (asking) { again = true; return; }
    asking = true;
    rpc.call(spec.method, spec.params?.() as ParamsOf<M>).then(
      (answer) => { items.value = read(answer); loaded.value = true; error.value = null; },
      (failed: unknown) => { error.value = errorText(failed); }, // what is shown stays
    ).finally(() => {
      asking = false;
      if (again) { again = false; reload(); }
    });
  };
  const put = (item: T): void => {
    const list = items.peek();
    const at = list.findIndex((entry) => idOf(entry) === idOf(item));
    items.value = at === -1 ? [...list, item] : list.map((entry, index) => (index === at ? item : entry));
  };
  const drop = (id: string): void => {
    if (items.peek().some((entry) => idOf(entry) === id)) items.value = items.peek().filter((entry) => idOf(entry) !== id);
  };
  const listen: Listen = (event, fn) => (rpc as unknown as { on: Listen }).on(event, fn);
  const shared = sharedLoad(spec.method, () => {
    let allowed = false; // reads when this session may call it – also once the session is known after the hold
    const offs = [
      ...(spec.upsert ?? []).map((event) => listen(event, (item) => put(item as T))),
      ...(spec.remove ?? []).map((event) => listen(event, (payload) => drop(idOf(payload)))),
      ...(spec.replace ?? []).map((event) => listen(event, (payload) => { items.value = read(payload); loaded.value = true; })),
      ...(spec.reread ?? []).map((event) => listen(event, reload)),
      rpc.onOpen(reload), // every reconnect (the first read is the effect's)
      effect(() => { const now = can(spec.method); if (now && !allowed) untracked(reload); allowed = now; }),
    ];
    return () => { for (const off of offs) off(); };
  }, false);
  return {
    method: spec.method,
    hold: shared.hold,
    use: (wanted = true) => { shared.use(wanted); return items.value; },
    items, loaded, error, reload, put, drop,
  };
}
