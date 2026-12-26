// Two CEOs in one company: what the open window or phone of one of them hears of the other's own chat with an agent
// (chat/own-pair.ts). Its list row goes to nobody but its CEO, and neither does what the agent's page shows of the work in it:
// its runs (a part's counts to the chat its split was made in too), their items, their parts, and in the running work the step, the note and the chat – there the agent only works.
// The notice of an answer in it (person.notice) carries the answer's words, so it stays away too; that CEO's phone gets it from
// the bus (pwa/person-push.ts). A call notice there says why the agent rings, so only the devices the ring names hear it and
// its end, as in calls.live (rpc/ring-device.ts); the end names no devices, so those of the last rings are kept here.
// Ordinary notices and their clears follow the chat's lines.
// Its lines go to the first CEO too, who may read a chat of the company by its id (rpc/actor.ts), never to a later one. A
// removal passes: it names an id and nothing else. Whose a chat is is asked once and kept until that chat, a task (its room
// has the task's id), a person or a device changes, because every line of a running turn comes by here; where nothing is told
// apart (a member's PC, or before the numbers are given) that is asked again each time.
// A page in that window (rpc/page-client.ts) hears no more of it than the window does.
// Owns: that answer for one event, the chats a run tells of, and whether a caller may stop work for them (runs.cancel, splits.stop). Never: says whose a chat is, what a call answers (rpc/actor.ts), or what an employee hears
// (people/events.ts); an agent's own session hears what it did before.

import type { EventMap, EventName } from '../../shared/api/events.ts';
import type { ClientScope, Topic } from '../../shared/api/protocol.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { PhoneRing } from '../../shared/model/call.ts';
import type { AgentActivity, Run } from '../../shared/model/runs.ts';
import { ownChats, type OwnChats } from '../chat/own-pair.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Actor } from './actor.ts';
import { showsPerson } from './page-client.ts';
import { ringForDevice } from './ring-device.ts';

const CHAT = 'chat:';
/** What can change whose a chat is, for every chat; and for the one whose id it names. */
const WHOSE: ReadonlySet<EventName> = new Set<EventName>(['numbers.changed', 'person.upserted', 'device.upserted']);
const ITS_OWN: ReadonlySet<EventName> = new Set<EventName>(['conversation.upserted', 'conversation.removed', 'task.upserted', 'task.removed']);
/** Outside a chat's own topic: the events that tell of one chat. */
const TELLS: ReadonlySet<EventName> = new Set<EventName>(['conversation.upserted', 'run.upserted', 'run.item', 'split.upserted', 'person.notice', 'notify']);
/** Runs whose chat is kept: their items stream, and each names only its run, which never changes its chat. */
const RUNS_MAX = 512;
/** Rings whose devices are kept until their end is told; only a few ever ring at once. */
const RINGS_MAX = 64;

/** The running work without what another CEO's own chats say; the same list when none of it is theirs. */
export function withoutTheirs(active: AgentActivity[], theirs: (chat: string) => boolean): AgentActivity[] {
  let cut = false;
  const left = active.flatMap((run): AgentActivity[] => {
    const { agentId, runId, startedAt, deviceId, conversationId, chats = [] } = run;
    const mine = chats.filter((chat) => !theirs(chat));
    const woken = conversationId !== undefined && !theirs(conversationId) ? conversationId : undefined;
    if (mine.length === chats.length && woken === conversationId) return [run];
    cut = true;
    if (run.split) return []; // it would read as one more turn of the agent
    return [{ agentId, runId, note: '', startedAt, ...(deviceId ? { deviceId } : {}), ...(woken ? { conversationId: woken } : {}), ...(mine.length ? { chats: mine } : {}) }];
  });
  return cut ? left : active;
}

/** The chats a run tells of: its own, and for a part's run the one its split was made in. */
export function chatsOfRun(s: Partial<Pick<RuntimeServices, 'splits'>>, run: Pick<Run, 'conversationId' | 'splitId'>): string[] {
  const parent = run.splitId ? s.splits?.get(run.splitId)?.group.conversationId : undefined;
  return [...new Set([run.conversationId, parent])].filter((chat): chat is string => !!chat);
}

/**
 * A Stop of work for `chats`: one chat that is not another CEO's own is enough, and so is no chat at all. Else `missing` answers
 * for a caller who does not read them, and mayAct for the first CEO, who may only read.
 */
export function mayStop(who: Pick<Actor, 'others' | 'access' | 'mayAct'>, chats: readonly string[], missing: () => never): void {
  if (!chats.length || chats.some((chat) => !who.others(chat))) return;
  const read = chats.find((chat) => who.access(chat));
  if (read === undefined) missing();
  else who.mayAct(read);
}

