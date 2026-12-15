// <data>/agents/<id>/context.md (CEO 15.12.2026: "unsere eigene Datei … die speichert eben einfach den kompletten Kontext"):
// the main lane's context as the app sent it, appended block by block – the system prompt when it is new or changed, each
// turn's input, each turn's answer – each under one "----- " line. Never rewritten per turn; past CONTEXT_MAX whole blocks
// leave from the front. Never fails a turn; never creates the agent's folder.
// Owns: this file's name and text form. Never: reads it into a prompt.

import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { agentFolder, isCoreFolderName } from '../agent-core/layout.ts';
import { validZone } from './time.ts';

export const CONTEXT_FILE = 'context.md';
export const CONTEXT_MAX = 4_000_000;
const SEPARATOR = '\n----- ';

type Block = { kind: 'system prompt' | 'input' | 'answer'; at: number; zone?: string; facts?: (string | undefined)[]; text: string };

/** Appends one block; a system prompt only when it differs from the last one in the file. Failures are a debug line. */
export function appendContext(dataDir: string | undefined, agentId: string, block: Block, debug?: (message: string, data: Record<string, unknown>) => void): void {
  if (!dataDir || !isCoreFolderName(agentId)) return;
  const file = path.join(agentFolder(dataDir, agentId), CONTEXT_FILE);
  try {
    const old = (() => { try { return readFileSync(file); } catch { return Buffer.alloc(0); } })();
    const hash = block.kind === 'system prompt' ? createHash('sha256').update(block.text).digest('hex').slice(0, 12) : undefined;
    if (hash) {
      const last = old.lastIndexOf('----- system prompt · ');
      if (last >= 0 && old.subarray(last, old.indexOf('\n', last)).toString().endsWith(` · ${hash}`)) return;
    }
    const time = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: validZone(block.zone) }).format(block.at);
    const head = [block.kind, time, ...(block.facts ?? []), hash].filter(Boolean).join(' · ');
    const added = Buffer.from(`${old.length ? '\n' : ''}----- ${head}\n${block.text}\n`, 'utf8');
    if (old.length + added.length <= CONTEXT_MAX) { appendFileSync(file, added); return; }
    const all = Buffer.concat([old, added]);
    const from = all.indexOf(SEPARATOR, all.length - CONTEXT_MAX);
    writeFileSync(file, all.subarray(from >= 0 ? from + 1 : all.lastIndexOf(SEPARATOR) + 1));
  } catch (error) {
    debug?.('context file not written', { agentId, error: String(error) });
  }
}
