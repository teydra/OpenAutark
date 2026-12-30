// Two CEOs in one company: what the open window or phone of one of them hears of the other's own chat with an agent
// (chat/own-pair.ts). Its list row goes to nobody but its CEO, and neither does what the agent's page shows of the work in it:
// its runs (a part's counts to the chat its split was made in too), their items, their parts, and in the running work the step, the note and the chat – there the agent only works.
// The notice of an answer in it (person.notice) carries the answer's words, so it stays away too; that CEO's phone gets it from
// the bus (pwa/person-push.ts). A call notice there says why the agent rings, so only the devices the ring names hear it and
// its end, as in calls.live (rpc/ring-device.ts). Both notices name the devices themselves.
// Ordinary notices and their clears follow the chat's lines.
// Its lines go to the first CEO too, who may read a chat of the company by its id (rpc/actor.ts), never to a later one. A
// removal passes: it names an id and nothing else. Whose a chat is is asked once and kept until that chat, a task (its room
// has the task's id), a person or a device changes, because every line of a running turn comes by here; where nothing is told
// apart (a member's PC, or before the numbers are given) that is asked again each time.
// A page in that window (rpc/page-client.ts) hears no more of it than the window does.
// A restricted meeting this PC's CEO is not in is kept from them on its own topic too.
// The list of Moonwalk jobs holds the person's own order and its answer: no agent and no page's or plugin's code hears it.
// Owns: that answer for one event, the chats a run tells of, and whether a caller may stop work for them (runs.cancel,
// splits.stop). Never: says whose a chat is, what a call answers (rpc/actor.ts), or what an employee hears
// (people/events.ts); an agent's own session hears what it did before, but nothing of a restricted meeting it is no member of.

