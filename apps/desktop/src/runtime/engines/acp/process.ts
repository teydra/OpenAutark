// One ACP agent process per account: spawn (heavy lease, the account's own environment without
// provider API keys), initialize, the sessions that live in this process, routing session/update
// and session/request_permission to the turn running in a session, and idle shutdown 10 minutes
// after the last turn (or probe) ended.
// Owns: process lifetime and per-session bookkeeping (config offers, MCP proxy key, running turn).
// Updates for a session without a running turn (e.g. the history session/load replays) are
// dropped; a permission request without a running turn is answered 'cancelled'.
// Never: builds prompts or maps updates (turn.ts / updates.ts), reads the agent's home or token
// files, or keeps state a restart would need (sessions are reopened by id).

import type { Lease, Supervisor } from '../../system/supervisor.ts';
import { childEnv } from '../codex/server.ts';
import { AcpConnection, AcpRpcError, METHOD_NOT_FOUND, initialize, type AgentInfo } from './protocol.ts';
import { parseConfig, type SessionConfig } from './config.ts';
import { idleShutdown, isRecord, str } from '../shared.ts';
import type { IdleStop } from '../../../shared/flow/lazy.ts';
import type { PlanDecisions } from './copilot-decisions.ts';
import type { QuotaReader } from './quota.ts';

/** How to start one account's agent (the provider table, PR8, supplies it). */
export interface AcpLaunch {
  name: string; // shown in messages ("Gemini CLI is not signed in for this account.")
  command: string;
  args: string[];
  env?: Record<string, string | undefined>; // e.g. the account's isolated home
  /**
   * #28 (Autark-Plus, Grok Build): the auth method that only reuses a sign-in the CLI already holds. When initialize
   * offers one it is authenticated right away (headless – it never opens a browser), because that agent refuses
   * session/new without it. Without such a method (not signed in) nothing happens and session/new asks for the sign-in.
   */
  silentAuth?: RegExp;
  /** 2.1.118: reads what is left of the plan, asked from the CLI itself (quota.ts); absent where it offers nothing. */
  quota?: QuotaReader;
  /** 18.1.22: the plan's own decision model for Moonwalk's quick presses (copilot-decisions.ts); GitHub Copilot only. */
  decisions?: PlanDecisions;
}

/** #28: how long the authenticate of a saved sign-in may take (it refreshes a token at most). */
const SILENT_AUTH_MS = 30_000;

/** The running turn of a session. */
export interface SessionTurn {
  update(update: Record<string, unknown>): void;
  permission(params: Record<string, unknown>): Promise<unknown>;
}

export interface LiveSession { id: string; config: SessionConfig; proxyKey?: string; turn?: SessionTurn }

export interface AcpProcessOptions {
  key: string; // account id (lease owner)
  launch: AcpLaunch;
  supervisor: Supervisor;
  cwd: string;
  version: string;
  env?: NodeJS.ProcessEnv;
  idleMs?: number;
  onExit?: (process: AcpProcess) => void;
}

export class AcpProcess {
  readonly launch: AcpLaunch;
  readonly info: AgentInfo;
  readonly conn: AcpConnection;
  readonly sessions = new Map<string, LiveSession>();
  private readonly lease: Lease;
  private readonly options: AcpProcessOptions;
  private readonly idle: IdleStop;
  private disposed = false;
  /** The login the agent named when it reused its saved sign-in (Grok Build: `_meta.email`). */
  email?: string;

  private constructor(options: AcpProcessOptions, lease: Lease, conn: AcpConnection, info: AgentInfo) {
    this.options = options;
    this.launch = options.launch;
    this.lease = lease;
    this.conn = conn;
    this.info = info;
    this.idle = idleShutdown(options.idleMs, () => void this.dispose());
  }

  /** Spawns the agent and runs initialize; rejects (and kills it) when that fails. */
  static async start(options: AcpProcessOptions): Promise<AcpProcess> {
    const { launch, supervisor } = options;
    const lease = supervisor.spawn({
      command: launch.command, args: launch.args, owner: `acp:${options.key}`, kind: 'heavy', cwd: options.cwd,
      env: childEnv(options.env ?? process.env, launch.env ?? {}), stdio: ['pipe', 'pipe', 'ignore'],
    });
    let conn: AcpConnection;
    let info: AgentInfo;
    try {
      conn = new AcpConnection(lease.child);
      info = await initialize(conn, options.version);
    } catch (error) {
      await lease.release();
      throw error;
    }
    const proc = new AcpProcess(options, lease, conn, info);
    proc.wire();
    await proc.reuseSignIn();
    proc.idle.touch();
    return proc;
  }

