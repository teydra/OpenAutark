// The MCP hub: ONE Streamable-HTTP MCP server inside the runtime for every CLI engine run (Claude Code, ACP agents
// through acp/mcp-proxy.ts). Each run gets a lease: a random 32-byte token mapped to the run's tool context (agent,
// run, chat, task, mode, device), reached as `POST /mcp/<token>` or `POST /mcp` with `Authorization: Bearer <token>`.
// JSON response mode only (no SSE): initialize (version echo + Mcp-Session-Id), ping, tools/list (the agent's direct
// offer under MCP-safe wire names – the tool names the run's lease was given, S2: a resumed session's own; without them the
// agent's current offer), tools/call (→ ToolRegistry.call with the lease context), notifications → 202,
// batches. Releasing a lease aborts its in-flight calls; the token is rejected afterwards (401). Nothing depends on
// initialize (the stateless 2026-07-28 core works too).
// A call's id is the model's own tool-call id where the client sends it (Claude Code: params._meta
// "claudecode/toolUseId"), so a re-sent call is the same call to the registry's idempotency and cut-off guard – as
// Codex's call ids are. Without one it is a fresh process-wide "mcp-N": the JSON-RPC id restarts with every client
// connection and could name another call, and a hash of the arguments would hand a deliberate repeat an old result.
// Owns: leases, the JSON-RPC/MCP method handling, version negotiation, the call id.
// Never: runs a tool outside ToolRegistry.call, accepts an unknown token, logs tokens or tool arguments, opens SSE
// streams or sends server-initiated requests.

import { randomBytes } from 'node:crypto';
import type { McpHub, RuntimeServices } from '../contracts.ts';
import type { ToolContext, ToolSpec } from '../tools/types.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import { classify, clip, isRecord, RPC_ERROR, rpcError, rpcResult, type JsonRpcId, type RpcResponse } from './jsonrpc.ts';
import { errorResult, toCallResult, toMcpTool } from './convert.ts';
import { McpToolNames } from './names.ts';
import { engineOffer } from '../tools/core-sets.ts';
import { normalizeName } from '../tools/builtin/tools-meta.ts';
import { withAppNotes } from '../agents/app-notes.ts';
import { safeRedact } from '../tools/outputs.ts';
import { letGo } from '../waits/let-go.ts';

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28'] as const;
export const DEFAULT_PROTOCOL_VERSION = '2025-06-18';
const MAX_BATCH = 64;
const MAX_TOKEN = 128;
/** Where Claude Code puts the model's tool_use id in a tools/call (its CLI sends it with every call). */
export const TOOL_USE_ID_META = 'claudecode/toolUseId';
const CALL_ID = /^[A-Za-z0-9_-]{1,128}$/;

export type LeaseContext = Omit<ToolContext, 'services' | 'signal' | 'status'>;

export interface McpDeps {
  services: () => RuntimeServices;
  /** Origin of the runtime's HTTP server, e.g. "http://127.0.0.1:47213". */
  baseUrl: () => string;
  version?: string;
}

export interface McpHttpResponse {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

interface LeaseState {
  ctx: LeaseContext;
  controller: AbortController;
  inflight: Map<string, { call: AbortController; go: AbortController; tool: string }>; // JSON-RPC request id → call (notifications/cancelled, cutWaits)
  specs?: ToolSpec[]; // offered tools, computed once per lease (mode is fixed for a run)
  tools?: readonly string[]; // the names the turn offers (S2: a resumed session's own)
  engine?: string; // the engine's id: how it writes a tool's name (tools.find's description)
  clock?: () => string; // the time as a part of its own behind each result, for an engine that cannot give it itself (EngineCaps.clock)
}

type Reply = { response?: RpcResponse; sessionId?: string; invalid?: boolean } | undefined;

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const PARSE_ERROR = Symbol('parse_error');

export class Mcp implements McpHub {
  private readonly deps: McpDeps;
  private readonly leases = new Map<string, LeaseState>();
  private callSeq = 0; // process-wide: a fallback call id stays unique per run even across leases (failover)

  constructor(deps: McpDeps) {
    this.deps = deps;
  }

