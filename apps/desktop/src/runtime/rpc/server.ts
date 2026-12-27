// The RPC server: the one dispatcher between clients (desktop window, PWA/phone, CLI) and the
// runtime. Transports attach a connection with a scope they authenticated; the
// server parses frames, runs every request independently (no head-of-line blocking) through
// the handler table, replies `{id, result}` / `{id, error}` and pushes bus events to the
// connections subscribed to the event's topic and allowed to see it, each with the payload its
// scope may see (scopes.ts; a join request's code only the person's: join-codes.ts).
// Every handler runs as its caller (rpc/caller.ts: the scope) so code further down can narrow what that caller's answer may do (DEV5B).
// Owns: dispatch, per-connection state (topics, abort signal, in-flight cap), event fan-out
// (incl. `run.item` → `runs:<agentId>`, and `agent.activity` as chat/live.ts allActivity: each running run's step and
// chats, the other PCs' runs added – F10), the KEPT events'
// last state and closing connections of revoked devices.
// 04.12.2026: `agent.activity` also carries `open` – who stopped with work open (handlers/org.ts openWorkOf, derived from
// idle/presence.ts): with the event, shortly after a turn's end, a Pause/Resume or a task change when it moved, and once to a
// client that joins 'org' when someone has; a person's device (scope 'person') never gets it. Roles: the owner and the owner's paired phones (scope kind 'device', the CEO's) see everything their
// tier allows (scopes.ts); an employee's device (scope kind 'person') gets only what
// runtime/people/events.ts lets through (the chats they are a member of, their tasks, their colleagues),
// seen from the person's perspective, and loses its connection when its token or person ends
// (`person.upserted`) – or when the owner changed that person's rights, so the open app reconnects at
// once with its new session.info (people/events.ts personRights).
// Fest round 22.11.2026 (state, not messages): an event that is the whole current state of something no method reads
// (KEPT: main's updater, update.state) is kept – heard from the start, with or without a connection (a restarted runtime
// hears main's replay before any port connects) – and a phone's or browser's connection that joins its topic gets it at
// once, so it knows after every (re)connect whether an update waits; the window has main's own, a CLI's `wf events`
// hears only news.
// 24.12.2026: what clients hear of the running work, whole (`agent.activity`) or as changes (agents.follow), is made in running-work.ts.
// 25.12.2026: the pages open in a window are a client of their own on the window's connection (page-client.ts), made with their
// first call and gone with the window; they hear and see what security/page-calls.ts gives them.
// A phone's link can change its way under the connection: the answer to its events.subscribe names the calls in work and
// how many events went out, so its page knows what the way before lost (ui/lib/rpc-way.ts).
// Never: business logic (handlers delegate to services), logging params (they may hold
// secrets), or letting a slow/closed connection throw into the bus.

import { topicOf, type EventName } from '../../shared/api/events.ts';
import { isRequest } from '../../shared/api/protocol.ts';
import type { ClientScope, RpcEvent, RpcRequest, RpcResponse, Topic } from '../../shared/api/protocol.ts';
import { WorkforceError, toErrorData, type WorkforceErrorData } from '../../shared/errors.ts';
import type { LiveCall, PhoneRing } from '../../shared/model/call.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { AgentActivity, Run, RunItem } from '../../shared/model/runs.ts';
import type { Logger, RuntimeServices } from '../contracts.ts';
import { withCaller } from './caller.ts';
import { OwnDevices } from './own-devices.ts';
import { OwnEvents } from './own-events.ts';
import { callLogOf } from '../calls/wiring.ts';
import { liveForDevice, ringForDevice } from './ring-device.ts';
import { joinEventFor } from './join-codes.ts';
import type { Settings } from '../../shared/model/system.ts';
import { settingsReply } from './settings-reply.ts';
import { callSignalFor } from './call-signal.ts';
import { callLegKey } from './handlers/calls.ts';
import { splitForReader } from './handlers/splits.ts';
import type { SplitGroupView } from '../../shared/model/splits.ts';
import { parseFrame } from './connection.ts';
import type { CallVia, RpcConnection } from './connection.ts';
import type { RpcExtras } from './extras.ts';
import { createHandlerTable } from './handlers/index.ts';
import { hostsPages, NO_PAGES_HERE, PAGE_SCOPE, pageConnection } from './page-client.ts';
import { RunAgents } from './run-agents.ts';
import { OPEN_MOVES, RunningWork, type WorkClient } from './running-work.ts';
import { pageHears, seenBy } from '../security/page-calls.ts';
import { mayReceive } from './scopes.ts';
import { scopeDenial, secureScope } from './table.ts';
import { OwnSettings, personMayReceive, personRemoval, personRights, personView } from '../people/events.ts';
import type { Person } from '../../shared/model/people.ts';
import type { HandlerContext, HandlerTable } from './table.ts';

