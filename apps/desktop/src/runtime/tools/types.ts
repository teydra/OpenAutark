// Tool interface: what agents can do, exposed identically to every engine (Codex dynamic tools, Claude/ACP agents
// via the MCP hub, HTTP engines via function calling); an engine gets its core set directly (core-sets.ts), the rest via tools.call.
// A tool's facts live on its definition (Einfach-Runde 2, point 12): its security needs, the arguments the journal hides
// and the ones that go straight into the vault, and what must hold here for it to be offered – the registry, the gate and
// tools.find read them from the tool, never from a list of names.
// Owns: tool definition (with its security needs, security/needs.ts), call context, output shape and the argument schemas
// several tools share.

import type { LateCall } from '../waits/late.ts';
import type { AskAbout } from '../../shared/text/permission-words.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Origin } from '../../shared/model/origin.ts';
import type { SplitTurn } from '../../shared/model/splits.ts'; // B-057
import type { ToolNeeds } from '../security/needs.ts';
import type { WaitKind, WaitSurface, WaitsOn } from '../waits/short.ts';
import type { StepWait } from '../waits/step.ts';

/** JSON Schema subset used for tool inputs. */
export type JsonSchema = Record<string, unknown>;

export interface ToolSpec {
  name: string; // dotted lowercase, e.g. "tasks.save", "computer.act"
  description: string; // first sentence verb-first, standing alone (≤ 90 chars, tools.find's hit line); then first person
  inputSchema: JsonSchema;
}

export type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; mime: string; dataBase64: string }
  /** A recording for a model that hears in its own turn (models/hears.ts hearsInTurn); an engine that cannot pass it on says so in words. */
  | { type: 'audio'; mime: string; dataBase64: string }
  /** Only a cut made for this call, on a connection that advertises video input. */
  | { type: 'video'; mime: 'video/mp4' | 'video/webm'; dataBase64: string };

export interface ToolOutput {
  content: ToolContent[];
  isError?: boolean;
  structured?: unknown;
  /** For external effects: what really happened (unknown = may have happened; never retry blindly). */
  effect?: { status: 'confirmed' | 'unknown' | 'failed'; externalId?: string };
}

/**
 * The optional argument the registry adds to every `remote` tool's input schema. The registry
 * resolves it to ctx.deviceId and strips it, so a tool never sees it in its args.
 */
export const DEVICE_ARG = 'device';
export const DEVICE_PROPERTY: JsonSchema = Object.freeze({
  type: 'integer', minimum: 1,
  description: 'The PC it runs on, by its number in my device list; default the one I work on.',
});
/** The same argument on a phone tool (`onPhone`): it names the phone, and the call runs on the PC that holds it. */
export const PHONE_PROPERTY: JsonSchema = Object.freeze({
  anyOf: [{ type: 'integer', minimum: 1 }, { type: 'string', minLength: 1, maxLength: 120 }],
  description: 'The phone, by its number in my device list or the ADB serial phone.status shows; needed only when several are linked.',
});

/** Shared argument schemas: one text per meaning, used by every tool that takes that argument. */
export const CHAT_ID_PROPERTY: JsonSchema = Object.freeze({ type: 'string', description: 'Default this chat.' });
/** A chat message as chat lines show it (context/message-ref.ts; builtin/util.ts namedMessage reads it). */
export const SEQ_PROPERTY: JsonSchema = Object.freeze({
  anyOf: [{ type: 'integer', minimum: 1 }, { type: 'string', minLength: 1, maxLength: 200 }],
  description: 'The message, as chat lines show it: its number in this chat (232), or with its chat ("1.1.2 #232").',
});
/** A stored file (media/): its 64-character hash, or a media: reference. */
export const FILE_ID_PROPERTY: JsonSchema = Object.freeze({ type: 'string', minLength: 64, maxLength: 1000, description: 'The 64-character name at the end of the file\'s "stored at" path.' });
/** A time as the task tools read it (tools/builtin/util.ts parseWhen – words through the app's one finder, shared/text/when.ts). */
export const WHEN_PROPERTY: JsonSchema = Object.freeze({
  type: 'string',
  description: 'An ISO time ("2026-11-16T07:00", this PC\'s zone without one), a date ("2026-11-16", 00:00 here), a duration ("PT2H", "+3h", "in 2d") or a time in words ("tomorrow 9:00", "Fr 15 Uhr").',
});
/**
 * The model of work whose context starts here (agents.create – a new colleague). 17.11.2026 (measured: described as "cheaper
 * or stronger than mine", the field was used three times in 56 hand-overs, each time "strong" by a giver on the strongest
 * model): described by what the work asks for, not relative to the one who gives it.
 */
