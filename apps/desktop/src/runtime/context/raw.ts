// An agent's raw context (rebuild order 12.12.: "what really goes to the model, in the format it is – one can simply
// open it"): the request the app last handed the engine (last-request.md) and the engine's own session file (Claude Code's
// transcript, Codex's rollout – JSON lines, as the engine holds them), from the last compaction on. Read when asked,
// nothing is written for it. An engine without a session file (API keys, ACP) has the first part only.
// Owns: finding and cutting those two. Never: parses, summarizes or rewrites them (secrets become their handles).

import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { ContextPart } from '../../shared/api/methods.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { agentFolder } from '../agent-core/layout.ts';
import { SessionStore, type SessionBinding } from '../agents/sessions.ts';
import type { RuntimeServices } from '../contracts.ts';
import { findTranscript, nodeFiles } from '../engines/claude/files.ts';
import { codexRollout } from '../engines/codex/rollout.ts';
import { REQUEST_FILE } from './context-file.ts';

/** How much of a file goes out: its end. */
export const RAW_LIMIT = 2_000_000;

/** The line each engine writes where it compacted: what stands before it goes to the model no more. */
const COMPACTED = /"subtype"\s*:\s*"compact_boundary"|"type"\s*:\s*"compacted"/g;

/** From the last compaction line on (the whole text without one). */
export function sinceCompaction(text: string): string {
  let at = -1;
  for (const match of text.matchAll(COMPACTED)) at = match.index;
  return at < 0 ? text : text.slice(text.lastIndexOf('\n', at) + 1);
}

/** The file's end (at most `limit` bytes); undefined when there is no file. */
async function tail(file: string, limit: number): Promise<{ text: string; cut: boolean } | undefined> {
  const handle = await open(file, 'r').catch(() => undefined);
  if (!handle) return undefined;
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, limit);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    return { text: buffer.toString('utf8'), cut: size > length };
  } finally {
    await handle.close();
  }
}

/** Where the engine keeps the session of `binding` (undefined: it keeps none as a file, or it is not on this PC). */
async function sessionFile(binding: SessionBinding, home: string | undefined): Promise<string | undefined> {
  if (binding.engine === 'codex') return codexRollout(home, binding.ref);
  if (binding.engine !== 'claude') return undefined;
  return findTranscript(nodeFiles, home ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), '.claude'), binding.ref);
}

export async function rawContext(services: Pick<RuntimeServices, 'db' | 'paths' | 'accounts' | 'secrets'>, agentId: string): Promise<ContextPart[]> {
  const parts: ContextPart[] = [];
  const add = async (title: string, file: string | undefined, shorten?: (text: string) => string) => {
    const read = file ? await tail(file, RAW_LIMIT) : undefined;
    if (!file || !read) return;
    const text = services.secrets.redact(shorten ? shorten(read.text) : read.text);
    parts.push({ title, file, text, ...(read.cut ? { cut: true } : {}) });
  };
  await add('Last request (what Autark handed to the engine, which adds its own system text and tool descriptions)', path.join(agentFolder(services.paths.data, agentId), REQUEST_FILE));
  const binding = new SessionStore(services.db).newest(agentId, MAIN_THREAD);
  if (binding) {
    const home = binding.accountId ? services.accounts.get(binding.accountId)?.home : undefined;
    await add('Engine session (the engine\'s own file of the earlier turns)', await sessionFile(binding, home), sinceCompaction);
  }
  return parts;
}
