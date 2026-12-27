// STATUS.md's Devices part (identity-sync P9, 30.11.2026): one line per other device of the company, by its number – its
// link state and since when: linked, waiting (off or out of reach – what is for it waits), outdated (below the version
// floor, it links only for its update – devices/floor.ts), on hold (company/held-view.ts) or removed (shown for REMOVED_SHOWN_MS after the removal) – so
// the AI knows from the page which device is there (devices.list pings now). And one line per device with agents off that an
// agent still runs on: no turn starts for it there (agents/dispatcher.ts), so a person or an agent gives it another home.
// A PC's "since" is its link's: devices/mesh.ts writes lastSeenAt when the link comes up and when it closes. A phone's
// state is its phone link's (phone/linked.ts), waiting since it was last seen. A colleague's device (not linked until P6),
// a browser and a PC still pairing stay out. Times are UTC like the problems below them and never relative, so the page
// and the prompt's "System:" line stay the same until a state changes. The Sync line (identity-sync P6) names the devices
// that lag behind in the version-vector sync the same way, with their last complete link-up, and the files still to come
// (16.1.4), the first ten by name, so an agent that misses one knows: they come by themselves, so the line stays as good as
// it is without them.
// Owns: these facts, their lines and their words. Never: pings, or reads more than the device rows and the agents.

import type { RuntimeServices } from '../contracts.ts';
import type { StatusLine, StatusWord } from './status.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { cleanLabel } from '../accounts/plan-hold.ts';
import { DevicesRepo, type DeviceRecord } from '../devices/repo.ts';
import { sizeText } from '../devices/landing.ts';
import { linkQuality } from '../devices/link-quality.ts';
import type { WaitingFile } from '../devices/sync/lane-files.ts';
import { linkedPhones } from '../phone/linked.ts';
import { agentPlaces } from '../devices/agent-homes.ts';

/** A removed device keeps its line this long after its removal. */
export const REMOVED_SHOWN_MS = 7 * 24 * 60 * 60_000;

/** Another device of the company as STATUS.md says it. */
export interface DeviceFact {
  /** Its number in the devices list (the legend's); absent only before it got one. */
  n?: number;
  name: string;
  kind: 'pc' | 'phone';
  state: 'linked' | 'waiting' | 'outdated' | 'held' | 'removed';
  /** held: the removed device it came after, and who can still settle it – none: a person has to. */
  of?: string;
  waits?: string[];
  /** Since when it is in that state: a PC's link came up or closed, a phone was last seen, the removal. */
  since?: number;
  /** A linked PC's round trip now, and whether that is slow. */
  rttMs?: number;
  slow?: true;
  /** outdated: the version it runs ('' unknown). */
  version?: string;
  /** A phone another PC holds: that PC. */
  via?: string;
}

/** A device with agents off (as "3 Pixel") and the agents that still run there. */
export interface CommOnlyHome { device: string; agents: string[] }

/** identity-sync P6: a device of the company in the version-vector sync (devices/sync/health.ts) – how many changes its vector does not show yet, its last complete link-up, the lines this PC could not read for it (asked for again at each pull), and the files still to come from it. */
export interface SyncFact { n?: number; name: string; behind: number; linkedAt?: number; unread?: number; waiting?: readonly WaitingFile[] }

/** Entries that wait until their cause changes (devices/sync/health.ts stuckCounts). */
export interface SyncStuck { unreadable: number; refused: number }

const PART = 'Devices';
const line = (word: StatusWord, reason: string): StatusLine => ({ word, part: PART, reason });
const at = (ms: number): string => `${new Date(ms).toISOString().slice(5, 16).replace('T', ' ')} UTC`;
const since = (fact: DeviceFact): string => (fact.since !== undefined ? ` since ${at(fact.since)}` : '');
const numbered = (n: number | undefined, name: string): string => `${n !== undefined ? `${n} ` : ''}${name}`;

