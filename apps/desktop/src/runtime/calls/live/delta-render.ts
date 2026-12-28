// The one renderer of a call delta: the same text for the "## Live call" section at a turn's
// start (context/prompt-volatile.ts), a steer into a running turn and the note of an idle agent's wake. It speaks as the
// agent ("my voice", "I am in the call"), keeps the delta within CALL_DELTA_TOKENS (older lines collapse to "…N earlier
// lines – in the chat") and never adds what the call did not hold.
// Owns: these texts and the token budget. Never: which lines are new (bridge.ts), times' zone (the caller's `time`).

import { CALL_DELTA_TOKENS, type CallDelta, type CallDeltaLine } from '../../../shared/model/call-live.ts';
import type { CallShare } from '../../../shared/model/call-share.ts';
import { oneLine } from '../../../shared/text/step-label.ts';
import { moonOrder } from '../../context/moon-order.ts';
import { sharesLine } from './seen.ts';

/** About four characters a token – the budget's estimate. */
export const CHARS_PER_TOKEN = 4;
const LINE_CHARS = 600;

export interface DeltaView {
  /** The agent reading it. */
  selfName: string;
  role: 'in' | 'listening';
  /** The person's name (the owner's). */
  person: string;
  /** "14:02:11" in the person's zone. */
  time(ms: number): string;
  /** Someone else is on the line (a caller, another app's audio): they hear the voice. */
  outside?: true;
  /** The call has ended: nobody hears the agent there any more. */
  over?: true;
  /** What the agent was given in this call before (alreadyLine). */
  had?: readonly string[];
}

export interface SectionView extends DeltaView {
  chatTitle: string;
  /** "3:12" – how long the call runs. */
  elapsed: string;
  /** "ChatGPT Live on the plan"; absent: no voice yet. */
  engine?: string;
  /** "S23 (phone)". */
  devices: string[];
  /** What is shown in the call now (CallLog.shares): the agent learns there is something to look at. */
  shares: CallShare[];
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

const clip = (text: string, max = LINE_CHARS): string => oneLine(text, max);

function quote(text: string): string {
  return `"${clip(text).replace(/"/g, "'")}"`;
}

/** One line as the agent reads it. */
export function lineText(line: CallDeltaLine, view: DeltaView): string {
  switch (line.who) {
    case 'person':
      // an app on this PC marked this as the person's voice (the Audio Port's source 'person'): the agent sees that door
      return `${line.name || view.person}${line.source === 'person' ? ' (through the Audio Port)' : ''}${line.source !== 'person' && (!line.name || line.name === view.person) ? moonOrder(line.text) : ''}: ${quote(line.text)}`;
    case 'caller':
      return `The caller said: ${quote(line.text)}`;
    case 'app':
      return `Audio from ${line.source?.startsWith('app:') ? line.source.slice(4) : line.name}: ${quote(line.text)}`;
    case 'voice': {
      const whose = line.name === view.selfName ? 'My voice' : `${line.name}'s voice`;
      const words = line.words ?? line.text.split(/\s+/).filter(Boolean).length;
      const listener = view.outside ? 'the other side' : view.person;
      // 'all' is no proof of hearing: nothing is known to have cut it short (voice-events.ts heardOf)
      const heard = line.heard === undefined || line.heard === 'all' ? 'spoken in full' : line.heard ? `${listener} heard up to '…${clip(line.heard, 60)}'` : `${listener} heard nothing of it`;
      return `${whose} (${words} words – ${heard}): ${quote(line.text)}`;
    }
    case 'agent':
      return line.name === view.selfName ? `I posted: ${quote(line.text)}` : `${line.name} posted: ${quote(line.text)}`;
    default:
      return `– ${clip(line.text)}`;
  }
}

/** Lines newest last, as many as fit `budget` tokens; how many older ones were left out. */
export function fitLines(lines: CallDeltaLine[], view: DeltaView, budget: number): { texts: string[]; collapsed: number } {
  const texts: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const text = `  ${lineText(lines[i], view)}`;
    const cost = estimateTokens(text) + 1;
    if (used + cost > budget && texts.length) return { texts: texts.reverse(), collapsed: i + 1 };
    texts.push(text);
    used += cost;
  }
  return { texts: texts.reverse(), collapsed: 0 };
}

function readText(delta: CallDelta): string | undefined {
  if (!delta.voiceRead) return undefined;
  return `  My voice's read: ${clip(delta.voiceRead.text, 400)} – ${delta.voiceRead.mode === 'now' ? 'now' : 'for my next step'}.`;
}