  lease(ctx: LeaseContext, tools?: readonly string[], engine?: string, clock?: () => string): { url: string; token: string; release(): void } {
    const token = randomBytes(32).toString('base64url');
    const state: LeaseState = { ctx: { ...ctx }, controller: new AbortController(), inflight: new Map(), ...(tools ? { tools } : {}), ...(engine ? { engine } : {}), ...(clock ? { clock } : {}) };
    this.leases.set(token, state);
    return {
      url: `${this.base()}/mcp/${token}`,
      token,
      release: () => {
        if (this.leases.get(token) !== state) return;
        this.leases.delete(token);
        state.controller.abort(new WorkforceError('cancelled', 'The run ended.'));
      },
    };
  }

  url(): string {
    return `${this.base()}/mcp`;
  }

  /** Number of live leases (diagnostics). */
  active(): number {
    return this.leases.size;
  }

  /** A call's "now" (DESIGN calls §5.3): aborts the run's in-flight calls of tools that only wait (ToolDef.waits) –
   *  each returns its normal "stopped" result and the model reads the steer next. Tools with outside effects run on. */
  cutWaits(runId: string): number {
    const tools = this.deps.services().tools;
    let cut = 0;
    for (const lease of this.leases.values()) {
      if (lease.ctx.runId !== runId) continue;
      for (const { call, tool } of lease.inflight.values()) {
        if (!tools.get(tool)?.waits || call.signal.aborted) continue;
        call.abort(new WorkforceError('cancelled', 'Stopped: a live call had something new for me.'));
        cut++;
      }
    }
    return cut;
  }

  /** A person calls the agent (calls/live/agent-call.ts): what only waits ends, and a command it waits on runs on under its
   *  id while the call answers now (command.ts) – so the agent reads who calls before a long build is through. */
  letGo(runId: string): void {
    for (const lease of this.leases.values()) if (lease.ctx.runId === runId) for (const { go } of lease.inflight.values()) go.abort();
    letGo(runId);
    this.cutWaits(runId);
  }

  /** Shutdown: aborts every in-flight call and forgets all leases. */
  close(): void {
    for (const state of this.leases.values()) state.controller.abort(new WorkforceError('cancelled', 'The runtime is shutting down.'));
    this.leases.clear();
  }

  /** One HTTP POST to the hub. `token` comes from the path; otherwise the Bearer header counts. */
  async handle(token: string | undefined, body: unknown, headers: Record<string, string | undefined> = {}): Promise<McpHttpResponse> {
    const h = lowerKeys(headers);
    const lease = this.resolve(token, h.authorization);
    if (!lease) {
      return { status: 401, body: rpcError(null, RPC_ERROR.unauthorized, 'Unknown or expired token.'), headers: { ...JSON_HEADERS, 'WWW-Authenticate': 'Bearer' } };
    }
    if (h.origin && !this.originAllowed(h.origin)) {
      return { status: 403, body: rpcError(null, RPC_ERROR.invalidRequest, 'Origin not allowed.'), headers: JSON_HEADERS };
    }
    const payload = parseBody(body);
    if (payload === PARSE_ERROR) return { status: 400, body: rpcError(null, RPC_ERROR.parse, 'Parse error.'), headers: JSON_HEADERS };
    const batch = Array.isArray(payload);
    const messages: unknown[] = batch ? payload : [payload];
    if (!messages.length || messages.length > MAX_BATCH) {
      return { status: 400, body: rpcError(null, RPC_ERROR.invalidRequest, batch && messages.length ? 'Batch too large.' : 'Empty batch.'), headers: JSON_HEADERS };
    }
    // The header names the negotiated version; `initialize` negotiates it in the body instead.
    const version = h['mcp-protocol-version'];
    if (version !== undefined && !(SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(version) && !messages.some(isInitialize)) {
      return { status: 400, body: rpcError(null, RPC_ERROR.invalidRequest, 'Unsupported MCP-Protocol-Version.'), headers: JSON_HEADERS };
    }

    const replies = await Promise.all(messages.map((message) => this.message(lease, message)));
    const responses = replies.flatMap((reply) => (reply?.response ? [reply.response] : []));
    const sessionId = replies.find((reply) => reply?.sessionId)?.sessionId;
    const extra: Record<string, string> = sessionId ? { 'Mcp-Session-Id': sessionId } : {};
    if (!responses.length) return { status: 202, headers: extra };
    if (!batch && replies[0]?.invalid) return { status: 400, body: responses[0], headers: { ...JSON_HEADERS, ...extra } };
    return { status: 200, body: batch ? responses : responses[0], headers: { ...JSON_HEADERS, ...extra } };
  }

  // ------------------------------------------------------------------ internals

  private base(): string {
    return this.deps.baseUrl().replace(/\/+$/, '');
  }

  private resolve(token: string | undefined, authorization: string | undefined): LeaseState | undefined {
    const bearer = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '')?.[1];
    for (const candidate of [token, bearer]) {
      if (!candidate || candidate.length > MAX_TOKEN) continue;
      const lease = this.leases.get(candidate);
      if (lease && !lease.controller.signal.aborted) return lease;
    }
    return undefined;
  }

