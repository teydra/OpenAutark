// The words of a call's two cards, as plain functions. The floating card (CallCard.tsx) while this device talks:
// status "Connecting…", "Listening · 1:23", "Speaking · 1:23", "Working… · 1:23", "On hold · 1:23" and the newest line of the call as its
// caption. The call's item in the chat (CallTranscript.tsx, 1.4.7679 like Dot): "Call ended · 0:48", "Call · 1:12",
// "Missed call · 19:05", two summary lines, and its sheet's title "Call with Ava · Today 21:24 · 48s" ("Call from Ava":
// an agent's ring; the agents of the call and those heard in it, else the chat's name).
// An ended call's summary (CallRecord.summary, written by the live hub) under the
// row – who was in, who listened, the voice and its cost, the stops with their time, and each agent's end verdict.
// Owns: these words. Never: reads stores, the clock or the DOM (callers pass `now` and names).

import { callLength, callRecord, callState, type CallLine, type CallRecord } from '../../../shared/model/call.ts';
import type { CallSummary } from '../../../shared/model/call-live.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { andList, CONNECTING, engineBadge } from '../../calls/in-call-model.ts';
import { listTime, plainPreview, time } from '../../lib/format.ts';

export type CallPhase = 'connecting' | 'listening' | 'speaking' | 'working' | 'held' | 'waiting' | 'lost' | 'deaf';

const PHASE_TEXT: Record<CallPhase, string> = {
  connecting: CONNECTING, listening: 'Listening', speaking: 'Speaking', working: 'Working…', held: 'On hold', waiting: 'Reply waiting', lost: 'Connection lost',
  deaf: 'No sound from your microphone',
};
const CAPTION_MAX = 160;

/**
 * Where this device's call stands. `realtime`: the realtime session's phase (undefined: the voice conversation talks);
 * `voice`: the voice conversation's phase as the status line names it (shell-state.ts voicePhase: "on hold" while
 * another conversation listens, "reply waiting"); `playing`: realtime answer audio still plays.
 */
export function phaseOf(realtime: 'connecting' | 'listening' | 'speaking' | undefined, voice: string | undefined, playing = false): CallPhase {
  if (realtime) return realtime !== 'connecting' && playing ? 'speaking' : realtime;
  if (voice === 'listening' || voice === 'speaking') return voice;
  if (voice === 'on hold') return 'held';
  if (voice === 'reply waiting') return 'waiting';
  return voice === 'transcribing' || voice === 'responding' ? 'working' : 'connecting';
}

/** "Listening · 1:23"; "Connecting…", "Connection lost" and "No sound from your microphone" alone (no clock: they must not look like a running call), and a phase alone while the call's start is not known yet. */
export function statusLine(phase: CallPhase, since: number | undefined, now: number): string {
  if (phase === 'connecting' || phase === 'lost' || phase === 'deaf' || since === undefined) return PHASE_TEXT[phase];
  return `${PHASE_TEXT[phase]} · ${callLength(now - since)}`;
}

/** The chat's call that runs now (its newest running call row), else undefined. */
export function runningCall(messages: readonly Pick<Message, 'kind' | 'meta'>[], now: number): CallRecord | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const call = callRecord(messages[index]);
    if (call && callState(call, now) === 'running') return call;
  }
  return undefined;
}

/** When the call's talk began: the answer of a ring, else its start. */
export function callSince(call: Pick<CallRecord, 'startedAt' | 'ring'>): number {
  return call.ring?.answeredAt ?? call.startedAt;
}

/** The call's newest line as a caption: who said it, which side, and its plain words (the end kept when long). */
export function captionOf(line: CallLine | undefined): { name: string; side: 'agent' | 'person'; text: string } | undefined {
  if (!line) return undefined;
  const text = plainPreview(line.text, Number.MAX_SAFE_INTEGER);
  if (!text) return undefined;
  return { name: line.name, side: line.from.startsWith('agent:') ? 'agent' : 'person', text: text.length > CAPTION_MAX ? `…${text.slice(-(CAPTION_MAX - 1))}` : text };
}

