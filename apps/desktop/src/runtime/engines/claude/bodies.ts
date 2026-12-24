// The requests of a Claude Code turn as it really sends them: asked to (lean.ts bodiesEnv), the CLI writes each request body
// into a folder of the turn before it sends it. They are read at each model request, so the context view shows what the model
// has (CEO 18.12.2026). A web search runs in a request of its own; that one is not the agent's context. After a session's first
// request Claude Code sends only what is new and names the answer it goes on from (previous_message_id, seen live 19.12.2026
// with 2.1.352): the whole is then the request before, that answer as the CLI wrote it down, and the new messages.
// Owns: the turn's body folder, which body is the agent's and, at a start, what a crash left of a turn (Codex's recordings
// too). Never: leaves a body on disk after the turn (nothing in it is masked), or makes one up –
// a CLI that writes none leaves the app's own record, under its own name ('engine').

import { readdirSync, readFileSync, rmSync } from 'node:fs';
import * as path from 'node:path';
import { parseRuntimeFile, RUNTIME_FILE } from '../../../shared/model/companies.ts';
import type { EngineTurnInput } from '../types.ts';
import { isRecord } from '../shared.ts';
import type { FileOps } from './files.ts';
import { CORE_TOOLS } from './lean.ts';

/** The CLI writes a body while it sends it: it is whole some 20 ms later (measured 18.12.2026), so a look waits for it, a second at most. */
const WRITE_WAIT_MS = 25, WRITE_WAITS = 40;

/** A request with everything in it, but the account's ids and the mark of the answer it goes on from. */
interface Whole extends Record<string, unknown> { messages: unknown[] }

export class RequestBodies {
  readonly dir: string;
  private readonly files: FileOps;
  private readonly agentTurn: boolean;
  private readonly onRequest: NonNullable<EngineTurnInput['onRequest']>;
  private recorded = false;
  /** The agent's newest request, whole, and the file it came in. */
  private last?: { file: string; body: Whole };
  /** The same with its answer `id`: what the next request goes on from, also when that one is sent again. */
  private answered?: { id: string; body: Whole };
  private looking: Promise<void> = Promise.resolve();

  constructor(files: FileOps, dir: string, agentTurn: boolean, onRequest: NonNullable<EngineTurnInput['onRequest']>) {
    this.files = files;
    this.dir = dir;
    this.agentTurn = agentTurn;
    this.onRequest = onRequest;
  }

  /**
   * Hands on the agent's newest request since the last look, one look at a time. `own` (at a model request): the app's record,
   * when no request was ever found; only then a body still being written is waited for.
   */
  look(own?: () => void): Promise<void> {
    this.looking = this.looking.then(async () => {
      for (let waits = own ? WRITE_WAITS : 0; ; waits--) {
        const { body, unfinished } = await this.newest();
        if (body) { this.recorded = true; this.onRequest('http', body); }
        if (!unfinished || waits <= 0) break;
        await new Promise((resolve) => setTimeout(resolve, WRITE_WAIT_MS));
      }
      if (this.recorded || !own) return;
      this.recorded = true;
      own();
    }).catch(() => undefined); // the view's record never ends a turn
    return this.looking;
  }

  /** The agent's newest request since the last look, whole. The oldest is read first, as a later one may go on from it; read files are deleted. */
  private async newest(): Promise<{ body?: Whole; unfinished: boolean }> {
    let found: Whole | undefined;
    let unfinished = false;
    for (const name of await this.files.files(this.dir)) {
      if (!name.endsWith('.request.json')) continue;
      let sent: unknown;
      try { sent = await this.json(name); } catch { unfinished = true; continue; } // not whole yet: it stays for another look
      const body = isRecord(sent) ? await this.whole(sent) : undefined;
      if (body) { found = body; this.last = { file: name, body }; }
      else if (unfinished) continue; // it may go on from the one still being written
      await this.files.rm(path.join(this.dir, name)).catch(() => undefined);
    }
    return { body: found, unfinished };
  }

