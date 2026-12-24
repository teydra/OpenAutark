// An invitation's wall clock is not necessarily the reader's clock. A whole day, in particular, never moves.
// Owns: calendar dates in the page language, and a second clock where it differs from the reader's. Never: guesses a zone if the file
// names an unknown one; that time stays as written, with the zone's name.

// Frequent Windows names in invitations. Others stay beside the unchanged time.
const windows = new Map(Object.entries({
  'W. Europe': 'Europe/Berlin', 'Central Europe': 'Europe/Budapest', 'Central European': 'Europe/Warsaw',
  Romance: 'Europe/Paris', GMT: 'Europe/London', Greenwich: 'Atlantic/Reykjavik', GTB: 'Europe/Bucharest',
  FLE: 'Europe/Kyiv', 'E. Europe': 'Europe/Chisinau', Russian: 'Europe/Moscow', Turkey: 'Europe/Istanbul',
  Atlantic: 'America/Halifax', Eastern: 'America/New_York', Central: 'America/Chicago', Pacific: 'America/Los_Angeles',
  Mountain: 'America/Denver', 'US Mountain': 'America/Phoenix', Alaskan: 'America/Anchorage', Hawaiian: 'Pacific/Honolulu',
  Newfoundland: 'America/St_Johns', 'SA Pacific': 'America/Bogota', 'E. South America': 'America/Sao_Paulo',
  Tokyo: 'Asia/Tokyo', Singapore: 'Asia/Singapore', India: 'Asia/Kolkata', China: 'Asia/Shanghai', Korea: 'Asia/Seoul',
  Arabian: 'Asia/Dubai', Arab: 'Asia/Riyadh', Israel: 'Asia/Jerusalem', 'SE Asia': 'Asia/Bangkok',
  'South Africa': 'Africa/Johannesburg', 'E. Africa': 'Africa/Nairobi', Egypt: 'Africa/Cairo',
  'AUS Eastern': 'Australia/Sydney', 'E. Australia': 'Australia/Brisbane', 'W. Australia': 'Australia/Perth',
  'Cen. Australia': 'Australia/Adelaide', 'New Zealand': 'Pacific/Auckland',
}).map(([name, zone]) => [(name + ' Standard Time').toLowerCase(), zone]));

const day = 86_400_000;
const offsets = new Map<string, Intl.DateTimeFormat | null>();

