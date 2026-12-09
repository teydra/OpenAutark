// What the old data takeover leaves to read (takeover.ts, 07.12.2026): the old chats as one Markdown file each and the open
// tasks as one list in <data>/old-data/ – written from the old database read-only, so the person and an agent can read them
// without opening that database (which would write -wal/-shm files into the old folder) – and REPORT.md: where the old data
// lies and why it was set aside, what was taken over, what was not with its path, and what can go wrong when someone
// recovers the rest. Simple English: the person reads it too.
// Owns: these texts and file names. Never: puts a secret's value, a token or a message's attachment into them.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { OldChat, OldTask } from './read-db.ts';
import type { Takeover } from './takeover.ts';

export const CHATS_DIR = 'chats';
export const TASKS_FILE = 'open-tasks.md';
/** All chat files together stop here; the rest are counted as cut. */
const MAX_BYTES = 50 * 1024 * 1024;

const day = (at: number) => (at > 0 ? new Date(at).toISOString().slice(0, 16).replace('T', ' ') : '');
const slug = (title: string) => title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'chat';
const who = (id: string, names: ReadonlyMap<string, string>) => (id === 'human' ? 'You' : id === 'system' ? 'Autark' : names.get(id) ?? id);

/** One file per chat (the newest PER_CHAT lines) and the list of open tasks; what they hold. */
export function writeTranscripts(dir: string, chats: OldChat[], tasks: OldTask[], names: ReadonlyMap<string, string>): { chats: { count: number; messages: number; cut: number }; tasks: number } {
  const folder = path.join(dir, CHATS_DIR);
  mkdirSync(folder, { recursive: true });
  let bytes = 0;
  const out = { count: 0, messages: 0, cut: 0 };
  chats.forEach((chat, index) => {
    const lines = chat.lines.filter((line) => line.body.trim());
    if (!lines.length) return;
    const head = [`# ${chat.title}`, '', `Old chat ${chat.id} · ${chat.messages} messages${chat.messages > chat.lines.length ? ` (the newest ${chat.lines.length} are here)` : ''}.`, ''];
    const body = lines.map((line) => `**${who(line.author, names)}** · ${day(line.at)}${line.kind !== 'text' ? ` · ${line.kind}` : ''}\n\n${line.body.trim()}\n`);
    const text = `${[...head, ...body].join('\n')}\n`;
    if (bytes + text.length > MAX_BYTES) { out.cut++; return; }
    bytes += text.length;
    writeFileSync(path.join(folder, `${String(index + 1).padStart(3, '0')}-${slug(chat.title)}.md`), text, { mode: 0o600 });
    out.count++;
    out.messages += lines.length;
  });
  const list = tasks.map((task) => `- ${task.parentId ? '  ' : ''}**${task.title || 'Untitled'}** · ${task.status} · for ${who(task.owner, names)} · since ${day(task.at).slice(0, 10)}${task.notes.trim() ? `\n  ${task.notes.trim().replace(/\s+/g, ' ').slice(0, 400)}` : ''}`);
  writeFileSync(path.join(dir, TASKS_FILE), `# Open tasks and to-dos of the old Autark\n\n${list.length ? list.join('\n') : 'None.'}\n`, { mode: 0o600 });
  return { chats: out, tasks: tasks.length };
}

const REASONS: Readonly<Record<string, string>> = {
  older_schema: 'it was saved by an Autark that is too old for this version to update',
  old_folder: 'it was still in the folder of the old product name',
  unreadable: 'its database could not be read',
  migration_failed: 'updating it to this version failed',
  start_fresh: 'you chose "Start fresh" on the repair screen',
  restored: 'you chose to bring back your older data',
};

const names = (list: readonly string[]) => (list.length ? list.join(', ') : 'none');

/** True when something was not taken over – then the person is asked whether their AI should try (consent.ts). */
export function leftOver(t: Takeover): boolean {
  return t.database === 'unreadable' || t.agents.length > 0 || t.chats.count > 0 || t.tasks > 0 || t.secrets.unreadable.length > 0 || t.secrets.failed.length > 0
    || t.left.length > 0 || t.workspaceInside || Object.keys(t.memory.keyed).length > 0;
}

