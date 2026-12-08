// The probes that need no screen: a file that appears or changes, a process that ends, an answer in a chat. The screen,
// phone and page probes live with their domains (their wait tools' `watches`).
// Owns: these three reads. Never: keeps time (engine.ts), or reads a chat the agent is no member of.

import { statSync } from 'node:fs';
import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { memberName } from '../chat/titles.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { readPrograms } from '../system/memory-reading.ts';
import type { Probe } from './engine.ts';

const look = (file: string) => { try { return statSync(file); } catch { return undefined; } };

/** Met once the file is there and is not what it was when the probe was made. */
export function fileProbe(file: string): Probe {
  const before = look(file);
  return {
    everyMs: 500,
    async check() {
      const now = look(file);
      if (!now || (before && now.size === before.size && now.mtimeMs === before.mtimeMs)) return undefined;
      return `${file} ${before ? 'changed' : 'is there'} (${now.size} bytes)`;
    },
  };
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };

/** Met once no process has this pid or program name (Linux keeps 15 characters of a name). */
export function processProbe(wanted: string, programs = readPrograms, platform: NodeJS.Platform = process.platform): Probe {
  const pid = /^[1-9]\d*$/.test(wanted) ? Number(wanted) : undefined;
  const bare = (name: string) => name.toLowerCase().replace(/\.exe$/, '');
  const name = platform === 'linux' ? bare(wanted).slice(0, 15) : bare(wanted);
  return {
    everyMs: 1_000,
    async check() {
      if (pid !== undefined) return alive(pid) ? undefined : `process ${pid} has ended`;
      return (await programs(platform)).some((program) => bare(program.name) === name) ? undefined : `no process "${wanted}" runs`;
    },
  };
}

/** Met at the first line someone else writes in one of `chats` from now on (made before the step, so none is missed). */
export function replyProbe(services: RuntimeServices, agentId: string, chats: ReadonlySet<string>): Probe {
  let reply: Message | undefined;
  let heard = () => {};
  const off = services.bus.on('message.created', (message) => {
    if (reply || !chats.has(message.conversationId) || message.authorId === agentId || message.authorKind === 'system') return;
    if ((message.kind !== 'text' && message.kind !== 'answer') || !message.body.trim()) return;
    reply = message;
    heard();
  });
  const line = () => reply && `\n${memberName(services, reply.authorId) ?? 'someone'} in ${reply.conversationId} (#${reply.seq}): "${excerpt(reply.body, 600)}"`;
  return {
    close: off,
    until: (signal) => new Promise((resolve) => {
      if (reply || signal.aborted) { resolve(line()); return; }
      heard = () => resolve(line());
      signal.addEventListener('abort', () => resolve(line()), { once: true });
    }),
  };
}
