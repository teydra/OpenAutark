// 3.4.53 Watch: tasks.remind's `when` – the one optional argument that makes a note fire on a change instead of at a time
// (runtime/watch). Exactly one source: {page, part?} (a page, or the value right after `part` on it – a price), {folder},
// {mail: {from?, subject?}} or {hook: true} (the answer names the URL to call). `repeat` may only end it (count, until);
// without them it wakes me at every change until I cancel it. In Secure mode a page watch needs the site open for me
// (the web gate, like web.fetch).
// Owns: reading `when` into a watch spec and its answer. Never: looks at a source (the watch service does).

import { statSync } from 'node:fs';
import path from 'node:path';
import type { ToolContext } from '../types.ts';
import type { Schedule, ScheduleSpec, WatchSource } from '../../../shared/model/tasks.ts';
import { siteOf } from '../../../shared/model/security-settings.ts';
import { profileZone } from '../../context/time.ts';
import { ruleWords, untilOf, type RepeatArgs } from '../../schedules/when.ts';
import { hookUrl, newHookToken } from '../../watch/hook.ts';
import { PAGE_EVERY_MS } from '../../watch/page.ts';

export interface WhenWatch { page?: string; part?: string; folder?: string; mail?: { from?: string; subject?: string }; hook?: boolean }

export const WATCH_SCHEMA = {
  type: 'object', additionalProperties: false,
  description: 'Wake me when this changes, not at a time – one of: {"page": url} or with "part": the words right before the value '
    + '(a price: "Preis"); {"folder": path}; {"mail": {"from"?, "subject"?}} – words, any connected mailbox, no-reply mail too; '
    + '{"hook": true} – the answer gives a URL other programs call. Every change until cancel; repeat.count / until end it.',
  properties: {
    page: { type: 'string', minLength: 8, maxLength: 2000 },
    part: { type: 'string', minLength: 1, maxLength: 200 },
    folder: { type: 'string', minLength: 1, maxLength: 1000 },
    mail: { type: 'object', additionalProperties: false, properties: { from: { type: 'string', maxLength: 200 }, subject: { type: 'string', maxLength: 200 } } },
    hook: { type: 'boolean', const: true },
  },
} as const;

/** Secure mode with the web not open everywhere: whether the gate lets me read this site now (like web.fetch). */
function siteOpen(ctx: ToolContext, url: URL): boolean {
  const security = ctx.services.security;
  if (!security) return true;
  try {
    const now = security.current();
    if (now.mode !== 'secure' || now.web === 'yes') return true;
    const site = siteOf(url.hostname);
    return Boolean(site) && security.check({ agentId: ctx.agent.id, capability: 'web', site: site!, fingerprint: '' }) === 'open';
  } catch { return false; }
}

function source(when: WhenWatch, ctx: ToolContext): WatchSource | string {
  const given = (['page', 'folder', 'mail', 'hook'] as const).filter((key) => when[key] !== undefined);
  if (given.length !== 1) return 'when names one thing to watch: page, folder, mail or hook.';
  if (when.part !== undefined && !when.page) return '"part" goes with "page".';
  if (when.page !== undefined) {
    let url: URL;
    try { url = new URL(when.page.trim()); } catch { return `Cannot read the URL "${when.page}".`; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'A page watch reads http or https pages.';
    if (!siteOpen(ctx, url)) return 'In Secure mode this site is not open for me yet: web.fetch it once (the person can allow it), then set the watch.';
    return { page: url.href, ...(when.part?.trim() ? { part: when.part.trim() } : {}) };
  }
  if (when.folder !== undefined) {
    const folder = when.folder.trim();
    if (!path.isAbsolute(folder)) return 'The folder is an absolute path.';
    try { if (!statSync(folder).isDirectory()) return `${folder} is not a folder.`; } catch { return `No folder at ${folder}.`; }
    return { folder: path.normalize(folder) };
  }
  if (when.mail !== undefined) {
    const from = when.mail.from?.trim();
    const subject = when.mail.subject?.trim();
    if (!from && !subject) return 'A mail watch names words of the sender (from), of the subject, or both.';
    return { mail: { ...(from ? { from } : {}), ...(subject ? { subject } : {}) } };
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
    ...(url ? { url, reach: 'this PC, and phones or PCs the app\'s network setting lets in (LAN or tailnet); not the public internet' } : {}),
    ...(schedule.taskId ? { about: schedule.taskId } : {}),
  };
}