export class OwnEvents {
  private readonly services: () => RuntimeServices;
  private rule: OwnChats | null | undefined;
  private readonly theirs = new Map<string, boolean>();
  private readonly runs = new Map<string, string[]>();
  /** Call id → the ring as it named its devices. */
  private readonly rings = new Map<string, PhoneRing>();

  constructor(services: () => RuntimeServices) {
    this.services = services;
  }

  /** Every event, before it goes to anyone: what is kept here may be out of date now. */
  heard(event: EventName, data: unknown): void {
    if (WHOSE.has(event)) this.forget();
    else if (ITS_OWN.has(event)) this.theirs.delete((data as { id: string }).id);
    else if (event === 'chats.loaded') for (const { id } of (data as EventMap['chats.loaded']).chats) this.theirs.delete(id);
    else if (event === 'notify') this.rang((data as EventMap['notify']).call);
  }

  /** Nobody listens any more, so nothing tells what changes: the next one asks again. (A ring's devices never change whose a chat is.) */
  forget(): void {
    this.rule = undefined;
    this.theirs.clear();
    this.runs.clear();
  }

  /** Whether this event stays away from a connection of `scope`. */
  hides(scope: ClientScope, topic: Topic, event: EventName, data: unknown): boolean {
    const inChat = topic.startsWith(CHAT);
    if ((!inChat && !TELLS.has(event)) || !showsPerson(scope)) return false;
    const own = this.own();
    const ordinary = event === 'notify' && !(data as EventMap['notify']).call;
    if (!own || ((inChat || ordinary) && own.me === HUMAN_ID)) return false;
    const chats = inChat ? [topic.slice(CHAT.length)] : this.chatsOf(event, data);
    if (!chats.some((chat) => !!chat && this.other(own, chat))) return false;
    return event !== 'notify' || !this.ringsOn(scope, (data as EventMap['notify']).call);
  }

  /** agent.activity for a connection of `scope`: the same object when nothing in it is another CEO's own. */
  work<T extends { active: AgentActivity[] }>(scope: ClientScope, work: T): T {
    const own = work.active.length && showsPerson(scope) ? this.own() : null;
    const active = own ? withoutTheirs(work.active, (chat) => this.other(own, chat)) : work.active;
    return active === work.active ? work : { ...work, active };
  }

  /** chats.loaded, many chats in one event, for a connection of `scope`: the same object when none of them is another CEO's own. */
  loaded(scope: ClientScope, news: EventMap['chats.loaded']): EventMap['chats.loaded'] {
    const theirs = this.theirsFor(scope);
    const chats = theirs ? news.chats.filter((chat) => !theirs(chat.id)) : news.chats;
    return chats.length === news.chats.length ? news : { chats };
  }

  /** Whether a chat is another CEO's own, for a connection of `scope`; undefined: nothing is kept from it. */
  theirsFor(scope: ClientScope): ((chat: string) => boolean) | undefined {
    const own = showsPerson(scope) ? this.own() : null;
    return own ? (chat) => this.other(own, chat) : undefined;
  }

  private own(): OwnChats | null {
    return (this.rule ??= ownChats(this.services()) ?? null);
  }

  private other(own: OwnChats, id: string): boolean {
    let theirs = this.theirs.get(id);
    if (theirs === undefined) this.theirs.set(id, (theirs = own.theirs(id)));
    return theirs;
  }

  private rang(call: PhoneRing | undefined): void {
    if (!call?.devices) return;
    if (this.rings.size >= RINGS_MAX) this.rings.delete(this.rings.keys().next().value!);
    this.rings.set(call.id, call);
  }

  /** The ring, or the one that ended here, names the device of `scope`. */
  private ringsOn(scope: ClientScope, call: PhoneRing | undefined): boolean {
    const ring = call?.devices ? call : call && this.rings.get(call.id);
    return ring !== undefined && ringForDevice(this.services(), scope, ring);
  }

  private chatsOf(event: EventName, data: unknown): string[] {
    if (event === 'conversation.upserted') return [(data as { id: string }).id];
    if (event === 'run.upserted') return chatsOfRun(this.services(), data as Run);
    if (event !== 'run.item') return [(data as { conversationId?: string }).conversationId ?? ''];
    const { runId } = data as { runId: string };
    if (!this.runs.has(runId)) {
      if (this.runs.size >= RUNS_MAX) this.runs.delete(this.runs.keys().next().value!);
      const run = this.services().runs.get(runId);
      this.runs.set(runId, run ? chatsOfRun(this.services(), run) : []);
    }
    return this.runs.get(runId)!;
  }
}
