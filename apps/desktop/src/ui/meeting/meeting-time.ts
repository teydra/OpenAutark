// A meeting's time on screen (settings.when, shared/model/meeting.ts): the words for it ("Tomorrow 14:00–14:30"), the
// form's start field and lengths, which meetings are still ahead, and when the Upcoming list has to be asked again.
// Owns: these pure rules. Never: the store, rpc, the DOM or a clock – callers pass the time and zone.

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { MAX_MEETING_MS, isRestricted, whenOf, type MeetingWhen, type UpcomingMeeting } from '../../shared/model/meeting.ts';
import { wallOf } from '../../shared/text/when.ts';
import { clockText, dayWord } from '../tasks/when-text.ts';

const MIN = 60_000;
export const DEFAULT_MINUTES = 30;
const LENGTHS = [15, 30, 45, 60, 90, 120];

/** "30 min", "1 hour", "1.5 hours", "2 days", "1 h 15 min". */
export function lengthText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 1440 === 0) return minutes === 1440 ? '1 day' : `${minutes / 1440} days`;
  if (minutes % 30 === 0) return minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The lengths to pick from; a meeting's own length, set by an agent say, is one of them too. */
export function lengthOptions(current: number): Array<{ value: string; label: string }> {
  const all = LENGTHS.includes(current) ? LENGTHS : [...LENGTHS, current].sort((a, b) => a - b);
  return all.map((minutes) => ({ value: String(minutes), label: lengthText(minutes) }));
}

/** What a datetime-local field shows: the device's own wall time. */
export function startInput(at: number, zone?: string): string {
  return `${wallOf(at, zone).date}T${clockText(at, zone)}`;
}

/** The time a datetime-local start and a length make; undefined while the start is empty or not a time. */
export function whenFromInput(start: string, minutes: number): MeetingWhen | undefined {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(start)) return undefined;
  const at = new Date(start).getTime();
  return whenOf({ start: at, end: at + Math.min(minutes * MIN, MAX_MEETING_MS) });
}

/** What the form starts with: the meeting's time while it is not over, else the next half hour. */
export function timeDraft(when: MeetingWhen | undefined, now: number): { start: string; minutes: number } {
  if (when && when.end > now) return { start: startInput(when.start), minutes: Math.round((when.end - when.start) / MIN) };
  return { start: startInput(Math.ceil((now + MIN) / (30 * MIN)) * 30 * MIN), minutes: DEFAULT_MINUTES };
}

/** "Today 14:00–14:30", "Sat 9 Jan 23:30–Sun 10 Jan 00:30". */
export function meetingTimeText(when: MeetingWhen, now: number, zone?: string): string {
  const today = wallOf(now, zone).date;
  const day = wallOf(when.start, zone).date;
  const endDay = wallOf(when.end, zone).date;
  return `${dayWord(day, today)} ${clockText(when.start, zone)}–${endDay === day ? '' : `${dayWord(endDay, today)} `}${clockText(when.end, zone)}`;
}

/** An Upcoming row's line: a running meeting says until when. */
export function upcomingLine(when: MeetingWhen, now: number, zone?: string): string {
  if (when.start > now) return meetingTimeText(when, now, zone);
  const today = wallOf(now, zone).date;
  const endDay = wallOf(when.end, zone).date;
  return `Now · until ${endDay === today ? '' : `${dayWord(endDay, today)} `}${clockText(when.end, zone)}`;
}

/** The answered list without what ended since, narrowed by the page's search. */
export function stillAhead(meetings: readonly UpcomingMeeting[], now: number, query = ''): UpcomingMeeting[] {
  const q = query.trim().toLowerCase();
  return meetings.filter((meeting) => meeting.end > now && (!q || meeting.title.toLowerCase().includes(q)));
}

/** Changes exactly when a meeting's time, name, access or presence does – not with every message in its chat. */
export function upcomingKey(chats: readonly Pick<ConversationSummary, 'id' | 'title' | 'settings' | 'archivedAt'>[]): string {
  return chats.flatMap((chat) => {
    const when = whenOf(chat.settings.when);
    return when && !chat.archivedAt ? [[chat.id, when.start, when.end, isRestricted(chat.settings), chat.title].join(' ')] : [];
  }).sort().join('\n');
}