  /** CLI clients send no Origin; a browser page may only reach the hub from our own origin. */
  private originAllowed(origin: string): boolean {
    try { return new URL(origin).origin === new URL(this.base()).origin; } catch { return false; }
  }

  private async message(lease: LeaseState, raw: unknown): Promise<Reply> {
    const message = classify(raw);
    switch (message.kind) {
      case 'invalid':
        return { response: rpcError(message.id, RPC_ERROR.invalidRequest, 'Invalid request.'), invalid: true };
      case 'response':
        return undefined;
      case 'notification':
        this.notification(lease, message.method, message.params);
        return undefined;
      case 'request':
        if (message.badParams) return { response: rpcError(message.id, RPC_ERROR.invalidParams, 'Params must be an object.') };
        try {
          return await this.request(lease, message.id, message.method, message.params ?? {});
        } catch (error) {
          this.deps.services().log.warn('mcp request failed', { method: clip(message.method, 60), error: clip(error instanceof Error ? error.message : String(error), 300) });
          return { response: rpcError(message.id, RPC_ERROR.internal, 'Internal error.') };
        }
    }
  }

  private notification(lease: LeaseState, method: string, params: Record<string, unknown> | undefined): void {
    if (method !== 'notifications/cancelled' || !params) return;
    const requestId = params.requestId;
    if (typeof requestId !== 'string' && typeof requestId !== 'number') return;
    lease.inflight.get(String(requestId))?.call.abort(new WorkforceError('cancelled', 'The client cancelled the call.'));
  }

  private async request(lease: LeaseState, id: JsonRpcId, method: string, params: Record<string, unknown>): Promise<Reply> {
    switch (method) {
      case 'initialize': {
        const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : DEFAULT_PROTOCOL_VERSION;
        return {
          response: rpcResult(id, {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'workforce', version: this.version() },
          }),
          sessionId: randomBytes(16).toString('base64url'),
        };
      }
      case 'ping':
        return { response: rpcResult(id, {}) };
      case 'tools/list':
        return { response: rpcResult(id, { tools: this.specs(lease).map(toMcpTool) }) };
      case 'tools/call':
        return { response: await this.call(lease, id, params) };
      default:
        return { response: rpcError(id, RPC_ERROR.methodNotFound, `Method not found: ${clip(method, 60)}`) };
    }
  }

  private specs(lease: LeaseState): ToolSpec[] {
    if (lease.specs) return lease.specs;
    const services = this.deps.services();
    const mode = (): ModeInfo => { try { return services.modes.get(lease.ctx.mode); } catch { return services.modes.get('general'); } };
    // The core set + the agent's learned tools + tools.find/tools.call (as the turn's key) – a part's are its agent's,
    // so a forked session gets the exact list it was forked with.
    const offer = (): ToolSpec[] => engineOffer(services, lease.ctx.agent, mode(), { ownTools: true, via: 'mcp', ...(lease.engine ? { id: lease.engine } : {}) });
    if (lease.tools) {
      const tools = lease.tools.flatMap((name) => services.tools.get(name) ?? []);
      // The text of a tool that describes itself by the offer (tools.find: the families it reaches), as offered here.
      let offered = new Map<string, ToolSpec>();
      if (tools.some((tool) => tool.offered)) { try { offered = new Map(offer().map((spec) => [spec.name, spec])); } catch { /* its registered text */ } }
      // Two old names of a resumed session's list may be one tool today.
      lease.specs = [...new Map(tools.map((tool) => [tool.name, offered.get(tool.name) ?? { name: tool.name, description: tool.description, inputSchema: tool.inputSchema }])).values()];
      return lease.specs;
    }
    lease.specs = offer();
    return lease.specs;
  }

