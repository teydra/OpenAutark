// The running work on its way to the clients (out of rpc/server.ts, 24.12.2026): each running run with its step and chats,
// this PC's and the person's other PCs' (chat/live.ts allActivity), and `open` – who stopped with work open (04.12.2026,
// handlers/org.ts openWorkOf, derived from idle/presence.ts). `open` goes with every change of the runs, shortly after a
// turn's end, a Pause/Resume or a task change when it moved, and once to a client that joins 'org' when someone has; a
// person's device (scope 'person') never gets it.
// Two ways out: a client that asked agents.follow hears only what changed in what it may see (activity.changed,
// follow-runs.ts), and nothing while nobody sees its page; every other client gets the whole list (agent.activity).
// Owns: the list as it is now, when `open` is looked at again, and who follows. Never: the fan-out of any other event, or
// a connection (rpc/server.ts).
import type { EventName } from '../../shared/api/events.ts';
import type { ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import type { ClientScope, RpcEvent, Topic } from '../../shared/api/protocol.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import { allActivity } from '../chat/live.ts';
import { beginLook } from '../chat/looking.ts';
import type { RuntimeServices } from '../contracts.ts';
import { personView } from '../people/events.ts';
import { RunFollow, type SeenWork } from './follow-runs.ts';
import { openWorkOf } from './handlers/org.ts';
import { OpenWorkLook, stillOpen } from './open-work.ts';

/** Events after which who has work open may have changed, and how long the one look at it waits (turn-end bookkeeping follows the run's end). */
export const OPEN_MOVES: ReadonlySet<EventName> = new Set(['agent.activity', 'agent.upserted', 'task.upserted']);
const OPEN_LOOK_MS = 300;

/** The own code of a plugin: it hears of the work like a window, and nobody sits in front of it. */
const isPlugin = (scope: ClientScope): boolean => scope.kind === 'owner' && scope.plugin !== undefined;

export interface WorkClient {
  scope: ClientScope;
  topics: ReadonlySet<Topic>;
  /** Set by its first agents.follow: from then on it hears activity.changed instead of agent.activity. */
  follow?: RunFollow;
}

export interface WorkHost<C extends WorkClient> {
  clients: ReadonlySet<C>;
  services(): RuntimeServices;
  send(client: C, frame: RpcEvent): void;
  /** agent.activity to one client; `shared` reuses one frame. */
  whole(client: C, work: SeenWork, shared?: { frame?: RpcEvent }): void;
  /** The running work without what another CEO's own chats say (rpc/own-events.ts). */
  own(scope: ClientScope, work: SeenWork): SeenWork;
  failed(error: unknown): void;
}

export class RunningWork<C extends WorkClient> {
  private readonly host: WorkHost<C>;
  private readonly openWork: OpenWorkLook;
  /** The `open` list last sent, and the timer of the next look at it. */
  private lastOpen = '';
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: WorkHost<C>) {
    this.host = host;
    this.openWork = new OpenWorkLook(() => openWorkOf(host.services()));
  }

  /** The dispatcher says what runs: those who follow hear what changed; the whole list comes back for the others. */
  changed(runs: AgentActivity[]): SeenWork {
    const last = this.openWork.look(); // first: it reads the dispatcher's list into chat/live.ts, the event's own list has the last word
    const active = allActivity(this.host.services().bus, runs);
    const work = { active, open: stillOpen(last, active) };
    this.lastOpen = JSON.stringify(work.open);
    this.tell(work);
    return work;
  }

  /** Who has work open changes with a turn's end (after the run leaves the list), a Pause or Resume and a task: look again shortly, once. */
  soon(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      try { this.refresh(); } catch (error) { this.host.failed(error); }
    }, Math.max(OPEN_LOOK_MS, this.openWork.wait()));
    this.timer.unref?.();
  }

  /** A client that just joined 'org' hears who has work open at once (nothing when nobody has: the window drops what it held at each reconnect);
   *  one that follows hears what changed since its list, which it asked for first. */
  joined(client: C): void {
    this.looked(client);
    if (client.follow) { this.tellOne(client, this.now()); return; }
    if (client.scope.kind === 'person') return;
    const work = this.now();
    if (work.open.length) this.host.whole(client, work);
  }

  /** agents.follow: from now on this client hears activity.changed – or nothing, while its page is not seen. */
  follow(client: C, ask: ParamsOf<'agents.follow'>): ResultOf<'agents.follow'> {
    client.follow ??= new RunFollow(() => this.host.services().clock.now());
    if (ask.keep && client.follow.on) this.tellOne(client, this.now()); // a renewal also brings what no event told of
    const answer = client.follow.answer(ask, () => this.seenBy(client, this.now()));
    if (ask.on) this.looked(client);
    return answer;
  }

  /** The other PCs send the steps of their work while somebody looks here (devices/sync/live.ts): they are told that it begins, and ask `seen` whether it goes on. */
  private looked({ scope }: C): void {
    if (!isPlugin(scope)) beginLook(this.host.services().bus, this.seen);
  }

  /** A client that follows sees the work until its lease ends; an older one cannot say that its page is hidden, so it always does.
   *  A page of <data>/pages that only listens is no look: the window it stands in says whether somebody sees it. A plugin's code never is one. */
  private readonly seen = (): boolean => {
    for (const { scope, topics, follow } of this.host.clients) {
      if (topics.has('org') && !isPlugin(scope) && (follow?.on ?? !(scope.kind === 'owner' && scope.page))) return true;
    }
    return false;
  };

  /** Sends the running runs with a changed `open` list to the owner's windows and phones; nothing when it is the one they have. */
  private refresh(): void {
    if (!this.host.clients.size) return;
    if (this.openWork.wait() > 0) { this.soon(); return; } // the list rests: look when it may be fresh
    const work = this.now();
    this.tell(work);
    const key = JSON.stringify(work.open);
    if (key === this.lastOpen) return;
    this.lastOpen = key;
    const shared: { frame?: RpcEvent } = {};
    for (const client of this.host.clients) if (client.scope.kind !== 'person' && client.topics.has('org')) this.host.whole(client, work, shared);
  }

  /** The running runs (services without a dispatcher – the repair runtime, tests – have none) and who has work open, as they are now. */
  private now(): Required<SeenWork> {
    const last = this.openWork.look();
    let active: AgentActivity[] = [];
    try {
      const services = this.host.services();
      active = allActivity(services.bus, services.dispatcher.activity());
    } catch { /* no dispatcher */ }
    return { active, open: stillOpen(last, active) };
  }

  private tell(work: SeenWork): void {
    for (const client of this.host.clients) this.tellOne(client, work);
  }

  /** What changed, to a client that follows – taken after the filter, so a run that leaves a person's view ends there. */
  private tellOne(client: C, work: SeenWork): void {
    if (!client.topics.has('org')) return;
    const change = client.follow?.change(() => this.seenBy(client, work));
    if (change) this.host.send(client, { event: 'activity.changed', data: change });
  }

  /** The running work as this client may see it: a person's device as people/events.ts lets through (no `open`), a CEO's without the other CEO's own chats. */
  private seenBy(client: C, work: SeenWork): SeenWork {
    return client.scope.kind === 'person' ? personView(this.host.services(), client.scope, 'agent.activity', work) as SeenWork : this.host.own(client.scope, work);
  }
}
