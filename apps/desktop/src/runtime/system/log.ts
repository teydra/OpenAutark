// Runtime logger: one JSON line per entry in <logs>/runtime.log, rotated by size
// (runtime.log → runtime.1.log → … → runtime.<keep>.log), plus console output in dev.
// Einfach-Runde 29.11.2026: the last RING_SIZE warn/error entries also stay in memory (ProblemRing, `recentProblems()`),
// short and from the redacted data only – root/status.ts shows them in <data>/STATUS.md ("Recent problems").
// Owns: formatting, redaction of secret-looking fields, size cap, rotation, the problem ring.
// Never: logs secret values on purpose – callers pass ids/handles; `redact` is a safety net. The ring never holds a value
// the log redacts or omits (secret-looking keys, nested objects), nor an entry longer than PROBLEM_MAX characters.

import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';
import type { Clock, Logger } from '../contracts.ts';
import { redactText } from '../../shared/secrets/redact-text.ts';
import { isSecretName } from '../../shared/secrets/secret-names.ts';

type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface FileLoggerOptions {
  dir: string;
  clock: Clock;
  fileName?: string; // default runtime.log
  maxBytes?: number; // per file, default 2 MiB
  keep?: number; // rotated files kept, default 3
  level?: Level; // minimum file level, default 'info'
  console?: boolean; // mirror to console (dev)
}

/** A field of the app's own data whose value is a secret (shared/secrets/secret-names.ts, place 'app': an error code stays readable). */
const secretKey = (key: string): boolean => isSecretName(key, 'app');
const MAX_STRING = 2000;

/** Replaces values of secret-looking keys and caps long strings (recursive, bounded depth). */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (value === null || typeof value !== 'object') return value;
  if (depth > 4) return '[…]';
  if (value instanceof Error) return { name: value.name, message: value.message, code: (value as { code?: unknown }).code };
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redact(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = secretKey(key) && item !== undefined && item !== null && typeof item !== 'boolean' ? '[redacted]' : redact(item, depth + 1);
  }
  return out;
}

/** Entries the ring keeps, and the longest an entry (message + fields) is. */
export const RING_SIZE = 20;
export const PROBLEM_MAX = 200;
const MESSAGE_MAX = 120;

/** One warn/error line in short: `fields` are plain scalars of its (redacted) data. */
export interface Problem { at: number; level: 'warn' | 'error'; message: string; fields?: Record<string, string | number | boolean> }

/** The newest `size` problems, oldest first; `listen` hears each new one. */
export class ProblemRing {
  private readonly items: Problem[] = [];
  private readonly listeners = new Set<(problem: Problem) => void>();
  private readonly size: number;

  constructor(size = RING_SIZE) { this.size = size; }

  /** Keeps a short, safe copy of one entry: no secret-looking key, no nested value, at most PROBLEM_MAX characters. */
  add(at: number, level: 'warn' | 'error', message: string, data?: unknown): Problem {
    const problem: Problem = { at, level, message: redactText(String(message)).replace(/\s+/g, ' ').slice(0, MESSAGE_MAX) };
    let used = problem.message.length;
    const fields: Record<string, string | number | boolean> = {};
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
        if (secretKey(key) || key.length > 24) continue;
        const text = typeof value === 'string' ? redactText(value).replace(/\s+/g, ' ').slice(0, 60) : typeof value === 'number' || typeof value === 'boolean' ? value : undefined;
        if (text === undefined || text === '[redacted]' || text === '[…]') continue;
        used += key.length + String(text).length + 3;
        if (used > PROBLEM_MAX || Object.keys(fields).length >= 4) break;
        fields[key] = text;
      }
    }
    if (Object.keys(fields).length) problem.fields = fields;
    this.items.push(problem);
    if (this.items.length > this.size) this.items.splice(0, this.items.length - this.size);
    for (const listener of this.listeners) { try { listener(problem); } catch { /* a listener never breaks logging */ } }
    return problem;
  }

  list(): Problem[] { return this.items.map((item) => ({ ...item })); }

  /** Hears every new problem; returns the unsubscribe. */
  listen(listener: (problem: Problem) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}

/** The runtime's one ring, fed by every FileLogger's write path. */
export const problemRing = new ProblemRing();

/** The last warn/error entries of this runtime, oldest first (at most RING_SIZE). */
export function recentProblems(): Problem[] { return problemRing.list(); }

export class FileLogger implements Logger {
  private readonly file: string;
  private readonly options: Required<Omit<FileLoggerOptions, 'console'>> & { console: boolean };
  private fd: number | undefined;
  private size = 0;

  constructor(options: FileLoggerOptions) {
    this.options = {
      fileName: 'runtime.log', maxBytes: 2 * 1024 * 1024, keep: 3, level: 'info', console: false, ...options,
    };
    this.file = path.join(options.dir, this.options.fileName);
  }

  debug(message: string, data?: Record<string, unknown>): void { this.write('debug', message, data); }
  info(message: string, data?: Record<string, unknown>): void { this.write('info', message, data); }
  warn(message: string, data?: Record<string, unknown>): void { this.write('warn', message, data); }
  error(message: string, data?: Record<string, unknown>): void { this.write('error', message, data); }

  close(): void {
    if (this.fd !== undefined) closeSync(this.fd);
    this.fd = undefined;
  }

  private write(level: Level, message: string, data?: Record<string, unknown>): void {
    const entry = { t: new Date(this.options.clock.now()).toISOString(), level, msg: message, ...(data ? { data: redact(data) } : {}) };
    if (this.options.console) {
      const method = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
      method(`[${level}] ${message}`, data ? entry.data : '');
    }
    if (level === 'warn' || level === 'error') {
      try { problemRing.add(this.options.clock.now(), level, message, entry.data); } catch { /* the ring never breaks logging */ }
    }
    if (ORDER[level] < ORDER[this.options.level]) return;
    // Logging must never crash the runtime: disk-full or permission errors are swallowed.
    try {
      const line = `${JSON.stringify(entry)}\n`;
      const bytes = Buffer.byteLength(line);
      this.open();
      if (this.size + bytes > this.options.maxBytes && this.size > 0) this.rotate();
      writeSync(this.fd!, line);
      this.size += bytes;
    } catch { /* ignore */ }
  }

  private open(): void {
    if (this.fd !== undefined) return;
    mkdirSync(this.options.dir, { recursive: true });
    this.fd = openSync(this.file, 'a', 0o600);
    this.size = statSync(this.file).size;
  }

  private rotate(): void {
    this.close();
    const rotated = (index: number) => path.join(this.options.dir, this.options.fileName.replace(/(\.log)?$/, `.${index}$1`));
    const oldest = rotated(this.options.keep);
    if (existsSync(oldest)) rmSync(oldest, { force: true });
    for (let index = this.options.keep - 1; index >= 1; index--) {
      if (existsSync(rotated(index))) renameSync(rotated(index), rotated(index + 1));
    }
    if (this.options.keep > 0) renameSync(this.file, rotated(1));
    else rmSync(this.file, { force: true });
    this.open();
  }
}
