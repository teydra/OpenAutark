// The chosen AI on one open call of Meetings: whether it still may, and what the meeting says while it connects, talks and hands back.
// Owns: the meeting's source.talk, the lines and the notice that say who is on the line, and the watch on a talking AI.
// Never: carries the sound (talk.ts), or acts on the call on the phone (meetings.ts).

import type { AppCallAction, AppCallSource } from '../../../shared/model/app-calls.ts';
import type { Timers } from '../../../shared/flow/timers.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { personOf } from '../../devices/phones/whose.ts';
import { KvRepo } from '../../store/kv.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { announceCall } from './notice.ts';
import { callHelper } from './helper.ts';
import { appSound, callerMode, deafBuild, DIALERS, listRules, ordinary, setAppSound, setDeafBuild } from './rules.ts';
import type { AppCallTalk, TalkStart, TalkTarget } from './talk.ts';

export const APP_CALL_OPEN_MS = 6 * 60 * 60_000;
export const OPEN_CALLS_NS = 'appcalls.open';
/** While an AI talks, its right to is looked at this often (a change of the person's choice is told at once). */
const TALK_CHECK_MS = 1_000;
const TALKING = 'Your AI is talking on this call. The call’s sound now goes to the voice provider, and what your AI writes here is said to the caller. You don’t hear the call on the phone: join this meeting to hear it and speak, or read along here.';
const TALKING_ORDINARY = 'Your AI is talking on this call, and the phone’s microphone is off. The call’s sound now goes to the voice provider, and what your AI writes here is said to the caller. Join this meeting to hear it and speak, or read along here; “Talk myself” gives the call to you.';
export const STOPPED = 'Your AI stopped. The caller hears you now.';
const LEFT = 'Your AI left the call. The caller hears you now.';
const ENDED = 'Your AI left the call. Nobody else was on the line, so Autark hung up.';
const OVER = 'Your AI is no longer on this call.';
export const NOT_ANSWERING = 'Your AI does not answer this call. It rings for you.';

/** `ended`: the phone reported the end of an ordinary call the AI is still on; it closes once the AI is off it. */
export interface OpenCall { call: string; personId: string; meetingId: string; phone: string; state: 'ringing' | 'active'; startedAt: number; can?: AppCallAction[]; rebound?: true; helper?: CallHelper; ended?: true }
/** `answers`: the person switched the app on for this agent. `alone`: the AI answers or answered it, and nobody else is on the line. */
export interface CallHelper { agentId: string; app: string; as?: string; notified?: true; company?: true; answers?: true; alone?: true }

export function standing(s: RuntimeServices, meetingId: string): boolean {
  const chat = s.chats.get(meetingId);
  return chat !== undefined && !chat.archivedAt;
}

export function sayLine(s: RuntimeServices, meetingId: string, text: string): void {
  s.chats.status(meetingId, { type: 'note', text });
}

const isOrdinary = (open: OpenCall): boolean => !!open.helper && ordinary(open.helper.app);

export class AiOnCall {
  private watch: unknown;
  private stopped = false;
  private talk: AppCallTalk | undefined;
  private readonly s: RuntimeServices;
  private readonly timers: Timers;

  /** Hangs up a call only the AI was on; false where the phone offers no button for it. */
  private readonly hangUp: (id: string, open: OpenCall) => Promise<boolean>;

  /** The AI is off an ordinary call: one the phone already reported as ended closes. */
  private readonly off: (id: string) => void;

  constructor(s: RuntimeServices, timers: Timers, hangUp: AiOnCall['hangUp'], off: AiOnCall['off']) {
    this.hangUp = hangUp;
    this.off = off;
    this.s = s;
    this.timers = timers;
  }

  through(talk: AppCallTalk): void { this.talk = talk; }

  talking(meetingId: string): boolean { return !!this.talk?.talking(meetingId); }

  /** An ordinary phone call the AI answered: the helper on the phone holds it. */
  holds(open: OpenCall): boolean { return !!this.talk?.holds(open.meetingId); }

