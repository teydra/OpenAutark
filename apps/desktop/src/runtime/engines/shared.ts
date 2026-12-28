// Small helpers shared by all engines.
// Owns: bounded newline-delimited JSON reading, provider-safe tool names, ToolOutput → text,
// effort normalization, the folder comparison of sessions, the fixed, user-safe error data
// engines return, the sums of the cached tokens a usage reports (CacheTokens), the
// <live> block of a turn's live context (contextText), a process's idle shutdown (idleShutdown)
// and the most models an account lists (MAX_LISTED_MODELS).
// Never: talks to a provider or knows a provider's wire format beyond names.

import path from 'node:path';
import type { Readable } from 'node:stream';
import type { CacheTokens, EarlierTurn } from './types.ts';
import type { Effort } from '../../shared/model/providers.ts';
import type { WorkforceErrorData } from '../../shared/errors.ts';
import type { ToolOutput, ToolSpec } from '../tools/types.ts';
import { idleStop, type IdleStop } from '../../shared/flow/lazy.ts';
import { realTimers } from '../flow/timers.ts';
import { EFFORT_ORDER } from '../models/efforts.ts';
import type { Lease } from '../system/supervisor.ts';

/** The most models one account lists: ten times the longest real list (OpenRouter, 488 on 22.12.2026), so it only stops a broken server. Whoever cuts at it says so in the log. */
export const MAX_LISTED_MODELS = 5000;

/**
 * Calls `onLine` for every complete line. A line over `maxLine` bytes or unparseable JSON
 * calls `onBad` once (the connection is then considered broken).
 */
export function readJsonLines(stream: Readable, onMessage: (message: unknown) => void, onBad: (reason: string) => void, maxLine = 4 * 1024 * 1024): void {
  let buffer = '';
  let scanned = 0; // 18.11.: where the next newline search starts – a long line (an image as base64) is not searched again with every chunk
  let broken = false;
  stream.setEncoding?.('utf8');
  stream.on('data', (chunk: string | Buffer) => {
    if (broken) return;
    buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let newline: number;
    while ((newline = buffer.indexOf('\n', scanned)) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      scanned = 0;
      if (!line) continue;
      let message: unknown;
      try { message = JSON.parse(line); } catch { broken = true; onBad('invalid_json'); return; }
      onMessage(message);
      if (broken) return;
    }
    scanned = buffer.length;
    if (buffer.length > maxLine) { broken = true; onBad('line_too_long'); }
  });
}

/**
 * Codex's app-server sends a generated image as ONE line of base64 (imageGeneration item): a 1536×1024 PNG is 3.4 MB, 4.5 MB
 * as base64, and the plan's image tool may return up to 20 MB (GENERATED_MAX_BYTES). 18.11.2026: with the 4 MB default every
 * such image closed the connection ("line_too_long") after Codex had made it. A rollout line with a few of them is bigger still.
 */
export const CODEX_LINE_MAX = 96 * 1024 * 1024;