export interface RpcServerDeps {
  services: () => RuntimeServices;
  extras: () => RpcExtras;
  table?: HandlerTable;
  log?: Logger;
}

/** Requests one connection may have running at once; more get `rate_limited`. */
const MAX_INFLIGHT = 64;
const NEVER = new AbortController().signal;

/** Who makes this one call: the client's scope, with the phone app's mark when its page was on another display (protocol.ts `aside`). It only ever takes something away. */
function callScope(scope: ClientScope, request: RpcRequest): ClientScope {
  return request.aside === true && (scope.kind === 'device' || scope.kind === 'person') ? { ...scope, aside: true } : scope;
}
/** Events whose payload is the whole current state of something no method reads: the last one goes to every new subscriber. */
const KEPT: ReadonlySet<EventName> = new Set(['update.state']);

interface Client extends WorkClient {
  connection: RpcConnection;
  scope: ClientScope;
  topics: Set<Topic>;
  abort: AbortController;
  /** Its requests in work. */
  open: Set<RpcRequest>;
  /** How many events went to it, from a random start: another client's count never fits a phone's page (ui/lib/rpc-way.ts). */
  sent: number;
  closed: boolean;
  /** F-52: a person's rights when the connection was attached (people/events.ts personRights). */
  rights?: string;
  /** The client of the pages open in this window, from their first call on (page-client.ts). */
  pages?: Client;
  detach(): void;
}

/** A page's client, not a connection of its own. */
const isPages = ({ scope }: Client): boolean => scope.kind === 'owner' && scope.page === true;

export class RpcServer {
  private readonly deps: RpcServerDeps;
  private readonly table: HandlerTable;
  private readonly clients = new Set<Client>();
  private readonly runAgents = new RunAgents((runId) => this.deps.services().runs.get(runId));
  /** The last payload of each KEPT event. */
  private readonly kept = new Map<EventName, unknown>();
  private readonly offKept: Array<() => void> = [];
  private offBus: (() => void) | undefined;
  private readonly ownDevices = new OwnDevices(this.clients, () => this.deps.services(), (client) => this.drop(client), () => this.log());
  private readonly ownEvents = new OwnEvents(() => this.deps.services());
  private readonly ownSettings = new OwnSettings<Client>(() => this.deps.services(), (client, news) => this.send(client, news));
  private readonly work = new RunningWork<Client>({
    clients: this.clients,
    services: () => this.deps.services(),
    send: (client, frame) => this.send(client, frame),
    whole: (client, work, shared) => this.deliver(client, 'org', 'agent.activity', work, shared),
    own: (scope, work) => this.ownEvents.work(scope, work),
    failed: (error) => this.log()?.warn('rpc open-work refresh failed', { error: error instanceof Error ? error.message : String(error) }),
  });

