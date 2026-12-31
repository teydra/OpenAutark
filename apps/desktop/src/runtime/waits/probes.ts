// The probes that need no screen: a file that appears or changes, a process that ends, an answer in a chat. The screen,
// phone and page probes live with their domains (their wait tools' `watches`).
// Owns: these three reads, and that a file is read only while the gate still lets it. Never: keeps time (engine.ts), or reads a chat the agent is no member of.

import { stat } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { memberName } from '../chat/titles.ts';
import { wordsOf } from '../../shared/text/plugin-label.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { readPrograms } from '../system/memory-reading.ts';
import type { Probe } from './engine.ts';
import type { SecurityService } from '../security/service.ts';
import { WorkforceError } from '../../shared/errors.ts';

/** What the gate says of a read now (security.check): open, would ask, closed. */
export type Verdict = ReturnType<SecurityService['check']>;
const RANK: Record<Verdict, number> = { open: 0, ask: 1, closed: 2 };

type Look = { stat: Stats } | { absent: true } | { error: Error };
/** One look at the file, never blocking the loop: absent (ENOENT/ENOTDIR) is an answer, any other error is not. */
const look = (file: string): Promise<Look> => stat(file).then((found) => ({ stat: found }), (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? { absent: true } : { error }));

/**
 * Met once the file is there and is not what it was when the probe was made. The call passed the gate for this file once;
 * `verdict` (the registry's own gate decision for the same need) is asked again before every look and may not have got
 * stricter (a link pointed elsewhere, a setting changed). A read that fails for another reason than "absent" ends the wait.
 */
export function fileProbe(file: string, verdict: () => Verdict): Probe {
  const allowed = RANK[verdict()];
  const first = look(file);
  return {
    everyMs: 500,
    async check() {
      if (RANK[verdict()] > allowed) throw new WorkforceError('forbidden', `Waiting for ${file} stopped: reading it is no longer open.`);
      const now = await look(file);
      if ('error' in now) throw new WorkforceError('unavailable', now.error.message);
      if ('absent' in now) return undefined;
      const was = await first;
      const before = 'stat' in was ? was.stat : undefined;
      if (before && now.stat.size === before.size && now.stat.mtimeMs === before.mtimeMs) return undefined;
      return `${file} ${before ? 'changed' : 'is there'} (${now.stat.size} bytes)`;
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
    if (message.meta?.call?.early) return; // people still talk to each other at one microphone: their text's end is the word
    reply = message;
    heard();
  });
  const line = () => reply && `\n${memberName(services, reply.authorId) ?? 'someone'} in ${reply.conversationId} (#${reply.seq}): "${excerpt(wordsOf(reply.authorId, reply.body), 600)}"`;
  return {
    close: off,
    until: (signal) => new Promise((resolve) => {
      if (reply || signal.aborted) { resolve(line()); return; }
      heard = () => resolve(line());
      signal.addEventListener('abort', () => resolve(line()), { once: true });
    }),
  };
}

/** `waitFor.changed`: met once `read` answers something else than it did the first time. An unreadable moment (undefined) is
 *  neither the start nor a change. */
export function changedProbe(read: (signal: AbortSignal) => Promise<string | undefined>, everyMs: number): Probe {
  let first: string | undefined;
  return {
    everyMs,
    async check(signal) {
      const now = await read(signal);
      if (now === undefined) return undefined;
      if (first === undefined) { first = now; return undefined; }
      return now === first ? undefined : '';
    },
  };
}
