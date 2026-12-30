// What the page believes of the phone app's answers and events about friends: the shapes of shared/model/friends.ts and
// nothing beside them (my-id/phone-answers.ts does the same for the devices). A friend's name and lines are a stranger's
// words: they stay text, and a line that came too long is cut, not refused.
// Owns: reading one answer or event. Never: a guess – what has not its shape is no answer.

import { FRIEND_TEXT_MAX, MAX_FRIENDS } from '../../../shared/model/friends.ts';
import type { Friend, FriendCalled, FriendCallEnd, FriendCallStep, FriendChat, FriendCode, FriendEntered, FriendLine, Friends, FriendStop } from '../../../shared/model/friends.ts';

type Fields = Record<string, unknown>;
const STOPS: readonly FriendStop[] = ['silent', 'late', 'wrong', 'declined', 'busy', 'own', 'ended'];
const STEPS: readonly FriendCallStep[] = ['ring', 'take', 'offer', 'answer', 'end'];
const ENDS: readonly FriendCallEnd[] = ['hung', 'declined', 'taken', 'busy', 'blocked'];
const LINES = 500; // more than one page of a chat
const QR_CHARS = 200_000;
const SDP_CHARS = 60_000;

const fields = (value: unknown): Fields | undefined => (value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : undefined);
/** An identifier is whole or none at all. */
const mark = (value: unknown, max = 200): string | undefined => (typeof value === 'string' && value && value.length <= max ? value : undefined);
const words = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() ? value.slice(0, max) : undefined);
const count = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);
const digits = (value: unknown, places: number): string | undefined => (typeof value === 'string' && /^\d+$/.test(value) && value.length === places ? value : undefined);
const oneOf = <T extends string>(all: readonly T[], value: unknown): T | undefined => all.find((one) => one === value);
/** Only what is there: a missing field stays missing. */
const kept = <T extends object>(value: { [K in keyof T]: T[K] | undefined }): T => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
const each = <T>(value: unknown, max: number, read: (row: Fields) => T | undefined): T[] => (Array.isArray(value) ? value.slice(-max) : [])
  .map((row) => { const found = fields(row); return found && read(found); }).filter((row): row is T => row !== undefined);

const named = (row?: Fields): { id: string; name: string } | undefined => {
  const id = mark(row?.id);
  const name = words(row?.name, 80);
  return id && name ? { id, name } : undefined;
};

function friend(row: Fields): Friend | undefined {
  const who = named(row);
  if (!who) return undefined;
  const last = fields(row.last);
  const at = count(last?.at);
  const text = words(last?.text, 300);
  return kept<Friend>({ ...who, last: at !== undefined && text ? kept({ at, text, mine: last?.mine === true || undefined }) : undefined, unread: count(row.unread) || undefined });
}

export function readFriends(value: unknown): Friends | undefined {
  const row = fields(value);
  const is = oneOf(['in', 'no'] as const, row?.is);
  if (!row || !is) return undefined;
  const adding = fields(row.adding);
  const asking = fields(row.asking);
  const tap = fields(asking?.tap);
  const tapId = mark(tap?.id);
  const addingUntil = count(adding?.until);
  const askingUntil = count(asking?.until);
  return kept<Friends>({
    is, number: digits(row.number, 9), friends: each(row.friends, MAX_FRIENDS, friend),
    adding: addingUntil === undefined ? undefined : kept({ until: addingUntil, digits: digits(adding?.digits, 4), scanned: adding?.scanned === true || undefined, stop: oneOf(STOPS, adding?.stop) }),
    asking: askingUntil === undefined ? undefined : kept({ until: askingUntil, left: count(asking?.left), tap: tapId ? kept({ id: tapId, name: words(tap?.name, 80) }) : undefined }),
    added: named(fields(row.added)),
  });
}

function line(row: Fields): FriendLine | undefined {
  const id = mark(row.id);
  const at = count(row.at);
  return id && at !== undefined && typeof row.text === 'string'
    ? kept<FriendLine>({ id, at, text: row.text.slice(0, FRIEND_TEXT_MAX), mine: row.mine === true || undefined, got: row.got === true || undefined }) : undefined;
}

function entered(row: Fields): FriendEntered | undefined {
  if (row.ok === true) { const name = words(row.name, 80); return name ? { ok: true, name } : undefined; }
  const left = count(row.left);
  if (row.no === 'wrong') return left === undefined ? undefined : { no: 'wrong', left };
  return row.no === 'late' || row.no === 'ended' ? { no: row.no } : undefined;
}

function code(row: Fields): FriendCode | undefined {
  const url = mark(row.url, 300);
  const qrDataUrl = mark(row.qrDataUrl, QR_CHARS);
  const until = count(row.until);
  return url?.startsWith('https://') && qrDataUrl?.startsWith('data:image/') && until !== undefined ? { url, qrDataUrl, until } : undefined;
}

/** The app's answer to `myId.friend…`; undefined when it has not the shape of one. */
export function readFriendAnswer(method: string, value: unknown): unknown {
  const row = fields(value);
  switch (method) {
    case 'myId.friendEnter': return row && entered(row);
    case 'myId.friendCode': return row && code(row);
    case 'myId.friendChat': return Array.isArray(row?.lines) ? kept<FriendChat>({ lines: each(row.lines, LINES, line), more: row.more === true || undefined }) : undefined;
    case 'myId.friendSend': return row && line(row);
    case 'myId.friendCodeOff': case 'myId.friendRead': case 'myId.friendCall': return row && {};
    default: return readFriends(value);
  }
}

export function readFriendCalled(value: unknown): FriendCalled | undefined {
  const row = fields(value);
  const who = named(row);
  const device = mark(row?.device);
  const call = mark(row?.call);
  const step = oneOf(STEPS, row?.do);
  return who && device && call && step
    ? kept<FriendCalled>({ ...who, device, call, do: step, sdp: mark(row?.sdp, SDP_CHARS), why: oneOf(ENDS, row?.why) }) : undefined;
}