  /** No authority travels in a wake. Check the current choice, room and phone again at the moment of use. */
  allowed(id: string, open: OpenCall, agentId: string): boolean {
    const { helper, personId, meetingId } = open;
    const s = this.s;
    if (!helper || helper.agentId !== agentId || open.rebound || open.startedAt <= s.clock.now() - APP_CALL_OPEN_MS
      || personId !== HUMAN_ID || callHelper(s, personId, helper.app) !== agentId) return false;
    const chat = s.chats.get(meetingId);
    if (!chat || chat.archivedAt || chat.settings.guests !== 'off' || !chat.settings.source) return false;
    if (helper.company ? !chat.settings.everyone : chat.settings.meeting !== 'restricted' || chat.settings.room || chat.settings.everyone) return false;
    const rule = listRules(s, personId, agentId).find((entry) => entry.app === helper.app);
    // The meeting's title is the caller's name where no own name replaced it, so a word about them since the ring counts too.
    if (!rule || (helper.company && !rule.company) || callerMode(s, personId, helper.app, rule.mode, helper.as ?? chat.title, agentId) !== 'agent') return false;
    const members = s.chats.members(meetingId).filter((member) => !member.leftAt);
    if ((!helper.company && members.length !== 2) || !members.some((m) => m.memberId === agentId && m.kind === 'agent')
      || !members.some((m) => m.memberId === personId && m.kind === 'human')) return false;
    const phone = new DevicesRepo(s.db).get(id.slice(0, id.indexOf('/')));
    return !!phone?.publicKey && phone.kind === 'phone' && !phone.revokedAt
      && personOf({ db: s.db, numbers: () => s.numbers }, phone.id) === '';
  }

  /** An ordinary call can only be answered by the AI, not handed to it later. */
  talkable(id: string, open: OpenCall): boolean {
    return open.state === 'active' && (!!open.helper?.alone || !isOrdinary(open)) && this.may(id, open);
  }

  /** The same while it still rings, for a call the AI answers. */
  may(id: string, open: OpenCall): boolean {
    // An ordinary phone call only where the person chose this agent for them: one that is just told of calls never answers it.
    return !!this.talk && !!open.helper && (!DIALERS.has(open.helper.app) || (isOrdinary(open) && !!open.helper.answers))
      && this.allowed(id, open, open.helper.agentId);
  }

  show(open: OpenCall, talk: AppCallSource['talk']): void {
    const chat = this.s.chats.get(open.meetingId);
    const source = chat?.settings.source;
    if (chat && !chat.archivedAt && source && source.talk !== talk) this.s.chats.update(open.meetingId, { settings: { source: { ...source, talk } } }, open.personId);
  }

