// The RPC handler table: every method of src/shared/api/methods.ts is registered here by one
// handler module (src/runtime/rpc/handlers/<domain>.ts) with ONE statement of what it asks (Einfach-Runde 2, point 20 –
// owner 30.11.2026: "the rules simply apply to everyone", no ladder of device tiers):
//   agent  – what an owner session that is not the person needs for it – an agent's `wf`, a runtime.json token
//            (security/rpc-needs.ts: open, a switch, the person's own step, or what the call decides); its handler is
//            wrapped with security/rpc-guard.ts, which reads that declaration;
//   secure – true: a phone/browser reaches it only over a secure transport (loopback, the local https proxy, the
//            tailnet); plain LAN http hears "Open the HTTPS address" (secrets, plans, devices, paths, a browser's view,
//            and what acts on the PC itself – what travels must not be read on the way);
//   params – the method's params as a JSON Schema (Einfach-Runde 2, point 21: described once) – checked before the guard
//            and the handler with the tools' own validator (tools/validate.ts), so a key the method does not take, a wrong
//            type or a missing required key is a bad_request; rpc.methods hands out the schema itself. The handler still
//            reads its values with rpc/params.ts (ids, lengths, defaults), but keeps no key list of its own.
// The owner's window and every paired phone or browser of theirs (a device token is the owner's, one tier) call every
// method under that one rule. The server (server.ts), session.info (with the methods that would need a secure transport)
// and rpc.methods read this statement; nothing else lists who may do what.
// C8: an external agent (scope kind 'external', bridges/external-agents.ts) reaches only methods registered `external`
// (one handler for every caller, point 22 – it works through who calls, rpc/actor.ts) or with an external variant
// (`addExternal`: messages.send, files.upload), which the table then serves it.
// F-52: a person of the organisation (scope kind 'person', runtime/people) reaches only methods registered `person` (the
// same one handler) or with a person variant (`addPerson`: the tasks, the shared pane, speech and messages.send with rules
// of their own; push and chats.direct with the owner's same body); everything else is closed to people. F13: `ceo` is open only to a person whose scope carries the role
// 'ceo' (people/service.ts authenticate), over a secure transport where it says `personSecure` (people.invite and
// people.closeInvite: the link and code travel in the answer).
// Owns: handler/registration types, the call rule and its check (scopeDenial). Never: business logic (handlers delegate to
// RuntimeServices / RpcExtras), or runs a person's handler for an external agent.

