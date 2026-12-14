// Unmounted controls. The calendar shell places marks in its all-day strip and hour grid.
// Owns: the opt-in checkbox and daily result disclosure. Never: requests or retains work rows.
import { useId } from 'preact/hooks';
import type { CompanyDay } from '../../shared/model/company-calendar.ts';
import { dateText } from './when-text.ts';

export function CompanyToggle({ enabled = false, change }: {
  enabled?: boolean;
  change: (enabled: boolean) => void;
}) {
  return <label><input type="checkbox" checked={enabled}
    onChange={event => change(event.currentTarget.checked)} /> Company calendar</label>;
}

export function CompanyFinished({ enabled, day, expand }: {
  enabled: boolean;
  day: CompanyDay;
  expand: (date?: string) => void;
}) {
  const panel = useId();
  if (!enabled || !day.finished) return null;
  const expanded = !!day.groups?.length;
  return <div>
    <button type="button" aria-label={`${day.finished} finished on ${dateText(day.date)}`}
      aria-controls={panel} aria-expanded={expanded} onClick={() => expand(expanded ? undefined : day.date)}>
      {day.finished} finished
    </button>
    <div id={panel} hidden={!expanded}>
      {day.groups?.map(group => <section>
        <h3>{group.quest}</h3>
        <ul>{group.results.map(result => <li>{result}</li>)}</ul>
      </section>)}
    </div>
  </div>;
}
