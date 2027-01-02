// A call's seats in an outside meeting (CEO 19.12.2026: the people of an Autark call are "mit reingenommen" into the Teams,
// Meet or Zoom meeting their chat links to; 2.1.2027: "für jede Person einzeln", the agents "alle in einem"). Each PC whose
// person is in such a call has one hidden seat there under their name; the one of the PC holding the call also carries the
// agents and everyone without a seat (shared/model/outside-seats.ts). The people outside hear them and see the names as the
// seat's picture; inside, each seat is one more leg of the call, so the windows reach it like any other (calls.peers, calls.signal).
// Where only a person gets on (Zoom, a sign-in, a passcode), the seat holds and its window comes to their screen (finish); the
// sign-in in the PC's own browser comes by itself, once.
// Owns: this PC's bridge of each call – its start, its end, the link it follows and what the call is told about it. Never: sound (the
// bridge's window mixes it, ui/meeting/bridge-page.ts), the guest link, the call's hold, a second try nobody asked for, or
// what people say outside (no agent hears it through here).

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { SYSTEM_ID } from '../../../shared/ids.ts';
import { callRecord, isOutsideLeg, OUTSIDE_LEG, recordingNotice } from '../../../shared/model/call.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { accessOf } from '../../../shared/model/meeting.ts';
import { MEETING_NAMES, meetingName, needsPerson, seatLink, type BridgePeople, type MeetingPhase, type MeetingPicture, type MeetingSound } from '../../../shared/model/outside-meeting.ts';
import { carriedBy } from '../../../shared/model/outside-seats.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { rtcStun } from '../../devices/rendezvous/rtc.ts';
import { callPeers, sendSignal } from '../call-peer.ts';
import type { CallLog } from '../call-log.ts';
import { quiet, thisPc } from '../call-row.ts';
import { callRoster } from '../live/call-people.ts';
import { callHub } from '../live/hub-of.ts';
import { reason, visit, waited, type DoorDeps, type Visitor } from './door.ts';

/** How often the bridge's window is asked for what it has to say, and how many failures in a row end the bridge. */
const PEOPLE_MS = 250;
const LOST_ASKS = 20;
/** A name field of the services takes about this much. */
const NAME_LENGTH = 60;
const AGENT = ' (AI)';

interface Bridge extends Visitor {
  callId: string; conversationId: string;
  /** Its leg as the call names it. */
  me: string;
  inside: boolean; told?: MeetingPhase;
  /** The sign-in came to the screen by itself: after that only "Finish joining" brings it. */
  asked?: true;
  names: string[]; peers: BridgePeople['peers']; inbox: BridgePeople['signals'];
  abort: AbortController;
}
export interface BridgeState { service: string; phase: MeetingPhase; text: string; sharing?: string }
export interface BridgeDeps extends DoorDeps {
  log: CallLog;
  /** A bridge starts: the call's agents leave their own seats in that meeting. */
  alone: (callId: string, url: string) => void;
}

/** What the people in the call read. `who`: the seat brings only this person, another PC's the call. */
export function bridgeText(service: string, phase: MeetingPhase, words?: string, why?: string, browser = false, who?: string): string {
  const said = why ? ` (${why.replace(/\.$/, '')})` : words ? ` ${service} says: "${words}".` : '';
  const no = who ? `${who} has no place of their own in ${service}. While this call is in there, the people there still hear and see them through it.` : `This call is not in ${service}: the people there do not hear it.`;
  const yet = who ? `${who} has no place of their own in ${service} yet` : `This call is not in ${service} yet`;
  const finish = 'Press "Finish joining" and do this step in the window that opens.';
  switch (phase) {
    case 'joining': return `Autark is bringing ${who ?? 'this call'} into ${service}.`;
    case 'waiting': return `Autark waits at the door of ${service}: someone there has to let ${who ?? 'this call'} in.`;
    case 'in': return who ? `${who} is in the ${service} meeting now, with a place of their own.` : `This call is in the ${service} meeting now: both sides hear and see each other.`;
    case 'signin': if (browser) return `${yet}: it lets only people with an account into this meeting. Sign in once in the window that opens${service === MEETING_NAMES.meet ? '. It closes by itself, and' : ', then close it.'} Autark joins with that account from then on. Closed it too early? Press "Finish joining".`;
      return `${yet}: it lets only signed-in accounts in. ${finish} Or the host there allows guests.${said}`;
    case 'passcode': if (browser) return `${yet}: it asks for a passcode. Put the whole link from the invitation into this meeting, with its passcode in it.`;
      return `${yet}: it asks for a passcode. ${finish}${said}`;
    case 'robot': if (browser) return `${yet}: it checks whether a person is joining, and Autark does not answer that for anyone. Try again later, or press "Open in ${service}" to join in your own browser.`;
      return `${yet}: it checks whether a person is joining. ${finish}${said}`;
    case 'person': if (browser) return `${yet}: Autark got stuck on the way in. Try again, or press "Open in ${service}" to join in your own browser.`;
      return `${yet}: a person has to join there. Press "Finish joining", then join in the window that opens, with its audio and camera on: they carry ${who ?? 'this call'}.${said}`;
    case 'refused': return why ? `${no}${said}` : `${no} It did not let Autark in.${said}`;
    case 'ended': return why ? `${no} The connection was lost.${said}` : `The ${service} meeting is over for ${who ?? 'this call'}.${said}`;
  }
}

