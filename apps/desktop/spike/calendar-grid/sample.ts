// The one sample week every candidate shows (invented names – no real data): Mon 7 to Sun 13 Dec 2026, overlaps,
// an all-day deadline, three days of road works, one instance of a weekly series, two calendars plus company deadlines.
// Times are wall times in Europe/Vienna; all-day ends are exclusive dates.

export type CalId = 'private' | 'club' | 'company';
export const CAL_COLOR: Record<CalId, string> = { private: 'var(--wf-c1)', club: 'var(--wf-c3)', company: 'var(--wf-c2)' };

export interface SampleEvent { id: string; title: string; cal: CalId; start: string; end: string; allDay?: boolean; recurring?: boolean }

let n = 0;
const ev = (day: number, from: string, to: string, title: string, cal: CalId, extra: Partial<SampleEvent> = {}): SampleEvent => {
  const date = `2026-12-${String(day).padStart(2, '0')}`;
  return { id: `e${++n}`, title, cal, start: `${date}T${from}`, end: `${date}T${to}`, ...extra };
};
const all = (first: number, afterLast: number, title: string, cal: CalId): SampleEvent => ({
  id: `e${++n}`, title, cal, allDay: true, start: `2026-12-${String(first).padStart(2, '0')}`, end: `2026-12-${String(afterLast).padStart(2, '0')}`,
});

export const SAMPLE: SampleEvent[] = [
  ev(7, '08:30', '10:45', 'Workshop', 'club'),
  ev(7, '11:15', '12:15', 'Picnic with Ada', 'private'),
  ev(7, '13:45', '14:15', 'Vet visit', 'private'),
  ev(7, '16:45', '18:15', 'Climbing', 'private'),
  ev(8, '09:15', '11:45', 'Museum shift', 'club'),
  ev(8, '11:00', '11:45', 'Optician', 'private'),
  ev(8, '12:45', '13:45', 'Garden plan', 'private'),
  all(8, 9, '⚑ Tax form due', 'company'),
  ev(9, '08:30', '10:45', 'Workshop', 'club'),
  ev(9, '11:00', '11:30', 'Bike repair', 'private'),
  ev(9, '11:00', '12:30', 'Pool session', 'private'),
  ev(9, '11:30', '12:00', 'Parcel pickup', 'private'),
  all(9, 12, 'Road works', 'private'),
  ev(10, '08:15', '09:30', 'Stock count', 'club'),
  ev(10, '09:00', '10:30', 'Budget check', 'private'),
  ev(10, '13:15', '14:15', 'Lecture', 'private'),
  ev(10, '14:45', '16:15', 'Choir practice', 'private'),
  ev(10, '18:45', '20:30', 'Board games', 'private'),
  ev(11, '08:30', '10:45', 'Workshop', 'club'),
  ev(11, '09:30', '09:45', '↻ Water plants', 'club', { recurring: true }),
  ev(11, '12:15', '12:45', 'Cutoff: order paint', 'company'),
  ev(11, '19:30', '21:15', 'Film night', 'private'),
  ev(12, '09:30', '10:30', 'Flea stall', 'private'),
  ev(12, '12:00', '13:15', 'Baking', 'private'),
  ev(12, '18:30', '20:00', 'Concert', 'private'),
  ev(13, '09:15', '12:30', 'Hike', 'private'),
  ev(13, '15:15', '16:00', 'Sort photos', 'private'),
];

/** `?view=week&date=2026-12-07&theme=dark` – the same switches on every page. */
export const params = new URLSearchParams(location.search);

// `?dst=1&date=2027-03-27`: the spring change in Vienna (Sun 28 Mar 2027, 02:00 → 03:00).
if (params.has('dst')) {
  SAMPLE.push(
    { id: 'd1', title: 'Before change', cal: 'private', start: '2027-03-27T10:00', end: '2027-03-27T11:00' },
    { id: 'd2', title: 'Night shift', cal: 'club', start: '2027-03-28T01:00', end: '2027-03-28T04:00' },
    { id: 'd3', title: 'Anchor', cal: 'company', start: '2027-03-29T12:00', end: '2027-03-29T13:00' },
  );
}
