// What Autark's runtime and a plugin's own process say to each other over the process's pipe: one line of JSON per frame.
// Two kinds share the pipe. A frame with `plugin` is between these two only and never reaches the open interface; the
// others are the frames of the open interface (shared/api/protocol.ts) and go to rpc/server.ts.
// The plugin's own code and every program it starts can write to the same output. So each line the host sends begins with
// a mark that only the two know (it comes with `start`), on a line of its own; any other line is something printed.
// Loaded on both sides, also in the small bundle of the process (app/plugin-host.mjs): it imports nothing of the app.
// Owns: the frames, their size, cutting bytes into lines, and reading what a plugin says it offers. Never: what a frame
// sets off (process.ts, host-main.ts).

import { StringDecoder } from 'node:string_decoder';

/** One line may be this long; a longer one is dropped, and only it. */
export const MAX_LINE = 8 * 1024 * 1024;

/** Where something went wrong, for the person: a plain sentence, and the plugin's own file (relative, with /) and line. */
export interface Problem { message: string; file?: string; line?: number }

/** What is asked of a plugin: a tool, a method of its dashboard, its text before a turn, a provider's key. */
export type AskKind = 'tool' | 'method' | 'hook' | 'key';

export interface ToolOffer { name: string; about: string; input: Record<string, unknown> }
export interface ProviderOffer { id: string; name: string; protocol: string; url: string; models?: unknown[] }

export interface Offers {
  tools: ToolOffer[];
  methods: string[];
  /** It wants to add a line before an agent's turn. */
  turn: boolean;
  /** Without their keys: those are asked for (`key`). */
  providers: ProviderOffer[];
  /** It listens to events or turns, so its process stays. False says nothing about a timer or server of its own. */
  stays: boolean;
}

export type ToHost =
  | { plugin: 'start'; id: string; dir: string; file: string; mark: string; idleMs: number; readyMs: number }
  | { plugin: 'ask'; n: number; kind: AskKind; name: string; input: unknown; context?: Record<string, unknown> }
  | { plugin: 'cancel'; n: number }
  | { plugin: 'stop' };

export type FromHost =
  | { plugin: 'ready'; offers: Offers }
  | { plugin: 'answer'; n: number; result?: unknown; problem?: Problem }
  /** Its code broke in a way that ends the process; `final`: it would break the same way at every start. */
  | { plugin: 'failed'; problem: Problem; final?: boolean }
  /** Something of it went wrong and it goes on. */
  | { plugin: 'trouble'; problem: Problem }
  /** The events its code listens to, all of them each time. */
  | { plugin: 'hear'; events: string[] }
  /** It has finished what it does at the end; the runtime ends it now with everything it started. */
  | { plugin: 'stopped' };

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Cuts a stream of bytes into lines. A line over the limit is skipped to its end and told once. */
export class Lines {
  private readonly decoder = new StringDecoder('utf8');
  private readonly max: number;
  private readonly line: (text: string) => void;
  private readonly tooLong: () => void;
  private parts: string[] = [];
  private size = 0;
  private skipping = false;

  constructor(line: (text: string) => void, tooLong: () => void = () => {}, max: number = MAX_LINE) {
    this.line = line;
    this.tooLong = tooLong;
    this.max = max;
  }

  push(chunk: Buffer | string): void {
    const text = typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    let from = 0;
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', from)) {
      this.add(text.slice(from, at));
      this.flush();
      from = at + 1;
    }
    this.add(text.slice(from));
  }

  /** The last line, when it had no end. */
  end(): void {
    this.add(this.decoder.end());
    if (this.size) this.flush(); else this.skipping = false;
  }

  private add(text: string): void {
    if (this.skipping || !text) return;
    this.size += text.length;
    if (this.size <= this.max) { this.parts.push(text); return; }
    this.parts = [];
    this.size = 0;
    this.skipping = true;
    this.tooLong();
  }

  private flush(): void {
    const text = this.parts.join('');
    const skipped = this.skipping;
    this.parts = [];
    this.size = 0;
    this.skipping = false;
    if (!skipped) this.line(text.endsWith('\r') ? text.slice(0, -1) : text);
  }
}

/** A line as the object it holds, or undefined. */
export function parseLine(line: string): Record<string, unknown> | undefined {
  if (!line.startsWith('{')) return undefined;
  try {
    const value: unknown = JSON.parse(line);
    return isRecord(value) ? value : undefined;
  } catch { return undefined; }
}

const word = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');
const rows = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** What a plugin says it offers, with nothing in it but what the shape allows (its process may run any code). */
export function readOffers(value: unknown): Offers {
  const o = isRecord(value) ? value : {};
  return {
    tools: rows(o.tools).filter(isRecord).map((tool) => ({ name: word(tool.name, 64), about: word(tool.about, 4000), input: isRecord(tool.input) ? tool.input : { type: 'object', properties: {} } })).filter((tool) => tool.name),
    methods: rows(o.methods).filter((name): name is string => typeof name === 'string' && name.length > 0 && name.length <= 80),
    turn: o.turn === true,
    providers: rows(o.providers).filter(isRecord).map((row) => ({
      id: word(row.id, 40), name: word(row.name, 80), protocol: word(row.protocol, 40), url: word(row.url, 2000), ...(Array.isArray(row.models) ? { models: row.models } : {}),
    })).filter((row) => row.id && row.url),
    stays: o.stays === true,
  };
}

/** A problem as the other side sent it, cut to what a person reads. */
export function readProblem(value: unknown): Problem {
  const o = isRecord(value) ? value : {};
  return {
    message: word(o.message, 1000) || 'Its code ran into an error without a message.',
    ...(typeof o.file === 'string' && o.file ? { file: o.file.slice(0, 400) } : {}),
    ...(Number.isSafeInteger(o.line) && Number(o.line) > 0 ? { line: Number(o.line) } : {}),
  };
}

/** "plugin.ts, line 4: message", as the log and an agent read it. */
export const problemLine = (problem: Problem): string => (problem.file ? `${problem.file}${problem.line ? `, line ${problem.line}` : ''}: ` : '') + problem.message;