  constructor(deps: RpcServerDeps) {
    this.deps = deps;
    this.table = deps.table ?? createHandlerTable();
    try {
      const bus = deps.services().bus;
      for (const event of KEPT) this.offKept.push(bus.on(event, (data: unknown) => { this.kept.set(event, data); }));
    } catch { /* services without a bus (the repair runtime): nothing to keep */ }
  }

  /** Number of attached connections (diagnostics). */
  get size(): number {
    return [...this.clients].filter((client) => !isPages(client)).length;
  }

  /** Someone uses this company over a connection: anyone but main's own link and the window's with its pages (main itself says whether a window shows; compose/rest-readiness.ts) and a plugin (the process of one that holds something of its own counts there as work). */
  get used(): boolean { return [...this.clients].some((client) => !isPages(client) && !(client.scope.kind === 'owner' && (client.scope.main || client.scope.desktop || client.scope.plugin !== undefined))); }

  /** Methods the table serves (diagnostics, tests). */
  methods(): string[] {
    return this.table.methods();
  }

  // ------------------------------------------------------------------ connections

  /** Serves one authenticated connection. The returned function detaches and closes it. */
  attach(connection: RpcConnection, scope: ClientScope): () => void {
    const client = this.client(connection, scope);
    if (scope.kind === 'person') { client.rights = this.rightsOf(scope.personId); this.ownSettings.look([client]); }
    this.clients.add(client);
    this.relinked(scope, client.abort.signal);
    connection.onCallRun?.((run) => { if (!client.closed && scope.kind === 'device') this.relinked(scope, client.abort.signal, run); });
    this.ensureBus();
    connection.onMessage((data, via) => this.receive(client, data, via));
    connection.onClose(() => client.detach());
    return () => this.drop(client);
  }

  private client(connection: RpcConnection, scope: ClientScope): Client {
    const client: Client = {
      connection, scope, topics: new Set(), abort: new AbortController(), open: new Set(), sent: Math.floor(Math.random() * 2 ** 40), closed: false,
      detach: () => {
        if (client.closed) return;
        client.closed = true;
        client.pages?.detach();
        client.abort.abort();
        client.topics.clear();
        this.clients.delete(client);
        if (!this.clients.size) this.releaseBus();
      },
    };
    return client;
  }

  /** The client of the pages open in this window; nothing on a connection that passes no pages on. */
  private pagesOf(window: Client): Client | undefined {
    if (!hostsPages(window.scope)) return undefined;
    if (!window.pages) {
      window.pages = this.client(pageConnection(window.connection, () => { if (!window.closed) this.drop(window); }), PAGE_SCOPE);
      this.clients.add(window.pages);
    }
    return window.pages;
  }

  /** 3.1.237: a device of the person has a new connection – a call leg of it that waits out its grace goes on with it (a call nobody speaks in holds too). */
  private relinked(scope: ClientScope, signal: AbortSignal, run?: string): void {
    const key = callLegKey(scope);
    if (key) callLogOf(this.deps.services())?.relinked(key, signal, run);
  }

  /** Closes every connection and stops listening to the bus (shutdown). */
  close(): void {
    for (const client of [...this.clients]) this.drop(client);
    this.releaseBus();
    for (const off of this.offKept.splice(0)) off();
  }

  /** Detaches a client and closes its transport. */
  private drop(client: Client): void {
    client.detach();
    try { client.connection.close(); } catch { /* already closed */ }
  }

  // ------------------------------------------------------------------ direct calls

  /** Runs one method in-process (main/CLI adapters, tests). Throws WorkforceError on failure. */
  async call(method: string, params: unknown, scope: ClientScope, signal: AbortSignal = NEVER): Promise<unknown> {
    try {
      return await this.dispatch(method, params, this.context(scope, new Set(), signal));
    } catch (error) {
      if (error instanceof WorkforceError) throw error;
      const data = this.errorData(error, method);
      throw new WorkforceError(data.code, data.message, { details: data.details, retryAfterMs: data.retryAfterMs, cause: error });
    }
  }

  // ------------------------------------------------------------------ requests