  /** The AI's voice onto the call; why it cannot is said in the meeting and returned. `answer`: it still rings. */
  async letTalk(id: string, open: OpenCall, answer?: TalkTarget['answer']): Promise<string | undefined> {
    const talk = this.talk!;
    const { meetingId } = open;
    if (talk.talking(meetingId)) return undefined;
    this.show(open, 'connecting'); // the owner is still the one on the line
    const label = this.s.chats.get(meetingId)?.settings.source?.label ?? '';
    const deviceId = id.slice(0, id.indexOf('/'));
    const sim = isOrdinary(open) ? { deaf: deafBuild(this.s, deviceId), heard: (deaf: string | undefined) => setDeafBuild(this.s, deviceId, deaf) } : undefined;
    const started = talk.start({ meetingId, deviceId, agentId: open.helper!.agentId, app: open.helper!.app, label, answer, sound: (heard) => this.sound(id, meetingId, heard), sim }, (left, why) => void this.left(id, meetingId, left, why));
    if (talk.talking(meetingId)) this.guard(id);
    let result: TalkStart;
    try { result = await started; } catch (error) {
      this.s.log.warn('the AI did not get onto the call', { error: String(error) });
      talk.stop(meetingId);
      result = { why: 'Your AI cannot talk on this call: it did not start.' };
    }
    if (this.stopped) return 'It was stopped before it started.';
    const now = new KvRepo(this.s.db).get<OpenCall>(OPEN_CALLS_NS, id);
    const still = now?.meetingId === meetingId && this.talkable(id, now);
    if (result === 'stopped') {
      // whoever stopped it has set the meeting right, unless not: never leave it saying the AI is on its way
      if (now?.meetingId === meetingId && !talk.talking(meetingId) && this.s.chats.get(meetingId)?.settings.source?.talk === 'connecting') this.show(now, still ? 'ready' : undefined);
      return 'It was stopped before it started.';
    }
    if (result === 'talking') {
      if (!talk.talking(meetingId)) return undefined; // already over again: said by whoever ended it
      if (still) {
        this.show(now!, 'talking');
        sayLine(this.s, meetingId, sim ? TALKING_ORDINARY : TALKING);
      } else this.cutOff(open);
      return undefined;
    }
    if (sim && now?.meetingId === meetingId) {
      // no hanging up from here: the helper did where it had answered, and else the call is the person's
      new KvRepo(this.s.db).set(OPEN_CALLS_NS, id, { ...now, helper: now.helper && { ...now.helper, alone: undefined } }, this.s.clock.now());
      this.show(now, undefined);
      const why = result.ended ? `${result.why} It had to answer the call to find out, so the call was hung up.` : now.state === 'ringing' ? `${result.why} It rings for you.` : result.why;
      if (standing(this.s, meetingId)) sayLine(this.s, meetingId, why);
      if (result.ended) announceCall(this.s, now.personId, '', { id: meetingId, title: 'A call was hung up', body: why });
      this.off(id);
    } else if (now?.meetingId === meetingId && standing(this.s, meetingId)) {
      this.show(now, still ? 'ready' : undefined);
      sayLine(this.s, meetingId, now.state === 'ringing' ? `${result.why} It rings for you.` : result.why);
      if (answer && now.state === 'active' && now.helper?.alone) await this.left(id, meetingId); // answered, and then the AI was not there
    }
    return result.why;
  }

  /** The owner (or the agent for them) talks again. */
  takeBack(open: OpenCall): void {
    const rings = open.state === 'ringing' && !this.holds(open);
    this.silence(open, rings ? NOT_ANSWERING : 'You’re talking now.', true);
    const kv = new KvRepo(this.s.db);
    for (const { key, value } of kv.list<OpenCall>(OPEN_CALLS_NS)) { // the owner is there from here on: nothing hangs up any more
      if (value.meetingId === open.meetingId && value.helper?.alone) kv.set(OPEN_CALLS_NS, key, { ...value, helper: { ...value.helper, alone: undefined } }, this.s.clock.now());
    }
    if (this.s.chats.get(open.meetingId)?.settings.source?.talk) this.show(open, rings || isOrdinary(open) ? undefined : 'ready');
    this.closeEnded(open);
  }

  private closeEnded(open: OpenCall): void {
    for (const { key, value } of new KvRepo(this.s.db).list<OpenCall>(OPEN_CALLS_NS)) if (value.meetingId === open.meetingId && value.ended) this.off(key);
  }

  /** What the line hears of the app. An app heard before is only a quiet caller. */
  private sound(id: string, meetingId: string, heard: boolean): void {
    const open = new KvRepo(this.s.db).get<OpenCall>(OPEN_CALLS_NS, id);
    if (open?.meetingId !== meetingId || !open.helper) return;
    const { app, alone } = open.helper;
    if (isOrdinary(open)) { // talk.ts keeps it, by phone
      if (heard) return;
      this.silence(open);
      sayLine(this.s, meetingId, 'Your AI cannot hear ordinary calls on this phone: no sound of them reaches Autark. They ring for you from now on.');
      void this.left(id, meetingId);
      return;
    }
    if (heard) { setAppSound(this.s, open.personId, app, true); return; }
    if (appSound(this.s, open.personId, app)) return;
    if (alone) setAppSound(this.s, open.personId, app, false); // the line stood before the call did: nothing more can be done
    this.silence(open);
    const label = this.s.chats.get(meetingId)?.settings.source?.label ?? 'this app';
    sayLine(this.s, meetingId, alone ? `Your AI cannot hear ${label} on this phone: no sound of it reaches Autark. Its calls ring for you from now on.`
      : `Your AI cannot hear this ${label} call. It may hear one it answers itself: choose it for ${label} in the settings, under Calls from your phone.`);
    void this.left(id, meetingId);
  }

