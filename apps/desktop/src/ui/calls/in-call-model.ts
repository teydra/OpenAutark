// Calls rebuilt (DESIGN 07.12.2026 §2.4, owner: "open at every stage but clean"): the in-call screen's words as plain
// functions over the one live state (CallLiveState, runtime/calls/live/hub.ts) – who is in (the lead first, then by
// when they came), who listens ("Cleo, Dan +8"), who knocks, the Digest line under each face ("running tests · 2m",
// "working", "idle"), the caption's last three lines (a partial one greyed, a voice line cut by barge-in
// split into heard and unheard), Luna's quiet line while it decides, the engine badge and its details (engine, model, account, plan /
// API key with the money so far / free, voice mode, words spoken).
// Owns: these rules. Never: reads stores or the clock (callers pass `now`), renders.

import { callLength, seenNotice } from '../../shared/model/call.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { CallShareKind } from '../../shared/model/call-share.ts';
import { VOICE_NAME } from '../../shared/model/voice-line.ts';
import type { CallAgentState, CallCaptionLine, CallLiveState, CallVoiceState } from '../../shared/model/call-live.ts';
import { time } from '../lib/format.ts';

export { digestLine } from './digest-line.ts';

/** Nothing here can turn speech into text (a phone alone, its live voice failed): said in place of "Listening". */
export const UNHEARD = 'Your words can’t be understood here. They went to the chat as a recording.';

/**
 * 3.4.69: the card's note that no model can answer because paid use is off (runtime/calls/no-lane.ts sayNoLane writes it with
 * details.allow 'paid'): its words, shown under the title with [Allow] while paid use still is off; undefined once it is on.
 */
export function paidOffNote(messages: readonly Pick<Message, 'kind' | 'meta'>[], callId: string, paidOn: boolean): string | undefined {
  if (paidOn) return undefined;
  for (let index = messages.length - 1; index >= 0; index--) {
    const status = messages[index].kind === 'status' ? messages[index].meta.status : undefined;
    if (status?.details?.callId === callId && status.details.allow === 'paid') return status.text;
  }
  return undefined;
}

/** The agents the voice speaks for: the lead first, then in the order they came in. */
export function inAgents(state: Pick<CallLiveState, 'agents' | 'lead'>): CallAgentState[] {
  return state.agents.filter((agent) => agent.role === 'in')
    .sort((a, b) => (a.agentId === state.lead ? -1 : b.agentId === state.lead ? 1 : a.since - b.since));
}

/** The agents in the background, by name. */
export function listeningAgents(state: Pick<CallLiveState, 'agents'>): CallAgentState[] {
  return state.agents.filter((agent) => agent.role === 'listening').sort((a, b) => a.name.localeCompare(b.name));
}

export function knockingAgents(state: Pick<CallLiveState, 'agents'>): CallAgentState[] {
  return state.agents.filter((agent) => agent.role === 'knocking').sort((a, b) => a.since - b.since);
}

/** "Listening: Cleo, Dan +8"; undefined when nobody listens. */
export function listeningLine(state: Pick<CallLiveState, 'agents'>, shown = 2): string | undefined {
  const names = listeningAgents(state).map((agent) => agent.name);
  if (!names.length) return undefined;
  const head = names.slice(0, shown).join(', ');
  return `Listening: ${head}${names.length > shown ? ` +${names.length - shown}` : ''}`;
}

/** "Ava", "Ava and Ben", "Ava, Ben and Cleo". */
export function andList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** The word for a call nobody hears yet: the in-call title, the voice details and the call card (call-card-model.ts). */
export const CONNECTING = 'Connecting…';

/**
 * "Leadership · 3:12"; "Connecting… · Leadership" (no clock) while this device's voice is not yet connected – the state
 * first, so a long chat name cannot cut it off.
 */
export function titleLine(title: string, startedAt: number, now: number, connecting = false): string {
  return connecting ? `${CONNECTING} · ${title}` : `${title} · ${callLength(now - startedAt)}`;
}

/** One caption line as the screen draws it: who, the heard part and (cut by barge-in) the unheard rest; partial = greyed. */
export interface CaptionView { key: string; name: string; side: 'person' | 'agent' | 'other'; heard: string; unheard: string; partial: boolean }

/** The caption's last `count` lines. */
export function captionView(lines: readonly CallCaptionLine[], count = 3): CaptionView[] {
  return lines.slice(-count).map((line) => {
    const cut = line.heardChars !== undefined && line.heardChars < line.text.length ? line.heardChars : line.text.length;
    const side = line.from === 'person' ? 'person' : line.from.startsWith('voice:') ? 'agent' : 'other';
    return { key: `${line.at}:${line.from}`, name: line.name, side, heard: line.text.slice(0, cut), unheard: line.text.slice(cut), partial: !!line.partial };
  });
}

