// What the words after "Hey Autark" ask for (Stanislaus, 22.12.2026: "Hey Autark, call Thomas … Join Meeting so und so …
// eine KI, die wirklich wartet, bis ich fertig gesprochen habe"; one end word finishes a dictation): a call, a meeting to
// join, a request that is finished, a stop, a question back – or `more`: go on listening. The phone asks at each pause with
// what was said so far (`final` false) and once more after a long silence (`final`).
// The order is what is sure first: the stop word, the end word as the last one, an exact name with nothing else around it – each
// also as a recognizer bends it (spoken-words.ts). The rest goes to the company's small helper model (the decision hub, purpose
// 'route'), with the people and rooms in front of it; at a pause only when a name or a command word was heard. A thought to note
// ("notiere dir, dass …"; Stanislaus, 22.12.2026: he says it into the room and it is noted) is no call, whatever it names, and
// needs no end word: the phone sends it once it stays quiet (SpokenTurn.NOTE_MS). Right after "Hey
// Autark" a command is one; at the end of a longer dictation it may as well belong to the request, so there the model alone
// decides, and without one it stays part of the request. What is not sure is asked back, never guessed: the wrong phone would ring.
// Names that sound alike: the words come from a recognizer, which writes "Tomas" for Thomas and knows no Maier from Meyer.
// So names are compared by sound (soundOf), and two that sound the same are asked back even when one is spelled as heard.
// Owns: that reading. Never: starts a call, creates a task, posts or keeps the words (the phone acts, calls.auto's line
// is not written for these: "call Thomas" is no message to Thomas).

import { END_WORD, type SpokenAsk, type SpokenCommand } from '../../shared/model/call-spoken.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { NameDeps } from '../chat/titles.ts';
import { callTargets, type CallTarget } from './auto-target.ts';
import { COMMAND_WORDS, ended, FILLER, lastSentence, mayMean, nearlyEnded, notes, opened, plain, soundOf, stops, verb } from './spoken-words.ts';

type S = Pick<RuntimeServices, 'chats' | 'decisions'> & NameDeps & Partial<Pick<RuntimeServices, 'log'>>;

export interface SpokenInput {
  words: string;
  /** The person has been quiet for long: no more comes. */
  final?: boolean;
  /** The words answer this question back. */
  asked?: SpokenAsk;
}

const PICK_TIMEOUT_MS = 8_000;
/** How much of a longer dictation the model reads before its last words. */
const CONTEXT_CHARS = 1_200;
/** How many names a question back says aloud. */
const ASK_NAMES = 3;

const UNFINISHED = 'Not finished: the sentence breaks off, more is coming';
const REQUEST = 'No command: a request, task or message for the agents';
const SEND = `End word: the last words are "${END_WORD}" misspelled, which only tells the phone that the request before is complete`;
const STOP = 'Stop: the last word tells the phone to drop all of it';
const QUESTION = 'What do the last words ask the phone for?';
const INSTRUCTIONS = 'The person spoke to their phone after its wake word; a speech recognizer wrote it down, so names and command words may be misspelled ("Kruft Thomas an" is "Ruf Thomas an", "Abwischen" is "Abbrechen"). Pick the chat they want to call or the meeting they want to join: an agent they name, a group they name or describe (e.g. "the programmers"), a meeting room. Pick the request when they want something done and a person or a command word is only part of it ("call Thomas back tomorrow and send him the offer", "write the offer and send it to the customer", "when that is done, call Thomas and tell him"). Last words that are nothing but a command, in a sentence of their own, are said to the phone, whatever was dictated before them: "Call Thomas." is that call, "Abwischen." is Stop. Pick "not finished" when the sentence plainly breaks off. Answer none when you would have to guess between two chats: calling the wrong person is worse than asking.';
/** The names that were said, by their sound: each target with where its name stands (`count` words from `from` on) and how much of the name that is: its words, 0 for only the end of it. */
function heardNames(said: readonly string[], targets: readonly CallTarget[]): { target: CallTarget; from: number; count: number; full: number }[] {
  const hits: { target: CallTarget; from: number; count: number; full: number }[] = [];
  for (const target of targets) {
    const name = plain(target.name);
    const whole = soundOf(name.join(''));
    if (whole.length < 2) continue;
    // the whole name, also written together or apart ("Annammeier")
    for (let count = 1; count <= name.length + 1 && hits.at(-1)?.target !== target; count++) {
      const from = said.findIndex((_, at) => at + count <= said.length && soundOf(said.slice(at, at + count).join('')) === whole);
      if (from >= 0) hits.push({ target, from, count, full: name.length });
    }
    if (hits.at(-1)?.target === target || name.length === 1) continue;
    // … also called by its first word: "Thomas" for "Thomas Berger". Only "Berger" is asked back, and counts when nothing else fits
    for (const [n, word] of (name.length === 2 && !target.room ? name : name.slice(0, 1)).entries()) {
      const from = word.length < 3 || FILLER.has(word) ? -1 : said.findIndex((one) => soundOf(one) === soundOf(word));
      if (from >= 0) { hits.push({ target, from, count: 1, full: n ? 0 : 1 }); break; }
    }
  }
  // "Thomas Berger" said in full is not also a hit for the "Thomas" beside him
  const most = Math.max(0, ...hits.map((hit) => hit.full));
  return hits.filter((hit) => hit.full === most);
}

