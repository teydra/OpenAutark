// 3.4.53 Watch: tasks.remind's `when` – the one optional argument that makes a note fire on a change instead of at a time
// (runtime/watch). Exactly one source: {page, part?} (a page, or the value right after `part` on it – a price), {folder},
// {mail: {from?, subject?}}, {notification: {app?, from?, text?, phone?}} (a phone's new notifications, watch/notification.ts) or
// {hook: true} (the answer names the URL to call). `repeat` may only end it (count, until);
// without them it wakes me at every change until I cancel it. A page watch needs the site open for me (the web gate,
// web.ts webSiteOpen – asked again at every read), a folder watch the folder open to read (asked again at every listing).
// Owns: reading `when` into a watch spec and its answer. Never: looks at a source (the watch service does).

import { statSync } from 'node:fs';
import path from 'node:path';
import type { ToolContext } from '../types.ts';
import type { Schedule, ScheduleSpec, WatchSource } from '../../../shared/model/tasks.ts';
import { profileZone } from '../../context/time.ts';
import { ruleWords, untilOf, type RepeatArgs } from '../../schedules/when.ts';
import { hookUrl, newHookToken } from '../../watch/hook.ts';
import { folderVerdict } from '../../watch/folder.ts';
import { webSiteOpen } from './web.ts';
import { PAGE_EVERY_MS } from '../../watch/page.ts';
import { noPhoneHere, phoneVerdict } from '../../watch/notification.ts';

export interface WhenWatch { page?: string; part?: string; folder?: string; mail?: { from?: string; subject?: string }; notification?: { phone?: string; app?: string; from?: string; text?: string }; hook?: boolean }

export const WATCH_SCHEMA = {
  type: 'object', additionalProperties: false,
  description: 'Wake me when this changes, not at a time – one of: {"page": url} or with "part": the words right before the value '
    + '(a price: "Preis"); {"folder": path}; {"mail": {"from"?, "subject"?}} – words, any connected mailbox, no-reply mail too; '
    + '{"notification": {"app"?, "from"?, "text"?, "phone"?}} – words of the app, the title (the sender) and the text of a new notification on the person\'s Autark-app phone, e.g. a WhatsApp message (phone: its serial); '
    + '{"hook": true} – the answer gives a URL other programs call. Every change until cancel; repeat.count / until end it.',
  properties: {
    page: { type: 'string', minLength: 8, maxLength: 2000 },
    part: { type: 'string', minLength: 1, maxLength: 200 },
    folder: { type: 'string', minLength: 1, maxLength: 1000 },
    mail: { type: 'object', additionalProperties: false, properties: { from: { type: 'string', maxLength: 200 }, subject: { type: 'string', maxLength: 200 } } },
    notification: { type: 'object', additionalProperties: false, properties: { phone: { type: 'string', maxLength: 120 }, app: { type: 'string', maxLength: 200 }, from: { type: 'string', maxLength: 200 }, text: { type: 'string', maxLength: 200 } } },
    hook: { type: 'boolean', const: true },
  },
} as const;