  /** #28: authenticate with the launch's saved-sign-in method when the agent offers it; a refusal leaves the sign-in to session/new. */
  private async reuseSignIn(): Promise<void> {
    const pattern = this.launch.silentAuth;
    const method = pattern ? this.info.authMethods.find((one) => pattern.test(one.id)) : undefined;
    if (!method) return;
    const answer = await this.conn.request('authenticate', { methodId: method.id, _meta: { headless: true } }, SILENT_AUTH_MS).catch(() => undefined);
    this.email = isRecord(answer) && isRecord(answer._meta) ? str(answer._meta.email)?.slice(0, 200) : undefined;
  }

  private wire(): void {
    this.conn.onNotification((note) => {
      if (note.method !== 'session/update') return;
      const session = this.sessions.get(str(note.params.sessionId) ?? '');
      const update = isRecord(note.params.update) ? note.params.update : undefined;
      if (!session || !update) return;
      if (update.sessionUpdate === 'config_option_update') session.config = parseConfig(update, session.config);
      session.turn?.update(update);
    });
    this.conn.handler = async (method, params) => {
      if (method === 'session/request_permission') {
        const turn = this.sessions.get(str(params.sessionId) ?? '')?.turn;
        return turn ? turn.permission(params) : { outcome: { outcome: 'cancelled' } };
      }
      // fs/* and terminal/* are not offered in initialize; anything else is unknown to us.
      throw new AcpRpcError('remote', METHOD_NOT_FOUND, 'This action is not available.');
    };
    this.conn.onClose(() => {
      this.idle.clear();
      try { this.options.onExit?.(this); } catch { /* isolate */ }
      this.sessions.clear();
      void this.lease.release();
    });
  }

  get running(): boolean { return !this.conn.isClosed; }

  /** Records a session opened by session/new|load|resume (its answer carries the config offers). */
  addSession(id: string, result: unknown, proxyKey?: string): LiveSession {
    const session: LiveSession = { id, config: parseConfig(result), proxyKey };
    this.sessions.set(id, session);
    return session;
  }

  /** Routes the session's updates and permission requests to `turn` until the returned detach. */
  attachTurn(session: LiveSession, turn: SessionTurn): () => void {
    session.turn = turn;
    return () => { if (session.turn === turn) session.turn = undefined; };
  }

  /** A sign-in runs in this process and opens the browser: whenever the process is ended later, browsers stay. */
  mayOpenBrowser(): void {
    this.lease.mayOpenBrowser();
  }

  /** Marks work in progress (no idle shutdown meanwhile) – a probe or a sign-in. Returns the end function. */
  hold(): () => void {
    return this.held(this.idle.hold());
  }

  /** A turn runs (held like hold()); its process then counts as one that carried a turn (supervisor: orphan sweep, kill warning). */
  beginTurn(): () => void {
    this.lease.carriesTurn();
    return this.held(this.idle.hold());
  }

  /** Held now: a turn, a probe or a sign-in runs in it. */
  get busy(): boolean { return this.idle.busy; }

  /**
   * 22.12.2026: its program was updated (engines/cli-update.ts) – it ends now when nothing runs in it, else when the
   * last hold ends; a turn in flight is never cut. The engine no longer hands it new work.
   */
  retire(): void {
    this.retiring = true;
    if (!this.idle.busy) void this.dispose();
  }

  private retiring = false;

  /** Retired (its program was updated): it gets no new work, and what it says about its offer is not kept. */
  get retired(): boolean { return this.retiring; }

  private held(end: () => void): () => void {
    return () => { end(); if (this.retiring && !this.idle.busy) void this.dispose(); };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.idle.clear();
    this.conn.close(new AcpRpcError('closed', -32099, 'The agent was stopped.'));
    await this.lease.release();
  }
}