/** The seat's own name: this PC's people, and the agents it brings, when it knocks (its picture shows who is there later). One person alone stands there as they would without Autark. */
export function seatName(names: readonly string[], alone = false): string {
  if (alone && names.length === 1) return names[0]!.slice(0, NAME_LENGTH);
  const tail = (rest: number) => `${rest ? ` +${rest}` : ''} (Autark)`;
  let count = names.length;
  while (count > 1 && `${names.slice(0, count).join(', ')}${tail(names.length - count)}`.length > NAME_LENGTH) count--;
  const end = tail(names.length - count);
  return count ? `${names.slice(0, count).join(', ').slice(0, NAME_LENGTH - end.length)}${end}` : 'Autark call';
}

export class Bridges {
  private readonly s: RuntimeServices;
  private readonly deps: BridgeDeps;
  private readonly bridges = new Map<string, Bridge>();
  private readonly off: Array<() => void>;

  constructor(s: RuntimeServices, deps: BridgeDeps) {
    this.s = s;
    this.deps = deps;
    this.off = [
      deps.log.onStart((conversationId, callId) => this.follow(conversationId, callId)),
      deps.log.onEnd((conversationId, callId, over) => {
        const bridge = this.bridges.get(callId);
        if (over || !bridge || !this.present(conversationId, callId)) return this.drop(callId);
        bridge.inside = false; // another PC took the call and this one's person stays in: their seat joins it there
      }),
      s.bus.on('conversation.upserted', ({ id }) => { for (const callId of deps.log.here()) if (deps.log.record(id, callId)) this.follow(id, callId); }),
      s.bus.on('message.created', (message) => this.row(message)),
      s.bus.on('message.updated', (message) => this.row(message)),
      s.bus.on('calls.signal', ({ callId, to, from, data }) => { const bridge = this.bridges.get(callId); if (bridge?.me === to) bridge.inbox.push({ from, data }); }),
    ];
  }

  /** The bridge of a call – with `url`: to exactly this meeting –, else undefined. `again`: one that failed or fell out tries once more. */
  state(callId: string, url?: string, again = false): BridgeState | undefined {
    const last = this.bridges.get(callId);
    if (again && last?.over && last.meeting.url === url) { this.bridges.delete(callId); this.follow(last.conversationId, callId); }
    const bridge = this.bridges.get(callId);
    if (!bridge || (url !== undefined && bridge.meeting.url !== url)) return undefined;
    const service = meetingName(bridge.meeting);
    return { service, phase: bridge.phase, text: this.text(bridge), ...(bridge.sharing ? { sharing: bridge.sharing } : {}) };
  }

  /** A person goes on themselves: the seat's window comes to their screen, or a seat that is over tries once more. */
  async finish(conversationId: string, callId: string): Promise<{ shown: boolean } | undefined> {
    const bridge = this.bridges.get(callId);
    if (bridge?.conversationId !== conversationId) return undefined;
    if (bridge.over) {
      this.state(callId, bridge.meeting.url, true);
      const next = this.bridges.get(callId);
      if (next && next !== bridge) this.tell(next); // the line of the failed try no longer stands
      return { shown: false };
    }
    await this.show(bridge);
    return { shown: true };
  }

  private async show(bridge: Bridge): Promise<void> {
    await this.deps.meeting({ seat: bridge.id, do: 'show' });
    bridge.shown = true;
  }

  /** The meeting the call's seat is in (its link, for the gate: a yes to share there is for that meeting only). */
  meetingOf(callId: string): string | undefined {
    const bridge = this.bridges.get(callId);
    return bridge && !bridge.over ? bridge.meeting.url : undefined;
  }

  async share(callId: string, picture: MeetingPicture, sound: MeetingSound): Promise<BridgeState> {
    const bridge = this.bridges.get(callId);
    if (!bridge || bridge.over || bridge.phase !== 'in') throw new WorkforceError('bad_request', this.state(callId)?.text ?? 'This call is in no outside meeting.');
    if (sound.pc || sound.mic) throw new WorkforceError('bad_request', 'The sound of this call is in that meeting already, and this PC plays the meeting: shared sound would come back to the people there. Share the picture without it.');
    bridge.sharing = undefined;
    bridge.sharing = (await this.deps.meeting({ seat: bridge.id, do: 'share', picture, sound })).shown;
    return this.state(callId)!;
  }