/** `before`: what was dictated ahead of it, for the phone to keep. */
const act = (kind: 'call' | 'join', target: CallTarget, before = ''): SpokenCommand => ({ kind, conversationId: target.id, name: target.name, ...(before ? { text: before } : {}) });
const ask = (kind: 'call' | 'join', targets: readonly CallTarget[]): SpokenCommand => ({ kind: 'ask', action: kind, among: targets.slice(0, ASK_NAMES).map((target) => ({ conversationId: target.id, name: target.name })) });

/** What the words ask for (see the header). */
export async function spokenCommand(s: S, input: SpokenInput, chats: readonly ConversationSummary[], running: ReadonlySet<string>): Promise<SpokenCommand> {
  const words = opened(input.words);
  if (stops(words)) return { kind: 'stop' };
  const all = callTargets(s, chats, running);
  if (input.asked) return answered(s, input, input.asked, all);
  const sent = ended(words, all.map((target) => target.name));
  const rest: SpokenCommand = input.final ? { kind: 'request', text: sent ?? words } : { kind: 'more' };
  if (sent !== undefined) return sent ? { kind: 'send', text: sent } : rest;
  if (notes(words)) return { kind: 'note', text: words };
  const whole = plain(words);
  if (!whole.length) return rest;
  const short = whole.length <= COMMAND_WORDS;
  const end = lastSentence(words);
  const last = plain(end.last).slice(-COMMAND_WORDS);
  const said = short ? whole : last;
  const named = heardNames(said, all);
  const heard = verb(said, named.map((hit) => hit.from));
  // a meeting to join is a room or a call that runs now; a name that is none of these is still found, among all
  const meetings = all.filter((target) => target.room || running.has(target.id));
  const inMeetings = heard?.kind === 'join' ? heardNames(said, meetings) : [];
  const hits = inMeetings.length ? inMeetings : named;
  const called = new Set(hits.flatMap((hit) => said.slice(hit.from, hit.from + hit.count)));
  const alone = said.every((word) => FILLER.has(word) || called.has(word) || word === heard?.heard);
  const wants = heard?.heard && !alone ? undefined : heard; // "it is cold, Thomas is ill": a bent verb with more around it is a word
  if (short && wants && alone) {
    if (hits.length) return hits.length === 1 && hits[0].full ? act(wants.kind, hits[0].target) : ask(wants.kind, hits.map((hit) => hit.target));
    if (wants.kind === 'join') { // "join the meeting": the one that runs
      const now = all.filter((target) => running.has(target.id));
      if (now.length === 1) return act('join', now[0]);
      if (input.final && meetings.length) return ask('join', now.length ? now : meetings);
      if (!input.final) return rest;
    }
  }
  const may = mayMean(last);
  const request = nearlyEnded(words);
  if (!(short && (wants || hits.length || input.final)) && !may.call && !request && !may.stop) return rest;
  const context = end.before ? `The person said: "${end.before.slice(-CONTEXT_CHARS)}"\nTheir last words: "${end.last}"` : `The person said: "${words.slice(-CONTEXT_CHARS)}"`;
  const answer = await judged(s, context, all, [...(request ? [SEND] : []), ...(may.stop ? [STOP] : []), REQUEST, ...(input.final ? [] : [UNFINISHED])]);
  if (request && answer.sure && answer.other === SEND) return { kind: 'send', text: request };
  if (answer.sure && answer.other === STOP) return { kind: 'stop' };
  const kindOf = (target: CallTarget) => wants?.kind ?? (target.room || running.has(target.id) ? 'join' : 'call');
  const twins = all.filter((target) => answer.pick && soundOf(target.name) === soundOf(answer.pick.name));
  if (answer.pick && answer.sure && short && twins.length > 1) return ask(kindOf(answer.pick), twins); // nobody can hear which of them was meant
  if (answer.pick && answer.sure) return act(kindOf(answer.pick), answer.pick, short ? '' : end.before || words);
  // a call that fits nobody for sure is asked back at once: the model would have said that more is coming
  if (!short || !(input.final || (wants && answer.read && !answer.other))) return rest;
  if (answer.pick) return ask(kindOf(answer.pick), [answer.pick, ...(answer.second ? [answer.second] : [])]);
  return answer.other || !wants ? rest : ask(wants.kind, hits.map((hit) => hit.target)); // a call was asked for, but whom? With no name: the phone asks who
}
/** The answer to a question back: one of the names it said, "the first one", yes to a single one – else anyone of the company named now. */
async function answered(s: S, input: SpokenInput, asked: SpokenAsk, all: readonly CallTarget[]): Promise<SpokenCommand> {
  const among = asked.among.map((id) => all.find((target) => target.id === id)).filter((target) => target !== undefined);
  const said = plain(input.words);
  const nth = said.length <= 4 ? [/^(first|erste[nrs]?|eins|1)$/, /^(second|zweite[nrs]?|zwei|two|2)$/, /^(third|dritte[nrs]?|drei|three|3)$/].findIndex((which) => said.some((word) => which.test(word))) : -1;
  if (nth >= 0 && among[nth]) return act(asked.action, among[nth]);
  if (among.length === 1 && said.length <= 4 && /^(ja|jo|yes|yeah|yep|genau|richtig|right|correct|sure|ok|okay)$/.test(said[0] ?? '')) return act(asked.action, among[0]);
  if (said.length <= 4 && /^(nein|ne|no|nope)$/.test(said[0] ?? '') && said.length === 1) return { kind: 'stop' };
  for (const targets of [among, all]) {
    const hits = heardNames(said, targets);
    if (hits.length === 1) return act(asked.action, hits[0].target);
    if (hits.length && !among.length) return ask(asked.action, hits.map((hit) => hit.target)); // "Call whom?" – "Anna Meyer": one of two
  }
  if (!said.length || !input.final) return { kind: 'more' };
  const answer = await judged(s, `The person said: "${input.words}"`, among.length ? among : all, [REQUEST]);
  return answer.pick && answer.sure ? act(asked.action, answer.pick) : { kind: 'request', text: input.words.trim() };
}

/** The helper model's reading: a chat, one of `others`, or nothing it would stand by. No model, no answer in time: nothing. */
async function judged(s: S, context: string, targets: readonly CallTarget[], others: readonly string[]): Promise<{ read?: boolean; pick?: CallTarget; second?: CallTarget; other?: string; sure?: boolean }> {
  const options = [...targets.map((target) => target.label), ...others];
  let ready = false;
  try { ready = options.length > 1 && s.decisions.available(); } catch { ready = false; }
  if (!ready) return {};
  try {
    const result = await s.decisions.decide({ purpose: 'route', type: 'choice', explain: true, timeoutMs: PICK_TIMEOUT_MS, question: QUESTION, instructions: INSTRUCTIONS, options, context });
    const of = (label: string | undefined) => targets.find((target) => target.label === label?.trim());
    return { read: true, pick: of(result.choice), second: of(result.second?.choice), other: others.find((option) => option === result.choice?.trim()), sure: result.outcome === undefined || result.outcome === 'choice' };
  } catch (error) {
    s.log?.warn('spoken command not judged', { error: String(error) });
    return {};
  }
}