function source(when: WhenWatch, ctx: ToolContext): WatchSource | string {
  const given = (['page', 'folder', 'mail', 'notification', 'hook'] as const).filter((key) => when[key] !== undefined);
  if (given.length !== 1) return 'when names one thing to watch: page, folder, mail, notification or hook.';
  if (when.part !== undefined && !when.page) return '"part" goes with "page".';
  if (when.page !== undefined) {
    let url: URL;
    try { url = new URL(when.page.trim()); } catch { return `Cannot read the URL "${when.page}".`; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'A page watch reads http or https pages.';
    if (!webSiteOpen(ctx.services.security, ctx.agent.id, url.hostname)) return 'In Secure mode this site is not open for me yet: web.fetch it once (the person can allow it), then set the watch.';
    return { page: url.href, ...(when.part?.trim() ? { part: when.part.trim() } : {}) };
  }
  if (when.folder !== undefined) {
    if (!path.isAbsolute(when.folder.trim())) return 'The folder is an absolute path.';
    const folder = path.normalize(when.folder.trim());
    if (folderVerdict(ctx.services.security, ctx.agent.id, folder) !== 'open') return `Reading ${folder} is not open for me yet: read a file in it once (the person can open the folder for me), then set the watch.`;
    try { if (!statSync(folder).isDirectory()) return `${folder} is not a folder.`; } catch { return `No folder at ${folder}.`; }
    return { folder };
  }
  if (when.mail !== undefined) {
    const from = when.mail.from?.trim();
    const subject = when.mail.subject?.trim();
    if (!from && !subject) return 'A mail watch names words of the sender (from), of the subject, or both.';
    return { mail: { ...(from ? { from } : {}), ...(subject ? { subject } : {}) } };
  }
  if (when.notification !== undefined) {
    const { phone, app, from, text } = Object.fromEntries(Object.entries(when.notification).map(([key, value]) => [key, value?.trim() || undefined])) as NonNullable<WhenWatch['notification']>;
    if (!app && !from && !text) return 'A notification watch names words of the app (app), of the title – the sender – (from), of the text, or several.';
    if (phoneVerdict(ctx.services.security, ctx.agent.id) !== 'open') return 'Reading the phone is not open for me yet (Secure mode asks per job, and a watch is no job): the person can open Phone for me in Settings › Security, then I set the watch.';
    const refused = noPhoneHere(phone, ctx.services); // the pull asks only phones attached to this PC: a watch it could never read is refused now
    if (refused) return refused;
    return { notification: { ...(phone ? { phone } : {}), ...(app ? { app } : {}), ...(from ? { from } : {}), ...(text ? { text } : {}) } };
  }
  return { hook: newHookToken() };
}

/** The watch's spec from `when` (repeat only ends it), or an error line. */
export function watchSpec(when: WhenWatch, repeat: RepeatArgs | undefined, at: string | undefined, ctx: ToolContext): ScheduleSpec | string {
  if (at !== undefined) return 'A watch has no time: leave out at (repeat may carry count or until).';
  const extra = Object.keys(repeat ?? {}).filter((key) => key !== 'count' && key !== 'until');
  if (extra.length) return `With when, repeat only takes count or until (not ${extra.join(', ')}).`;
  const watch = source(when, ctx);
  if (typeof watch === 'string') return watch;
  const now = ctx.services.clock.now();
  const tz = profileZone(ctx.services);
  const spec: ScheduleSpec = { ...(tz ? { tz } : {}), watch };
  if (repeat?.until !== undefined) {
    const until = untilOf(repeat.until, now, tz);
    if (until === undefined) return `Cannot read "until": "${repeat.until}".`;
    if (until <= now) return '"until" is in the past.';
    spec.until = until;
  }
  if (repeat?.count !== undefined) spec.maxRuns = repeat.count;
  return spec;
}

/** A hook watch's URL (for its owner's answer and list), else undefined. */
export function watchUrl(schedule: Schedule, ctx: ToolContext): string | undefined {
  const watch = schedule.spec.watch;
  return watch && 'hook' in watch ? hookUrl(ctx.services.paths.data, schedule.id, watch.hook) : undefined;
}

/** What a new watch answers: its id, what it watches, how often a page is read, a hook's URL. */
export function watchMade(schedule: Schedule, ctx: ToolContext): Record<string, unknown> {
  const watch = schedule.spec.watch!;
  const url = watchUrl(schedule, ctx);
  return {
    ok: true, noteId: schedule.id, rule: ruleWords(schedule.spec),
    ...('page' in watch ? { checks: `every ${PAGE_EVERY_MS / 60_000} min; the first read only keeps the value` } : {}),
    ...('folder' in watch ? { checks: 'top level, files added or changed; the first look only keeps the list' } : {}),
    ...('notification' in watch ? { checks: 'every minute while Phone use is on; the first look only keeps what is there – only newer notifications fire' } : {}),
    ...(url ? { url, reach: 'this PC only (127.0.0.1) – not phones, other PCs or the internet' } : {}),
    ...(schedule.taskId ? { about: schedule.taskId } : {}),
  };
}
