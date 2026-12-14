// `when` of tasks.add / tasks.update: the task wakes its agent at each change of one thing (runtime/watch) – {page, part?}
// (a page, or the value right after `part` on it – a price), {folder}, {mail: {from?, subject?}}, {notification: {app?, from?,
// text?, phone?}} (a phone's new notifications) or {hook: true} (the answer names the URL to call) – until the task ends or
// `when: {}` takes it off. A page watch needs the site open for me (the web gate, web.ts webSiteOpen – asked again at every
// read), a folder watch the folder open to read (asked again at every listing).
// Owns: reading `when` into a watch source and what it answers. Never: looks at a source (the watch service does).
import { statSync } from 'node:fs';
import path from 'node:path';
import type { ToolContext } from '../types.ts';
import type { WatchSource } from '../../../shared/model/tasks.ts';
import { hookUrl, newHookToken } from '../../watch/hook.ts';
import { folderVerdict } from '../../watch/folder.ts';
import { webSiteOpen } from './web.ts';
import { watchWords } from '../../../shared/text/watch-words.ts';
import { PAGE_EVERY_MS } from '../../watch/page.ts';
import { noPhoneHere, phoneVerdict } from '../../watch/notification.ts';

export interface WhenWatch { page?: string; part?: string; folder?: string; mail?: { from?: string; subject?: string }; notification?: { phone?: string; app?: string; from?: string; text?: string }; hook?: boolean }

export const WATCH_SCHEMA = {
  type: 'object', additionalProperties: false,
  description: 'Wake its agent at each change of this, until the task ends ({} takes it off) – one of: {"page": url} or with "part": the words right before the value '
    + '(a price: "Preis"); {"folder": path}; {"mail": {"from"?, "subject"?}} – words, any connected mailbox, no-reply mail too; '
    + '{"notification": {"app"?, "from"?, "text"?, "phone"?}} – words of the app, the title (the sender) and the text of a new notification on the person\'s Autark-app phone, e.g. a WhatsApp message (phone: its serial); '
    + '{"hook": true} – the answer gives a URL other programs call.',
  properties: {
    page: { type: 'string', minLength: 8, maxLength: 2000 },
    part: { type: 'string', minLength: 1, maxLength: 200 },
    folder: { type: 'string', minLength: 1, maxLength: 1000 },
    mail: { type: 'object', additionalProperties: false, properties: { from: { type: 'string', maxLength: 200 }, subject: { type: 'string', maxLength: 200 } } },
    notification: { type: 'object', additionalProperties: false, properties: { phone: { type: 'string', maxLength: 120 }, app: { type: 'string', maxLength: 200 }, from: { type: 'string', maxLength: 200 }, text: { type: 'string', maxLength: 200 } } },
    hook: { type: 'boolean', const: true },
  },
} as const;

export function watchSource(when: WhenWatch, ctx: ToolContext): WatchSource | string {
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

/** What a new watch on task `id` answers: what it watches, how often it looks, a hook's URL. */
export function watchMade(id: string, watch: WatchSource, ctx: ToolContext): Record<string, unknown> {
  return {
    watches: watchWords(watch),
    ...('page' in watch ? { checks: `every ${PAGE_EVERY_MS / 60_000} min; the first read only keeps the value` } : {}),
    ...('folder' in watch ? { checks: 'top level, files added or changed; the first look only keeps the list' } : {}),
    ...('notification' in watch ? { checks: 'every minute while Phone use is on; the first look only keeps what is there – only newer notifications wake' } : {}),
    ...('hook' in watch ? { url: hookUrl(ctx.services.paths.data, id, watch.hook), reach: 'this PC only (127.0.0.1) – not phones, other PCs or the internet' } : {}),
  };
}