  private receive(client: Client, data: unknown, via?: CallVia): void {
    if (client.closed) return;
    const frame = parseFrame(data);
    if (!frame || !isRequest(frame)) return; // clients only send requests (Hello is the transport's)
    if (typeof frame.id !== 'number' || !Number.isFinite(frame.id)) return; // nothing to reply to
    const caller = frame.page === undefined ? client : this.pagesOf(client);
    if (caller) void this.handleRequest(caller, frame, caller === client ? via : undefined);
    else this.send(client, { id: frame.id, error: NO_PAGES_HERE });
  }

  private async handleRequest(client: Client, request: RpcRequest, via?: CallVia): Promise<void> {
    if (client.open.size >= MAX_INFLIGHT) {
      this.send(client, { id: request.id, error: { code: 'rate_limited', message: 'Too many requests at once.', retryAfterMs: 1000 } });
      return;
    }
    client.open.add(request);
    const before = request.method === 'events.subscribe' ? new Set(client.topics) : undefined;
    let reply: RpcResponse;
    let replied = false;
    try {
      const ctx = this.context(callScope(client.scope, request), client.topics, client.abort.signal);
      if (via) ctx.via = via;
      const seen = (result: unknown): unknown => seenBy(client.scope, request.method, result) ?? null;
      ctx.replyNow = (result) => {
        if (replied) return;
        replied = true;
        this.send(client, { id: request.id, result: seen(result) });
      };
      ctx.follow = (ask) => this.work.follow(client, ask);
      const result = await this.dispatch(request.method, request.params, ctx);
      reply = { id: request.id, result: seen(result) };
    } catch (error) {
      reply = { id: request.id, error: this.errorData(error, typeof request.method === 'string' ? request.method : '?') };
    } finally {
      client.open.delete(request);
    }
    if (replied || client.closed) return;
    if (before && via && !reply.error) reply.result = { ...(reply.result as object), open: [...client.open].map(({ id }) => id), sent: client.sent };
    this.send(client, reply);
    if (!before) return;
    this.sendKept(client, before);
    if (!before.has('org') && client.topics.has('org')) this.work.joined(client);
    this.ownSettings.look([client]);
  }

  /** The kept state of every topic a phone's or browser's client just joined (it had none of them in `before`). */
  private sendKept(client: Client, before: ReadonlySet<Topic>): void {
    if (client.scope.kind !== 'device' && client.scope.kind !== 'person') return; // the window has main's own state; a CLI's events stay news
    for (const [event, data] of this.kept) {
      const topic = topicOf(event, data);
      if (!before.has(topic) && client.topics.has(topic)) this.deliver(client, topic, event, data);
    }
  }

  private async dispatch(method: unknown, params: unknown, ctx: HandlerContext): Promise<unknown> {
    if (typeof method !== 'string' || !method || method.length > 80) throw new WorkforceError('bad_request', 'Invalid method name.');
    const entry = this.table.get(method);
    if (!entry) throw new WorkforceError('not_found', 'Unknown method.', { details: { method } });
    const denial = scopeDenial(entry.rule, ctx.scope);
    if (denial === 'insecure') throw new WorkforceError('forbidden', 'Open the HTTPS address to do this.', { details: { method, needsSecure: true } });
    if (denial) throw new WorkforceError('forbidden', 'This device is not allowed to do that.', { details: { method } });
    return await withCaller({ scope: ctx.scope }, () => entry.handler(params as never, ctx));
  }

  private context(scope: ClientScope, topics: Set<Topic>, signal: AbortSignal): HandlerContext {
    return { scope, services: this.deps.services(), extras: this.deps.extras(), topics, signal, secure: secureScope(scope) };
  }

