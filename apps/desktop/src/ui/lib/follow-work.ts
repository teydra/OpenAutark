// This page follows the running work (agents.follow, 24.12.2026) into store.activity and working.openWork: the whole list
// when it begins, then only the changes – and nothing while nobody sees the page and no call runs on it. The PC numbers
// the changes (runtime/rpc/follow-runs.ts): one that leaves a gap has the page ask for the whole list again, and the renewal
// every KEEP_MS finds a last change that got lost. The changes are laid over a copy held here, so nothing else that writes
// the signals (a load, an older PC's event) can spoil them.
// An older PC does not know the call: until the next connection its whole list keeps coming as agent.activity (store-events.ts).
// Coming back, the marks from before stand until the fresh list is here – one way to the PC and back.
// Owns: when this page follows, and the list it holds. Never: decides who works (lib/working.ts reads the signals).
import { batch, computed, signal } from '@preact/signals';
import type { EventMap, OpenWork } from '../../shared/api/events.ts';
import type { ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import { withRunChanges } from '../../shared/model/run-changes.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import { NOT_SENT, rpc } from './rpc.ts';
import { RpcError } from './rpc-error.ts';
import { activity } from './store.ts';
import { openWork } from './working.ts';

/** How often a page that follows says so again; the PC gives up after FOLLOW_MS (rpc/follow-runs.ts). */
export const KEEP_MS = 20_000;
/** After an answer that was an error of the moment (too many calls at once). */
const RETRY_MS = 2_000;

type Change = EventMap['activity.changed'];
export interface ShownWork { active: AgentActivity[]; open: OpenWork[] }

export class WorkFollow {
  private on = false;
  /** This PC does not know the call, or refuses it: today's event, until the next connection. */
  private refused = false;
  /** The PC's list as of its number `n`; undefined while it is on its way, or not wanted. */
  private held: (ShownWork & { n: number }) | undefined;
  /** Changes that came before the list they belong to. */
  private early: Change[] = [];
  /** Only the newest ask's answer counts. */
  private turn = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly ask: (ask: ParamsOf<'agents.follow'>) => Promise<ResultOf<'agents.follow'>>;
  private readonly show: (work: ShownWork) => void;

  constructor(ask: WorkFollow['ask'], show: WorkFollow['show']) {
    this.ask = ask;
    this.show = show;
  }

  /** A new connection: its PC knows nothing of this page yet. */
  start(on: boolean): void {
    this.refused = false;
    this.follow(on);
  }

  /** Somebody sees the page (or talks on it), or nobody does any more. */
  want(on: boolean): void {
    if (on !== this.on) this.follow(on);
  }

  /** Everything reloads: the whole list again, unless it is on its way. */
  reload(): void {
    if (this.held) this.follow(true);
  }

  changed(change: Change): void {
    if (!this.held) { if (this.on) this.early.push(change); return; }
    if (change.n <= this.held.n) return; // the list had it already
    if (change.n > this.held.n + 1) { this.follow(true); return; } // one got lost
    this.hold(change.n, withRunChanges(this.held.active, change), change.open ?? this.held.open);
  }

  private follow(on: boolean, keep = false): void {
    this.on = on;
    clearTimeout(this.timer);
    if (!keep) { this.held = undefined; this.early = []; }
    if (this.refused) return;
    const turn = ++this.turn;
    this.ask(keep ? { on, keep } : { on }).then(
      (answer) => { if (turn === this.turn) this.answered(answer); },
      (error: RpcError) => { if (turn === this.turn) this.failed(error); },
    );
  }

  private answered({ n, active, open = [] }: ResultOf<'agents.follow'>): void {
    if (!this.on) return;
    this.timer = setTimeout(() => this.follow(true, true), KEEP_MS);
    if (active && (this.held?.n ?? 0) <= n) {
      this.hold(n, active, open);
      for (const change of this.early.splice(0).sort((a, b) => a.n - b.n)) this.changed(change);
    } else if (this.held && (active || this.held.n < n)) this.follow(true); // a list of before the one held (the PC counts anew), or the last change got lost
  }

  private failed(error: RpcError): void {
    if (error.code === 'not_found' || error.code === 'forbidden') this.refused = true;
    else if (this.on && error.code !== 'unavailable') this.timer = setTimeout(() => this.follow(true), RETRY_MS); // unavailable: the next connection asks
  }

  private hold(n: number, active: AgentActivity[], open: OpenWork[]): void {
    this.held = { n, active, open };
    this.show(this.held);
  }
}

/** Follows the running work while the page is seen or `calling` says a call runs on this device (main.tsx, before the connection starts). */
export function followWork(calling: () => boolean): void {
  const seen = signal(document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', () => { seen.value = document.visibilityState === 'visible'; });
  const wanted = computed(() => seen.value || calling());
  // Due without a connection, a renewal or a second try goes nowhere: in the queue it would outlast the page being seen, and the next connection asks anyway.
  const ask = (params: ParamsOf<'agents.follow'>) => (rpc.status.peek() === 'open' ? rpc.call('agents.follow', params) : Promise.reject(new RpcError({ code: 'unavailable', message: NOT_SENT })));
  const follow = new WorkFollow(ask, ({ active, open }) => batch(() => { activity.value = active; openWork.value = open; }));
  rpc.on('activity.changed', (change) => follow.changed(change));
  rpc.onOpening(() => follow.start(wanted.peek()));
  rpc.onOpen(() => follow.reload());
  wanted.subscribe((on) => { if (rpc.status.peek() === 'open') follow.want(on); }); // else the next connection says it
}