/** The lines block: "New since my last step (…):", the collapsed note, the lines and the voice's read. */
function body(delta: CallDelta, view: DeltaView, budget: number): string[] {
  const read = readText(delta);
  const { texts, collapsed } = fitLines(delta.lines, view, Math.max(80, budget - (read ? estimateTokens(read) : 0)));
  const hidden = collapsed + delta.collapsed;
  if (!texts.length && !read) return [];
  const span = delta.lines.length ? ` (${view.time(delta.from)}–${view.time(delta.to)})` : '';
  return [
    `New since my last step${span}:`,
    ...(hidden ? [`  …${hidden} earlier line${hidden === 1 ? '' : 's'} – in the chat`] : []),
    ...texts,
    ...(read ? [read] : []),
  ];
}

const TOOLS_LINE = 'What the person should hear from me I send to this chat – my voice speaks it, so it is spoken words; what is for reading (a list, a table, a draft) I send there quiet: it stands in the chat, unsaid. What I say aloud is at most two short sentences, without my name in front, and only what I know: I promise nothing I have not done. A line that is only noise, a filler like "Mhm" or a broken fragment gets no answer from me. My own notes about them stay in my run log. call.say speaks from anywhere; call.invite brings someone in; call.leave steps out; call.look sees a shared screen or camera; call.show fills my own picture with a screen, a window, an area, an image or a video.';
const LISTEN_LINE = "I am listening in the background; the call's lines reach me at my next turn.";

/** The "## Live call" section at a turn's start (§3.1). */
export function renderSection(delta: CallDelta, view: SectionView): string {
  const head = [`"${clip(view.chatTitle, 80)}"`, view.elapsed, view.engine].filter(Boolean).join(' · ');
  const lines = [
    `## Live call (in ${head})`,
    `${view.role === 'in' ? 'I am in the call – my voice speaks for me.' : LISTEN_LINE} ${delta.roster}`.trim(),
    `${view.person} is on: ${view.devices.length ? view.devices.join(', ') : '–'}.`
      + (delta.wordsSpokenTotal ? ` Words my voice spoke this call: ${delta.wordsSpokenTotal}.` : ''),
    ...(view.shares.length ? [sharesLine(view.shares, view.person)] : []),
    ...body(delta, view, CALL_DELTA_TOKENS),
  ];
  if (view.outside) lines.push(`Someone other than ${view.person} is on the line and hears my voice: what I post here or give call.say, they hear.`);
  if (view.role === 'in') lines.push(TOOLS_LINE);
  return lines.join('\n');
}

/** A steer into a running turn, or the note of a wake (§5.3): the delta with a one-line head. */
export function renderSteer(delta: CallDelta, view: DeltaView & { chatTitle: string }, wake = false): string {
  const chat = `"${clip(view.chatTitle, 80)}"`;
  const call = view.over ? `The call in ${chat} has ended` : `Live call in ${chat}`;
  const said = delta.mode === 'now'
    ? `[${call}: my voice passes this on now] I take it into account in this work now.`
    : wake
      ? `[${call}: my voice hands this to me]`
      : `[${call}: new since my last step] I decide what it means for this work: carry on, change it or stop.`;
  const head = view.over ? `${said} Nobody hears me there any more: what the person should know I write in that chat.` : said;
  const had = view.had?.length ? [alreadyLine(view.had)] : [];
  return [head, ...body(delta, view, CALL_DELTA_TOKENS - estimateTokens(head + had.join(''))), ...had].join('\n');
}

/** So many of the requests an agent got before are named, the newest. */
const HAD_SHOWN = 6;

/** The requests an agent got in this call before: after the hang-up a voice may ask for one again in other words, and only the agent can tell. */
export function alreadyLine(had: readonly string[]): string {
  return `I was given this in the call already: ${had.slice(-HAD_SHOWN).map((text) => quote(clip(text, 160))).join('; ')}. If this is the same once more, I do nothing twice; what is new in it I do.`;
}

/** The lines after a cursor as the end block of a call (§5.3 listening agents). */
export function renderEndBlock(lines: CallDeltaLine[], view: DeltaView, maxLines = 120, maxChars = 12_000): string | undefined {
  const texts = lines.slice(-maxLines).map((line) => lineText(line, view));
  if (!texts.length) return undefined;
  const joined = texts.join('\n');
  return `The call in this chat has ended. What was said in it since I last saw it, in order:\n${joined.length > maxChars ? `…${joined.slice(-maxChars)}` : joined}`;
}