function clock(zone: string): Intl.DateTimeFormat | null {
  if (offsets.has(zone)) return offsets.get(zone)!;
  let result: Intl.DateTimeFormat | null = null;
  try {
    result = new Intl.DateTimeFormat('en-GB', {
      timeZone: windows.get(zone.toLowerCase()) ?? zone, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
  } catch { /* Leave its clock as written. */ }
  if (offsets.size > 64) offsets.clear();
  offsets.set(zone, result);
  return result;
}

function wallTime(clock: Intl.DateTimeFormat, ms: number): number {
  const values: Record<string, number> = {};
  for (const part of clock.formatToParts(ms)) values[part.type] = Number(part.value);
  return Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute, values.second);
}

// Try the offsets on both sides of a clock change, earlier first. A skipped hour stays as written.
function instant(clock: Intl.DateTimeFormat, wall: number): number | undefined {
  for (const near of [wall - day, wall + day]) {
    const ms = wall - (wallTime(clock, near) - near);
    if (wallTime(clock, ms) === wall) return ms;
  }
  return undefined;
}

function dateParts(value: string) {
  const match = /^(\d{4})-?(\d\d)-?(\d\d)(?:T(\d\d):?(\d\d)(?::?(\d\d))?(Z)?)?$/i.exec(value);
  if (!match) return;
  const [, y, m, d, h, min, s, utc] = match;
  const wall = Date.UTC(+y, +m - 1, +d, Number(h ?? 0), Number(min ?? 0), Number(s ?? 0));
  const check = new Date(wall);
  if (check.getUTCFullYear() !== +y || check.getUTCMonth() !== +m - 1 || check.getUTCDate() !== +d) return;
  return { wall, timed: !!h, utc: !!utc, seconds: !!Number(s) };
}

/** "PT1H30M" in words; what is no such length stays as it stands. */
export function lengthOf(value: string): string {
  const match = /^\+?P(?:(\d{1,5})W)?(?:(\d{1,5})D)?(?:T(?:(\d{1,5})H)?(?:(\d{1,5})M)?(?:(\d{1,5})S)?)?$/i.exec(value);
  const words = ['week', 'day', 'hour', 'minute', 'second'].flatMap((unit, i) => {
    const count = Number(match?.[i + 1] ?? 0);
    return count ? [count + ' ' + unit + (count === 1 ? '' : 's')] : [];
  });
  return words.join(' ') || value;
}

export function dates(language?: string, local = new Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const cache = new Map<string, Intl.DateTimeFormat>();
  function formatter(kind: 'day' | 'birthday' | 'minute' | 'second', zone = 'UTC') {
    const key = zone + kind;
    let format = cache.get(key);
    if (!format) {
      format = new Intl.DateTimeFormat(language, {
        timeZone: zone, ...kind === 'birthday' ? { month: 'long', day: 'numeric' } : { dateStyle: 'full' },
        timeStyle: kind === 'minute' ? 'short' : kind === 'second' ? 'medium' : undefined,
      });
      cache.set(key, format);
    }
    return format;
  }
  const show = (ms: number, ...how: Parameters<typeof formatter>) => formatter(...how).format(ms);
  /** `series`: the time comes again, so one clock is enough only if the other never moves against it, whatever the season. */
  function when(value: string, zone = '', series = false): string {
    const parsed = dateParts(value);
    if (!parsed) return [value, zone].filter(Boolean).join(' ');
    const { wall, timed, utc, seconds } = parsed;
    if (!timed) return show(wall, 'day');
    const original = utc ? 'UTC' : zone;
    const style = seconds ? 'second' : 'minute';
    const written = show(wall, style);
    if (!original) return written;
    const source = clock(original);
    const ms = source && instant(source, wall);
    const there = written + ' · ' + original;
    if (!source || ms == null) return there;
    const here = show(ms, style, local);
    // UTC is how programs write a moment down, nobody's clock there; the reader's own time says it all.
    if ((utc || sameClock(source, ms)) && (!series || steady(source, ms))) return here;
    return here + ' · ' + local + '\n' + there;
  }
  /** Whether the reader's clock keeps its distance for a year from then on. Summer time can last seven months and end within weeks, a change for Ramadan lasts one: so every four weeks are asked. */
  function steady(source: Intl.DateTimeFormat, ms: number): boolean {
    const reader = clock(local);
    const apart = (at: number) => reader && wallTime(reader, at) - wallTime(source, at);
    return Array.from({ length: 13 }, (_, i) => ms + (i + 1) * 28 * day).every((at) => apart(at) === apart(ms));
  }
  function sameClock(source: Intl.DateTimeFormat, ms: number): boolean {
    const reader = clock(local);
    return !!reader && wallTime(reader, ms) === wallTime(source, ms);
  }
  /** From one time to another, the day named once where both lie on it. */
  function range(start: string, end: string, zone = ''): string {
    const [a, b] = [dateParts(start), dateParts(end)];
    const both = when(start, zone) + ' – ' + when(end, zone);
    if (!a?.timed || !b?.timed || a.utc !== b.utc) return both;
    const original = a.utc ? 'UTC' : zone;
    const style = a.seconds || b.seconds ? 'second' : 'minute';
    const span = (from: number, to: number, at?: string) => formatter(style, at).formatRange(from, to);
    if (b.wall <= a.wall) return both; // an end that is not after its start
    if (!original) return span(a.wall, b.wall);
    const source = clock(original);
    const [from, to] = [source && instant(source, a.wall), source && instant(source, b.wall)];
    const there = span(a.wall, b.wall) + ' · ' + original;
    if (!source || from == null || to == null) return there;
    const reader = clock(local);
    if (!reader || wallTime(reader, to) <= wallTime(reader, from)) return both; // the clock goes back in between: a span would show one time
    const here = span(from, to, local);
    // a clock change in between makes the span look an hour longer or shorter than it is: then UTC stands beside it
    const plain = a.utc ? wallTime(reader, to) - wallTime(reader, from) === to - from : sameClock(source, from) && sameClock(source, to);
    return plain ? here : here + ' · ' + local + '\n' + there;
  }
  function birthday(value: string): string {
    if (!value.startsWith('--')) return when(value);
    const date = dateParts('2000' + value.slice(2));
    return date ? show(date.wall, 'birthday') : value;
  }
  function allDay(start: string, end?: string): string | undefined {
    const first = dateParts(start);
    if (!first || first.timed) return;
    const next = end ? dateParts(end) : undefined;
    if (end && (!next || next.timed || next.wall <= first.wall)) return;
    const last = next && next.wall - day;
    const span = last != null && last !== first.wall ? ' – ' + show(last, 'day') : '';
    return show(first.wall, 'day') + span;
  }
  return { when, range, birthday, allDay };
}
