// Owns: opt-in, invalidation and read-only placement. Never: caches company rows or grants access.
import { wallOf } from '../../shared/text/when.ts';
import { dayBounds, spanIn, type Span } from './calendar-model.ts';
import type { CompanyDay, CompanyWindow } from '../../shared/model/company-calendar.ts';

// One instance per viewer. The shell replaces its entire overlay on publish, never merges
// it into the personal calendar cache. Reset on viewer/permission change or unmount.
// Refresh on date, zone, expansion or source change, even if the dates stayed the same.
// A deferred loader must check the signal before opening a snapshot or reading fields.
export function companyLayer(
  load: (request: CompanyWindow, signal: AbortSignal) => Promise<CompanyDay[]>,
  publish: (days: CompanyDay[]) => void,
) {
  let pending: AbortController | undefined;
  let enabled = false;

  function reset() {
    enabled = false;
    pending?.abort();
    publish([]);
  }

  async function refresh(dates: readonly string[], expandedDate?: string) {
    pending?.abort();
    publish([]);
    if (!enabled) return;
    const current = new AbortController();
    pending = current;
    try {
      const days = await load({ enabled: true, dates: [...dates], expandedDate }, current.signal);
      if (!current.signal.aborted) publish(days);
    } catch (error) {
      if (!current.signal.aborted) throw error;
    } finally {
      if (pending === current) pending = undefined;
    }
  }

  return {
    get enabled() { return enabled; },
    optIn(dates: readonly string[]) {
      enabled = true;
      return refresh(dates);
    },
    reset,
    refresh,
  };
}

export interface CompanyPlacement {
  allDay: string[];
  deadlines: { label: string; minute: number }[];
  events: { label: string; span: Span }[];
}

/** Read-only marks. A deadline is a point, so it never blocks a duration or gets a drag handle. */
export function companyPlacement(enabled: boolean, day: CompanyDay, zone: string): CompanyPlacement {
  const view: CompanyPlacement = { allDay: [], deadlines: [], events: [] };
  if (!enabled) return view;
  const bounds = dayBounds(day.date, zone);
  for (const mark of day.marks) {
    const label = mark.kind === 'deadline' ? '⚑ ' + mark.title : mark.title;
    if (mark.allDay) view.allDay.push(label);
    else if (mark.kind === 'deadline') view.deadlines.push({ label, minute: wallOf(mark.at, zone).minutes });
    else {
      const span = spanIn(mark, bounds, zone);
      if (span) view.events.push({ label, span });
    }
  }
  return view;
}