  /** Ends the AI's part at once, with a line where the meeting still stands. `keep`: the person has the call from now on; an
   *  ordinary one the AI answered is hung up without it. */
  silence(open: OpenCall, text?: string, keep?: boolean): boolean {
    if (!this.talk?.talking(open.meetingId)) return false;
    this.timers.clear(this.watch);
    this.talk.stop(open.meetingId, keep);
    if (text && standing(this.s, open.meetingId)) sayLine(this.s, open.meetingId, text);
    return true;
  }

  /** The AI is taken off a call without the owner's tap: who was not on the line any more hears it on the phone too. */
  cutOff(open: OpenCall): void {
    const was = this.s.chats.get(open.meetingId)?.settings.source?.talk;
    const held = this.holds(open);
    if (isOrdinary(open)) {
      if (this.silence(open, held ? ENDED : NOT_ANSWERING) && held) this.announceEnded(open);
      this.show(open, undefined);
      this.closeEnded(open);
      return;
    }
    if (this.silence(open, STOPPED) && was === 'talking') this.announceLeft(open);
    this.show(open, undefined);
  }

  /** A meeting that still says the AI talks, or is on its way, after an end of the runtime. */
  recover(): void {
    for (const { key, value } of new KvRepo(this.s.db).list<OpenCall>(OPEN_CALLS_NS)) {
      const said = this.s.chats.get(value.meetingId)?.settings.source?.talk;
      if ((said !== 'talking' && said !== 'connecting') || this.talk?.talking(value.meetingId)) continue;
      if (said === 'talking') void this.left(key, value.meetingId);
      else this.show(value, this.talkable(key, value) ? 'ready' : undefined); // it never was on: the owner stayed on the line
    }
  }

  /** The runtime ends: no AI stays on a call. The meeting keeps saying it talks: recover() tells the owner at the next start. */
  stop(): void {
    this.stopped = true;
    if (!this.talk) return;
    for (const { value } of new KvRepo(this.s.db).list<OpenCall>(OPEN_CALLS_NS)) this.silence(value);
  }

  private announceLeft(open: OpenCall): void {
    announceCall(this.s, open.personId, '', { id: open.meetingId, title: 'Your AI left the call', body: LEFT });
  }

  private announceEnded(open: OpenCall): void {
    announceCall(this.s, open.personId, '', { id: open.meetingId, title: 'Your AI left the call', body: ENDED });
  }

  /** It ended by itself while the call goes on: the owner is on the line again and must know it. Where the AI had answered
   *  alone, an open microphone nobody knows of would stay, so the call ends; the helper of an ordinary one does that itself,
   *  unless the call was over or the person had taken another (`itself`). `why`: what the meeting hears about it first. */
  private async left(id: string, meetingId: string, itself?: true, why?: string): Promise<void> {
    const open = new KvRepo(this.s.db).get<OpenCall>(OPEN_CALLS_NS, id);
    if (open?.meetingId !== meetingId || !standing(this.s, meetingId)) return;
    if (why) sayLine(this.s, meetingId, why);
    if (isOrdinary(open)) {
      this.show(open, undefined);
      if (!itself || !open.ended) sayLine(this.s, meetingId, itself ? OVER : ENDED);
      if (!itself) this.announceEnded(open);
      this.off(id);
      return;
    }
    this.show(open, this.talkable(id, open) ? 'ready' : undefined);
    if (open.helper?.alone && !this.stopped) {
      if (await this.hangUp(id, open).catch(() => false)) {
        if (standing(this.s, meetingId)) sayLine(this.s, meetingId, ENDED);
        this.announceEnded(open);
        return;
      }
      if (!standing(this.s, meetingId)) return;
    }
    sayLine(this.s, meetingId, LEFT);
    this.announceLeft(open);
  }

  private guard(id: string): void {
    this.timers.clear(this.watch);
    this.watch = this.timers.set(() => {
      const open = new KvRepo(this.s.db).get<OpenCall>(OPEN_CALLS_NS, id);
      if (!open || !this.talk?.talking(open.meetingId)) return;
      if (this.may(id, open)) { this.guard(id); return; }
      this.cutOff(open);
    }, TALK_CHECK_MS);
  }
}