  async unshare(callId: string): Promise<void> {
    const bridge = this.bridges.get(callId);
    if (!bridge || bridge.over) return;
    await this.deps.meeting({ seat: bridge.id, do: 'unshare' });
    bridge.sharing = undefined;
  }

  stop(): void {
    for (const off of this.off.splice(0)) off();
    for (const callId of [...this.bridges.keys()]) this.drop(callId);
  }

  /** This PC has a seat to fill: it holds the call, or its own window is in it. */
  private present(conversationId: string, callId: string): boolean {
    return this.deps.log.running().some((call) => call.callId === callId) || this.deps.log.live(conversationId, callId, 'pc');
  }

  /** This PC only holds the call, its own people are out, and somebody else's seat is there: that one brings whoever is left (seatOf), so nobody's name stays behind. */
  private spare(conversationId: string, callId: string): boolean {
    const legs = this.deps.log.holder(callId) && quiet(() => this.deps.log.record(conversationId, callId)?.joined, undefined), pc = thisPc(this.s);
    return !!legs && legs.some((leg) => isOutsideLeg(leg) && leg.pc !== pc) && this.names(conversationId, callId, true).every((name) => name.endsWith(AGENT));
  }

  /** A call's row changed: this PC's person may have come into a call another PC holds. */
  private row(message: Message): void {
    const callId = callRecord(message)?.id;
    if (callId && this.deps.log.here().includes(callId)) this.follow(message.conversationId, callId);
  }

  /** The call is here: its bridge is the one its chat's link names – none, the same, or a new one. */
  private follow(conversationId: string, callId: string): void {
    const settings = quiet(() => this.s.chats.get(conversationId)?.settings, undefined);
    // Never a restricted meeting: the bridge would bring in whoever the other service admitted, with nobody inside letting them in.
    const meeting = settings && accessOf(settings) === 'company' && settings.outsideLink ? seatLink(settings.outsideLink) : null;
    const last = this.bridges.get(callId);
    if (last?.meeting.url === meeting?.url) return; // also one that failed: it is not tried again by itself
    if (!meeting || !this.present(conversationId, callId) || this.spare(conversationId, callId)) return this.drop(callId);
    const names = this.names(conversationId, callId), door = this.names(conversationId, callId, true), bring = door.length ? door : names; // nobody of its own: it brings the others
    if (!door.length && !this.deps.log.holder(callId)) return; // the PC holding the call has not written our person into it yet: its row comes here again then
    const bridge: Bridge = { id: randomUUID(), name: seatName(bring, !bring.some((name) => name.endsWith(AGENT))), meeting, phase: 'joining', over: false, callId, conversationId, me: this.deps.log.who(OUTSIDE_LEG), inside: false, names, peers: [], inbox: [], abort: new AbortController() };
    this.bridges.set(callId, bridge); // taken before the last one goes: its leg's leaving is news of this chat and leads here again
    if (last) this.close(last);
    this.deps.alone(callId, meeting.url);
    void this.run(bridge);
  }

  private async run(bridge: Bridge): Promise<void> {
    await Promise.race([visit(this.deps, bridge, () => this.look(bridge), true), this.people(bridge)]);
    if (bridge.over) return;
    this.close(bridge);
    this.tell(bridge);
  }

  /** Each second: the leg joins the call once the meeting let it in, and the window learns who is there now. */
  private async look(bridge: Bridge): Promise<void> {
    if (!this.present(bridge.conversationId, bridge.callId) || this.spare(bridge.conversationId, bridge.callId)) return this.drop(bridge.callId); // this PC's person left a call that goes on elsewhere, or here without them
    if (bridge.phase === 'in' && !bridge.inside) {
      bridge.inside = true;
      this.deps.log.joinDevice(bridge.conversationId, bridge.callId, { key: OUTSIDE_LEG, name: meetingName(bridge.meeting) }, bridge.abort.signal);
    }
    if (bridge.phase === 'waiting' || needsPerson(bridge.phase)) this.tell(bridge); // once in, the call says that this leg joined
    if (bridge.phase === 'signin' && bridge.browser && !bridge.asked) {
      bridge.asked = true;
      await this.show(bridge);
    }
    const recording = quiet(() => this.deps.log.record(bridge.conversationId, bridge.callId)?.recording, undefined);
    bridge.names = [...(recording ? [`● ${recordingNotice(recording.name)}`] : []), ...this.names(bridge.conversationId, bridge.callId)]; // the card is all the people outside see of this call
    const peers = callPeers(this.s, bridge.conversationId, bridge.callId, OUTSIDE_LEG, this.deps.log).peers.map(({ id, name }) => ({ id, name }));
    if (bridge.inside && peers.map(({ id }) => id).join() !== bridge.peers.map(({ id }) => id).join()) this.s.log.info('outside seat reaches', { callId: bridge.callId, peers: peers.map(({ id }) => id) });
    bridge.peers = peers;
  }