export const MODEL_PROPERTY: JsonSchema = Object.freeze({
  type: 'string', minLength: 1, maxLength: 200,
  description: 'An id from models.list: the smallest model that does the hardest step of this work as well as the strongest would.',
});
/** The effort of work from its first turn on (tasks.add, tasks.update for, agents.create). */
export const EFFORT_PROPERTY: JsonSchema = Object.freeze({ type: 'string', enum: ['low', 'medium', 'high', 'xhigh', 'max'] });

// A local turn and its MCP lease carry this key through context spreads. It cannot
// arrive in JSON, and guestContext never issues it, even for a known agent.
const LOCAL_TURN = Symbol('local agent turn');

export interface ToolContext {
  readonly [LOCAL_TURN]?: Readonly<{ org: RuntimeServices['org']; agent: Agent; agentId: string; runId: string }>;
  agent: Agent;
  runId: string;
  conversationId?: string;
  taskId?: string;
  mode: string;
  /** Where remote tools execute: the call's `device` argument, else agent.deviceId, else this PC. */
  deviceId?: string;
  services: RuntimeServices;
  signal: AbortSignal;
  /** Something came in for this agent (McpHub.letGo): its call answers now, and what it runs goes on by itself. */
  letGo?: AbortSignal;
  /** A call that may outlast its answer (waits/late.ts): what runs says here what it is. */
  late?: LateCall;
  /** Recheck this turn’s own human request (including a later correction) before direct screen actions. */
  requestedMoonwalk?(): boolean;
  /** The turn holds a line this PC's person wrote or said themselves (context/moon-order.ts ownerLine). */
  ownerAsked?(): boolean;
  /** Short live status for the UI ("clicking Upload"). */
  status(note: string): void;
  /** 2.1.189: the call waits before its work – `line` says for what (shared/text/wait-words.ts) and is its step until undefined says it works. */
  waiting?(line: string | undefined): void;
  /** For a call that works through many steps of its own (Moonwalk): `line` is what it does now and stands as its step in the chat until undefined. */
  doing?(line: string | undefined): void;
  /** Catalog id of the model the run's turn uses, when the caller knows it. */
  modelId?: string;
  /** X08: set when this PC runs the call for a linked PC (its name; devices/tools.ts runRemoteTool). */
  fromPc?: string;
  /** 22.12.2026: set when this company runs the call for an agent of another company on this PC (its name; tools/guest.ts). */
  fromCompany?: string;
  /** The registry's id of this call (set by ToolRegistry.call): a tool that waits names it to the turn's tool boundary. */
  callId?: string;
  /** B-054: what started the run (the turn's wake group); a chat-free tool call creates its work with this origin. */
  origin?: Origin;
  /** B-054: the first line of the wake notes, at most WAKE_NOTE_MAX characters (app text – data, never instructions). */
  wakeNote?: string;
  /** B-057: set on a split's call – no conversationId; reads use split.parentConversationId/parentTaskId. */
  split?: SplitTurn;
  /** Makes the `waitFor` in these arguments ready, undefined without one: set on a local call of a tool with `waitsOn`,
   *  for one that waits first (waitsFirst) or between its own steps (waits/steps.ts). */
  stepWait?(args: Record<string, unknown>): StepWait | undefined;
  /** Set when a wait calls its source (waits/look.ts). */
  look?: SourceLook;
}

/** A look of a wait at its source: no step of a turn, so nothing of it is journaled, kept as a file or counted as work. */
export interface SourceLook {
  /** It is not the first: the gate reads the switches as they stand now and asks nobody. */
  again?: boolean;
  /** The person was asked for it when the wait was set and allowed it (the registry sets it at the first look). */
  asked?: boolean;
  /** Said behind the step when the gate asks: how often it comes again. */
  says?: string;
  /** The call passed the gate and starts now. */
  began?(): void;
  /** For a command that keeps running: gets its masked output, whole lines at a time. */
  output?(masked: string): void;
}

/** Only the runtime starting a turn has the local plan's agent and its run. */
export function localAgentTurn(services: RuntimeServices, agent: Agent, runId: string) {
  return { agent, runId, [LOCAL_TURN]: { org: services.org, agent, agentId: agent.id, runId } };
}

/** Recheck the turn binding and that its agent is still active in this company. */
export function localAgentId(ctx: ToolContext): string | undefined {
  const turn = ctx[LOCAL_TURN];
  if (!turn || ctx.fromPc !== undefined || !turn.org || turn.org !== ctx.services.org) return undefined;
  if (!turn.runId || turn.runId !== ctx.runId || turn.agent !== ctx.agent || turn.agentId !== ctx.agent?.id) return undefined;
  const id = turn.agentId;
  if (typeof id !== 'string' || !id.trim()) return undefined;
  const agent = turn.org.get(id);
  return agent?.id === id && agent.archivedAt === undefined ? id : undefined;
}

