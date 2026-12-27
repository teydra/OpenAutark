// One reading of an agent's meeting time for chat.open and chat.update, before either writes a chat.
// Owns: local time parsing and the duration default. Never: changes a meeting or its members.

import type { ToolContext } from '../types.ts';
import { whenOf, type MeetingWhen } from '../../../shared/model/meeting.ts';
import { dueText } from '../../context/time.ts';
import { dayZone } from '../../day/clock.ts';
import { parseWhen } from './util.ts';

export function meetingTime(ctx: ToolContext, start: string, end?: string, old?: MeetingWhen): { when: MeetingWhen; time: string } | { refused: string } {
  const now = ctx.services.clock.now();
  const zone = dayZone(ctx.services);
  const from = parseWhen(start, now, zone);
  const to = end ? parseWhen(end, now, zone) : from === undefined ? undefined : from + (old ? old.end - old.start : 3_600_000);
  const when = whenOf({ start: from, end: to });
  if (!when) return { refused: 'I need a start and a later end, at most 7 days long, e.g. start "2026-11-16T15:00", end "2026-11-16T15:30".' };
  if (when.end <= now) return { refused: 'That time is already over.' };
  return { when, time: `${dueText(when.start, zone, now)} to ${dueText(when.end, zone, now)}` };
}