/** The Devices lines: each device in number order, then each device with agents off that an agent still runs on. */
export function deviceLines(devices: readonly DeviceFact[], homes: readonly CommOnlyHome[] = []): StatusLine[] {
  const out = devices.map((fact) => {
    const name = `${numbered(fact.n, fact.name)}${fact.kind === 'phone' ? ' (phone)' : ''}`;
    if (fact.state === 'linked') {
      return fact.slow
        ? line('fallback', `${name}: linked${since(fact)}, slow link (${fact.rttMs} ms) – calls take longer`)
        : line('ok', `${name}: linked${since(fact)}${fact.via ? ` through ${fact.via}` : ''}${fact.rttMs !== undefined ? ` (${fact.rttMs} ms)` : ''}`);
    }
    if (fact.state === 'waiting') return line('waits', `${name}: waiting${since(fact)} – ${fact.kind === 'pc' ? 'work for it waits until it is back' : 'it links again when it is on'}`);
    if (fact.state === 'outdated') {
      return line('needs you', `${name}: outdated${since(fact)} – runs ${fact.version ? `Autark ${fact.version}` : 'an older Autark'}, below the version floor, and links only for its update; update it on that PC (Settings › About)`);
    }
    if (fact.state === 'held') {
      const why = `${name}: on hold since ${fact.of ?? 'another device'} was removed`;
      return fact.waits?.length ? line('waits', `${why} – it links again once ${fact.waits.join(' or ')} confirms it, or a person presses Keep in Settings › Devices`) : line('needs you', `${why} – press Keep or Remove in Settings › Devices`);
    }
    return line('ok', `${name}: removed${since(fact)}`);
  });
  for (const home of homes) {
    const one = home.agents.length === 1;
    out.push(line('needs you', `${home.device} has agents off, yet ${home.agents.join(', ')} ${one ? 'runs' : 'run'} there – no turn starts for ${one ? 'it' : 'them'}; agents.update device moves ${one ? 'it' : 'them'} to another PC, or the person turns "Agents may work on this device" on there`));
  }
  return out;
}

/** The Sync line (identity-sync P6): every device holds every change, or which lag behind and their last complete link-up. */
export function syncLine(devices: readonly SyncFact[], stuck: SyncStuck = { unreadable: 0, refused: 0 }): StatusLine {
  const entries = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
  const waits = [
    stuck.unreadable ? `${entries(stuck.unreadable)} cannot be read on this PC and ${stuck.unreadable === 1 ? 'does' : 'do'} not sync – enter ${stuck.unreadable === 1 ? 'its value' : 'their values'} again in Settings › Secrets` : '',
    stuck.refused ? `${entries(stuck.refused)} from another device ${stuck.refused === 1 ? 'was' : 'were'} refused here – change ${stuck.refused === 1 ? 'it' : 'them'} on that device (the log names ${stuck.refused === 1 ? 'it' : 'them'})` : '',
  ].filter(Boolean);
  const lag = lagLine(devices);
  return waits.length ? { word: 'needs you', part: 'Sync', reason: [...waits, ...(lag.word === 'ok' ? [] : [lag.reason])].join('; ') } : lag;
}

/** So many waiting files of a device are named; the rest is counted. */
const NAMED = 10;
const leftText = (bytes: number): string => (bytes < 1024 ** 2 ? `${Math.ceil(bytes / 1024)} KB` : sizeText(bytes));

