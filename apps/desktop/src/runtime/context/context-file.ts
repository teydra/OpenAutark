// <data>/agents/<id>/context.md (CEO 15.12.2026: "unsere eigene Datei … die speichert eben einfach den kompletten Kontext"):
// the main lane's context as the app sent it, appended block by block – the system prompt when it is new or changed, each
// turn's input, each turn's answer – each under one "----- " line. Never rewritten per turn; past CONTEXT_MAX whole blocks
// leave from the front; last-request.md: the last turn's request alone. Never fails a turn or creates the agent's folder.
// Owns: these files' names and text form. Never: reads them into a prompt.

import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { agentFolder, isCoreFolderName } from '../agent-core/layout.ts';
import { contextText, fileLine } from '../engines/shared.ts';
import type { TurnInputItem } from '../engines/types.ts';
import { validZone } from './time.ts';

export const CONTEXT_FILE = 'context.md';
export const REQUEST_FILE = 'last-request.md';
export const CONTEXT_MAX = 4_000_000;
const SEPARATOR = '\n----- ';

type Block = { kind: 'system prompt' | 'input' | 'answer' | 'tools'; at: number; zone?: string; facts?: (string | undefined)[]; text: string };

function blockText(block: Block, hash?: string): string {
  const time = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: validZone(block.zone) }).format(block.at);
  return `----- ${[block.kind, time, ...(block.facts ?? []), hash].filter(Boolean).join(' · ')}\n${block.text}\n`;
}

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
    const added = Buffer.from(`${old.length ? '\n' : ''}${blockText(block, hash)}`, 'utf8');
    if (block.facts?.includes('mid-turn')) appendFileSync(path.join(agentFolder(dataDir, agentId), REQUEST_FILE), `\n${blockText(block)}`);
    if (old.length + added.length <= CONTEXT_MAX) { appendFileSync(file, added); return; }
    const all = Buffer.concat([old, added]);
    const from = all.indexOf(SEPARATOR, all.length - CONTEXT_MAX);
    writeFileSync(file, all.subarray(from >= 0 ? from + 1 : all.lastIndexOf(SEPARATOR) + 1));
  } catch (error) {
    debug?.('context file not written', { agentId, error: String(error) });
  }
}

/** What a turn hands its engine, at the moment it does: appended to context.md and, whole and alone, in last-request.md. */
export function recordRequest(dataDir: string | undefined, agentId: string, { at, zone, facts, system, input, tools }: { at: number; zone?: string; facts: Block['facts']; system: { stable: string; volatile: string }; input: TurnInputItem[]; tools: string[] },
  redact: (text: string) => string, debug?: (message: string, data: Record<string, unknown>) => void): void {
  if (!dataDir || !isCoreFolderName(agentId)) return;
  const lines = input.map((item) => (item.type === 'text' ? item.text : item.type === 'image' ? `[image: ${item.path}]` : fileLine(item)));
  const blocks: Block[] = [
    { kind: 'system prompt', at, zone, text: redact(system.stable) },
    { kind: 'input', at, zone, facts, text: redact([contextText(system.volatile), ...lines].filter(Boolean).join('\n\n')) },
  ];
  for (const block of blocks) appendContext(dataDir, agentId, block, debug);
  try {
    writeFileSync(path.join(agentFolder(dataDir, agentId), REQUEST_FILE), [...blocks, { kind: 'tools' as const, at, zone, text: tools.join(', ') }].map((block) => blockText(block)).join('\n'));
  } catch (error) {
    debug?.('last request not written', { agentId, error: String(error) });
  }
}
