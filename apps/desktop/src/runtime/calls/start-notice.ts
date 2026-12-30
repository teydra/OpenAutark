// One silent "Meeting started · Join" notice per call start, to the people in a meeting's own member list: never a ring,
// never to who started it or is in already, never for a room with everyone in it. This PC's own person: one of their PCs
// sends, by turn, marked on synced data. A linked person's PC shows it on the desktop only, like meeting
// reminders: their phone hears it from the company when it is signed in there. The other members of a company
// meeting: every company PC sends once to the phones it holds – a person's phone is paired with one PC only.
// Owns: that notice. Never: opens or joins anything – the tap goes to the meeting's screen, which checks access.

import type { Timers } from '../../shared/flow/timers.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { callDevices, callRecord, callState, isNobodysLeg, type CallRecord } from '../../shared/model/call.ts';
import type { Message } from '../../shared/model/chat.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import { personsIn } from '../calendar/meetings.ts';
import { NoticedMarks } from '../calendar/noticed.ts';
import { ownChats } from '../chat/own-pair.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';
import { employeeMeetingTurn, TURN_MS } from '../devices/sync/home.ts';
import { fromCompany } from '../devices/sync/own-room.ts';
import { KvRepo } from '../store/kv.ts';
import { tell } from '../tasks/tell.ts';
import { callRecordOf, ownerPersonId } from './call-row.ts';

/** A call older than this when it is first heard of (after a sync or a start) is no news any more. */
const FRESH_MS = 5 * 60_000;
const SHOWN_MS = 10 * 60_000;
/** Give simultaneous joins time to reach the call row before notifying anyone. */
const SETTLE_MS = 5_000;
/** This PC told the other members of this call (kv, never synced). */
const TOLD = 'call.start.told';

interface Invited { title: string; persons: string[] }

/** The meeting's title and people; undefined for a chat this notice is not about. */
function invitedTo(s: RuntimeServices, id: string): Invited | undefined {
  const chat = s.chats.get(id);
  if (!chat?.settings || chat.archivedAt !== undefined || !isMeeting(chat.settings) || chat.settings.everyone) return undefined;
  return { title: chat.title?.trim() || 'Meeting', persons: personsIn(s.db, id, chat.settings) };
}

/** This PC's person in member lists; on a linked PC 'human' is its own person. */
export const me = (s: RuntimeServices): string => ownChats(s)?.me ?? HUMAN_ID;

/** Whether `person` is one of `present` (CallRecord.personId: the person on a PC, `user:<n>`). */
export function isAmong(s: RuntimeServices, person: string, present: ReadonlySet<string>): boolean {
  // On a linked PC the company's numbers still call the first CEO "human": this PC's own person is told by its own id alone.
  if (person === me(s)) return present.has(ownerPersonId(s));
  const n = s.numbers?.userOf(person)?.n;
  return n !== undefined && present.has(`user:${n}`);
}

function noticeFor(conversationId: string, callId: string, title: string): NotificationInput {
  return { kind: 'todo', tag: `call-start:${callId}`, title: 'Meeting started · Join', body: title, conversationId,
    route: `#/meeting/${encodeURIComponent(conversationId)}`, silent: true, closeAfterMs: SHOWN_MS };
}

/** Who started the call or is in it. */
export const presentIn = (call: CallRecord): Set<string> =>
  new Set([call.personId, ...callDevices(call).map((leg) => leg.personId)].filter((id): id is string => !!id));

/** A row can stand before anyone is in (a linked PC's Join reserves it on the company PC): that is no start yet. */
const begun = (call: CallRecord): boolean => callDevices(call).some((leg) => !isNobodysLeg(leg));

/** Watches call rows, this PC's and synced ones; returns the end of the watch. */
export function watchStarts(s: RuntimeServices, timers: Timers): () => void {
  const waits = new Map<string, { timer: unknown; seen: Set<string> }>(); // notices on their way: by call id (own person), others/<call id> (the rest)
  const failed = (error: unknown): void => s.log.warn('meeting start notice failed', { error: String(error) });

  // Keep the first deadline. Someone who joined and left during the wait already knows about the start.
  const later = (key: string, ms: number, conversationId: string, call: CallRecord, run: (meeting: Invited, seen: ReadonlySet<string>) => void): void => {
    const pending = waits.get(key);
    if (pending) {
      for (const id of presentIn(call)) pending.seen.add(id);
      return;
    }
    const seen = presentIn(call), callId = call.id;
    const timer = timers.set(() => {
      waits.delete(key);
      try {
        const current = callRecordOf(s, conversationId, callId), meeting = invitedTo(s, conversationId);
        if (!current || !meeting || callState(current, s.clock.now()) !== 'running') return;
        for (const id of presentIn(current)) seen.add(id);
        run(meeting, seen);
      } catch (error) { failed(error); }
    }, ms);
    waits.set(key, { timer, seen });
  };

  const look = (message: Message): void => {
    try {
      const call = callRecord(message);
      if (!call || call.ring || !begun(call)) return; // a ring rings by itself
      const now = s.clock.now();
      if (Math.abs(now - call.startedAt) > FRESH_MS || callState(call, now) !== 'running') return;
      const meeting = invitedTo(s, message.conversationId);
      if (!meeting) return;
      const pcOnly = fromCompany(s.db, message.conversationId);
      const { conversationId } = message, callId = call.id;
      if (!pcOnly) {
        const told = new KvRepo(s.db);
        if (!told.has(TOLD, callId)) later(`others/${callId}`, SETTLE_MS, conversationId, call, (current, seen) => {
          told.set(TOLD, callId, true, s.clock.now());
          for (const person of current.persons) {
            if (person !== me(s) && isPersonId(person) && !isAmong(s, person, seen)) tell(s, person, noticeFor(conversationId, callId, current.title), 'always');
          }
        });
      }
      const key = `call-start/${encodeURIComponent(call.id)}`;
      const marks = new NoticedMarks(s.db);
      if (!meeting.persons.includes(me(s)) || marks.has(key)) return;
      // In it or its starter: nothing to say, also once they left or while a turn waits.
      if (isAmong(s, me(s), presentIn(call))) { marks.markKey(key, now); return; }
      // Only this person's own PCs take turns: the mark does not reach anybody else's.
      const turn = employeeMeetingTurn(s, key);
      if (!turn) return;
      later(callId, SETTLE_MS + turn.ahead * TURN_MS, conversationId, call, (current, seen) => {
        if (marks.has(key) || !current.persons.includes(me(s)) || isAmong(s, me(s), seen)) return;
        marks.markKey(key, s.clock.now());
        s.notifications?.notify(noticeFor(conversationId, callId, current.title), pcOnly ? { pcOnly: true } : {});
      });
    } catch (error) {
      failed(error);
    }
  };

  const created = s.bus.on('message.created', look), updated = s.bus.on('message.updated', look);
  return () => {
    created(); updated();
    for (const { timer } of waits.values()) timers.clear(timer);
    waits.clear();
  };
}
