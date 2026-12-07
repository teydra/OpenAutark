// Calls rebuilt (DESIGN 07.12.2026 §5.6): what Luna – the small, fast model on the helper lane – reads when the Gate asks
// it who should answer in a call: one stable system text (kept for the whole call, so the provider caches it) and per
// utterance one line with the sentence, the last lines of the call and a roster card per agent still listening. Its
// answer is a JSON object `{pick, live, why}` (GATE_SCHEMA); gate.ts checks it and drops what does not fit. The owner's
// words (07.12.2026): "every AI listens – the call-AI picks up, listens whether it is needed; if not, it hangs up or stays
// in the background". The usual failure is the opposite: bringing in everyone who might be related – the rules ask for
// the one agent whose work it is, two only when the sentence plainly needs both.
// Owns: the prompt text and the answer form. Never: the call's state or the timeout (gate.ts).

import { cardText } from './roster-cards.ts';
import type { RosterCard } from '../../../shared/model/call-live.ts';

/** Agents the Gate brings in per utterance at most. */
export const GATE_MAX_PICK = 2;
/** Characters of `why` (shown on screen for 5 s). */
export const GATE_WHY_CHARS = 80;
/** Lines of the call before the utterance that go along. */
export const GATE_LINES = 4;

/** The answer form Luna writes (engine-runner `schema`). */
export const GATE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    pick: { type: 'array', items: { type: 'string' }, maxItems: GATE_MAX_PICK },
    live: { type: 'boolean' },
    why: { type: 'string', maxLength: GATE_WHY_CHARS },
  },
  required: ['pick', 'live', 'why'],
  additionalProperties: false,
};

export const GATE_SYSTEM = [
  'You are the switchboard of a voice call between a person and their team of AI agents.',
  'One agent (the lead) is already in the call and its voice answers. The other agents listen in the background and cost nothing until they are brought in.',
  'For each sentence the person says you decide, in well under a second:',
  `- pick: the ids of the listening agents (at most ${GATE_MAX_PICK}) whose work this sentence is – a request, question or news for that agent's role, quests or current work. Usually none or one. Two only when the sentence plainly needs both. Never pick an agent just because it could be loosely related. Never pick the lead or an agent not on the list.`,
  '- live: true when the voice should answer this sentence; false when the person is thinking aloud, dictating, talking to someone else in the room, or only filling a pause – then the voice stays quiet and listens.',
  `- why: at most ${GATE_WHY_CHARS} characters, the reason in plain words ("it's about Instagram"), in the language of the sentence; empty when pick is empty.`,
  'Answer only with the JSON object {"pick": [...], "live": true|false, "why": "..."}.',
].join('\n');

export interface GateInput {
  /** The person's sentence. */
  utterance: string;
  /** The lines before it, oldest first ("Name: text"). */
  lines: string[];
  /** The lead agent (in the call already). */
  lead: { agentId: string; name: string };
  /** One card per listening agent. */
  cards: RosterCard[];
}

/** The per-utterance line Luna reads. */
export function gateLine(input: GateInput): string {
  const lines = input.lines.slice(-GATE_LINES).map((line) => `  ${line.replace(/\s+/g, ' ').slice(0, 300)}`);
  return [
    `Lead in the call: ${input.lead.agentId} · ${input.lead.name}`,
    'Listening agents:',
    ...input.cards.map((card) => `- ${cardText(card)}`),
    ...(lines.length ? ['Last lines:', ...lines] : []),
    `The person now says: "${input.utterance.replace(/\s+/g, ' ').trim().slice(0, 600)}"`,
  ].join('\n');
}
