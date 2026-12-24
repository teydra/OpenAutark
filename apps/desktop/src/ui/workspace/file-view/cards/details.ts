// The words on one card. Date formatting and picture decoding wait until that card comes into view.
// Owns: the useful details in reading order, local picture bytes and safe tap targets. Never: imports or contacts anyone.

import { asciiBytes, fromBase64 } from '../mail/letters.ts';
import { viewByBytes } from '../view-file.ts';
import { dates, lengthOf } from './dates.ts';
import { pieces, plain, type Entry, type Field } from './read.ts';
import { repeats } from './repeat.ts';

export interface Row { label: string; text: string; href?: string }
interface Card { kind: string; title: string; subtitle?: string; photo?: Blob; rows: Row[]; status?: string }

function picture(value: string): Blob | undefined {
  if (/^data:image\/(?:jpeg|jpg|gif|webp|png);base64,/i.test(value)) value = value.slice(value.indexOf(',') + 1);
  if (!value || /[^A-Za-z0-9+/=\s_-]/.test(value)) return;
  const bytes = fromBase64(asciiBytes(value));
  if (viewByBytes(bytes.subarray(0, 16)) !== 'image') return;
  const type = bytes[0] === 255 ? 'jpeg' : bytes[0] === 137 ? 'png' : bytes[0] === 71 ? 'gif' : 'webp';
  return new Blob([bytes], { type: 'image/' + type });
}

function label(field: Field, groups: Map<string, string>, fallback: string): string {
  const special = field.group && groups.get(field.group);
  if (special) return special;
  const types = (field.params.get('TYPE') ?? '').toLowerCase().split(',').filter((t) => t && !/^(?:voice|pref|internet|quoted-printable)$/.test(t));
  const tag = types.join(' · ').replace(/\bcell\b/g, 'mobile');
  return tag ? tag[0].toUpperCase() + tag.slice(1) : fallback;
}

