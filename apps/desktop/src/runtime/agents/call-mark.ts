// A called agent's answer in its own words (3.1.157): `<accept/>`, or `<reject>one sentence</reject>`. A working agent that
// a person calls reads the call in the turn it runs and answers there, without a tool. Nobody reads the tags themselves.
// Owns: finding the answer outside code, taking it out of the run's words, and which run is asked. Never: a seat in a
// call, or what the run is asked with (calls/live/agent-call.ts).

import { quotedTags } from './chat-quoted.ts';
import { markedAt, tidy } from './idle-mark.ts';

/** `why`: the sentence of a reject, as written. */
export interface CallAnswer { accept: boolean; why?: string }

const ANSWER = /<accept\s*\/?>(?:\s*<\/accept\s*>)?|<reject\s*\/>|<reject\s*>(?:([\s\S]{0,600}?)<\/reject\s*>|([^\n<]*))/gi;

/** `text` without its answers, and the last one: what an agent says after thinking again counts. */
export function callAnswer(text: string): { text: string; answer?: CallAnswer } {
  if (!/<(?:accept|reject)\b/i.test(text)) return { text };
  const quoted = quotedTags(text).at;
  const found = [...text.matchAll(ANSWER)].filter((match) => !quoted.has(match.index));
  const last = found.at(-1);
  if (!last) return { text };
  const why = (last[1] ?? last[2] ?? '').replace(/\s+/g, ' ').trim();
  return {
    text: tidy(markedAt(text, found.map((match) => ({ at: match.index, length: match[0].length })))).text,
    answer: { accept: /^<accept/i.test(last[0]), ...(why ? { why } : {}) },
  };
}

const asked = new WeakMap<object, Map<string, (answer: CallAnswer) => void>>();

/** From now on this run's words may hold an answer. A newer call in the same run takes the place of the one before. Returns its end. */
export function askRun(services: object, runId: string, answer: (answer: CallAnswer) => void): () => void {
  const runs = asked.get(services) ?? new Map<string, (answer: CallAnswer) => void>();
  asked.set(services, runs);
  runs.set(runId, answer);
  return () => { if (runs.get(runId) === answer) runs.delete(runId); };
}

/** The run's words without an answer to a call, which is passed on. A run nobody called keeps every word. */
export function heardAnswer(services: object, runId: string, text: string): string {
  const answer = asked.get(services)?.get(runId);
  if (!answer) return text;
  const found = callAnswer(text);
  if (found.answer) { try { answer(found.answer); } catch { /* the call's own failure never costs the turn its words */ } }
  return found.text;
}