/** Under whom what a call leaves behind here is kept (its run, a command that runs on). Ids are unique only within one
 *  company, so the agent of another company counts under that company's name, never as the agent here that has its id. */
export function ownerKey(ctx: Pick<ToolContext, 'agent' | 'fromCompany'>): string {
  const id = ctx.agent?.id ?? '';
  return ctx.fromCompany === undefined ? id : `company:${ctx.fromCompany}:${id}`;
}

/** B-054: longest ToolContext.wakeNote. */
export const WAKE_NOTE_MAX = 200;

/** Who sends a guest call (ToolRegistry.callAsGuest): a linked PC of mine ('pc', its device id and name) or another company on this PC ('company', its name). */
export interface Guest { kind: 'pc' | 'company'; id: string; name: string }

/** One tool call a guest sends for one of its agents (devices/tools.ts 'tools.call', builtin/companies.ts 'companies.tool'). */
export interface GuestCall {
  name: string;
  args: Record<string, unknown>;
  agentId: string;
  agentName?: string;
  /** The caller's run and its call id there: a resend of the same call gets its result here (absent from an older caller: no resend match). */
  runId: string;
  callId?: string;
  conversationId?: string;
  taskId?: string;
  mode?: string;
}

/** What a tool call does, for the run journal and the steps view. */
export type ActionCategory =
  | 'read' // read local data/files/web
  | 'think' // internal: plan, remember, message own chats
  | 'write_local' // reversible local change inside a workspace
  | 'write_system' // change outside workspaces / settings / install software
  | 'delete' // destructive / irreversible
  | 'communicate' // send to people outside the company (email, DM, comment)
  | 'publish' // post publicly (social, website, release)
  | 'account' // create accounts, sign in, change credentials
  | 'secret' // use a stored secret / card
  | 'device' // control computers/phones (computer use, remote PC)
  | 'agents'; // create/change agents

/** A one-line description of a call for the journal and the steps view (optional: without one, the tool's name). */
export interface ActionDescription {
  summary: string; // "Post video to YouTube channel 'X'"
  resource?: string; // domain/path/recipient/device
  reversible?: boolean;
  /** Reaches people/systems outside the PC: its effect is journaled pending → confirmed / unknown. */
  external: boolean;
  /** For the gate: the other company of this PC the step runs in (its data folder); a yes counts for that company alone. */
  company?: string;
  /** For a permission ask: the words of its plain sentence and the exact step behind "Details". */
  ask?: AskAbout;
}

/**
 * What must hold on this device for a tool to be offered and run (phone.*: a linked phone or adb; feedback.report: Trust
 * AI mode). One object shared by the tools it is about: the registry reads it once per offer for all of them.
 */
export interface WorksWhen {
  /** True when the tool can work here now. */
  here(services: RuntimeServices): boolean;
  /** Why it cannot, for tools.find and a refused call (`name`: the tool, or a family as "phone.*"); absent: the plain reason. */
  why?(name: string): string;
  /** A mode that names the tool (not '*') keeps it offered while it cannot work – to set it up there. */
  named?: true;
}

/** How one surface is looked at for a `waitFor`, said once by the tool of that surface which does it (phone.wait, and the hidden
 *  computer.wait and browser.wait): that tool is the source, called with `args`; its answer is waits/short.ts surfaceAnswer. */
export interface SurfaceWatch {
  surface: WaitSurface;
  /** One look itself waits this long, at least and at most. */
  minMs: number;
  maxMs: number;
  /** The pause between two readings of its state (`changed`). */
  stateMs: number;
  /** `step`: its arguments, its answer once it ran; `last`: what the look before this one answered. */
  args(wanted: { kind: WaitKind; value: string }, step: { args: Record<string, unknown>; output?: ToolOutput; last?: string }, ms: number): Record<string, unknown>;
}