function mail(value: string): string | undefined {
  return /^[^\s@?&#%<>:,;]+@[^\s@?&#%<>:,;]+$/.test(value) ? 'mailto:' + value : undefined;
}

function contact(fields: Field[], get: (name: string) => string, calendar: ReturnType<typeof dates>): Card {
  const last = pieces(fields.find((f) => f.name === 'N')?.value ?? '');
  const name = [last[3], last[1], last[2], last[0], last[4]].filter(Boolean).join(' ');
  const org = pieces(fields.find((f) => f.name === 'ORG')?.value ?? '').filter(Boolean).join(' · ');
  const title = get('FN') || name || org || get('EMAIL') || get('TEL') || 'Contact';
  const subtitle = [get('TITLE'), org !== title && org].filter(Boolean).join(' · ');
  const rows: Row[] = [];
  let photo: Blob | undefined;
  const groups = new Map<string, string>();
  for (const f of fields) {
    if (f.name === 'X-ABLABEL' && f.group && f.value.length <= 128) groups.set(f.group, plain(f.value).replace(/^_\$!<(.*)>!\$_$/, '$1'));
  }
  for (const f of fields) {
    const tag = (fallback: string) => label(f, groups, fallback);
    if (f.name === 'PHOTO') { photo ??= picture(f.value); continue; }
    const value = plain(f.value);
    switch (f.name) {
      case 'TEL': {
        const text = value.replace(/^tel:/i, '');
        // "+43 (0) 664 …": from abroad that 0 is not dialled. Two numbers in one field are too long for a link.
        const number = text.replace(/^((?:\+|00)[\d\s]+)\(0\)/, '$1').replace(/[\s()./-]/g, '');
        const href = /^\+?\d{1,17}(?:;ext=\d+)?$/i.test(number) ? 'tel:' + number : undefined;
        rows.push({ label: tag('Phone'), text, href });
        break;
      }
      case 'EMAIL': {
        const text = value.replace(/^mailto:/i, '');
        rows.push({ label: tag('Email'), text, href: mail(text) });
        break;
      }
      case 'ADR': {
        const parts = pieces(f.value);
        const city = [parts[3], parts[4], parts[5]].filter(Boolean).join(' ');
        const text = [...parts.slice(0, 3), city, ...parts.slice(6)].filter(Boolean).join('\n') || f.params.get('LABEL')?.replaceAll('\\n', '\n');
        if (text) rows.push({ label: tag('Address'), text });
        break;
      }
      case 'BDAY': {
        const unknown = f.params.get('X-APPLE-OMIT-YEAR'); // an iPhone writes 1604 where nobody entered a year
        const noYear = unknown?.length === 4 && value.startsWith(unknown);
        rows.push({ label: 'Birthday', text: calendar.birthday(noYear ? '--' + value.slice(4) : value) });
        break;
      }
      case 'NOTE': rows.push({ label: 'Notes', text: value }); break;
      case 'URL': rows.push({ label: tag('Website'), text: value }); break;
      case 'NICKNAME': rows.push({ label: 'Nickname', text: value }); break;
      case 'ROLE': rows.push({ label: 'Role', text: value }); break;
      case 'LABEL': rows.push({ label: tag('Address'), text: value }); break;
    }
  }
  if (!photo && fields.some((f) => f.name === 'PHOTO')) rows.push({ label: 'Photo', text: 'No picture is available in this file.' });
  return { kind: 'Contact', title, subtitle, photo, rows };
}

const kinds = new Map(Object.entries({ VEVENT: 'Event', VTODO: 'Task', VFREEBUSY: 'Availability', VJOURNAL: 'Journal' }));
const statuses = new Map(Object.entries({
  CANCELLED: 'Cancelled', CONFIRMED: 'Confirmed', TENTATIVE: 'Tentative',
  COMPLETED: 'Completed', 'IN-PROCESS': 'In progress', 'NEEDS-ACTION': 'Needs action',
}));

function appointment(entry: Entry, get: (name: string) => string, calendar: ReturnType<typeof dates>): Card {
  const kind = kinds.get(entry.kind) ?? 'Event';
  const title = get('SUMMARY') || kind;
  const state = get('STATUS').toUpperCase();
  const status = entry.cancelled ? 'Cancelled' : statuses.get(state) ?? state;
  const rows: Row[] = [];
  const first = (name: string) => entry.fields.find((f) => f.name === name);
  const zone = (f: Field) => f.params.get('TZID');
  const start = first('DTSTART');
  const end = first('DTEND');
  const series = !!first('RRULE');
  const allDay = start && calendar.allDay(start.value, end?.value);
  if (allDay) rows.push({ label: 'All day', text: allDay });
  else {
    if (start) rows.push({ label: 'Starts', text: calendar.when(start.value, zone(start), series) });
    if (end) rows.push({ label: 'Ends', text: calendar.when(end.value, zone(end), series) });
  }
  const due = first('DUE');
  if (due) rows.push({ label: 'Due', text: calendar.when(due.value, zone(due), series) });
  if (get('DURATION')) rows.push({ label: 'Duration', text: lengthOf(get('DURATION')) });
  if (get('LOCATION')) rows.push({ label: 'Location', text: get('LOCATION') });
  for (const f of entry.fields) {
    const text = plain(f.value);
    switch (f.name) {
      case 'RRULE': rows.push({ label: 'Repeats', text: repeats(text, calendar.when, start && zone(start)) }); break;
      case 'RECURRENCE-ID': rows.push({ label: 'Original date', text: calendar.when(text, zone(f)) }); break;
      case 'EXDATE': case 'RDATE': {
        const values = text.split(',');
        const shown = values.length <= 32 ? values.map((v) => calendar.when(v, zone(f))).join('\n') : text;
        rows.push({ label: f.name === 'EXDATE' ? 'Except' : 'Also', text: shown });
        break;
      }
      case 'FREEBUSY': {
        const times = text.split(',');
        const shown = times.length <= 64 ? times.map((period) => {
          const [a, b] = period.split('/');
          if (!b) return period;
          return /^\+?P/i.test(b) ? calendar.when(a, zone(f)) + ' · ' + lengthOf(b) : calendar.range(a, b, zone(f));
        }).join('\n') : text;
        rows.push({ label: f.params.get('FBTYPE') ?? 'Busy', text: shown });
        break;
      }
      case 'ORGANIZER': case 'ATTENDEE': {
        const address = text.replace(/^mailto:/i, '');
        const who = f.params.get('CN');
        rows.push({
          label: f.name === 'ORGANIZER' ? 'Organizer' : 'Guest',
          text: who && who !== address ? who + '\n' + address : address,
          href: mail(address),
        });
        break;
      }
      case 'URL': rows.push({ label: 'Website', text }); break;
      case 'COMMENT': rows.push({ label: 'Comment', text }); break;
    }
  }
  if (get('DESCRIPTION')) rows.push({ label: 'Notes', text: get('DESCRIPTION') });
  return { kind, title, status, rows };
}

export function details(entry: Entry, calendar = dates()): Card {
  const get = (name: string) => plain(entry.fields.find((f) => f.name === name)?.value ?? '');
  const card = entry.kind === 'VCARD' ? contact(entry.fields, get, calendar) : appointment(entry, get, calendar);
  if (entry.limited) card.rows.push({ label: 'Preview', text: 'Some details are too large to show.' });
  if (card.title === card.kind && !card.rows.length && !card.subtitle && !card.photo && !card.status) {
    card.rows.push({ label: 'Preview', text: 'There are no readable details in this entry.' });
  }
  return card;
}