  /** Safe error data; every error that is not a WorkforceError is logged, also one mapped to a clear reason (method name only, never params). */
  private errorData(error: unknown, method: string): WorkforceErrorData {
    const data = toErrorData(error);
    if (!(error instanceof WorkforceError)) {
      let text = error instanceof Error ? error.message : String(error);
      try { text = this.deps.services().secrets?.redact(text) ?? text; } catch { /* secret store not ready */ }
      this.log()?.error('rpc handler failed', { method, error: text.slice(0, 500) });
    }
    return data;
  }

  // ------------------------------------------------------------------ events

  private ensureBus(): void {
    if (this.offBus) return;
    this.offBus = this.deps.services().bus.onAny((event, data) => {
      try { this.forward(event, data); } catch (error) {
        this.log()?.warn('rpc event forwarding failed', { event, error: error instanceof Error ? error.message : String(error) });
      }
    });
  }

  private releaseBus(): void {
    this.offBus?.();
    this.offBus = undefined;
    this.ownEvents.forget();
  }

  private forward(event: EventName, data: unknown): void {
    this.ownEvents.heard(event, data);
    if (event === 'run.upserted') this.runAgents.remember(data as Run);
    if (event === 'device.upserted') this.dropRevoked(data as Device);
    if (event === 'person.upserted' || event === 'settings.updated') this.dropPeople(event === 'person.upserted' ? data as Person : undefined); // revoked or rights changed
    if (event === 'numbers.changed' || event === 'person.upserted') this.ownDevices.look();
    if (!this.clients.size) return;
    if (event === 'settings.updated' || event === 'person.upserted') this.ownSettings.look(this.clients);
    let topic: Topic;
    if (event === 'run.item') {
      // Run items travel only on the insight stream of their agent (not to every 'org' subscriber).
      if (!this.anyRunsSubscriber()) return;
      const agentId = this.runAgents.of((data as RunItem).runId);
      if (!agentId) return;
      topic = `runs:${agentId}`;
    } else {
      topic = topicOf(event, data);
    }
    // Windows and phones hear the running runs with their steps and chats, this PC's and the person's other PCs' (running-work.ts).
    if (event === 'agent.activity') data = this.work.changed((data as { active: AgentActivity[] }).active);
    const shared: { frame?: RpcEvent } = {};
    for (const client of this.clients) {
      if (!client.closed && client.topics.has(topic)) this.deliver(client, topic, event, data, shared);
    }
    if (OPEN_MOVES.has(event)) this.work.soon();
  }

  /** One event to one subscribed client, as its scope may see it; `shared` reuses one frame for the clients that see it unchanged. */
  private deliver(client: Client, topic: Topic, event: EventName, data: unknown, shared: { frame?: RpcEvent } = {}): void {
    if (this.ownEvents.hides(client.scope, topic, event, data)) {
      if (event === 'conversation.upserted' && !isPages(client)) {
        const id = this.ownEvents.withdrawn(client.scope, data);
        if (id) this.send(client, { event: 'conversation.removed', data: { id } });
      }
      return;
    }
    const original = data;
    if (event === 'calendar.upserted' || event === 'calendar.removed') {
      data = this.ownEvents.calendar(client.scope, event, data);
      if (!data) return;
    }
    const work = () => this.ownEvents.work(client.scope, data as { active: AgentActivity[] });
    if (isPages(client)) { if (pageHears(event, data)) this.send(client, { event, data: seenBy(client.scope, event, event === 'agent.activity' ? work() : data) }); return; } // security/page-calls.ts
    if (event === 'agent.activity' && client.follow) return; // it hears activity.changed (running-work.ts)
    if (client.scope.kind === 'person') { this.forwardPerson(client, topic, event, data); return; }
    if (event === 'calls.signal') {
      const visible = callSignalFor(this.deps.services(), client.scope, data);
      if (visible) this.send(client, { event, data: visible });
      return;
    }
    if (!mayReceive(client.scope, topic, event, data)) return;
    if (event === 'calls.live') {
      const { calls } = data as { calls: LiveCall[] };
      this.send(client, { event, data: { calls: liveForDevice(this.deps.services(), client.scope, calls, this.ownEvents.theirsFor(client.scope)) } });
      return;
    }
    if (event === 'notify' && !ringForDevice(this.deps.services(), client.scope, (data as { call?: PhoneRing }).call)) return;
    if (event === 'notify' && client.scope.kind === 'device' && client.scope.deviceId === (data as { notDevice?: string }).notDevice) return;
    const to = event === 'notify' ? (data as { to?: 'pc' | 'phone' }).to : undefined; // a phone ('device') gets the phones' copy only
    if (to && (to === 'phone') !== (client.scope.kind === 'device')) return;
    const projected = event === 'split.upserted' ? splitForReader({ scope: client.scope, services: this.deps.services() }, data as SplitGroupView) : data;
    const seen = event === 'settings.updated' ? settingsReply(data as Settings, client.scope)
      : seenBy(client.scope, event, event === 'agent.activity' ? work() : joinEventFor(client.scope, event, projected)); // a waiting row's code is the person's alone (rpc/join-codes.ts)
    this.send(client, seen === original ? (shared.frame ??= { event, data }) : { event, data: seen });
  }