/**
 * The Gate's quiet line while it decides. Whom it brought in shows on that agent's face (whyLine), whom it heard wanting
 * to speak in the floor's queue (FloorQueue.tsx). No model is named: which one decides is a setting (Settings' Decisions).
 */
export function gateLine(state: Pick<CallLiveState, 'gate'>): string | undefined {
  return state.gate?.pending ? 'Checking who\'s needed…' : undefined;
}

/** Why an agent came in, as its face says it. The Gate's reason stands alone: a name said asks no model at all. */
export function whyLine(agent: Pick<CallAgentState, 'by' | 'why'>): string | undefined {
  if (!agent.why || agent.by === 'start') return undefined;
  if (agent.by === 'gate' || agent.by === 'chat') return agent.why; // the chat's own change: "joined the chat during the call"
  return `${agent.by.startsWith('agent:') ? 'brought in' : 'added'} – ${agent.why}`;
}

/** How long the sentence of an agent that hung up stays on the screen. */
const HUNG_UP_MS = 120_000;

/** "Ava hung up: In a test, back at ten." – each agent that left the call by itself and said why, for two minutes. */
export function hungUpLines(state: Pick<CallLiveState, 'agents'>, now: number): string[] {
  return state.agents.filter((agent) => agent.role === 'out' && agent.by === `agent:${agent.agentId}` && agent.why && now - agent.since < HUNG_UP_MS)
    .sort((a, b) => a.since - b.since).map((agent) => `${agent.name} hung up: ${agent.why}`);
}

/**
 * The badge in the title row: the engine's short name ("ChatGPT Live"), "Quiet" added while the voice only listens. The
 * runtime names no voice for the chat's plain voice conversation: while this device runs it, the badge says "Voice chat".
 * With no voice named yet it says just "Voice": the title already says Connecting….
 */
export function engineBadge(voice: Pick<CallVoiceState, 'engine' | 'mode'> | undefined, conversation = false): string {
  if (!voice) return conversation ? 'Voice chat' : 'Voice';
  return `${VOICE_NAME[voice.engine]}${voice.mode === 'quiet' ? ' · quiet' : ''}`;
}

/** What paying looks like: "your plan", "API key · ~$0.05/min · 4:10 so far ≈ $0.21", "free". */
export function costLine(voice: Pick<CallVoiceState, 'paid' | 'costUsd'>, ranMs: number, perMinuteUsd?: number): string {
  if (voice.paid === 'plan') return 'your plan';
  if (voice.paid === 'free') return 'free';
  const parts = ['API key'];
  if (perMinuteUsd !== undefined) parts.push(`~$${perMinuteUsd.toFixed(2)}/min`);
  if (voice.costUsd !== undefined) parts.push(`${callLength(ranMs)} so far ≈ $${voice.costUsd.toFixed(2)}`);
  return parts.join(' · ');
}

/** The engine badge's details, row by row (label, value). */
export function engineDetails(voice: CallVoiceState | undefined, ranMs: number, perMinuteUsd?: number, conversation = false): Array<[string, string]> {
  if (!voice) return [['Voice', conversation ? 'Voice chat on this device' : CONNECTING]];
  const rows: Array<[string, string]> = [
    ['Voice', VOICE_NAME[voice.engine]],
    ['Model', voice.model],
  ];
  if (voice.account) rows.push(['Account', voice.account]);
  rows.push(['Cost', costLine(voice, ranMs, perMinuteUsd)]);
  if (voice.planStatus) rows.push(['Plan', voice.planStatus]);
  rows.push(['Mode', voice.mode === 'quiet' ? 'quiet – speaks only when asked' : 'live']);
  rows.push(['Words spoken', String(voice.wordsSpoken)]);
  return rows;
}

/** The pill: "3:12 Ava" (the lead, or who speaks now). */
export function pillLine(state: Pick<CallLiveState, 'agents' | 'lead' | 'startedAt'>, now: number): string {
  const speaking = state.agents.find((agent) => agent.speaking && agent.role === 'in');
  const name = speaking?.name ?? inAgents(state)[0]?.name ?? '';
  return `${callLength(now - state.startedAt)} ${name}`.trim();
}

/** The red strip's words while this device shows its screen or camera: the agents that see it now, else the newest look at it. */
export function shareStrip(kind: CallShareKind, look: { by: string; at: number } | null, seenBy: readonly string[] = []): { what: string; looked?: string } {
  const looked = seenBy.length ? seenNotice(seenBy, kind) : look ? `${look.by} looked · ${time(look.at)}` : undefined;
  return { what: `Sharing your ${kind}`, ...(looked ? { looked } : {}) };
}