/** Provider function names must match ^[a-zA-Z0-9_-]{1,64}$; ours are dotted ("tasks.add"). */
export function toWireName(name: string): string {
  return name.replace(/\./g, '__').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

/** Our dotted name for a hub wire name ("tasks__add" → "tasks.add"), the way back from toWireName. */
export function fromWireName(wire: string): string {
  return wire.replace(/__/g, '.');
}

/** The MCP server name every engine registers our hub under; its tools are ours (the hub runs them, not the engine). */
export const HUB_SERVER = 'workforce';

export class ToolNames {
  private readonly byWire = new Map<string, string>();
  constructor(tools: ToolSpec[]) {
    for (const tool of tools) this.byWire.set(toWireName(tool.name), tool.name);
  }
  wire(name: string): string { return toWireName(name); }
  /** Our name for a wire name (also accepts our own dotted name). */
  ours(wire: string): string | undefined {
    return this.byWire.get(wire) ?? ([...this.byWire.values()].includes(wire) ? wire : undefined);
  }
}

/** Stands where a tool's sound was, on a route that hands none on: the model must not think it heard it. */
export const SOUND_LEFT_OUT = '[sound not passed on: this connection takes none from a tool – media.listen lets a model that hears judge it]';

/** `sound`: the route hands the output's sound on beside this text (outputSounds); else a line says it did not. */
export function outputText(output: ToolOutput, maxChars = 200_000, sound = false, video = false): string {
  const text = output.content.map((part) => (part.type === 'text' ? part.text : part.type === 'video' && !video
    ? '[clip not sent on this connection; use media.view without video]' : part.type === 'audio' && !sound ? SOUND_LEFT_OUT : `[${part.type} ${part.mime}]`)).join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n[truncated]` : text;
}

export function outputImages(output: ToolOutput): Array<{ mime: string; dataBase64: string }> {
  return output.content.flatMap((part) => (part.type === 'image' ? [{ mime: part.mime, dataBase64: part.dataBase64 }] : []));
}

export function outputSounds(output: Pick<ToolOutput, 'content'>): Array<{ mime: string; dataBase64: string }> {
  return output.content.flatMap((part) => (part.type === 'audio' ? [{ mime: part.mime, dataBase64: part.dataBase64 }] : []));
}

/** Runs a tool call and converts thrown errors into an error result the model can read. */
export async function safeCall(callTool: (name: string, args: unknown, callId: string) => Promise<ToolOutput>, name: string, args: unknown, callId: string): Promise<ToolOutput> {
  try {
    return await callTool(name, args, callId);
  } catch (error) {
    const message = error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string'
      ? (error as { message: string }).message.slice(0, 500) : 'The tool failed.';
    return { content: [{ type: 'text', text: message }], isError: true };
  }
}

/** Picks the supported effort closest to (not above, if possible) the requested one. */
export function nearestEffort(wanted: Effort, supported: string[]): string | undefined {
  if (!supported.length) return undefined;
  if (supported.includes(wanted)) return wanted;
  const index = EFFORT_ORDER.indexOf(wanted);
  for (let i = index; i >= 0; i--) if (supported.includes(EFFORT_ORDER[i])) return EFFORT_ORDER[i];
  for (let i = index + 1; i < EFFORT_ORDER.length; i++) if (supported.includes(EFFORT_ORDER[i])) return EFFORT_ORDER[i];
  return supported[supported.length - 1];
}

export function normalizeEffort(value: unknown): Effort | undefined {
  if (value === 'minimal') return 'low';
  return typeof value === 'string' && (EFFORT_ORDER as readonly string[]).includes(value) ? (value as Effort) : undefined;
}

export const ERR = {
  unavailable: (message: string): WorkforceErrorData => ({ code: 'unavailable', message }),
  limit: (retryAfterMs?: number, details?: Record<string, unknown>): WorkforceErrorData => ({
    code: 'rate_limited', message: 'The usage limit of this account was reached.', retryAfterMs, details,
  }),
  failed: (message = 'The model could not complete this turn.'): WorkforceErrorData => ({ code: 'internal', message }),
  cancelled: (): WorkforceErrorData => ({ code: 'cancelled', message: 'The turn was stopped.' }),
  timeout: (): WorkforceErrorData => ({ code: 'timeout', message: 'The engine did not respond in time.' }),
  /** The native session cannot go on: the executor starts a new one from the conversation (details.rebase, types.ts). */
  rebase: (message: string): WorkforceErrorData => ({ code: 'conflict', message, details: { rebase: true } }),
  /** A native session bound to another working folder: the executor renews it quietly (agents/turn.ts, details.folder). */
  folder: (engine: string): WorkforceErrorData => ({ code: 'conflict', message: `The working folder of this ${engine} session changed.`, details: { rebase: true, folder: true } }),
};

/** Folder identity (resolved; case-insensitive on Windows). */
export function folderKey(dir: string): string {
  const full = path.resolve(dir);
  return process.platform === 'win32' ? full.toLowerCase() : full;
}

export function sameFolder(a: string, b: string): boolean { return folderKey(a) === folderKey(b); }

/**
 * The live context (EngineTurnInput.system.volatile), or one of its two parts (system.live), as the block an engine sends with a
 * turn: the whole of it first in the turn's input, or, where the engine takes one there, Autark's own part as a system or
 * developer message (claude/live-hook.ts, codex/engine.ts withDeveloper) and the quoted part first in the input. Never in the
 * system prompt, so that stays the same cached text for every session of an agent. '' when there is none.
 */
export function contextText(volatile: string | undefined): string {
  return volatile?.trim() ? `<live>\n${volatile}\n</live>` : '';
}

/**
 * The tag of a standing update an engine can only send inside the user message: the one Claude Code itself marks the system's own
 * notes there with, so the model reads it as the system's, never as a person's words.
 */
export const SYSTEM_TAG = 'system-reminder';

/**
 * What changed of the agent's standing text (EngineTurnInput.system.standing) as the block in front of the live block, for an
 * engine that takes no system or developer message in a running session (ACP, an older Claude Code). An engine that does
 * (claude/live-hook.ts, codex/engine.ts withDeveloper) sends it that way instead. '' when there is none.
 */
export function standingText(standing: string | undefined): string {
  return standing?.trim() ? `<${SYSTEM_TAG}>\n${standing}\n</${SYSTEM_TAG}>` : '';
}

/** Earlier turns as one text, for a session that could not take them as turns (EngineTurnInput.earlier): mine under their label, as without roles. */
export const earlierText = (turns: readonly EarlierTurn[]): string => turns.map(({ text, label }) => (label ? `${label} ${text}` : text)).join('\n\n');

/** A file of the turn's input as the line Claude Code and Codex read. */
export const fileLine = (file: { name: string; mime: string; path: string; text?: string }): string => `[file: ${file.name} (${file.mime}) at ${file.path}]${file.text ? `\n${file.text}` : ''}`;

/** 2.1.84: what a model reads of a recording whose sound does not reach it – its words (`instead`, types.ts), else its note. */
export const unheardText = (item: { text?: string; instead?: string }): string | undefined => item.instead ?? item.text;

/** fileLine of a recording whose sound does not reach the model: with its words in place of the note (unheardText). */
export const unheardLine = (item: { name: string; mime: string; path: string; text?: string; instead?: string }): string => fileLine({ ...item, text: unheardText(item) });

/** Parses JSON text; undefined on failure. */
export function tryJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

const CACHE_KEYS = ['cachedInputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const;

/** The cache parts of `a` and `b` added (`sign` -1: b's taken off a's, never below 0), each only when one of them reports it ({} for b: a's alone). */
export function addCache(a: CacheTokens, b: CacheTokens, sign: 1 | -1 = 1): CacheTokens {
  const out: CacheTokens = {};
  for (const key of CACHE_KEYS) {
    const x = num(a[key]), y = num(b[key]);
    if (x !== undefined || y !== undefined) out[key] = Math.max(0, (x ?? 0) + sign * (y ?? 0));
  }
  return out;
}

/**
 * A process's idle shutdown (Codex app-server, ACP agent): `stop` runs once nothing held or touched it for `ms` (10 min by
 * default) – the one idle block (shared/flow/lazy.ts idleStop, Einfach-Runde 2) on real timers.
 */
export function idleShutdown(ms: number | undefined, stop: () => void): IdleStop {
  return idleStop({ ms: ms ?? 600_000, stop, timers: realTimers });
}

/** An engine's gentle end of its process: its input closes, it ends by itself, and its tree is killed only after `graceMs` (it may be saving a sign-in). */
export function letGo(lease: Lease, graceMs: number): Promise<void> {
  try { lease.child.stdin?.end(); } catch { /* gone */ }
  return lease.releaseAfter(graceMs);
}

/** The input the engine had cached (Codex's cached input, Claude's cache reads); a cache write is input sent in full. */
export function cachedInput(usage: CacheTokens | undefined): number {
  return Math.max(0, num(usage?.cachedInputTokens) ?? 0) + Math.max(0, num(usage?.cacheReadTokens) ?? 0);
}

/** A model declined the turn (its safeguards, a policy refusal), as every engine reports it: 'unavailable', details.local (nothing
 *  about the account: no cooling, accounts/failure.ts), details.declined, and details.category where the provider names one
 *  ('cyber', 'bio'). agents/declined.ts decides what the turn does about it. */
export function declinedError(category?: string): WorkforceErrorData {
  return { ...ERR.unavailable('The model declined this request.'), details: { local: true, declined: true, ...(category ? { category } : {}) } };
}
export const isDeclined = (error: Pick<WorkforceErrorData, 'details'> | undefined): boolean => error?.details?.declined === true;