import type { EventMap, EventName } from '../../shared/api/events.ts';
import type { ClientScope, Topic } from '../../shared/api/protocol.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { CalendarEvent } from '../../shared/model/calendar.ts';
import type { AgentActivity, Run } from '../../shared/model/runs.ts';
import { inMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { ownChats, type OwnChats } from '../chat/own-pair.ts';
import type { RuntimeServices } from '../contracts.ts';
import { inThisWindow } from '../person/own-screen.ts';
import { isOwnCode, showsPerson } from './page-client.ts';
import type { Db } from '../db/database.ts';
import { heardPrivateCall, noteShut } from '../knowledge/acl.ts';
import { isPrivatePhoneCall } from '../../shared/text/chat-names.ts';
import type { Actor } from './actor.ts';
import { ringForDevice } from './ring-device.ts';

const CHAT = 'chat:';
/** What can change whose a chat is, for every chat; and for the one whose id it names. */
const WHOSE: ReadonlySet<EventName> = new Set<EventName>(['numbers.changed', 'person.upserted', 'device.upserted']);
const ITS_OWN: ReadonlySet<EventName> = new Set<EventName>(['conversation.upserted', 'conversation.removed', 'task.upserted', 'task.removed']);
/** The person's friends belong to nobody but who sits at this PC: only its own window hears of them (rpc/handlers/friends.ts). */
const FRIENDS: ReadonlySet<EventName> = new Set<EventName>(['myId.friends', 'myId.friendLine', 'myId.friendCall', 'myId.friendShow']);
/** Outside a chat's own topic: the events that tell of one chat. */
const TELLS: ReadonlySet<EventName> = new Set<EventName>(['conversation.upserted', 'run.upserted', 'run.item', 'split.upserted', 'person.notice', 'notify', 'calendar.upserted']);
/** Runs whose chat is kept: their items stream, and each names only its run, which never changes its chat. */
const RUNS_MAX = 512;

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

/** For `reader` (an agent; '' a page or a plugin's code): whoever else heard a private call shows that it works, never its words (step, headline, target). */
export function withoutCallWords(db: Db, reader: string | undefined, active: AgentActivity[]): AgentActivity[] {
  if (reader === undefined) return active;
  let cut = false;
  const left = active.map((run): AgentActivity => {
    if (run.agentId === reader || !heardPrivateCall(db, run.agentId)) return run;
    cut = true;
    const { agentId, runId, startedAt, deviceId, conversationId, chats } = run;
    return { agentId, runId, note: '', startedAt, ...(deviceId ? { deviceId } : {}), ...(conversationId ? { conversationId } : {}), ...(chats ? { chats } : {}) };
  });
  return cut ? left : active;
}

/** The agent whose own session this connection is; none: a person's view, the app itself. */
const agentOf = (scope: ClientScope): string | undefined =>
  scope.kind === 'owner' && !showsPerson(scope) && !scope.main && !scope.desktop && scope.agentId && !isHumanActor(scope.agentId) ? scope.agentId : undefined;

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
  private readonly homeOf: (runId: string) => Pick<Run, 'conversationId' | 'splitId'> | undefined;

  /** `homeOf`: a run's chat and split where the caller keeps them already (rpc/run-agents.ts); else the journal is read. */
  constructor(services: () => RuntimeServices, homeOf?: (runId: string) => Pick<Run, 'conversationId' | 'splitId'> | undefined) {
    this.services = services;
    this.homeOf = homeOf ?? ((runId) => services().runs.get(runId));
  }

  /** Every event, before it goes to anyone: what is kept here may be out of date now. */
  heard(event: EventName, data: unknown): void {
    if (WHOSE.has(event)) this.forget();
    else if (ITS_OWN.has(event)) this.theirs.delete((data as { id: string }).id);
    else if (event === 'calendar.upserted') {
      // The calendar listener runs before the RPC bus hears conversation.upserted. This may be a new invitation.
      const { meetingId } = data as CalendarEvent;
      if (meetingId) this.theirs.delete(meetingId);
    }
    else if (event === 'chats.loaded') for (const { id } of (data as EventMap['chats.loaded']).chats) this.theirs.delete(id);
  }

  /** Nobody listens any more, so nothing tells what changes: the next one asks again. */
  forget(): void {
    this.rule = undefined;
    this.theirs.clear();
    this.runs.clear();
  }

  /** Whether this event stays away from a connection of `scope`. */
  hides(scope: ClientScope, topic: Topic, event: EventName, data: unknown): boolean {
    if (FRIENDS.has(event)) return !inThisWindow(scope) || isOwnCode(scope);
    const inChat = topic.startsWith(CHAT);
    const agentId = agentOf(scope);
    const code = isOwnCode(scope);
    const reader = agentId ?? (code ? '' : undefined); // whom a private phone call is kept from
    if (reader !== undefined && this.ofCall(reader, topic, event, data)) return true;
    if (reader !== undefined && (event === 'moonwalk.state' || event === 'moonwalk.marks')) return true; // the person's own order and its answer, as with the call of that name
    // A notice carries a line's words: an agent hears none of a restricted meeting it is no member of.
    if (!inChat && !TELLS.has(event) && !((agentId || code) && event === 'notify')) return false;
    if (!agentId && !showsPerson(scope)) return false;
    const chats = (inChat ? [topic.slice(CHAT.length)] : this.chatsOf(event, data)).filter(Boolean);
    if (!chats.length) return false; // e.g. a calendar row of no meeting: nobody's chat to ask about
    const own = agentId ? null : this.own();
    if (code && chats.some((chat) => this.privateCall(chat))) return true;
    if (!own) return chats.some((chat) => this.shut(agentId ?? HUMAN_ID, chat));
    // The first CEO reads another's own chat by its id, and hears its ordinary notices; never a restricted meeting they are not in.
    const ordinary = event === 'notify' && !(data as EventMap['notify']).call;
    const mayRead = (inChat || ordinary) && own.me === HUMAN_ID;
    const kept = chats.filter((chat) => this.other(own, chat) && (!mayRead || this.restricted(chat)));
    if (!kept.length) return false;
    const call = event === 'notify' ? (data as EventMap['notify']).call : undefined;
    // A ring that names this device may sound for another CEO's chat, never for a meeting without them.
    return !call?.devices || kept.some((chat) => this.restricted(chat)) || !ringForDevice(this.services(), scope, call);
  }

  /** A hidden meeting can still be open in a former invitee's window. Clear it by id only. */
  withdrawn(scope: ClientScope, data: unknown): string | undefined {
    if (!showsPerson(scope)) return undefined;
    const own = this.own();
    const { id } = data as { id: string };
    const s = this.services();
    const settings = s.chats.get(id)?.settings;
    if (!settings || !isRestricted(settings)) return undefined;
    const former = s.db.all<{ memberId: string }>('SELECT member_id AS memberId FROM members WHERE conversation_id = ? AND left_at IS NOT NULL', [id]);
    const left = own ? inMeeting(own.me, settings, former) : former.some((row) => row.memberId === HUMAN_ID);
    return left ? id : undefined;
  }

  /** A note, or the work of an agent, that holds what was said in a private call. */
  private ofCall(reader: string, topic: Topic, event: EventName, data: unknown): boolean {
    if (event === 'knowledge.upserted') return noteShut(this.services().db, reader, String((data as { id: string }).id).replaceAll(':', '/'));
    const whose = topic.startsWith('runs:') ? topic.slice(5) : event === 'run.upserted' || event === 'split.upserted' ? (data as { agentId?: string }).agentId : undefined;
    return !!whose && whose !== reader && heardPrivateCall(this.services().db, whose);
  }

  private privateCall(id: string): boolean {
    return isPrivatePhoneCall(this.services().chats.get(id)?.settings);
  }

  private restricted(id: string): boolean {
    return isRestricted(this.services().chats.get(id)?.settings ?? {});
  }

  private shut(reader: string, id: string): boolean {
    return this.restricted(id) && !this.services().chats.members(id).some((member) => member.memberId === reader && member.leftAt === undefined);
  }

  /** agent.activity for a connection of `scope`: the same object when nothing in it is another CEO's own. */
  work<T extends { active: AgentActivity[] }>(scope: ClientScope, work: T): T {
    const reader = agentOf(scope);
    if (reader && work.active.length) {
      const seen = withoutCallWords(this.services().db, reader, withoutTheirs(work.active, (chat) => this.shut(reader, chat)));
      return seen === work.active ? work : { ...work, active: seen };
    }
    const theirs = work.active.length ? this.theirsFor(scope) : undefined;
    let active = theirs ? withoutTheirs(work.active, theirs) : work.active;
    if (isOwnCode(scope)) active = withoutCallWords(this.services().db, '', active);
    return active === work.active ? work : { ...work, active };
  }

  /** Apply the same rule as for individual rows, sharing the original batch when all are visible. */
  loaded(scope: ClientScope, news: EventMap['chats.loaded']): EventMap['chats.loaded'] {
    const chats = news.chats.filter((chat) => !this.hides(scope, 'chats', 'conversation.upserted', chat));
    return chats.length === news.chats.length ? news : { chats };
  }

  /**
   * Whether a chat is kept from a person's connection: another CEO's own, or, where nothing tells CEOs apart, a restricted
   * meeting without their row; from a page's or a plugin's code every private phone call too.
   */
  theirsFor(scope: ClientScope): ((chat: string) => boolean) | undefined {
    if (!showsPerson(scope)) return undefined;
    const own = this.own();
    const kept = own ? (chat: string): boolean => this.other(own, chat) : (chat: string): boolean => this.shut(HUMAN_ID, chat);
    return isOwnCode(scope) ? (chat) => this.privateCall(chat) || kept(chat) : kept;
  }

  /** Match calendar.list: one row per invitee of a restricted meeting, the same id through removal; other meetings pass as they are. */
  calendar(scope: ClientScope, event: 'calendar.upserted' | 'calendar.removed', data: unknown): unknown {
    const row = data as Pick<CalendarEvent, 'id' | 'ownerId' | 'meetingId'>;
    if (!row.meetingId) return data;
    if (!this.restricted(row.meetingId)) return event === 'calendar.removed' ? { id: row.id, ownerId: row.ownerId } : data;
    let ownerId = row.ownerId;
    if (showsPerson(scope)) {
      if (ownerId !== (this.own()?.me ?? HUMAN_ID)) return undefined;
      ownerId = HUMAN_ID;
    }
    if (event === 'calendar.removed') return { id: row.id, ownerId };
    return ownerId === row.ownerId ? data : { ...row, ownerId };
  }

  private own(): OwnChats | null {
    return (this.rule ??= ownChats(this.services()) ?? null);
  }

  private other(own: OwnChats, id: string): boolean {
    let theirs = this.theirs.get(id);
    if (theirs === undefined) this.theirs.set(id, (theirs = own.theirs(id)));
    return theirs;
  }

  private chatsOf(event: EventName, data: unknown): string[] {
    if (event === 'conversation.upserted') return [(data as { id: string }).id];
    if (event === 'run.upserted') return chatsOfRun(this.services(), data as Run);
    if (event === 'calendar.upserted') return [(data as { meetingId?: string }).meetingId ?? '']; // a meeting's row names its chat
    if (event !== 'run.item') return [(data as { conversationId?: string }).conversationId ?? ''];
    const { runId } = data as { runId: string };
    if (!this.runs.has(runId)) {
      if (this.runs.size >= RUNS_MAX) this.runs.delete(this.runs.keys().next().value!);
      const run = this.homeOf(runId);
      this.runs.set(runId, run ? chatsOfRun(this.services(), run) : []);
    }
    return this.runs.get(runId)!;
  }
}