/** "; 12 files (31 MB) from 2 Tower still to come, bit by bit or at once over a direct link: film.bin (8 MB), … and 2 more" ('' when none is), and the ones something else holds up. */
function waitingText(devices: readonly SyncFact[]): string {
  const count = (files: readonly WaitingFile[]) => `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
  const names = (files: readonly WaitingFile[], say: (file: WaitingFile) => string) => `${files.slice(0, NAMED).map(say).join(', ')}${files.length > NAMED ? ` and ${files.length - NAMED} more` : ''}`;
  return devices.map(({ n, name, waiting = [] }) => {
    const [coming, failed] = [waiting.filter((file) => !file.failed), waiting.filter((file) => file.failed)];
    const left = coming.reduce((sum, file) => sum + file.left, 0);
    return [
      coming.length ? `; ${count(coming)} (${leftText(left)}) from ${numbered(n, name)} still to come, bit by bit or at once over a direct link: ${names(coming, (file) => `${excerpt(file.name)} (${leftText(file.left)})`)}` : '',
      failed.length ? `; ${count(failed)} from ${numbered(n, name)} could not be taken yet and ${failed.length === 1 ? 'is tried again by itself' : 'are tried again by themselves'} (the log says why): ${names(failed, (file) => excerpt(file.name))}` : '',
    ].join('');
  }).join('');
}

function lagLine(devices: readonly SyncFact[]): StatusLine {
  const behind = devices.filter((device) => device.behind > 0 || device.unread);
  if (!behind.length) return { word: 'ok', part: 'Sync', reason: `every device holds every change (${devices.map((device) => numbered(device.n, device.name)).join(', ')})${waitingText(devices)}` };
  const last = (fact: SyncFact) => (fact.linkedAt === undefined ? 'never linked up yet' : `last complete link-up ${at(fact.linkedAt)}`);
  const lag = (fact: SyncFact) => [
    fact.behind > 0 ? `up to ${fact.behind} changes behind` : '',
    fact.unread ? `${fact.unread} ${fact.unread === 1 ? 'change' : 'changes'} not readable here (asked for again until they read; the log says why)` : '',
  ].filter(Boolean).join(', ');
  return { word: 'waits', part: 'Sync', reason: `${behind.map((fact) => `${numbered(fact.n, fact.name)}: ${lag(fact)}, ${last(fact)}`).join(', ')} – it catches up by itself at its next link-up${waitingText(devices)}` };
}

const versionOf = (version: string | undefined): string => (version ?? '').replace(/[^0-9A-Za-z.+-]/g, '').slice(0, 40);

/** The other devices of the company with their link state now, in number order. */
export function deviceFacts(s: RuntimeServices, now: number): DeviceFact[] {
  const phones = new Map(linkedPhones(s).filter((phone) => phone.via === 'app').map((phone) => [phone.id, phone]));
  const live = new Map(s.devices.list().map((device) => [device.id, device]));
  const out: DeviceFact[] = [];
  const base = (record: DeviceRecord) => ({ ...(record.n !== undefined ? { n: record.n } : {}), name: cleanLabel(record.name), kind: record.kind as 'pc' | 'phone' });
  for (const record of new DevicesRepo(s.db).list({ includeRevoked: true })) {
    if (record.self || (record.kind !== 'pc' && record.kind !== 'phone')) continue;
    if (record.revokedAt !== undefined || record.status === 'revoked') {
      if (record.n !== undefined && record.revokedAt !== undefined && now - record.revokedAt < REMOVED_SHOWN_MS) out.push({ ...base(record), state: 'removed', since: record.revokedAt });
      continue;
    }
    const held = live.get(record.id)?.held;
    if (held) {
      out.push({ ...base(record), state: 'held', ...(held.of ? { of: cleanLabel(held.of) } : {}), waits: held.waits.map((name) => cleanLabel(name)) });
      continue;
    }
    const seen = record.lastSeenAt !== undefined ? { since: record.lastSeenAt } : {};
    if (record.kind === 'phone') {
      const phone = phones.get(record.id);
      if (!phone) continue; // a phone without the app's key: phone/linked.ts leaves it out too
      if (phone.pc) out.push({ ...base(record), state: 'linked', via: cleanLabel(phone.pc) });
      else out.push(phone.use === 'on' || phone.use === 'off' ? { ...base(record), state: 'linked' } : { ...base(record), state: 'waiting', ...seen });
      continue;
    }
    const device = live.get(record.id);
    if (!device || device.status === 'pairing' || record.joinedAs === 'colleague') continue;
    if (device.outdated) out.push({ ...base(record), state: 'outdated', ...seen, version: versionOf(device.outdated.version) });
    else if (!s.devices.online(record.id)) out.push({ ...base(record), state: 'waiting', ...seen });
    else {
      const link = linkQuality(record.id, now);
      out.push({ ...base(record), state: 'linked', ...seen, ...(link ? { rttMs: link.rttMs, ...(link.slow ? { slow: true as const } : {}) } : {}) });
    }
  }
  return out.sort((a, b) => (a.n ?? Number.MAX_SAFE_INTEGER) - (b.n ?? Number.MAX_SAFE_INTEGER));
}

/** The devices with agents off (this one too) an agent still runs on, with those agents ([] when there are none). */
export function commOnlyHomes(s: RuntimeServices): CommOnlyHome[] {
  const flagged = new Map(new DevicesRepo(s.db).list().filter((record) => record.commOnly).map((record) => [record.id, numbered(record.n, cleanLabel(record.name))]));
  if (!flagged.size) return [];
  const byDevice = new Map<string, string[]>();
  for (const place of agentPlaces(s)) {
    const device = flagged.get(place.runsOn);
    if (device) byDevice.set(device, [...(byDevice.get(device) ?? []), place.label]);
  }
  return [...byDevice].map(([device, agents]) => ({ device, agents }));
}