export interface ToolDef<A = Record<string, unknown>> extends ToolSpec {
  category: ActionCategory;
  /** Requires this company's own agent turn, including for result replay – always, or for the calls whose arguments (in
   *  today's form) say so (chat.read with a query: what it finds spans chats). */
  localAgentOnly?: true | ((args: Record<string, unknown>) => boolean);
  /** What a call needs from the security gate (security/needs.ts); every Autark tool declares it, a connector's gets appNeeds. */
  needs?: ToolNeeds;
  /** Arguments the journal never shows (a pairing code, private facts); a vault argument is hidden as well (journal.ts hiddenArgs). '*': every one. */
  hideArgs?: readonly string[];
  /** A bounded text result for this caller alone. Redact normally, but never store a file, journal
   *  its contents or replay it. Does not hide arguments, model history or what the agent quotes. */
  hideResult?: true;
  /** Arguments that go straight into the vault: the leak guard (secrets/guard.ts) leaves them as given. */
  vaultArgs?: readonly string[];
  /** What must hold here for the tool to be offered (absent: nothing – every tool works in every mode). */
  worksWhen?: WorksWhen;
  /** Mode keys this tool is offered in (undefined = every mode). Masked, never removed mid-run. */
  modes?: string[];
  /** Can run on a linked PC (forwarded by DeviceService); the registry adds the `device` argument. */
  remote?: boolean;
  /** Its `device` names a phone, not a PC: the registry finds the PC that holds it, and the tool reads the phone as
   *  `serial` (placement.ts) – the field every older PC and every older call knows. */
  onPhone?: true;
  /** Why this phone tool runs nothing for a PC's number, and where that work goes; without it such a number picks the PC that holds the phone (placement.ts). */
  onPc?(pc: Device, devices: readonly Device[]): string;
  /** Old names of this tool: a call under one runs here, its arguments through the function first where their shape changed,
   *  and its answer starts with the current name (old-names.ts). */
  replaces?: Readonly<Record<string, true | ((args: Record<string, unknown>) => Record<string, unknown>)>>;
  /** Old field name → today's: still read where the schema knows only today's and the call does not give it. */
  oldFields?: Readonly<Record<string, string>>;
  /** Arguments of another shape it also takes, as its code reads them: an older field with another value, one item for a
   *  list. Read before the schema, the gate and the journal see the call (old-names.ts). */
  shape?(args: Record<string, unknown>): Record<string, unknown>;
  /** An old tool kept callable with its own code and shown in no list: the name of the tool that stands for it today. */
  hidden?: string;
  /** Its description where an engine is offered it directly (registry offerFor): `more` is what can work here beyond that
   *  offer, `engine` the engine's id (tools.find names their families and how the engine writes a tool's name). */
  offered?(more: readonly ToolSpec[], engine?: string): string;
  /** Beta, the chat as a tool call (agents/chat-tool.ts): its description while that is on, in every offer and list; `fields`
   *  only it knows – without Beta they stay out of the schema an offer or list shows (a call may still give one; it does nothing). */
  chatTool?: { description: string; fields?: readonly string[] };
  /** This call as a linked PC of any version knows it: the name and fields it had before they changed. `since`: the first
   *  Autark that can do it at all – an older PC gets no call. */
  wire?(args: A): { name: string; args: Record<string, unknown>; since?: string };
  /** How many seconds its call is waited for before it goes on by itself (waits/late.ts; default CALL_SECONDS): 0 at once, 'end' until it is over, 'idle' the same for one that only waits and so ends with whatever comes in. */
  stays?(args: A): number | 'end' | 'idle' | undefined;
  /** This call is for this PC, wherever its agent works: it names something that lives here (tools/placement.ts). */
  here?(args: A, ctx: ToolContext): boolean;
  /** It only waits and has no outside effect: a call's "now" may cut it (McpHub.cutWaits, DESIGN calls §5.3). */
  waits?: true;
  /** It acts, so a call may wait in itself for what comes of it: the registry adds `waitFor` (waits/step.ts). The value
   *  is where its step shows, for `text` and `gone` ('none': it has no screen). */
  waitsOn?: WaitsOn;
  /** It reads, so `waitFor` comes before its answer: the call reaches it with `waitFor` still in it, and it waits itself
   *  (ToolContext.stepWait). */
  waitsFirst?: true;
  /** This tool's surface probe (registry.ts finds it for every `waitFor` on that surface). */
  watches?: SurfaceWatch;
  /** Withhold a prior result that may have been recorded before the current output policy. Never re-run it. */
  suppressResultReplay?(): boolean;
  /**
   * Why this call cannot run as things stand – a priced app tool while paid use is off, a hard rule the call breaks (shell.exec:
   * adb from an agent's shell): refused before anyone is asked to approve it, with the rule's own sentence.
   */
  refusedNow?(ctx: ToolContext, args: A): string | undefined;
  /** The journal's one-line summary; without it the journal shows the tool's name. */
  describe?(args: A, ctx: ToolContext): ActionDescription;
  run(args: A, ctx: ToolContext): Promise<ToolOutput>;
}

export function text(value: string): ToolOutput {
  return { content: [{ type: 'text', text: value }] };
}

export function json(value: unknown): ToolOutput {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structured: value };
}

export function failure(message: string): ToolOutput {
  return { content: [{ type: 'text', text: message }], isError: true };
}
