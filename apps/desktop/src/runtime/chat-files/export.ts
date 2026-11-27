// chats.export (B-050 K8 b): the chosen chats as chat folders (format.ts) written fresh from the
// database, plus every file their messages attach as files/<sha256>, into `dir` or
// <data>/exports/chats-<time>/. A month is read PAGE messages at a time; an earlier export of the same
// chat under the same title in that folder is replaced whole (its months without messages go). Every file is
// written beside its place and renamed over it (replaceFile): an earlier export's file stays whole until the new
// one is, and a link of that name is replaced, never written through. The agents' change notices
// ("Message #12 was edited", shared/model/message-changes.ts isAgentNotice) are left out: they tell the agents'
// sessions on this PC what changed, and every view of the person leaves them out too (B-050 live test, 28.10.).
// Owner only (a folder of this PC); the people's own chats are refused like everywhere else for the owner.
// Owns: the export folder, its writes and its counts. Never: writes the database.

import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { isAgentNotice } from '../../shared/model/message-changes.ts';
import { toMessage } from '../chat/message-repo.ts';
import type { RuntimeServices } from '../contracts.ts';
import { notFound } from '../rpc/params.ts';
import { CHAT_JSON, chatFile, chatFileText, chatFolderName, FILES_DIR, isMonthFile, messageLine, monthBounds, MESSAGES_DIR } from './format.ts';
import { memberNamer, type NameOf } from './names.ts';

/** Messages read from the database at once while a month is written. */
const PAGE = 500;

export interface ChatExport {
  dir: string;
  chats: number;
  messages: number;
  files: number;
}

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'files' | 'clock' | 'paths'> & Partial<Pick<RuntimeServices, 'devices' | 'secrets' | 'settings' | 'org' | 'people'>>;

interface Lines { s: Services; nameOf: NameOf; redact: (text: string) => string }

/** A new folder under <data>/exports named after the time (a suffix when taken). */
async function defaultDir(s: Services): Promise<string> {
  const stamp = new Date(s.clock.now()).toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const base = path.join(s.paths.data, 'exports', `chats-${stamp}`);
  for (let n = 1; n < 100; n++) {
    const dir = n === 1 ? base : `${base}-${n}`;
    try { await stat(dir); } catch { return dir; }
  }
  throw new WorkforceError('conflict', 'Too many exports in this minute. Try again shortly.');
}

/** `write` fills a temp file beside `file`, which then takes its place; false from `write`: nothing to keep, `file` goes. */
async function replaceFile(file: string, write: (temp: string) => Promise<boolean>): Promise<void> {
  const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    if (await write(temp)) await rename(temp, file);
    else await rm(file, { force: true });
  } finally {
    await rm(temp, { force: true }); // renamed away unless the write failed or kept nothing
  }
}

/** One month of the chat (finished, failed and stopped messages by seq); a month without lines has no file. */
async function writeMonth(src: Lines, folder: string, chatId: string, month: string, files: Set<string>): Promise<number> {
  const [from, to] = monthBounds(month);
  let lines = 0;
  await replaceFile(path.join(folder, MESSAGES_DIR, `${month}.jsonl`), async (temp) => {
    const handle = await open(temp, 'w');
    try {
      for (let after = -1; ;) {
        const page = src.s.db.all<Record<string, unknown>>(
          `SELECT * FROM messages WHERE conversation_id = ? AND state != 'streaming' AND created_at >= ? AND created_at < ? AND seq > ? ORDER BY seq LIMIT ${PAGE}`,
          [chatId, from, to, after],
        ).map(toMessage);
        if (!page.length) break;
        const kept = page.filter((message) => !isAgentNotice(message)); // agents' change notices: see the header
        if (kept.length) await handle.write(`${kept.map((message) => JSON.stringify(messageLine(message, src.nameOf, src.redact))).join('\n')}\n`);
        for (const message of kept) for (const attachment of message.attachments) files.add(attachment.fileId);
        lines += kept.length;
        after = page[page.length - 1].seq;
        if (page.length < PAGE) break;
      }
    } finally {
      await handle.close();
    }
    return lines > 0;
  });
  return lines;
}

/** chat.json and every month of the chat; month files of an earlier export that are no longer wanted go. */
async function writeChat(src: Lines, folder: string, chatId: string, text: string, files: Set<string>): Promise<number> {
  const dir = path.join(folder, MESSAGES_DIR);
  await mkdir(dir, { recursive: true });
  await replaceFile(path.join(folder, CHAT_JSON), async (temp) => { await writeFile(temp, text); return true; });
  const months = src.s.db.all<{ month: string }>(
    `SELECT DISTINCT strftime('%Y-%m', created_at / 1000, 'unixepoch') AS month FROM messages WHERE conversation_id = ? AND state != 'streaming' ORDER BY month`,
    [chatId],
  ).map((row) => row.month).filter((month) => /^\d{4}-\d{2}$/.test(month));
  let lines = 0;
  for (const month of months) lines += await writeMonth(src, folder, chatId, month, files);
  const wanted = new Set(months.map((month) => `${month}.jsonl`));
  for (const name of await readdir(dir)) if (isMonthFile(name) && !wanted.has(name)) await rm(path.join(dir, name), { force: true });
  return lines;
}

export async function exportChats(s: Services, input: { conversationIds: readonly string[]; dir?: string }): Promise<ChatExport> {
  const chats = input.conversationIds.map((id) => s.chats.get(id) ?? notFound('Chat', { conversationId: id }));
  const dir = input.dir ?? await defaultDir(s);
  await mkdir(dir, { recursive: true });
  const src: Lines = { s, nameOf: memberNamer(s), redact: (text) => { try { return s.secrets?.redact(text) ?? text; } catch { return text; } } };
  const fileIds = new Set<string>();
  let messages = 0;
  for (const chat of chats) {
    const file = chatFile(s, chat, src.nameOf);
    messages += await writeChat(src, path.join(dir, chatFolderName(file)), chat.id, chatFileText(file), fileIds);
  }
  let files = 0;
  for (const id of fileIds) {
    if (!/^[0-9a-f]{64}$/.test(id) || !s.files.get(id)) continue; // a file the store no longer has stays a reference
    await mkdir(path.join(dir, FILES_DIR), { recursive: true });
    const from = await s.files.local(id); // B-080: bytes from another of the person's PCs are pulled first
    await replaceFile(path.join(dir, FILES_DIR, id), async (temp) => { await copyFile(from, temp); return true; });
    files++;
  }
  return { dir, chats: chats.length, messages, files };
}
