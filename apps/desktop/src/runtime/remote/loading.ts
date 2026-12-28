// A company added from another PC: the holder or a CEO's PC gave its last page. A row that fails every time must
// not keep the person out for good; the number of full rounds survives an update in the middle.
// Owns: when the load is through. Never: decides who may join, or waits for a company with no mark.

import { loadingOf, readMark } from '../../host/company-loading.ts';
import type { RuntimeServices } from '../contracts.ts';
import { isCeoPc } from '../devices/sync/home.ts';
import { POSITION_NS, type Position } from '../devices/sync/position.ts';
import { KvRepo } from '../store/kv.ts';

export { loadingOf };

/** Called once per full round, after the position is on disk. */
export function pulledForLoad(s: Pick<RuntimeServices, 'db' | 'log' | 'clock'>, dir: string, peer: string): void {
  const mark = readMark(dir);
  if (!mark || mark === 'held') return;
  if (mark !== 'broken' && mark.holder && mark.holder !== peer && !isCeoPc(s.db, peer)) return;
  const kv = new KvRepo(s.db);
  const position = kv.get<Position>(POSITION_NS, peer);
  if (position?.first !== false || position.partial || position.scan || !kv.get('company', 'key')) return;
  if (position.retry.length) {
    const rounds = 1 + (kv.get<number>('company', 'loading-rounds') ?? 0);
    kv.set('company', 'loading-rounds', rounds, s.clock.now());
    if (rounds < 3) return;
    s.log.warn('company opened after three rounds with rows still to come', { left: position.retry.length });
  }
  if (!loadingOf(dir)) kv.delete('company', 'loading-rounds');
}

/** A window that claims a stopped, empty folder by hand must also release the wait, even without a link. */
export function afterLoading(s: Pick<RuntimeServices, 'host' | 'db' | 'log' | 'clock'>, sync: { onPulled(listener: (peer: string) => void): () => void } | undefined) {
  const dir = s.host.app.dataDir;
  let waiting = !!loadingOf(dir);
  const pending: Array<() => void> = [];
  let off: (() => void) | undefined, timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => { off?.(); clearInterval(timer); };
  const check = () => {
    if (!waiting || loadingOf(dir)) return;
    waiting = false;
    stop();
    for (const start of pending.splice(0)) start();
  };
  if (waiting) {
    off = sync?.onPulled((peer) => { pulledForLoad(s, dir, peer); check(); });
    timer = setInterval(check, 5_000);
    timer.unref();
  }
  return { waiting, run: (start: () => void) => { if (waiting) pending.push(start); else start(); }, stop };
}
