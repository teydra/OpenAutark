// Calls rebuilt (DESIGN 07.12.2026 §2.1, owner 07.12.2026: "in a chat the call icon opens a call sheet: one more tap calls
// everyone in this chat, or switch to calling anyone from the whole system"): the call sheet's words and choices as plain
// functions – who it offers (the chat's members, or with Whole system every agent and person of the company, agents
// first, a search over both), the main button's label (1:1 "Call Ava", group "Call everyone here", picked "Call 2",
// whole system "Call everyone"), the Luna line, what calls.start gets (scope: none for this chat, pick, system) and the engine line ("ChatGPT Live · your plan · unofficial", "GPT-Live · API key · ~$0.05/min",
// "Free voice (slower)"), and what a row of "+ Add" does in a running call.
// Owns: these rules. Never: reads stores, renders, calls the runtime (CallSheet.tsx does).

import type { CallLiveState, CallScope, VoiceEngineId, VoiceEngineOffer } from '../../shared/model/call-live.ts';
import { FREE_VOICE_LABEL } from '../../shared/model/free-voice.ts';

/** One row of the sheet: an agent (with what it does now) or a person (with the devices that would ring). */
export interface SheetMember {
  id: string;
  kind: 'agent' | 'person';
  name: string;
  /** Agents: their role; people: their title. */
  role: string;
  /** Agents: the Digest line or the live activity ("busy · running tests (2 min)"); absent: idle. */
  busy?: string;
  /** People: their devices ("PC, phone"). */
  devices?: string;
}

/** A private 1:1 (the default chat of a pair): one to call and nobody to add – the call sheet and + Add have nothing to pick there. */
export const privateChat = (chat: { settings: { direct?: boolean } } | undefined): boolean => chat?.settings.direct === true;

export interface SheetInput {
  /** The chat's members other than the person using the sheet (agents and people), in the chat's order. */
  chat: readonly SheetMember[];
  /** Every agent and person of the company (Whole system). */
  system: readonly SheetMember[];
  wholeSystem: boolean;
  query: string;
}

/** Agents first, then people; each by name. */
function ordered(list: readonly SheetMember[]): SheetMember[] {
  return [...list].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'agent' ? -1 : 1));
}

/** The rows the sheet offers: the chat's members (as the chat orders them), or the whole company searched. */
export function offeredMembers(input: SheetInput): SheetMember[] {
  if (!input.wholeSystem) return [...input.chat];
  const words = input.query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = input.system.filter((member) => words.every((word) => `${member.name} ${member.role}`.toLowerCase().includes(word)));
  return ordered(hits);
}

export interface MainButtonInput {
  /** The chat is a 1:1 with this one (their name); undefined for a group. */
  direct?: string;
  wholeSystem: boolean;
  /** Picked rows' names, in tap order. */
  picked: readonly string[];
}

/** The main button: "Call Ava" (a 1:1, or one picked), "Call 2" (picked), "Call everyone" (whole system), "Call everyone here". */
export function mainButtonLabel(input: MainButtonInput): string {
  if (input.picked.length === 1) return `Call ${input.picked[0]}`;
  if (input.picked.length > 1) return `Call ${input.picked.length}`;
  if (input.wholeSystem) return 'Call everyone';
  return input.direct ? `Call ${input.direct}` : 'Call everyone here';
}

/** "Luna listens and brings in who's needed" when the call would reach more than one agent without a pick. */
export function lunaLine(input: { agents: number; wholeSystem: boolean; picked: number }): string | undefined {
  if (input.picked > 0) return undefined;
  return input.wholeSystem || input.agents > 1 ? "Luna listens and brings in who's needed" : undefined;
}

/** "Ava · Ben · Cleo" – the faces' caption, at most `max` names then "+N". */
export function namesLine(names: readonly string[], max = 4): string {
  return names.length <= max ? names.join(' · ') : `${names.slice(0, max).join(' · ')} +${names.length - max}`;
}

/**
 * What calls.start gets for the sheet's main button. A call of this chat carries no scope (the default); picked rows → pick (in the chat, or in the standing "Calls" chat when Whole system is on –
 * the runtime decides the home, §2.3); Whole system without a pick → system. No engine goes along: the person's voice pick is the
 * setting voice.engine, which the runtime reads when the call connects (call-live-store.ts pickEngine).
 */