/** "Ava", "Ava and Ben", "Ava, Ben and 2 more". */
export function nameList(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** "Call from Ava" (an agent rang), "Call with Ava" (the agents of the call and those heard in it, else the chat), "Call". */
export function callHeading(call: Pick<CallRecord, 'ring' | 'agents' | 'lines'>, nameOf: (agentId: string) => string | undefined, chatName?: string): string {
  if (call.ring) return `Call from ${nameOf(call.ring.by) ?? 'an agent'}`;
  const names = new Set<string>();
  for (const id of call.agents ?? []) { const name = nameOf(id); if (name) names.add(name); }
  for (const line of call.lines) if (line.from.startsWith('agent:') && line.name) names.add(line.name);
  const who = names.size ? nameList([...names]) : chatName;
  return who ? `Call with ${who}` : 'Call';
}

/** "Call · 21:24 · 4:42" or "Call · 21:24 · running"; an agent's call "Call from Ava · 21:24 · ringing / missed / declined". */
export function callTitle(call: Pick<CallRecord, 'startedAt' | 'endedAt' | 'ring'>, now = Date.now(), agentName?: string, lost = false): string {
  const state = callState(call, now);
  const end = lost && (state === 'ringing' || state === 'running') ? 'connection lost'
    : state === 'ringing' || state === 'missed' || state === 'declined' ? state
    : call.endedAt === undefined ? 'running' : callLength(call.endedAt - (call.ring?.answeredAt ?? call.startedAt));
  return `${call.ring ? `Call from ${agentName ?? 'an agent'}` : 'Call'} · ${time(call.startedAt)} · ${end}`;
}

// ------------------------------------------------------------------ the call item (1.4.7679, like Dot)

/** How long the item says "Summarizing…" after the end before it falls back to the call's first agent line. */
export const SUMMARIZING_MS = 60_000;

/** "48s", "4:42": a call's length as the item and its sheet say it. */
export function shortLength(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : callLength(ms);
}

/**
 * The item's head (Felix's mock 2): its state left – "Call ended", "On call", "Missed call", "Declined call", "Ringing…" –
 * and when right – "20:52 · 0:48" (start · length), a call without talk only its start. `lost`: the link is down, so a live
 * call's state is unknown – "Connection lost", no clock.
 */
export function itemHead(call: Pick<CallRecord, 'startedAt' | 'endedAt' | 'ring'>, now: number, lost = false): { state: string; when: string } {
  const state = callState(call, now);
  const at = time(call.startedAt);
  if (lost && (state === 'ringing' || state === 'running')) return { state: 'Connection lost', when: at };
  if (state === 'ringing') return { state: 'Ringing…', when: at };
  if (state === 'missed') return { state: 'Missed call', when: at };
  if (state === 'declined') return { state: 'Declined call', when: at };
  const length = callLength((state === 'running' ? now : call.endedAt ?? now) - callSince(call));
  return { state: state === 'running' ? 'On call' : 'Call ended', when: `${at} · ${length}` };
}

/** The head in one line, for the chat list's preview and the Calls page: "Call ended · 20:52 · 0:48". */
export function itemLine(call: Pick<CallRecord, 'startedAt' | 'endedAt' | 'ring'>, now: number, lost = false): string {
  const { state, when } = itemHead(call, now, lost);
  return `${state} · ${when}`;
}

/** The item's lines under it (up to six): the end's summary – what the call produced, the result itself – "Summarizing…" for a minute after the end, then the first thing an agent said; '' while it runs or rang out. */
export function itemSummary(call: Pick<CallRecord, 'startedAt' | 'endedAt' | 'ring' | 'lines' | 'summary'>, now: number): string {
  if (callState(call, now) !== 'ended') return '';
  if (call.summary?.text) return call.summary.text;
  if (now - (call.endedAt ?? now) < SUMMARIZING_MS) return 'Summarizing…';
  const said = call.lines.find((line) => line.from.startsWith('agent:'))?.text;
  return said ? plainPreview(said, 160) : '';
}

/** "Today", "Yesterday", "Mon", "12.10" – the day of a call for its sheet. */
function dayWord(at: number, now: number): string {
  const day = listTime(at, now);
  return day === time(at) ? 'Today' : day;
}

/** The transcript sheet's title: "Call with Emil · Today 20:55 · 48s" (a running call: "· running"). */
export function sheetTitle(call: Pick<CallRecord, 'startedAt' | 'endedAt' | 'ring' | 'agents' | 'lines'>, nameOf: (agentId: string) => string | undefined, chatName: string | undefined, now: number): string {
  const ended = call.endedAt !== undefined;
  const length = ended ? shortLength(call.endedAt! - callSince(call)) : 'running';
  return `${callHeading(call, nameOf, chatName)} · ${dayWord(call.startedAt, now)} ${time(call.startedAt)} · ${length}`;
}

/**
 * Calls rebuilt (DESIGN §2.7): the bubble's summary lines of an ended call –
 * "In: Ava and Ben · Listened: Cleo, Dan +8", "ChatGPT Live · ≈ $0.21", "Stopped at 21:24, 21:26", "Ava: yes – moves the build".
 */
export function summaryLines(summary: CallSummary | undefined): string[] {
  if (!summary) return [];
  const lines: string[] = [];
  const heard = [...summary.listened].sort((a, b) => a.localeCompare(b));
  const listened = heard.length ? `Listened: ${heard.slice(0, 2).join(', ')}${heard.length > 2 ? ` +${heard.length - 2}` : ''}` : '';
  const who = [summary.in.length ? `In: ${andList(summary.in)}` : '', listened].filter(Boolean).join(' · ');
  if (who) lines.push(who);
  if (summary.engine) lines.push(`${engineBadge({ engine: summary.engine, mode: 'live' })}${summary.costUsd !== undefined ? ` · ≈ $${summary.costUsd.toFixed(2)}` : ''}`);
  if (summary.stops.length) lines.push(`Stopped at ${summary.stops.map((at) => time(at)).join(', ')}`);
  for (const [name, verdict] of Object.entries(summary.verdicts ?? {})) lines.push(`${name}: ${verdict}`);
  return lines;
}