  private async call(lease: LeaseState, id: JsonRpcId, params: Record<string, unknown>): Promise<RpcResponse> {
    const called = params.name;
    if (typeof called !== 'string' || !called) return rpcError(id, RPC_ERROR.invalidParams, 'Missing tool name.');
    const args = params.arguments ?? {};
    if (!isRecord(args)) return rpcError(id, RPC_ERROR.invalidParams, 'Tool arguments must be an object.');
    const services = this.deps.services();
    const name = new McpToolNames(this.specs(lease)).resolve(called) ?? oldName(services, called);
    if (!name) return rpcError(id, RPC_ERROR.invalidParams, `Unknown tool: ${clip(called)}`);
    const [call, go] = [new AbortController(), new AbortController()];
    const key = String(id);
    // tools.call runs another tool: remember the one that runs, so cutWaits sees a wait behind it.
    const inner = name === 'tools.call' && typeof args.name === 'string' ? args.name : name;
    const entry = { call, go, tool: inner };
    lease.inflight.set(key, entry);
    try {
      const signal = AbortSignal.any([lease.controller.signal, call.signal]);
      const output = await services.tools.call(name, args, { ...lease.ctx, signal, letGo: go.signal, status: () => {} }, this.callId(params));
      // What the app tells the running turn comes with this result (agents/app-notes.ts), never as a person's line.
      const runId = lease.ctx.runId;
      const taken = (line: string) => { if (runId) try { services.runs.item(runId, { kind: 'note', data: { appNote: safeRedact(services.secrets, line) }, effectStatus: 'none' }); } catch { /* the run log only */ } };
      const result = toCallResult(withAppNotes(runId, output, taken));
      if (lease.clock) result.content.push({ type: 'text', text: lease.clock() });
      return rpcResult(id, result);
    } catch (error) {
      // Tool failures are results the model can read, not protocol errors.
      services.log.warn('mcp tool call failed', { tool: name, runId: lease.ctx.runId, error: clip(error instanceof Error ? error.message : String(error), 300) });
      return rpcResult(id, errorResult(toErrorData(error).message));
    } finally {
      if (lease.inflight.get(key) === entry) lease.inflight.delete(key);
    }
  }

  /** The model's own tool-call id when the client sends one, else a fresh "mcp-N" (see the header). */
  private callId(params: Record<string, unknown>): string {
    const own = isRecord(params._meta) ? params._meta[TOOL_USE_ID_META] : undefined;
    return typeof own === 'string' && CALL_ID.test(own) ? own : `mcp-${++this.callSeq}`;
  }

  private version(): string {
    if (this.deps.version) return this.deps.version;
    try { return this.deps.services().host.app.version || '0.0.0'; } catch { return '0.0.0'; }
  }
}

/** The HTTP server normally passes parsed JSON; strings and bytes are parsed here. */
function parseBody(body: unknown): unknown {
  let text: string | undefined;
  if (typeof body === 'string') text = body;
  else if (body instanceof Uint8Array) text = new TextDecoder().decode(body);
  if (text === undefined) return body === undefined ? PARSE_ERROR : body;
  try { return JSON.parse(text) as unknown; } catch { return PARSE_ERROR; }
}

/** A running session may still say an old name that is in no list: the registry runs it as today's tool and checks it so. */
function oldName(services: RuntimeServices, called: string): string | undefined {
  const name = normalizeName(called);
  const tool = services.tools.get(name);
  return tool && (tool.hidden || tool.name !== name) ? name : undefined;
}

function isInitialize(message: unknown): boolean {
  return isRecord(message) && message.method === 'initialize';
}

function lowerKeys(headers: Record<string, string | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = Array.isArray(value) ? value[0] : value;
  return out;
}