export function startParams(input: { conversationId: string; wholeSystem: boolean; picked: readonly string[] }): { conversationId: string; scope?: CallScope } {
  const scope: CallScope | undefined = input.picked.length ? { kind: 'pick', members: [...input.picked] } : input.wholeSystem ? { kind: 'system' } : undefined;
  return { conversationId: input.conversationId, ...(scope ? { scope } : {}) };
}

/**
 * A row of "+ Add" in a running call: its word and what a tap does (no `tap`: nothing). The runtime decides who may come in
 * (calls-chat.ts mayJoin, ring-person.ts); the sheet only leaves out what it always refuses: ringing a person who is not
 * in the call's chat. A 1:1 is private, so there the sheet has no Whole system at all (AddSheet.tsx).
 */
export function addRow(state: Pick<CallLiveState, 'agents' | 'people'>, member: Pick<SheetMember, 'id' | 'kind'>, inChat: ReadonlySet<string>): { label: string; tap?: 'in' | 'invite' } {
  if (member.kind === 'person') {
    const person = state.people.find((entry) => entry.id === member.id);
    if (person?.state === 'in') return { label: 'In the call' };
    if (person?.state === 'ringing') return { label: 'Ringing…' };
    return inChat.has(member.id) ? { label: 'Ring', tap: 'invite' } : { label: 'Not in this chat' };
  }
  const role = state.agents.find((entry) => entry.agentId === member.id)?.role;
  if (role === 'in') return { label: 'In the call' };
  if (role === 'knocking') return { label: 'Let in', tap: 'in' };
  return role === 'listening' ? { label: 'Bring in', tap: 'in' } : { label: 'Add', tap: 'invite' };
}

/** "$0.05" – a per-minute price for a label. */
function usd(value: number): string {
  return `$${value < 0.1 ? value.toFixed(2) : value.toFixed(2).replace(/0$/, '')}`;
}

/** The engine line: its label, the price for an API engine, "unofficial" where it is (every place that shows it says so). */
export function engineLabel(offer: Pick<VoiceEngineOffer, 'label' | 'paid' | 'perMinuteUsd' | 'unofficial'>): string {
  const parts = [offer.label];
  if (offer.paid === 'api' && offer.perMinuteUsd !== undefined) parts.push(`~${usd(offer.perMinuteUsd)}/min`);
  if (offer.unofficial) parts.push('unofficial');
  return parts.join(' · ');
}

/**
 * The voices the sheet lists (DESIGN §2.1: the ones that can run now): ChatGPT Live is left out while it cannot run and no
 * Codex account has "Live voice with my ChatGPT plan" on – Settings is where that is offered, not the sheet (review U-3).
 */
export function sheetEngines(engines: readonly VoiceEngineOffer[], accounts: readonly { provider: string; planVoice?: boolean }[]): VoiceEngineOffer[] {
  const planOn = accounts.some((account) => account.provider === 'codex' && account.planVoice);
  return engines.filter((offer) => offer.id !== 'codex-live' || offer.available || planOn);
}

/** The engine a call takes: the person's pick when it can run now, else the runtime's Auto, else the first that can run. */
export function chosenEngine(engines: readonly VoiceEngineOffer[], auto: VoiceEngineId | undefined, picked: string | null | undefined): VoiceEngineOffer | undefined {
  const runs = engines.filter((offer) => offer.available);
  return runs.find((offer) => offer.id === picked) ?? runs.find((offer) => offer.id === auto) ?? runs[0];
}

/**
 * Only for a linked PC on an older Autark that has no calls.engines: the one voice its call takes – realtime voice with a key
 * when settings.voice.realtime is 'auto', else the free voice.
 */
export function todayEngines(realtime: 'auto' | 'off' | undefined): VoiceEngineOffer[] {
  return realtime === 'auto'
    ? [{ id: 'gpt-realtime', model: 'realtime', label: 'Realtime voice · API key', paid: 'api', available: true }]
    : [{ id: 'talker', model: 'talker', label: FREE_VOICE_LABEL, paid: 'free', available: true }];
}