  /** F-52: an event for a person's device – only what they may see, from their perspective. */
  private forwardPerson(client: Client, topic: Topic, event: EventName, data: unknown): void {
    // A non-owner person's scope cannot attach a call leg on this runtime.
    if (client.scope.kind !== 'person' || event === 'calls.signal') return;
    const services = this.deps.services();
    if (!personMayReceive(services, client.scope, topic, event, data)) {
      const removal = personRemoval(services, client.scope, topic, event, data); // a chat they left: the row goes
      if (removal) this.send(client, removal);
      return;
    }
    this.send(client, { event, data: personView(services, client.scope, event, data) });
  }

  /**
   * F-52: a person's device whose token or person ended loses its connection at once; so does one whose
   * rights the owner just changed (`changed`): the app reconnects and loads its new session.
   */
  private dropPeople(changed?: Person): void {
    let people: RuntimeServices['people'];
    try { people = this.deps.services().people; } catch { return; }
    for (const client of [...this.clients]) {
      if (client.scope.kind !== 'person') continue;
      if (!people?.isLive(client.scope)) this.drop(client);
      else if (changed?.id === client.scope.personId && personRights(changed) !== client.rights) this.drop(client);
    }
  }

  /** F-52: the stored rights of a person (empty when the people module is not there). */
  private rightsOf(personId: string): string {
    try { return personRights(this.deps.services().people?.repo.get(personId)); } catch { return ''; }
  }

  /** Sends without ever throwing; a broken transport is closed and detached. */
  private send(client: Client, frame: RpcResponse | RpcEvent): void {
    if (client.closed) return;
    if ('event' in frame) client.sent++;
    try {
      client.connection.send(frame);
    } catch (error) {
      this.log()?.debug('rpc send failed, closing connection', { error: error instanceof Error ? error.message : String(error) });
      this.drop(client);
    }
  }

  private anyRunsSubscriber(): boolean {
    for (const client of this.clients) if (hasRunsTopic(client.topics)) return true;
    return false;
  }

  /** A revoked or removed phone/browser loses its live connections immediately, not at the next reconnect. */
  private dropRevoked(device: Partial<Device> | undefined): void {
    if (!device?.id || (device.status !== 'revoked' && !device.revokedAt)) return;
    for (const client of [...this.clients]) if ((client.scope.kind === 'device' || client.scope.kind === 'person') && client.scope.deviceId === device.id) this.drop(client); // P8: a person's phone too
  }

  private log(): Logger | undefined {
    if (this.deps.log) return this.deps.log;
    try { return this.deps.services().log; } catch { return undefined; }
  }
}

function hasRunsTopic(topics: Set<Topic>): boolean {
  for (const topic of topics) if (topic.startsWith('runs:')) return true;
  return false;
}