  /** A request as the model has it; none when it is not the agent's, or goes on from an answer that isn't one to the agent's last request. */
  private async whole(sent: Record<string, unknown>): Promise<Whole | undefined> {
    const messages = Array.isArray(sent.messages) ? sent.messages as unknown[] : [];
    const { metadata: _ids, previous_message_id: id, ...given } = sent;
    if (typeof id !== 'string' || sent.tools !== undefined) return this.isAgents(sent) ? { ...given, messages } : undefined;
    if (this.answered?.id !== id) {
      const answer = await this.answer(id).catch(() => undefined);
      if (!answer || !this.last) return undefined;
      const { body } = this.last;
      this.answered = { id, body: { ...body, messages: [...body.messages, answer] } };
    }
    const { body } = this.answered;
    // A note the CLI marks so is taken out again once the next user message is there.
    const past = messages.some((message) => isRecord(message) && message.role === 'user')
      ? body.messages.filter((message) => !isRecord(message) || message.clear_at !== 'next_user_message') : body.messages;
    const { system: _line, ...settings } = given; // its system is only the CLI's own first line, the prompt is the one before
    return { ...body, ...settings, messages: [...past, ...messages] };
  }

  /** The answer `id` to the agent's last request: the CLI's index names the files of both. */
  private async answer(id: string): Promise<{ role: 'assistant'; content: unknown } | undefined> {
    const index = Buffer.from(await this.files.readFile(path.join(this.dir, 'index.jsonl'))).toString('utf8');
    const entry: unknown = JSON.parse(index.split('\n').findLast((line) => line.includes(id)) ?? 'null');
    if (!isRecord(entry) || entry.message_id !== id || entry.request_file !== this.last?.file || typeof entry.response_file !== 'string') return undefined;
    const name = path.basename(entry.response_file);
    const answer = await this.json(name);
    if (!isRecord(answer) || answer.id !== id) return undefined;
    await this.files.rm(path.join(this.dir, name)).catch(() => undefined);
    return { role: 'assistant', content: answer.content };
  }

  private async json(name: string): Promise<unknown> {
    return JSON.parse(Buffer.from(await this.files.readFile(path.join(this.dir, name))).toString('utf8'));
  }

  private isAgents({ tools }: Record<string, unknown>): boolean {
    return !this.agentTurn || (Array.isArray(tools) && tools.some((tool) => isRecord(tool) && CORE_TOOLS.includes(String(tool.name))));
  }

  async remove(): Promise<void> { await this.files.rmDir(this.dir).catch(() => undefined); }
}

/** A turn's body folder as engine.ts names it, claude-<run>-<8 hex digits>.bodies, and a Codex process's recording (codex/recording.ts). */
const BODIES_DIR = /^(claude-.+-[0-9a-f]{8}\.bodies|codex-.+-[0-9a-f]{8}\.trace)$/;
/** The files made for one turn, which the turn deletes itself when it ends: its prompt, tool list and first transcript
 * (engine.ts), a recording for Codex (codex/audio-path.ts) and one for media.listen. Later than a start they go by age
 * (system/own-leftovers.ts). */
const TURN_FILE = /^(claude-.+-[0-9a-f]{8}\.(prompt\.md|mcp\.json|history\.jsonl)|(codex-audio|listen)-[0-9a-f-]{36}\.\w+)$/;

/** Another runtime that runs on this data folder now (its runtime.json; this one writes its own only later in the start). */
function sharedNow(dataDir: string): boolean {
  try {
    const other = parseRuntimeFile(readFileSync(path.join(dataDir, RUNTIME_FILE), 'utf8'));
    if (!other || other.pid === process.pid) return false;
    process.kill(other.pid, 0); // throws when that runtime is gone
    return true;
  } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } // it runs, as another user
}

/**
 * Before the first turn of a start: deletes the body folders and the turns' files a runtime that ended hard left in the app's temp
 * folder (24.12.2026: no turn was there anymore to delete its own). Links are not followed and stay; while another runtime runs
 * on this data folder nothing goes, its turns may be using theirs – a later start deletes them.
 */
export function clearBodies(temp: string, dataDir: string): void {
  if (sharedNow(dataDir)) return;
  let entries;
  try { entries = readdirSync(temp, { withFileTypes: true }); } catch { return; } // no temp folder yet
  for (const entry of entries) {
    if (!(entry.isDirectory() ? BODIES_DIR : entry.isFile() ? TURN_FILE : undefined)?.test(entry.name)) continue;
    try { rmSync(path.join(temp, entry.name), { recursive: true, force: true }); } catch { /* in use: the next start tries again */ }
  }
}
