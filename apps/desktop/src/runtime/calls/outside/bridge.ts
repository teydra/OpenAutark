// A whole call's seat in an outside meeting (CEO 19.12.2026: the people of an Autark call are "mit reingenommen" into the
// Teams, Meet or Zoom meeting their chat links to). While this PC holds a call of such a meeting, one hidden seat sits there
// for everyone: the people outside hear the call and see its names as the seat's picture; inside, the meeting is one more
// leg of the call, so the windows reach it like any other (calls.peers, calls.signal).
// Where only a person gets on (Zoom, a sign-in, a passcode), the seat holds and its window comes to their screen (finish); the
// sign-in in the PC's own browser comes by itself, once.
// Owns: one bridge per call – its start, its end, the link it follows and what the call is told about it. Never: sound (the
// bridge's window mixes it, ui/meeting/bridge-page.ts), the guest link, the call's hold, a second try nobody asked for, or
// what people say outside (no agent hears it through here).

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { SYSTEM_ID } from '../../../shared/ids.ts';
import { isOutsideLeg, OUTSIDE_LEG, recordingNotice } from '../../../shared/model/call.ts';
import { accessOf } from '../../../shared/model/meeting.ts';
import { meetingName, needsPerson, seatLink, type BridgePeople, type MeetingPhase, type MeetingPicture, type MeetingSound } from '../../../shared/model/outside-meeting.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { rtcStun } from '../../devices/rendezvous/rtc.ts';
import { callPeers, sendSignal } from '../call-peer.ts';
import type { CallLog } from '../call-log.ts';
import { quiet } from '../call-row.ts';
import { callRoster } from '../live/call-people.ts';
import { callHub } from '../live/hub-of.ts';
import { reason, visit, waited, type DoorDeps, type Visitor } from './door.ts';

/** How often the bridge's window is asked for what it has to say, and how many failures in a row end the bridge. */
const PEOPLE_MS = 250;
const LOST_ASKS = 20;
/** A name field of the services takes about this much. */
const NAME_LENGTH = 60;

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

/** What the people in the call read. */
export function bridgeText(service: string, phase: MeetingPhase, words?: string, why?: string, browser = false): string {
  const said = why ? ` (${why.replace(/\.$/, '')})` : words ? ` ${service} says: "${words}".` : '';
  const no = `This call is not in ${service}: the people there do not hear it.`;
  const finish = 'Press "Finish joining" and do this step in the window that opens.';
  switch (phase) {
    case 'joining': return `Autark is bringing this call into ${service}.`;
    case 'waiting': return `Autark waits at the door of ${service}: someone there has to let this call in.`;
    case 'in': return `This call is in the ${service} meeting now: both sides hear and see each other.`;
    case 'signin': if (browser) return `This call is not in ${service} yet: it lets only people with an account into this meeting. Sign in once in the window that opens. It closes by itself, and Autark joins with that account from then on. Closed it? Press "Finish joining".`;
      return `This call is not in ${service} yet: it lets only signed-in accounts in. ${finish} Or the host there allows guests.${said}`;
    case 'passcode': return `This call is not in ${service} yet: it asks for a passcode. ${finish}${said}`;
    case 'robot': return `This call is not in ${service} yet: it checks whether a person is joining. ${finish}${said}`;
    case 'person': return `This call is not in ${service} yet: a person has to join there. Press "Finish joining", then join in the window that opens, with its audio and camera on: they carry this call.${said}`;
    case 'refused': return why ? `${no}${said}` : `${no} It did not let Autark in.${said}`;
    case 'ended': return why ? `${no} The connection was lost.${said}` : `The ${service} meeting is over for this call.${said}`;
  }
}

/** The seat's own name: who is in the call when it knocks (its picture shows who is there later). */
export function seatName(names: readonly string[]): string {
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
      deps.log.onEnd((_chat, callId) => this.drop(callId)), // also when another PC took the call: its runtime sends a bridge of its own
      s.bus.on('conversation.upserted', ({ id }) => { for (const call of deps.log.running()) if (call.conversationId === id) this.follow(id, call.callId); }),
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
    return { service, phase: bridge.phase, text: bridgeText(service, bridge.phase, bridge.words, bridge.why, !!bridge.browser), ...(bridge.sharing ? { sharing: bridge.sharing } : {}) };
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

  /** The call runs here: its bridge is the one its chat's link names – none, the same, or a new one. */
  private follow(conversationId: string, callId: string): void {
    const settings = quiet(() => this.s.chats.get(conversationId)?.settings, undefined);
    // Never a restricted meeting: the bridge would bring in whoever the other service admitted, with nobody inside letting them in.
    const meeting = settings && accessOf(settings) === 'company' && settings.outsideLink ? seatLink(settings.outsideLink) : null;
    const last = this.bridges.get(callId);
    if (last?.meeting.url === meeting?.url) return; // also one that failed: it is not tried again by itself
    if (!meeting || !this.deps.log.running().some((call) => call.callId === callId)) return this.drop(callId);
    const names = this.names(conversationId, callId);
    const bridge: Bridge = { id: randomUUID(), name: seatName(names), meeting, phase: 'joining', over: false, callId, conversationId, me: this.deps.log.who(OUTSIDE_LEG), inside: false, names, peers: [], inbox: [], abort: new AbortController() };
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
    bridge.peers = callPeers(this.s, bridge.conversationId, bridge.callId, OUTSIDE_LEG, this.deps.log).peers.map(({ id, name }) => ({ id, name }));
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

  /** Who is in the call, people first – without the web guests, whom only the windows know (the bridge's own adds them). */
  private names(conversationId: string, callId: string): string[] {
    return quiet(() => {
      const record = this.deps.log.record(conversationId, callId)!;
      const own = this.s.settings.get().profile?.name?.trim() || 'Autark user';
      const members = callRoster({ ...record, joined: record.joined?.filter((leg) => !isOutsideLeg(leg)) }, callHub(this.s)?.state(callId)?.agents, (id) => this.s.org.get(id)?.name ?? 'Agent', own);
      return [...new Set([...members.filter((one) => one.kind !== 'agent').map((one) => one.name), ...members.filter((one) => one.kind === 'agent').map((one) => `${one.name} (AI)`)])];
    }, []);
  }

  /** Each turn once, as a line of the call: at the door, over, or why not. */
  private tell(bridge: Bridge): void {
    if (bridge.told === bridge.phase || (bridge.told && needsPerson(bridge.told) && needsPerson(bridge.phase))) return; // one step of theirs, however many pages it has
    bridge.told = bridge.phase;
    const text = bridgeText(meetingName(bridge.meeting), bridge.phase, bridge.words, bridge.why, !!bridge.browser);
    try {
      this.s.chats.send({ conversationId: bridge.conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text, details: { callId: bridge.callId, outside: bridge.phase, service: bridge.meeting.service } } } });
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
