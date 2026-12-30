// What the page believes of the phone app's My ID answers (door.ts): the shapes of shared/model/my-id.ts and nothing beside
// them. Of new devices that ask it takes how many, which kind and until when – whatever else stands there (a name, a text) is
// dropped, because nobody has proved it yet.
// Owns: reading one answer. Never: a guess – what has not its shape is no answer.

import type { Methods } from '../../../shared/api/methods.ts';
import type { JoinStop, MyCompany, MyDevice, MyDeviceKind, MyId, MyIdAsking, MyIdEntered, MyIdFalls, MyIdHome, MyIdIs, MyIdJoining, MyIdNews, MyIdQr, MyLoad, MyLoadNo } from '../../../shared/model/my-id.ts';
import { picture } from '../../pwa/phone-companies.ts';
import { readFriendAnswer } from '../friends/answers.ts';
import type { MyIdMethod } from './door.ts';

type Fields = Record<string, unknown>;
const IS: readonly MyIdIs[] = ['ask', 'in', 'left', 'out', 'finished', 'lost', 'copied', 'sealed', 'newer'];
const STOPS: readonly JoinStop[] = ['no-match', 'two-ids', 'late', 'declined', 'nobody', 'full', 'scan', 'rest', 'offline', 'busy', 'old-app', 'removed', 'finished'];
const LISTED = 200; // more than a My ID can hold
const QR_CHARS = 200_000;
const ICON_CHARS = 48_000;
const REASONS: readonly MyLoadNo['reason'][] = ['late', 'claim', 'gone', 'loading', 'rights', 'removed', 'below', 'accept', 'busy'];

const fields = (value: unknown): Fields | undefined => (value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : undefined);
const text = (value: unknown, max = 80): string | undefined => (typeof value === 'string' && value.trim() ? value.slice(0, max) : undefined);
const count = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);
const kindOf = (value: unknown): MyDeviceKind | undefined => (value === 'pc' || value === 'phone' ? value : undefined);
const nine = (value: unknown): string | undefined => (typeof value === 'string' && /^\d{9}$/.test(value) ? value : undefined);
/** Only what is there: a missing field stays missing. */
const kept = <T extends object>(value: { [K in keyof T]: T[K] | undefined }): T => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
const each = <T>(value: unknown, read: (row: Fields) => T | undefined): T[] => (Array.isArray(value) ? value.slice(0, LISTED) : [])
  .map((row) => { const found = fields(row); return found && read(found); }).filter((row): row is T => row !== undefined);

const device = (row: Fields): MyDevice | undefined => {
  const key = text(row.key, 200) ?? (row.key === '' && row.here === true ? '' : undefined); // this device while its key opens
  return key === undefined ? undefined : kept<MyDevice>({
    key, name: text(row.name), kind: kindOf(row.kind), here: row.here === true || undefined, online: row.online === true || undefined,
    lastSeen: count(row.lastSeen), left: count(row.left), behind: row.behind === true || undefined,
  });
};

const news = (row: Fields): MyIdNews | undefined => {
  const id = text(row.id, 200);
  const at = count(row.at);
  const name = row.device === '' ? '' : text(row.device); // '': nobody here ever heard its name
  const what = row.what === 'added' || row.what === 'removed' || row.what === 'left' ? row.what : undefined;
  return id && at !== undefined && name !== undefined && what ? kept<MyIdNews>({ id, at, what, device: name, by: text(row.by), agent: text(row.agent) }) : undefined;
};

// The phone gives its own page an entry to answer. Never shorten an identifier or turn a malformed wait into a free pad.
const entryName = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const entry = (row?: Fields): MyIdAsking['entry'] => {
  if (!row || !entryName(row.group)) return undefined;
  if (row.waiting !== undefined) {
    if (!entryName(row.waiting) || row.checking !== undefined) return undefined;
    return { group: row.group, waiting: row.waiting };
  }
  if (row.checking === undefined) return { group: row.group };
  return row.checking === true ? { group: row.group, checking: true } : undefined;
};

/** Who came with the copied link: its answer goes back by this id. */
const tap = (row?: Fields): MyIdAsking['tap'] => (row && entryName(row.id) ? kept<NonNullable<MyIdAsking['tap']>>({ id: row.id, name: text(row.name) }) : undefined);

const asking = (row?: Fields): MyIdAsking | undefined => {
  const many = count(row?.count);
  const kind = row?.kind === 'both' ? 'both' : kindOf(row?.kind);
  const until = count(row?.until);
  return row && many && kind && until !== undefined ? kept<MyIdAsking>({ count: many, kind, until, entry: entry(fields(row.entry)), scanned: row.scanned === true || undefined, full: row.full === true || undefined,
    digits: row.digits === 4 ? 4 : undefined, left: count(row.left), tap: tap(fields(row.tap)) }) : undefined;
};

const joining = (row?: Fields): MyIdJoining | undefined => row && kept<MyIdJoining>({
  digits: typeof row.digits === 'string' && /^\d\d(\d\d)?$/.test(row.digits) ? row.digits : undefined,
  until: count(row.until), scanned: row.scanned === true || undefined, proved: row.proved === true || undefined, older: row.older === true || undefined,
  stop: STOPS.find((stop) => stop === row.stop), soon: row.soon === true || undefined, again: count(row.again),
});

