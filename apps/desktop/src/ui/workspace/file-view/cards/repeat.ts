// An invitation's simple repeat patterns in words. A complicated rule is better shown as given than partly explained.
// Owns: the repeat line. Never: generates dates or expands a series.

const days = new Map(Object.entries({
  MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday', SU: 'Sunday',
}));
const units = new Map(Object.entries({
  YEARLY: 'year', MONTHLY: 'month', WEEKLY: 'week', DAILY: 'day', HOURLY: 'hour', MINUTELY: 'minute', SECONDLY: 'second',
}));

export function repeats(value: string, when: (until: string, zone?: string) => string, zone?: string): string {
  if (value.length > 256) return value;
  const parts = new Map<string, string>();
  for (const pair of value.toUpperCase().split(';')) {
    const [key, val, extra] = pair.split('=');
    if (!val || extra !== undefined || parts.has(key) || !['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'WKST'].includes(key)) return value;
    parts.set(key, val);
  }
  const freq = parts.get('FREQ') ?? '';
  const unit = units.get(freq);
  const every = parts.get('INTERVAL') ?? '1';
  const count = parts.get('COUNT');
  const until = parts.get('UNTIL');
  const week = parts.get('BYDAY');
  const month = parts.get('BYMONTHDAY');
  // The first day of the week only decides which weeks count when some are left out.
  if (parts.has('WKST') && freq === 'WEEKLY' && every !== '1') return value;
  if (!unit || !/^[1-9]\d*$/.test(every) || count && (!/^[1-9]\d*$/.test(count) || until)) return value;
  let text = every === '1' ? 'Every ' + unit : 'Every ' + every + ' ' + unit + 's';
  if (week) {
    const names = week.split(',').map((code) => days.get(code));
    if (freq !== 'WEEKLY' || names.includes(undefined)) return value;
    text += ' on ' + names.join(', ');
  }
  if (month) {
    if (freq !== 'MONTHLY' || !/^([1-9]|[12]\d|3[01])$/.test(month)) return value;
    text += ' on day ' + month;
  }
  if (count) text += ' · ' + count + (count === '1' ? ' occurrence' : ' occurrences');
  if (until) text += ' until ' + when(until, zone);
  return text;
}