  /** The signals between the call's windows and the bridge's own. Resolves when the bridge is over or that window is lost for good. */
  private async people(bridge: Bridge): Promise<void> {
    const ice = quiet(() => rtcStun(this.s.settings.get().devices), undefined) ?? [];
    await waited(this.deps, PEOPLE_MS); // the seat's window opens first
    for (let lost = 0; !bridge.over;) {
      const { me, names, peers } = bridge;
      const signals = bridge.inbox.splice(0);
      try {
        const sends = (await this.deps.meeting({ seat: bridge.id, do: 'people', me, names, peers, ice, signals })).sends ?? [];
        if (bridge.over) return;
        lost = 0;
        for (const { to, data } of sends) void sendSignal(this.s, bridge.conversationId, bridge.callId, OUTSIDE_LEG, to, data, this.deps.log);
      } catch (error) {
        if (bridge.over) return;
        bridge.inbox.unshift(...signals);
        if (++lost >= LOST_ASKS) {
          bridge.why = reason(error);
          bridge.phase = bridge.inside ? 'ended' : 'refused';
          this.deps.warn('outside bridge lost', { callId: bridge.callId, error: bridge.why });
          return;
        }
      }
      await waited(this.deps, PEOPLE_MS);
    }
  }

  /** Whom this seat brings, people first – without the web guests, whom only the windows know (the bridge's own adds them). `door`: only this PC's people, and the agents of a call it holds, as the others may still get a seat of their own. */
  private names(conversationId: string, callId: string, door = false): string[] {
    return quiet(() => {
      const pc = thisPc(this.s), row = this.deps.log.record(conversationId, callId)!;
      const { record, agents } = carriedBy(row, { pc, participant: `device:${OUTSIDE_LEG}` });
      if (door) Object.assign(record, { joined: record.joined?.filter((leg) => leg.pc === pc) }, row.pc === pc ? {} : { holderOut: true });
      const live = agents && (!door || row.pc === pc) ? callHub(this.s)?.state(callId)?.agents : [];
      const own = this.s.settings.get().profile?.name?.trim() || 'Autark user';
      const members = callRoster(record, live, (id) => this.s.org.get(id)?.name ?? 'Agent', own, { pc });
      return [...new Set([...members.filter((one) => one.kind !== 'agent').map((one) => one.name), ...members.filter((one) => one.kind === 'agent').map((one) => `${one.name}${AGENT}`)])];
    }, []);
  }

  private text(bridge: Bridge): string {
    return bridgeText(meetingName(bridge.meeting), bridge.phase, bridge.words, bridge.why, !!bridge.browser, this.own(bridge) ? bridge.name : undefined);
  }

  /** This PC, when the seat brings only its person and another PC holds the call. */
  private own(bridge: Bridge): string | undefined {
    const pc = thisPc(this.s), holds = quiet(() => this.deps.log.record(bridge.conversationId, bridge.callId)?.pc, undefined) ?? pc;
    return holds === pc ? undefined : pc;
  }

  /** Each turn once, as a line of the call: at the door, over, or why not. */
  private tell(bridge: Bridge): void {
    if (bridge.told === bridge.phase || (!bridge.over && bridge.told && needsPerson(bridge.told) && needsPerson(bridge.phase))) return; // one step of theirs, however many pages it has
    bridge.told = bridge.phase;
    const text = this.text(bridge), pc = this.own(bridge);
    try {
      this.s.chats.send({ conversationId: bridge.conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text, details: { callId: bridge.callId, outside: bridge.over && needsPerson(bridge.phase) ? 'refused' : bridge.phase, service: bridge.meeting.service, ...(pc ? { pc } : {}) } } } });
    } catch (error) { this.deps.warn('outside bridge: not told', { callId: bridge.callId, error: reason(error) }); }
  }

  private drop(callId: string): void {
    const bridge = this.bridges.get(callId);
    this.bridges.delete(callId);
    if (bridge) this.close(bridge);
  }

  /** Over at once: its leg leaves the call, its windows close. */
  private close(bridge: Bridge): void {
    if (bridge.over) return;
    bridge.over = true;
    bridge.abort.abort();
    void this.deps.meeting({ seat: bridge.id, do: 'close' }).catch(() => undefined);
  }
}
