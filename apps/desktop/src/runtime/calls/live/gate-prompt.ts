// Calls rebuilt (DESIGN 07.12.2026 §5.6) and Meetings with AIs F2 (workspace dev/meetings/SIMPLICITY.md §3): what Luna –
// the small, fast model on the helper lane – reads when the Gate asks it about a moment of a call: one stable system text
// and per moment one line with the call's last lines, a roster card per agent still listening and either the person's sentence or the name of the agent who just finished answering. Its
// answer is one JSON object `{live, bids}` (GATE_SCHEMA, call-floor.ts ListenerAnswer); gate.ts checks it and drops what
// does not fit. With the call floor off a bid brings its agent in (today's pick); with it on, the bid waits in the floor's
// queue ("wants to speak") until the floor is open. One prompt for both. The owner's words (07.12.2026): "every AI
// listens … and speaks when it has something". The usual failure is the opposite: everyone who might be related wants to
// speak, or agrees and repeats – the rules ask for the one agent whose moment it is, two only when it plainly needs both.
// Owns: the prompt text and the answer form. Never: the call's state or the timeout (gate.ts).

import { cardText } from './roster-cards.ts';
import type { RosterCard } from '../../../shared/model/call-live.ts';
import { FLOOR_ABOUT_CHARS, LISTENER_LINES, LISTENER_MAX_BIDS } from '../../../shared/model/call-floor.ts';

/**
 * The answer form Luna writes (engine-runner `schema`) – call-floor.ts ListenerAnswer. No `maxItems` or `maxLength`: Anthropic's
 * structured output answers 400 "'maxItems' is not supported" ("The model did not accept this request", 0.3.42 group call, checked
 * 09.12.2026). The prompt names both limits and gate.ts readListenerAnswer enforces them.
 */
export const GATE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    live: { type: 'boolean' },
    bids: {
      type: 'array',
      items: {
        type: 'object',
        properties: { agentId: { type: 'string' }, about: { type: 'string' } },
        required: ['agentId', 'about'],
        additionalProperties: false,
      },
    },
  },
  required: ['live', 'bids'],
  additionalProperties: false,
};

export const GATE_SYSTEM = [
  'You are the switchboard of a voice call between a person and their team of AI agents.',
  'One agent (the lead) is already in the call and its voice answers. The other agents listen in the background and cost nothing until they speak.',
  'After each sentence of the person, and after each answer of an agent, you decide in well under a second:',
  `- bids: the listening agents (at most ${LISTENER_MAX_BIDS}) who should speak next, each with its id and about – at most ${FLOOR_ABOUT_CHARS} characters in the language of the call saying what it would add ("the delivery date from the mail"). Usually none; one is common; two only when the moment plainly needs both. Never the lead or an agent not on the list.`,
  '  Bid for an agent only when it has something new and useful for this moment: the sentence is a request, question or news for its role, quests or current work, or it knows something the call needs that nobody said yet. Never bid for an agent to agree, to thank, to repeat or sum up what was said, or because it could be loosely related. After an agent\'s answer, bid only when another agent can add or correct something that matters now – most answers need nobody else.',
  '- live: true when the voice should answer the person\'s sentence; false when the person is thinking aloud, dictating, talking to someone else in the room, or only filling a pause – then the voice stays quiet and listens. After an agent\'s answer live is not asked: write true.',
  'Answer only with the JSON object {"live": true|false, "bids": [{"agentId": "...", "about": "..."}]}.',
].join('\n');

export interface GateInput {
  /** The person's sentence; empty on a pass after an agent's answer. */
  utterance: string;
  /** The lines before it, oldest first ("Name: text"). */
  lines: string[];
  /** The lead agent (in the call already). */
  lead: { agentId: string; name: string };
  /** One card per agent that may bid. */
  cards: RosterCard[];
  /** With a call floor: the agents that asked to speak before this sentence and still wait. */
  waiting?: Array<{ agentId: string; about: string }>;
  /** A pass after an agent's answer (answerDone): that agent's name – its answer is the last of `lines`. */
  answered?: string;
}

/** The line Luna reads per moment: a sentence of the person, or the end of an agent's answer. */
export function gateLine(input: GateInput): string {
  const lines = input.lines.slice(-LISTENER_LINES).map((line) => `  ${line.replace(/\s+/g, ' ').slice(0, 300)}`);
  return [
    `Lead in the call: ${input.lead.agentId} · ${input.lead.name}`,
    'Listening agents:',
    ...input.cards.map((card) => `- ${cardText(card)}`),
    ...(lines.length ? ['Last lines:', ...lines] : []),
    ...(input.waiting?.length ? [`Waiting to speak since before this sentence: ${input.waiting.map((bid) => (bid.about ? `${bid.agentId} (${bid.about})` : bid.agentId)).join(', ')}. Bid for one again only if it still matters now – one you leave out does not speak.`] : []),
    input.answered !== undefined
      ? `${input.answered} has just finished answering. Should a listening agent add something now?`
      : `The person now says: "${input.utterance.replace(/\s+/g, ' ').trim().slice(0, 600)}"`,
  ].join('\n');
}