/** REPORT.md. */
export function reportText(t: Takeover): string {
  const old = t.source;
  const taken = [
    `- Memory notes: ${t.memory.copied} copied into memory/${t.memory.skipped ? ` (${t.memory.skipped} were already there)` : ''}.`,
    ...(t.workspaceInside ? [`- Shared skills: ${t.skills.copied} (${names(t.skills.names)}).`] : []),
    `- Settings: ${names(t.settings)}.`,
    ...(t.theme ? ['- Your look (theme.css).'] : []),
    `- Secrets: ${t.secrets.taken.length} (${names(t.secrets.taken)}).${t.secrets.existing.length ? ` Already here, not changed: ${names(t.secrets.existing)}.` : ''}`,
    ...(t.chats.count ? [`- Chats as readable files: ${t.chats.count} in old-data/${CHATS_DIR}/ (${t.chats.messages} messages).`] : []),
    ...(t.tasks ? [`- Open tasks as a readable list: ${t.tasks} in old-data/${TASKS_FILE}.`] : []),
  ];
  const agents = t.agents.map((agent) => {
    const files = [...(agent.system ? ['SYSTEM.md'] : []), ...(agent.human ? ['HUMAN.md'] : []), ...(agent.skills ? [`${agent.skills} skills`] : [])];
    const where = agent.folder ? ` – ${path.join(old, 'agents', agent.folder)}${files.length ? ` (${files.join(', ')})` : ''}` : '';
    return `  - ${agent.name}${agent.role ? ` (${agent.role})` : ''}${agent.archived ? ', archived' : ''}${where}`;
  });
  const keyed = Object.entries(t.memory.keyed).map(([folder, n]) => `memory/${folder}/ (${n} notes)`);
  const notTaken = [
    ...(t.database === 'unreadable' ? [`- The database could not be read${t.problem ? ` (${t.problem})` : ''}. Chats, tasks, agents' settings and secrets inside it are not here.`] : []),
    ...(t.database === 'read' && t.problem ? [`- The database was only partly read (${t.problem}).`] : []),
    ...(agents.length ? ['- Agents (not recreated – an agent acts, so that is your decision):', ...agents] : []),
    ...(t.chats.count || t.tasks ? ['- Chats and tasks as live chats and tasks: they are only readable files (see above).'] : []),
    ...(t.chats.cut ? [`- ${t.chats.cut} chats did not fit into the readable files (50 MB in all).`] : []),
    ...(t.secrets.unreadable.length ? [`- Secrets this PC can no longer decrypt (their key belonged to the old folder): ${names(t.secrets.unreadable)}. Enter them again.`] : []),
    ...(t.secrets.failed.length ? [`- Secrets this version does not accept: ${names(t.secrets.failed)}.`] : []),
    ...(keyed.length ? [`- Memory of old agents, spaces and chats: ${keyed.join(', ')} in ${path.join(old, 'memory')}.`] : []),
    ...(t.workspaceInside ? [`- Your workspace files and projects: ${path.join(old, 'workspace')}.`] : []),
    ...t.left.map((item) => `- ${item.what}: ${path.join(old, item.entry)}.`),
  ];
  return [
    '# Your old Autark data',
    '',
    `Autark started fresh because ${REASONS[t.reason] ?? 'this version could not open it'}${t.schema ? ` (data version ${t.schema})` : ''}. Nothing was deleted.`,
    `The old data is kept here: ${old}`,
    '',
    '## Taken over',
    '',
    ...taken,
    '',
    '## Not taken over',
    '',
    ...(notTaken.length ? notTaken : ['- Nothing.']),
    '',
    '## What can go wrong when someone recovers the rest',
    '',
    '- Opening the old workforce.db with a database tool writes new files into the old folder and can change it. Copy the folder first and work on the copy.',
    '- Never move, rename or delete the old folder: it may be the only full copy. Autark would set it aside again if it were moved back.',
    '- Secrets that cannot be decrypted stay unreadable. Do not try to copy key files across; enter the values again.',
    '- An old agent\'s SYSTEM.md was written for an older Autark: tool names and rules may be out of date. Recreate an agent only after you looked at it, and it may start on old work.',
    '- Old open tasks may be done or no longer wanted. Ask before you create them again.',
    '- Old prompts/ and modes/ would replace today\'s standard texts for the whole team.',
    '- connectors/ can hold tokens; sign-ins in accounts/ and browser-profiles/ do not work when copied – sign in again.',
    '- The old folder can be large. Copy only what you need, not all of it.',
    '',
  ].join('\n');
}