import type { MethodName, ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import type { ClientScope, Topic } from '../../shared/api/protocol.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { RpcExtras } from './extras.ts';
import { checkCall } from '../security/rpc-guard.ts';
import type { RpcNeed } from '../security/rpc-needs.ts';
import type { JsonSchema } from '../tools/types.ts';
import { validate } from '../tools/validate.ts';
import { WorkforceError } from '../../shared/errors.ts';

/** One method's statement at its registration (see the header). */
export interface MethodSpec {
  agent: RpcNeed;
  secure?: true;
  params: JsonSchema;
  /**
   * Point 22 (one handler per method): people of the organisation ('ceo': only a CEO) and external agents call this same
   * handler – it works through who calls (rpc/actor.ts) instead of a second variant (`addPerson`, `addExternal`).
   */
  person?: 'member' | 'ceo';
  /** A person reaches it over a secure transport only (F13: a CEO's invite – the link and code travel in the answer). `secure` is the owner's phones' rule. */
  personSecure?: true;
  external?: true;
}

/** What the server checks for a call: the method's transport rule, and which other kinds of caller reach their variants. */
export interface CallRule {
  secure?: true;
  /** F-52: people of the organisation reach the person variant; F13 'ceo': only a CEO. */
  person?: 'member' | 'ceo';
  /** F13: the person variant over a secure transport only (its own statement – addPerson `secure`). */
  personSecure?: true;
  /** C8: external agents reach the external variant (their own chat only). */
  external?: true;
  /** A method that exists for people only: the owner's side has no handler for it. */
  personOnly?: true;
}

/** Per-call context handed to handlers. */
export interface HandlerContext {
  scope: ClientScope;
  services: RuntimeServices;
  extras: RpcExtras;
  /** The connection's live subscription set (events.subscribe/unsubscribe mutate it). */
  topics: Set<Topic>;
  /** Aborted when the connection closes (long calls may observe it). */
  signal: AbortSignal;
  /** Set by the server: owner, or a device on a secure transport. Absent counts as not secure. */
  secure?: boolean;
}

export type Handler<M extends MethodName> = (params: ParamsOf<M>, ctx: HandlerContext) => Promise<ResultOf<M>> | ResultOf<M>;

export interface HandlerEntry {
  handler: Handler<MethodName>;
  rule: CallRule;
  /** The method's params (absent for a method that exists for people only). */
  params?: JsonSchema;
}

export class HandlerTable {
  private readonly entries = new Map<string, HandlerEntry>();
  /** C8: what an external agent's call runs, per method (its own checks, never the person's handler). */
  private readonly externals = new Map<string, Handler<MethodName>>();
  private readonly merged = new Map<string, HandlerEntry>();
  /** F-52: what a person's call runs, per method (its own checks, never the owner's handler); F13 `ceo`: only for a CEO person. */
  private readonly persons = new Map<string, { handler: Handler<MethodName>; ceo?: true; secure?: true }>();
  /** What each method declared for an owner session that is not the person (rpc-guard.ts reads it). */
  private readonly needs = new Map<string, RpcNeed>();

  /** Registers one method with its statement (see the header). A method may be registered only once (duplicates are a bug). */
  add<M extends MethodName>(method: M, spec: MethodSpec, handler: Handler<M>): void {
    if (this.entries.has(method)) throw new Error(`RPC method registered twice: ${method}`);
    if ((spec.person && this.persons.has(method)) || (spec.external && this.externals.has(method))) throw new Error(`RPC method with a second handler for the same callers: ${method}`);
    this.needs.set(method, spec.agent);
    const run = guarded(method, spec.agent, handler as unknown as Handler<MethodName>);
    const checked: Handler<MethodName> = (params, ctx) => { checkParams(spec.params, params); return run(params, ctx); };
    const rule: CallRule = {
      ...(spec.secure ? { secure: true as const } : {}), ...(spec.external ? { external: true as const } : {}),
      ...(spec.person ? { person: spec.person, ...(spec.personSecure ? { personSecure: true as const } : {}) } : {}),
    };
    this.entries.set(method, { handler: checked, rule, params: spec.params });
    this.merged.delete(method); // a variant registered first may have been merged without it
  }

  /** C8: the external-agent variant of `method` (registered before or after the method itself). */
  addExternal<M extends MethodName>(method: M, handler: Handler<M>): void {
    if (this.externals.has(method) || this.entries.get(method)?.rule.external) throw new Error(`External RPC variant registered twice: ${method}`);
    this.externals.set(method, handler as unknown as Handler<MethodName>);
    this.merged.delete(method);
  }

  /**
   * F-52: the person variant of `method` (registered before or after the method itself; a method may also exist for people
   * only – then the owner's call is refused). F13 `options.ceo`: open only to a CEO person; `options.secure`: over a secure
   * transport only.
   */
  addPerson<M extends MethodName>(method: M, handler: Handler<M>, options: { ceo?: true; secure?: true } = {}): void {
    if (this.persons.has(method) || this.entries.get(method)?.rule.person) throw new Error(`Person RPC variant registered twice: ${method}`);
    this.persons.set(method, { handler: handler as unknown as Handler<MethodName>, ...(options.ceo ? { ceo: true as const } : {}), ...(options.secure ? { secure: true as const } : {}) });
    this.merged.delete(method);
  }

  get(method: string): HandlerEntry | undefined {
    const entry = this.entries.get(method);
    const external = entry ? this.externals.get(method) : undefined;
    const person = this.persons.get(method);
    if (!person && !external) return entry;
    let both = this.merged.get(method);
    if (!both) {
      const refuse: Handler<MethodName> = () => { throw new Error(`No owner handler for ${method}`); };
      const base: HandlerEntry = entry && external
        ? { rule: { ...entry.rule, external: true }, params: entry.params, handler: (params, ctx) => (ctx.scope.kind === 'external' ? external(params, ctx) : entry.handler(params, ctx)) }
        : entry ?? { rule: { personOnly: true }, handler: refuse };
      both = person
        ? {
          rule: { ...base.rule, person: person.ceo ? 'ceo' : 'member', ...(person.secure ? { personSecure: true as const } : {}) },
          ...(base.params ? { params: base.params } : {}),
          handler: (params, ctx) => (ctx.scope.kind === 'person' ? person.handler(params, ctx) : base.handler(params, ctx)),
        }
        : base;
      this.merged.set(method, both);
    }
    return both;
  }

  /** What `method` declared for an agent's `wf` (undefined: no such owner method). */
  needOf(method: string): RpcNeed | undefined {
    return this.needs.get(method);
  }

  methods(): string[] {
    return [...new Set([...this.entries.keys(), ...this.persons.keys()])].sort();
  }
}

/** An owner session that is not the person passes security/rpc-guard.ts with the method's need first; every other session goes straight in. */
function guarded(method: string, need: RpcNeed, handler: Handler<MethodName>): Handler<MethodName> {
  return (params, ctx) => {
    if (!ctx.scope || ctx.scope.kind !== 'owner' || (ctx.scope.person && !ctx.scope.agentId)) return handler(params, ctx); // no scope: the runtime itself
    return checkCall(method, need, params, ctx).then(() => handler(params, ctx));
  };
}

/**
 * A call's params against the method's schema (see the header): bad_request with the first problem – an unknown key named
 * `params.<key>` (as the old key lists named it), any other by its path.
 */
export function checkParams(schema: JsonSchema, params: unknown): void {
  if (params !== undefined && params !== null && (typeof params !== 'object' || Array.isArray(params))) {
    throw new WorkforceError('bad_request', 'Invalid parameter "params": expected an object.', { details: { param: 'params' } });
  }
  const [first] = validate(params ?? {}, schema, 'the method');
  if (!first) return;
  const at = first.indexOf(': ');
  const path = at < 0 ? 'params' : first.slice(0, at);
  const problem = at < 0 ? first : first.slice(at + 2);
  const param = problem.startsWith('unknown property') && path !== 'params' ? `params.${path}` : path;
  throw new WorkforceError('bad_request', `Invalid parameter "${param}": ${problem}.`, { details: { param } });
}

/** True for the owner and for a device on a secure transport. */
export function secureScope(scope: ClientScope): boolean {
  return scope.kind === 'owner' || (scope.kind === 'device' && scope.secure === true);
}

/**
 * Why `scope` may not call a method with `rule`: 'scope' (a caller the method is not open to), 'insecure' (open to it, but
 * only over a secure transport and this one is plain LAN http – absent `secure` counts as plain), or undefined.
 */
export function scopeDenial(rule: CallRule, scope: ClientScope): 'scope' | 'insecure' | undefined {
  const transport = (secure: boolean | undefined) => (secure === true && (scope as { secure?: boolean }).secure !== true ? 'insecure' : undefined);
  switch (scope.kind) {
    case 'owner': return undefined;
    case 'device': return rule.personOnly ? 'scope' : transport(rule.secure);
    case 'person': // F-52; F13: a `ceo` variant only for a CEO person; the variant's own transport rule
      if (!rule.person) return 'scope';
      if (rule.person === 'ceo' && scope.role !== 'ceo') return 'scope';
      return transport(rule.personSecure);
    case 'external': return rule.external ? undefined : 'scope'; // C8: only external variants
    default: return 'scope'; // peers/agents never use the client RPC surface
  }
}

/** True when `scope` may call a method with `rule`. */
export function allowedScope(rule: CallRule, scope: ClientScope): boolean {
  return scopeDenial(rule, scope) === undefined;
}

/** Signature every handler module exports: `export function register(table: HandlerTable): void`. */
export type HandlerModule = (table: HandlerTable) => void;