/** A phone without a company: its user, once there is one. */
const home = (row?: Fields): MyIdHome | undefined => row && kept<MyIdHome>({ begin: undefined, name: text(row.name) });

/** Which own device its My ID comes from. */
const from = (row?: Fields): MyId['from'] => row && kept<NonNullable<MyId['from']>>({ name: text(row.name), there: row.there === true || undefined, asks: row.asks === true || undefined });

export function readMyId(value: unknown): MyId | undefined {
  const row = fields(value);
  const is = IS.find((known) => known === row?.is);
  if (!row || !is || !Array.isArray(row.devices) || !Array.isArray(row.news)) return undefined;
  if (row.number !== undefined && row.number !== null && !nine(row.number)) return undefined; // half an answer would empty the menu
  return kept<MyId>({
    is, number: nine(row.number), waits: row.waits === 'offline' || row.waits === 'soon' ? row.waits : undefined,
    devices: each(row.devices, device), companies: count(row.companies) ?? 0, outBy: text(row.outBy), asking: asking(fields(row.asking)),
    quiet: row.quiet === true || undefined, joining: joining(fields(row.joining)), home: home(fields(row.home)), news: each(row.news, news),
    from: from(fields(row.from)), twin: text(row.twin),
    elsewhere: undefined, // a phone has one place that speaks for its key
  });
}

const NO: ReadonlyArray<Extract<MyIdEntered, { no: string }>['no']> = ['no-match', 'two', 'full', 'none', 'scan'];

function readQr(row?: Fields): MyIdQr | undefined {
  const number = nine(row?.number);
  const url = text(row?.url, 2000);
  const qr = row?.qrDataUrl;
  return number && url && typeof qr === 'string' && qr.length <= QR_CHARS && qr.startsWith('data:image/') ? { number, url, qrDataUrl: qr } : undefined;
}

const falls = (row: Fields): MyIdFalls | undefined => {
  const key = text(row.key, 200);
  return key === undefined ? undefined : kept<MyIdFalls>({ key, name: text(row.name), kind: kindOf(row.kind), by: text(row.by), seen: count(row.seen) });
};

/** An identifier is taken whole or not at all. */
const whole = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value && value.length <= max ? value : undefined);
const names = (value: unknown): string[] => (Array.isArray(value) ? value.slice(0, LISTED) : []).flatMap((name) => text(name) ?? []);

const company = (row: Fields): MyCompany | undefined => {
  const key = whole(row.key, 64);
  const name = text(row.name);
  const also = names(row.also);
  return key && name ? kept<MyCompany>({
    key, name, icon: picture(row.icon, ICON_CHARS), on: text(row.on) ?? 'Another device', also: also.length ? also : undefined,
    shifted: row.shifted === true || undefined, off: row.off === true || undefined, adding: count(row.adding), load: undefined, // a phone gets a company at once, nothing fills up here
  }) : undefined;
};

const load = (row: Fields): MyLoad | undefined => {
  const id = whole(row.id, 64), holder = whole(row.holder, 200), person = whole(row.person, 200), key = whole(row.key, 64);
  const at = count(row.at), company = text(row.company), name = text(row.name), on = text(row.on);
  return id && holder && person && key && at !== undefined && company && name && on
    ? kept<MyLoad>({ id, holder, person, at, key, company, name, on, silent: names(row.silent), agent: text(row.agent), unconfirmed: row.unconfirmed === true || undefined }) : undefined;
};

/** How "Add to this device" ended. */
const ended = (row?: Fields): unknown => {
  if (row?.ok === true) { const id = whole(row.id, 64); return id && { ok: true, id }; }
  const reason = REASONS.find((known) => known === row?.reason);
  return row && reason && kept({ reason, on: text(row.on) ?? 'Another device', code: whole(row.code, 200), at: count(row.at), above: text(row.above) });
};

function answer(method: MyIdMethod, value: unknown): unknown {
  if (method.startsWith('myId.friend')) return readFriendAnswer(method, value);
  const row = fields(value);
  switch (method) {
    case 'myId.qr': return value === null ? null : readQr(row);
    case 'myId.falls': return Array.isArray(row?.falls) ? { falls: each(row.falls, falls) } : undefined;
    case 'myId.remove': return row?.ok === true ? { ok: true } : row?.no === 'changed' || row?.no === 'full' ? { no: row.no } : undefined;
    case 'myId.link': {
      const url = whole(row?.url, 300);
      return value === null ? null : url?.startsWith('https://openautark.com/my-id/#') ? { url } : undefined;
    }
    case 'myId.enter': case 'myId.own': {
      if (row?.ok === true) return { ok: true, device: text(row.device) ?? 'The new device' };
      const no = NO.find((known) => known === row?.no);
      return no && kept({ no, left: count(row?.left) });
    }
    case 'myId.decline': case 'myId.qrClosed': return row?.ok === true ? { ok: true } : undefined;
    case 'myId.companies': return Array.isArray(row?.rows) ? each(row.rows, company) : undefined;
    case 'myId.loads': return Array.isArray(row?.rows) ? { older: names(row.older), loads: each(row.loads, load), waiting: [] } : undefined;
    case 'myId.load': return ended(row);
    default: return readMyId(value);
  }
}

/** The app's answer to `method`; undefined when it has not the shape of one. */
export function readAnswer<K extends MyIdMethod>(method: K, value: unknown): Methods[K]['result'] | undefined {
  return answer(method, value) as Methods[K]['result'] | undefined;
}
