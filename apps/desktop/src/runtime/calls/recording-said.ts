// Who said what in a recorded call (C38, recording.ts): the people's heard turns and the agents' own lines of the call, in order.
// A turn's name is its connection's. Where all turns came over one connection – a room around one microphone – the call's own
// lines tell the voices apart: the line that holds the turn's words in its time (2.1.114, meta.call.said: such a line may be
// written long after), else the one the live voice named nearest to it (owner 20.12.2026, meta.call.speaker).
// Owns: that choice. Never: a turn's words, a line of the call, or what the transcript looks like.

import type { CallLineMeta } from '../../shared/model/call.ts';
import { speakerAt } from '../../shared/voice/speaker.ts';
import { voiceAt, type TimedLine } from '../../shared/voice/turn-lines.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Said } from './recording-summary.ts';
import { plain } from './recording-text.ts';
import { flat } from './voice-text.ts';

/** A turn and the live voice's labelled line of the same words: the line is written when the turn ends, a long turn later. */
const LABEL_NEAR_MS = 20_000;

/** What of a recording that has ended is needed here; a turn's `at` counts from its start. */
interface Heard {
  start: { conversationId: string; callId: string; startedAt: number };
  end?: { at: number };
  turns: ReadonlyMap<number, { name: string; at: number; text?: string; lost?: true }>;
}

export function saidIn(s: Pick<RuntimeServices, 'chats' | 'org'>, rec: Heard): Said[] {
  const { conversationId, callId, startedAt } = rec.start;
  const out: Said[] = [];
  const labelled: Array<{ at: number; speaker: string }> = [];
  const timed: TimedLine[] = [];
  for (let beforeSeq: number | undefined; ;) {
    const page = s.chats.messages(conversationId, { limit: 200, ...(beforeSeq === undefined ? {} : { beforeSeq }) });
    for (const line of page) {
      if (line.meta?.call?.id !== callId || line.kind !== 'text' || !line.body.trim()) continue;
      const { speaker: named, said } = line.meta.call as Partial<CallLineMeta>;
      const speaker = line.authorKind === 'agent' ? undefined : plain(String(named ?? ''));
      if (speaker && said) { timed.push({ from: said.from - startedAt, to: said.to - startedAt, speaker, text: line.body }); continue; }
      if (line.createdAt < startedAt || line.createdAt > rec.end!.at) continue;
      if (speaker) labelled.push({ at: line.createdAt - startedAt, speaker });
      if (line.authorKind === 'agent') out.push({ at: line.createdAt - startedAt, name: plain(s.org.get(line.authorId)?.name ?? '') || 'Agent', text: flat(line.body, 20_000) });
    }
    if (page.length < 200 || page.some((line) => line.createdAt < startedAt)) break;
    beforeSeq = Math.min(...page.map((line) => line.seq));
  }
  // turns of several connections are told apart by them already; one connection by the lines
  const oneSource = new Set([...rec.turns.values()].map((turn) => turn.name)).size <= 1;
  for (const { at, name, text, lost } of rec.turns.values()) {
    if (!lost && !text) continue;
    const voice = oneSource ? voiceAt(timed, at, text ?? '') ?? speakerAt(labelled, at, LABEL_NEAR_MS) : undefined;
    out.push({ at, name: voice ?? name, text: text || '[not understood]' });
  }
  return out.sort((a, b) => a.at - b.at);
}
