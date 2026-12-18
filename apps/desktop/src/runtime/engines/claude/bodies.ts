// The requests of a Claude Code turn as it really sends them: asked to (lean.ts bodiesEnv), the CLI writes each request body
// into a folder of the turn before it sends it. They are read at each model request, so the context view shows what the model
// has and nothing put together (CEO 18.12.2026). A web search runs in a request of its own; that one is not the agent's context.
// Owns: the turn's body folder and which body is the agent's. Never: leaves a body on disk after the turn, or makes one up – a
// CLI that writes none leaves the app's own record, under its own name ('engine').

import * as path from 'node:path';
import type { EngineTurnInput } from '../types.ts';
import { isRecord } from '../shared.ts';
import type { FileOps } from './files.ts';
import { CORE_TOOLS } from './lean.ts';

export class RequestBodies {
  readonly dir: string;
  private readonly files: FileOps;
  private readonly agentTurn: boolean;
  private readonly onRequest: NonNullable<EngineTurnInput['onRequest']>;
  private recorded = false;
  private looking: Promise<void> = Promise.resolve();

  constructor(files: FileOps, dir: string, agentTurn: boolean, onRequest: NonNullable<EngineTurnInput['onRequest']>) {
    this.files = files;
    this.dir = dir;
    this.agentTurn = agentTurn;
    this.onRequest = onRequest;
  }

  /** Hands on the agent's newest request since the last look, one look at a time; `own`: the app's record, when no request was ever found. */
  look(own?: () => void): Promise<void> {
    this.looking = this.looking.then(async () => {
      const body = await this.newest();
      if (!body && (this.recorded || !own)) return;
      this.recorded = true;
      if (body) this.onRequest('http', body); else own?.();
    }).catch(() => undefined); // the view's record never ends a turn
    return this.looking;
  }

  /** Only what the model has goes on: the account's ids, limits and switches of the request stay out. Read files are deleted. */
  private async newest(): Promise<Record<string, unknown> | undefined> {
    let found: Record<string, unknown> | undefined;
    for (const name of (await this.files.files(this.dir)).reverse()) {
      if (!name.endsWith('.request.json')) continue;
      const file = path.join(this.dir, name);
      if (!found) {
        let body: unknown;
        try { body = JSON.parse(Buffer.from(await this.files.readFile(file)).toString('utf8')); } catch { continue; } // not whole yet: the next look reads it
        if (isRecord(body) && this.isAgents(body)) found = { system: body.system, tools: body.tools, messages: body.messages };
      }
      await this.files.rm(file).catch(() => undefined);
    }
    return found;
  }

  private isAgents({ tools }: Record<string, unknown>): boolean {
    return !this.agentTurn || (Array.isArray(tools) && tools.some((tool) => isRecord(tool) && CORE_TOOLS.includes(String(tool.name))));
  }

  async remove(): Promise<void> { await this.files.rmDir(this.dir).catch(() => undefined); }
}
