// Unmounted. Only a backend adapter bound to the authenticated session can supply this port.
// A must check the rollout, real viewer and company membership before opening a snapshot.
// For each opaque ref it must check canonical company visibility (including the quest),
// source visibility and native origin before granting a reader. Never pass raw calendar.list
// rows, mirrored events, user work or a client-supplied scope. No grant means no field reads.
// Owns: projecting authorized company facts into days. Never: grants, storage or provider reads.
import type { CompanyDay, CompanyGroup, CompanyWindow } from '../../shared/model/company-calendar.ts';
import { isDayOnly } from '../../shared/model/day-settings.ts';
import { addDays, wallOf, wallTime } from '../../shared/text/when.ts';

export type CompanyFact =
  | { kind: 'event'; title: string; startAt: number; endAt: number; allDay: boolean }
  | { kind: 'work'; id: string; title: string; external: boolean; at?: number; minutes?: number;
      completedAt?: number; result?: string; quest?: { id: string; title: string } };

export interface VerifiedCompanyProjection {
  zone: string;
  refs: Iterable<string>;
  authorize(ref: string): (() => CompanyFact) | undefined;
}

const line = (value: string) => value.replace(/\s+/gu, ' ').trim();

/** One synchronous snapshot. Work uses the agent row's external at and done result.summary.
 * The adapter resolves a quest's own group and supplies only its own result for that row. */
export function companyOverlay(
  request: CompanyWindow,
  openVerified: () => VerifiedCompanyProjection | undefined,
): CompanyDay[] {
  if (request.enabled !== true) return [];
  const source = openVerified();
  if (!source) return [];
  const { zone } = source;
  const days = new Map<string, CompanyDay>();
  const bounds = [...new Set(request.dates)].map(date => {
    const day: CompanyDay = { date, marks: [], finished: 0 };
    days.set(date, day);
    return { day, start: wallTime(date, 0, zone), end: wallTime(addDays(date, 1), 0, zone) };
  });
  const groups = new Map<string | undefined, CompanyGroup>();
  const counted = new Set<string>();
  for (const ref of source.refs) {
    const read = source.authorize(ref);
    if (!read) continue;
    const row = read();
    if (row.kind === 'event') {
      const { startAt, endAt, allDay } = row;
      for (const { day, start, end } of bounds) {
        if (startAt < endAt && startAt < end && endAt > start) {
          day.marks.push({ kind: 'event', title: line(row.title), startAt, endAt, allDay });
        }
      }
      continue;
    }
    if (row.kind !== 'work') continue;
    if (row.external === true && row.at !== undefined) {
      const day = days.get(wallOf(row.at, zone).date);
      if (day) {
        const title = line(row.title);
        day.marks.push(isDayOnly(row, zone)
          ? { kind: 'deadline', title, allDay: true }
          : { kind: 'deadline', title, allDay: false, at: row.at });
      }
    }
    if (row.completedAt === undefined || counted.has(row.id)) continue;
    const day = days.get(wallOf(row.completedAt, zone).date);
    if (!day) continue;
    counted.add(row.id);
    day.finished++;
    if (request.expandedDate !== day.date) continue;
    const key = row.quest?.id;
    let group = groups.get(key);
    if (!group) {
      group = { quest: row.quest ? line(row.quest.title) : 'No quest', results: [] };
      groups.set(key, group);
      (day.groups ??= []).push(group);
    }
    group.results.push(line(row.result ?? '') || 'No result recorded');
  }
  return [...days.values()];
}
