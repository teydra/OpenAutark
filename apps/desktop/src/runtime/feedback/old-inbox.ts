// The team inbox of apps before 14.12.2026: reports already opened sit as <data>/feedback-inbox/<id>.json (+ images
// <id>.<ext>, <id>.2.<ext>, …; files <id>.f1.bin, …) on the PC that held the team's key, and nothing shows them any more.
// Each open one becomes one team task like a new report (same client id, so a report never becomes two tasks); one the
// team had marked done or not relevant becomes none. A report leaves the folder only once it is a task or was marked;
// the folder goes when it holds nothing else.
// Owns: moving the old local inbox into tasks. Never: reads Firebase, opens sealed letters.

import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';

export const OLD_INBOX_DIR = 'feedback-inbox';
const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

interface OldItem {
  id?: unknown; text?: unknown; createdAt?: unknown; appVersion?: unknown; os?: unknown; kind?: unknown; client?: unknown;
  company?: unknown; fromAgent?: unknown; dictated?: unknown; diagnostics?: unknown; clientDiagnostics?: unknown; task?: unknown;
  images?: { mime?: unknown }[]; screenshot?: { mime?: unknown }; files?: { name?: unknown; mime?: unknown }[];
  handled?: { as?: unknown };
}

const str = (value: unknown, max = 20_000) => (typeof value === 'string' ? value.slice(0, max) : '');

/** Turns the old local inbox into tasks; answers how many tasks it made. */
export async function importOldInbox(s: RuntimeServices): Promise<number> {
  const dir = path.join(s.paths.data, OLD_INBOX_DIR);
  if (!existsSync(dir)) return 0;
  let made = 0;
  for (const name of readdirSync(dir).filter((entry) => entry.endsWith('.json')).sort()) {
    const id = name.slice(0, -'.json'.length);
    const mine = readdirSync(dir).filter((entry) => entry.startsWith(`${id}.`)); // its JSON, images, files, tombstone
    try {
      const item = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as OldItem;
      if (!item.handled?.as) {
        const attached = [];
        const images = item.images ?? (item.screenshot ? [item.screenshot] : []);
        for (const [index, image] of images.entries()) {
          const ext = IMAGE_EXT[str(image.mime)];
          const file = ext ? path.join(dir, `${id}${index ? `.${index + 1}` : ''}.${ext}`) : '';
          if (file && existsSync(file)) attached.push(await s.files.put(readFileSync(file), `feedback-${id}${index ? `-${index + 1}` : ''}.${ext}`, str(image.mime)));
        }
        for (const [index, entry] of (item.files ?? []).entries()) {
          const file = path.join(dir, `${id}.f${index + 1}.bin`);
          if (existsSync(file)) attached.push(await s.files.put(readFileSync(file), str(entry.name, 200) || `feedback-${id}-file-${index + 1}`, str(entry.mime, 100) || 'application/octet-stream'));
        }
        const text = str(item.text).trim() || '(no text)';
        const createdAt = typeof item.createdAt === 'number' && item.createdAt > 0 ? new Date(item.createdAt).toISOString() : '';
        const from = [str(item.client, 400), str(item.appVersion, 40), str(item.os, 200), str(item.company, 200), createdAt,
          item.fromAgent === true ? 'filed by an agent' : '', item.dictated === true ? 'dictated' : '', str(item.kind, 40), `report ${id}`].filter(Boolean).join(' · ');
        const extra = [
          str(item.task, 400) ? `Task it was about: ${str(item.task, 400)}` : '',
          str(item.diagnostics) ? `Diagnostics:\n${str(item.diagnostics)}` : '',
          str(item.clientDiagnostics) ? `Device diagnostics:\n${str(item.clientDiagnostics)}` : '',
        ].filter(Boolean).join('\n\n');
        const task = s.tasks.create({
          title: `Feedback: ${text.split('\n')[0]!.slice(0, 100)}`, notes: `${text}\n\n— ${from}${extra ? `\n\n${extra}` : ''}`, assigneeKind: 'team', createdBy: SYSTEM_ID,
          ...(attached.length ? { files: attached.map((file) => ({ fileId: file.id, name: file.name, mime: file.mime, size: file.size })) } : {}),
        }, { clientId: `feedback:${id}` });
        void s.ownership?.place?.(task.id);
        made += 1;
      }
    } catch (error) {
      s.log.warn('old feedback report kept: no task made', { report: id, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    for (const entry of mine) rmSync(path.join(dir, entry), { force: true });
  }
  // What is left: tombstones of reports removed long ago (<id>.gone without a JSON) and an empty `unreadable` folder.
  for (const entry of readdirSync(dir)) {
    if (entry.endsWith('.gone') && !existsSync(path.join(dir, `${entry.slice(0, -'.gone'.length)}.json`))) rmSync(path.join(dir, entry), { force: true });
  }
  const unreadable = path.join(dir, 'unreadable');
  if (existsSync(unreadable) && !readdirSync(unreadable).length) rmdirSync(unreadable);
  if (!readdirSync(dir).length) rmdirSync(dir);
  return made;
}
